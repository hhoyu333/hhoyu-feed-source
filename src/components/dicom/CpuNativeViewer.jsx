import { useMemo, useState } from 'react'
import { addLocalStlAsset } from '../../services/dicom/localStlAssets.js'

function formatBytes(value) {
  if (!Number.isFinite(value) || value <= 0) return '-'
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

function safeName(value) {
  return String(value || 'cbct-bone')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 70)
}

export default function CpuNativeViewer({ handleId, volumeMeta, seriesLabel, onClose }) {
  const api = window.electronAPI?.imaging
  const [threshold, setThreshold] = useState(450)
  const [smoothingIterations, setSmoothingIterations] = useState(15)
  const [decimationReduction, setDecimationReduction] = useState(0.15)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  const voxelInfo = useMemo(() => {
    const dims = [
      volumeMeta?.dim_x || 0,
      volumeMeta?.dim_y || 0,
      volumeMeta?.dim_z || 0,
    ]
    const spacing = [
      volumeMeta?.spacing_x,
      volumeMeta?.spacing_y,
      volumeMeta?.spacing_z,
    ].map(value => Number(value || 0))
    return {
      dims: dims.every(Boolean) ? dims.join(' × ') : '-',
      spacing: spacing.every(Boolean) ? spacing.map(value => `${value.toFixed(3)} mm`).join(' / ') : '-',
    }
  }, [volumeMeta])

  const exportStl = async () => {
    if (!api?.exportThresholdStl || !handleId) return
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const exported = await api.exportThresholdStl(handleId, {
        threshold,
        smoothingIterations,
        decimationReduction,
        fileName: `${safeName(seriesLabel)}-bone-th${threshold}.stl`,
      })
      if (exported?.error) throw new Error(exported.error)
      const outputPath = exported.outputPath || exported.output_path
      const triangleCount = exported.triangleCount ?? exported.triangle_count
      const pointCount = exported.pointCount ?? exported.point_count
      const fileSizeBytes = exported.fileSizeBytes ?? exported.file_size_bytes
      const asset = await addLocalStlAsset(window.electronAPI?.fs, {
        title: `${seriesLabel || 'CBCT'} · 骨表面 STL`,
        fileName: outputPath ? outputPath.split(/[\\/]/).pop() : `${safeName(seriesLabel)}.stl`,
        outputPath,
        relativePath: exported.relativePath,
        threshold,
        smoothingIterations,
        decimationReduction,
        triangleCount,
        pointCount,
        fileSizeBytes,
        source: 'cbct-threshold-vtk',
      })
      setResult({ ...exported, localAsset: asset })
    } catch (e) {
      setError(e.message || 'STL 导出失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-gray-800 bg-gray-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-gray-800 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-white">导出 STL 文件</h2>
            <p className="mt-1 text-xs text-gray-400">Windows 原生 ITK / VTK 网格工具</p>
          </div>
          <button onClick={onClose} className="h-8 w-8 rounded-full bg-gray-900 text-gray-400 hover:bg-red-900 hover:text-white">✕</button>
        </div>

        <div className="space-y-5 px-5 py-5">
          <section className="rounded-xl border border-amber-800/50 bg-amber-950/20 p-4 text-sm leading-relaxed text-amber-100">
            STL 不从当前 3D 显影画面直接导出。这里使用原始 CBCT 体数据做阈值表面提取：
            原始体数据 → 骨阈值 → VTK Flying Edges → 清理/三角化/平滑/法线 → 二进制 STL。
            后续分割编辑器完成后，应从可编辑 Labelmap 导出下颌骨、上颌骨、牙齿、植体等独立 STL。
          </section>

          <section className="grid gap-3 rounded-xl border border-gray-800 bg-black/30 p-4 text-xs text-gray-300 sm:grid-cols-2">
            <div>
              <span className="text-gray-500">体素尺寸</span>
              <p className="mt-1 font-mono text-gray-100">{voxelInfo.dims}</p>
            </div>
            <div>
              <span className="text-gray-500">物理间距</span>
              <p className="mt-1 font-mono text-gray-100">{voxelInfo.spacing}</p>
            </div>
          </section>

          <section className="space-y-4 rounded-xl border border-gray-800 bg-gray-900/50 p-4">
            <label className="block">
              <div className="mb-2 flex items-center justify-between text-sm text-gray-200">
                <span>骨表面阈值</span>
                <span className="font-mono text-cyan-300">{threshold}</span>
              </div>
              <input
                type="range"
                min="-200"
                max="1800"
                step="10"
                value={threshold}
                onChange={event => setThreshold(Number(event.target.value))}
                className="w-full accent-cyan-500"
              />
              <p className="mt-1 text-xs text-gray-500">CBCT 设备差异较大，这个阈值只是导出起点，不应写死为临床结论。</p>
            </label>

            <label className="block">
              <div className="mb-2 flex items-center justify-between text-sm text-gray-200">
                <span>平滑强度</span>
                <span className="font-mono text-cyan-300">{smoothingIterations} 次</span>
              </div>
              <input
                type="range"
                min="0"
                max="30"
                step="1"
                value={smoothingIterations}
                onChange={event => setSmoothingIterations(Number(event.target.value))}
                className="w-full accent-cyan-500"
              />
            </label>

            <label className="block">
              <div className="mb-2 flex items-center justify-between text-sm text-gray-200">
                <span>适度减面</span>
                <span className="font-mono text-cyan-300">{Math.round(decimationReduction * 100)}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="0.5"
                step="0.05"
                value={decimationReduction}
                onChange={event => setDecimationReduction(Number(event.target.value))}
                className="w-full accent-cyan-500"
              />
            </label>
          </section>

          {error && <p className="rounded-lg bg-red-950/60 p-3 text-sm text-red-200">{error}</p>}
          {result && (
            <section className="rounded-xl border border-emerald-800/60 bg-emerald-950/20 p-4 text-sm text-emerald-100">
              <p className="font-bold">STL 已生成</p>
              <p className="mt-2 break-all text-xs text-emerald-200">{result.outputPath || result.output_path}</p>
              <p className="mt-2 text-xs text-emerald-300">
                三角面：{result.triangleCount ?? result.triangle_count} · 顶点：{result.pointCount ?? result.point_count} · 文件：{formatBytes(result.fileSizeBytes ?? result.file_size_bytes)}
              </p>
            </section>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-gray-800 px-5 py-4">
          <button onClick={onClose} className="h-9 rounded-lg bg-gray-900 px-4 text-sm text-gray-300 hover:bg-gray-800">关闭</button>
          <button
            onClick={exportStl}
            disabled={busy || !handleId}
            className="h-9 rounded-lg bg-cyan-600 px-4 text-sm font-bold text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            {busy ? '正在生成 STL...' : '生成二进制 STL'}
          </button>
        </div>
      </div>
    </div>
  )
}
