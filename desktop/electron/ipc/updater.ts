import { ipcMain } from 'electron'
import { autoUpdater } from 'electron-updater'

export function registerUpdaterHandlers(): void {
  // Auto-updater ready for future use.
  // Actual update server URL is configured in electron-builder.yml publish section.

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false

  autoUpdater.on('update-available', (info) => {
    // Notify renderer
    const windows = require('electron').BrowserWindow.getAllWindows()
    for (const win of windows) {
      win.webContents.send('updater:available', { version: info.version })
    }
  })

  autoUpdater.on('update-downloaded', () => {
    const windows = require('electron').BrowserWindow.getAllWindows()
    for (const win of windows) {
      win.webContents.send('updater:downloaded')
    }
  })

  ipcMain.handle('updater:check', async () => {
    try {
      await autoUpdater.checkForUpdates()
    } catch {
      // Update server unavailable — silently ignore
    }
  })

  ipcMain.handle('updater:install', () => {
    autoUpdater.quitAndInstall()
  })
}
