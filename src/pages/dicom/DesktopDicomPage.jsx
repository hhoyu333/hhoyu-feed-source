import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { useNavigate } from 'react-router-dom'
import DicomUploader from '../../components/dicom/DicomUploader.jsx'
import DicomMetadataPanel from '../../components/dicom/DicomMetadataPanel.jsx'
import Dicom3DPreview from '../../components/dicom/Dicom3DPreview.jsx'
import CpuNativeViewer from '../../components/dicom/CpuNativeViewer.jsx'
import { addLocalCommunicationAsset } from '../../services/dicom/localStlAssets.js'
import CornerstoneViewportLayout from '../../components/dicom/CornerstoneViewportLayout.tsx'
import { evictNativeImagingVolumeCache } from '../../components/dicom/VtkJsBoneWindowViewer.tsx'
import AIDicomCasePanel from '../../components/dicom/AIDicomCasePanel.tsx'
import { createIsotropicPlan, loadCbctDevicePresets, resolveCbctDevicePreset } from '../../services/dicom/cbctDevicePresets.js'

const clamp01 = value => Math.max(0, Math.min(1, value))

function formatDicomPatientName(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  return raw
    .split('=')
    .find(Boolean)
    ?.split('^')
    .filter(Boolean)
    .join(' ')
    .trim() || raw.replace(/\^+/g, ' ').trim()
}

function shortCheckIdentifier(item, index = 0) {
  const value = String(
    item?.patientId
    || item?.studyInstanceUid
    || item?.seriesInstanceUid
    || item?.seriesDescription
    || '',
  ).trim()
  if (!value) return `检查 ${index + 1}`
  const parts = value.replace(/^local-(?:name|patient|folder)-/, '').split(/[._-]/).filter(Boolean)
  return `检查 ${parts.slice(-2).join('.') || value}`
}

function patientGroupKey(item, index = 0) {
  const patientId = String(item?.patientId || '').trim()
  const patientName = formatDicomPatientName(item?.patientName)
  const studyUid = String(item?.studyInstanceUid || '').trim()
  const seriesUid = String(item?.seriesInstanceUid || '').trim()
  if (patientId || patientName) return `patient:${patientId || patientName}:${studyUid || seriesUid || index}`
  if (studyUid) return `study:${studyUid}`
  if (seriesUid) return `series:${seriesUid}`
  return `unknown:${index}`
}

function summarizePatientGroups(seriesList = []) {
  const map = new Map()
  seriesList.forEach((item, index) => {
    const key = patientGroupKey(item, index)
    const patientName = formatDicomPatientName(item?.patientName)
    const existing = map.get(key) || {
      key,
      label: patientName || item?.patientId || item?.studyDescription || item?.seriesDescription || shortCheckIdentifier(item, map.size),
      patientName,
      patientId: item?.patientId || '',
      studyDate: item?.studyDate || '',
      studyDescription: item?.studyDescription || '',
      seriesCount: 0,
      sliceCount: 0,
    }
    existing.seriesCount += 1
    existing.sliceCount += Number(item?.sliceCount || item?.filePaths?.length || item?.slices?.length || 0)
    if (!existing.patientName && patientName) existing.patientName = patientName
    if (!existing.patientId && item?.patientId) existing.patientId = item.patientId
    if (!existing.studyDate && item?.studyDate) existing.studyDate = item.studyDate
    if (!existing.studyDescription && item?.studyDescription) existing.studyDescription = item.studyDescription
    map.set(key, existing)
  })
  return [...map.values()]
}

function createSeriesDescriptor(source, index) {
  const filePaths = source.filePaths || source.slices?.map(slice => slice.path).filter(Boolean) || []
  const sliceCount = Number(source.sliceCount || filePaths.length || 0)
  return {
    id: source.seriesInstanceUid || `local-series-${index + 1}`,
    label: source.seriesDescription || source.modality || `Series ${index + 1}`,
    nativeHandleId: '',
    nativeRenderHandleId: '',
    nativeRenderMetadata: null,
    isotropicPlan: null,
    metadata: {
      modality: source.modality || 'CT',
      patientName: formatDicomPatientName(source.patientName) || source.patientName || '',
      patientId: source.patientId || '',
      studyDate: source.studyDate || '',
      seriesDescription: source.seriesDescription || '',
      rows: source.rows || 512,
      cols: source.columns || 512,
      bitsAllocated: source.bitsAllocated || 16,
      pixelSpacing: source.pixelSpacing || [1, 1],
      sliceThickness: source.sliceThickness || 1,
      origin: [0, 0, 0],
      direction: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      isotropicSpacing: '将在打开序列时准备',
    },
    sliceCount,
    slices: filePaths.map((filePath, sliceIndex) => ({ fileId: `s${sliceIndex}`, filePath })),
    nativeLoaded: false,
    _nativeSource: source,
    _blobUrls: [],
  }
}

function nativeSeriesHandles(series) {
  return [...new Set([series?.nativeHandleId, series?.nativeRenderHandleId].filter(Boolean))]
}

function unloadSeriesDescriptor(series) {
  if (!series) return series
  const source = series._nativeSource
  const descriptor = source ? createSeriesDescriptor(source, 0) : series
  return {
    ...descriptor,
    id: series.id,
    label: series.label,
    metadata: { ...descriptor.metadata, ...series.metadata, isotropicSpacing: '将在打开序列时准备' },
    nativeHandleId: '',
    nativeRenderHandleId: '',
    nativeRenderMetadata: null,
    isotropicPlan: null,
    nativeLoaded: false,
    _nativeSource: source,
    _blobUrls: [],
  }
}

function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob)
      else reject(new Error('无法生成截图文件'))
    }, type, quality)
  })
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('无法读取截图'))
    reader.readAsDataURL(blob)
  })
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
  const [viewerMode, setViewerMode] = useState('panoramic')
  const [annotations, setAnnotations] = useState([])
  const [panelOpen, setPanelOpen] = useState(false)
  const [panelTab, setPanelTab] = useState('study')
  const [showNativeVtk, setShowNativeVtk] = useState(false)
  const captureViewportRef = useRef(null)
  const communicationScreenshotImageRef = useRef(null)
  const communicationScreenshotDragRef = useRef(null)
  const communicationScreenshotUrlRef = useRef('')
  const blobUrlsRef = useRef([]) // Track blob URLs for cleanup
  const activeNativeHandlesRef = useRef(new Set())
  const cbctDevicePresetsRef = useRef(null)
  const seriesSelectionRequestRef = useRef(0)
  const viewportPresetRef = useRef(null) // For keyboard WW/WL preset switching

  // ── Keyboard shortcuts ──
  useEffect(() => {
    const handler = (e) => {
      // Ctrl+S / Cmd+S: capture screenshot
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault()
        captureViewportRef.current?.()
        return
      }
      // 1/2/3: Window level presets
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        const presets = {
          '1': { center: 600, width: 1600 },    // 骨窗
          '2': { center: 40, width: 400 },       // 软组织
          '3': { center: -700, width: 1500 },    // 肺窗
        }
        const preset = presets[e.key]
        if (preset && viewportPresetRef.current) {
          e.preventDefault()
          viewportPresetRef.current(preset.center, preset.width)
        }
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  // ── Local load (Electron, Rust native) ──
  const [localHandleId, setLocalHandleId] = useState('')
  const [communicationScreenshot, setCommunicationScreenshot] = useState(null)
  const [communicationScreenshotSelection, setCommunicationScreenshotSelection] = useState(null)
  const isElectron = true
  const [folderPath, setFolderPath] = useState('')
  const [patientGroups, setPatientGroups] = useState([])
  const [selectedPatientKey, setSelectedPatientKey] = useState('')

  const releaseNativeHandles = useCallback(async handles => {
    const api = window.electronAPI?.imaging
    const uniqueHandles = [...new Set(handles)].filter(Boolean)
    evictNativeImagingVolumeCache(uniqueHandles)
    if (api?.releaseVolume) {
      await Promise.allSettled(uniqueHandles.map(handleId => api.releaseVolume(handleId)))
    }
    uniqueHandles.forEach(handleId => activeNativeHandlesRef.current.delete(handleId))
  }, [])

  const releaseActiveNativeVolumes = useCallback(async () => {
    await releaseNativeHandles([...activeNativeHandlesRef.current])
  }, [releaseNativeHandles])

  const closeCommunicationScreenshot = useCallback(() => {
    if (communicationScreenshotUrlRef.current) {
      URL.revokeObjectURL(communicationScreenshotUrlRef.current)
      communicationScreenshotUrlRef.current = ''
    }
    setCommunicationScreenshot(null)
    setCommunicationScreenshotSelection(null)
  }, [])

  useEffect(() => () => {
    const api = window.electronAPI?.imaging
    evictNativeImagingVolumeCache(activeNativeHandlesRef.current)
    activeNativeHandlesRef.current.forEach(handleId => {
      api?.releaseVolume?.(handleId).catch(() => {})
    })
    activeNativeHandlesRef.current.clear()
    blobUrlsRef.current.forEach(url => {
      try { URL.revokeObjectURL(url) } catch {}
    })
    blobUrlsRef.current = []
    if (communicationScreenshotUrlRef.current) {
      URL.revokeObjectURL(communicationScreenshotUrlRef.current)
      communicationScreenshotUrlRef.current = ''
    }
  }, [])

  const series = result?.series || []
  const selectedSeries = series[selectedSeriesIndex] || null
  const metadata = selectedSeries?.metadata || null
  const renderPatientPicker = () => patientGroups.length > 1 ? (
    <section className="border-b border-gray-200 p-4 dark:border-gray-800">
      <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100">选择患者 / 检查</h2>
      <p className="mt-1 text-xs leading-relaxed text-amber-600 dark:text-amber-300">
        当前文件夹包含多组 CBCT，单击选择，双击直接打开，避免把不同患者混在一起。
      </p>
      <div className="mt-3 space-y-2">
        {patientGroups.map(group => (
          <button
            key={group.key}
            type="button"
            onClick={() => {
              seriesSelectionRequestRef.current += 1
              releaseActiveNativeVolumes().catch(() => {})
              blobUrlsRef.current.forEach(url => { try { URL.revokeObjectURL(url) } catch {} })
              blobUrlsRef.current = []
              setSelectedPatientKey(group.key)
              setResult(null)
              setStatus(`已选择：${group.label}，双击卡片可直接打开`)
            }}
            onDoubleClick={() => {
              setSelectedPatientKey(group.key)
              handleLoad(group.key)
            }}
            className={`w-full rounded-lg border px-3 py-3 text-left text-xs transition-colors ${
              selectedPatientKey === group.key
                ? 'border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200'
                : 'border-gray-200 text-gray-500 hover:bg-gray-50 dark:border-gray-800 dark:text-gray-400 dark:hover:bg-gray-900'
            }`}
          >
            <span className="block truncate text-sm font-medium text-gray-900 dark:text-gray-100">
              {group.patientName ? `患者：${group.patientName}` : `姓名未提供 · ${group.label}`}
            </span>
            <span className="mt-1 block">
              {group.patientId ? `ID: ${group.patientId} · ` : ''}{group.sliceCount} 层 · {group.seriesCount} 序列
            </span>
            <span className="mt-1 block text-amber-500 dark:text-amber-300">双击打开此检查</span>
            {(group.studyDate || group.studyDescription) && (
              <span className="mt-1 block truncate text-gray-400">{group.studyDate || ''} {group.studyDescription || ''}</span>
            )}
          </button>
        ))}
      </div>
    </section>
  ) : null

  const handleFiles = (accepted, rejectedCount) => {
    seriesSelectionRequestRef.current += 1
    setBusy(false)
    releaseActiveNativeVolumes().catch(() => {})
    setFiles(accepted)
    setFolderPath('')
    setPatientGroups([])
    setSelectedPatientKey('')
    setStatus(rejectedCount ? `已忽略 ${rejectedCount} 个不支持的文件` : `已选择 ${accepted.length} 个文件，等待上传`)
  }

  const handleSelectFolder = async (dir) => {
    seriesSelectionRequestRef.current += 1
    setBusy(false)
    await releaseActiveNativeVolumes()
    setFolderPath(dir)
    setFiles([])
    setResult(null)
    setPatientGroups([])
    setSelectedPatientKey('')
    const folderLabel = String(dir).split(/[\\/]/).filter(Boolean).pop() || dir
    setStatus(`已选择文件夹: ${folderLabel}`)
    // Save to recent paths
    try {
      const recents = JSON.parse(localStorage.getItem('hhoyu_recent_paths') || '[]')
      const updated = [{ path: dir, label: folderLabel, time: Date.now() }, ...recents.filter(r => r.path !== dir)].slice(0, 2)
      localStorage.setItem('hhoyu_recent_paths', JSON.stringify(updated))
    } catch {}
  }

  const handleSelectZip = async (zipPath) => {
    seriesSelectionRequestRef.current += 1
    setBusy(true)
    await releaseActiveNativeVolumes()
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
      setPatientGroups([])
      setSelectedPatientKey('')
      setStatus(`✅ 解压完成: ${finalPath.split('/').pop()}`)
    } catch(e) {
      setStatus(`解压失败: ${e.message}`)
      setFolderPath('')
    } finally {
      setBusy(false)
    }
  }

  // Electron: full pipeline — scan + load + read DICOM files
  const scanCacheRef = useRef(/** @type {Map<string, {scan:any, ts:number}>} */ (new Map()))

  const loadSeriesDescriptor = useCallback(async descriptor => {
    if (descriptor?.nativeLoaded) return descriptor
    const source = descriptor?._nativeSource
    if (!source) throw new Error('序列扫描信息已失效，请重新扫描病例')
    const filePaths = source.filePaths || source.slices?.map(slice => slice.path).filter(Boolean) || []
    if (filePaths.length < 2) throw new Error('当前序列切片不足，无法构建立体影像')

    const createdHandles = []
    const createdBlobUrls = []
    const seriesUid = descriptor.id
    try {
      setStatus(`📥 正在打开序列: ${descriptor.label} (${filePaths.length} 层)...`)
      const itkResult = filePaths.length >= 2
        ? await window.electronAPI.imaging.itkLoadSeriesFromFiles(filePaths)
        : await window.electronAPI.imaging.itkLoadSeries(folderPath, seriesUid)
      const nativeHandleId = itkResult?.handleId || ''
      if (nativeHandleId) {
        createdHandles.push(nativeHandleId)
        activeNativeHandlesRef.current.add(nativeHandleId)
      }

      let nativeRenderHandleId = nativeHandleId
      let nativeRenderMetadata = null
      let isotropicPlan = null
      if (nativeHandleId && !itkResult?.__fallback) {
        const presets = cbctDevicePresetsRef.current || { default: {}, devices: {} }
        const devicePreset = resolveCbctDevicePreset(presets, source)
        isotropicPlan = createIsotropicPlan(itkResult, devicePreset)
        if (isotropicPlan.shouldResample) {
          setStatus(`🧊 正在生成 ${isotropicPlan.targetSpacingMm} mm 等体素渲染体...`)
          const isotropic = await window.electronAPI.imaging.resampleIsotropic(nativeHandleId, isotropicPlan.targetSpacingMm)
          if (isotropic?.handleId) {
            nativeRenderHandleId = isotropic.handleId
            nativeRenderMetadata = isotropic.volumeInfo || null
            createdHandles.push(isotropic.handleId)
            activeNativeHandlesRef.current.add(isotropic.handleId)
          } else {
            console.warn('[loadSeriesDescriptor] isotropic resampling skipped:', isotropic?.error || 'unknown error')
          }
        }
      }

      let slices
      if (nativeHandleId) {
        slices = filePaths.map((filePath, index) => ({ fileId: `s${index}`, filePath }))
      } else {
        slices = []
        for (let index = 0; index < filePaths.length; index += 1) {
          const buffer = await window.electronAPI.fs.readFileBuffer(filePaths[index])
          const fileUrl = URL.createObjectURL(new Blob([buffer], { type: 'application/dicom' }))
          createdBlobUrls.push(fileUrl)
          slices.push({ fileUrl, fileId: `s${index}` })
        }
      }
      if (!slices.length) throw new Error('当前序列没有可显示的切片')
      blobUrlsRef.current.push(...createdBlobUrls)

      return {
        ...descriptor,
        nativeHandleId,
        nativeRenderHandleId,
        nativeRenderMetadata,
        isotropicPlan,
        nativeLoaded: true,
        slices,
        sliceCount: slices.length,
        _blobUrls: createdBlobUrls,
        metadata: {
          ...descriptor.metadata,
          rows: itkResult?.dimY || source.rows || descriptor.metadata.rows,
          cols: itkResult?.dimX || source.columns || descriptor.metadata.cols,
          bitsAllocated: itkResult?.bitsAllocated || source.bitsAllocated || descriptor.metadata.bitsAllocated,
          pixelSpacing: [
            itkResult?.spacingX || source.pixelSpacing?.[0] || descriptor.metadata.pixelSpacing?.[0] || 1,
            itkResult?.spacingY || source.pixelSpacing?.[1] || descriptor.metadata.pixelSpacing?.[1] || 1,
          ],
          sliceThickness: itkResult?.spacingZ || source.sliceThickness || descriptor.metadata.sliceThickness || 1,
          origin: [itkResult?.originX || 0, itkResult?.originY || 0, itkResult?.originZ || 0],
          direction: itkResult?.direction || descriptor.metadata.direction,
          isotropicSpacing: isotropicPlan?.reason === 'invalid source spacing'
            ? '源数据间距无效'
            : isotropicPlan?.shouldResample
              ? (nativeRenderHandleId !== nativeHandleId ? `${isotropicPlan.targetSpacingMm} mm` : '重采样未完成')
              : '源体数据已等体素',
        },
      }
    } catch (error) {
      createdBlobUrls.forEach(url => { try { URL.revokeObjectURL(url) } catch {} })
      await releaseNativeHandles(createdHandles)
      throw error
    }
  }, [folderPath, releaseNativeHandles])

  const handleLoad = async (patientKeyOverride = selectedPatientKey) => {
    if (!folderPath) return
    seriesSelectionRequestRef.current += 1
    setBusy(true)
    await releaseActiveNativeVolumes()
    blobUrlsRef.current.forEach(url => { try { URL.revokeObjectURL(url) } catch {} })
    blobUrlsRef.current = []
    setResult(null)
    setLocalHandleId('')
    const loadHandleIds = []
    try {
      console.log('[handleLoad] folderPath:', folderPath)
      
      // Step 1: ITK scan (cached by folderPath, 30s TTL)
      const cached = scanCacheRef.current.get(folderPath)
      let scan
      if (cached && Date.now() - cached.ts < 30000) {
        console.log('[handleLoad] using cached scan result')
        scan = cached.scan
      } else {
        setStatus('🔍 ITK 扫描 DICOM 文件...')
        console.log('[handleLoad] calling scanFolder...')
        scan = await window.electronAPI.imaging.scanFolder(folderPath)
        scanCacheRef.current.set(folderPath, { scan, ts: Date.now() })
      }
      console.log('[handleLoad] scan result:', JSON.stringify({ seriesCount: scan?.series?.length, totalFiles: scan?.totalFiles, errors: scan?.errors }))
      if (!scan?.series?.length) throw new Error(scan?.errors?.[0] || '未找到 DICOM 序列')
      setStatus(`📋 发现 ${scan.series.length} 个序列，共 ${scan.totalFiles} 个文件`)
      const groups = summarizePatientGroups(scan.series)
      setPatientGroups(groups)
      if (groups.length > 1 && !patientKeyOverride) {
        setStatus(`发现 ${groups.length} 个患者/检查，请先在左侧选择要加载的一组`)
        return
      }
      const targetSeriesList = patientKeyOverride
        ? scan.series.filter((item, index) => patientGroupKey(item, index) === patientKeyOverride)
        : scan.series
      if (patientKeyOverride && targetSeriesList.length === 0) {
        setSelectedPatientKey('')
        setStatus('当前选择的患者/检查已变化，请重新选择')
        return
      }
      let cbctDevicePresets = null
      try {
        cbctDevicePresets = await loadCbctDevicePresets(window.electronAPI.fs)
      } catch (error) {
        console.warn('[handleLoad] failed to load CBCT device presets:', error.message)
      }

      // Keep all series available in the picker, but materialize native voxel
      // data only for the active series. This prevents original + isotropic
      // copies of every series from coexisting in memory.
      cbctDevicePresetsRef.current = cbctDevicePresets
      const descriptors = targetSeriesList
        .map(createSeriesDescriptor)
        .filter(item => item.sliceCount >= 2)
      const allSeries = descriptors.length
        ? [await loadSeriesDescriptor(descriptors[0]), ...descriptors.slice(1)]
        : []
      loadHandleIds.push(...nativeSeriesHandles(allSeries[0]))
      setLocalHandleId(allSeries[0]?.nativeHandleId || '')

      if (allSeries.length === 0) throw new Error('未能加载任何序列')

      console.log('[handleLoad] SUCCESS:', allSeries.length, 'series,', allSeries.reduce((s, x) => s + x.sliceCount, 0), 'slices')
      setResult({ series: allSeries, fileCount: allSeries.reduce((s, x) => s + x.sliceCount, 0) })
      setSelectedSeriesIndex(0)
      setSliceIndex(0)
      setStatus(`✅ 完成: ${allSeries.length} 序列, ${allSeries.reduce((s, x) => s + x.sliceCount, 0)} 层`)

      toast('影像已在本机打开。原始 DICOM 不会自动上传。', 'success')
    } catch (error) {
      await releaseNativeHandles(loadHandleIds)
      console.error('[handleLoad] FAILED:', error.message, error.stack)
      setStatus(`❌ ${error.message}`)
      toast(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleSelectSeries = async index => {
    if (busy || index === selectedSeriesIndex || !result?.series?.[index]) return
    const request = ++seriesSelectionRequestRef.current
    const previousIndex = selectedSeriesIndex
    const previousSeries = result.series[previousIndex]
    const descriptor = result.series[index]
    setBusy(true)
    try {
      const loadedSeries = await loadSeriesDescriptor(descriptor)
      if (request !== seriesSelectionRequestRef.current) {
        loadedSeries._blobUrls?.forEach(url => { try { URL.revokeObjectURL(url) } catch {} })
        await releaseNativeHandles(nativeSeriesHandles(loadedSeries))
        return
      }

      setResult(current => {
        if (!current) return current
        return {
          ...current,
          series: current.series.map((item, itemIndex) => {
            if (itemIndex === index) return loadedSeries
            if (itemIndex === previousIndex) return unloadSeriesDescriptor(item)
            return item
          }),
        }
      })
      setSelectedSeriesIndex(index)
      setSliceIndex(0)
      setLocalHandleId(loadedSeries.nativeHandleId || '')
      setStatus(`✅ 已打开: ${loadedSeries.label} (${loadedSeries.sliceCount} 层)`)

      const previousBlobUrls = previousSeries?._blobUrls || []
      previousBlobUrls.forEach(url => { try { URL.revokeObjectURL(url) } catch {} })
      if (previousBlobUrls.length) {
        const released = new Set(previousBlobUrls)
        blobUrlsRef.current = blobUrlsRef.current.filter(url => !released.has(url))
      }
      await releaseNativeHandles(nativeSeriesHandles(previousSeries))
    } catch (error) {
      setStatus(`❌ ${error.message || '序列加载失败'}`)
      toast(error.message || '序列加载失败', 'error')
    } finally {
      if (request === seriesSelectionRequestRef.current) setBusy(false)
    }
  }

  const handleClear = async () => {
    seriesSelectionRequestRef.current += 1
    setBusy(false)
    await releaseActiveNativeVolumes()
    closeCommunicationScreenshot()
    setFiles([])
    setFolderPath('')
    setResult(null)
    setAnnotations([])
    setSliceIndex(0)
    setVolumeStatus('')
    setPatientGroups([])
    setSelectedPatientKey('')
    setStatus('请选择 DICOM 文件或 ZIP 序列')
  }

  const handleProfessionalMpr = () => {
    if (!result) return toast('请先完成本地序列加载', 'warning')
    setViewerMode('panoramic')
    setVolumeStatus('正在进入全景 / 植入工作区...')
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

  const handleCommunicationScreenshot = useCallback(async (captureOptions = {}) => {
    if (!selectedSeries) return toast('请先打开一个 CBCT 序列', 'warning')
    const startedAt = performance.now()
    let screenshotBlob = null
    try {
      screenshotBlob = captureViewportRef.current ? await captureViewportRef.current(captureOptions) : null
    } catch {}
    if (!(screenshotBlob instanceof Blob)) {
      toast('当前影像画面尚未准备好截图，请稍后重试', 'warning')
      return
    }
    closeCommunicationScreenshot()
    const screenshotSrc = URL.createObjectURL(screenshotBlob)
    communicationScreenshotUrlRef.current = screenshotSrc
    if (import.meta.env.DEV) {
      console.log('[HHOYU Imaging Perf] screenshot generated', {
        durationMs: Math.round(performance.now() - startedAt),
        bytes: screenshotBlob.size,
      })
    }
    setCommunicationScreenshot({
      src: screenshotSrc,
      blob: screenshotBlob,
      content: `CBCT 医患沟通图：${selectedSeries.label || selectedSeries.metadata?.seriesDescription || ''}\n`,
      workspace: viewerMode,
    })
    setCommunicationScreenshotSelection(null)
    toast('请框选沟通截图区域，或直接使用整个画面', 'info')
  }, [closeCommunicationScreenshot, selectedSeries, toast, viewerMode])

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
      const croppedBlob = await canvasToBlob(canvas, 'image/png')
      const fsApi = window.electronAPI?.fs
      if (!fsApi?.writeFile) throw new Error('当前环境不支持本地素材保存')
      const selectedMetadata = selectedSeries.metadata || {}
      const createdAt = new Date().toISOString()
      const fileName = `cbct-communication-${Date.now()}.png`
      const relativePath = `screenshots/${fileName}`
      await fsApi.writeFile(relativePath, await croppedBlob.arrayBuffer())
      await addLocalCommunicationAsset(fsApi, {
        title: `CBCT沟通截图 · ${selectedSeries.label || selectedMetadata.seriesDescription || '影像工作区'}`,
        description: [
        `工作区：${shot.workspace || viewerMode}`,
        selectedMetadata.modality ? `类型：${selectedMetadata.modality}` : '',
        selectedSeries.sliceCount ? `切片：${selectedSeries.sliceCount} 层` : '',
        ].filter(Boolean).join('；'),
        relativePath,
        fileName,
        fileType: 'image/png',
        fileSizeBytes: croppedBlob.size,
        width: sw,
        height: sh,
        workspace: shot.workspace || viewerMode,
        sourceId: selectedSeries.id || '',
        createdAt,
      })
      closeCommunicationScreenshot()
      toast('沟通截图已保存到桌面端本地素材库', 'success')
    } catch (error) {
      toast(error?.message || '截图保存失败，请重试', 'error')
    }
  }, [closeCommunicationScreenshot, communicationScreenshot, communicationScreenshotSelection, result, selectedSeries, toast, viewerMode])

  const handleAnnotationsChange = useCallback(nextAnnotations => {
    setAnnotations(nextAnnotations)
  }, [])

  const captureVisibleSlice = useCallback(async () => {
    if (!captureViewportRef.current) throw new Error('当前查看器尚未准备好截图')
    const blob = await captureViewportRef.current()
    return blobToDataUrl(blob)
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
            <>
              <a
                href="/downloads/HHOYU-Dental-Imaging-win-x64.exe"
                download
                className="h-9 px-3 rounded-full bg-blue-600 hover:bg-blue-700 text-xs font-bold text-white inline-flex items-center gap-1.5"
                title="下载 Windows 桌面版 (95 MB)"
              >
                <span>⬇</span>
                <span className="hidden sm:inline">下载 Windows 桌面版</span>
                <span className="sm:hidden">下载客户端</span>
              </a>
              <a
                href="/downloads/HHOYU-Dental-Imaging-mac-arm64.dmg"
                download
                className="h-9 px-3 rounded-full bg-gray-800 hover:bg-gray-900 text-xs font-bold text-white inline-flex items-center gap-1.5 dark:bg-gray-200 dark:text-gray-900 dark:hover:bg-gray-300"
                title="下载 Mac 桌面版 (111 MB)"
              >
                <span>🍎</span>
                <span className="hidden sm:inline">下载 Mac 桌面版</span>
              </a>
            </>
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
          <button type="button" disabled={!selectedSeries || busy} onClick={() => handleCommunicationScreenshot()}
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
          {/* Recent paths */}
          {(() => {
            try {
              const recents = JSON.parse(localStorage.getItem('hhoyu_recent_paths') || '[]')
              if (!recents.length) return null
              return (
                <section className="border-t border-gray-200 dark:border-gray-800 px-4 py-3">
                  <h3 className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-2 uppercase tracking-wide">最近打开</h3>
                  <div className="space-y-1">
                    {recents.slice(0, 2).map((r, i) => (
                      <button
                        key={i}
                        onClick={async () => {
                          setFolderPath(r.path)
                          const newFiles = await window.electronAPI.fs.listDir(r.path).catch(() => [])
                          setFiles(newFiles)
                          setStatus(`已选择: ${r.label}`)
                        }}
                        className="w-full text-left px-2 py-1.5 rounded-md text-xs text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-900 truncate"
                        title={r.path}
                      >
                        📁 {r.label}
                      </button>
                    ))}
                  </div>
                </section>
              )
            } catch { return null }
          })()}
          {renderPatientPicker()}
          <section className="p-4 flex-1">
            <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100 mb-3">序列列表</h2>
            {series.length === 0 ? (
              <p className="text-xs text-gray-400">解析后显示序列</p>
            ) : series.map((item, index) => (
              <button
                key={item.id}
                type="button"
                disabled={busy}
                onClick={() => handleSelectSeries(index)}
                className={`w-full text-left px-3 py-3 mb-2 rounded-lg border text-sm transition-colors ${
                  selectedSeriesIndex === index ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/20' : 'border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-900'
                } disabled:cursor-wait disabled:opacity-60`}
              >
                <span className="block font-medium text-gray-900 dark:text-gray-100 truncate">{item.label}</span>
                <span className="block text-xs text-gray-500 mt-1">{item.sliceCount} slices · {item.metadata.modality || '-'}{item.nativeLoaded ? '' : ' · 按需加载'}</span>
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
            onRequestCapture={handleCommunicationScreenshot}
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
                        {renderPatientPicker()}
                        <section className="border-b border-gray-200 p-4 dark:border-gray-800">
                          <h2 className="mb-3 text-sm font-bold text-gray-900 dark:text-gray-100">序列列表</h2>
                          {series.length === 0 ? (
                            <p className="text-xs text-gray-400">解析后显示序列</p>
                          ) : series.map((item, index) => (
                            <button
                              key={item.id}
                              type="button"
                              disabled={busy}
                              onClick={() => handleSelectSeries(index)}
                              className={`mb-2 w-full rounded-lg border px-3 py-3 text-left text-sm ${
                                selectedSeriesIndex === index ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/20' : 'border-gray-200 dark:border-gray-800'
                              } disabled:cursor-wait disabled:opacity-60`}
                            >
                              <span className="block truncate font-medium text-gray-900 dark:text-gray-100">{item.label}</span>
                              <span className="mt-1 block text-xs text-gray-500">{item.sliceCount} slices · {item.metadata.modality || '-'}{item.nativeLoaded ? '' : ' · 按需加载'}</span>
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
        <div className="fixed inset-0 z-[70] flex flex-col bg-black text-white">
          <div className="flex items-center justify-between border-b border-gray-800 bg-gray-950 px-5 py-3 shadow-lg">
            <div>
              <h2 className="text-sm font-semibold">沟通截图选区</h2>
              <p className="mt-0.5 text-xs text-gray-400">拖动鼠标框选需要保存到桌面端本地素材库的区域，或直接使用整个当前影像画面。</p>
            </div>
            <button
              type="button"
              onClick={closeCommunicationScreenshot}
              className="rounded-lg border border-gray-700 bg-gray-900 px-4 py-2 text-sm font-medium text-gray-100 hover:bg-gray-800"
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
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-800 bg-gray-950 px-5 py-4 shadow-[0_-8px_24px_rgba(0,0,0,0.45)]">
            <p className="text-xs text-gray-400">
              {communicationScreenshotSelection?.width > 0.02 && communicationScreenshotSelection?.height > 0.02
                ? '已选择区域，可保存到本地素材库。'
                : '未选择区域时，可直接保存整个当前影像画面到本地素材库。'}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => saveCommunicationScreenshotToLibrary(true)}
                className="min-w-[190px] rounded-lg border border-gray-600 bg-gray-900 px-5 py-2.5 text-sm font-semibold text-white shadow hover:bg-gray-800"
              >
                保存整个画面到本地
              </button>
              <button
                type="button"
                onClick={() => saveCommunicationScreenshotToLibrary(false)}
                className="min-w-[180px] rounded-lg border border-cyan-400 bg-cyan-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-cyan-950/50 hover:bg-cyan-500"
              >
                保存选区到本地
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
