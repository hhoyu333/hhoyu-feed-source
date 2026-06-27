import { app, BrowserWindow, shell, session } from 'electron'
import * as path from 'path'
import * as fs from 'fs'
import { registerIpcHandlers } from './ipc'
import { buildMenu } from './menu'
import { installDesktopLogger } from './logger'
import { bootstrap } from './bootstrap'
import { startBundledRendererServer } from './bundled-renderer-server'

// Keep clinical/user data in the existing userData directory
const chromiumSessionDir = path.join(app.getPath('temp'), 'HHOYU-Electron-Session')
fs.mkdirSync(chromiumSessionDir, { recursive: true })
app.setPath('sessionData', chromiumSessionDir)
app.commandLine.appendSwitch('disk-cache-dir', path.join(chromiumSessionDir, 'Cache'))

installDesktopLogger()

// ── GPU / Rendering flags ──
app.commandLine.appendSwitch('use-gl', 'angle')
app.commandLine.appendSwitch('enable-gpu-rasterization')
// Do not force Vulkan/Skia here. On Windows Electron this can route HTML5 video
// through a GPU composition path that logs "Unsupported pixel format: -1" and
// plays audio while the frame layer stalls. ANGLE still keeps WebGL/VTK GPU-backed.
app.commandLine.appendSwitch('disable-features', 'Vulkan')

// ── Server URL Configuration ──
function getServerUrl(): string {
  if (process.env.SERVER_URL) return process.env.SERVER_URL
  if (!app.isPackaged) return 'http://127.0.0.1:5332'
  const configPath = path.join(app.getPath('home'), '.hhoyu', 'server-url')
  try {
    const config = fs.readFileSync(configPath, 'utf8').trim()
    if (config && (config.startsWith('http://') || config.startsWith('https://'))) return config
  } catch {}
  return 'https://www.hhoyu.com'
}

const IS_DEV = !app.isPackaged
const SERVER_URL = getServerUrl()
let rendererUrl = IS_DEV ? SERVER_URL : ''
let rendererOrigin = IS_DEV ? new URL(SERVER_URL).origin : ''
let closeBundledRendererServer: (() => Promise<void>) | null = null

function isAllowedRendererNavigation(url: string): boolean {
  try {
    const parsed = new URL(url)
    // Production: only the local bundled renderer origin.
    // Dev: additionally allow data:text/html for the error page shown on fail-to-load.
    if (parsed.origin === rendererOrigin) return true
    if (IS_DEV && parsed.protocol === 'data:' && parsed.pathname.startsWith('text/html')) return true
    return false
  } catch { return false }
}

function buildLoadErrorPage(errorDescription: string): string {
  const retryUrl = rendererUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><title>HHOYU Dental Imaging</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0a;color:#e5e7eb;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}main{width:min(560px,calc(100vw-48px));padding:28px;border:1px solid #374151;border-radius:16px;background:#111827}h1{margin:0 0 12px;font-size:20px}p{margin:8px 0;color:#9ca3af;line-height:1.6}code{color:#93c5fd;word-break:break-all}button{margin-top:16px;padding:10px 16px;border:0;border-radius:8px;background:#2563eb;color:white;cursor:pointer}</style></head><body><main><h1>无法连接影像工作区</h1><p>桌面端未能加载本地工作区，请重启客户端。</p><p>当前地址：<code>${retryUrl}</code></p><p>错误信息：<code>${errorDescription}</code></p><button onclick="location.href='${retryUrl}'">重新连接</button></main></body></html>`
}

if (IS_DEV) {
  app.on('certificate-error', (event, _webContents, url, _error, _certificate, callback) => {
    if (url.startsWith(SERVER_URL)) { event.preventDefault(); callback(true); return }
    callback(false)
  })
}

let mainWindow: BrowserWindow | null = null

function createWindow(): BrowserWindow {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'HHOYU Dental Imaging',
    icon: path.join(__dirname, '..', 'resources', 'icon.png'),
    backgroundColor: '#0a0a0a',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: !IS_DEV,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  })

  buildMenu(mainWindow)

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
    if (IS_DEV && process.env.HHOYU_OPEN_DEVTOOLS === '1') {
      mainWindow?.webContents.openDevTools({ mode: 'detach' })
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') || url.startsWith('http:')) shell.openExternal(url)
    return { action: 'deny' }
  })

  // Enable SharedArrayBuffer via COOP/COEP headers
  session.defaultSession!.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
      },
    })
  })

  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    console.log(`[Renderer:${level}] ${message} (${sourceId}:${line})`)
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedRendererNavigation(url)) event.preventDefault()
  })

  mainWindow.webContents.on('did-fail-load', (_event, _errorCode, errorDescription, _validatedURL, isMainFrame) => {
    if (!isMainFrame) return
    mainWindow?.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildLoadErrorPage(errorDescription))}`)
  })

  mainWindow.loadURL(rendererUrl).catch(error => {
    console.error(`[Desktop] Failed to load ${rendererUrl}:`, error.message)
  })

  mainWindow.on('closed', () => { mainWindow = null })

  return mainWindow
}

// ── App lifecycle ──
app.whenReady().then(async () => {
  if (!IS_DEV) {
    const renderer = await startBundledRendererServer(path.join(process.resourcesPath, 'renderer'), SERVER_URL)
    rendererUrl = renderer.url
    rendererOrigin = new URL(rendererUrl).origin
    closeBundledRendererServer = renderer.close
    console.log(`[Desktop] Bundled renderer listening at ${rendererUrl}; proxy target ${SERVER_URL}`)
  }

  // Register IPC before bootstrap so engine-bridge can accept health checks
  registerIpcHandlers(rendererOrigin)

  // Bootstrap: start engine worker, verify health, then create window
  const result = await bootstrap(createWindow)
  if (!result.engineReady) {
    console.warn('[App] Engine not available — imaging features will be limited')
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('quit', () => {
  if (closeBundledRendererServer) {
    void closeBundledRendererServer().catch(() => {})
  }

  // Stop the engine heartbeat on quit
  const { stopHeartbeat, stopEngine } = require('./bootstrap')
  stopHeartbeat()
  // stopEngine() is async (awaits worker.terminate()). The quit hook is
  // synchronous and the process is exiting, so we fire-and-forget; the worker
  // thread is reclaimed by the OS as the main process tears down. The Promise
  // is swallowed to avoid an unhandledRejection during shutdown.
  void stopEngine().catch(() => {})

  // Terminate imaging workers so their native contexts are released.
  try {
    const { terminateWindowsVtkWorker, destroySerialImagingWorker } = require('./ipc/imaging')
    terminateWindowsVtkWorker()
    destroySerialImagingWorker()
  } catch { /* worker management not critical during shutdown */ }
})

// Prevent multiple instances
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}
