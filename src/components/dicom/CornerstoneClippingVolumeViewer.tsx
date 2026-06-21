import { useEffect, useId, useMemo, useRef, useState } from 'react'
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane'
import { initializeRuntime } from './CornerstoneDicomViewer'
import {
  applyCbctBlendMode,
  applyCbctRenderingStyle,
  CBCT_BLEND_MODES,
  resetCbctCameraToFront,
  setCbctRenderQuality,
  type CbctBlendMode,
  type CbctRenderingStyle,
  type CbctRenderQuality,
} from './cbctVolumeRendering'

type Series = {
  id?: string
  slices?: Array<{ fileId: string, fileUrl: string }>
} | null

type Props = {
  series: Series
  onStatusChange: (message: string) => void
  onError: (message: string) => void
}

type Axis = 'x' | 'y' | 'z'
type BoxValues = {
  center: Record<Axis, number>
  size: Record<Axis, number>
}
type InspectMode = 'surface' | 'erase' | 'box'
type CutawayDirection = 'frontBack' | 'leftRight' | 'topBottom' | 'view'

const COMMUNICATION_STYLES: Array<{ id: CbctRenderingStyle, label: string }> = [
  { id: 'clinical', label: '标准骨窗' },
  { id: 'bone', label: '高清骨窗' },
  { id: 'softTissue', label: '柔和沟通图' },
]

const CUTAWAY_DIRECTIONS: Array<{ id: CutawayDirection, label: string, normal: number[] | null }> = [
  { id: 'frontBack', label: '前后剖开', normal: [0, -1, 0] },
  { id: 'leftRight', label: '左右剖开', normal: [1, 0, 0] },
  { id: 'topBottom', label: '上下剖开', normal: [0, 0, 1] },
  { id: 'view', label: '跟随视线', normal: null },
]

const AXES: Array<{ id: Axis, label: string, color: string }> = [
  { id: 'x', label: 'X 左右', color: 'accent-red-500' },
  { id: 'y', label: 'Y 前后', color: 'accent-emerald-500' },
  { id: 'z', label: 'Z 上下', color: 'accent-blue-500' },
]
const DEFAULT_BOX: BoxValues = {
  center: { x: 50, y: 50, z: 50 },
  size: { x: 52, y: 52, z: 52 },
}
const DEMO_BOX: BoxValues = {
  center: { x: 52, y: 50, z: 48 },
  size: { x: 42, y: 44, z: 56 },
}

function normalize(vector: number[]) {
  const magnitude = Math.hypot(...vector) || 1
  return vector.map(value => value / magnitude)
}

function dot(left: number[], right: number[]) {
  return left.reduce((total, value, index) => total + value * right[index], 0)
}

export default function CornerstoneClippingVolumeViewer({ series, onStatusChange, onError }: Props) {
  const uid = useId().replace(/:/g, '')
  const elementRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<any>(null)
  const clippingRef = useRef<{ mapper: any, imageData: any, planes: Record<string, any> } | null>(null)
  const toolGroupRef = useRef<any>(null)
  const toolsRef = useRef<any>(null)
  const eraseDragRef = useRef<{ y: number, depth: number } | null>(null)
  const eraseDepthRef = useRef(0)
  const inspectModeRef = useRef<InspectMode>('surface')
  const cutawayDirectionRef = useRef<CutawayDirection>('frontBack')
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [boxEnabled, setBoxEnabled] = useState(false)
  const [boxValues, setBoxValues] = useState<BoxValues>(DEFAULT_BOX)
  const [inspectMode, setInspectMode] = useState<InspectMode>('surface')
  const [eraseDepth, setEraseDepth] = useState(0)
  const [cutawayDirection, setCutawayDirection] = useState<CutawayDirection>('frontBack')
  const [renderingStyle, setRenderingStyle] = useState<CbctRenderingStyle>('clinical')
  const [renderQuality, setRenderQuality] = useState<CbctRenderQuality>('fine')
  const [blendMode, setBlendMode] = useState<CbctBlendMode>('composite')
  const [interacting, setInteracting] = useState(false)
  const imageIds = useMemo(() => (series?.slices || []).map(slice => {
    const url = new URL(slice.fileUrl, window.location.origin).toString()
    return `wadouri:${url}`
  }), [series])

  const applyLocalBox = (nextValues: BoxValues, enabled = boxEnabled) => {
    const clipping = clippingRef.current
    const viewport = viewportRef.current
    if (!clipping || !viewport) return
    const { imageData, mapper, planes } = clipping
    const dimensions = imageData.getDimensions()
    const axisIndex: Record<Axis, number> = { x: 0, y: 1, z: 2 }

    mapper.removeAllClippingPlanes()
    if (!enabled) {
      viewport.render()
      return
    }
    AXES.forEach(({ id }) => {
      const axis = axisIndex[id]
      const extent = dimensions[axis] - 1
      const centerIndex = (extent * nextValues.center[id]) / 100
      const halfSize = (extent * nextValues.size[id]) / 200
      const minIndex = Math.max(0, centerIndex - halfSize)
      const maxIndex = Math.min(extent, centerIndex + halfSize)
      const middle = dimensions.map((size: number) => (size - 1) / 2)
      const minPoint = [...middle]
      const maxPoint = [...middle]
      minPoint[axis] = minIndex
      maxPoint[axis] = maxIndex
      planes[`${id}Min`].setOrigin(imageData.indexToWorld(minPoint))
      planes[`${id}Max`].setOrigin(imageData.indexToWorld(maxPoint))
      mapper.addClippingPlane(planes[`${id}Min`])
      mapper.addClippingPlane(planes[`${id}Max`])
    })
    viewport.render()
  }

  const resolveCutawayNormal = (direction: CutawayDirection) => {
    const definition = CUTAWAY_DIRECTIONS.find(item => item.id === direction)
    if (definition?.normal) return normalize(definition.normal)
    return normalize(viewportRef.current?.getCamera?.()?.viewPlaneNormal || [0, -1, 0])
  }

  const applyErase = (depth: number, direction = cutawayDirectionRef.current) => {
    const clipping = clippingRef.current
    const viewport = viewportRef.current
    if (!clipping || !viewport) return
    const { imageData, mapper, planes } = clipping
    const dimensions = imageData.getDimensions()
    const ratio = Math.max(0, Math.min(92, depth)) / 100
    const viewPlaneNormal = resolveCutawayNormal(direction)
    const plane = planes.erase
    const corners = [0, dimensions[0] - 1].flatMap(x =>
      [0, dimensions[1] - 1].flatMap(y =>
        [0, dimensions[2] - 1].map(z => imageData.indexToWorld([x, y, z])),
      ),
    )
    const projections = corners.map(point => dot(point, viewPlaneNormal))
    const front = Math.max(...projections)
    const back = Math.min(...projections)
    const planeProjection = front - (front - back) * ratio
    const center = imageData.indexToWorld(dimensions.map((size: number) => (size - 1) / 2))
    const offset = planeProjection - dot(center, viewPlaneNormal)
    const origin = center.map((value: number, index: number) => value + viewPlaneNormal[index] * offset)

    plane.setNormal(viewPlaneNormal.map(value => -value))
    plane.setOrigin(origin)
    mapper.removeAllClippingPlanes()
    if (depth > 0) mapper.addClippingPlane(plane)
    viewport.render()
  }

  // Sync eraseDepth state → ref so native event handlers see current value
  useEffect(() => {
    eraseDepthRef.current = eraseDepth
  }, [eraseDepth])

  useEffect(() => {
    cutawayDirectionRef.current = cutawayDirection
  }, [cutawayDirection])

  // Sync inspectMode state → ref
  useEffect(() => {
    inspectModeRef.current = inspectMode
  }, [inspectMode])

  // Native mouse handlers for right-click erase (bypass React synthetic event conflicts with cornerstone.js)
  useEffect(() => {
    const el = elementRef.current
    if (!el) return

    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 2) return
      event.preventDefault()
      event.stopPropagation()
      const currentDepth = eraseDepthRef.current || 18
      eraseDragRef.current = { y: event.clientY, depth: currentDepth }
      // Trigger erase mode UI
      if (inspectModeRef.current !== 'erase') {
        setBoxEnabled(false)
        setInspectMode('erase')
        setEraseDepth(currentDepth)
      }
      applyErase(currentDepth)
    }
    const onMouseMove = (event: MouseEvent) => {
      if (!eraseDragRef.current || (event.buttons & 2) === 0) return
      event.preventDefault()
      event.stopPropagation()
      const nextDepth = Math.max(0, Math.min(92, eraseDragRef.current.depth + (event.clientY - eraseDragRef.current.y) / 3))
      const rounded = Math.round(nextDepth)
      applyErase(rounded)
      setEraseDepth(rounded)
    }
    const onMouseUp = (event: MouseEvent) => {
      if (!eraseDragRef.current || event.button !== 2) return
      event.preventDefault()
      event.stopPropagation()
      eraseDragRef.current = null
    }

    el.addEventListener('mousedown', onMouseDown)
    el.addEventListener('mousemove', onMouseMove)
    el.addEventListener('mouseup', onMouseUp)
    el.addEventListener('contextmenu', (e: Event) => e.preventDefault())

    return () => {
      el.removeEventListener('mousedown', onMouseDown)
      el.removeEventListener('mousemove', onMouseMove)
      el.removeEventListener('mouseup', onMouseUp)
    }
  }, [])

  useEffect(() => {
    if (!elementRef.current || imageIds.length < 2) {
      setReady(false)
      setError('')
      onStatusChange(imageIds.length ? '内部观察 3D 至少需要两个有效切片' : '请先解析一个 DICOM 序列')
      return
    }

    let disposed = false
    let resizeObserver: ResizeObserver | null = null
    let renderingEngine: any = null
    let toolGroup: any = null
    let coreRuntime: typeof import('@cornerstonejs/core') | null = null
    let captureImageLoadFailure: ((event: Event) => void) | null = null
    const element = elementRef.current
    const renderingEngineId = `dicom-clipping-rendering-${uid}`
    const viewportId = `dicom-clipping-volume-${uid}`
    const toolGroupId = `dicom-clipping-tools-${uid}`
    const volumeId = `cornerstoneStreamingImageVolume:dicom-clipping-${series?.id || uid}-${uid}`
    let lastProgress = -1
    let firstImageLoadFailure = ''

    setLoading(true)
    setReady(false)
    setProgress(0)
    setError('')
    setBoxEnabled(false)
    setBoxValues(DEFAULT_BOX)
    setInspectMode('surface')
    setEraseDepth(0)
    setCutawayDirection('frontBack')
    setRenderingStyle('clinical')
    setRenderQuality('fine')
    setBlendMode('composite')
    setInteracting(false)
    clippingRef.current = null
    onStatusChange(`内部观察 3D 正在载入 ${imageIds.length} 个 CBCT 切片；完整载入后可剖开取景`)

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
      renderingEngine.enableElement({
        viewportId,
        type: core.Enums.ViewportType.VOLUME_3D,
        element,
        defaultOptions: { background: [0, 0, 0] },
      })
      const viewport = renderingEngine.getViewport(viewportId)
      viewportRef.current = viewport

      toolGroup = tools.ToolGroupManager.createToolGroup(toolGroupId)
      if (!toolGroup) throw new Error('无法创建内部观察三维工具组')
      ;[tools.TrackballRotateTool, tools.PanTool, tools.ZoomTool].forEach(toolClass => {
        toolGroup.addTool(toolClass.toolName)
      })
      toolGroup.addViewport(viewportId, renderingEngineId)
      toolGroup.setToolActive(tools.TrackballRotateTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Primary }],
      })
      toolGroup.setToolActive(tools.PanTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Auxiliary }],
      })
      toolGroup.setToolActive(tools.ZoomTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Wheel }],
      })
      toolGroupRef.current = toolGroup
      toolsRef.current = tools

      await core.imageLoader.loadAndCacheImage(imageIds[Math.floor(imageIds.length / 2)])
      const volume = await core.volumeLoader.createAndCacheVolume(volumeId, { imageIds })
      await core.setVolumesForViewports(renderingEngine, [{ volumeId }], [viewportId])
      viewport.setProperties({ preset: 'CT-Bone' })
      applyCbctRenderingStyle(viewport, 'clinical', 'fine')
      const mapper = viewport.getDefaultActor().actor.getMapper()
      const imageData = mapper.getInputData()
      const center = imageData.getDimensions().map((size: number) => (size - 1) / 2)
      const origin = imageData.indexToWorld(center)
      const makePlane = (offset: number[]) => {
        const target = imageData.indexToWorld(center.map((value: number, index: number) => value + offset[index]))
        return vtkPlane.newInstance({
          origin,
          normal: normalize(target.map((value: number, index: number) => value - origin[index])),
        })
      }
      clippingRef.current = {
        mapper,
        imageData,
        planes: {
          xMin: makePlane([1, 0, 0]),
          xMax: makePlane([-1, 0, 0]),
          yMin: makePlane([0, 1, 0]),
          yMax: makePlane([0, -1, 0]),
          zMin: makePlane([0, 0, 1]),
          zMax: makePlane([0, 0, -1]),
          erase: makePlane([0, 1, 0]),
        },
      }
      resetCbctCameraToFront(viewport)

      resizeObserver = new ResizeObserver(() => renderingEngine?.resize(true, true))
      resizeObserver.observe(element)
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
          viewport.render()
          onStatusChange(`内部观察 3D 全分辨率处理中：${percentage}% · 成功 ${loaded}/${total}${failed ? ` · 失败 ${failed}` : ''}`)
        }
        if (processed >= total) {
          viewport.render()
          if (loaded < total) {
            const errorDetail = firstImageLoadFailure ? `；首个错误：${firstImageLoadFailure}` : ''
            const message = `内部观察 3D 载入不完整：成功 ${loaded}/${total} 个 CBCT 切片，失败 ${total - loaded} 个${errorDetail}`
            setError(message)
            setReady(false)
            setLoading(false)
            onStatusChange(message)
            onError(message)
            return
          }
          setReady(true)
          setLoading(false)
          onStatusChange(`3D 沟通取景已就绪：可启用剖开观察，用拖动方式找到适合截图解释的颌骨视角`)
        }
      })
    }).catch(reason => {
      if (disposed) return
      const message = reason?.message || '内部观察 3D 体数据构建失败'
      setError(message)
      setLoading(false)
      onStatusChange(message)
      onError(message)
    })

    return () => {
      disposed = true
      resizeObserver?.disconnect()
      clippingRef.current?.mapper.removeAllClippingPlanes()
      clippingRef.current = null
      viewportRef.current = null
      toolGroupRef.current = null
      toolsRef.current = null
      if (captureImageLoadFailure && coreRuntime) {
        coreRuntime.eventTarget.removeEventListener(coreRuntime.Enums.Events.IMAGE_LOAD_FAILED, captureImageLoadFailure)
      }
      if (toolGroup) {
        import('@cornerstonejs/tools').then(tools => tools.ToolGroupManager.destroyToolGroup(toolGroupId)).catch(() => {})
      }
      renderingEngine?.destroy()
      coreRuntime?.cache.removeVolumeLoadObject(volumeId)
    }
  }, [imageIds, onError, onStatusChange, series?.id, uid])

  const updateBox = (group: keyof BoxValues, axis: Axis, value: number) => {
    const nextValues = {
      ...boxValues,
      [group]: { ...boxValues[group], [axis]: value },
    }
    setBoxValues(nextValues)
    applyLocalBox(nextValues, true)
    setBoxEnabled(true)
    setInspectMode('box')
  }

  const enableErase = () => {
    const nextDepth = eraseDepth || 18
    setInspectMode('erase')
    setBoxEnabled(false)
    setEraseDepth(nextDepth)
    applyErase(nextDepth)
  }

  const updateCutawayDirection = (direction: CutawayDirection) => {
    const nextDepth = eraseDepth || 18
    cutawayDirectionRef.current = direction
    setCutawayDirection(direction)
    setInspectMode('erase')
    setBoxEnabled(false)
    setEraseDepth(nextDepth)
    applyErase(nextDepth, direction)
  }

  const updateEraseDepth = (value: number) => {
    setInspectMode('erase')
    setEraseDepth(value)
    applyErase(value)
  }

  const applyRenderingStyle = (style: CbctRenderingStyle) => {
    const viewport = viewportRef.current
    if (!viewport) return
    applyCbctRenderingStyle(viewport, style, renderQuality)
    setRenderingStyle(style)
  }

  const applyRenderingQuality = (quality: CbctRenderQuality) => {
    const viewport = viewportRef.current
    setRenderQuality(quality)
    if (viewport) setCbctRenderQuality(viewport, renderingStyle, quality)
  }

  const applyBlendMode = (mode: CbctBlendMode) => {
    const viewport = viewportRef.current
    if (!viewport) return
    applyCbctBlendMode(viewport, mode)
    setBlendMode(mode)
  }

  useEffect(() => {
    const element = elementRef.current
    const viewport = viewportRef.current
    if (!element || !viewport || !ready) return
    let restoreTimer: number | null = null
    const updateQuality = (active: boolean) => {
      if (restoreTimer !== null) window.clearTimeout(restoreTimer)
      if (active) {
        setInteracting(true)
        setCbctRenderQuality(viewport, renderingStyle, renderQuality, true)
        return
      }
      restoreTimer = window.setTimeout(() => {
        setInteracting(false)
        setCbctRenderQuality(viewport, renderingStyle, renderQuality, false)
      }, 180)
    }
    const onMouseDown = () => updateQuality(true)
    const onMouseUp = () => updateQuality(false)
    const onWheel = (event: WheelEvent) => {
      if (inspectModeRef.current === 'erase' && event.shiftKey) {
        event.preventDefault()
        const nextDepth = Math.max(0, Math.min(92, eraseDepthRef.current + (event.deltaY > 0 ? 2 : -2)))
        setEraseDepth(nextDepth)
        applyErase(nextDepth)
        updateQuality(false)
        return
      }
      updateQuality(true)
      updateQuality(false)
    }
    element.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mouseup', onMouseUp)
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      if (restoreTimer !== null) window.clearTimeout(restoreTimer)
      element.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mouseup', onMouseUp)
      element.removeEventListener('wheel', onWheel)
    }
  }, [ready, renderQuality, renderingStyle])

  return (
    <div className="relative flex-1 min-h-[540px] overflow-hidden bg-black">
      <div className="absolute left-3 top-3 z-10 flex flex-wrap gap-2">
        {COMMUNICATION_STYLES.map(style => (
          <button type="button" key={style.id} disabled={!ready} onClick={() => applyRenderingStyle(style.id)} className={`h-8 rounded-md border px-3 text-xs text-gray-100 disabled:opacity-40 ${renderingStyle === style.id ? 'border-blue-500 bg-blue-950/90' : 'border-gray-700 bg-gray-900/85'}`}>{style.label}</button>
        ))}
        <button type="button" disabled={!ready} onClick={() => resetCbctCameraToFront(viewportRef.current)} className="h-8 rounded-md border border-gray-700 bg-gray-900/85 px-3 text-xs text-gray-100 disabled:opacity-40">正面视角</button>
        <button type="button" disabled={!ready} onClick={enableErase} className={`h-8 rounded-md border px-3 text-xs disabled:opacity-40 ${inspectMode === 'erase' ? 'border-amber-400 bg-amber-700/80 text-white' : 'border-amber-700 bg-amber-950/85 text-amber-100'}`}>剖开取景</button>
      </div>
      <aside className="absolute right-4 top-16 z-10 w-[min(270px,calc(100%-2rem))] rounded-xl border border-gray-700/80 bg-gray-950/90 p-4 shadow-xl backdrop-blur">
        <h3 className="text-sm font-semibold text-gray-100">3D 沟通取景</h3>
        <p className="mt-1 text-[11px] leading-relaxed text-gray-400">用于找到清楚、好解释的颌骨角度和剖开深度，结果需由医生判断后分享。</p>
        <p className={`mt-2 rounded-md px-2 py-1 text-[11px] ${inspectMode === 'surface' ? 'bg-gray-900 text-gray-400' : 'bg-amber-950 text-amber-300'}`}>
          {inspectMode === 'erase' ? `${CUTAWAY_DIRECTIONS.find(direction => direction.id === cutawayDirection)?.label || '前后剖开'} · 当前深度 ${eraseDepth}%` : '当前显示完整模型'}
        </p>
        <div className="mt-3 border-t border-gray-800 pt-3">
          <p className="text-[11px] font-medium text-gray-400">剖开方向</p>
          <div className="mt-2 grid grid-cols-2 gap-1">
            {CUTAWAY_DIRECTIONS.map(direction => (
              <button type="button" key={direction.id} disabled={!ready} onClick={() => updateCutawayDirection(direction.id)} className={`rounded px-2 py-1.5 text-[11px] disabled:opacity-40 ${cutawayDirection === direction.id ? 'bg-amber-700 text-white' : 'bg-gray-900 text-gray-400'}`}>{direction.label}</button>
            ))}
          </div>
        </div>
        <label className="mt-3 block border-t border-gray-800 pt-3 text-xs text-gray-300">
          <span className="mb-1.5 flex justify-between">
            <span>剖开深度</span>
            <span className="tabular-nums text-amber-300">{eraseDepth}%</span>
          </span>
          <input
            type="range"
            min="0"
            max="92"
            step="1"
            value={eraseDepth}
            disabled={!ready}
            onChange={event => updateEraseDepth(Number(event.target.value))}
            className="w-full accent-amber-500 disabled:opacity-40"
          />
        </label>
        <div className="mt-3 border-t border-gray-800 pt-3">
          <p className="text-[11px] font-medium text-gray-400">诊断显示模式</p>
          <div className="mt-2 flex flex-wrap gap-1">
            {(Object.entries(CBCT_BLEND_MODES) as Array<[CbctBlendMode, string]>).map(([mode, label]) => (
              <button type="button" key={mode} disabled={!ready} onClick={() => applyBlendMode(mode)} className={`rounded px-2 py-1 text-[11px] disabled:opacity-40 ${blendMode === mode ? 'bg-blue-700 text-white' : 'bg-gray-900 text-gray-400'}`}>{label}</button>
            ))}
          </div>
        </div>
        <div className="mt-3 border-t border-gray-800 pt-3">
          <p className="text-[11px] font-medium text-gray-400">渲染质量</p>
          <div className="mt-2 flex gap-1">
            {([
              ['balanced', '平衡'],
              ['fine', '静止精细'],
            ] as Array<[CbctRenderQuality, string]>).map(([quality, label]) => (
              <button type="button" key={quality} disabled={!ready} onClick={() => applyRenderingQuality(quality)} className={`rounded px-2 py-1 text-[11px] disabled:opacity-40 ${renderQuality === quality ? 'bg-emerald-700 text-white' : 'bg-gray-900 text-gray-400'}`}>{label}</button>
            ))}
          </div>
          <p className={`mt-2 text-[11px] ${interacting ? 'text-amber-300' : 'text-emerald-300'}`}>
            {interacting ? '交互快速采样中' : renderQuality === 'fine' ? '静止画面精细采样' : '平衡采样'}
          </p>
        </div>
        <div className="mt-4 rounded-lg border border-gray-800 bg-gray-900/70 p-3 text-[11px] leading-relaxed text-gray-300">
          <p><span className="font-medium text-white">左键拖动</span>：旋转模型</p>
          <p className="mt-1"><span className="font-medium text-white">右键上下拖动</span>：按当前方向剖开 / 回填</p>
          <p className="mt-1"><span className="font-medium text-white">滚轮</span>：缩放模型</p>
          <p className="mt-1"><span className="font-medium text-white">Shift + 滚轮</span>：微调剖开深度</p>
        </div>
      </aside>
      <div
        ref={elementRef}
        className="absolute inset-0"
      />
      {inspectMode === 'erase' && ready && (
        <div className="pointer-events-none absolute bottom-16 left-4 z-[5] rounded-lg border border-amber-700/70 bg-amber-950/80 px-3 py-2 text-xs text-amber-200">
          {CUTAWAY_DIRECTIONS.find(direction => direction.id === cutawayDirection)?.label || '前后剖开'} {eraseDepth}% · 可用滑杆或 Shift + 滚轮微调
        </div>
      )}
      {loading && (
        <div className="absolute bottom-4 left-1/2 z-20 w-[min(430px,calc(100%-2rem))] -translate-x-1/2 rounded-xl border border-blue-800/60 bg-gray-950/95 p-3 shadow-xl">
          <div className="flex justify-between text-xs text-gray-200">
            <span>正在载入 CBCT 切片</span>
            <span>{progress}%</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-800">
            <div className="h-full rounded-full bg-blue-500 transition-all" style={{ width: `${progress}%` }} />
          </div>
          <p className="mt-2 text-[11px] text-amber-300">完成前暂不启用剖开控制，请等待完整体数据完成。</p>
        </div>
      )}
      {ready && (
        <div className="absolute bottom-4 left-4 z-10 rounded-lg border border-emerald-800/60 bg-emerald-950/80 px-3 py-2 text-xs text-emerald-300">
          {inspectMode === 'erase' ? '剖开取景中 · 左键旋转 / 右键剖开 / 滚轮缩放 / 中键平移' : '全分辨率骨窗已就绪 · 左键旋转 / 右键剖开 / 滚轮缩放 / 中键平移'}
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/70 px-8 text-sm text-gray-300">
          内部观察 3D 不可用：{error}
        </div>
      )}
    </div>
  )
}
