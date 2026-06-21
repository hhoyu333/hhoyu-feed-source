import { useEffect, useMemo, useRef, useState } from 'react'

const UNCOMPRESSED_SYNTAXES = new Set([
  '',
  '1.2.840.10008.1.2',
  '1.2.840.10008.1.2.1',
  '1.2.840.10008.1.2.2',
])

function numericTag(dataset, tag, fallback) {
  const value = Number.parseFloat(dataset.string(tag) || '')
  return Number.isFinite(value) ? value : fallback
}

export default function DicomViewer2D({ series, sliceIndex, onSliceChange }) {
  const canvasRef = useRef(null)
  const dragRef = useRef(null)
  const [frame, setFrame] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [windowCenter, setWindowCenter] = useState(40)
  const [windowWidth, setWindowWidth] = useState(400)
  const slices = series?.slices || []
  const currentSlice = slices[sliceIndex] || null

  useEffect(() => {
    if (!currentSlice) {
      setFrame(null)
      setError('')
      return
    }
    let active = true
    setLoading(true)
    setError('')
    fetch(currentSlice.fileUrl, { credentials: 'include' })
      .then(response => {
        if (!response.ok) throw new Error('切片文件读取失败')
        return response.arrayBuffer()
      })
      .then(async buffer => {
        const imported = await import('dicom-parser')
        const parser = imported.default || imported
        const bytes = new Uint8Array(buffer)
        const dataset = parser.parseDicom(bytes)
        const transferSyntax = dataset.string('x00020010') || ''
        if (!UNCOMPRESSED_SYNTAXES.has(transferSyntax)) {
          throw new Error('该切片使用压缩格式，下一阶段将由 Cornerstone3D 解码显示')
        }
        const element = dataset.elements.x7fe00010
        const rows = dataset.uint16('x00280010')
        const columns = dataset.uint16('x00280011')
        const bits = dataset.uint16('x00280100') || 16
        const signed = dataset.uint16('x00280103') === 1
        if (!element || !rows || !columns || ![8, 16].includes(bits)) {
          throw new Error('该切片暂不支持像素显示，可查看元数据信息')
        }
        const count = rows * columns
        const values = new Float32Array(count)
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        const littleEndian = transferSyntax !== '1.2.840.10008.1.2.2'
        const slope = numericTag(dataset, 'x00281053', 1)
        const intercept = numericTag(dataset, 'x00281052', 0)
        let minimum = Infinity
        let maximum = -Infinity
        for (let i = 0; i < count; i += 1) {
          const offset = element.dataOffset + i * (bits / 8)
          const raw = bits === 8
            ? (signed ? view.getInt8(offset) : view.getUint8(offset))
            : (signed ? view.getInt16(offset, littleEndian) : view.getUint16(offset, littleEndian))
          const value = raw * slope + intercept
          values[i] = value
          minimum = Math.min(minimum, value)
          maximum = Math.max(maximum, value)
        }
        const center = numericTag(dataset, 'x00281050', (minimum + maximum) / 2)
        const width = Math.max(1, numericTag(dataset, 'x00281051', maximum - minimum || 1))
        if (active) {
          setWindowCenter(Math.round(center))
          setWindowWidth(Math.round(width))
          setFrame({ rows, columns, values })
        }
      })
      .catch(reason => {
        if (active) {
          setFrame(null)
          setError(reason.message || 'DICOM 像素显示失败')
        }
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [currentSlice?.fileId])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !frame) return
    canvas.width = frame.columns
    canvas.height = frame.rows
    const ctx = canvas.getContext('2d')
    const image = ctx.createImageData(frame.columns, frame.rows)
    const lower = windowCenter - windowWidth / 2
    const span = Math.max(1, windowWidth)
    for (let i = 0; i < frame.values.length; i += 1) {
      const gray = Math.max(0, Math.min(255, Math.round(((frame.values[i] - lower) / span) * 255)))
      const offset = i * 4
      image.data[offset] = gray
      image.data[offset + 1] = gray
      image.data[offset + 2] = gray
      image.data[offset + 3] = 255
    }
    ctx.putImageData(image, 0, 0)
  }, [frame, windowCenter, windowWidth])

  const sliceLabel = useMemo(() => slices.length ? `${sliceIndex + 1} / ${slices.length}` : '0 / 0', [sliceIndex, slices.length])

  const beginPan = event => {
    dragRef.current = { x: event.clientX, y: event.clientY, origin: pan }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const movePan = event => {
    if (!dragRef.current) return
    setPan({
      x: dragRef.current.origin.x + event.clientX - dragRef.current.x,
      y: dragRef.current.origin.y + event.clientY - dragRef.current.y,
    })
  }
  const endPan = () => { dragRef.current = null }

  return (
    <section className="h-full min-h-[580px] flex flex-col bg-gray-950">
      <div className="h-12 px-4 border-b border-gray-800 flex items-center justify-between gap-3 text-gray-200">
        <h2 className="text-sm font-semibold">2D Slice Viewer</h2>
        <span className="text-xs text-gray-400">{sliceLabel}</span>
      </div>
      <div
        className="relative flex-1 min-h-[360px] overflow-hidden flex items-center justify-center cursor-grab active:cursor-grabbing"
        onPointerDown={beginPan}
        onPointerMove={movePan}
        onPointerUp={endPan}
        onPointerCancel={endPan}
      >
        {frame && (
          <canvas
            ref={canvasRef}
            className="max-w-[92%] max-h-[92%] object-contain [image-rendering:auto]"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          />
        )}
        {!frame && !loading && (
          <div className="max-w-sm text-center px-8 text-gray-400">
            <svg className="w-14 h-14 mx-auto mb-3 text-gray-700" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 5h16v14H4zM8 9h8m-8 3h5m-5 3h8" />
            </svg>
            <p className="text-sm">{error || '上传并解析 DICOM 序列后查看切片'}</p>
          </div>
        )}
        {loading && <div className="absolute text-sm text-gray-400">正在读取切片...</div>}
      </div>
      <div className="border-t border-gray-800 px-4 py-3 space-y-3 text-gray-300">
        <div className="flex items-center gap-2">
          <button onClick={() => onSliceChange(Math.max(0, sliceIndex - 1))} disabled={!slices.length || sliceIndex === 0} className="h-8 px-3 rounded-md bg-gray-800 disabled:opacity-40 text-sm">上一张</button>
          <input type="range" min="0" max={Math.max(0, slices.length - 1)} value={Math.min(sliceIndex, Math.max(0, slices.length - 1))} onChange={event => onSliceChange(Number(event.target.value))} className="flex-1 accent-blue-500" />
          <button onClick={() => onSliceChange(Math.min(slices.length - 1, sliceIndex + 1))} disabled={!slices.length || sliceIndex >= slices.length - 1} className="h-8 px-3 rounded-md bg-gray-800 disabled:opacity-40 text-sm">下一张</button>
        </div>
        <div className="flex flex-wrap gap-3 items-center text-xs">
          <label className="flex items-center gap-1">窗位
            <input type="number" value={windowCenter} onChange={event => setWindowCenter(Number(event.target.value) || 0)} className="w-20 h-8 px-2 rounded bg-gray-800 border border-gray-700" />
          </label>
          <label className="flex items-center gap-1">窗宽
            <input type="number" min="1" value={windowWidth} onChange={event => setWindowWidth(Math.max(1, Number(event.target.value) || 1))} className="w-20 h-8 px-2 rounded bg-gray-800 border border-gray-700" />
          </label>
          <button onClick={() => setZoom(value => Math.min(4, value + 0.2))} className="w-8 h-8 rounded bg-gray-800" title="放大">+</button>
          <button onClick={() => setZoom(value => Math.max(0.4, value - 0.2))} className="w-8 h-8 rounded bg-gray-800" title="缩小">-</button>
          <button onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }) }} className="h-8 px-3 rounded bg-gray-800">复位</button>
          <span className="text-gray-500">拖动画面可平移</span>
        </div>
      </div>
    </section>
  )
}
