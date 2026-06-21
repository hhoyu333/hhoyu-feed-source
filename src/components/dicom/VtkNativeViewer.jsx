// VtkNativeViewer.jsx — Pure VTK C++ offscreen rendering
// Replaces Cornerstone3D for: stack, MPR, 3D volume, clipping, panoramic, nerve canal
//
// Architecture: React canvas → IPC calls → Rust napi → VTK C++ GPU → RGBA frames → canvas

import { useEffect, useRef, useState, useCallback } from 'react'

const MODES = [
  { id: 0, label: 'CBCT 切片' },
  { id: 1, label: '专业 MPR' },
  { id: 2, label: '3D 体渲染' },
  { id: 3, label: '内部观察 3D' },
  { id: 4, label: '全景视图' },
  { id: 5, label: '神经管标记' },
]

const PRESETS = [
  { id: 0, label: '骨窗', window: 2000, level: 400 },
  { id: 1, label: '软组织', window: 400, level: 50 },
  { id: 2, label: '植体/金属', window: 3000, level: 1500 },
]

export default function VtkNativeViewer({ handleId, onClose }) {
  const canvasRef = useRef(null)
  const containerRef = useRef(null)
  const [mode, setMode] = useState(0)
  const [preset, setPreset] = useState(0)
  const [status, setStatus] = useState('初始化 VTK...')
  const [canvasSize, setCanvasSize] = useState({ w: 800, h: 600 })
  const runningRef = useRef(false)
  const animRef = useRef(null)
  const renderPendingRef = useRef(false)
  const renderAgainRef = useRef(false)
  const canvasSizeRef = useRef({ w: 800, h: 600 })
  const mouseRef = useRef({ down: false, lastX: 0, lastY: 0, button: 0 })

  const api = window.electronAPI?.imaging

  // Native RGBA frames are several MB each. Render on state changes instead
  // of copying a new frame through Electron IPC on every animation frame.
  const requestFrame = useCallback(() => {
    if (!runningRef.current || !api) return
    if (renderPendingRef.current) {
      renderAgainRef.current = true
      return
    }
    renderPendingRef.current = true
    animRef.current = requestAnimationFrame(async () => {
      const size = canvasSizeRef.current
      try {
        const result = await api.vtkRender(size.w, size.h)
        if (result?.error) {
          setStatus(`渲染错误: ${result.error}`)
          return
        }
        if (result?.data && canvasRef.current) {
          const ctx = canvasRef.current.getContext('2d')
          const imgData = new ImageData(
            new Uint8ClampedArray(result.data),
            result.width || size.w,
            result.height || size.h
          )
          if (canvasRef.current.width !== result.width || canvasRef.current.height !== result.height) {
            canvasRef.current.width = result.width
            canvasRef.current.height = result.height
          }
          ctx.putImageData(imgData, 0, 0)
        }
      } catch(e) {
        setStatus(`渲染错误: ${e.message}`)
      } finally {
        renderPendingRef.current = false
        if (renderAgainRef.current) {
          renderAgainRef.current = false
          requestFrame()
        }
      }
    })
  }, [api])

  // Init VTK + load volume
  useEffect(() => {
    if (!api || !handleId) return
    let disposed = false

    async function init() {
      setStatus('初始化 VTK 渲染引擎...')
      const initResult = await api.vtkInit(800, 600)
      if (!initResult?.success) {
        setStatus(`初始化失败: ${initResult?.error || 'unknown'}`)
        return
      }

      setStatus('加载体数据...')
      const volResult = await api.vtkSetVolume(handleId)
      if (!volResult?.success) {
        setStatus(`加载失败: ${volResult?.error || 'unknown'}`)
        return
      }

      await api.vtkSetPreset(0)
      await api.vtkSetMode(0)

      if (!disposed) {
        const size = canvasSizeRef.current
        await api.vtkResize(size.w, size.h)
        setStatus('就绪')
        runningRef.current = true
        requestFrame()
      }
    }

    init().catch(e => setStatus(`错误: ${e.message}`))
    return () => {
      disposed = true
      runningRef.current = false
      renderAgainRef.current = false
      if (animRef.current !== null) cancelAnimationFrame(animRef.current)
    }
  }, [api, handleId, requestFrame])

  // Resize observer
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(entries => {
      const { width, height } = entries[0].contentRect
      const w = Math.floor(width), h = Math.floor(height)
      if (w > 0 && h > 0) {
        canvasSizeRef.current = { w, h }
        setCanvasSize({ w, h })
        if (runningRef.current) api?.vtkResize(w, h).then(requestFrame)
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [api, requestFrame])

  // Mode switch
  const switchMode = async (m) => {
    setMode(m)
    await api?.vtkSetMode(m)
    requestFrame()
  }

  // Preset switch
  const switchPreset = async (p) => {
    setPreset(p.id)
    await api?.vtkSetPreset(p.id)
    if (mode < 2) await api?.vtkSetWindowLevel(p.window, p.level)
    requestFrame()
  }

  // Mouse handlers for 3D rotation / 2D window-level
  const handleMouseDown = (e) => {
    mouseRef.current = { down: true, lastX: e.clientX, lastY: e.clientY, button: e.button }
  }
  const handleMouseMove = (e) => {
    if (!mouseRef.current.down) return
    const dx = e.clientX - mouseRef.current.lastX
    const dy = e.clientY - mouseRef.current.lastY
    mouseRef.current.lastX = e.clientX
    mouseRef.current.lastY = e.clientY
    // For now just trigger re-render on drag (camera updates need more work)
  }
  const handleMouseUp = () => { mouseRef.current.down = false }

  // Wheel for slice scrolling
  const handleWheel = (e) => {
    e.preventDefault()
    const delta = e.deltaY > 0 ? 1 : -1
    if (mode === 0 || mode === 5) api?.vtkSetSlice(0, delta).then(requestFrame) // axial scroll relative
    else if (mode === 1) api?.vtkSetSlice(0, delta).then(requestFrame) // axial in MPR
  }

  // Nerve canal point placement
  const handleCanvasClick = (e) => {
    if (mode !== 5 || !api) return
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    // Normalized coords for now — real world coords need viewport mapping
    api.vtkAddCanalPoint(0, x, y, 0)
  }

  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col">
      {/* Toolbar */}
      <div className="h-12 px-4 flex items-center gap-2 border-b border-gray-800 bg-gray-950">
        <span className="text-white font-bold text-sm mr-4">VTK 原生渲染</span>
        {MODES.map(m => (
          <button key={m.id} onClick={() => switchMode(m.id)}
            className={`h-8 px-3 rounded text-xs font-medium transition-colors ${
              mode === m.id ? 'bg-blue-600 text-white' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
            }`}>
            {m.label}
          </button>
        ))}
        <span className="text-gray-600 mx-2">|</span>
        {PRESETS.map(p => (
          <button key={p.id} onClick={() => switchPreset(p)}
            className={`h-8 px-2 rounded text-xs font-medium transition-colors ${
              preset === p.id ? 'bg-emerald-600 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'
            }`}>
            {p.label}
          </button>
        ))}
        <span className="text-gray-500 text-xs ml-auto">{status}</span>
        <button onClick={onClose} className="ml-2 h-8 w-8 rounded bg-gray-800 hover:bg-red-800 text-gray-400 hover:text-white text-sm">✕</button>
      </div>

      {/* Canvas */}
      <div ref={containerRef} className="flex-1 relative"
        onMouseDown={handleMouseDown} onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp} onMouseLeave={handleMouseUp}
        onWheel={handleWheel} onClick={handleCanvasClick}>
        <canvas ref={canvasRef} className="absolute inset-0" />
      </div>

      {/* Hint bar */}
      <div className="h-8 px-4 flex items-center border-t border-gray-800 bg-gray-950 text-xs text-gray-500 gap-4">
        <span>滚轮: 切换切片</span>
        <span>左键拖动: 窗宽窗位</span>
        {mode >= 2 && <span>右键拖动: 旋转 3D</span>}
        {mode === 5 && <span className="text-amber-400">点击: 放置神经管标记点</span>}
      </div>
    </div>
  )
}
