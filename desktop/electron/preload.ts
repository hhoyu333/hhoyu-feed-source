import { contextBridge, ipcRenderer, webUtils } from 'electron'

/**
 * HHOYU Desktop — Preload API
 *
 * Exposes a minimal, typed API surface via contextBridge.
 * The renderer accesses these through `window.electronAPI`.
 * All file I/O and system operations stay in the main process.
 */

export interface ElectronAPI {
  // Auth
  auth: {
    login: (username: string, password: string) => Promise<{ token: string; user: Record<string, unknown> }>
    getToken: () => Promise<string | null>
    setToken: (token: string) => Promise<void>
    clearToken: () => Promise<void>
    getUser: () => Promise<Record<string, unknown> | null>
  }

  // File system
  fs: {
    selectDirectory: () => Promise<string | null>
    selectFile: (filters?: Array<{name: string, extensions: string[]}>) => Promise<string | null>
    scanDicomFiles: (dirPath: string) => Promise<Array<{ path: string; name: string; size: number }>>
	    readFileBuffer: (filePath: string) => Promise<ArrayBuffer>
	    readPartialBuffer: (filePath: string, maxBytes: number) => Promise<ArrayBuffer>
	    readFileChunk: (filePath: string, offset: number, length: number) => Promise<ArrayBuffer>
	    readFileText: (filePath: string) => Promise<string>
    getAppDataPath: () => Promise<string>
    ensureDir: (dirPath: string) => Promise<void>
    writeFile: (filePath: string, data: ArrayBuffer) => Promise<void>
    removeFile: (filePath: string) => Promise<void>
    listDir: (dirPath: string) => Promise<string[]>
    saveJson: (relativePath: string, data: any) => Promise<void>
    loadJson: (relativePath: string) => Promise<any>
    getFilePath: (file: File) => Promise<string>       // Electron webUtils.getPathForFile
    extractZip: (zipPath: string) => Promise<string>    // 解压到临时目录，返回路径
  }

	  // GPU
	  gpu: {
	    getInfo: () => Promise<{ vendor: string; renderer: string; memoryMB: number }>
	    getUsage: () => Promise<{ available: boolean; usedBytes?: number; budgetBytes?: number; usedMB?: number; budgetMB?: number }>
	  }

  // Updater
  updater: {
    checkForUpdates: () => Promise<void>
    onUpdateAvailable: (callback: (info: { version: string }) => void) => void
    onUpdateDownloaded: (callback: () => void) => void
    installUpdate: () => void
  }

  // Imaging Core
  imaging: {
    scanFolder: (folderPath: string) => Promise<any>
    loadSeries: (filePaths: string[]) => Promise<any>
    getSlice: (handleId: string, plane: string, index: number) => Promise<any>
    getMprSlice: (handleId: string, plane: string, index: number, origin?: any, normal?: any) => Promise<any>
    getArbitrarySlice: (handleId: string, origin: any, normal: any, sizeMm: number, outputPx: number) => Promise<any>
    getArbitrarySlicesBatch: (
      handleId: string,
      requests: Array<{
        origin: any
        normal: any
        role?: 'previous' | 'current' | 'next'
        curveIndex?: number
        requestId?: number
      }>,
      sizeMm: number,
      outputPx: number,
    ) => Promise<any>
    getMprTriple: (handleId: string, center: any, outputPx: number) => Promise<any>
    createPreview: (handleId: string, quality: string) => Promise<any>
    getVolumeRawBuffer: (handleId: string) => Promise<ArrayBuffer>
    getVolumeInfo: (handleId: string) => Promise<any>
    resampleIsotropic: (handleId: string, targetSpacing: number) => Promise<any>
    releaseVolume: (handleId: string) => Promise<any>
    getNativeVolumeStats: () => Promise<any>
    calculateLength: (p0: any, p1: any) => Promise<any>
    calculateAngle: (p0: any, p1: any, p2: any) => Promise<any>
    calculateRoiArea: (points: any[]) => Promise<any>
    interpolateCanal: (points: any[], side: string) => Promise<any>
    distanceToCanal: (point: any, canal: any, threshold?: number) => Promise<any>
    exportImage: (pixelData: ArrayBuffer, width: number, height: number, quality: number, format: string) => Promise<any>
    exportThresholdStl: (handleId: string, options?: { threshold?: number; smoothingIterations?: number; decimationReduction?: number; fileName?: string }) => Promise<any>
    extractLabelmapMesh: (entry: {
      binaryPath: string
      dimensions: number[]
      spacing: number[]
      origin: number[]
      direction: number[]
    }, segmentIndex?: number, smoothingIterations?: number) => Promise<any>
    extractAutoBoneMesh: (handleId: string, options?: { threshold?: number; smoothingIterations?: number; cropMarginVoxel?: number; keepLargestComponents?: number; minComponentVoxelCount?: number; metalThreshold?: number }) => Promise<any>
    // ITK bridge (Phase 1)
    itkScanFolder: (folderPath: string) => Promise<any>
    itkLoadSeries: (folderPath: string, seriesUid: string) => Promise<any>
    itkLoadSeriesFromFiles: (filePaths: string[]) => Promise<any>
    // VTK volume renderer (Phase 3)
    vtkInit: (width: number, height: number) => Promise<any>
    vtkSetVolume: (handleId: string) => Promise<any>
    vtkSetPreset: (preset: number) => Promise<any>
    vtkSetCamera: (pos: number[], focal: number[], up: number[]) => Promise<any>
    vtkSetClip: (origin: number[], normal: number[]) => Promise<any>
    vtkRender: (width: number, height: number) => Promise<any>
    vtkSetMode: (mode: number) => Promise<any>
    vtkSetSlice: (plane: number, index: number) => Promise<any>
    vtkSetWindowLevel: (window: number, level: number) => Promise<any>
    vtkAddCanalPoint: (side: number, x: number, y: number, z: number) => Promise<any>
    vtkClearCanal: (side: number) => Promise<any>
    vtkSetCanalSide: (side: number) => Promise<any>
    vtkSetCanalPoints: (side: number, points: number[], radius: number, visible: boolean) => Promise<any>
    vtkSetImplants: (values: number[]) => Promise<any>
    vtkResize: (w: number, h: number) => Promise<any>
    vtkDestroy: () => Promise<any>
    // Panoramic (Phase 4)
    panoramicDetectArch: (handleId: string) => Promise<any>
    panoramicCompute: (handleId: string, curvePoints: any[], stripWidth: number, outputHeight: number, projectionMode?: 'mip' | 'average', surfaceOffsetMm?: number, crossSectionLineAngleDeg?: number) => Promise<any>
    // Nerve canal (Phase 5)
    nerveCanalDetect: (handleId: string) => Promise<any>
    // CPU Renderer
    cpuRenderFrame: (handleId: string, mode: number, plane: number, sliceIndex: number, window: number, level: number) => Promise<{data: ArrayBuffer, width: number, height: number, error?: string}>
    cpuRenderMprTriple: (handleId: string, cx: number, cy: number, cz: number, outputPx: number, window: number, level: number) => Promise<{axial: any, coronal: any, sagittal: any, error?: string}>
    // ── Imaging Engine (Batch B) ──
    enginePing: () => Promise<{ pong: boolean; timestamp: number }>
    engineHealth: () => Promise<{ status: string; uptime: number }>
    engineEcho: (payload: any) => Promise<{ echo: any; received: boolean }>
    /** Generic stateful command router (Batch B Step 2). Send { command, args? }. */
    engineCommand: (payload: { command: string; args?: any[] }) => Promise<any>
  },

  // App
  app: {
    getVersion: () => Promise<string>
    getPlatform: () => Promise<NodeJS.Platform>
    openExternal: (url: string) => Promise<boolean>
    quit: () => void
  }
}

const api: ElectronAPI = {
  auth: {
    login: (username, password) => ipcRenderer.invoke('auth:login', username, password),
    getToken: () => ipcRenderer.invoke('auth:get-token'),
    setToken: (token) => ipcRenderer.invoke('auth:set-token', token),
    clearToken: () => ipcRenderer.invoke('auth:clear-token'),
    getUser: () => ipcRenderer.invoke('auth:get-user'),
  },
  fs: {
    selectDirectory: () => ipcRenderer.invoke('fs:select-directory'),
    selectFile: (filters) => ipcRenderer.invoke('fs:select-file', filters),
    scanDicomFiles: (dirPath) => ipcRenderer.invoke('fs:scan-dicom', dirPath),
    readFileBuffer: (filePath) => ipcRenderer.invoke('fs:read-buffer', filePath),
	    readPartialBuffer: (filePath, maxBytes) => ipcRenderer.invoke('fs:read-partial', filePath, maxBytes),
	    readFileChunk: (filePath, offset, length) => ipcRenderer.invoke('fs:read-file-chunk', filePath, offset, length),
	    readFileText: (filePath) => ipcRenderer.invoke('fs:read-text', filePath),
    getAppDataPath: () => ipcRenderer.invoke('fs:app-data-path'),
    ensureDir: (dirPath) => ipcRenderer.invoke('fs:ensure-dir', dirPath),
    writeFile: (filePath, data) => ipcRenderer.invoke('fs:write-file', filePath, data),
    removeFile: (filePath) => ipcRenderer.invoke('fs:remove-file', filePath),
    listDir: (dirPath) => ipcRenderer.invoke('fs:list-dir', dirPath),
    saveJson: (relativePath, data) => ipcRenderer.invoke('fs:save-json', relativePath, data),
    loadJson: (relativePath) => ipcRenderer.invoke('fs:load-json', relativePath),
    getFilePath: (file) => {
      try { return webUtils.getPathForFile(file) } 
      catch { return (file as any).path || '' }
    },
    extractZip: (zipPath) => ipcRenderer.invoke('fs:extract-zip', zipPath),
  },
  gpu: {
    getInfo: () => ipcRenderer.invoke('gpu:get-info'),
    getUsage: () => ipcRenderer.invoke('gpu:get-usage'),
  },
  updater: {
    checkForUpdates: () => ipcRenderer.invoke('updater:check'),
    onUpdateAvailable: (callback) => {
      ipcRenderer.on('updater:available', (_event, info) => callback(info))
    },
    onUpdateDownloaded: (callback) => {
      ipcRenderer.on('updater:downloaded', () => callback())
    },
    installUpdate: () => ipcRenderer.invoke('updater:install'),
  },
  imaging: {
    scanFolder: (folderPath) => ipcRenderer.invoke('imaging:scan-folder', folderPath),
    loadSeries: (filePaths) => ipcRenderer.invoke('imaging:load-series', filePaths),
    getSlice: (handleId, plane, index) => ipcRenderer.invoke('imaging:get-slice', handleId, plane, index),
    getMprSlice: (handleId, plane, index, origin, normal) => ipcRenderer.invoke('imaging:get-mpr-slice', handleId, plane, index, origin, normal),
    getArbitrarySlice: (handleId, origin, normal, sizeMm, outputPx) => ipcRenderer.invoke('imaging:get-arbitrary-slice', handleId, origin, normal, sizeMm, outputPx),
    getArbitrarySlicesBatch: (handleId, requests, sizeMm, outputPx) => ipcRenderer.invoke('imaging:get-arbitrary-slices-batch', handleId, requests, sizeMm, outputPx),
    getMprTriple: (handleId, center, outputPx) => ipcRenderer.invoke('imaging:get-mpr-triple', handleId, center, outputPx),
    createPreview: (handleId, quality) => ipcRenderer.invoke('imaging:create-preview', handleId, quality),
    getVolumeRawBuffer: (handleId) => ipcRenderer.invoke('imaging:get-volume-raw-buffer', handleId),
    getVolumeInfo: (handleId) => ipcRenderer.invoke('imaging:get-volume-info', handleId),
    resampleIsotropic: (handleId, targetSpacing) => ipcRenderer.invoke('imaging:resample-isotropic', handleId, targetSpacing),
    releaseVolume: (handleId) => ipcRenderer.invoke('imaging:release-volume', handleId),
    getNativeVolumeStats: () => ipcRenderer.invoke('imaging:native-volume-stats'),
    calculateLength: (p0, p1) => ipcRenderer.invoke('imaging:calculate-length', p0, p1),
    calculateAngle: (p0, p1, p2) => ipcRenderer.invoke('imaging:calculate-angle', p0, p1, p2),
    calculateRoiArea: (points) => ipcRenderer.invoke('imaging:calculate-roi-area', points),
    interpolateCanal: (points, side) => ipcRenderer.invoke('imaging:interpolate-canal', points, side),
    distanceToCanal: (point, canal, threshold) => ipcRenderer.invoke('imaging:distance-canal', point, canal, threshold),
    exportImage: (pixelData, width, height, quality, format) => ipcRenderer.invoke('imaging:export-image', pixelData, width, height, quality, format),
    exportThresholdStl: (handleId, options) => ipcRenderer.invoke('imaging:export-threshold-stl', handleId, options || {}),
    extractLabelmapMesh: (entry: any, segmentIndex = 1, smoothingIterations = 20) =>
      ipcRenderer.invoke('imaging:extract-labelmap-mesh', entry, segmentIndex, smoothingIterations),
    extractAutoBoneMesh: (handleId, options) =>
      ipcRenderer.invoke('imaging:extract-auto-bone-mesh', handleId, options || {}).then((result: any) => {
        if (result?.metal?.triangleCount) {
          console.log('[Mesh Preload] result metal triangleCount:', result.metal.triangleCount)
        }
        return result
      }),
    // ITK bridge
    itkScanFolder: (folderPath) => ipcRenderer.invoke('imaging:itk-scan-folder', folderPath),
    itkLoadSeries: (folderPath, seriesUid) => ipcRenderer.invoke('imaging:itk-load-series', folderPath, seriesUid),
    itkLoadSeriesFromFiles: (filePaths) => ipcRenderer.invoke('imaging:itk-load-series-from-files', filePaths),
    // VTK volume renderer
    vtkInit: (width, height) => ipcRenderer.invoke('imaging:vtk-init', width, height),
    vtkSetVolume: (handleId) => ipcRenderer.invoke('imaging:vtk-set-volume', handleId),
    vtkSetPreset: (preset) => ipcRenderer.invoke('imaging:vtk-set-preset', preset),
    vtkSetCamera: (pos, focal, up) => ipcRenderer.invoke('imaging:vtk-set-camera', pos, focal, up),
    vtkSetClip: (origin, normal) => ipcRenderer.invoke('imaging:vtk-set-clip', origin, normal),
    vtkRender: (width, height) => ipcRenderer.invoke('imaging:vtk-render', width, height),
    vtkSetMode: (mode) => ipcRenderer.invoke('imaging:vtk-set-mode', mode),
    vtkSetSlice: (plane, index) => ipcRenderer.invoke('imaging:vtk-set-slice', plane, index),
    vtkSetWindowLevel: (window, level) => ipcRenderer.invoke('imaging:vtk-set-window-level', window, level),
    vtkAddCanalPoint: (side, x, y, z) => ipcRenderer.invoke('imaging:vtk-add-canal-point', side, x, y, z),
    vtkClearCanal: (side) => ipcRenderer.invoke('imaging:vtk-clear-canal', side),
    vtkSetCanalSide: (side) => ipcRenderer.invoke('imaging:vtk-set-canal-side', side),
    vtkSetCanalPoints: (side, points, radius, visible) => ipcRenderer.invoke('imaging:vtk-set-canal-points', side, points, radius, visible),
    vtkSetImplants: (values) => ipcRenderer.invoke('imaging:vtk-set-implants', values),
    vtkResize: (w, h) => ipcRenderer.invoke('imaging:vtk-resize', w, h),
    vtkDestroy: () => ipcRenderer.invoke('imaging:vtk-destroy'),
    // Panoramic
    panoramicDetectArch: (handleId) => ipcRenderer.invoke('imaging:panoramic-detect-arch', handleId),
    panoramicCompute: (handleId, curvePoints, stripWidth, outputHeight, projectionMode, surfaceOffsetMm, crossSectionLineAngleDeg) => ipcRenderer.invoke('imaging:panoramic-compute', handleId, curvePoints, stripWidth, outputHeight, projectionMode, surfaceOffsetMm, crossSectionLineAngleDeg),
    // Nerve canal
    nerveCanalDetect: (handleId) => ipcRenderer.invoke('imaging:nerve-canal-detect', handleId),
    // CPU Renderer
    cpuRenderFrame: (handleId, mode, plane, sliceIndex, window, level) =>
      ipcRenderer.invoke('imaging:cpu-render-frame', handleId, mode, plane, sliceIndex, window, level),
    cpuRenderMprTriple: (handleId, cx, cy, cz, outputPx, window, level) =>
      ipcRenderer.invoke('imaging:cpu-render-mpr-triple', handleId, cx, cy, cz, outputPx, window, level),
    // ── Imaging Engine (Batch B) ──
    enginePing: () => ipcRenderer.invoke('imaging:engine-ping'),
    engineHealth: () => ipcRenderer.invoke('imaging:engine-health'),
    engineEcho: (payload) => ipcRenderer.invoke('imaging:engine-echo', payload),
    engineCommand: (payload) => ipcRenderer.invoke('imaging:engine-command', payload),
  },
  app: {
    getVersion: () => ipcRenderer.invoke('app:version'),
    getPlatform: () => ipcRenderer.invoke('app:platform'),
    openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
    quit: () => ipcRenderer.invoke('app:quit'),
  },
}

contextBridge.exposeInMainWorld('electronAPI', api)
