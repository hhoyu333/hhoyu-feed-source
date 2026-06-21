import { useEffect, useId, useMemo, useRef, useState } from 'react'

type ViewerTool = 'windowLevel' | 'pan' | 'zoom' | 'length' | 'angle'
type Series = {
  slices?: Array<{ fileId: string, fileUrl: string }>
} | null
export type Runtime = {
  core: typeof import('@cornerstonejs/core')
  tools: typeof import('@cornerstonejs/tools')
}
type Props = {
  series: Series
  sliceIndex: number
  activeTool: ViewerTool
  resetToken: number
  onSliceChange: (index: number) => void
  onError: (message: string) => void
  annotations: any[]
  onAnnotationsChange: (annotations: any[]) => void
  onViewportAPI?: (api: { applyPreset: (center: number, width: number) => void; getVOI: () => { center: number; width: number } | null }) => void
}

let runtimePromise: Promise<Runtime> | null = null

export async function initializeRuntime(): Promise<Runtime> {
  if (!runtimePromise) {
    runtimePromise = Promise.all([
      import('@cornerstonejs/core'),
      import('@cornerstonejs/tools'),
      import('@cornerstonejs/dicom-image-loader'),
    ]).then(async ([core, tools, dicomLoader]) => {
      await core.init()
      dicomLoader.init({
        beforeSend: async xhr => {
          if (xhr) xhr.withCredentials = true
          return {}
        },
      })
      await tools.init()
      const toolClasses = [
        tools.PanTool,
        tools.ZoomTool,
        tools.WindowLevelTool,
        tools.StackScrollTool,
        tools.LengthTool,
        tools.AngleTool,
        tools.TrackballRotateTool,
        tools.BrushTool,
        tools.CircleScissorsTool,
        tools.RectangleScissorsTool,
      ]
      toolClasses.forEach(toolClass => tools.addTool(toolClass))
      return { core, tools }
    }).catch(error => {
      runtimePromise = null
      throw error
    })
  }
  return runtimePromise
}

function activateTool(runtime: Runtime, toolGroup: any, activeTool: ViewerTool) {
  const { tools } = runtime
  const primaryTools = {
    windowLevel: tools.WindowLevelTool,
    pan: tools.PanTool,
    zoom: tools.ZoomTool,
    length: tools.LengthTool,
    angle: tools.AngleTool,
  }
  Object.values(primaryTools).forEach(toolClass => {
    toolGroup.setToolPassive(toolClass.toolName, { removeAllBindings: true })
  })
  toolGroup.setToolActive(primaryTools[activeTool].toolName, {
    bindings: [{ mouseButton: tools.Enums.MouseBindings.Primary }],
  })
}

export default function CornerstoneDicomViewer({
  series,
  sliceIndex,
  activeTool,
  resetToken,
  onSliceChange,
  onError,
  annotations,
  onAnnotationsChange,
  onViewportAPI,
}: Props) {
  const uid = useId().replace(/:/g, '')
  const elementRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<any>(null)
  const toolGroupRef = useRef<any>(null)
  const runtimeRef = useRef<Runtime | null>(null)
  const onSliceChangeRef = useRef(onSliceChange)
  const onErrorRef = useRef(onError)
  const annotationsRef = useRef(annotations)
  const onAnnotationsChangeRef = useRef(onAnnotationsChange)
  const saveTimerRef = useRef<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const imageIds = useMemo(() => (series?.slices || []).map(slice => {
    const url = new URL(slice.fileUrl, window.location.origin).toString()
    return `wadouri:${url}`
  }), [series])

  useEffect(() => { onSliceChangeRef.current = onSliceChange }, [onSliceChange])
  useEffect(() => { onErrorRef.current = onError }, [onError])
  useEffect(() => { annotationsRef.current = annotations }, [annotations])
  useEffect(() => { onAnnotationsChangeRef.current = onAnnotationsChange }, [onAnnotationsChange])

  useEffect(() => {
    if (!imageIds.length || !elementRef.current) {
      setReady(false)
      setError('')
      return
    }

    let disposed = false
    let resizeObserver: ResizeObserver | null = null
    let renderingEngine: any = null
    let toolGroup: any = null
    let runtimeTools: Runtime['tools'] | null = null
    const element = elementRef.current
    const renderingEngineId = `dicom-rendering-${uid}`
    const viewportId = `dicom-stack-${uid}`
    const toolGroupId = `dicom-tools-${uid}`
    const updateIndex = (event: Event) => {
      const index = (event as CustomEvent).detail?.imageIdIndex
      if (Number.isInteger(index)) onSliceChangeRef.current(index)
    }
    const readAnnotations = () => runtimeTools ? [
      ...(runtimeTools.annotation.state.getAnnotations(runtimeTools.LengthTool.toolName, element) || []),
      ...(runtimeTools.annotation.state.getAnnotations(runtimeTools.AngleTool.toolName, element) || []),
    ] : []
    const persistAnnotations = () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = window.setTimeout(() => {
        const current = JSON.parse(JSON.stringify(readAnnotations()))
        onAnnotationsChangeRef.current(current)
      }, 250)
    }
    const clearViewerAnnotations = () => {
      readAnnotations().forEach(annotation => {
        if (annotation.annotationUID) runtimeTools?.annotation.state.removeAnnotation(annotation.annotationUID)
      })
    }

    setLoading(true)
    setReady(false)
    setError('')

    initializeRuntime().then(async runtime => {
      if (disposed) return
      runtimeRef.current = runtime
      const { core, tools } = runtime
      runtimeTools = tools
      renderingEngine = new core.RenderingEngine(renderingEngineId)
      renderingEngine.enableElement({
        viewportId,
        type: core.Enums.ViewportType.STACK,
        element,
        defaultOptions: { background: [0, 0, 0] },
      })
      const viewport = renderingEngine.getViewport(viewportId)
      viewportRef.current = viewport

      // Expose preset API to parent
      if (onViewportAPI) {
        onViewportAPI({
          applyPreset: (center: number, width: number) => {
            if (!viewport) return
            viewport.setProperties({ voiRange: { lower: center - width / 2, upper: center + width / 2 } })
            viewport.render()
          },
          getVOI: () => {
            if (!viewport) return null
            const props = viewport.getProperties()
            if (!props?.voiRange) return null
            const { lower, upper } = props.voiRange
            return { center: Math.round((lower + upper) / 2), width: Math.round(upper - lower) }
          },
        })
      }

      toolGroup = tools.ToolGroupManager.createToolGroup(toolGroupId)
      if (!toolGroup) throw new Error('无法创建 Cornerstone 工具组')
      ;[
        tools.PanTool,
        tools.ZoomTool,
        tools.WindowLevelTool,
        tools.StackScrollTool,
        tools.LengthTool,
        tools.AngleTool,
      ].forEach(toolClass => toolGroup.addTool(toolClass.toolName))
      toolGroup.addViewport(viewportId, renderingEngineId)
      toolGroup.setToolActive(tools.StackScrollTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Wheel }],
      })
      activateTool(runtime, toolGroup, activeTool)
      toolGroupRef.current = toolGroup
      element.addEventListener(core.Enums.Events.STACK_NEW_IMAGE, updateIndex)
      await viewport.setStack(imageIds, Math.min(sliceIndex, imageIds.length - 1))
      clearViewerAnnotations()
      annotationsRef.current.forEach(annotation => tools.annotation.state.addAnnotation(annotation, element, true))
      core.eventTarget.addEventListener(tools.Enums.Events.ANNOTATION_COMPLETED, persistAnnotations)
      core.eventTarget.addEventListener(tools.Enums.Events.ANNOTATION_MODIFIED, persistAnnotations)
      core.eventTarget.addEventListener(tools.Enums.Events.ANNOTATION_REMOVED, persistAnnotations)
      viewport.render()
      resizeObserver = new ResizeObserver(() => renderingEngine?.resize(true, true))
      resizeObserver.observe(element)
      if (!disposed) {
        setReady(true)
        setLoading(false)
      }
    }).catch(reason => {
      if (disposed) return
      const message = reason?.message || 'Cornerstone3D 初始化失败'
      setError(message)
      setLoading(false)
      onErrorRef.current(message)
    })

    return () => {
      disposed = true
      resizeObserver?.disconnect()
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
      runtimeRef.current?.core && element.removeEventListener(runtimeRef.current.core.Enums.Events.STACK_NEW_IMAGE, updateIndex)
      if (runtimeRef.current) {
        runtimeRef.current.core.eventTarget.removeEventListener(runtimeRef.current.tools.Enums.Events.ANNOTATION_COMPLETED, persistAnnotations)
        runtimeRef.current.core.eventTarget.removeEventListener(runtimeRef.current.tools.Enums.Events.ANNOTATION_MODIFIED, persistAnnotations)
        runtimeRef.current.core.eventTarget.removeEventListener(runtimeRef.current.tools.Enums.Events.ANNOTATION_REMOVED, persistAnnotations)
        clearViewerAnnotations()
      }
      viewportRef.current = null
      toolGroupRef.current = null
      if (runtimeRef.current && toolGroup) {
        runtimeRef.current.tools.ToolGroupManager.destroyToolGroup(toolGroupId)
      }
      renderingEngine?.destroy()
    }
  }, [imageIds, uid])

  useEffect(() => {
    if (runtimeRef.current && toolGroupRef.current) {
      activateTool(runtimeRef.current, toolGroupRef.current, activeTool)
    }
  }, [activeTool])

  useEffect(() => {
    if (resetToken > 0 && viewportRef.current) {
      viewportRef.current.resetCamera()
      viewportRef.current.render()
    }
  }, [resetToken])

  return (
    <div className="relative flex-1 min-h-[460px] bg-black">
      <div ref={elementRef} onContextMenu={event => event.preventDefault()} className="absolute inset-0" />
      {!imageIds.length && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-gray-400">
          上传并解析 DICOM 序列后启用 Cornerstone Stack Viewer
        </div>
      )}
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-gray-400 bg-black/45">
          正在初始化 Cornerstone3D...
        </div>
      )}
      {error && !ready && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-gray-400 px-8 text-center">
          Cornerstone3D 不可用，正在切换基础查看器
        </div>
      )}
    </div>
  )
}
