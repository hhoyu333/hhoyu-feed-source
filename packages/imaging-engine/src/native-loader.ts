// ── Native Core Loader ──
// Safe, lazy-loading bridge to hhoyu_imaging_core.node
// Used by Engine Worker only. Never loaded in the Renderer process.
// Failure is silent — worker stays alive, renderer uses VTK.js fallback.

import { join, delimiter, dirname } from 'path'
import { readdirSync, existsSync } from 'fs'

// ── DLL search path MUST be set at module load time ──
// Windows: process.env.PATH does NOT affect dlopen DLL search.
// Must use addDllDirectory BEFORE any require() loads DLLs.
function initWorkerDllPath(): void {
  if (process.platform !== 'win32') return
  const dllDir = join(__dirname, '..', '..', 'imaging-core', 'target', 'release')
  try { (process as any).addDllDirectory?.(dllDir) } catch { /* OK */ }
  process.env.PATH = dllDir + delimiter + (process.env.PATH ?? '')
}
initWorkerDllPath()

let nativeModule: any = null
let loadAttempted = false
let loadError: string | null = null
let loadErrorDetail: Record<string, any> | null = null
let diag: Record<string, any> = {}

const isProd = process.env.NODE_ENV === 'production'

export function loadNativeCore(): any {
  if (loadAttempted) {
    if (nativeModule) return nativeModule
    return null
  }
  loadAttempted = true

  const nodeFile = join(
    __dirname, '..', '..', 'imaging-core', 'target', 'release', 'hhoyu_imaging_core.node'
  )
  const nativeDir = dirname(nodeFile)
  const bridgeDll = join(nativeDir, 'hhoyu_itk_bridge.dll')
  const vtkCore = join(nativeDir, 'vtkCommonCore-9.3.dll')
  const itkCore = join(nativeDir, 'ITKCommon-5.4.dll')
  const vtkModeling = join(nativeDir, 'vtkFiltersModeling-9.3.dll')

  diag = {
    cwd: process.cwd(),
    dirname: __dirname,
    nodePath: nodeFile,
    nativeDir,
    nodeExists: existsSync(nodeFile),
    bridgeDllExists: existsSync(bridgeDll),
    vtkCoreExists: existsSync(vtkCore),
    itkCoreExists: existsSync(itkCore),
    vtkModelingExists: existsSync(vtkModeling),
    pathIncludesNativeDir: (process.env.PATH ?? '').includes(nativeDir),
    pathHead: (process.env.PATH ?? '').split(delimiter).slice(0, 5),
    processVersion: process.version,
    arch: process.arch,
    platform: process.platform,
  }

  try {
    const dlls = readdirSync(nativeDir).filter(f => f.endsWith('.dll'))
    diag.dllCountInDir = dlls.length
  } catch { diag.dllCountInDir = -1 }

  if (!diag.nodeExists) {
    loadError = 'node file not found'
    return null
  }

  try {
    nativeModule = require(nodeFile)
    if (!isProd) {
      const funcs = Object.keys(nativeModule).filter(k => typeof nativeModule[k] === 'function')
      console.log(`[NativeCore] loaded ${funcs.length} NAPI functions`)
    }
    return nativeModule
  } catch (e: any) {
    loadError = e?.message ?? 'unknown'
    loadErrorDetail = {
      code: e?.code ?? null,
      message: e?.message ?? 'unknown',
      stack: e?.stack?.slice?.(0, 800) ?? null,
      errno: e?.errno ?? null,
      syscall: e?.syscall ?? null,
    }
    console.error('[NativeCore] LOAD FAILED')
    console.error('[NativeCore]   code:', loadErrorDetail.code)
    console.error('[NativeCore]   message:', loadErrorDetail.message)
    return null
  }
}

export function nativeCoreStatus() {
  return {
    loaded: nativeModule !== null,
    attempted: loadAttempted,
    error: loadError,
    errorDetail: loadErrorDetail,
    diag,
    apiCount: nativeModule
      ? Object.keys(nativeModule).filter(k => typeof nativeModule[k] === 'function').length
      : 0,
  }
}
