import { shell } from 'electron'
import { registerAuthHandlers } from './auth'
import { registerFsHandlers } from './fs'
import { registerGpuHandlers } from './gpu'
import { registerUpdaterHandlers } from './updater'
import { registerAppHandlers } from './app'
import { registerImagingHandlers } from './imaging'
import { registerEngineIpcHandlers } from './engine-bridge'
import { setTrustedOrigin, trustedHandle } from './guard'

/**
 * Register all IPC handlers.
 * @param trustedOrigin  The allowed renderer origin for sender-frame checks.
 *                       In dev this is typically http://127.0.0.1:5332;
 *                       in production it is the configured server URL.
 */
export function registerIpcHandlers(trustedOrigin: string): void {
  setTrustedOrigin(trustedOrigin)

  trustedHandle('app:open-external', async (_event, url: string) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
      throw new Error('Invalid external URL')
    }
    await shell.openExternal(url)
    return true
  })

  registerAuthHandlers()
  registerFsHandlers()
  registerGpuHandlers()
  registerUpdaterHandlers()
  registerAppHandlers()
  registerImagingHandlers()
  registerEngineIpcHandlers()
}
