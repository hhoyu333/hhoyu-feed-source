import { ipcMain, app } from 'electron'

export function registerAppHandlers(): void {
  ipcMain.handle('app:version', () => {
    return app.getVersion()
  })

  ipcMain.handle('app:platform', () => {
    return process.platform
  })

  ipcMain.handle('app:quit', () => {
    app.quit()
  })
}
