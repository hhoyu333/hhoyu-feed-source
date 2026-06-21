import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { useNavigate } from 'react-router-dom'
import DicomUploader from '../../components/dicom/DicomUploader.jsx'
import DicomMetadataPanel from '../../components/dicom/DicomMetadataPanel.jsx'
import Dicom3DPreview from '../../components/dicom/Dicom3DPreview.jsx'
import CpuNativeViewer from '../../components/dicom/CpuNativeViewer.jsx'
import CornerstoneViewportLayout from '../../components/dicom/CornerstoneViewportLayout.tsx'
import AIDicomCasePanel from '../../components/dicom/AIDicomCasePanel.tsx'
import { createIsotropicPlan, loadCbctDevicePresets, resolveCbctDevicePreset } from '../../services/dicom/cbctDevicePresets.js'

const clamp01 = value => Math.max(0, Math.min(1, value))

function dataUrlToBlob(dataUrl) {
  const [header, base64] = dataUrl.split(',')
  const mime = header.match(/data:(.*?);base64/)?.[1] || 'image/png'
  const binary = atob(base64 || '')
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type: mime })
}

export default function DesktopDicomPage() {
  const { apiCall } = useAuth()
  const { toast } = useToast()
  const navigate = useNavigate()
  const [files, setFiles] = useState([])
  const [status, setStatus] = useState('请选择 DICOM 文件或 ZIP 序列')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [selectedSeriesIndex, setSelectedSeriesIndex] = useState(0)
  const [sliceIndex, setSliceIndex] = useState(0)
  const [volumeStatus, setVolumeStatus] = useState('')
  const [viewerMode, setViewerMode] = useState('cornerstoneMpr')
  const [annotations, setAnnotations] = useState([])
  const [panelOpen, setPanelOpen] = useState(false)
  const [panelTab, setPanelTab] = useState('study')
  const [showNativeVtk, setShowNativeVtk] = useState(false)
  const captureViewportRef = useRef(null)
  const communicationScreenshotImageRef = useRef(null)
  const communicationScreenshotDragRef = useRef(null)
  // ── Local load (Electron, Rust native) ──
  const [localHandleId, setLocalHandleId] = useState('')
  const [communicationScreenshot, setCommunicationScreenshot] = useState(null)
  const [communicationScreenshotSelection, setCommunicationScreenshotSelection] = useState(null)
  const isElectron = true
  const [folderPath, setFolderPath] = useState('')

  const series = result?.series || []
  const selectedSeries = series[selectedSeriesIndex] || null
  const metadata = selectedSeries?.metadata || null

  const handleFiles = (accepted, rejectedCount) => {
    setFiles(accepted)
    setFolderPath('')
    setStatus(rejectedCount ? `已忽略 ${rejectedCount} 个不支持的文件` : `已选择 ${accepted.length} 个文件，等待上传`)
  }

  const handleSelectFolder = (dir) => {
    setFolderPath(dir)
    setFiles([])
    setResult(null)
    setStatus(`已选择文件夹: ${dir.split('/').pop()}`)
  }

  const handleSelectZip = async (zipPath) => {
    setBusy(true)
    setStatus('正在解压 ZIP...')
    setResult(null)
    try {
      const extracted = await window.electronAPI.fs.extractZip(zipPath)
      // Check if there's a single subdirectory containing DICOM files
      let finalPath = extracted
      try {
        const entries = await window.electronAPI.fs.listDir(extracted)
        const subdirs = []
        for (const e of entries) {
          try {
            const subEntries = await window.electronAPI.fs.listDir(`${extracted}/${e}`)
            const hasDcm = subEntries.some(f => f.toLowerCase().endsWith('.dcm'))
            if (hasDcm) subdirs.push(e)
          } catch(_) {}
        }
        // If exactly one subdirectory has DICOM files, use it
        if (subdirs.length === 1) finalPath = `${extracted}/${subdirs[0]}`
      } catch(_) {}
      setFolderPath(finalPath)
      setFiles([])
      setStatus(`✅ 解压完成: ${finalPath.split('/').pop()}`)
    } catch(e) {
      setStatus(`解压失败: ${e.message}`)
      setFolderPath('')
    } finally {
      setBusy(false)
    }
  }

  // Electron: full pipeline — scan + load + read DICOM files
  const handleLoad = async () => {
    if (!folderPath) return
    setBusy(true)
    setResult(null)
    setLocalHandleId('')
    try {
      console.log('[handleLoad] folderPath:', folderPath)
      
      // Step 1: ITK scan
      setStatus('🔍 ITK 扫描 DICOM 文件...')
      console.log('[handleLoad] calling scanFolder...')
      const scan = await window.electronAPI.imaging.scanFolder(folderPath)
      console.log('[handleLoad] scan result:', JSON.stringify({ seriesCount: scan?.series?.length, totalFiles: scan?.totalFiles, errors: scan?.errors }))
      if (!scan?.series?.length) throw new Error(scan?.errors?.[0] || '未找到 DICOM 序列')
      setStatus(`📋 发现 ${scan.series.length} 个序列，共 ${scan.totalFiles} 个文件`)
      let cbctDevicePresets = null
      try {
        cbctDevicePresets = await loadCbctDevicePresets(window.electronAPI.fs)
      } catch (error) {
        console.warn('[handleLoad] failed to load CBCT device presets:', error.message)
      }

      // Step 2: process each series
      const allSeries = []
      for (const s of scan.series) {
        if (!s.seriesInstanceUid || (s.sliceCount || s.filePaths?.length || 0) < 2) {
          console.log('[handleLoad] skipping series (no uid or <2 slices):', s.seriesInstanceUid, s.sliceCount)
          continue
        }
        const filePaths = s.filePaths || s.slices?.map(slice => slice.path).filter(Boolean) || []
        console.log('[handleLoad] loading series:', s.seriesInstanceUid?.substring(0,30), 'files:', filePaths.length)

        setStatus(`📥 本地加载序列: ${s.seriesDescription || s.modality || 'CT'} (${s.sliceCount || filePaths.length} 层)...`)

        // ITK volume load (for MPR/3D)
        const itkResult = await window.electronAPI.imaging.itkLoadSeries(folderPath, s.seriesInstanceUid)
        console.log('[handleLoad] itkLoadSeries result:', itkResult ? `handleId=${itkResult.handleId}, dims=${itkResult.dimX}x${itkResult.dimY}x${itkResult.dimZ}` : 'null')
        const hid = itkResult?.handleId
        if (hid) setLocalHandleId(hid)
        let nativeRenderHandleId = hid || ''
        let isotropicPlan = null
        if (hid && !itkResult?.__fallback) {
          const devicePreset = resolveCbctDevicePreset(cbctDevicePresets || { default: {}, devices: {} }, s)
          isotropicPlan = createIsotropicPlan(itkResult, devicePreset)
          if (isotropicPlan.shouldResample) {
            setStatus(`🧊 正在生成 ${isotropicPlan.targetSpacingMm} mm 等体素渲染体...`)
            const isotropic = await window.electronAPI.imaging.resampleIsotropic(hid, isotropicPlan.targetSpacingMm)
            if (isotropic?.handleId) {
              nativeRenderHandleId = isotropic.handleId
            } else {
              console.warn('[handleLoad] isotropic resampling skipped:', isotropic?.error || 'unknown error')
            }
          }
        }

        // Read original DICOM files for Cornerstone
        const slices = []
        for (let i = 0; i < filePaths.length; i++) {
          try {
            if (i === 0 || (i + 1) % 25 === 0 || i === filePaths.length - 1) {
              setStatus(`📥 本地加载切片: ${i + 1} / ${filePaths.length}`)
            }
            const buf = await window.electronAPI.fs.readFileBuffer(filePaths[i])
            slices.push({
              fileUrl: URL.createObjectURL(new Blob([buf], { type: 'application/dicom' })),
              fileId: `s${i}`,
            })
          } catch(e) { console.log('[handleLoad] readFileBuffer failed for', filePaths[i], ':', e.message) }
        }
        console.log('[handleLoad] created', slices.length, 'blob URLs')
        if (slices.length === 0) continue

        allSeries.push({
          id: s.seriesInstanceUid,
          label: s.seriesDescription || s.modality || `Series ${allSeries.length + 1}`,
          nativeHandleId: hid || '',
          nativeRenderHandleId,
          isotropicPlan,
          metadata: {
            modality: s.modality || 'CT',
            patientName: s.patientName || '',
            patientId: s.patientId || '',
            studyDate: s.studyDate || '',
            seriesDescription: s.seriesDescription || '',
            rows: itkResult?.dimY || s.rows || 512,
            cols: itkResult?.dimX || s.columns || 512,
            bitsAllocated: itkResult?.bitsAllocated || s.bitsAllocated || 16,
            pixelSpacing: [itkResult?.spacingX || s.pixelSpacing?.[0] || 1, itkResult?.spacingY || s.pixelSpacing?.[1] || 1],
            sliceThickness: itkResult?.spacingZ || s.sliceThickness || 1,
            isotropicSpacing: isotropicPlan?.reason === 'invalid source spacing'
              ? '源数据间距无效'
              : isotropicPlan?.shouldResample
                ? (nativeRenderHandleId !== hid ? `${isotropicPlan.targetSpacingMm} mm` : '重采样未完成')
                : '源体数据已等体素',
            origin: [itkResult?.originX || 0, itkResult?.originY || 0, itkResult?.originZ || 0],
            direction: itkResult?.direction || [1, 0, 0, 0, 1, 0, 0, 0, 1],
          },
          sliceCount: slices.length,
          slices,
        })
      }

      if (allSeries.length === 0) throw new Error('未能加载任何序列')

      console.log('[handleLoad] SUCCESS:', allSeries.length, 'series,', allSeries.reduce((s, x) => s + x.sliceCount, 0), 'slices')
      setResult({ series: allSeries, fileCount: allSeries.reduce((s, x) => s + x.sliceCount, 0) })
      setSelectedSeriesIndex(0)
      setSliceIndex(0)
      setStatus(`✅ 完成: ${allSeries.length} 序列, ${allSeries.reduce((s, x) => s + x.sliceCount, 0)} 层`)

      toast('影像已在本机打开。原始 DICOM 不会自动上传。', 'success')
    } catch (error) {
      console.error('[handleLoad] FAILED:', error.message, error.stack)
      setStatus(`❌ ${error.message}`)
      toast(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleClear = async () => {
    setFiles([])
    setFolderPath('')
    setResult(null)
    setAnnotations([])
    setSliceIndex(0)
    setVolumeStatus('')
    setStatus('请选择 DICOM 文件或 ZIP 序列')
  }

  const handleProfessionalMpr = () => {
    if (!result) return toast('请先完成本地序列加载', 'warning')
    setViewerMode('cornerstoneMpr')
    setVolumeStatus('正在启动 MPR 四窗工作区...')
  }

  const handlePanoramic = () => {
    if (!result) return toast('请先完成本地序列加载', 'warning')
    setViewerMode('panoramic')
    setVolumeStatus('正在进入全景 / 植入工作区...')
  }

  const handleVolumeClipping = () => {
    if (!result) return toast('请先完成本地序列加载', 'warning')
    setViewerMode('volumeClipping')
    setVolumeStatus('正在启动全分辨率内部观察 3D...')
  }

  const openPanel = tab => {
    setPanelTab(tab)
    setPanelOpen(true)
  }

  const handleViewerFallback = useCallback(message => {
    toast(message || 'Cornerstone3D 不可用，已切换到基础切片查看器', 'warning')
  }, [toast])

  const registerViewportCapture = useCallback(capture => {
    captureViewportRef.current = capture
  }, [])

  const handleSaveToCloud = useCallback(async () => {
    if (!selectedSeries || !result) return
    try {
      const caseData = {
        localCaseId: `case-${Date.now()}`,
        seriesUid: selectedSeries.id || '',
        seriesDescription: selectedSeries.label || '',
        modality: selectedSeries.metadata?.modality || '',
        rows: selectedSeries.metadata?.rows || 0,
        cols: selectedSeries.metadata?.cols || selectedSeries.metadata?.columns || 0,
        sliceCount: selectedSeries.sliceCount || 0,
      }
      const newCase = await apiCall('/api/imaging/cases', { method: 'POST', body: JSON.stringify(caseData) })
      // Upload axial screenshot as cover
      const canvas = document.querySelector('canvas')
      if (canvas) {
        const blob = await new Promise(r => canvas.toBlob(r, 'image/webp', 0.82))
        if (blob) {
          const fd = new FormData(); fd.append('file', blob, 'cover.webp'); fd.append('assetType', 'dicom_cover')
          const asset = await apiCall(`/api/imaging/cases/${newCase.id}/assets`, { method: 'POST', body: fd })
          await apiCall(`/api/imaging/cases/${newCase.id}/save-to-library`, { method: 'POST', body: JSON.stringify({ assetIds: [asset.id] }) })
        }
      }
      toast('已保存到云端素材库', 'success')
    } catch (e) { toast(e.message || '保存失败', 'error') }
  }, [selectedSeries, result, apiCall, toast])

  const handlePostCase = useCallback(async () => {
    if (!selectedSeries || !result) return
    try {
      const caseData = {
        localCaseId: `post-${Date.now()}`,
        seriesUid: selectedSeries.id || '',
        seriesDescription: selectedSeries.label || '',
        modality: selectedSeries.metadata?.modality || '',
        rows: selectedSeries.metadata?.rows || 0,
        cols: selectedSeries.metadata?.cols || selectedSeries.metadata?.columns || 0,
        sliceCount: selectedSeries.sliceCount || 0,
      }
      const newCase = await apiCall('/api/imaging/cases', { method: 'POST', body: JSON.stringify(caseData) })
      await apiCall(`/api/imaging/cases/${newCase.id}/create-post`, {
        method: 'POST',
        body: JSON.stringify({ content: `CBCT 影像病例：${selectedSeries.label || selectedSeries.metadata?.modality || ''}` }),
      })
      toast('帖子已发布', 'success')
    } catch (e) { toast(e.message || '发帖失败', 'error') }
  }, [selectedSeries, result, apiCall, toast])

  const captureViewport = useCallback(() => {
    try {
      const canvases = document.querySelectorAll('canvas')
      for (const canvas of canvases) {
        if (canvas.width > 100 && canvas.height > 100) {
          canvas.toBlob(blob => {
            if (!blob) return
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url; a.download = `hhoyu_viewport_${Date.now()}.webp`
            a.click(); URL.revokeObjectURL(url)
          }, 'image/webp', 0.82)
          toast('截图已下载', 'success')
          return
        }
      }
      toast('未找到可截图的视图', 'warning')
    } catch {
      toast('截图失败', 'error')
    }
  }, [toast])

  const handleCommunicationScreenshot = useCallback(async () => {
    if (!selectedSeries) return toast('请先打开一个 CBCT 序列', 'warning')
    let screenshotSrc = ''
    try {
      screenshotSrc = captureViewportRef.current ? await captureViewportRef.current() : ''
    } catch {}
    if (!screenshotSrc) {
      toast('当前影像画面尚未准备好截图，请稍后重试', 'warning')
      return
    }
    setCommunicationScreenshot({
      src: screenshotSrc,
      content: `CBCT 医患沟通图：${selectedSeries.label || selectedSeries.metadata?.seriesDescription || ''}\n`,
      workspace: viewerMode,
    })
    setCommunicationScreenshotSelection(null)
    toast('请框选沟通截图区域，或直接使用整个画面', 'info')
  }, [selectedSeries, toast, viewerMode])

  const communicationScreenshotPoint = useCallback(event => {
    const image = communicationScreenshotImageRef.current
    if (!image) return null
    const rect = image.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    return {
      x: clamp01((event.clientX - rect.left) / rect.width),
      y: clamp01((event.clientY - rect.top) / rect.height),
    }
  }, [])

  const beginCommunicationScreenshotSelection = useCallback(event => {
    const point = communicationScreenshotPoint(event)
    if (!point) return
    event.preventDefault()
    communicationScreenshotDragRef.current = point
    setCommunicationScreenshotSelection({ x: point.x, y: point.y, width: 0, height: 0 })
    event.currentTarget.setPointerCapture(event.pointerId)
  }, [communicationScreenshotPoint])

  const updateCommunicationScreenshotSelection = useCallback(event => {
    const start = communicationScreenshotDragRef.current
    if (!start) return
    const point = communicationScreenshotPoint(event)
    if (!point) return
    setCommunicationScreenshotSelection({
      x: Math.min(start.x, point.x),
      y: Math.min(start.y, point.y),
      width: Math.abs(point.x - start.x),
      height: Math.abs(point.y - start.y),
    })
  }, [communicationScreenshotPoint])

  const endCommunicationScreenshotSelection = useCallback(event => {
    if (!communicationScreenshotDragRef.current) return
    communicationScreenshotDragRef.current = null
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch {}
  }, [])

  const saveCommunicationScreenshotToLibrary = useCallback(async (useWholeImage = false) => {
    const shot = communicationScreenshot
    const source = communicationScreenshotImageRef.current
    if (!shot?.src || !source || !selectedSeries || !result) return
    const selection = useWholeImage ? { x: 0, y: 0, width: 1, height: 1 } : communicationScreenshotSelection
    if (!selection || selection.width < 0.02 || selection.height < 0.02) {
      toast('请先框选截图区域，或点击“使用整个画面”', 'warning')
      return
    }
    try {
      const image = new Image()
      image.src = shot.src
      await new Promise((resolve, reject) => {
        image.onload = resolve
        image.onerror = reject
      })
      const sx = Math.round(selection.x * image.naturalWidth)
      const sy = Math.round(selection.y * image.naturalHeight)
      const sw = Math.max(1, Math.round(selection.width * image.naturalWidth))
      const sh = Math.max(1, Math.round(selection.height * image.naturalHeight))
      const canvas = document.createElement('canvas')
      canvas.width = sw
      canvas.height = sh
      const context = canvas.getContext('2d')
      if (!context) throw new Error('无法生成截图')
      context.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh)
      const coverUrl = canvas.toDataURL('image/png')
      const selectedMetadata = selectedSeries.metadata || {}
      const newCase = await apiCall('/api/imaging/cases', {
        method: 'POST',
        body: JSON.stringify({
          localCaseId: `communication-${Date.now()}`,
          seriesUid: selectedSeries.id || '',
          seriesDescription: selectedSeries.label || selectedMetadata.seriesDescription || '',
          modality: selectedMetadata.modality || 'CBCT',
          rows: selectedMetadata.rows || 0,
          cols: selectedMetadata.cols || selectedMetadata.columns || 0,
          sliceCount: selectedSeries.sliceCount || 0,
        }),
      })
      const form = new FormData()
      form.append('file', dataUrlToBlob(coverUrl), `cbct-communication-${Date.now()}.png`)
      form.append('assetType', 'dicom_cover')
      const asset = await apiCall(`/api/imaging/cases/${newCase.id}/assets`, { method: 'POST', body: form })
      await apiCall(`/api/imaging/cases/${newCase.id}/save-to-library`, {
        method: 'POST',
        body: JSON.stringify({ assetIds: [asset.id] }),
      })
      setCommunicationScreenshot(null)
      setCommunicationScreenshotSelection(null)
      toast('沟通截图已保存到素材库，可从素材库选择发帖或分享', 'success')
    } catch (error) {
      toast(error?.message || '截图保存失败，请重试', 'error')
    }
  }, [apiCall, communicationScreenshot, communicationScreenshotSelection, result, selectedSeries, toast])

  const handleAnnotationsChange = useCallback(nextAnnotations => {
    setAnnotations(nextAnnotations)
  }, [])

  const captureVisibleSlice = useCallback(async () => {
    if (!captureViewportRef.current) throw new Error('当前查看器尚未准备好截图')
    return captureViewportRef.current()
  }, [])

  const fileCount = useMemo(() => result?.fileCount || 0, [result])

  return (
    <div className="h-screen overflow-hidden bg-white dark:bg-black">
      <header className="h-16 px-4 sm:px-6 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button onClick={() => navigate('/creator')} className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center hover:bg-gray-100 dark:hover:bg-gray-900 text-gray-500" title="返回创作者">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold text-gray-900 dark:text-white">牙科影像工作区</h1>
          <p className="text-xs text-gray-500 dark:text-gray-400">DICOM / CBCT · 专业复核与沟通素材协作</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!isElectron && (
            <a
              href="/downloads/HHOYU-Dental-Imaging-Windows-Beta.exe"
              download
              className="h-9 px-3 rounded-full bg-blue-600 hover:bg-blue-700 text-xs font-bold text-white inline-flex items-center gap-1.5"
              title="下载 Windows 桌面客户端测试版"
            >
              <span>⬇</span>
              <span className="hidden sm:inline">下载 Windows Beta</span>
              <span className="sm:hidden">下载客户端</span>
            </a>
          )}
          {localHandleId && (<>
            <button type="button" disabled={!selectedSeries?.nativeRenderHandleId} onClick={() => setShowNativeVtk(true)}
              className="h-9 px-3 rounded-full bg-cyan-700 hover:bg-cyan-600 text-xs font-medium text-white disabled:opacity-40">
              导出 STL
            </button>
          </>)}
          <button type="button" onClick={() => openPanel('study')} className="h-9 px-3 rounded-full border border-gray-200 dark:border-gray-800 text-xs font-medium text-gray-600 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-900">
            影像信息
          </button>
          <button type="button" disabled={!selectedSeries || busy} onClick={handleCommunicationScreenshot}
            className="h-9 px-3 rounded-full border border-amber-300/70 bg-amber-50 text-xs font-medium text-amber-700 hover:bg-amber-100 disabled:opacity-40 disabled:cursor-not-allowed dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200 dark:hover:bg-amber-900/80">
            ✂️ 沟通截图
          </button>
          <button type="button" onClick={() => openPanel('ai')} className="h-9 px-3 rounded-full bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white">
            AI 内容
          </button>
        </div>
      </header>
      <div className="flex h-[calc(100dvh-4rem)] min-h-0">
        <aside className="hidden md:flex w-[272px] shrink-0 flex-col border-r border-gray-200 dark:border-gray-800 overflow-y-auto bg-white dark:bg-black">
          <DicomUploader files={files} status={status} busy={busy} onFilesChange={handleFiles} onClear={handleClear} onSelectFolder={handleSelectFolder} onSelectZip={handleSelectZip} onLoad={handleLoad} isElectron={isElectron} folderPath={folderPath} />
          <section className="p-4 flex-1">
            <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100 mb-3">序列列表</h2>
            {series.length === 0 ? (
              <p className="text-xs text-gray-400">解析后显示序列</p>
            ) : series.map((item, index) => (
              <button
                key={item.id}
                onClick={() => { setSelectedSeriesIndex(index); setSliceIndex(0) }}
                className={`w-full text-left px-3 py-3 mb-2 rounded-lg border text-sm transition-colors ${
                  selectedSeriesIndex === index ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/20' : 'border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-900'
                }`}
              >
                <span className="block font-medium text-gray-900 dark:text-gray-100 truncate">{item.label}</span>
                <span className="block text-xs text-gray-500 mt-1">{item.sliceCount} slices · {item.metadata.modality || '-'}</span>
              </button>
            ))}
          </section>
        </aside>
        <main className="relative min-w-0 flex-1 h-full">
          <div className="absolute left-4 top-4 z-20 flex gap-2 md:hidden">
            <button type="button" onClick={() => openPanel('study')} className="rounded-full bg-gray-900/90 px-3 py-2 text-xs text-white">检查信息</button>
            <button type="button" onClick={() => openPanel('ai')} className="rounded-full bg-blue-600 px-3 py-2 text-xs text-white">AI</button>
          </div>
          <CornerstoneViewportLayout
            series={selectedSeries}
            sliceIndex={sliceIndex}
            mode={viewerMode}
            onModeChange={setViewerMode}
            onSliceChange={setSliceIndex}
            onFallback={handleViewerFallback}
            onCaptureReady={registerViewportCapture}
            annotations={annotations}
            onAnnotationsChange={handleAnnotationsChange}
            onVolumeStatusChange={setVolumeStatus}
          />
          {panelOpen && (
            <>
              <button type="button" aria-label="关闭功能面板" onClick={() => setPanelOpen(false)} className="absolute inset-0 z-30 bg-black/30" />
              <aside className="absolute inset-y-0 right-0 z-40 flex w-full max-w-[390px] flex-col border-l border-gray-200 bg-white shadow-2xl dark:border-gray-800 dark:bg-black">
                <div className="flex items-center gap-1 border-b border-gray-200 px-3 py-3 dark:border-gray-800">
                  {[
                    { id: 'study', label: '影像详情' },
                    { id: 'ai', label: 'AI 内容' },
                  ].map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPanelTab(tab.id)}
                      className={`h-9 flex-1 rounded-lg text-sm font-medium ${panelTab === tab.id ? 'bg-blue-600 text-white' : 'text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-900'}`}
                    >
                      {tab.label}
                    </button>
                  ))}
                  <button type="button" onClick={() => setPanelOpen(false)} aria-label="关闭" className="ml-2 h-9 w-9 rounded-full text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-900">
                    <svg className="mx-auto h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto">
                  {panelTab === 'study' ? (
                    <>
                      <div className="md:hidden">
                        <DicomUploader files={files} status={status} busy={busy} onFilesChange={handleFiles} onClear={handleClear} onSelectFolder={handleSelectFolder} onSelectZip={handleSelectZip} onLoad={handleLoad} isElectron={isElectron} folderPath={folderPath} />
                        <section className="border-b border-gray-200 p-4 dark:border-gray-800">
                          <h2 className="mb-3 text-sm font-bold text-gray-900 dark:text-gray-100">序列列表</h2>
                          {series.length === 0 ? (
                            <p className="text-xs text-gray-400">解析后显示序列</p>
                          ) : series.map((item, index) => (
                            <button
                              key={item.id}
                              onClick={() => { setSelectedSeriesIndex(index); setSliceIndex(0) }}
                              className={`mb-2 w-full rounded-lg border px-3 py-3 text-left text-sm ${
                                selectedSeriesIndex === index ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/20' : 'border-gray-200 dark:border-gray-800'
                              }`}
                            >
                              <span className="block truncate font-medium text-gray-900 dark:text-gray-100">{item.label}</span>
                              <span className="mt-1 block text-xs text-gray-500">{item.sliceCount} slices · {item.metadata.modality || '-'}</span>
                            </button>
                          ))}
                        </section>
                      </div>
                      <DicomMetadataPanel metadata={metadata} fileCount={fileCount} nifti={result?.nifti?.preview} niftiError={result?.nifti?.error} />
                      <Dicom3DPreview status={volumeStatus} onProfessional={handleProfessionalMpr} onClipping={handleVolumeClipping} onPanoramic={handlePanoramic} busy={busy} />
                      <section className="border-t border-gray-200 p-4 dark:border-gray-800">
                        <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">规划功能状态</h3>
                        <div className="mt-3 space-y-2 text-xs">
                          <p className="rounded-lg bg-emerald-50 p-3 leading-relaxed text-emerald-700 dark:bg-emerald-950/25 dark:text-emerald-300">内部观察 3D 可逐层擦开表面骨组织，配合高密度样式浏览植体周围结构。</p>
                          <p className="rounded-lg bg-gray-50 p-3 leading-relaxed text-gray-500 dark:bg-gray-900 dark:text-gray-400">此功能用于可视化沟通与观察，不自动识别解剖结构或提供诊断结论。</p>
                        </div>
                      </section>
                    </>
                  ) : (
                    <AIDicomCasePanel
                      apiCall={apiCall}
                      hasVisibleSlice={!!selectedSeries?.slices?.length}
                      captureViewport={captureVisibleSlice}
                      onNotice={toast}
                    />
                  )}
                </div>
              </aside>
            </>
          )}
        </main>
      </div>
      {communicationScreenshot && (
        <div className="fixed inset-0 z-[70] flex flex-col bg-black/92 text-white">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">沟通截图选区</h2>
              <p className="mt-0.5 text-xs text-gray-400">拖动鼠标框选需要保存到素材库的区域，或直接使用整个当前影像画面。</p>
            </div>
            <button
              type="button"
              onClick={() => { setCommunicationScreenshot(null); setCommunicationScreenshotSelection(null) }}
              className="rounded-full px-3 py-1.5 text-sm text-gray-300 hover:bg-white/10"
            >
              取消
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-5">
            <div className="flex min-h-full items-center justify-center">
              <div
                className="relative inline-block cursor-crosshair select-none overflow-hidden rounded-lg border border-cyan-400/40 bg-black shadow-2xl"
                onPointerDown={beginCommunicationScreenshotSelection}
                onPointerMove={updateCommunicationScreenshotSelection}
                onPointerUp={endCommunicationScreenshotSelection}
                onPointerCancel={endCommunicationScreenshotSelection}
              >
                <img
                  ref={communicationScreenshotImageRef}
                  src={communicationScreenshot.src}
                  alt="沟通截图预览"
                  draggable={false}
                  className="block max-h-[calc(100vh-180px)] max-w-[calc(100vw-48px)] object-contain"
                />
                {communicationScreenshotSelection && (
                  <div
                    className="pointer-events-none absolute border-2 border-cyan-300 bg-cyan-300/15 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)]"
                    style={{
                      left: `${communicationScreenshotSelection.x * 100}%`,
                      top: `${communicationScreenshotSelection.y * 100}%`,
                      width: `${communicationScreenshotSelection.width * 100}%`,
                      height: `${communicationScreenshotSelection.height * 100}%`,
                    }}
                  />
                )}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
            <p className="text-xs text-gray-400">
              {communicationScreenshotSelection?.width > 0.02 && communicationScreenshotSelection?.height > 0.02
                ? '已选择区域，可保存到素材库。'
                : '未选择区域时，可直接保存整个当前影像画面。'}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => saveCommunicationScreenshotToLibrary(true)}
                className="rounded-full border border-gray-600 px-4 py-2 text-sm text-gray-100 hover:bg-white/10"
              >
                保存整个画面到素材库
              </button>
              <button
                type="button"
                onClick={() => saveCommunicationScreenshotToLibrary(false)}
                className="rounded-full bg-cyan-600 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-500"
              >
                保存选区到素材库
              </button>
            </div>
          </div>
        </div>
      )}
      {showNativeVtk && selectedSeries?.nativeRenderHandleId && (
        <CpuNativeViewer
          handleId={selectedSeries.nativeRenderHandleId}
          volumeMeta={{
            dim_x: selectedSeries.metadata?.cols,
            dim_y: selectedSeries.metadata?.rows,
            dim_z: selectedSeries.sliceCount,
            spacing_x: selectedSeries.metadata?.pixelSpacing?.[0],
            spacing_y: selectedSeries.metadata?.pixelSpacing?.[1],
            spacing_z: selectedSeries.metadata?.sliceThickness,
          }}
          seriesLabel={selectedSeries.label || selectedSeries.id}
          onClose={() => setShowNativeVtk(false)}
        />
      )}
    </div>
  )
}
