// HHOYU Imaging Core IPC Bridge
//
// Connects the renderer's imaging requests to the Rust native addon (when available)
// or falls back to pure-JS implementations in the main process.
//
// IPC channels:
//   imaging:scan-folder       → folder scan + DICOM header parsing
//   imaging:load-series       → load full series (Phase 5+)
//   imaging:get-slice         → extract slice (Phase 7+)
//   imaging:get-mpr-slice     → MPR reslice (Phase 8+)
//   imaging:create-preview    → volume preview (Phase 6+)
//   imaging:calculate-length  → 3D distance
//   imaging:calculate-angle   → angle
//   imaging:calculate-roi-area → polygon area
//   imaging:interpolate-canal → Catmull-Rom spline
//   imaging:distance-canal    → shortest distance to canal
//   imaging:export-image      → WebP/JPEG/PNG (Phase 12)

import { app } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import { spawn, ChildProcess } from 'child_process'
import { Worker } from 'worker_threads'
import { TextDecoder } from 'util'
import { assertApprovedReadPath } from './fs'
import { trustedHandle } from './guard'

// Lazy-load the native addon — falls back gracefully if not compiled
let nativeModule: any = null
const imagingPerfEnabled = !app.isPackaged

function imagingPerfLog(message: string, detail?: any): void {
  if (!imagingPerfEnabled) return
  if (detail === undefined) console.log(`[HHOYU Imaging Perf] ${message}`)
  else console.log(`[HHOYU Imaging Perf] ${message}`, detail)
}

function logNativeVolumeStats(mod: any, reason: string): any {
  const stats = mod?.getNativeVolumeStats?.()
  if (stats) {
    imagingPerfLog(`native volumes after ${reason}`, {
      handles: Number(stats.handleCount ?? stats.handle_count ?? 0),
      estimatedMB: (Number(stats.estimatedBytes ?? stats.estimated_bytes ?? 0) / 1024 / 1024).toFixed(1),
    })
  }
  return stats
}
function nativeHandleId(result: any): string {
  return String(result?.handleId || result?.handle_id || '')
}

function getNativeDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'imaging-core')
    : path.resolve(__dirname, '../../../packages/imaging-core/target/release')
}

/** Ensure ITK/VTK DLLs are findable on Windows before loading the .node addon. */
function prepareNativeDllPath(): void {
  if (process.platform !== 'win32') return
  const dllDir = getNativeDir()
  try {
    // Node.js 8+ on Windows: add DLL search directory
    if (typeof (process as any).addDLLDirectory === 'function') {
      (process as any).addDLLDirectory(dllDir)
    }
  } catch { /* not available in all Node versions */ }
  // Fallback: add to PATH
  if (process.env.PATH && !process.env.PATH.includes(dllDir)) {
    process.env.PATH = dllDir + path.delimiter + process.env.PATH
  }
}

export function getNativeModule(): any {
  if (nativeModule === null) {
    prepareNativeDllPath()
    try {
      nativeModule = require(path.join(getNativeDir(), 'hhoyu_imaging_core.node'))
      console.log('[ImagingCore] ✅ Native Rust module loaded')
    } catch (e: any) {
      nativeModule = undefined
      console.log('[ImagingCore] Native module not available — using JS fallback:', e.message)
    }
  }
  return nativeModule
}

function safeFileStem(value: string | undefined, fallback: string): string {
  const raw = (value || fallback).trim() || fallback
  return raw
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 80)
}

function decodeDicomText(buffer: Buffer, start: number, length: number, specificCharacterSet = ''): string {
  const bytes = buffer.subarray(start, start + length)
  const charset = specificCharacterSet.toUpperCase()
  const preferredLabels = charset.includes('UTF') || charset.includes('192')
    ? ['utf-8']
    : charset.includes('GB') || charset.includes('936')
      ? ['gb18030', 'gbk']
      : charset.includes('100') || charset.includes('LATIN')
        ? ['latin1']
        : ['utf-8', 'gb18030', 'gbk', 'latin1']
  const labels = [...new Set([...preferredLabels, 'utf-8', 'gb18030', 'gbk', 'latin1'])]
  const candidates: string[] = []
  for (const label of labels) {
    try {
      const decoded = new TextDecoder(label as any, { fatal: true })
        .decode(bytes)
        .replace(/\0/g, '')
        .trim()
      if (decoded) candidates.push(decoded)
    } catch {
      // Try the next compatible label.
    }
  }
  if (candidates.length === 0) {
    candidates.push(bytes.toString('latin1').replace(/\0/g, '').trim())
  }
  const score = (value: string): number => {
    let result = 0
    if (/[\u4E00-\u9FFF]/.test(value)) result += 20
    if (/^[\x20-\x7E]+$/.test(value)) result += 8
    if (/[�]/.test(value)) result -= 50
    if (/[ÃÂÅÄåäæÆœŒ]/.test(value)) result -= 10
    if (/[\u0000-\u001F\u007F]/.test(value)) result -= 30
    if (value.length > 0) result += Math.max(0, 10 - Math.abs(value.length - 6))
    return result
  }
  return candidates.sort((a, b) => score(b) - score(a))[0] || ''
}

function hasUsableSeries(scan: any): boolean {
  return Array.isArray(scan?.series) && scan.series.some((item: any) => {
    const count = Number(item?.sliceCount || item?.filePaths?.length || item?.slices?.length || 0)
    return count >= 2
  })
}

function isMissingSeriesUidOnly(scan: any): boolean {
  const errors = Array.isArray(scan?.errors) ? scan.errors : []
  return errors.length > 0 && errors.every((error: any) => String(error).includes('no SeriesInstanceUID'))
}

function fallbackSeriesUidFromFile(filePath: string, tags: DicomTag[], rootFolder: string): string {
  const seriesUid = getTagValue(tags, 0x0020, 0x000E)
  if (seriesUid) return seriesUid
  const patientId = getTagValue(tags, 0x0010, 0x0020)
  const patientName = getTagValue(tags, 0x0010, 0x0010)
  const studyUid = getTagValue(tags, 0x0020, 0x000D)
  const studyDate = getTagValue(tags, 0x0008, 0x0020)
  const seriesNumber = getTagValue(tags, 0x0020, 0x0011)
  if (patientId || patientName || studyUid) {
    const parts = [patientId || patientName || 'unknown-patient', studyUid || studyDate || 'unknown-study', seriesNumber || 'series']
      .map(part => safeFileStem(part, 'unknown'))
    return `local-patient-${parts.join('-')}`
  }

  // CDX demo exports may omit SeriesInstanceUID and interleave multiple CBCTs in
  // one folder as "0000_<study-like-id>.dcm". The suffix is stable across slices
  // for one patient/check, so use it to avoid mixing different CBCT volumes.
  const stem = path.basename(filePath, path.extname(filePath))
  const suffixMatch = stem.match(/^\d+[_-](.+)$/)
  if (suffixMatch?.[1]) return `local-name-${suffixMatch[1]}`

  const relativeParent = path.relative(rootFolder, path.dirname(filePath)) || 'root'
  return `local-folder-${relativeParent.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_') || 'root'}`
}

function fallbackSeriesLabel(uid: string, tags: DicomTag[]): string {
  const description = getTagValue(tags, 0x0008, 0x103E) || getTagValue(tags, 0x0008, 0x1030)
  if (description) return description
  if (uid.startsWith('local-name-')) {
    const suffix = uid.slice('local-name-'.length)
    const shortId = suffix.split('.').slice(-2).join('.') || suffix
    return `本地检查 ${shortId}`
  }
  if (uid.startsWith('local-patient-')) return '本地患者检查'
  return ''
}

// ── JS fallback: DICOM binary parser ──
// Parses only the header (first 64KB) — no external dependencies needed.

interface DicomTag {
  group: number
  element: number
  vr: string
  value: string
}

interface SliceEntry {
  path: string
  name: string
  size: number
  instanceNumber: number
  sliceLocation: number
  imagePosition: number[]
  imageOrientation: number[]
}

interface ParsedSeries {
  seriesInstanceUid: string
  seriesNumber: string
  seriesDescription: string
  studyInstanceUid: string
  patientName: string
  patientId: string
  modality: string
  manufacturer: string
  studyDate: string
  studyDescription: string
  rows: number
  columns: number
  bitsAllocated: number
  bitsStored: number
  pixelRepresentation: number
  pixelSpacing: [number, number]
  sliceThickness: number
  slices: SliceEntry[]
  totalSizeBytes: number
}

// DICOM tags we extract during folder scanning. Hoisted to module scope so
// parseDicomHeader does not reconstruct the Set on every call.
const RELEVANT_DICOM_TAGS = new Set([
  '0008,0005', '0008,0016', '0008,0060', '0008,0070', '0008,0020',
  '0008,1030', '0008,103e', '0010,0010', '0010,0020', '0020,000d',
  '0020,000e', '0020,0011', '0020,0013', '0020,0032', '0020,0037',
  '0020,1041', '0028,0010', '0028,0011', '0028,0030', '0028,0100',
  '0028,0101', '0028,0103', '0018,0050',
])

export function parseDicomHeader(filePath: string): { tags: DicomTag[]; error?: string } {
  const stat = fs.statSync(filePath)
  const maxRead = Math.min(65536, stat.size)
  const fd = fs.openSync(filePath, 'r')
  try {
    const buf = Buffer.alloc(maxRead)
    fs.readSync(fd, buf, 0, maxRead, 0)

    // Find DICOM magic — try preamble offset 128 first, then offset 0
    let dataOffset = 132 // default: skip 128-byte preamble + 4-byte "DICM"
    if (buf.length >= 132 && buf.toString('ascii', 128, 132) === 'DICM') {
      // Standard DICOM with preamble
    } else if (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'DICM') {
      // DICOM without preamble — magic at offset 0
      dataOffset = 4
    } else {
      // Try to detect DICOM by looking for known group/element pairs
      // Check if first 4 bytes look like a valid DICOM tag (group 0002 or 0008)
      const g1 = buf.readUInt16LE(0)
      const g2 = buf.readUInt16LE(4)
      if ((g1 === 0x0002 || g1 === 0x0008) && g2 <= 0xFFFF) {
        // Looks like DICOM data without magic — start parsing from offset 0
        dataOffset = 0
      } else {
        return { tags: [], error: `not a valid DICOM file (no DICM magic, group=${g1.toString(16)})` }
      }
    }

    const tags: DicomTag[] = []
    let implicitVr = false
    let transferSyntax = ''
    let specificCharacterSet = ''
    let offset = dataOffset

    while (offset + 8 <= buf.length) {
      const group = buf.readUInt16LE(offset)
      const element = buf.readUInt16LE(offset + 2)

      // Validate group/element looks like a DICOM tag
      if (group > 0xFFFF || element > 0xFFFF) break

      const tagKey = `${group.toString(16).padStart(4, '0')},${element.toString(16).padStart(4, '0')}`
      if (group !== 0x0002 && transferSyntax === '1.2.840.10008.1.2') {
        implicitVr = true
      }

      const implicitVrByTag: Record<string, string> = {
        '0008,0005': 'CS', '0008,0016': 'UI', '0008,0060': 'CS', '0008,0070': 'LO', '0008,0020': 'DA',
        '0008,1030': 'LO', '0008,103e': 'LO', '0010,0010': 'PN', '0010,0020': 'LO',
        '0018,0050': 'DS', '0020,000d': 'UI', '0020,000e': 'UI', '0020,0011': 'IS',
        '0020,0013': 'IS', '0020,0032': 'DS', '0020,0037': 'DS', '0020,1041': 'DS',
        '0028,0010': 'US', '0028,0011': 'US', '0028,0030': 'DS', '0028,0100': 'US',
        '0028,0101': 'US', '0028,0103': 'US',
      }

      let vr: string
      let length: number
      if (implicitVr) {
        vr = implicitVrByTag[tagKey] || 'UN'
        length = buf.readUInt32LE(offset + 4)
        offset += 8
      } else {
        vr = buf.toString('ascii', offset + 4, offset + 6).replace(/\0/g, '')
        if (!/^[A-Z]{2}$/.test(vr)) break
        offset += 6
        if (['OB', 'OW', 'OF', 'SQ', 'UN', 'UT'].includes(vr)) {
          // 2 reserved bytes + 4-byte length
          offset += 2
          length = buf.readUInt32LE(offset)
          offset += 4
        } else {
          length = buf.readUInt16LE(offset)
          offset += 2
        }
      }

      if (length === 0) continue
      if (length === 0xFFFFFFFF || offset + length > buf.length) break

      if (RELEVANT_DICOM_TAGS.has(tagKey)) {
        let value: string
        if (vr === 'US' && length >= 2) {
          value = String(buf.readUInt16LE(offset))
        } else if (vr === 'SS' && length >= 2) {
          value = String(buf.readInt16LE(offset))
        } else {
          value = decodeDicomText(buf, offset, length, specificCharacterSet)
        }
        if (tagKey === '0008,0005') specificCharacterSet = value
        tags.push({ group, element, vr, value })
      }

      if (tagKey === '0002,0010') {
        transferSyntax = buf.toString('ascii', offset, offset + length).replace(/\0/g, '').trim()
      }

      offset += length
    }

    return { tags }
  } catch (e: any) {
    return { tags: [], error: e.message }
  } finally {
    fs.closeSync(fd)
  }
}

function walkDicomFiles(dirPath: string): Array<{ path: string; name: string; size: number }> {
  const files: Array<{ path: string; name: string; size: number }> = []
  const DICOM_EXT = new Set(['.dcm', '.DCM', '.ima', '.IMA', ''])

  function walk(currentPath: string): void {
    try {
      const entries = fs.readdirSync(currentPath, { withFileTypes: true })
      for (const entry of entries) {
        const fullPath = path.join(currentPath, entry.name)
        if (entry.isDirectory()) {
          // Skip hidden dirs and node_modules
          if (!entry.name.startsWith('.') && entry.name !== 'node_modules') {
            walk(fullPath)
          }
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase()
          if (DICOM_EXT.has(ext)) {
            const stat = fs.statSync(fullPath)
            // Skip files that are too small to be DICOM (< 1KB)
            if (stat.size > 1024) {
              files.push({ path: fullPath, name: entry.name, size: stat.size })
            }
          }
        }
      }
    } catch {
      // Skip inaccessible directories
    }
  }

  walk(dirPath)
  return files
}

function parseNumericTag(tags: DicomTag[], group: number, element: number): number | null {
  const tag = tags.find(t => t.group === group && t.element === element)
  if (!tag) return null
  const num = parseInt(tag.value, 10)
  return isNaN(num) ? null : num
}

function parseFloatTag(tags: DicomTag[], group: number, element: number): number | null {
  const tag = tags.find(t => t.group === group && t.element === element)
  if (!tag) return null
  const num = parseFloat(tag.value)
  return isNaN(num) ? null : num
}

function parseFloatListTag(tags: DicomTag[], group: number, element: number): number[] {
  const tag = tags.find(t => t.group === group && t.element === element)
  if (!tag) return []
  return tag.value.split('\\').map(s => parseFloat(s)).filter(n => !isNaN(n))
}

function getTagValue(tags: DicomTag[], group: number, element: number): string {
  const tag = tags.find(t => t.group === group && t.element === element)
  return tag?.value || ''
}

function firstSeriesFilePath(series: any): string {
  const paths = Array.isArray(series?.filePaths) ? series.filePaths : []
  if (paths.length > 0) return String(paths[0] || '')
  const slices = Array.isArray(series?.slices) ? series.slices : []
  return String(slices.find((slice: any) => slice?.path)?.path || '')
}

function enrichScanPatientMetadata(scan: any): any {
  if (!Array.isArray(scan?.series)) return scan
  const series = scan.series.map((item: any) => {
    if (item?.patientName && item?.patientId) return item
    const filePath = firstSeriesFilePath(item)
    if (!filePath) return item
    const parsed = parseDicomHeader(filePath)
    if (parsed.error || parsed.tags.length === 0) return item
    const patientName = getTagValue(parsed.tags, 0x0010, 0x0010)
    const patientId = getTagValue(parsed.tags, 0x0010, 0x0020)
    const studyDate = getTagValue(parsed.tags, 0x0008, 0x0020)
    const studyDescription = getTagValue(parsed.tags, 0x0008, 0x1030)
    return {
      ...item,
      patientName: item.patientName || patientName,
      patientId: item.patientId || patientId,
      studyDate: item.studyDate || studyDate,
      studyDescription: item.studyDescription || studyDescription,
    }
  })
  return { ...scan, series }
}

// ── VTK Render Subprocess Manager ──
// Spawns a standalone C++ process (vtk_render_server) that has its own
// NSApplication + OpenGL context — zero conflict with Electron's GPU.
// Communicates via stdin/stdout with a simple text protocol.

interface VtkSubprocess {
  proc: ChildProcess
  pendingResolve: ((value: string) => void) | null
  pendingReject: ((err: Error) => void) | null
  lineBuf: string
  frameSize: number
  frameBuf: Buffer
  frameReceived: number
  waitingFrame: { w: number; h: number; resolve: (buf: Buffer) => void; reject: (e: Error) => void } | null
}

let vtkSub: VtkSubprocess | null = null

function getServerPath(): string {
  if (process.platform !== 'darwin') {
    throw new Error('VTK render subprocess is only available on macOS')
  }
  const serverPath = path.join(getNativeDir(), 'vtk_render_server')
  // Also try the build directory
  if (!fs.existsSync(serverPath)) {
    return '/tmp/vtk_rebuild/vtk_render_server'
  }
  return serverPath
}

function getWindowsVtkModule(): any {
  if (process.platform !== 'win32') return null
  return getNativeModule()
}

let windowsVtkWorker: Worker | null = null
let windowsVtkRequestId = 0
const windowsVtkPending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>()

function getWindowsVtkWorker(): Worker {
  if (windowsVtkWorker) return windowsVtkWorker
  const worker = new Worker(path.join(__dirname, '..', 'vtkWorker.js'), {
    workerData: { addonPath: path.join(getNativeDir(), 'hhoyu_imaging_core.node') },
  })
  worker.on('message', ({ id, result, error }: { id: number; result?: any; error?: string }) => {
    const pending = windowsVtkPending.get(id)
    if (!pending) return
    windowsVtkPending.delete(id)
    if (error) pending.reject(new Error(error))
    else pending.resolve(result)
  })
  worker.on('error', error => {
    worker.removeAllListeners()
    for (const pending of windowsVtkPending.values()) pending.reject(error)
    windowsVtkPending.clear()
    if (windowsVtkWorker === worker) windowsVtkWorker = null
  })
  worker.on('exit', code => {
    // Guard: only react if this worker is still the "current" one, preventing
    // a stale worker from clearing the reference to a freshly started worker.
    if (windowsVtkWorker !== worker) return
    worker.removeAllListeners()
    const error = new Error(`Windows VTK worker exited with code ${code}`)
    for (const pending of windowsVtkPending.values()) pending.reject(error)
    windowsVtkPending.clear()
    windowsVtkWorker = null
  })
  windowsVtkWorker = worker
  return worker
}

const VTK_PENDING_TIMEOUT_MS = 15000

function callWindowsVtkWorker(command: string, args: any[] = []): Promise<any> {
  const worker = getWindowsVtkWorker()
  const id = ++windowsVtkRequestId
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      windowsVtkPending.delete(id)
      reject(new Error(`VTK worker command '${command}' timed out after ${VTK_PENDING_TIMEOUT_MS}ms`))
    }, VTK_PENDING_TIMEOUT_MS)
    windowsVtkPending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v) },
      reject: (e) => { clearTimeout(timer); reject(e) },
    })
    worker.postMessage({ id, command, args })
  })
}

/** Terminate the Windows VTK worker thread. Safe to call from quit hook. */
export function terminateWindowsVtkWorker(): void {
  if (windowsVtkWorker) {
    const error = new Error('VTK worker terminated')
    for (const pending of windowsVtkPending.values()) pending.reject(error)
    windowsVtkPending.clear()
    windowsVtkWorker.terminate().catch(() => {})
    windowsVtkWorker = null
  }
}

// ═══════════════════════════════════════════════════
// Serial Imaging Worker (P1 — offloads long native calls from main process)
// ═══════════════════════════════════════════════════
//
// A single worker_threads Worker executes imaging commands one-at-a-time.
// This avoids concurrent Rust volume-store lock contention and keeps the main
// process event loop free for windows / IPC / user interaction.
//
// Features:
//   - FIFO queue with serial execution (only one native call at a time).
//   - latest-only: when a new task declares cancelSameType, any pending
//     task of the same type is removed from the queue before the new one is
//     appended. This prevents scroll-induced pile-ups for CPR / arbitrary slice
//     requests.
//   - Backpressure: if the pending queue exceeds MAX_PENDING, new tasks are
//     rejected immediately instead of piling up.
//
// The worker thread itself is electron/imagingWorker.ts. It loads the native
// addon directly, so it can access Rust volume handles (process-wide shared
// state, confirmed cross-worker safe by the existing VTK worker precedent).

const IMAGING_WORKER_MAX_PENDING = 10

interface ImagingTask {
  id: number
  command: string
  args: any[]
  resolve: (value: any) => void
  reject: (error: Error) => void
}

class SerialImagingWorker {
  private worker: Worker | null = null
  private queue: ImagingTask[] = []
  private processing = false
  private nextId = 1
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()

  /** Lazy-init the worker; created on first enqueue to avoid startup overhead. */
  private ensureWorker(): Worker {
    if (this.worker) return this.worker
    this.worker = new Worker(path.join(__dirname, '..', 'imagingWorker.js'), {
      workerData: { addonPath: path.join(getNativeDir(), 'hhoyu_imaging_core.node') },
    })
    this.worker.on('message', ({ id, result, error }: { id: number; result?: any; error?: string }) => {
      const pending = this.pending.get(id)
      if (!pending) return
      this.pending.delete(id)
      if (error) pending.reject(new Error(error))
      else {
        // Diagnostic: log metal_points type and size
        if (result?.metrics?.metalMeshPoints > 0) {
          const mpType = result?.metal_points?.constructor?.name || typeof result?.metal_points
          const mpLen = result?.metal_points?.byteLength ?? result?.metal_points?.length
          console.log('[Worker Diag] metal_points type=' + mpType + ' byteLength=' + mpLen + ' metal_polys length=' + (result?.metal_polys?.length))
        }
        pending.resolve(result)
      }
    })
    this.worker.on('error', err => {
      // Worker-level error = fail all in-flight. Queue will be drained again
      // on the next enqueue.
      for (const pending of this.pending.values()) pending.reject(err)
      this.pending.clear()
      this.worker = null
      this.processing = false
    })
    this.worker.on('exit', () => {
      const err = new Error('Imaging worker exited unexpectedly')
      for (const pending of this.pending.values()) pending.reject(err)
      this.pending.clear()
      this.worker = null
      this.processing = false
    })
    return this.worker
  }

  /**
   * Enqueue an imaging command.
   *
   * @param command   Native function name to call in the worker.
   * @param args      Arguments forwarded as-is (must be structured-cloneable).
   * @param opts.cancelSameType  If set, any pending task whose command matches
   *                             this value is removed from the queue first.
   *                             Use the IPC channel name (e.g. 'panoramic-compute')
   *                             as the cancel-key.
   */
  enqueue(command: string, args: any[], opts?: { cancelSameType?: string }): Promise<any> {
    // Backpressure
    if (this.queue.length >= IMAGING_WORKER_MAX_PENDING) {
      return Promise.reject(new Error(`Imaging worker overloaded (${this.queue.length} pending); please slow down`))
    }

    // Cancel any pending task of the same type
    if (opts?.cancelSameType) {
      const removed: ImagingTask[] = []
      this.queue = this.queue.filter(t => {
        if (t.command === opts.cancelSameType) { removed.push(t); return false }
        return true
      })
      // Reject removed tasks so the caller knows their request was superseded
      for (const t of removed) {
        t.reject(new Error(`${t.command} superseded by a newer request`))
      }
    }

    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.queue.push({ id, command, args, resolve, reject })
      if (!this.processing) this.drain()
    })
  }

  private async drain(): Promise<void> {
    this.processing = true
    const worker = this.ensureWorker()
    while (this.queue.length > 0) {
      const task = this.queue.shift()!
      try {
        this.pending.set(task.id, { resolve: task.resolve, reject: task.reject })
        worker.postMessage({ id: task.id, command: task.command, args: task.args })
      } catch (err: unknown) {
        task.reject(err instanceof Error ? err : new Error(String(err)))
        this.pending.delete(task.id)
      }
      // Wait for this task to complete before starting the next one.
      // We create a per-task Promise resolved by the worker 'message' handler.
      await new Promise<void>((res, rej) => {
        const prev = this.pending.get(task.id)
        if (!prev) { res(); return }
        const origResolve = prev.resolve
        const origReject = prev.reject
        prev.resolve = (v) => { origResolve(v); res() }
        prev.reject = (e) => { origReject(e); rej(e) }
      }).catch(() => { /* drain continues to next task */ })
    }
    this.processing = false
  }

  /** Terminate the worker thread (called on app quit). */
  destroy(): void {
    if (this.worker) {
      this.worker.terminate().catch(() => {})
      this.worker = null
      this.processing = false
    }
  }
}

const serialImagingWorker = new SerialImagingWorker()

/** Terminate the serial imaging worker (called from app quit). */
export function destroySerialImagingWorker(): void {
  serialImagingWorker.destroy()
}

function spawnVtkServer(): VtkSubprocess {
  const serverPath = getServerPath()
  console.log('[VtkSub] Starting:', serverPath)

  const proc = spawn(serverPath, [], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, DYLD_LIBRARY_PATH: '/opt/homebrew/lib:/opt/homebrew/opt/vtk/lib' },
  })

  const sub: VtkSubprocess = {
    proc,
    pendingResolve: null,
    pendingReject: null,
    lineBuf: '',
    frameSize: 0,
    frameBuf: Buffer.alloc(0),
    frameReceived: 0,
    waitingFrame: null,
  }

  proc.stderr?.on('data', (data: Buffer) => {
    console.log('[VtkSub]', data.toString().trim())
  })

  proc.stdout?.on('data', (data: Buffer) => {
    sub.lineBuf += data.toString()

    // Process complete lines
    while (true) {
      const nl = sub.lineBuf.indexOf('\n')
      if (nl === -1) break
      const line = sub.lineBuf.substring(0, nl).trim()
      sub.lineBuf = sub.lineBuf.substring(nl + 1)

      if (line.startsWith('FRAME ')) {
        // FRAME w h size — followed by binary data
        const parts = line.split(' ')
        const w = parseInt(parts[1])
        const h = parseInt(parts[2])
        const size = parseInt(parts[3])
        sub.frameSize = size
        sub.frameBuf = Buffer.alloc(size)
        sub.frameReceived = 0
        // Binary data follows immediately in the buffer
        const remaining = sub.lineBuf.length
        if (remaining > 0) {
          const copy = Math.min(remaining, size)
          Buffer.from(sub.lineBuf).copy(sub.frameBuf, 0, 0, copy)
          sub.frameReceived = copy
          sub.lineBuf = ''
        }
      } else {
        // Text response (OK / ERROR)
        if (sub.pendingResolve) {
          const r = sub.pendingResolve
          sub.pendingResolve = null
          sub.pendingReject = null
          r(line)
        }
      }
    }

    // Handle binary data after FRAME header
    if (sub.frameSize > 0 && sub.frameReceived < sub.frameSize) {
      const remaining = sub.frameSize - sub.frameReceived
      const toCopy = Math.min(remaining, Buffer.byteLength(data))
      data.copy(sub.frameBuf, sub.frameReceived, 0, toCopy)
      sub.frameReceived += toCopy

      if (sub.frameReceived >= sub.frameSize && sub.waitingFrame) {
        const wf = sub.waitingFrame
        sub.waitingFrame = null
        sub.frameSize = 0
        wf.resolve(sub.frameBuf)
      }
    }
  })

  proc.on('exit', (code) => {
    console.log('[VtkSub] exited with code', code)
    vtkSub = null
  })

  proc.on('error', (err) => {
    console.error('[VtkSub] spawn error:', err.message)
    vtkSub = null
  })

  return sub
}

function ensureVtkServer(): VtkSubprocess {
  if (!vtkSub || vtkSub.proc.killed) {
    vtkSub = spawnVtkServer()
  }
  return vtkSub
}

function vtkSendCommand(cmd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const sub = ensureVtkServer()
    sub.pendingResolve = resolve
    sub.pendingReject = reject
    sub.proc.stdin?.write(cmd + '\n')
    // Timeout after 30s
    setTimeout(() => {
      if (sub.pendingResolve) {
        sub.pendingResolve = null
        sub.pendingReject = null
        reject(new Error('VTK subprocess timeout'))
      }
    }, 30000)
  })
}

function vtkRequestFrame(w: number, h: number): Promise<Buffer> {
  return new Promise(async (resolve, reject) => {
    const sub = ensureVtkServer()
    sub.waitingFrame = { w, h, resolve, reject }
    sub.proc.stdin?.write('RENDER\n')
    setTimeout(() => {
      if (sub.waitingFrame) {
        sub.waitingFrame = null
        reject(new Error('VTK render timeout'))
      }
    }, 15000)
  })
}

// ── IPC Handler Registration ──

// ── Shared parameter guards ──
function validateHandleId(handleId: unknown): string {
  if (typeof handleId !== 'string' || handleId.length === 0 || handleId.length > 256) {
    throw new Error(`invalid handleId: expected non-empty string ≤ 256 chars`)
  }
  return handleId
}
function validatePlaneName(plane: unknown): string {
  if (typeof plane === 'string') {
    const lo = plane.toLowerCase()
    if (lo === 'axial' || lo === 'coronal' || lo === 'sagittal') return lo
    throw new Error(`invalid plane name: "${plane}" (expected axial/coronal/sagittal)`)
  }
  const n = Number(plane)
  if (n === 0) return 'axial'
  if (n === 1) return 'coronal'
  if (n === 2) return 'sagittal'
  throw new Error(`invalid plane: ${plane} (expected axial/coronal/sagittal or 0/1/2)`)
}
function validatePlaneIndex(plane: unknown): number {
  if (typeof plane === 'string') {
    const lo = plane.toLowerCase()
    if (lo === 'axial') return 0
    if (lo === 'coronal') return 1
    if (lo === 'sagittal') return 2
    throw new Error(`invalid plane: "${plane}" (expected axial/coronal/sagittal or 0/1/2)`)
  }
  const n = Number(plane)
  if (n === 0 || n === 1 || n === 2) return n
  throw new Error(`invalid plane index: ${plane} (expected 0/1/2 or axial/coronal/sagittal)`)
}
function validateSliceIndex(index: unknown, max = 99999): number {
  const n = Math.trunc(Number(index))
  if (!Number.isFinite(n) || n < 0 || n > max) {
    throw new Error(`invalid slice index: ${index} (expected 0…${max})`)
  }
  return n
}

export function registerImagingHandlers(): void {
  // ═══════════════════════════════════════════════
  // Measurements (JS fallback)
  // ═══════════════════════════════════════════════
  trustedHandle('imaging:calculate-length', async (_event, p0: any, p1: any) => {
    const mod = getNativeModule()
    if (mod?.calculateLength) return mod.calculateLength(p0, p1)
    const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z
    return {
      measurementType: 'Length',
      value: Math.round(Math.sqrt(dx * dx + dy * dy + dz * dz) * 100) / 100,
      unit: 'mm',
      points: [p0, p1],
    }
  })

  trustedHandle('imaging:calculate-angle', async (_event, p0: any, p1: any, p2: any) => {
    const mod = getNativeModule()
    if (mod?.calculateAngle) return mod.calculateAngle(p0, p1, p2)
    const v1 = { x: p0.x - p1.x, y: p0.y - p1.y, z: p0.z - p1.z }
    const v2 = { x: p2.x - p1.x, y: p2.y - p1.y, z: p2.z - p1.z }
    const dot = v1.x * v2.x + v1.y * v2.y + v1.z * v2.z
    const m1 = Math.sqrt(v1.x * v1.x + v1.y * v1.y + v1.z * v1.z)
    const m2 = Math.sqrt(v2.x * v2.x + v2.y * v2.y + v2.z * v2.z)
    const value = Math.acos(Math.max(-1, Math.min(1, dot / (m1 * m2)))) * (180 / Math.PI)
    return {
      measurementType: 'Angle',
      value: Math.round(value * 10) / 10,
      unit: '°',
      points: [p0, p1, p2],
    }
  })

  trustedHandle('imaging:calculate-roi-area', async (_event, points: any[]) => {
    const mod = getNativeModule()
    if (mod?.calculateRoiArea) return mod.calculateRoiArea(points)
    if (points.length < 3) {
      return { measurementType: 'RoiArea', value: 0, unit: 'mm²', points }
    }
    let nx = 0, ny = 0, nz = 0
    for (let i = 0; i < points.length; i++) {
      const c = points[i], n = points[(i + 1) % points.length]
      nx += (c.y - n.y) * (c.z + n.z)
      ny += (c.z - n.z) * (c.x + n.x)
      nz += (c.x - n.x) * (c.y + n.y)
    }
    const area = Math.sqrt(nx * nx + ny * ny + nz * nz) / 2
    return {
      measurementType: 'RoiArea',
      value: Math.round(area * 100) / 100,
      unit: 'mm²',
      points,
    }
  })

  // ═══════════════════════════════════════════════
  // Nerve canal (JS fallback)
  // ═══════════════════════════════════════════════
  trustedHandle('imaging:interpolate-canal', async (_event, points: any[], side: string) => {
    const mod = getNativeModule()
    if (mod?.interpolateNerveCanal) return mod.interpolateNerveCanal(points, side)

    // Catmull-Rom JS fallback
    const positions = points.map((p: any) => p.position || p)
    if (positions.length < 2) {
      return { side, points, interpolatedPoints: positions }
    }

    const result: any[] = [positions[0]]
    const numPoints = 10

    for (let i = 0; i < positions.length - 1; i++) {
      const p0 = i === 0 ? positions[0] : positions[i - 1]
      const p1 = positions[i]
      const p2 = positions[i + 1]
      const p3 = i + 2 < positions.length ? positions[i + 2] : positions[positions.length - 1]

      for (let j = 1; j <= numPoints; j++) {
        const t = j / (numPoints + 1)
        const t2 = t * t
        const t3 = t2 * t
        result.push({
          x: 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
          y: 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
          z: 0.5 * ((2 * p1.z) + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
        })
      }
      result.push(positions[i + 1])
    }

    return { side, points, interpolatedPoints: result }
  })

  trustedHandle('imaging:distance-canal', async (_event, point: any, canal: any, threshold?: number) => {
    const mod = getNativeModule()
    if (mod?.distanceToNerveCanal) return mod.distanceToNerveCanal(point, canal, threshold || 2.0)

    const curve = canal?.interpolatedPoints || canal?.points?.map((p: any) => p.position || p) || []
    if (curve.length === 0) return { distance: Number.POSITIVE_INFINITY, closestPoint: point, warning: false }

    let minDist = Number.POSITIVE_INFINITY
    let closest = curve[0]
    for (const cp of curve) {
      const d = Math.sqrt((point.x - cp.x) ** 2 + (point.y - cp.y) ** 2 + (point.z - cp.z) ** 2)
      if (d < minDist) { minDist = d; closest = cp }
    }

    // Subtract average canal radius
    const avgRadius = canal?.points?.length
      ? canal.points.reduce((sum: number, p: any) => sum + (p.radius || 0), 0) / canal.points.length
      : 0
    const effective = Math.max(0, minDist - avgRadius)
    const t = threshold || 2.0

    return {
      distance: Math.round(effective * 100) / 100,
      closestPoint: closest,
      warning: effective < t,
    }
  })

  // ═══════════════════════════════════════════════
  // Volume & MPR (Rust native, JS fallback)
  // ═══════════════════════════════════════════════

  trustedHandle('imaging:load-series', async (_event, filePaths: string[]) => {
    if (!Array.isArray(filePaths) || filePaths.length === 0 || filePaths.length > 10000) {
      return { __fallback: true, error: 'invalid file list (0 size or exceeds 10000)' }
    }
    const approved = filePaths.map(assertApprovedReadPath)
    try {
      return await serialImagingWorker.enqueue('loadSeries', [approved])
    } catch (e: any) { return { __fallback: true, error: e.message } }
  })

  trustedHandle('imaging:get-slice', async (_event, handleId: string, plane: string, index: number) => {
    const hid = validateHandleId(handleId)
    const p = validatePlaneName(plane)
    const idx = validateSliceIndex(index, 99999)
    const mod = getNativeModule()
    if (mod?.getSlice) {
      try { return await mod.getSlice(hid, p, idx) }
      catch (e: any) { return { __fallback: true, error: e.message } }
    }
    return { __fallback: true, error: 'native module not available' }
  })

  // MPR: get an orthogonal slice (axial/coronal/sagittal) fast path
  trustedHandle('imaging:get-mpr-slice', async (_event, handleId: string, plane: string, index: number, _origin?: any, _normal?: any) => {
    const hid = validateHandleId(handleId)
    const pi = validatePlaneIndex(plane)
    const idx = validateSliceIndex(index, 99999)
    const mod = getNativeModule()
    if (mod?.getOrthogonalSlice) {
      try {
        return await mod.getOrthogonalSlice(hid, pi, idx)
      } catch (e: any) { return { __fallback: true, error: e.message } }
    }
    // Fallback to old getMprSlice (takes plane as string)
    if (mod?.getMprSlice) {
      try { return await mod.getMprSlice(hid, plane, _origin || {x:0,y:0,z:0}, _normal || {x:0,y:0,z:1}) }
      catch (e: any) { return { __fallback: true, error: e.message } }
    }
    return { __fallback: true, error: 'native module not available' }
  })

  // MPR: arbitrary plane reslice with trilinear interpolation
  trustedHandle('imaging:get-arbitrary-slice', async (_event, handleId: string, origin: any, normal: any, sizeMm: number, outputPx: number) => {
    const hid = validateHandleId(handleId)
    const mod = getNativeModule()
    if (mod?.getArbitrarySlice) {
      try { return await mod.getArbitrarySlice(hid, origin, normal, sizeMm, outputPx) }
      catch (e: any) { return { __fallback: true, error: e.message } }
    }
    return { __fallback: true, error: 'native module not available' }
  })

  trustedHandle('imaging:get-arbitrary-slices-batch', async (_event, handleId: string, requests: any[], sizeMm: number, outputPx: number) => {
    const startedAt = performance.now()
    try {
      const result = await serialImagingWorker.enqueue('getArbitrarySlicesBatch', [
        handleId, requests, sizeMm, outputPx,
      ], { cancelSameType: 'getArbitrarySlicesBatch' })
      imagingPerfLog('cross-section batch IPC', {
        slices: requests?.length || 0,
        durationMs: Math.round(performance.now() - startedAt),
      })
      return result
    } catch (e: any) {
      // "superseded" means a newer request replaced this one — return null
      // so the caller can quietly drop the stale result.
      if (String(e.message).includes('superseded')) return null
      return { __fallback: true, error: e.message }
    }
  })

  // MPR: get all three orthogonal slices at once through a center point
  trustedHandle('imaging:get-mpr-triple', async (_event, handleId: string, center: any, outputPx: number) => {
    const mod = getNativeModule()
    if (mod?.getMprTriple) {
      try { return await mod.getMprTriple(handleId, center, outputPx) }
      catch (e: any) { return { __fallback: true, error: e.message } }
    }
    return { __fallback: true, error: 'native module not available' }
  })

  trustedHandle('imaging:create-preview', async (_event, handleId: string, quality: string) => {
    const hid = validateHandleId(handleId)
    const mod = getNativeModule()
    if (mod?.createPreviewVolume) {
      // Map quality string to Rust enum
      const q = quality === 'fast' ? 0 : quality === 'high' ? 2 : 1
      try { return await mod.createPreviewVolume(hid, q) }
      catch (e: any) { return { __fallback: true, error: e.message } }
    }
    return { __fallback: true, error: 'native module not available' }
  })

  trustedHandle('imaging:get-volume-raw-buffer', async (_event, handleId: string) => {
    const hid = validateHandleId(handleId)
    const mod = getNativeModule()
    if (!mod?.getVolumeRawBuffer) {
      return { __fallback: true, error: 'native raw volume export is not available' }
    }
    try {
      const startedAt = performance.now()
      const data = await mod.getVolumeRawBuffer(hid)
      imagingPerfLog('native raw volume buffer exported', {
        handleId: hid,
        bytes: Number(data?.byteLength ?? data?.length ?? 0),
        durationMs: Math.round(performance.now() - startedAt),
      })
      return data
    } catch (e: any) {
      return { __fallback: true, error: e.message }
    }
  })

  trustedHandle('imaging:get-volume-info', async (_event, handleId: string) => {
    const hid = validateHandleId(handleId)
    const mod = getNativeModule()
    if (!mod?.getVolumeInfo) {
      return { __fallback: true, error: 'native volume info is not available' }
    }
    try {
      return await mod.getVolumeInfo(hid)
    } catch (e: any) {
      return { __fallback: true, error: e.message }
    }
  })

  trustedHandle('imaging:export-image', async (_event, ..._args: any[]) => {
    const mod = getNativeModule()
    if (mod?.exportImage) {
      try { return await mod.exportImage(..._args) }
      catch (e: any) { return { __fallback: true, error: e.message } }
    }
    return { __fallback: true, error: 'native module not available' }
  })

  trustedHandle('imaging:export-threshold-stl', async (_event, handleId: string, options: any = {}) => {
    const mod = getNativeModule()
    if (!mod?.exportThresholdStl) return { error: 'STL export module not available' }
    try {
      const stlDir = path.join(app.getPath('userData'), 'HHOYU-Imaging', 'stl')
      if (!fs.existsSync(stlDir)) fs.mkdirSync(stlDir, { recursive: true })
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
      const stem = safeFileStem(options.fileName, `cbct-bone-${timestamp}`)
      const fileName = stem.toLowerCase().endsWith('.stl') ? stem : `${stem}.stl`
      const outputPath = path.join(stlDir, fileName)
      const threshold = Number.isFinite(Number(options.threshold)) ? Number(options.threshold) : 450
      const smoothingIterations = Number.isFinite(Number(options.smoothingIterations)) ? Number(options.smoothingIterations) : 15
      const decimationReduction = Number.isFinite(Number(options.decimationReduction)) ? Number(options.decimationReduction) : 0.15
      console.log('[ImagingCore] exportThresholdStl', { handleId, outputPath, threshold, smoothingIterations, decimationReduction })
      const result = await mod.exportThresholdStl(handleId, outputPath, threshold, smoothingIterations, decimationReduction)
      return { ...result, relativePath: path.join('stl', fileName).replace(/\\/g, '/') }
    } catch (e: any) {
      return { error: e.message }
    }
  })

  trustedHandle('imaging:extract-labelmap-mesh', async (_event, entry: any, segmentIndex = 1, smoothingIterations = 20) => {
    const relativePath = String(entry?.binaryPath || '').replace(/\\/g, '/')
    if (!relativePath.startsWith('cases/segmentations/') || relativePath.includes('..')) {
      throw new Error('invalid labelmap path')
    }
    const geometry = {
      dimensions: entry?.dimensions?.map(Number),
      spacing: entry?.spacing?.map(Number),
      origin: entry?.origin?.map(Number),
      direction: entry?.direction?.map(Number),
    }
    if (geometry.dimensions?.length !== 3 || geometry.spacing?.length !== 3
      || geometry.origin?.length !== 3 || geometry.direction?.length !== 9) {
      throw new Error('invalid labelmap geometry')
    }
    const labelmapPath = path.join(app.getPath('userData'), 'HHOYU-Imaging', relativePath)
    return serialImagingWorker.enqueue('extractLabelmapMesh', [
      labelmapPath,
      geometry,
      Math.max(1, Math.min(255, Math.round(Number(segmentIndex) || 1))),
      Math.max(0, Math.min(50, Math.round(Number(smoothingIterations) || 20))),
    ])
  })

  trustedHandle('imaging:extract-auto-bone-mesh', async (_event, handleId: string, options: any = {}) => {
    handleId = validateHandleId(handleId)
    const parsedThreshold = Number(options?.threshold)
    const threshold = Number.isFinite(parsedThreshold) ? parsedThreshold : null
    const smoothingIterations = Math.max(0, Math.min(50, Math.round(Number(options?.smoothingIterations) || 20)))
    const cropMarginVoxel = Math.max(0, Math.min(30, Math.round(Number(options?.cropMarginVoxel) || 0)))
    const keepLargestComponents = Math.max(0, Math.min(20, Math.round(Number(options?.keepLargestComponents) || 0)))
    const minComponentVoxelCount = Math.max(0, Math.round(Number(options?.minComponentVoxelCount) || 0))
    const parsedMetalThreshold = Number(options?.metalThreshold)
    const metalThreshold = Number.isFinite(parsedMetalThreshold) ? parsedMetalThreshold : null
    const parsedAirwayThreshold = Number(options?.airwayThreshold)
    const airwayThreshold = Number.isFinite(parsedAirwayThreshold) ? parsedAirwayThreshold : null
    console.log('[Mesh IPC] main params', { threshold, metalThreshold, airwayThreshold, cropMarginVoxel, keepLargestComponents, minComponentVoxelCount })
    return serialImagingWorker.enqueue('extractAutoBoneMesh', [handleId, threshold, smoothingIterations, cropMarginVoxel, keepLargestComponents, minComponentVoxelCount, metalThreshold, airwayThreshold]).then((result: any) => {
      // Diagnostic: log new LayeredMeshResult structure
      if (result?.bone?.triangleCount) {
        console.log('[Mesh IPC] result bone triangleCount:', result.bone.triangleCount)
      }
      if (result?.metal?.triangleCount) {
        console.log('[Mesh IPC] result metal triangleCount:', result.metal.triangleCount)
      }
      if (result?.airway?.triangleCount) {
        console.log('[Mesh IPC] result airway triangleCount:', result.airway.triangleCount)
      }
      if (result?.metrics?.metalMeshPoints) {
        console.log('[Mesh IPC] result metrics metalMeshPoints:', result.metrics.metalMeshPoints)
      }
      return result
    })
  })

  console.log('[ImagingCore] All IPC handlers registered')

  // ═══════════════════════════════════════════════
  // ITK bridge handlers (Phase 1: DICOM via ITK/GDCM)
  // ═══════════════════════════════════════════════

  // Map handleId → folderPath+seriesUid for VTK subprocess
  const vtkVolumeMap = new Map<string, { folderPath: string; seriesUid: string }>()

  trustedHandle('imaging:itk-scan-folder', async (_event, folderPath: string) => {
    folderPath = assertApprovedReadPath(folderPath)
    const mod = getNativeModule()
    if (mod?.itkScanDicomFolder) {
      try {
        return await mod.itkScanDicomFolder(folderPath)
      } catch (e: any) {
        console.log(`[ImagingCore] ITK scan failed: ${e.message}`)
        return { series: [], totalFiles: 0, totalSizeBytes: 0, errors: [e.message] }
      }
    }
    return { series: [], totalFiles: 0, totalSizeBytes: 0, errors: ['ITK bridge not available'] }
  })

  trustedHandle('imaging:itk-load-series', async (_event, folderPath: string, seriesUid: string) => {
    folderPath = assertApprovedReadPath(folderPath)
    try {
      const result = await serialImagingWorker.enqueue('itkLoadSeries', [folderPath, seriesUid])
      const handleId = nativeHandleId(result)
      if (!handleId) throw new Error('ITK load did not return a volume handle')
      // Store for VTK subprocess LOAD command (main-process-only side effect)
      vtkVolumeMap.set(handleId, { folderPath, seriesUid })
      logNativeVolumeStats(getNativeModule(), 'ITK series load')
      return { handleId, ...result.volume }
    } catch (e: any) {
      console.log(`[ImagingCore] ITK load failed: ${e.message}`)
      return { __fallback: true, error: e.message }
    }
  })

  trustedHandle('imaging:itk-load-series-from-files', async (_event, filePaths: string[]) => {
    const approved = filePaths.map(assertApprovedReadPath)
    try {
      const result = await serialImagingWorker.enqueue('itkLoadSeriesFromFiles', [approved])
      const handleId = nativeHandleId(result)
      if (!handleId) throw new Error('ITK file-list load did not return a volume handle')
      logNativeVolumeStats(getNativeModule(), 'ITK file-list load')
      return { handleId, ...result.volume }
    } catch (e: any) {
      console.log(`[ImagingCore] ITK load files failed: ${e.message}`)
      return { __fallback: true, error: e.message }
    }
  })

  trustedHandle('imaging:resample-isotropic', async (_event, handleId: string, targetSpacing: number) => {
    try {
      const outputHandleId = await serialImagingWorker.enqueue('resampleIsotropic', [handleId, targetSpacing])
      const sourceInfo = vtkVolumeMap.get(handleId)
      if (sourceInfo) vtkVolumeMap.set(outputHandleId, sourceInfo)
      // volumeInfo query is fast; also route through worker for consistency
      const volumeInfo = await serialImagingWorker.enqueue('getVolumeInfo', [outputHandleId]).catch(() => null)
      logNativeVolumeStats(getNativeModule(), 'isotropic resample')
      return { handleId: outputHandleId, targetSpacing, volumeInfo }
    } catch (e: any) {
      return { __fallback: true, error: e.message }
    }
  })

  trustedHandle('imaging:release-volume', async (_event, handleId: string) => {
    const hid = validateHandleId(handleId)
    const mod = getNativeModule()
    if (!mod?.releaseVolume) {
      return { released: false, error: 'native volume release is not available' }
    }
    try {
      const stats = await mod.releaseVolume(hid)
      vtkVolumeMap.delete(hid)
      imagingPerfLog('native volume released', {
        handleId: hid,
        handles: Number(stats?.handleCount ?? stats?.handle_count ?? 0),
        estimatedMB: (Number(stats?.estimatedBytes ?? stats?.estimated_bytes ?? 0) / 1024 / 1024).toFixed(1),
      })
      return { released: true, ...stats }
    } catch (e: any) {
      return { released: false, error: e.message }
    }
  })

  trustedHandle('imaging:native-volume-stats', async () => {
    const mod = getNativeModule()
    if (!mod?.getNativeVolumeStats) return { handleCount: 0, estimatedBytes: 0 }
    return logNativeVolumeStats(mod, 'stats request')
  })

  // ═══════════════════════════════════════════════
  // VTK subprocess handlers (GPU rendering via child process)
  // ═══════════════════════════════════════════════

  // Init: INIT <w> <h>
  trustedHandle('imaging:vtk-init', async (_event, width: number, height: number) => {
    try {
      const mod = getWindowsVtkModule()
      if (mod) {
        console.log('[VtkNative] init:start', width, height)
        await callWindowsVtkWorker('init', [width, height])
        console.log('[VtkNative] init:done')
        return { success: true }
      }
      await vtkSendCommand(`INIT ${width} ${height}`)
      return { success: true }
    } catch (e: any) { return { success: false, error: e.message } }
  })

  // Load volume: LOAD <folderPath> <seriesUid>
  trustedHandle('imaging:vtk-set-volume', async (_event, handleId: string) => {
    try {
      const mod = getWindowsVtkModule()
      if (mod) {
        console.log('[VtkNative] set-volume:start', handleId)
        await callWindowsVtkWorker('setVolume', [handleId])
        console.log('[VtkNative] set-volume:done')
        return { success: true }
      }
      console.log('[VtkSub] vtk-set-volume handleId:', handleId, 'map size:', vtkVolumeMap.size)
      const info = vtkVolumeMap.get(handleId)
      if (!info) {
        console.log('[VtkSub] handleId not found in map. Available keys:', [...vtkVolumeMap.keys()])
        return { success: false, error: 'volume info not found — load series first' }
      }
      console.log('[VtkSub] sending LOAD', info.folderPath, info.seriesUid)
      const resp = await vtkSendCommand(`LOAD ${info.folderPath} ${info.seriesUid}`)
      console.log('[VtkSub] LOAD response:', resp)
      if (resp.startsWith('OK ')) {
        const parts = resp.split(' ')
        return { success: true, dims: parts.slice(1) }
      }
      return { success: false, error: resp }
    } catch (e: any) { return { success: false, error: e.message } }
  })

  trustedHandle('imaging:vtk-set-mode', async (_event, mode: number) => {
    const mod = getWindowsVtkModule()
    if (mod) {
      console.log('[VtkNative] set-mode:start', mode)
      await callWindowsVtkWorker('setMode', [mode])
      console.log('[VtkNative] set-mode:done')
      return { success: true }
    }
    try { await vtkSendCommand(`MODE ${mode}`); return { success: true } }
    catch (e: any) { return { error: e.message } }
  })

  trustedHandle('imaging:vtk-set-slice', async (_event, plane: number, index: number) => {
    const mod = getWindowsVtkModule()
    if (mod) { await callWindowsVtkWorker('setSlice', [plane, index]); return { success: true } }
    try { await vtkSendCommand(`SLICE ${plane} ${index}`); return { success: true } }
    catch (e: any) { return { error: e.message } }
  })

  trustedHandle('imaging:vtk-set-window-level', async (_event, window: number, level: number) => {
    const mod = getWindowsVtkModule()
    if (mod) { await callWindowsVtkWorker('setWindowLevel', [window, level]); return { success: true } }
    try { await vtkSendCommand(`WL ${window} ${level}`); return { success: true } }
    catch (e: any) { return { error: e.message } }
  })

  trustedHandle('imaging:vtk-set-preset', async (_event, preset: number) => {
    const mod = getWindowsVtkModule()
    if (mod) {
      console.log('[VtkNative] set-preset:start', preset)
      await callWindowsVtkWorker('setPreset', [preset])
      console.log('[VtkNative] set-preset:done')
      return { success: true }
    }
    try { await vtkSendCommand(`PRESET ${preset}`); return { success: true } }
    catch (e: any) { return { error: e.message } }
  })

  trustedHandle('imaging:vtk-set-camera', async (_event, pos: number[], focal: number[], up: number[]) => {
    try {
      const mod = getWindowsVtkModule()
      if (mod) {
        await callWindowsVtkWorker('setCamera', [pos, focal, up])
        return { success: true }
      }
      await vtkSendCommand(`CAMERA ${pos.join(' ')} ${focal.join(' ')} ${up.join(' ')}`)
      return { success: true }
    } catch (e: any) { return { error: e.message } }
  })

  trustedHandle('imaging:vtk-set-clip', async (_event, origin: number[], normal: number[]) => {
    try {
      const mod = getWindowsVtkModule()
      if (mod) {
        await callWindowsVtkWorker('setClip', [origin, normal])
        return { success: true }
      }
      await vtkSendCommand(`CLIP 1 ${origin.join(' ')} ${normal.join(' ')}`)
      return { success: true }
    } catch (e: any) { return { error: e.message } }
  })

  trustedHandle('imaging:vtk-add-canal-point', async (_event, side: number, x: number, y: number, z: number) => {
    const mod = getWindowsVtkModule()
    if (mod) { await callWindowsVtkWorker('addCanalPoint', [side, x, y, z]); return { success: true } }
    try { await vtkSendCommand(`CANAL_ADD ${side} ${x} ${y} ${z}`); return { success: true } }
    catch (e: any) { return { error: e.message } }
  })

  trustedHandle('imaging:vtk-clear-canal', async (_event, side: number) => {
    const mod = getWindowsVtkModule()
    if (mod) { await callWindowsVtkWorker('clearCanal', [side]); return { success: true } }
    try { await vtkSendCommand(`CANAL_CLEAR ${side}`); return { success: true } }
    catch (e: any) { return { error: e.message } }
  })

  trustedHandle('imaging:vtk-set-canal-side', async (_event, side: number) => {
    const mod = getWindowsVtkModule()
    if (mod) { await callWindowsVtkWorker('setCanalSide', [side]); return { success: true } }
    try { await vtkSendCommand(`CANAL_SIDE ${side}`); return { success: true } }
    catch (e: any) { return { error: e.message } }
  })

  trustedHandle('imaging:vtk-set-canal-points', async (_event, side: number, points: number[], radius: number, visible: boolean) => {
    const mod = getWindowsVtkModule()
    if (mod) { await callWindowsVtkWorker('setCanalPoints', [side, points, radius, visible]); return { success: true } }
    try {
      await vtkSendCommand(`CANAL_SET ${side} ${radius} ${visible ? 1 : 0} ${points.join(' ')}`)
      return { success: true }
    } catch (e: any) { return { error: e.message } }
  })

  trustedHandle('imaging:vtk-set-implants', async (_event, values: number[]) => {
    const mod = getWindowsVtkModule()
    if (mod) { await callWindowsVtkWorker('setImplants', [values]); return { success: true } }
    return { error: '当前平台暂不支持原生 3D 植体同步' }
  })

  trustedHandle('imaging:vtk-render', async (_event, width: number, height: number) => {
    try {
      const mod = getWindowsVtkModule()
      if (mod) {
        console.log('[VtkNative] render:start', width, height)
        const frame = await callWindowsVtkWorker('render', [width, height])
        console.log('[VtkNative] render:done', frame.width, frame.height)
        return { data: frame.data, width: frame.width, height: frame.height }
      }
      const buf = await vtkRequestFrame(width, height)
      return { data: buf.buffer, width, height }
    } catch (e: any) { return { error: e.message } }
  })

  trustedHandle('imaging:vtk-resize', async (_event, w: number, h: number) => {
    // Re-init with new size
    const mod = getWindowsVtkModule()
    if (mod) {
      console.log('[VtkNative] resize:start', w, h)
      await callWindowsVtkWorker('resize', [w, h])
      console.log('[VtkNative] resize:done')
      return { success: true }
    }
    try { await vtkSendCommand(`INIT ${w} ${h}`); return { success: true } }
    catch (e: any) { return { error: e.message } }
  })

  trustedHandle('imaging:vtk-destroy', async () => {
    const mod = getWindowsVtkModule()
    if (mod) {
      try { await callWindowsVtkWorker('destroy') } catch {}
      terminateWindowsVtkWorker()
      return { success: true }
    }
    try { await vtkSendCommand('QUIT'); vtkSub = null; return { success: true } }
    catch { vtkSub = null; return { success: true } }
  })


  // ═══════════════════════════════════════════════
  // Panoramic reconstruction handlers (Phase 4)
  // ═══════════════════════════════════════════════

  trustedHandle('imaging:panoramic-detect-arch', async (_event, handleId: string) => {
    const hid = validateHandleId(handleId)
    const mod = getNativeModule()
    if (mod?.panoramicDetectArch) {
      try { return await mod.panoramicDetectArch(hid) }
      catch (e: any) { return { error: e.message } }
    }
    return { error: 'panoramic module not available' }
  })

  trustedHandle('imaging:panoramic-compute', async (_event, handleId: string, curvePoints: any[], stripWidth: number, outputHeight: number, projectionMode?: 'mip' | 'average', surfaceOffsetMm?: number, crossSectionLineAngleDeg?: number) => {
      try {
        console.log('[ImagingCore] panoramicCompute', {
          handleId,
          curvePoints: curvePoints?.length || 0,
          stripWidth,
          outputHeight,
          projectionMode,
          surfaceOffsetMm: surfaceOffsetMm || 0,
          crossSectionLineAngleDeg: crossSectionLineAngleDeg || 0,
        })
        return await serialImagingWorker.enqueue('panoramicCompute', [
          handleId, curvePoints, stripWidth, outputHeight,
          projectionMode, surfaceOffsetMm || 0, crossSectionLineAngleDeg || 0,
        ])
      } catch (e: any) { return { error: e.message } }
  })

  // ═══════════════════════════════════════════════
  // Nerve canal detection (Phase 5)
  // ═══════════════════════════════════════════════

  trustedHandle('imaging:nerve-canal-detect', async (_event, handleId: string) => {
    const hid = validateHandleId(handleId)
    const mod = getNativeModule()
    if (mod?.nerveCanalDetect) {
      try { return await mod.nerveCanalDetect(hid) }
      catch (e: any) { return { error: e.message } }
    }
    return { error: 'nerve canal module not available' }
  })

  // ═══════════════════════════════════════════════
  // CPU Renderer (RenderService backend — no GPU needed)
  // ═══════════════════════════════════════════════

  trustedHandle('imaging:cpu-render-frame', async (_event,
    handleId: string, mode: number, plane: number,
    sliceIndex: number, window: number, level: number,
  ) => {
    const hid = validateHandleId(handleId)
    const mod = getNativeModule()
    if (mod?.cpuRenderFrame) {
      try {
        const result = await mod.cpuRenderFrame(hid, mode, plane, sliceIndex, window, level)
        return { data: result.data, width: result.width, height: result.height }
      } catch (e: any) { return { error: e.message } }
    }
    return { error: 'CPU renderer not available' }
  })

  trustedHandle('imaging:cpu-render-mpr-triple', async (_event,
    handleId: string, cx: number, cy: number, cz: number,
    outputPx: number, window: number, level: number,
  ) => {
    const hid = validateHandleId(handleId)
    const mod = getNativeModule()
    if (mod?.cpuRenderMprTriple) {
      try {
        const result = await mod.cpuRenderMprTriple(handleId, cx, cy, cz, outputPx, window, level)
        return {
          axial: { data: result.axial.data, width: result.axial.width, height: result.axial.height },
          coronal: { data: result.coronal.data, width: result.coronal.width, height: result.coronal.height },
          sagittal: { data: result.sagittal.data, width: result.sagittal.width, height: result.sagittal.height },
        }
      } catch (e: any) { return { error: e.message } }
    }
    return { error: 'CPU renderer not available' }
  })

  // Folder scanning: prefer ITK for transfer syntax support, then degrade gracefully.
  trustedHandle('imaging:scan-folder', async (_event, folderPath: string) => {
    const dir = assertApprovedReadPath(folderPath)
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      return { series: [], totalFiles: 0, totalSizeBytes: 0, errors: [`Folder not found: ${folderPath}`] }
    }

    // Try ITK bridge first (handles all transfer syntaxes)
    const mod = getNativeModule()
    if (mod?.itkScanDicomFolder) {
      try {
        console.log('[ImagingCore] Using ITK bridge for folder scan')
        const scan = await mod.itkScanDicomFolder(folderPath)
        if (hasUsableSeries(scan)) return enrichScanPatientMetadata(scan)
        if (!isMissingSeriesUidOnly(scan)) return scan
        console.log('[ImagingCore] ITK scan found DICOM files without SeriesInstanceUID, falling back to JS grouping')
      } catch (e: any) {
        console.log(`[ImagingCore] ITK scan failed: ${e.message}, trying native parser`)
      }
    }

    // Try native Rust parser
    if (mod?.scanDicomFolder) {
      try {
        const scan = mod.scanDicomFolder(folderPath)
        if (hasUsableSeries(scan)) return enrichScanPatientMetadata(scan)
        if (!isMissingSeriesUidOnly(scan)) return scan
        console.log('[ImagingCore] Rust scan found DICOM files without SeriesInstanceUID, falling back to JS grouping')
      } catch (e: any) {
        console.log(`[ImagingCore] Rust scan failed: ${e.message}, falling back to JS`)
      }
    }

    // JS fallback: walk + parse + group (chunked to yield the event loop)
    const fileList = walkDicomFiles(folderPath)
    if (fileList.length === 0) {
      return { series: [], totalFiles: 0, totalSizeBytes: 0, errors: ['No DICOM files found'] }
    }

    const seriesMap: Record<string, ParsedSeries> = {}
    const errors: string[] = []
    let totalSize = 0
    const CHUNK_SIZE = 50 // parse at most 50 files before yielding the event loop

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i]
      totalSize += file.size
      const result = parseDicomHeader(file.path)

      if (result.error || result.tags.length === 0) {
        errors.push(`${file.path}: ${result.error || 'parse error'}`)
        continue
      }

      const { tags } = result
      const uid = fallbackSeriesUidFromFile(file.path, tags, folderPath)
      if (!getTagValue(tags, 0x0020, 0x000E)) errors.push(`${file.path}: no SeriesInstanceUID; grouped as ${uid}`)

      if (!seriesMap[uid]) {
        seriesMap[uid] = {
          seriesInstanceUid: uid,
          seriesNumber: getTagValue(tags, 0x0020, 0x0011),
          seriesDescription: fallbackSeriesLabel(uid, tags),
          studyInstanceUid: getTagValue(tags, 0x0020, 0x000D),
          patientName: getTagValue(tags, 0x0010, 0x0010),
          patientId: getTagValue(tags, 0x0010, 0x0020),
          modality: getTagValue(tags, 0x0008, 0x0060),
          manufacturer: getTagValue(tags, 0x0008, 0x0070),
          studyDate: getTagValue(tags, 0x0008, 0x0020),
          studyDescription: getTagValue(tags, 0x0008, 0x1030),
          rows: parseNumericTag(tags, 0x0028, 0x0010) || 512,
          columns: parseNumericTag(tags, 0x0028, 0x0011) || 512,
          bitsAllocated: parseNumericTag(tags, 0x0028, 0x0100) || 16,
          bitsStored: parseNumericTag(tags, 0x0028, 0x0101) || 12,
          pixelRepresentation: parseNumericTag(tags, 0x0028, 0x0103) || 0,
          pixelSpacing: [0, 0],
          sliceThickness: parseFloatTag(tags, 0x0018, 0x0050) || 0,
          slices: [],
          totalSizeBytes: 0,
        }

        const spacing = parseFloatListTag(tags, 0x0028, 0x0030)
        if (spacing.length >= 2) {
          seriesMap[uid].pixelSpacing = [spacing[0], spacing[1]]
        }
      }

      const s = seriesMap[uid]
      s.slices.push({
        path: file.path,
        name: file.name,
        size: file.size,
        instanceNumber: parseNumericTag(tags, 0x0020, 0x0013) || s.slices.length + 1,
        sliceLocation: parseFloatTag(tags, 0x0020, 0x1041) || 0,
        imagePosition: parseFloatListTag(tags, 0x0020, 0x0032),
        imageOrientation: parseFloatListTag(tags, 0x0020, 0x0037),
      })
      s.totalSizeBytes += file.size

      // Yield the event loop every CHUNK_SIZE files so the main process stays
      // responsive during large folder scans.
      if ((i + 1) % CHUNK_SIZE === 0) {
        await new Promise<void>(resolve => setImmediate(resolve))
      }
    }

    const seriesList = Object.values(seriesMap).map(s => {
      s.slices.sort((a, b) => a.instanceNumber - b.instanceNumber)
      return {
        seriesInstanceUid: s.seriesInstanceUid,
        seriesNumber: s.seriesNumber,
        seriesDescription: s.seriesDescription,
        studyInstanceUid: s.studyInstanceUid,
        patientName: s.patientName,
        patientId: s.patientId,
        modality: s.modality,
        manufacturer: s.manufacturer,
        studyDate: s.studyDate,
        studyDescription: s.studyDescription,
        rows: s.rows,
        columns: s.columns,
        bitsAllocated: s.bitsAllocated,
        bitsStored: s.bitsStored,
        pixelSpacing: s.pixelSpacing,
        sliceThickness: s.sliceThickness,
        sliceCount: s.slices.length,
        filePaths: s.slices.map(sl => sl.path),
        totalSizeBytes: s.totalSizeBytes,
        estimatedMemoryMB: Math.round((s.rows * s.columns * s.slices.length * (s.bitsAllocated / 8)) / (1024 * 1024) * 10) / 10,
        slices: s.slices.map(sl => ({
          path: sl.path,
          name: sl.name,
          size: sl.size,
          instanceNumber: sl.instanceNumber,
          sliceLocation: sl.sliceLocation,
        })),
      }
    })

    return {
      series: seriesList,
      totalFiles: fileList.length,
      totalSizeBytes: totalSize,
      errors,
    }
  })
}
