import { memo, useState, useEffect, useLayoutEffect } from 'react'
import { useAuth } from '../context/AuthContext.jsx'

function RightSidebarDrawer({ open, onClose, feed, following, onFollow, onHashtagClick, apiCall, onLogin }) {
  const { user } = useAuth()
  const [suggestions, setSuggestions] = useState([])
  const [loading, setLoading] = useState(false)

  useLayoutEffect(() => {
    if (open) {
      const original = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      return () => { document.body.style.overflow = original }
    }
  }, [open])

  useEffect(() => {
    if (!open || !apiCall) return
    setLoading(true)
    apiCall('/api/users/suggestions')
      .then(data => setSuggestions(data?.suggestions || data || []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [open, apiCall])

  return (
    <>
      {open && (
        <div className="lg:hidden fixed inset-0 z-40 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      )}
      <div className={`lg:hidden fixed top-0 right-0 z-50 h-full w-[88vw] max-w-[360px] bg-white dark:bg-gray-900 shadow-2xl transform transition-transform duration-300 ease-in-out ${
        open ? 'translate-x-0' : 'translate-x-full'
      }`}>
        <div className="sticky top-0 z-10 bg-white/90 dark:bg-gray-900/90 backdrop-blur-md border-b border-gray-200 dark:border-gray-700 px-4 py-3 flex items-center justify-between">
          <h2 className="font-extrabold text-base dark:text-white">🤖 AI 工作台</h2>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex flex-col h-full">
          {/* Top: AI tools */}
          <div className="p-4 space-y-3">
            <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
              AI 辅助诊疗 · 智能整理病历 · 一键生成内容
            </p>
            <AiEntry href={user ? "/medical-records/ai" : "#"} icon="📋" title="AI 电子病历" desc="AI 生成结构化病历 + 整理"
              onClick={!user ? (e) => { e.preventDefault(); onLogin?.() } : undefined} />
            <div className="rounded-xl bg-gradient-to-br from-blue-50 to-purple-50 dark:from-blue-950/20 dark:to-purple-950/20 p-4 text-center border border-blue-100 dark:border-blue-900/50">
              <p className="text-xs text-gray-500">🎤 移动端支持语音输入</p>
            </div>
          </div>

          {/* Spacer - pushes recommendations to bottom */}
          <div className="flex-1" />

          {/* Bottom: Recommendations */}
          <div className="p-4 border-t border-gray-100 dark:border-gray-800">
            <h3 className="text-xs font-bold text-gray-500 mb-3 px-1">推荐关注</h3>
            {loading ? (
              <p className="text-xs text-gray-400 px-1">加载中...</p>
            ) : suggestions.length === 0 ? (
              <p className="text-xs text-gray-400 px-1">暂无推荐</p>
            ) : (
              <div className="space-y-1">
                {suggestions.slice(0, 5).map(u => {
                  const uid = u.id || u.user_id
                  const username = u.username || u.name || ''
                  const display = u.display_name || u.nickname || username
                  const followed = following?.has(uid) || u.is_followed
                  return (
                    <div key={uid} className="flex items-center justify-between rounded-xl px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-800">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white text-xs font-bold shrink-0">
                          {display.charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold truncate">{display}</p>
                          <p className="text-xs text-gray-500 truncate">@{username}</p>
                        </div>
                      </div>
                      <button onClick={() => { if (!user) { onLogin?.(); return }; onFollow?.(uid, followed) }}
                        className={`shrink-0 text-xs font-bold rounded-full px-3 py-1 transition-colors ${
                          followed ? 'bg-gray-100 text-gray-500 hover:bg-red-50 hover:text-red-500' : 'bg-blue-600 text-white hover:bg-blue-700'
                        }`}>
                        {followed ? '已关注' : '关注'}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  )
}

function AiEntry({ href, icon, title, desc, onClick }) {
  return (
    <a href={href}
      onClick={onClick}
      className="flex items-center gap-3 rounded-xl bg-white dark:bg-gray-950 p-3 shadow-sm border border-gray-100 dark:border-gray-800 hover:shadow-md transition-shadow">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-blue-600 text-white text-lg`}>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold">{title}</p>
        <p className="text-xs text-gray-500">{desc}</p>
      </div>
      <span className="text-gray-400 text-sm">→</span>
    </a>
  )
}

export default memo(RightSidebarDrawer)
