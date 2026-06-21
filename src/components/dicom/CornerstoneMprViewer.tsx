import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { initializeRuntime } from './CornerstoneDicomViewer'
import { applyCbctRenderingStyle, resetCbctCameraToFront } from './cbctVolumeRendering'

type Series = {
  id?: string
  metadata?: {
    windowCenter?: number | null
    windowWidth?: number | null
    rescaleIntercept?: number | null
  }
  slices?: Array<{ fileId: string, fileUrl: string }>
} | null

type Props = {
  series: Series
  onStatusChange: (message: string) => void
  onError: (message: string) => void
}

const VIEWS = [
  { id: 'axial', label: 'AXIAL / 轴位' },
  { id: 'coronal', label: 'CORONAL / 冠状位' },
  { id: 'sagittal', label: 'SAGITTAL / 矢状位' },
  { id: 'volume', label: '3D / 骨窗' },
] as const

export default function CornerstoneMprViewer({ series, onStatusChange, onError }: Props) {
  const uid = useId().replace(/:/g, '')
  const elementRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const imageIds = useMemo(() => (series?.slices || []).map(slice => {
    const url = new URL(slice.fileUrl, window.location.origin).toString()
    return `wadouri:${url}`
  }), [series])
  const mprVoiRange = useMemo(() => {
    const center = Number(series?.metadata?.windowCenter)
    const width = Number(series?.metadata?.windowWidth)
    if (!Number.isFinite(center) || !Number.isFinite(width) || width <= 0) {
      return { lower: -1000, upper: 3000 }
    }
    return {
      lower: center - width / 2,
      upper: center + width / 2,
    }
  }, [series])

  useEffect(() => {
    if (imageIds.length < 2 || VIEWS.some(view => !elementRefs.current[view.id])) {
      setReady(false)
      setError('')
      onStatusChange(imageIds.length ? 'MPR 至少需要两个有效切片' : '请先解析一个 DICOM 序列')
      return
    }

    let disposed = false
    let resizeObserver: ResizeObserver | null = null
    let renderingEngine: any = null
    let mprToolGroup: any = null
    let volumeToolGroup: any = null
    let coreRuntime: typeof import('@cornerstonejs/core') | null = null
    let captureImageLoadFailure: ((event: Event) => void) | null = null
    const renderingEngineId = `dicom-mpr-rendering-${uid}`
    const volumeId = `cornerstoneStreamingImageVolume:dicom-professional-${series?.id || uid}-${uid}`
    const viewportIds = {
      axial: `dicom-mpr-axial-${uid}`,
      coronal: `dicom-mpr-coronal-${uid}`,
      sagittal: `dicom-mpr-sagittal-${uid}`,
      volume: `dicom-mpr-volume-${uid}`,
    }
    const mprToolGroupId = `dicom-mpr-tools-${uid}`
    const volumeToolGroupId = `dicom-mpr-volume-tools-${uid}`
    let lastProgress = -1
    let firstImageLoadFailure = ''

    setLoading(true)
    setReady(false)
    setProgress(0)
    setError('')
    onStatusChange(`MPR 正在载入 ${imageIds.length} 个 CBCT 切片`)

    initializeRuntime().then(async ({ core, tools }) => {
      if (disposed) return
      coreRuntime = core
      core.cache.purgeVolumeCache()
      const volumeImageIds = new Set(imageIds)
      captureImageLoadFailure = (event: Event) => {
        const detail = (event as CustomEvent).detail
        if (firstImageLoadFailure || !volumeImageIds.has(detail?.imageId)) return
        const reason = detail?.error?.error || detail?.error
        firstImageLoadFailure = reason?.message || reason?.statusText || String(reason || '未知客户端加载错误')
      }
      core.eventTarget.addEventListener(core.Enums.Events.IMAGE_LOAD_FAILED, captureImageLoadFailure)
      renderingEngine = new core.RenderingEngine(renderingEngineId)
      renderingEngine.setViewports([
        {
          viewportId: viewportIds.axial,
          type: core.Enums.ViewportType.ORTHOGRAPHIC,
          element: elementRefs.current.axial!,
          defaultOptions: { orientation: core.Enums.OrientationAxis.AXIAL, background: [0, 0, 0] },
        },
        {
          viewportId: viewportIds.coronal,
          type: core.Enums.ViewportType.ORTHOGRAPHIC,
          element: elementRefs.current.coronal!,
          defaultOptions: { orientation: core.Enums.OrientationAxis.CORONAL, background: [0, 0, 0] },
        },
        {
          viewportId: viewportIds.sagittal,
          type: core.Enums.ViewportType.ORTHOGRAPHIC,
          element: elementRefs.current.sagittal!,
          defaultOptions: { orientation: core.Enums.OrientationAxis.SAGITTAL, background: [0, 0, 0] },
        },
        {
          viewportId: viewportIds.volume,
          type: core.Enums.ViewportType.VOLUME_3D,
          element: elementRefs.current.volume!,
          defaultOptions: { background: [0, 0, 0] },
        },
      ])

      mprToolGroup = tools.ToolGroupManager.createToolGroup(mprToolGroupId)
      if (!mprToolGroup) throw new Error('无法创建 MPR 工具组')
      ;[tools.WindowLevelTool, tools.PanTool, tools.ZoomTool, tools.StackScrollTool].forEach(toolClass => {
        mprToolGroup.addTool(toolClass.toolName)
      })
      ;[viewportIds.axial, viewportIds.coronal, viewportIds.sagittal].forEach(viewportId => {
        mprToolGroup.addViewport(viewportId, renderingEngineId)
      })
      mprToolGroup.setToolActive(tools.WindowLevelTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Primary }],
      })
      mprToolGroup.setToolActive(tools.PanTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Auxiliary }],
      })
      mprToolGroup.setToolActive(tools.ZoomTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Secondary }],
      })
      mprToolGroup.setToolActive(tools.StackScrollTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Wheel }],
      })

      volumeToolGroup = tools.ToolGroupManager.createToolGroup(volumeToolGroupId)
      if (!volumeToolGroup) throw new Error('无法创建三维参考视图工具组')
      ;[tools.TrackballRotateTool, tools.PanTool, tools.ZoomTool].forEach(toolClass => {
        volumeToolGroup.addTool(toolClass.toolName)
      })
      volumeToolGroup.addViewport(viewportIds.volume, renderingEngineId)
      volumeToolGroup.setToolActive(tools.TrackballRotateTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Primary }],
      })
      volumeToolGroup.setToolActive(tools.PanTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Auxiliary }],
      })
      volumeToolGroup.setToolActive(tools.ZoomTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Secondary }],
      })

      await core.imageLoader.loadAndCacheImage(imageIds[Math.floor(imageIds.length / 2)])
      const volume = await core.volumeLoader.createAndCacheVolume(volumeId, { imageIds })
      await core.setVolumesForViewports(renderingEngine, [{ volumeId }], Object.values(viewportIds))
      ;[viewportIds.axial, viewportIds.coronal, viewportIds.sagittal].forEach(viewportId => {
        renderingEngine.getViewport(viewportId).setProperties({ voiRange: mprVoiRange })
      })
      const volumeViewport = renderingEngine.getViewport(viewportIds.volume)
      volumeViewport.setProperties({ preset: 'CT-Bone' })
      applyCbctRenderingStyle(volumeViewport, 'clinical')
      ;[viewportIds.axial, viewportIds.coronal, viewportIds.sagittal].forEach(viewportId => {
        renderingEngine.getViewport(viewportId).resetCamera()
      })
      resetCbctCameraToFront(volumeViewport)
      renderingEngine.renderViewports(Object.values(viewportIds))

      resizeObserver = new ResizeObserver(() => renderingEngine?.resize(true, true))
      VIEWS.forEach(view => resizeObserver?.observe(elementRefs.current[view.id]!))
      volume.load((loadStatus: any) => {
        if (disposed) return
        const processed = Number(loadStatus?.framesProcessed) || 0
        const loaded = Number(loadStatus?.framesLoaded) || 0
        const total = Number(loadStatus?.totalNumFrames) || imageIds.length
        const failed = Math.max(0, processed - loaded)
        const percentage = total ? Math.min(100, Math.round((processed / total) * 100)) : 0
        if (percentage !== lastProgress && (percentage === 100 || percentage >= lastProgress + 5)) {
          lastProgress = percentage
          setProgress(percentage)
          renderingEngine.renderViewports(Object.values(viewportIds))
          onStatusChange(`MPR 全分辨率处理中：${percentage}% · 成功 ${loaded}/${total}${failed ? ` · 失败 ${failed}` : ''}`)
        }
        if (processed >= total) {
          renderingEngine.renderViewports(Object.values(viewportIds))
          if (loaded < total) {
            const errorDetail = firstImageLoadFailure ? `；首个错误：${firstImageLoadFailure}` : ''
            const message = `MPR 载入不完整：成功 ${loaded}/${total} 个 CBCT 切片，失败 ${total - loaded} 个${errorDetail}`
            setError(message)
            setReady(false)
            setLoading(false)
            onStatusChange(message)
            onError(message)
            return
          }
          setReady(true)
          setLoading(false)
          onStatusChange(`MPR 已就绪：成功载入 ${loaded} 个 CBCT 切片，可用于浏览和沟通截图取景`)
        }
      })
    }).catch(reason => {
      if (disposed) return
      const message = reason?.message || 'MPR 体数据构建失败'
      setError(message)
      setLoading(false)
      onStatusChange(message)
      onError(message)
    })

    return () => {
      disposed = true
      resizeObserver?.disconnect()
      if (captureImageLoadFailure && coreRuntime) {
        coreRuntime.eventTarget.removeEventListener(coreRuntime.Enums.Events.IMAGE_LOAD_FAILED, captureImageLoadFailure)
      }
      if (mprToolGroup) {
        import('@cornerstonejs/tools').then(tools => tools.ToolGroupManager.destroyToolGroup(mprToolGroupId)).catch(() => {})
      }
      if (volumeToolGroup) {
        import('@cornerstonejs/tools').then(tools => tools.ToolGroupManager.destroyToolGroup(volumeToolGroupId)).catch(() => {})
      }
      renderingEngine?.destroy()
      coreRuntime?.cache.removeVolumeLoadObject(volumeId)
    }
  }, [imageIds, mprVoiRange, onError, onStatusChange, series?.id, uid])

  return (
    <div className="relative flex-1 min-h-[540px] bg-black">
      <div className="absolute inset-0 grid grid-cols-2 grid-rows-2 gap-px bg-gray-800">
        {VIEWS.map(view => (
          <div key={view.id} className="relative min-h-0 bg-black">
            <span className="absolute left-3 top-3 z-10 rounded bg-black/65 px-2 py-1 text-[11px] font-medium text-gray-300">
              {view.label}
            </span>
            <div ref={element => { elementRefs.current[view.id] = element }} onContextMenu={event => event.preventDefault()} className="absolute inset-0" />
          </div>
        ))}
      </div>
      {loading && (
        <div className="absolute bottom-4 left-1/2 z-20 w-[min(420px,calc(100%-2rem))] -translate-x-1/2 rounded-xl border border-blue-800/60 bg-gray-950/95 p-3 shadow-xl">
          <div className="flex justify-between text-xs text-gray-200">
            <span>正在载入 CBCT 切片</span>
            <span>{progress}%</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-800">
            <div className="h-full rounded-full bg-blue-500 transition-all" style={{ width: `${progress}%` }} />
          </div>
          <p className="mt-2 text-[11px] text-amber-300">载入完成前仅供定位浏览，请等待完整体数据完成。</p>
        </div>
      )}
      {ready && (
        <div className="absolute bottom-4 left-4 z-10 rounded-lg border border-emerald-800/60 bg-emerald-950/80 px-3 py-2 text-xs text-emerald-300">
          全分辨率体数据已就绪 · 正交视图滚轮切层 / 左键调窗 / 右键缩放 / 中键平移
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/70 px-8 text-sm text-gray-300">
          MPR 不可用：{error}
        </div>
      )}
    </div>
  )
}
