import { useCallback, useEffect, useState } from 'react'
import AIDentalImageGenerator from './AIDentalImageGenerator.tsx'
import {
  estimateCreditCost,
  generateCaseExplanation,
  generateSocialPost,
  getAICredits,
  getAIGenerationHistory,
  getAITemplates,
  getProviderStatus,
  type AIAccount,
  type AIAsset,
  type AITemplate,
  type ProviderStatus,
} from '../../services/ai/aiWorkflowService.ts'

const DISCLAIMER = 'AI生成内容仅用于科普和医患沟通参考，不作为医疗诊断依据。'
const SOCIAL_STYLES = ['小红书风格', '微信朋友圈风格', '医患沟通风格', '牙科科普风格']

type Props = {
  apiCall: any
  hasVisibleSlice: boolean
  captureViewport: () => Promise<string>
  onNotice: (message: string, type?: string) => void
}

export default function AIDicomCasePanel({ apiCall, hasVisibleSlice, captureViewport, onNotice }: Props) {
  const [account, setAccount] = useState<AIAccount | null>(null)
  const [templates, setTemplates] = useState<AITemplate[]>([])
  const [templateId, setTemplateId] = useState('')
  const [requirements, setRequirements] = useState('')
  const [socialStyle, setSocialStyle] = useState(SOCIAL_STYLES[0])
  const [providers, setProviders] = useState<ProviderStatus | null>(null)
  const [assets, setAssets] = useState<AIAsset[]>([])
  const [caseLoading, setCaseLoading] = useState(false)
  const [socialLoading, setSocialLoading] = useState(false)
  const [caseResult, setCaseResult] = useState<any>(null)
  const [socialResult, setSocialResult] = useState<any>(null)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    const [credits, history, providerResult] = await Promise.all([
      getAICredits(apiCall),
      getAIGenerationHistory(apiCall),
      getProviderStatus(apiCall),
    ])
    setAccount(credits.account)
    setAssets(history.assets || [])
    setProviders(providerResult.providers)
  }, [apiCall])

  useEffect(() => {
    Promise.all([getAITemplates(apiCall), refresh()])
      .then(([result]) => {
        const nextTemplates = result.templates || []
        setTemplates(nextTemplates)
        setTemplateId(current => current || nextTemplates[0]?.id || '')
      })
      .catch(() => {})
  }, [apiCall, refresh])

  const generateCase = async () => {
    if (!hasVisibleSlice) return setError('请先显示当前切片')
    setCaseLoading(true)
    setError('')
    try {
      const screenshot = await captureViewport()
      const response = await generateCaseExplanation(apiCall, screenshot, templateId, requirements)
      setCaseResult(response.result)
      onNotice('AI病例说明和医患沟通内容已保存到素材库', 'success')
    } catch (reason: any) {
      const message = reason?.message || 'AI病例说明生成失败'
      setError(message)
      if (message.includes('积分不足')) onNotice('AI积分不足，请升级套餐后继续生成', 'warning')
    } finally {
      setCaseLoading(false)
      refresh().catch(() => {})
    }
  }

  const generateSocial = async () => {
    if (!hasVisibleSlice) return setError('请先显示当前切片')
    setSocialLoading(true)
    setError('')
    try {
      const screenshot = await captureViewport()
      const response = await generateSocialPost(apiCall, screenshot, templateId, requirements, socialStyle)
      setSocialResult(response.result)
      onNotice('AI社交媒体内容已保存到素材库', 'success')
    } catch (reason: any) {
      const message = reason?.message || 'AI社交内容生成失败'
      setError(message)
      if (message.includes('积分不足')) onNotice('AI积分不足，请升级套餐后继续生成', 'warning')
    } finally {
      setSocialLoading(false)
      refresh().catch(() => {})
    }
  }

  return (
    <section className="p-4 border-t border-gray-200 dark:border-gray-800">
      <div className="mb-3">
        <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100">AI Workflow Panel</h2>
        <p className="text-[11px] text-gray-400 mt-1">病例内容与医患沟通生成</p>
      </div>
      <div className="grid grid-cols-3 gap-2 mb-3 text-center">
        <Metric label="剩余积分" value={account?.credits ?? '-'} accent />
        <Metric label="今日使用" value={account?.usageToday ?? '-'} />
        <Metric label="套餐" value={account?.plan === 'pro' ? 'Pro' : '免费'} />
      </div>
      <ProviderBadge title="文字 Provider" provider={providers?.text} />
      <ProviderBadge title="图片 Provider" provider={providers?.image} />
      <label className="block mt-3 text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">工作流模板</label>
      <select value={templateId} onChange={event => setTemplateId(event.target.value)} className="w-full h-9 px-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs dark:text-gray-100">
        {templates.map(template => <option key={template.id} value={template.id}>{template.title}</option>)}
      </select>
      <label className="block mt-3 text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">补充要求（可选）</label>
      <textarea value={requirements} maxLength={240} onChange={event => setRequirements(event.target.value)} placeholder="如：语言更通俗、适合患者阅读" rows={2} className="w-full p-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs dark:text-gray-100 resize-none" />
      <p className="text-xs leading-relaxed text-gray-500 dark:text-gray-400 my-3">
        仅上传当前 viewport 截图；服务端再次裁切、压缩和遮挡边缘叠字，不发送原始 DICOM 或 metadata。
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={!hasVisibleSlice || caseLoading || !templateId} onClick={generateCase} className="h-10 rounded-full bg-blue-500 hover:bg-blue-600 disabled:opacity-45 text-white text-xs font-bold">
          {caseLoading ? '生成中...' : `病例说明 -${estimateCreditCost('caseExplanation')}`}
        </button>
        <button type="button" disabled={!hasVisibleSlice || socialLoading || !templateId} onClick={generateSocial} className="h-10 rounded-full bg-pink-500 hover:bg-pink-600 disabled:opacity-45 text-white text-xs font-bold">
          {socialLoading ? '生成中...' : `社媒内容 -${estimateCreditCost('socialPost')}`}
        </button>
      </div>
      <select value={socialStyle} onChange={event => setSocialStyle(event.target.value)} className="w-full h-9 px-2 mt-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs dark:text-gray-100">
        {SOCIAL_STYLES.map(item => <option key={item}>{item}</option>)}
      </select>
      {error && <p className="mt-3 p-2 rounded-lg bg-red-50 dark:bg-red-950/30 text-xs text-red-600 dark:text-red-300">{error}</p>}
      {caseResult && (
        <div className="mt-3 space-y-2 text-xs text-gray-700 dark:text-gray-200">
          <ResultBlock title="病例说明" value={caseResult.plainExplanation} />
          <ResultBlock title="医患沟通版本" value={caseResult.patientCommunication} />
          <ResultBlock title="内容摘要" value={caseResult.socialSummary} />
        </div>
      )}
      {socialResult && (
        <div className="mt-3 text-xs text-gray-700 dark:text-gray-200">
          <ResultBlock title={socialResult.title || '社交媒体内容'} value={socialResult.body} />
          <ResultBlock title="封面说明" value={socialResult.coverCaption} />
          {socialResult.tags?.length > 0 && <p className="mt-2 text-pink-500">{socialResult.tags.join(' ')}</p>}
        </div>
      )}
      <AIDentalImageGenerator apiCall={apiCall} hasVisibleSlice={hasVisibleSlice} captureViewport={captureViewport} templateId={templateId} requirements={requirements} onComplete={() => refresh().catch(() => {})} onNotice={onNotice} />
      <p className="mt-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/25 text-xs text-amber-700 dark:text-amber-300 leading-relaxed">{DISCLAIMER}</p>
      <div className="mt-4">
        <h3 className="text-xs font-bold text-gray-700 dark:text-gray-200 mb-2">AI 生成历史</h3>
        {assets.length === 0 ? <p className="text-xs text-gray-400">暂无生成素材</p> : assets.slice(0, 5).map(asset => (
          <div key={asset.id} className="flex items-center gap-2 py-2 border-b border-gray-100 dark:border-gray-800 text-xs">
            {asset.thumbnailUrl ? <img src={asset.thumbnailUrl} alt="" className="w-10 h-10 object-cover rounded" /> : <span className="w-10 h-10 rounded bg-gray-100 dark:bg-gray-900 flex items-center justify-center text-gray-400">AI</span>}
            <div className="min-w-0 flex-1">
              <p className="text-gray-700 dark:text-gray-200 truncate">{asset.type} · {asset.provider}</p>
              <p className="text-gray-400">{asset.createdAt} · -{asset.creditsUsed} {asset.type === 'dental_image' ? '徽章' : '积分'}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function Metric({ label, value, accent = false }: { label: string, value: string | number, accent?: boolean }) {
  return (
    <div className="rounded-lg bg-gray-50 dark:bg-gray-900 px-2 py-2">
      <p className="text-[10px] text-gray-400">{label}</p>
      <p className={`text-sm font-bold ${accent ? 'text-purple-600 dark:text-purple-300' : 'text-gray-800 dark:text-gray-100'}`}>{value}</p>
    </div>
  )
}

function ProviderBadge({ title, provider }: { title: string, provider?: { selected: string, providers: Array<{ id: string, ready: boolean }> } }) {
  const selected = provider?.providers.find(item => item.id === provider.selected)
  return (
    <div className="flex justify-between items-center mt-1 text-[11px]">
      <span className="text-gray-400">{title}</span>
      <span className={selected?.ready ? 'text-green-600 dark:text-green-400' : 'text-amber-600 dark:text-amber-400'}>
        {provider?.selected || '-'} · {selected?.ready ? '可用' : '待配置'}
      </span>
    </div>
  )
}

function ResultBlock({ title, value }: { title: string, value?: string }) {
  if (!value) return null
  return (
    <div className="rounded-lg bg-gray-50 dark:bg-gray-900 p-3 mt-3">
      <p className="font-semibold text-gray-900 dark:text-white mb-1">{title}</p>
      <p className="whitespace-pre-wrap leading-relaxed">{value}</p>
    </div>
  )
}
