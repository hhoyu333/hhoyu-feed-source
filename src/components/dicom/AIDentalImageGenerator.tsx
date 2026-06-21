import { useState } from 'react'
import { DENTAL_IMAGE_BADGE_COST, generateDentalEducationImage } from '../../services/ai/aiWorkflowService.ts'

const IMAGE_STYLES = ['医疗蓝白风', '牙科科普风', '极简医学风', '小红书风格', '医患沟通风格']

type Props = {
  apiCall: any
  hasVisibleSlice: boolean
  captureViewport: () => Promise<string>
  templateId: string
  requirements: string
  onComplete: () => void
  onNotice: (message: string, type?: string) => void
}

export default function AIDentalImageGenerator({ apiCall, hasVisibleSlice, captureViewport, templateId, requirements, onComplete, onNotice }: Props) {
  const [style, setStyle] = useState(IMAGE_STYLES[0])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [previewUrl, setPreviewUrl] = useState('')

  const generate = async () => {
    if (!hasVisibleSlice) return setError('请先显示当前切片')
    setLoading(true)
    setError('')
    try {
      const screenshot = await captureViewport()
      const response = await generateDentalEducationImage(apiCall, screenshot, templateId, requirements, style)
      setPreviewUrl(response.previewUrl)
      if (response.balance !== undefined) {
        window.dispatchEvent(new CustomEvent('coin-balance-changed', { detail: response.balance }))
      }
      onNotice(`AI科普图已保存到素材库，已消耗 ${DENTAL_IMAGE_BADGE_COST} 徽章`, 'success')
      onComplete()
    } catch (reason: any) {
      const message = reason?.message || 'AI图片生成失败，请重试'
      setError(message)
      if (message.includes('徽章')) onNotice(message, 'warning')
      onComplete()
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-800">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-xs font-bold text-gray-800 dark:text-gray-100">AI 科普 / 沟通图</h3>
        <span className="text-[10px] text-purple-500">消耗 {DENTAL_IMAGE_BADGE_COST} 徽章</span>
      </div>
      <select value={style} onChange={event => setStyle(event.target.value)} className="w-full h-9 px-2 mb-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs dark:text-gray-100">
        {IMAGE_STYLES.map(item => <option key={item}>{item}</option>)}
      </select>
      <button type="button" disabled={!hasVisibleSlice || loading || !templateId} onClick={generate} className="w-full h-9 rounded-full bg-purple-600 hover:bg-purple-700 disabled:opacity-45 text-white text-xs font-bold">
        {loading ? '正在生成图片...' : '生成 AI 科普 / 沟通图'}
      </button>
      {error && (
        <div className="mt-2 p-2 rounded-lg bg-red-50 dark:bg-red-950/30 text-xs text-red-600 dark:text-red-300">
          {error}
          <button type="button" onClick={generate} className="ml-2 underline font-semibold">重试</button>
        </div>
      )}
      {previewUrl && (
        <div className="mt-3">
          <img src={previewUrl} alt="AI 牙科科普图" className="w-full rounded-lg border border-gray-200 dark:border-gray-700" />
          <a href={previewUrl} download className="mt-2 h-8 rounded-full border border-gray-300 dark:border-gray-700 flex items-center justify-center text-xs text-gray-700 dark:text-gray-200">下载图片</a>
        </div>
      )}
    </section>
  )
}
