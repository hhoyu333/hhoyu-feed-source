import { useState } from 'react'
import {
  DISCLAIMER,
  generateDicomPreviewLocally,
  type DicomEffectType,
} from '../../services/dicom/aiDicomImageService.ts'

const EFFECT_TYPES: Array<{ id: DicomEffectType, label: string }> = [
  { id: 'toothStructure', label: '牙齿结构说明图' },
  { id: 'implantConsultation', label: '种植术前沟通图' },
  { id: 'orthodonticEducation', label: '正畸问题说明图' },
  { id: 'jawBoneEducation', label: '颌骨/牙槽骨科普图' },
  { id: 'socialCover', label: '社交媒体科普封面图' },
]

type Preview = Awaited<ReturnType<typeof generateDicomPreviewLocally>>
type Props = {
  hasVisibleSlice: boolean
  captureViewport: () => Promise<string>
  onNotice: (message: string, type?: string) => void
}

export default function AIDicomImageGenerator({ hasVisibleSlice, captureViewport, onNotice }: Props) {
  const [effectType, setEffectType] = useState<DicomEffectType>('toothStructure')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)

  const generate = async () => {
    if (!hasVisibleSlice) {
      setError('请先上传并显示一个 DICOM 切片')
      return
    }
    setLoading(true)
    setError('')
    try {
      const capture = await captureViewport()
      const generated = await generateDicomPreviewLocally(capture, effectType)
      setPreview(generated)
      onNotice('效果图已生成，并保存为当前页面的本地预览素材', 'success')
    } catch (reason: any) {
      setError(reason?.message || '效果图生成失败，请重试')
    } finally {
      setLoading(false)
    }
  }

  const handlePublish = () => {
    onNotice('素材库与发布接口尚未接入，当前效果图仅保存为本地预览，可先下载使用', 'warning')
  }

  return (
    <section className="p-4 border-t border-gray-200 dark:border-gray-800">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100">AI 效果图生成</h2>
        <span className="px-2 py-1 rounded-full bg-purple-50 dark:bg-purple-950/30 text-purple-600 dark:text-purple-300 text-[10px] font-medium">
          本地预览
        </span>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed mb-3">
        仅使用当前查看器中的影像画面，自动遮挡边缘常见身份标记区域，不上传原始 DICOM 或元数据。
      </p>
      <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">效果图类型</label>
      <select
        value={effectType}
        onChange={event => setEffectType(event.target.value as DicomEffectType)}
        className="w-full h-10 px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm text-gray-800 dark:text-gray-100 mb-3"
      >
        {EFFECT_TYPES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
      <button
        type="button"
        disabled={loading || !hasVisibleSlice}
        onClick={generate}
        className="w-full h-10 rounded-full bg-purple-600 hover:bg-purple-700 disabled:opacity-45 text-white text-sm font-bold transition-colors"
      >
        {loading ? '正在生成效果图...' : 'AI 生成效果图'}
      </button>
      {error && (
        <div className="mt-3 rounded-lg bg-red-50 dark:bg-red-950/25 p-3 text-xs text-red-600 dark:text-red-300">
          <p>{error}</p>
          <button type="button" onClick={generate} className="mt-2 font-semibold underline">重试</button>
        </div>
      )}
      {preview && (
        <div className="mt-4">
          <img src={preview.dataUrl} alt={preview.title} className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-950" />
          <p className="mt-2 text-xs text-green-600 dark:text-green-400">已保存为本地 preview 素材</p>
          <div className="grid grid-cols-2 gap-2 mt-3">
            <a
              href={preview.dataUrl}
              download={`${preview.id}.png`}
              className="h-9 rounded-full border border-gray-300 dark:border-gray-700 flex items-center justify-center text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-900"
            >
              下载图片
            </a>
            <button
              type="button"
              onClick={handlePublish}
              className="h-9 rounded-full bg-blue-500 hover:bg-blue-600 text-white text-xs font-semibold"
            >
              发布
            </button>
          </div>
        </div>
      )}
      <p className="mt-4 text-xs leading-relaxed text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/25 rounded-lg p-3">
        {DISCLAIMER}
      </p>
      <p className="mt-2 text-[11px] leading-relaxed text-gray-400">
        发布前请人工复核影像像素中不存在嵌入式姓名、编号或其他身份信息。
      </p>
    </section>
  )
}
