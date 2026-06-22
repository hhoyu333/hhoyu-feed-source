import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createWadoImageIds, getCornerstoneRuntime } from '../../imaging/core/dicomDataService'
import {
  acquireCornerstoneVolume,
  createSeriesVolumeId,
  type CornerstoneVolumeLease,
} from '../../imaging/core/volumeDataService'
import { createMprSystem, type MprConfig } from './CornerstoneMprSystem'
import { on } from '../../imaging/event-bus/imaging-event-bus'
import { useImagingRuntime } from '../../imaging/event-bus/useImagingRuntime'
import { setCrosshair, subscribe } from '../../imaging/state/ImagingState'

// ── Global renderer error handlers ──
window.addEventListener('unhandledrejection', (e) => {
  console.error('[VtkRenderer] Unhandled rejection:', e.reason)
})
window.addEventListener('error', (e) => {
  if (e.message?.includes('scalars')) return // already handled locally
  console.error('[VtkRenderer] Uncaught error:', e.message)
})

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
  { id: 'axial' as const, label: 'AXIAL', cn: '轴位', primary: 'A', secondary: 'R' },
  { id: 'coronal' as const, label: 'CORONAL', cn: '冠状位', primary: 'S', secondary: 'R' },
  { id: 'sagittal' as const, label: 'SAGITTAL', cn: '矢状位', primary: 'S', secondary: 'A' },
  { id: 'volume' as const, label: '3D', cn: '正面骨窗', primary: 'S', secondary: 'R' },
] as const

export default function CornerstoneMprViewer({ series, onStatusChange, onError }: Props) {
  const uid = useId().replace(/:/g, '')
  const elementRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [currentSliceInfo, setCurrentSliceInfo] = useState('')
  const [currentVoiInfo, setCurrentVoiInfo] = useState('')

  // ── Activate imaging runtime (one-time global) ──
  useImagingRuntime()
  const imageIds = useMemo(() => createWadoImageIds(series?.slices), [series])
  const mprVoiRange = useMemo(() => {
    const center = Number(series?.metadata?.windowCenter)
    const width = Number(series?.metadata?.windowWidth)
    if (!Number.isFinite(center) || !Number.isFinite(width) || width <= 0) {
      return { lower: -1000, upper: 3000 }
    }
    return { lower: center - width / 2, upper: center + width / 2 }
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
    let coreRuntime: typeof import('@cornerstonejs/core') | null = null
    let volumeLease: CornerstoneVolumeLease | null = null
    let captureImageLoadFailure: ((event: Event) => void) | null = null
    let progressRenderTimer: number | null = null
    let mprSystem: Awaited<ReturnType<typeof createMprSystem>> | null = null
    let unsubPick: (() => void) | null = null
    let unsubState: (() => void) | null = null
    let unsubScroll: (() => void) | null = null
    let unsubStruct: (() => void) | null = null
    const renderingEngineId = `dicom-mpr-rendering-${uid}`
    const volumeId = createSeriesVolumeId(series?.id, imageIds, '-mpr')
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
    let lastProgressRenderAt = 0
    const firstFrameStartedAt = performance.now()
    const scheduleProgressRender = () => {
      if (progressRenderTimer !== null || disposed) return
      const delay = Math.max(0, 80 - (performance.now() - lastProgressRenderAt))
      progressRenderTimer = window.setTimeout(() => {
        progressRenderTimer = null
        if (disposed || !mprSystem) return
        lastProgressRenderAt = performance.now()
        mprSystem.render()
      }, delay)
    }

    setLoading(true)
    setReady(false)
    setProgress(0)
    setError('')
    onStatusChange(`MPR 正在载入 ${imageIds.length} 个 CBCT 切片`)

    // Let React render the progress bar before heavy loading begins
    setTimeout(() => {

    getCornerstoneRuntime().then(async runtime => {
      try {
      const { core, tools } = runtime
      if (disposed) return
      coreRuntime = core
      const volumeImageIds = new Set(imageIds)
      captureImageLoadFailure = (event: Event) => {
        const detail = (event as CustomEvent).detail
        if (firstImageLoadFailure || !volumeImageIds.has(detail?.imageId)) return
        const reason = detail?.error?.error || detail?.error
        firstImageLoadFailure = reason?.message || reason?.statusText || String(reason || '未知客户端加载错误')
      }
      core.eventTarget.addEventListener(core.Enums.Events.IMAGE_LOAD_FAILED, captureImageLoadFailure)

      const config: MprConfig = {
        renderingEngineId, volumeId, viewportIds, mprToolGroupId, volumeToolGroupId,
        voiRange: mprVoiRange,
      }
      mprSystem = await createMprSystem(config, runtime, {
        axial: elementRefs.current.axial!,
        coronal: elementRefs.current.coronal!,
        sagittal: elementRefs.current.sagittal!,
        volume: elementRefs.current.volume!,
      })

      volumeLease = await acquireCornerstoneVolume({ volumeId, imageIds, runtime })
      if (disposed) { volumeLease.release(); volumeLease = null; return }

      const volume = volumeLease.volume
      await core.setVolumesForViewports(mprSystem.renderingEngine, [{ volumeId }], Object.values(viewportIds))
      // Re-apply rendering style after volume binding (TF was applied pre-volume in createMprSystem)
      const { applyCbctRenderingStyle } = await import('./cbctVolumeRendering')
      applyCbctRenderingStyle(mprSystem.renderingEngine.getViewport(viewportIds.volume), 'clinical')
      ;[viewportIds.axial, viewportIds.coronal, viewportIds.sagittal].forEach(vid => {
        mprSystem!.renderingEngine.getViewport(vid).setProperties({ voiRange: mprVoiRange })
      })
      // Initialize crosshair at volume center (world coordinate)
      await mprSystem.initResliceCursor(volume)
      mprSystem.render()

      // ── EventBus → ImagingState → UI (reactive flow) ──
      unsubPick = on('vtk.pick', (event) => {
        const { worldX, worldY, worldZ } = event.payload as Record<string, number>
        if (worldX !== undefined && worldY !== undefined && worldZ !== undefined) {
          setCrosshair({ x: worldX, y: worldY, z: worldZ })
          setSelectedStructure('bone')
          if (import.meta.env.DEV) console.log('[EventBus] vtk.pick → ImagingState.crosshair', { worldX, worldY, worldZ })
        }
      })

      // Reactive: ImagingState crosshair → MPR render
      unsubState = subscribe((s) => {
        mprSystem!.moveCrosshairTo([s.crosshair.x, s.crosshair.y, s.crosshair.z])
        mprSystem!.render()
      })

      // ── EventBus: mpr.scroll consumer ──
      unsubScroll = on('mpr.scroll', (event) => {
        const { delta, plane } = event.payload as Record<string, unknown>
        if (import.meta.env.DEV) console.log('[EventBus] mpr.scroll consumed:', plane, delta)
        // Cornerstone3D StackScrollTool handles scroll natively
        // This consumer enables cross-system notification
      })

      // ── EventBus: structure.select consumer ──
      unsubStruct = on('structure.select', (event) => {
        const { structure } = event.payload as Record<string, string>
        if (structure) {
          import('../../imaging/state/ImagingState').then(({ setSelectedStructure }) => {
            setSelectedStructure(structure)
          })
          if (import.meta.env.DEV) console.log('[EventBus] structure.select consumed:', structure)
        }
      })

      resizeObserver = new ResizeObserver(() => mprSystem?.renderingEngine?.resize(true, true))
      VIEWS.forEach(view => resizeObserver?.observe(elementRefs.current[view.id]!))

      volume.load((loadStatus: any) => {
        if (disposed) return
        const processed = Number(loadStatus?.framesProcessed) || 0
        const loaded = Number(loadStatus?.framesLoaded) || 0
        const total = Number(loadStatus?.totalNumFrames) || imageIds.length
        const failed = Math.max(0, processed - loaded)
        const percentage = total ? Math.min(100, Math.round((processed / total) * 100)) : 0
        if (percentage !== lastProgress && (percentage === 100 || percentage >= lastProgress + 2)) {
          lastProgress = percentage
          setProgress(percentage)
          scheduleProgressRender()
          onStatusChange(`MPR 全分辨率处理中：${percentage}% · 成功 ${loaded}/${total}${failed ? ` · 失败 ${failed}` : ''}`)
        }
        if (processed >= total) {
          if (progressRenderTimer !== null) { window.clearTimeout(progressRenderTimer); progressRenderTimer = null }
          mprSystem!.render()
          if (loaded < total) {
            const errorDetail = firstImageLoadFailure ? `；首个错误：${firstImageLoadFailure}` : ''
            const message = `MPR 载入不完整：成功 ${loaded}/${total} 个 CBCT 切片，失败 ${total - loaded} 个${errorDetail}`
            setError(message); setReady(false); setLoading(false)
            onStatusChange(message); onError(message)
            return
          }
          setReady(true); setLoading(false)
          if (import.meta.env.DEV) {
            console.log('[HHOYU Imaging Perf] MPR first frame', {
              durationMs: Math.round(performance.now() - firstFrameStartedAt),
              slices: total,
            })
          }
          setCurrentSliceInfo(`${series?.slices?.length || 0} 层`)
          if (mprVoiRange) setCurrentVoiInfo(`${Math.round(mprVoiRange.upper - mprVoiRange.lower)} / ${Math.round((mprVoiRange.lower + mprVoiRange.upper) / 2)}`)
          onStatusChange(`MPR 已就绪：成功载入 ${loaded} 个 CBCT 切片，可用于浏览和沟通截图取景`)
        }
      })
      } catch (err: unknown) {
        if (disposed) return
        const message = err instanceof Error ? err.message : String(err)
        console.error('[MPR] init error:', message)
        setError(message); setLoading(false)
        onStatusChange(message); onError(message)
      }
    }).catch(reason => {
      if (disposed) return
      const message = reason?.message || 'MPR 体数据构建失败'
      setError(message); setLoading(false)
      onStatusChange(message); onError(message)
    })
    }, 50)

    return () => {
      disposed = true
      if (progressRenderTimer !== null) window.clearTimeout(progressRenderTimer)
      resizeObserver?.disconnect()
      if (captureImageLoadFailure && coreRuntime) {
        coreRuntime.eventTarget.removeEventListener(coreRuntime.Enums.Events.IMAGE_LOAD_FAILED, captureImageLoadFailure)
      }
      unsubPick?.()
      unsubState?.()
      unsubScroll?.()
      unsubStruct?.()
      mprSystem?.destroy()
      volumeLease?.release()
    }
  }, [imageIds, mprVoiRange, onError, onStatusChange, series?.id, uid])

  return (
    <div className="relative flex-1 min-h-[540px] bg-black">
      <div className="absolute inset-0 grid grid-cols-2 grid-rows-2 gap-0.5 bg-gray-900">
        {VIEWS.map(view => (
          <div key={view.id} className="relative min-h-0 bg-black">
            <div className="absolute left-3 top-3 z-10 rounded-md border border-gray-700/80 bg-black/70 px-2.5 py-1.5 shadow-sm">
              <p className="text-[11px] font-semibold tracking-wide text-gray-100">{view.label}</p>
              <p className="mt-0.5 text-[10px] text-gray-400">{view.cn}</p>
            </div>
            <div className="pointer-events-none absolute right-3 bottom-3 z-10 h-12 w-12 rounded border border-gray-700/70 bg-black/45 text-[10px] font-semibold text-gray-300">
              <span className="absolute left-1/2 top-1 -translate-x-1/2">{view.primary}</span>
              <span className="absolute right-1 top-1/2 -translate-y-1/2">{view.secondary}</span>
              <span className="absolute left-1/2 top-1/2 h-px w-7 -translate-x-1/2 bg-gray-600" />
              <span className="absolute left-1/2 top-1/2 h-7 w-px -translate-y-1/2 bg-gray-600" />
            </div>
            {view.id === 'volume' && (
              <div className="absolute right-3 top-3 z-10 rounded bg-amber-950/80 px-2 py-1 text-[10px] text-amber-200">
                CDX 风格琥珀骨窗
              </div>
            )}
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
      <div className="absolute bottom-4 right-4 z-10 flex items-center gap-3 rounded-lg border border-gray-800/60 bg-gray-950/85 px-3 py-1.5 text-[11px] text-gray-400">
        <span>{currentSliceInfo}</span>
        {currentVoiInfo && <span className="text-gray-500">|</span>}
        {currentVoiInfo && <span>WW/WL: {currentVoiInfo}</span>}
      </div>
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/70 px-8 text-sm text-gray-300">
          MPR 不可用：{error}
        </div>
      )}
    </div>
  )
}
