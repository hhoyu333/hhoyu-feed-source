import { lazy, Suspense } from 'react'

const DesktopDicomPage = lazy(() => import('./DesktopDicomPage.jsx'))

function DesktopDownloadNotice() {
  return (
    <div className="min-h-screen bg-white px-6 py-16 dark:bg-black">
      <div className="mx-auto max-w-xl rounded-3xl border border-gray-200 bg-white p-8 text-center shadow-sm dark:border-gray-800 dark:bg-gray-950">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-600">HHOYU Dental Imaging</p>
        <h1 className="mt-4 text-2xl font-bold text-gray-900 dark:text-white">CBCT 影像工作区仅在桌面端提供</h1>
        <p className="mt-4 text-sm leading-7 text-gray-500 dark:text-gray-400">
          浏览器不会加载、解析或计算 DICOM / CBCT 影像。请下载桌面端，使用本机原生影像引擎完成浏览、MPR、三维重建和牙弓 CPR。
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <a
            href="/downloads/HHOYU-Dental-Imaging-win-x64.exe"
            download
            className="inline-flex h-11 items-center justify-center rounded-full bg-blue-600 px-6 text-sm font-bold text-white hover:bg-blue-700"
          >
            <span>🪟</span> 下载 Windows 桌面端
          </a>
          <a
            href="/downloads/HHOYU-Dental-Imaging-mac-arm64.dmg"
            download
            className="inline-flex h-11 items-center justify-center rounded-full bg-gray-800 px-6 text-sm font-bold text-white hover:bg-gray-900 dark:bg-gray-200 dark:text-gray-900 dark:hover:bg-gray-300"
          >
            <span>🍎</span> 下载 Mac 桌面端
          </a>
        </div>
      </div>
    </div>
  )
}

export default function DicomPage() {
  const isElectron = !!(window.electronAPI?.imaging && window.electronAPI?.fs)
  // Browser builds intentionally do not load or mount the medical imaging workspace.
  if (!isElectron) return <DesktopDownloadNotice />
  return (
    <Suspense fallback={<div className="min-h-screen bg-black text-gray-300 flex items-center justify-center">正在启动桌面影像工作区...</div>}>
      <DesktopDicomPage />
    </Suspense>
  )
}
