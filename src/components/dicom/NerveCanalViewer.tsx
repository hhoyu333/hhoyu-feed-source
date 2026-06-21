import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { loadNerveCanalCaseState, saveNerveCanalCaseState } from '../../services/dicom/nerveCanalCaseState'

type Side = 'left' | 'right'
type Point3D = { x: number; y: number; z: number }
type CanalPoint = { position: Point3D; sliceIndex: number; radius: number }
type Canal = { side: Side; points: CanalPoint[]; visible: boolean; radius: number }
type Canals = Record<Side, Canal>
type Series = {
  id?: string
  slices?: Array<{ fileId: string; fileUrl: string }>
} | null
type Props = { series: Series; onStatusChange: (message: string) => void; onError: (message: string) => void }

const EMPTY_CANALS: Canals = {
  left: { side: 'left', points: [], visible: true, radius: 1.5 },
  right: { side: 'right', points: [], visible: true, radius: 1.5 },
}

function copyCanals(canals: Canals): Canals {
  return {
    left: { ...canals.left, points: canals.left.points.map(point => ({ ...point, position: { ...point.position } })) },
    right: { ...canals.right, points: canals.right.points.map(point => ({ ...point, position: { ...point.position } })) },
  }
}

function interpolateForOverlay(points: CanalPoint[], segments = 12): CanalPoint[] {
  if (points.length < 2) return points
  const result: CanalPoint[] = []
  for (let index = 0; index < points.length - 1; index++) {
    const p0 = points[Math.max(0, index - 1)]
    const p1 = points[index]
    const p2 = points[index + 1]
    const p3 = points[Math.min(points.length - 1, index + 2)]
    for (let step = 0; step < segments; step++) {
      const t = step / segments
      const mix = (a: number, b: number, c: number, d: number) =>
        0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t)
      result.push({
        position: {
          x: mix(p0.position.x, p1.position.x, p2.position.x, p3.position.x),
          y: mix(p0.position.y, p1.position.y, p2.position.y, p3.position.y),
          z: mix(p0.position.z, p1.position.z, p2.position.z, p3.position.z),
        },
        sliceIndex: Math.round(mix(p0.sliceIndex, p1.sliceIndex, p2.sliceIndex, p3.sliceIndex)),
        radius: mix(p0.radius, p1.radius, p2.radius, p3.radius),
      })
    }
  }
  result.push(points[points.length - 1])
  return result
}

export default function NerveCanalViewer({ series, onStatusChange, onError }: Props) {
  const uid = useId().replace(/:/g, '')
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const viewportApiRef = useRef<any>(null)
  const restoredSliceRef = useRef<number | null>(null)
  const stateRef = useRef({ activeSide: 'left' as Side, currentSlice: 0, pointMode: false })
  const historyRef = useRef<Canals[]>([])
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [currentSlice, setCurrentSlice] = useState(0)
  const [canals, setCanals] = useState<Canals>(() => copyCanals(EMPTY_CANALS))
  const [activeSide, setActiveSide] = useState<Side>('left')
  const [pointMode, setPointMode] = useState(false)
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveInfo, setSaveInfo] = useState('')
  const [nativeSplineInfo, setNativeSplineInfo] = useState('')

  const imageIds = useMemo(() => (series?.slices || []).map(slice =>
    `wadouri:${new URL(slice.fileUrl, window.location.origin).toString()}`
  ), [series])
  const overlayCurves = useMemo(() => ({
    left: interpolateForOverlay(canals.left.points),
    right: interpolateForOverlay(canals.right.points),
  }), [canals])
  const activeCanal = canals[activeSide]

  useEffect(() => {
    stateRef.current = { activeSide, currentSlice, pointMode }
  }, [activeSide, currentSlice, pointMode])

  useEffect(() => {
    let disposed = false
    loadNerveCanalCaseState(window.electronAPI?.fs, series?.id).then(saved => {
      if (!saved || disposed) return
      setCanals(saved.canals)
      setActiveSide(saved.activeSide)
      const restoredSlice = Math.max(0, Math.min(imageIds.length - 1, saved.currentSlice))
      restoredSliceRef.current = restoredSlice
      setCurrentSlice(restoredSlice)
      Promise.resolve(viewportApiRef.current?.setImageIdIndex?.(restoredSlice))
        .then(() => viewportApiRef.current?.render?.()).catch(() => {})
      setSaveInfo('已恢复本机保存的神经管方案')
      setDirty(false)
    }).catch(() => {})
    return () => { disposed = true }
  }, [series?.id, imageIds.length])

  useEffect(() => {
    const api = window.electronAPI?.imaging
    if (!api?.interpolateCanal) return
    let disposed = false
    Promise.all((['left', 'right'] as Side[]).map(async side => {
      const canal = canals[side]
      const spline = canal.points.length < 2 ? null : await api.interpolateCanal(canal.points, side)
      const centerline = spline?.interpolatedPoints || canal.points.map(point => point.position)
      await api.vtkSetCanalPoints?.(
        side === 'left' ? 0 : 1,
        centerline.flatMap((point: Point3D) => [point.x, point.y, point.z]),
        canal.radius,
        canal.visible,
      )
      return `${side === 'left' ? '左' : '右'} ${centerline.length} 样条点`
    })).then(labels => { if (!disposed) setNativeSplineInfo(labels.join(' · ')) }).catch(() => {})
    return () => { disposed = true }
  }, [canals])

  const updateCanals = useCallback((mutate: (current: Canals) => Canals) => {
    setCanals(current => {
      historyRef.current.push(copyCanals(current))
      return mutate(copyCanals(current))
    })
    setDirty(true)
  }, [])

  const addPoint = useCallback((position: Point3D) => {
    const { activeSide: side, currentSlice: sliceIndex } = stateRef.current
    updateCanals(current => {
      const canal = current[side]
      canal.points.push({ position, sliceIndex, radius: canal.radius })
      canal.points.sort((a, b) => a.sliceIndex - b.sliceIndex)
      return current
    })
  }, [updateCanals])

  useEffect(() => {
    if (!viewportRef.current || imageIds.length < 2) {
      setReady(false)
      setError(imageIds.length ? '至少需要两个切片' : '请先解析 DICOM 序列')
      return
    }
    let disposed = false
    let renderingEngine: any = null
    let resizeObserver: ResizeObserver | null = null
    const element = viewportRef.current
    const renderingEngineId = `nc-re-${uid}`
    const viewportId = `nc-vp-${uid}`
    const toolGroupId = `nc-tg-${uid}`
    const onClick = (event: MouseEvent) => {
      if (!stateRef.current.pointMode || !viewportApiRef.current) return
      const rect = element.getBoundingClientRect()
      const world = viewportApiRef.current.canvasToWorld([event.clientX - rect.left, event.clientY - rect.top])
      if (world?.length >= 3) addPoint({ x: world[0], y: world[1], z: world[2] })
    }
    const onMouseMove = (event: MouseEvent) => {
      if (!stateRef.current.pointMode) return setCursorPos(null)
      const rect = element.getBoundingClientRect()
      setCursorPos({ x: event.clientX - rect.left, y: event.clientY - rect.top })
    }
    const onMouseLeave = () => setCursorPos(null)
    setLoading(true)
    setReady(false)
    setError('')
    onStatusChange('神经管：正在初始化患者坐标标注器...')
    Promise.all([import('@cornerstonejs/core'), import('@cornerstonejs/tools'), import('@cornerstonejs/dicom-image-loader')])
      .then(async ([core, tools, loaderModule]) => {
        if (disposed) return
        const loader = loaderModule.default || loaderModule
        await core.init()
        loader.init({ beforeSend: async (xhr: XMLHttpRequest) => { xhr.withCredentials = true; return {} } })
        await tools.init()
        ;[tools.PanTool, tools.ZoomTool, tools.WindowLevelTool, tools.StackScrollTool].forEach(tool => tools.addTool(tool))
        renderingEngine = new core.RenderingEngine(renderingEngineId)
        renderingEngine.enableElement({ viewportId, type: core.Enums.ViewportType.STACK, element, defaultOptions: { background: [0.02, 0.02, 0.04] } })
        const viewport = renderingEngine.getViewport(viewportId)
        viewportApiRef.current = viewport
        const toolGroup = tools.ToolGroupManager.createToolGroup(toolGroupId)
        ;[tools.PanTool, tools.ZoomTool, tools.WindowLevelTool, tools.StackScrollTool].forEach(tool => toolGroup.addTool(tool.toolName))
        toolGroup.addViewport(viewportId, renderingEngineId)
        toolGroup.setToolActive(tools.WindowLevelTool.toolName, { bindings: [{ mouseButton: tools.Enums.MouseBindings.Primary }] })
        toolGroup.setToolActive(tools.StackScrollTool.toolName, { bindings: [{ mouseButton: tools.Enums.MouseBindings.Wheel }] })
        element.addEventListener(core.Enums.Events.STACK_NEW_IMAGE, (event: Event) => {
          const index = (event as CustomEvent).detail?.imageIdIndex
          if (Number.isInteger(index)) setCurrentSlice(index)
        })
        element.addEventListener('click', onClick)
        element.addEventListener('mousemove', onMouseMove)
        element.addEventListener('mouseleave', onMouseLeave)
        const initialSlice = restoredSliceRef.current ?? Math.floor(imageIds.length / 2)
        await viewport.setStack(imageIds, initialSlice)
        setCurrentSlice(initialSlice)
        viewport.render()
        resizeObserver = new ResizeObserver(() => renderingEngine?.resize(true, true))
        resizeObserver.observe(element)
        if (!disposed) {
          setReady(true)
          setLoading(false)
          onStatusChange(`神经管: ${imageIds.length} 切片就绪 · 患者毫米坐标`)
        }
      }).catch(reason => {
        if (!disposed) {
          setError(reason?.message || '初始化失败')
          setLoading(false)
          onError(reason?.message || '神经管标注器初始化失败')
        }
      })
    return () => {
      disposed = true
      resizeObserver?.disconnect()
      element.removeEventListener('click', onClick)
      element.removeEventListener('mousemove', onMouseMove)
      element.removeEventListener('mouseleave', onMouseLeave)
      viewportApiRef.current = null
      renderingEngine?.destroy()
      import('@cornerstonejs/tools').then(tools => tools.ToolGroupManager.destroyToolGroup(toolGroupId)).catch(() => {})
    }
  }, [addPoint, imageIds, onError, onStatusChange, uid])

  useEffect(() => {
    const canvas = canvasRef.current
    const element = viewportRef.current
    const viewport = viewportApiRef.current
    if (!canvas || !element || !viewport || !ready) return
    const rect = element.getBoundingClientRect()
    canvas.width = rect.width
    canvas.height = rect.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ;(['left', 'right'] as Side[]).forEach(side => {
      const canal = canals[side]
      if (!canal.visible) return
      const color = side === 'left' ? '#f59e0b' : '#3b82f6'
      const visibleCurve = overlayCurves[side].filter(point => Math.abs(point.sliceIndex - currentSlice) <= 1)
      if (visibleCurve.length > 1) {
        ctx.strokeStyle = color
        ctx.lineWidth = 2.5
        ctx.beginPath()
        visibleCurve.forEach((point, index) => {
          const canvasPoint = viewport.worldToCanvas([point.position.x, point.position.y, point.position.z])
          if (index === 0) ctx.moveTo(canvasPoint[0], canvasPoint[1])
          else ctx.lineTo(canvasPoint[0], canvasPoint[1])
        })
        ctx.stroke()
      }
      canal.points.forEach((point, index) => {
        if (Math.abs(point.sliceIndex - currentSlice) > 1) return
        const canvasPoint = viewport.worldToCanvas([point.position.x, point.position.y, point.position.z])
        const radiusPx = Math.max(5, point.radius * 3)
        ctx.beginPath()
        ctx.strokeStyle = color
        ctx.lineWidth = 2
        ctx.arc(canvasPoint[0], canvasPoint[1], radiusPx, 0, Math.PI * 2)
        ctx.stroke()
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.arc(canvasPoint[0], canvasPoint[1], 4, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#fff'
        ctx.font = 'bold 10px monospace'
        ctx.textAlign = 'center'
        ctx.fillText(`${side === 'left' ? 'L' : 'R'}${index + 1}`, canvasPoint[0], canvasPoint[1] - radiusPx - 3)
      })
    })
    if (pointMode && cursorPos) {
      ctx.strokeStyle = activeSide === 'left' ? '#f59e0b' : '#3b82f6'
      ctx.lineWidth = 1
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(cursorPos.x, 0); ctx.lineTo(cursorPos.x, canvas.height)
      ctx.moveTo(0, cursorPos.y); ctx.lineTo(canvas.width, cursorPos.y)
      ctx.stroke()
      ctx.setLineDash([])
    }
  }, [activeSide, canals, currentSlice, cursorPos, overlayCurves, pointMode, ready])

  const undo = () => {
    const previous = historyRef.current.pop()
    if (previous) { setCanals(previous); setDirty(true) }
  }
  const clear = () => updateCanals(current => ({ ...current, [activeSide]: { ...current[activeSide], points: [] } }))
  const setRadius = (radius: number) => updateCanals(current => ({
    ...current,
    [activeSide]: { ...current[activeSide], radius, points: current[activeSide].points.map(point => ({ ...point, radius })) },
  }))
  const save = async () => {
    if (!series?.id) return
    setSaving(true)
    try {
      await saveNerveCanalCaseState(window.electronAPI?.fs, series.id, { activeSide, currentSlice, canals })
      window.dispatchEvent(new CustomEvent('hhoyu:nerve-canal-case-saved', { detail: { seriesUid: series.id } }))
      setDirty(false)
      setSaveInfo('神经管方案已保存到本机')
      onStatusChange('神经管方案已保存到本机')
    } catch (reason: any) {
      onError(reason?.message || '神经管方案保存失败')
    } finally {
      setSaving(false)
    }
  }

  if (!series?.slices?.length) return <div className="flex-1 flex items-center justify-center bg-black text-sm text-gray-400">请先解析 DICOM 序列</div>

  return (
    <div className="relative flex-1 min-h-[460px] bg-black flex flex-col">
      <div className="px-4 py-2 border-b border-gray-800 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-gray-300 font-medium">神经管患者坐标标记</span>
        {(['left', 'right'] as Side[]).map(side => (
          <button key={side} type="button" onClick={() => { setActiveSide(side); setPointMode(false) }}
            className={`h-7 px-2.5 rounded border ${activeSide === side ? 'bg-blue-600 border-blue-500 text-white' : 'border-gray-700 bg-gray-900 text-gray-400'}`}>
            {side === 'left' ? '左侧' : '右侧'} · {canals[side].points.length} 点
          </button>
        ))}
        <button type="button" disabled={!ready} onClick={() => setPointMode(value => !value)}
          className={`h-7 px-2.5 rounded border disabled:opacity-40 ${pointMode ? 'bg-amber-600 border-amber-500 text-white' : 'border-gray-700 bg-gray-900 text-amber-300'}`}>
          {pointMode ? '放置中' : '放置标记点'}
        </button>
        <button type="button" disabled={!historyRef.current.length} onClick={undo} className="h-7 px-2 rounded border border-gray-700 bg-gray-900 text-gray-400 disabled:opacity-40">撤销</button>
        <button type="button" disabled={!activeCanal.points.length} onClick={clear} className="h-7 px-2 rounded border border-red-900 bg-red-950/50 text-red-400 disabled:opacity-40">清除本侧</button>
        <button type="button" onClick={() => updateCanals(current => ({ ...current, [activeSide]: { ...current[activeSide], visible: !current[activeSide].visible } }))}
          className="h-7 px-2 rounded border border-gray-700 bg-gray-900 text-gray-400">{activeCanal.visible ? '隐藏本侧' : '显示本侧'}</button>
        <button type="button" disabled={saving || !dirty} onClick={save} className="ml-auto h-7 px-2 rounded bg-cyan-700 text-white disabled:opacity-40">{saving ? '保存中...' : '保存方案'}</button>
      </div>
      <div className="px-4 py-2 border-b border-gray-800 flex items-center gap-3 text-xs text-gray-400">
        <span>{activeSide === 'left' ? '左侧' : '右侧'}管径</span>
        <input type="range" min="0.5" max="5" step="0.1" value={activeCanal.radius} onChange={event => setRadius(Number(event.target.value))} className="w-48 accent-cyan-500" />
        <span className="tabular-nums text-cyan-400">{activeCanal.radius.toFixed(1)} mm</span>
        <span className="text-gray-600">|</span>
        <span>{nativeSplineInfo || '等待标记点'}</span>
      </div>
      <div className="flex-1 relative">
        <div ref={viewportRef} className="absolute inset-0" />
        <canvas ref={canvasRef} className="absolute inset-0 pointer-events-none z-10" />
        {ready && <div className="absolute top-3 right-3 z-20 rounded bg-black/60 px-2 py-1 text-xs text-gray-400">切片 {currentSlice + 1}/{imageIds.length}</div>}
      </div>
      <div className="px-4 py-1.5 border-t border-gray-800 text-xs text-gray-600 flex items-center gap-4">
        <span>滚轮切换切片</span><span>开启放置后点击图像</span><span>标记点保存为患者毫米坐标</span>
        <span className={`ml-auto ${dirty ? 'text-amber-400' : 'text-emerald-400'}`}>{dirty ? '有未保存修改' : saveInfo}</span>
      </div>
      {loading && <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 text-sm text-gray-300">初始化中...</div>}
      {error && !ready && <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 text-sm text-red-400">{error}</div>}
    </div>
  )
}
