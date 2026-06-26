import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DicomViewer2D from './DicomViewer2D.jsx'
import CornerstoneDicomViewer from './CornerstoneDicomViewer.tsx'
import CornerstoneClippingVolumeViewer from './CornerstoneClippingVolumeViewer.tsx'
import PanoramicViewer from './PanoramicViewer.tsx'
import VtkJsBoneWindowViewer from './VtkJsBoneWindowViewer.tsx'
import { createContextRegistry } from '../../../packages/imaging-engine/src/rendering/render-context-manager'
import { dispatch, on, type ImagingEvent } from '../../imaging/event-bus/imaging-event-bus'
import { installRoiLocalMeshOrchestrator, uninstallRoiLocalMeshOrchestrator } from '../../imaging/mesh/roiLocalMeshOrchestrator'
import { getClinicalState, clearRoiLocalMesh, resetClinicalState } from '../../imaging/state/clinicalState'

export type ViewerMode = 'cornerstoneStack' | 'volumeClipping' | 'panoramic' | 'mesh3d'

type Props = {
  series: any
  sliceIndex: number
  mode: ViewerMode
  onModeChange: (mode: ViewerMode) => void
  onSliceChange: (index: number) => void
  onFallback: (message: string) => void
  onCaptureReady: (capture: null | ((options?: { format?: 'png' | 'webp'; aspectRatio?: '16:9' }) => Promise<Blob>)) => void
  onRequestCapture?: (options?: { format?: 'png' | 'webp'; aspectRatio?: '16:9' }) => void | Promise<void>
  annotations: any[]
  onAnnotationsChange: (annotations: any[]) => void
  onVolumeStatusChange: (message: string) => void
}

const MODES: Array<{ id: ViewerMode, label: string }> = [
  { id: 'panoramic', label: '全景 / 植入' },
  { id: 'volumeClipping', label: '内部观察 3D' },
  { id: 'mesh3d', label: '3D骨面' },
]

const WINDOW_PRESETS = {
  bone:    { center: 400,  width: 2000, label: '骨窗' },
  soft:    { center: 50,   width: 400,  label: '软组织' },
  lung:    { center: -500, width: 1500, label: '肺窗' },
  full:    { label: '全范围' }, // special: reset to full range
}

function createImagingWorkflowKey(series: any): string {
  if (!series) return 'no-series'
  const metadata = series.metadata || {}
  const firstSlice = series.slices?.[0] || {}
  const lastSlice = series.slices?.[series.slices.length - 1] || {}
  return [
    series.id || metadata.seriesInstanceUid || 'unknown-series',
    metadata.patientId || '',
    metadata.patientName || '',
    metadata.studyDate || '',
    series.nativeRenderHandleId || series.nativeHandleId || '',
    series.sliceCount || series.slices?.length || 0,
    firstSlice.filePath || firstSlice.fileUrl || firstSlice.fileId || '',
    lastSlice.filePath || lastSlice.fileUrl || lastSlice.fileId || '',
  ].join('|')
}

export default function CornerstoneViewportLayout({
  series,
  sliceIndex,
  mode,
  onModeChange,
  onSliceChange,
  onFallback,
  onCaptureReady,
  onRequestCapture,
  annotations,
  onAnnotationsChange,
  onVolumeStatusChange,
}: Props) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [activeTool, setActiveTool] = useState<'windowLevel' | 'pan' | 'zoom' | 'length' | 'angle'>('windowLevel')
  const [resetToken, setResetToken] = useState(0)
  const viewportAPI = useRef<{ applyPreset: (c: number, w: number) => void; getVOI: () => { center: number; width: number } | null } | null>(null)
  const [wlInfo, setWlInfo] = useState<{ center: number; width: number } | null>(null)
  const workflowKey = useMemo(() => createImagingWorkflowKey(series), [series])
  const [mounted3dModes, setMounted3dModes] = useState<Record<'volumeClipping' | 'mesh3d', boolean>>({
    volumeClipping: mode === 'volumeClipping',
    mesh3d: mode === 'mesh3d',
  })
  const noopCaptureReady = useCallback(() => {}, [])
  const isVolumeClippingActive = mode === 'volumeClipping'
  const isMesh3dActive = mode === 'mesh3d'

  // ── RenderContextManager integration ──
  const contextRegistryRef = useRef(createContextRegistry())
  const contextIdRef = useRef(`cornerstone-mpr-${Date.now()}`)

  useEffect(() => {
    resetClinicalState()
    setMounted3dModes({
      volumeClipping: mode === 'volumeClipping',
      mesh3d: mode === 'mesh3d',
    })
  }, [workflowKey])

  useEffect(() => {
    if (mode === 'volumeClipping' || mode === 'mesh3d') {
      setMounted3dModes(prev => prev[mode] ? prev : { ...prev, [mode]: true })
    }
  }, [mode])

  // Register canvases into RenderContextManager when they appear
  useEffect(() => {
    const tryRegister = () => {
      const canvases = stageRef.current?.querySelectorAll('canvas')
      if (!canvases || canvases.length === 0) return false
      for (const canvas of canvases) {
        if (!(canvas instanceof HTMLCanvasElement)) continue
        try {
          contextRegistryRef.current.createCornerstoneContext(
            `cornerstone-canvas-${Date.now()}-${Math.random().toString(36).slice(2,6)}`,
            canvas,
          )
        } catch {}
      }
      return canvases.length > 0 // stop trying if any found
    }
    if (tryRegister()) return
    // Canvas elements appear after Cornerstone RenderingEngine initializes
    const timer = setInterval(() => { if (tryRegister()) clearInterval(timer) }, 500)
    return () => { clearInterval(timer) }
  }, [])

  useEffect(() => {
    return () => {
      contextRegistryRef.current.dispose()
      if (import.meta.env.DEV) console.log('[RenderContext] Cornerstone context disposed')
    }
  }, [])

  const handleError = useCallback((message: string) => {
    onFallback(message)
  }, [onFallback])

  // Periodically poll VOI from cornerstone stack viewport
  useEffect(() => {
    if (mode !== 'cornerstoneStack') return
    const timer = setInterval(() => {
      if (viewportAPI.current) {
        const voi = viewportAPI.current.getVOI()
        if (voi && (voi.center !== wlInfo?.center || voi.width !== wlInfo?.width)) {
          setWlInfo(voi)
        }
      }
    }, 300)
    return () => { clearInterval(timer); setWlInfo(null) }
  }, [mode])

  const handlePreset = useCallback((center: number, width: number) => {
    viewportAPI.current?.applyPreset(center, width)
    setWlInfo({ center, width })
  }, [])

  const handleFullRange = useCallback(() => {
    const api = viewportAPI.current
    if (!api) return
    // Use a very wide window to approximate full range
    api.applyPreset(0, 4096)
    setWlInfo({ center: 0, width: 4096 })
  }, [])

  const handleViewportAPI = useCallback((api: { applyPreset: (c: number, w: number) => void; getVOI: () => { center: number; width: number } | null }) => {
    viewportAPI.current = api
  }, [])

  useEffect(() => {
    if (mode === 'volumeClipping' || mode === 'mesh3d') return
    onCaptureReady(async () => {
      const startedAt = performance.now()
      const stage = stageRef.current
      if (!stage) throw new Error('当前影像工作区尚未准备好截图')
      const canvases = Array.from(stageRef.current?.querySelectorAll('canvas') || [])
        .filter(canvas => canvas.width > 0 && canvas.height > 0)
      if (!canvases.length) throw new Error('当前切片尚未完成渲染，请稍后重试')
      const stageRect = stage.getBoundingClientRect()
      const scale = Math.min(2, window.devicePixelRatio || 1)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(stageRect.width * scale))
      canvas.height = Math.max(1, Math.round(stageRect.height * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('无法读取当前影像画面')
      context.fillStyle = '#000000'
      context.fillRect(0, 0, canvas.width, canvas.height)
      canvases.forEach(source => {
        const rect = source.getBoundingClientRect()
        const x = Math.round((rect.left - stageRect.left) * scale)
        const y = Math.round((rect.top - stageRect.top) * scale)
        const width = Math.round(rect.width * scale)
        const height = Math.round(rect.height * scale)
        context.drawImage(source, x, y, width, height)
      })
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(result => {
          if (result) resolve(result)
          else reject(new Error('无法生成当前影像截图'))
        }, 'image/png')
      })
      if (import.meta.env.DEV) {
        console.log('[HHOYU Imaging Perf] screenshot generated', {
          workspace: mode,
          durationMs: Math.round(performance.now() - startedAt),
          bytes: blob.size,
        })
      }
      return blob
    })
    return () => onCaptureReady(null)
  }, [mode, onCaptureReady])

  // Listen for CPR → volume-clipping mode switch
  useEffect(() => {
    const handler = () => onModeChange('volumeClipping')
    window.addEventListener('hhoyu:open-volume-clipping', handler)
    return () => window.removeEventListener('hhoyu:open-volume-clipping', handler)
  }, [onModeChange])

  // Install the ROI Local Mesh orchestrator once at the shared layout level
  // (NOT inside the per-instance viewers, to avoid double registration). (Phase 3)
  useEffect(() => {
    installRoiLocalMeshOrchestrator()
    if (typeof window !== 'undefined') {
      ;(window as any).debugOpenMesh3d = () => {
        window.dispatchEvent(new CustomEvent('hhoyu:open-mesh3d', { detail: { source: 'debug' } }))
      }
      ;(window as any).debugGenerateRoiLocalMeshEvent = () => {
        const state = getClinicalState()
        console.log('[ROI Local Mesh] debug state', state.roiBox, state.localMesh)
      }
    }
    return () => uninstallRoiLocalMeshOrchestrator()
  }, [])

  // Listen for ROI Local Mesh → mesh3d mode switch (mirror of open-volume-clipping)
  useEffect(() => {
    const handleOpenMesh3d = (event: Event) => {
      const detail = (event as CustomEvent).detail
      console.info('[ROI Local Mesh] open-mesh3d received in layout', detail)
      onModeChange('mesh3d')
    }
    window.addEventListener('hhoyu:open-mesh3d', handleOpenMesh3d)
    return () => window.removeEventListener('hhoyu:open-mesh3d', handleOpenMesh3d)
  }, [onModeChange])

  return (
    <section className="h-full min-h-[580px] flex flex-col bg-gray-950">
      <div className="px-4 py-3 border-b border-gray-800 flex flex-wrap items-center justify-between gap-3 text-gray-200">
        <div>
          <h2 className="text-sm font-semibold">影像查看工作区</h2>
          <p className="mt-0.5 text-[11px] text-gray-500">MPR · 全景 / 植入 · 内部观察 3D</p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {MODES.map(item => (
            <button
              key={item.id}
              type="button"
              disabled={item.id !== 'cornerstoneStack' && !series?.slices?.length}
              title={!series?.slices?.length && item.id !== 'cornerstoneStack' ? '请先解析 DICOM 序列' : undefined}
              onClick={() => { if (item.id === 'mesh3d') clearRoiLocalMesh(); onModeChange(item.id) }}
              className={`h-8 px-3 rounded-md text-xs border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                mode === item.id
                  ? 'bg-blue-600 border-blue-500 text-white'
                  : 'bg-gray-900 border-gray-700 hover:bg-gray-800'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Window presets bar (only in stack mode) */}
      {mode === 'cornerstoneStack' && (
        <div className="px-4 py-2 border-b border-gray-800 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-gray-500 mr-1">窗位预设</span>
          {Object.entries(WINDOW_PRESETS).map(([key, p]) => (
            <button
              key={key}
              type="button"
              disabled={!series?.slices?.length}
              onClick={() => p.center !== undefined ? handlePreset(p.center, p.width!) : handleFullRange()}
              className="h-7 px-2.5 rounded border border-gray-700 bg-gray-900 hover:border-gray-500 hover:bg-gray-800 text-gray-300 disabled:opacity-40 transition-colors"
            >
              {p.label}
            </button>
          ))}
          {wlInfo && (
            <span className="text-cyan-400 ml-2 tabular-nums">
              WL:{wlInfo.center} WW:{wlInfo.width}
            </span>
          )}
        </div>
      )}

      <div ref={stageRef} className="flex-1 min-h-0 flex flex-col">
        <div className={mode === 'cornerstoneStack' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          {mode === 'cornerstoneStack' ? (
            <>
              <CornerstoneToolbar
                activeTool={activeTool}
                disabled={!series?.slices?.length}
                onSelectTool={tool => setActiveTool(tool as typeof activeTool)}
                onReset={() => setResetToken(value => value + 1)}
              />
              <CornerstoneDicomViewer
                series={series}
                sliceIndex={sliceIndex}
                activeTool={activeTool}
                resetToken={resetToken}
                onSliceChange={onSliceChange}
                onError={handleError}
                annotations={annotations}
                onAnnotationsChange={onAnnotationsChange}
                onViewportAPI={handleViewportAPI}
              />
            </>
          ) : null}
        </div>

        {mounted3dModes.volumeClipping ? (
          <div key={`volumeClipping-${workflowKey}`} className={isVolumeClippingActive ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
            <CornerstoneClippingVolumeViewer
              series={series}
              onStatusChange={onVolumeStatusChange}
              onError={onFallback}
              onCaptureReady={isVolumeClippingActive ? onCaptureReady : noopCaptureReady}
              onRequestCapture={onRequestCapture}
              active={isVolumeClippingActive}
              toolbarMode="volume"
            />
          </div>
        ) : null}

        {mounted3dModes.mesh3d ? (
          <div key={`mesh3d-${workflowKey}`} className={isMesh3dActive ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
            <VtkJsBoneWindowViewer
              series={series}
              onStatusChange={onVolumeStatusChange}
              onError={onFallback}
              onCaptureReady={isMesh3dActive ? onCaptureReady : noopCaptureReady}
              onRequestCapture={onRequestCapture}
              active={isMesh3dActive}
              toolbarMode="mesh"
            />
          </div>
        ) : null}

        {mode === 'panoramic' ? (
          <PanoramicViewer
            series={series}
            onStatusChange={onVolumeStatusChange}
            onError={onFallback}
          />
        ) : mode !== 'cornerstoneStack' && mode !== 'volumeClipping' && mode !== 'mesh3d' ? (
          <DicomViewer2D series={series} sliceIndex={sliceIndex} onSliceChange={onSliceChange} />
        ) : null}
      </div>
    </section>
  )
}
