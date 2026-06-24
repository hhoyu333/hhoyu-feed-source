import { app } from 'electron'
import { trustedHandle } from './guard'

// Reuse the same native module loader as imaging.ts for GPU queries.
let _nativeMod: any = undefined
function getNativeMod(): any {
  if (_nativeMod !== undefined) return _nativeMod
  try {
    const { getNativeModule } = require('./imaging')
    _nativeMod = getNativeModule() ?? null
  } catch { _nativeMod = null }
  return _nativeMod
}

export function registerGpuHandlers(): void {
  trustedHandle('gpu:get-info', async () => {
    const info = {
      vendor: 'Unknown',
      renderer: 'Unknown',
      memoryMB: 0,
    }

    try {
      const gpuInfo = (await app.getGPUInfo('basic')) as {
        gpuDevice?: Array<{ vendorId?: number; deviceString?: string }>
      }
      if (gpuInfo?.gpuDevice && gpuInfo.gpuDevice.length > 0) {
        const device = gpuInfo.gpuDevice[0]
        info.vendor = device.vendorId?.toString() || 'Unknown'
        info.renderer = device.deviceString || 'Unknown'
      }
    } catch {
      // getGPUInfo may not be available on all platforms.
    }

    return info
  })

  trustedHandle('gpu:get-usage', () => {
    const mod = getNativeMod()
    if (!mod?.gpuMemoryUsage) {
      return { available: false }
    }

    try {
      const result = mod.gpuMemoryUsage()
      if (!result?.available) {
        return { available: false }
      }
      return {
        available: true,
        usedBytes: result.usedBytes ?? 0,
        budgetBytes: result.budgetBytes ?? 0,
        usedMB: result.usedBytes != null ? Math.round(result.usedBytes / 1024 / 1024) : 0,
        budgetMB: result.budgetBytes != null ? Math.round(result.budgetBytes / 1024 / 1024) : 0,
      }
    } catch {
      return { available: false }
    }
  })
}
