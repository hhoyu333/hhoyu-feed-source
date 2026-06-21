import { useState, useCallback } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import useVoiceInput from '../../hooks/useVoiceInput.js'

const STAGES = ['初诊', '术前评估', '术后复查', '复诊', '复查']
const CLASSIFICATIONS = ['种植', '正畸', '修复', '牙周', '拔牙', '儿童牙科', '口腔颌面外科', '其他']

export default function AICaseOrganizePage() {
  const { apiCall } = useAuth()
  const { toast } = useToast()
  const [description, setDescription] = useState('')
  const [examination, setExamination] = useState('')
  const [diagnosis, setDiagnosis] = useState('')
  const [generating, setGenerating] = useState(false)
  const [result, setResult] = useState(null)
  const voice = useVoiceInput({ continuous: false })
  const [voiceTarget, setVoiceTarget] = useState(null) // 'description' | 'examination' | 'diagnosis'

  const setterForTarget = useCallback((target, value) => {
    if (target === 'description') setDescription(value)
    else if (target === 'examination') setExamination(value)
    else if (target === 'diagnosis') setDiagnosis(value)
  }, [])

  const handleVoiceTap = (target) => {
    if (voice.listening) {
      voice.stop()
      // Append interim to the target field
      if (voice.interim) setterForTarget(target, target === 'description' ? description : target === 'examination' ? examination : diagnosis)
      return
    }
    setVoiceTarget(target)
    voice.reset()
    voice.start()
  }

  // When voice updates, feed to active field
  if (voice.listening && voiceTarget) {
    const currentVal = voiceTarget === 'description' ? description : voiceTarget === 'examination' ? examination : diagnosis
    const fullText = currentVal + (voice.interim || voice.transcript)
    if (fullText !== currentVal) {
      setterForTarget(voiceTarget, fullText)
    }
  }

  const handleOrganize = async () => {
    if (!description && !examination && !diagnosis) {
      toast('请至少输入一项病例信息', 'warning')
      return
    }
    setGenerating(true)
    setResult(null)
    try {
      const data = await apiCall('/api/ai/workflows/run', {
        method: 'POST',
        body: JSON.stringify({
          workflow: 'case_organize',
          input: { description, examination, diagnosis },
        }),
      })
      const poll = async (taskId) => {
        for (let i = 0; i < 30; i++) {
          await new Promise(r => setTimeout(r, 1000))
          const task = await apiCall(`/api/ai/tasks/${taskId}`)
          if (task.status === 'success') {
            setResult(task.output)
            toast('病例已整理完成', 'success')
            return
          }
          if (task.status === 'failed') { toast(task.error || '整理失败', 'error'); return }
        }
        toast('超时，请查看任务中心', 'warning')
      }
      if (data?.id) poll(data.id)
    } catch (e) { toast(e.message || '请求失败', 'error') }
    finally { setGenerating(false) }
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-black">
      <header className="sticky top-0 z-10 border-b border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-950">
        <div className="mx-auto flex max-w-4xl items-center justify-between">
          <div>
            <h1 className="text-lg font-bold">AI 病例整理</h1>
            <p className="text-xs text-gray-500">语音输入 · AI 智能整理 · 自动分类标签</p>
          </div>
          {!voice.supported && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] text-amber-600">语音不可用</span>
          )}
        </div>
      </header>

      <div className="mx-auto max-w-4xl p-4 space-y-4">
        {/* Voice indicator */}
        {voice.listening && (
          <div className="animate-pulse rounded-2xl border border-green-200 bg-green-50 p-3 text-center text-sm text-green-700 dark:border-green-800 dark:bg-green-950/30 dark:text-green-300">
            🎤 正在聆听... 点击麦克风按钮停止
          </div>
        )}

        {/* Input fields with voice */}
        <VoiceTextarea label="患者描述 / 主诉" value={description} onChange={setDescription}
          voice={voice} voiceTarget={voiceTarget} target="description" onVoiceTap={handleVoiceTap}
          placeholder="用文字或语音输入患者的症状和描述..." />

        <VoiceTextarea label="检查所见" value={examination} onChange={setExamination}
          voice={voice} voiceTarget={voiceTarget} target="examination" onVoiceTap={handleVoiceTap}
          placeholder="口内检查、影像学所见..." />

        <VoiceTextarea label="诊断" value={diagnosis} onChange={setDiagnosis}
          voice={voice} voiceTarget={voiceTarget} target="diagnosis" onVoiceTap={handleVoiceTap}
          placeholder="初步诊断..." rows={2} />

        {/* AI Button */}
        <button onClick={handleOrganize} disabled={generating}
          className="w-full rounded-2xl bg-gradient-to-r from-blue-600 to-purple-600 py-3 text-sm font-bold text-white shadow-lg transition-all hover:shadow-xl disabled:opacity-50">
          {generating ? '🤖 AI 整理中...' : '🤖 AI 智能整理病例'}
        </button>

        {/* Result */}
        {result && (
          <div className="space-y-3 rounded-2xl border border-blue-100 bg-white p-5 dark:border-blue-900 dark:bg-gray-950">
            <h2 className="text-sm font-bold text-blue-900 dark:text-blue-100">📋 整理结果</h2>

            <div>
              <label className="text-[11px] font-bold text-gray-500">标题</label>
              <p className="mt-0.5 text-sm font-semibold">{result.title}</p>
            </div>
            <div>
              <label className="text-[11px] font-bold text-gray-500">摘要</label>
              <p className="mt-0.5 text-sm leading-relaxed text-gray-700 dark:text-gray-300">{result.summary}</p>
            </div>

            <div className="flex gap-4">
              <div className="flex-1">
                <label className="text-[11px] font-bold text-gray-500">分类</label>
                <p className="mt-0.5">
                  <span className="inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-medium text-blue-700 dark:bg-blue-900/50 dark:text-blue-200">
                    {result.classification}
                  </span>
                </p>
              </div>
              <div className="flex-1">
                <label className="text-[11px] font-bold text-gray-500">阶段</label>
                <p className="mt-0.5">
                  <span className="inline-block rounded-full bg-purple-100 px-3 py-1 text-xs font-medium text-purple-700 dark:bg-purple-900/50 dark:text-purple-200">
                    {result.stage}
                  </span>
                </p>
              </div>
            </div>

            <div>
              <label className="text-[11px] font-bold text-gray-500">标签</label>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {(result.tags || []).map(tag => (
                  <span key={tag} className="inline-block rounded-full bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-300">
                    #{tag}
                  </span>
                ))}
              </div>
            </div>

            <button onClick={() => { navigator.clipboard?.writeText(JSON.stringify(result, null, 2)); toast('已复制到剪贴板', 'success') }}
              className="mt-2 rounded-full bg-gray-100 px-4 py-1.5 text-xs font-medium hover:bg-gray-200 dark:bg-gray-800">
              📋 复制结果
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function VoiceTextarea({ label, value, onChange, voice, voiceTarget, target, onVoiceTap, placeholder, rows = 3 }) {
  const isActiveVoice = voice.listening && voiceTarget === target
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-950">
      <div className="mb-2 flex items-center justify-between">
        <label className="text-xs font-bold text-gray-600">{label}</label>
        {voice.supported && (
          <button onClick={() => onVoiceTap(target)}
            className={`flex h-8 w-8 items-center justify-center rounded-full text-sm transition-all ${
              isActiveVoice ? 'bg-green-100 text-green-600 shadow-lg shadow-green-200 scale-110' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
            }`}
            title={isActiveVoice ? '停止录音' : '语音输入'}>
            🎤
          </button>
        )}
      </div>
      <textarea value={value} onChange={e => onChange(e.target.value)}
        placeholder={placeholder} rows={rows}
        className="w-full resize-none rounded-xl bg-gray-50 px-3 py-2 text-sm leading-relaxed outline-none focus:ring-2 focus:ring-blue-500 dark:bg-gray-900 dark:text-white" />
    </div>
  )
}
