// CaseImagingCard.jsx — 病例卡片消息组件
// Renders a case card message in IM conversations, posts, and asset libraries.
// Supports privacy mode badges and action buttons.

const PRIVACY_BADGES = {
  anonymous: { label: '匿名', color: 'bg-emerald-100 text-emerald-700' },
  alias: { label: '简称', color: 'bg-amber-100 text-amber-700' },
  full: { label: '完整信息', color: 'bg-red-100 text-red-700' },
}

function parsePayload(payload) {
  if (typeof payload === 'string') {
    try { return JSON.parse(payload) } catch { return {} }
  }
  return payload || {}
}

export default function CaseImagingCard({ payload, onViewCase, onOpenDesktop, onQuoteToPost, onGenerateAI }) {
  const data = parsePayload(payload)
  if (!data.title) return <div className="text-xs text-gray-400">[无效的病例卡片]</div>

  const badge = PRIVACY_BADGES[data.privacyMode] || PRIVACY_BADGES.anonymous
  const summary = data.summary || {}

  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden max-w-[320px] shadow-sm">
      {/* Cover image */}
      {data.coverUrl && (
        <div className="relative aspect-video bg-gray-100 dark:bg-gray-900 overflow-hidden">
          <img src={data.coverUrl} alt={data.title} className="w-full h-full object-cover" loading="lazy" />
          {/* Modality badge */}
          <span className="absolute top-2 left-2 px-2 py-0.5 bg-black/50 text-white text-[10px] rounded-full font-medium">
            {summary.modality || 'CBCT'}
          </span>
          {/* Privacy badge */}
          <span className={`absolute top-2 right-2 px-2 py-0.5 text-[10px] rounded-full font-medium ${badge.color}`}>
            {badge.label}
          </span>
        </div>
      )}

      <div className="p-3">
        {/* Title */}
        <h4 className="font-semibold text-sm text-gray-900 dark:text-gray-100 mb-2">{data.title}</h4>

        {/* Summary */}
        <div className="space-y-1 mb-3">
          {summary.studyDate && (
            <div className="flex items-center gap-1 text-[11px] text-gray-500">
              <span>📅</span><span>{summary.studyDate}</span>
            </div>
          )}
          {summary.nerveCanalMarked && (
            <div className="flex items-center gap-1 text-[11px] text-amber-600">
              <span>🦷</span><span>神经管已标记</span>
            </div>
          )}
          {summary.measurements?.slice(0, 3).map((m, i) => (
            <div key={i} className="flex items-center gap-1 text-[11px] text-gray-600 dark:text-gray-400">
              <span>📏</span>
              <span>{m.label || '测量'}: {m.value} {m.unit}</span>
            </div>
          ))}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap gap-1.5">
          {onViewCase && (
            <button onClick={() => onViewCase(data)} className="px-2.5 py-1 bg-blue-50 dark:bg-blue-900/30 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-blue-700 dark:text-blue-300 text-[11px] rounded-md font-medium transition-colors">
              查看病例
            </button>
          )}
          {onOpenDesktop && (
            <button onClick={() => onOpenDesktop(data)} className="px-2.5 py-1 bg-purple-50 dark:bg-purple-900/30 hover:bg-purple-100 dark:hover:bg-purple-900/50 text-purple-700 dark:text-purple-300 text-[11px] rounded-md font-medium transition-colors">
              打开桌面端
            </button>
          )}
          {onQuoteToPost && (
            <button onClick={() => onQuoteToPost(data)} className="px-2.5 py-1 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300 text-[11px] rounded-md font-medium transition-colors">
              引用到帖子
            </button>
          )}
          {onGenerateAI && (
            <button onClick={() => onGenerateAI(data)} className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-900/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 text-[11px] rounded-md font-medium transition-colors">
              AI 生成
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
