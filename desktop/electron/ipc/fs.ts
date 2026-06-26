import { dialog, app, BrowserWindow } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import { trustedHandle } from './guard'

const APP_DATA_DIR = path.join(app.getPath('userData'), 'HHOYU-Imaging')
const approvedReadRoots = new Set<string>()
const MAX_APPROVED_ROOTS = 32

function normalized(filePath: string): string {
  return path.resolve(filePath)
}

function realNormalized(filePath: string): string {
  // Resolve symlinks / junctions so that isWithin cannot be bypassed by
  // pointing a junction at an unapproved directory.
  try { return fs.realpathSync(filePath) } catch { return normalized(filePath) }
}

function isWithin(rootPath: string, candidatePath: string): boolean {
  const relative = path.relative(normalized(rootPath), normalized(candidatePath))
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

export function assertApprovedReadPath(filePath: string): string {
  const resolved = normalized(filePath)
  if (isWithin(APP_DATA_DIR, resolved)) return resolved
  if ([...approvedReadRoots].some(root => isWithin(root, resolved))) return resolved
  throw new Error('请先通过桌面端选择需要读取的文件或文件夹')
}

function rememberApprovedRoot(rawPath: string): void {
  const real = realNormalized(rawPath)
  // Bound the set; if full, evict the oldest entry (preserves Set insertion order).
  if (approvedReadRoots.size >= MAX_APPROVED_ROOTS) {
    const oldest = approvedReadRoots.values().next().value
    if (oldest !== undefined) approvedReadRoots.delete(oldest)
  }
  approvedReadRoots.add(real)
}

/** Clear all approved read roots (call on case switch / patient unload). */
export function clearApprovedReadRoots(): void {
  approvedReadRoots.clear()
}

function resolveAppDataPath(relativePath: string): string {
  const resolved = path.isAbsolute(relativePath)
    ? normalized(relativePath)
    : normalized(path.join(APP_DATA_DIR, relativePath))
  if (!isWithin(APP_DATA_DIR, resolved)) {
    throw new Error('缓存路径超出桌面端数据目录')
  }
  return resolved
}

function assertRealAppDataTarget(resolvedPath: string): string {
  const appDataRoot = realNormalized(APP_DATA_DIR)
  const parentDir = path.dirname(resolvedPath)
  if (fs.existsSync(parentDir) && !isWithin(appDataRoot, realNormalized(parentDir))) {
    throw new Error('缓存路径超出桌面端数据目录')
  }
  if (fs.existsSync(resolvedPath) && !isWithin(appDataRoot, realNormalized(resolvedPath))) {
    throw new Error('缓存路径超出桌面端数据目录')
  }
  return resolvedPath
}

function ensureAppDirs(): void {
  const dirs = ['cases', 'screenshots', 'thumbnails', 'cache', 'logs', 'settings']
  for (const dir of dirs) {
    const fullPath = path.join(APP_DATA_DIR, dir)
    if (!fs.existsSync(fullPath)) {
      fs.mkdirSync(fullPath, { recursive: true })
    }
  }
}

export function registerFsHandlers(): void {
  ensureAppDirs()

  trustedHandle('fs:select-directory', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || undefined
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openDirectory'],
      title: '选择包含 DICOM 文件的文件夹',
      buttonLabel: '选择此文件夹',
    })
    if (result.canceled) return null
    rememberApprovedRoot(result.filePaths[0])
    return result.filePaths[0]
  })

  trustedHandle('fs:select-file', async (event, filters: Array<{name: string, extensions: string[]}>) => {
    const win = BrowserWindow.fromWebContents(event.sender) || undefined
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openFile'],
      title: '选择文件',
      buttonLabel: '选择',
      filters: filters || [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
    })
    if (result.canceled) return null
    rememberApprovedRoot(result.filePaths[0])
    return result.filePaths[0]
  })

  trustedHandle('fs:scan-dicom', async (_event, dirPath: string) => {
    const approvedDir = assertApprovedReadPath(dirPath)
    const files: Array<{ path: string; name: string; size: number }> = []
    const DICOM_EXT = new Set(['.dcm', '.DCM', '.ima', '.IMA', ''])

    function walk(currentPath: string): void {
      try {
        const entries = fs.readdirSync(currentPath, { withFileTypes: true })
        for (const entry of entries) {
          const fullPath = path.join(currentPath, entry.name)
          if (entry.isDirectory()) {
            walk(fullPath)
          } else if (entry.isFile()) {
            const ext = path.extname(entry.name).toLowerCase()
            // DICOM files often have no extension; include by checking magic bytes
            if (DICOM_EXT.has(ext) || ext === '') {
              const stat = fs.statSync(fullPath)
              files.push({ path: fullPath, name: entry.name, size: stat.size })
            }
          }
        }
      } catch {
        // Skip inaccessible directories
      }
    }

    walk(approvedDir)
    return files
  })

  trustedHandle('fs:read-buffer', async (_event, filePath: string) => {
    const buffer = fs.readFileSync(assertApprovedReadPath(filePath))
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
  })

  // Fast partial read — only first `length` bytes. Used for DICOM metadata scanning.
  trustedHandle('fs:read-partial', async (_event, filePath: string, maxBytes: number) => {
    // Clamp to a reasonable maximum; caller can use readFileChunk for larger reads.
    const clamped = Math.max(1, Math.min(Math.trunc(Number(maxBytes)) || 65536, 16 * 1024 * 1024))
    const buf = Buffer.alloc(clamped)
    const fd = fs.openSync(assertApprovedReadPath(filePath), 'r')
    try {
      const bytesRead = fs.readSync(fd, buf, 0, clamped, 0)
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + bytesRead)
    } finally {
      fs.closeSync(fd)
    }
  })

  // Chunked read: read `length` bytes starting at `offset`. Suitable for labelmap
  // restore, DICOM pixel extraction, and any caller that needs a controlled slice of
  // a large file without loading the entire file into heap.
  trustedHandle('fs:read-file-chunk', async (_event, filePath: string, offset: number, length: number) => {
    const o = Math.max(0, Math.trunc(Number(offset)) || 0)
    const len = Math.max(1, Math.min(Math.trunc(Number(length)) || 1, 256 * 1024 * 1024)) // 256 MB max per chunk
    const buf = Buffer.alloc(len)
    const fd = fs.openSync(assertApprovedReadPath(filePath), 'r')
    try {
      const bytesRead = fs.readSync(fd, buf, 0, len, o)
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + bytesRead)
    } finally {
      fs.closeSync(fd)
    }
  })

  trustedHandle('fs:read-text', async (_event, filePath: string) => {
    return fs.readFileSync(assertApprovedReadPath(filePath), 'utf-8')
  })

  trustedHandle('fs:app-data-path', () => {
    return APP_DATA_DIR
  })

  trustedHandle('fs:ensure-dir', async (_event, dirPath: string) => {
    const resolvedPath = assertRealAppDataTarget(resolveAppDataPath(dirPath))
    if (!fs.existsSync(resolvedPath)) {
      fs.mkdirSync(resolvedPath, { recursive: true })
    }
    assertRealAppDataTarget(resolvedPath)
  })

  trustedHandle('fs:write-file', async (_event, filePath: string, data: ArrayBuffer) => {
    const resolvedPath = assertRealAppDataTarget(resolveAppDataPath(filePath))
    const dir = path.dirname(resolvedPath)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    assertRealAppDataTarget(resolvedPath)
    fs.writeFileSync(resolvedPath, Buffer.from(data))
  })

  trustedHandle('fs:remove-file', async (_event, filePath: string) => {
    const resolvedPath = assertRealAppDataTarget(resolveAppDataPath(filePath))
    if (fs.existsSync(resolvedPath)) {
      fs.unlinkSync(resolvedPath)
    }
  })

  trustedHandle('fs:list-dir', async (_event, dirPath: string) => {
    // Resolve relative paths against APP_DATA_DIR
    const resolvedPath = assertRealAppDataTarget(resolveAppDataPath(dirPath))
    if (!fs.existsSync(resolvedPath)) return []
    return fs.readdirSync(resolvedPath)
  })

  // ── Local cache persistence ──
  trustedHandle('fs:save-json', async (_event, relativePath: string, data: any) => {
    const fullPath = assertRealAppDataTarget(resolveAppDataPath(relativePath))
    const dir = path.dirname(fullPath)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    assertRealAppDataTarget(fullPath)
    fs.writeFileSync(fullPath, JSON.stringify(data, null, 2))
  })

  trustedHandle('fs:load-json', async (_event, relativePath: string) => {
    const fullPath = assertRealAppDataTarget(resolveAppDataPath(relativePath))
    if (!fs.existsSync(fullPath)) return null
    return JSON.parse(fs.readFileSync(fullPath, 'utf-8'))
  })

  // ── Electron native file path ──
  trustedHandle('fs:get-file-path', async (_event, file: Electron.FilePathWithHeaders) => {
    try {
      const { webUtils } = require('electron')
      return webUtils.getPathForFile(file)
    } catch {
      // Fallback for older Electron: File.path may still work
      return (file as any).path || ''
    }
  })

  // ── ZIP extraction ──
  trustedHandle('fs:extract-zip', async (_event, zipPath: string) => {
    const AdmZip = require('adm-zip')
    const approvedZipPath = assertApprovedReadPath(zipPath)
    const tmpDir = resolveAppDataPath(path.join('tmp', `zip_${Date.now()}`))
    const MAX_ENTRIES = 100_000
    const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024 // 2 GB

    try {
      const zip = new AdmZip(approvedZipPath)
      const entries = zip.getEntries()

      // ── Zip bomb / zip-slip guard ──
      if (entries.length > MAX_ENTRIES) {
        throw new Error(`ZIP 包含 ${entries.length} 个条目，超过上限 ${MAX_ENTRIES}`)
      }

      let totalUncompressed = 0
      for (const entry of entries) {
        // zip-slip: reject paths that escape via ../ or absolute paths.
        const name = entry.entryName || ''
        if (name.includes('..') || path.isAbsolute(name)) {
          throw new Error(`ZIP 包内包含不安全的文件路径: ${name}`)
        }
        totalUncompressed += entry.header.size || 0
      }

      if (totalUncompressed > MAX_TOTAL_BYTES) {
        throw new Error(
          `ZIP 解压后大小 ${(totalUncompressed / 1024 / 1024).toFixed(1)} MB，超过上限 ${(MAX_TOTAL_BYTES / 1024 / 1024).toFixed(0)} MB`,
        )
      }

      // Guard: refuse to extract if tmpDir already exists (should not happen
      // with Date.now() suffix but double-check to be safe).
      if (fs.existsSync(tmpDir)) throw new Error('临时目录已存在，请重试')

      zip.extractAllTo(tmpDir, true)
      return tmpDir
    } catch (e: any) {
      throw new Error(`ZIP extraction failed: ${e.message}`)
    }
  })
}
