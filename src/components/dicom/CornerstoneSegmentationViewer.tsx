import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { loadSegmentationCaseState, saveSegmentationCaseState } from '../../services/dicom/segmentationCaseState'
import { createWadoImageIds, getCornerstoneRuntime } from '../../imaging/core/dicomDataService'
import {
  acquireCornerstoneVolume,
  createSeriesVolumeId,
  releaseCornerstoneVolume,
  type CornerstoneVolumeLease,
} from '../../imaging/core/volumeDataService'

type Series = {
  id?: string
  slices?: Array<{ fileId: string, fileUrl: string }>
} | null

type Props = {
  series: Series
  onStatusChange: (message: string) => void
  onError: (message: string) => void
}

type EditTool = 'brush' | 'erase' | 'circle' | 'rectangle'

const VIEWS = [
  { id: 'axial', label: 'AXIAL / 轴位' },
  { id: 'coronal', label: 'CORONAL / 冠状位' },
  { id: 'sagittal', label: 'SAGITTAL / 矢状位' },
] as const

const SEGMENTS = [
  { index: 1, label: '下颌骨', color: [255, 166, 64, 190] },
  { index: 2, label: '上颌骨', color: [88, 188, 255, 190] },
  { index: 3, label: '牙齿', color: [255, 244, 174, 210] },
  { index: 4, label: '植体', color: [208, 208, 220, 220] },
  { index: 5, label: '左侧神经管', color: [240, 102, 135, 210] },
  { index: 6, label: '右侧神经管', color: [185, 116, 255, 210] },
] as const

const TOOL_OPTIONS: Array<{ id: EditTool, label: string }> = [
  { id: 'brush', label: '画笔' },
  { id: 'erase', label: '擦除' },
  { id: 'circle', label: '圆形区域' },
  { id: 'rectangle', label: '矩形区域' },
]

function activateEditTool(tools: typeof import('@cornerstonejs/tools'), toolGroup: any, activeTool: EditTool) {
  ;[tools.BrushTool, tools.CircleScissorsTool, tools.RectangleScissorsTool].forEach(toolClass => {
    toolGroup.setToolPassive(toolClass.toolName, { removeAllBindings: true })
  })

  if (activeTool === 'brush' || activeTool === 'erase') {
    toolGroup.setActiveStrategy(
      tools.BrushTool.toolName,
      activeTool === 'erase' ? 'ERASE_INSIDE_CIRCLE' : 'FILL_INSIDE_CIRCLE',
    )
    toolGroup.setToolActive(tools.BrushTool.toolName, {
      bindings: [{ mouseButton: tools.Enums.MouseBindings.Primary }],
    })
    return
  }

  const toolClass = activeTool === 'circle' ? tools.CircleScissorsTool : tools.RectangleScissorsTool
  toolGroup.setActiveStrategy(toolClass.toolName, 'FILL_INSIDE')
  toolGroup.setToolActive(toolClass.toolName, {
    bindings: [{ mouseButton: tools.Enums.MouseBindings.Primary }],
  })
}

export default function CornerstoneSegmentationViewer({ series, onStatusChange, onError }: Props) {
  const uid = useId().replace(/:/g, '')
  const elementRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const toolGroupRef = useRef<any>(null)
  const runtimeToolsRef = useRef<typeof import('@cornerstonejs/tools') | null>(null)
  const segmentationIdRef = useRef('')
  const labelmapVolumeRef = useRef<any>(null)
  const [activeTool, setActiveTool] = useState<EditTool>('brush')
  const [activeSegment, setActiveSegment] = useState(1)
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState('')
  const imageIds = useMemo(() => createWadoImageIds(series?.slices), [series])

  const saveDraft = async () => {
    if (!series?.id || !labelmapVolumeRef.current || !window.electronAPI?.fs) return
    setSaving(true)
    try {
      const saved = await saveSegmentationCaseState(window.electronAPI.fs, series.id, labelmapVolumeRef.current)
      setSavedAt(saved.updatedAt)
      setDirty(false)
      onStatusChange('分割草稿已保存在本机')
    } catch (reason: any) {
      const message = reason?.message || '分割草稿保存失败'
      onStatusChange(message)
      onError(message)
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    if (runtimeToolsRef.current && toolGroupRef.current) {
      activateEditTool(runtimeToolsRef.current, toolGroupRef.current, activeTool)
    }
  }, [activeTool])

  useEffect(() => {
    if (runtimeToolsRef.current && segmentationIdRef.current) {
      runtimeToolsRef.current.segmentation.segmentIndex.setActiveSegmentIndex(segmentationIdRef.current, activeSegment)
    }
  }, [activeSegment])

  useEffect(() => {
    if (imageIds.length < 2 || VIEWS.some(view => !elementRefs.current[view.id])) {
      setReady(false)
      setError('')
      onStatusChange(imageIds.length ? '分割编辑至少需要两个有效切片' : '请先解析一个 DICOM 序列')
      return
    }

    let disposed = false
    let resizeObserver: ResizeObserver | null = null
    let renderingEngine: any = null
    let toolGroup: any = null
    let coreRuntime: typeof import('@cornerstonejs/core') | null = null
    let toolsRuntime: typeof import('@cornerstonejs/tools') | null = null
    let sourceVolumeLease: CornerstoneVolumeLease | null = null
    let markDirty: ((event: Event) => void) | null = null
    const renderingEngineId = `dicom-segmentation-rendering-${uid}`
    const sourceVolumeId = createSeriesVolumeId(series?.id, imageIds, '-seg')
    const labelmapVolumeId = `dicom-segmentation-labelmap-${series?.id || uid}-${uid}`
    const segmentationId = `dicom-segmentation-${series?.id || uid}-${uid}`
    const toolGroupId = `dicom-segmentation-tools-${uid}`
    const viewportIds = Object.fromEntries(VIEWS.map(view => [
      view.id,
      `dicom-segmentation-${view.id}-${uid}`,
    ])) as Record<(typeof VIEWS)[number]['id'], string>
    const allViewportIds = Object.values(viewportIds)
    let lastProgress = -1

    setLoading(true)
    setReady(false)
    setProgress(0)
    setError('')
    setDirty(false)
    setSavedAt('')
    onStatusChange(`分割编辑器正在载入 ${imageIds.length} 个 CBCT 切片`)

    getCornerstoneRuntime().then(async runtime => {
      const { core, tools } = runtime
      if (disposed) return
      coreRuntime = core
      toolsRuntime = tools
      runtimeToolsRef.current = tools
      segmentationIdRef.current = segmentationId
      renderingEngine = new core.RenderingEngine(renderingEngineId)
      renderingEngine.setViewports(VIEWS.map(view => ({
        viewportId: viewportIds[view.id],
        type: core.Enums.ViewportType.ORTHOGRAPHIC,
        element: elementRefs.current[view.id]!,
        defaultOptions: {
          orientation: core.Enums.OrientationAxis[view.id.toUpperCase() as 'AXIAL' | 'CORONAL' | 'SAGITTAL'],
          background: [0, 0, 0],
        },
      })))

      toolGroup = tools.ToolGroupManager.createToolGroup(toolGroupId)
      if (!toolGroup) throw new Error('无法创建分割编辑工具组')
      ;[
        tools.PanTool,
        tools.ZoomTool,
        tools.StackScrollTool,
        tools.BrushTool,
        tools.CircleScissorsTool,
        tools.RectangleScissorsTool,
      ].forEach(toolClass => toolGroup.addTool(toolClass.toolName))
      allViewportIds.forEach(viewportId => toolGroup.addViewport(viewportId, renderingEngineId))
      toolGroup.setToolActive(tools.PanTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Auxiliary }],
      })
      toolGroup.setToolActive(tools.ZoomTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Secondary }],
      })
      toolGroup.setToolActive(tools.StackScrollTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Wheel }],
      })
      activateEditTool(tools, toolGroup, activeTool)
      toolGroupRef.current = toolGroup

      sourceVolumeLease = await acquireCornerstoneVolume({
        volumeId: sourceVolumeId,
        imageIds,
        runtime,
      })
      if (disposed) {
        sourceVolumeLease.release()
        sourceVolumeLease = null
        return
      }
      const sourceVolume = sourceVolumeLease.volume
      await core.setVolumesForViewports(renderingEngine, [{ volumeId: sourceVolumeId }], allViewportIds)
      const labelmapVolume = core.volumeLoader.createAndCacheDerivedLabelmapVolume(sourceVolumeId, { volumeId: labelmapVolumeId })
      labelmapVolumeRef.current = labelmapVolume
      try {
        const saved = await loadSegmentationCaseState(window.electronAPI?.fs, series?.id, labelmapVolume)
        if (saved?.updatedAt) setSavedAt(saved.updatedAt)
      } catch (reason: any) {
        onStatusChange(reason?.message || '已有分割草稿载入失败，已创建空白草稿')
      }
      tools.segmentation.addSegmentations([{
        segmentationId,
        representation: {
          type: tools.Enums.SegmentationRepresentations.Labelmap,
          data: { volumeId: labelmapVolumeId, referencedVolumeId: sourceVolumeId },
        },
        config: {
          label: '牙科结构分割草稿',
          segments: Object.fromEntries(SEGMENTS.map(segment => [
            segment.index,
            { label: segment.label, active: segment.index === activeSegment, locked: false },
          ])),
        },
      }])
      tools.segmentation.addLabelmapRepresentationToViewportMap(Object.fromEntries(
        allViewportIds.map(viewportId => [viewportId, [{ segmentationId }]]),
      ))
      allViewportIds.forEach(viewportId => {
        tools.segmentation.activeSegmentation.setActiveSegmentation(viewportId, segmentationId)
        SEGMENTS.forEach(segment => {
          tools.segmentation.config.color.setSegmentIndexColor(viewportId, segmentationId, segment.index, [...segment.color])
        })
        renderingEngine.getViewport(viewportId).resetCamera()
      })
      tools.segmentation.segmentIndex.setActiveSegmentIndex(segmentationId, activeSegment)
      markDirty = (event: Event) => {
        if ((event as CustomEvent).detail?.segmentationId !== segmentationId) return
        setDirty(true)
      }
      core.eventTarget.addEventListener(tools.Enums.Events.SEGMENTATION_DATA_MODIFIED, markDirty)
      renderingEngine.renderViewports(allViewportIds)

      resizeObserver = new ResizeObserver(() => renderingEngine?.resize(true, true))
      VIEWS.forEach(view => resizeObserver?.observe(elementRefs.current[view.id]!))
      sourceVolume.load((loadStatus: any) => {
        if (disposed) return
        const processed = Number(loadStatus?.framesProcessed) || 0
        const loaded = Number(loadStatus?.framesLoaded) || 0
        const total = Number(loadStatus?.totalNumFrames) || imageIds.length
        const percentage = total ? Math.min(100, Math.round((processed / total) * 100)) : 0
        if (percentage !== lastProgress && (percentage === 100 || percentage >= lastProgress + 5)) {
          lastProgress = percentage
          setProgress(percentage)
          renderingEngine.renderViewports(allViewportIds)
          onStatusChange(`分割编辑器全分辨率处理中：${percentage}%`)
        }
        if (processed >= total) {
          if (loaded < total) {
            const message = `分割编辑器载入不完整：成功 ${loaded}/${total} 个 CBCT 切片`
            setError(message)
            setReady(false)
            setLoading(false)
            onStatusChange(message)
            onError(message)
            return
          }
          setReady(true)
          setLoading(false)
          onStatusChange('分割编辑器已就绪：可在三个方向逐层修正 Labelmap')
        }
      })
    }).catch(reason => {
      if (disposed) return
      const message = reason?.message || '分割编辑器初始化失败'
      setError(message)
      setLoading(false)
      onStatusChange(message)
      onError(message)
    })

    return () => {
      disposed = true
      resizeObserver?.disconnect()
      if (toolsRuntime) {
        if (markDirty && coreRuntime) {
          coreRuntime.eventTarget.removeEventListener(toolsRuntime.Enums.Events.SEGMENTATION_DATA_MODIFIED, markDirty)
        }
        toolsRuntime.segmentation.removeSegmentation(segmentationId)
        toolsRuntime.ToolGroupManager.destroyToolGroup(toolGroupId)
      }
      renderingEngine?.destroy()
      releaseCornerstoneVolume(labelmapVolumeId).catch(() => {})
      sourceVolumeLease?.release()
      toolGroupRef.current = null
      runtimeToolsRef.current = null
      segmentationIdRef.current = ''
      labelmapVolumeRef.current = null
    }
  }, [imageIds, onError, onStatusChange, series?.id, uid])

  return (
    <div className="relative flex-1 min-h-[540px] bg-black">
      <div className="absolute inset-x-0 top-0 z-20 flex flex-wrap items-center gap-2 border-b border-gray-800 bg-gray-950/95 px-3 py-2 text-xs">
        <span className="mr-1 text-gray-500">结构</span>
        {SEGMENTS.map(segment => (
          <button
            key={segment.index}
            type="button"
            onClick={() => setActiveSegment(segment.index)}
            className={`h-7 rounded border px-2.5 ${activeSegment === segment.index ? 'border-blue-400 bg-blue-600 text-white' : 'border-gray-700 bg-gray-900 text-gray-300 hover:bg-gray-800'}`}
          >
            {segment.label}
          </button>
        ))}
        <span className="ml-2 mr-1 text-gray-500">工具</span>
        {TOOL_OPTIONS.map(tool => (
          <button
            key={tool.id}
            type="button"
            onClick={() => setActiveTool(tool.id)}
            className={`h-7 rounded border px-2.5 ${activeTool === tool.id ? 'border-cyan-400 bg-cyan-700 text-white' : 'border-gray-700 bg-gray-900 text-gray-300 hover:bg-gray-800'}`}
          >
            {tool.label}
          </button>
        ))}
        <button
          type="button"
          disabled={!ready || saving || !dirty}
          onClick={saveDraft}
          className="ml-auto h-7 rounded border border-emerald-700 bg-emerald-800 px-3 text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {saving ? '正在保存...' : '保存本地草稿'}
        </button>
        <span className={dirty ? 'text-amber-300' : 'text-gray-500'}>
          {dirty ? '有未保存修改' : savedAt ? '已保存' : '新建草稿'}
        </span>
      </div>
      <div className="absolute inset-x-0 bottom-0 top-12 grid grid-cols-3 gap-px bg-gray-800">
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
        <div className="absolute bottom-4 left-1/2 z-30 w-[min(420px,calc(100%-2rem))] -translate-x-1/2 rounded-xl border border-blue-800/60 bg-gray-950/95 p-3 shadow-xl">
          <div className="flex justify-between text-xs text-gray-200">
            <span>正在准备可编辑 Labelmap</span>
            <span>{progress}%</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-800">
            <div className="h-full rounded-full bg-blue-500 transition-all" style={{ width: `${progress}%` }} />
          </div>
        </div>
      )}
      {ready && (
        <div className="absolute bottom-4 left-4 z-20 rounded-lg border border-emerald-800/60 bg-emerald-950/80 px-3 py-2 text-xs text-emerald-300">
          Labelmap 已就绪 · 左键编辑 / 滚轮切层 / 右键缩放 / 中键平移
        </div>
      )}
      {error && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 px-8 text-sm text-gray-300">
          分割编辑器不可用：{error}
        </div>
      )}
    </div>
  )
}
