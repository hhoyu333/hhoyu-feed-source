import { useState } from 'react'

function acceptFiles(files) {
  const fileList = Array.from(files || [])
  const accepted = fileList.filter(file => /\.(dcm|ima|zip)$/i.test(file.name))
  return { accepted, rejectedCount: fileList.length - accepted.length }
}

export default function DicomUploader({ files, status, busy, onFilesChange, onClear, onSelectFolder, onSelectZip, onLoad, isElectron, folderPath }) {
  const [dragActive, setDragActive] = useState(false)

  const parentDirectory = (filePath = '') => {
    const normalized = filePath.replace(/\\/g, '/')
    const index = normalized.lastIndexOf('/')
    return index > 0 ? normalized.slice(0, index) : ''
  }

  const selectFolder = async () => {
    if (busy) return
    try {
      const dir = await window.electronAPI.fs.selectDirectory()
      if (dir) onSelectFolder?.(dir)
    } catch {}
  }

  const selectZip = async () => {
    if (busy) return
    try {
      const zipPath = await window.electronAPI.fs.selectFile([{ name: 'ZIP 压缩包', extensions: ['zip'] }])
      if (zipPath) onSelectZip?.(zipPath)
    } catch {}
  }

  const routeDroppedFiles = async (selected) => {
    const fileList = Array.from(selected || [])
    if (fileList.length === 0) return
    const first = fileList[0]
    const filePath = await window.electronAPI?.fs?.getFilePath?.(first)
    if (filePath) {
      if (/\.zip$/i.test(first.name)) {
        onFilesChange([first], Math.max(0, fileList.length - 1))
        onSelectZip?.(filePath)
        return
      }

      try {
        await window.electronAPI.fs.listDir(filePath)
        onFilesChange([], 0)
        onSelectFolder?.(filePath)
        return
      } catch {}

      if (/\.(dcm|ima)$/i.test(first.name)) {
        const { accepted, rejectedCount } = acceptFiles(fileList)
        onFilesChange(accepted, rejectedCount)
        const directory = parentDirectory(filePath)
        if (directory) onSelectFolder?.(directory)
        return
      }
    }

    const { accepted, rejectedCount } = acceptFiles(fileList)
    onFilesChange(accepted, rejectedCount)
  }

  if (!isElectron) {
    return (
      <section className="p-4 border-b border-gray-200 dark:border-gray-800">
        <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100 mb-3">桌面医学影像工作站</h2>
        <div className="rounded-lg border border-blue-200 bg-blue-50 dark:border-blue-900 dark:bg-blue-950/30 px-4 py-4">
          <p className="text-sm font-bold text-blue-900 dark:text-blue-100">原始 DICOM 仅允许在桌面客户端本地打开</p>
          <p className="mt-2 text-xs leading-relaxed text-blue-700 dark:text-blue-200">
            网页端不接收 CBCT / DICOM 原始文件。请使用 HHOYU Dental Imaging Client 完成本地解析、MPR、3D 查看和标注，再按需上传脱敏后的轻量病例素材。
          </p>
          <a
            href="/downloads/HHOYU-Dental-Imaging-Windows-Beta.exe"
            download
            className="mt-4 inline-flex h-10 items-center rounded-full bg-blue-600 px-4 text-xs font-bold text-white transition-colors hover:bg-blue-700"
          >
            下载 Windows 桌面客户端 Beta
          </a>
          <p className="mt-3 text-xs leading-relaxed text-blue-700 dark:text-blue-200">
            当前为 Windows 测试版。首次安装可能显示“未知发布者”提示，请仅从 HHOYU 官网下载。
          </p>
          <p className="mt-3 text-xs text-blue-700 dark:text-blue-200">仅用于辅助展示与交流，不替代医生诊断。</p>
        </div>
      </section>
    )
  }

  return (
    <section className="p-4 border-b border-gray-200 dark:border-gray-800">
      <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100 mb-3">影像序列导入</h2>
      <div
        onDragEnter={event => { event.preventDefault(); setDragActive(true) }}
        onDragOver={event => { event.preventDefault(); setDragActive(true) }}
        onDragLeave={event => { event.preventDefault(); setDragActive(false) }}
        onDrop={event => { event.preventDefault(); setDragActive(false); routeDroppedFiles(event.dataTransfer.files) }}
        onClick={selectFolder}
        className={`min-h-36 border border-dashed rounded-lg flex flex-col items-center justify-center px-4 text-center cursor-pointer transition-colors ${
          dragActive ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30' : 'border-gray-300 dark:border-gray-700 hover:border-blue-400'
        }`}
      >
        <svg className="w-8 h-8 text-gray-400 mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 16V4m0 0L8 8m4-4l4 4M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" />
        </svg>
        <p className="text-sm font-medium text-gray-700 dark:text-gray-200">拖入 DICOM 文件夹、.dcm 文件或 .zip 序列</p>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
          点击此处选择文件夹 · 与下方按钮共用同一导入流程
        </p>
      </div>

      <div className="mt-3 text-xs text-gray-500 dark:text-gray-400">
        已选择 <span className="font-semibold text-gray-900 dark:text-gray-100">{files.length}</span> 个文件
        {folderPath && <span className="ml-2 text-green-600">| 📁 {folderPath.split('/').pop()}</span>}
        {status && <p className="mt-2 rounded-md bg-gray-50 dark:bg-gray-900 px-3 py-2">{status}</p>}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button onClick={selectZip} disabled={busy} className="px-4 h-9 rounded-full bg-amber-600 hover:bg-amber-500 disabled:opacity-45 text-white text-sm font-bold transition-colors">
          📦 选择 ZIP
        </button>
        <button onClick={selectFolder} disabled={busy} className="px-4 h-9 rounded-full bg-green-600 hover:bg-green-500 disabled:opacity-45 text-white text-sm font-bold transition-colors">
          📂 选择文件夹
        </button>
        <button onClick={onLoad} disabled={busy || !folderPath} className="px-4 h-9 rounded-full bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-white text-sm font-bold transition-colors">
          🚀 本地加载
        </button>
        <button onClick={onClear} disabled={busy} className="px-4 h-9 rounded-full text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-900 text-sm font-medium transition-colors">
          清空
        </button>
      </div>
    </section>
  )
}
