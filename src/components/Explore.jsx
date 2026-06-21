import { memo, useState, useEffect } from 'react'
import { useAuth } from '../context/AuthContext.jsx'

function Explore({ onSearch, feed, onHashtagClick, trendingTopics = [] }) {
  const { apiCall } = useAuth()
  const [suggestions, setSuggestions] = useState([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!apiCall) return
    setLoading(true)
    apiCall('/api/users/suggestions')
      .then(data => setSuggestions(Array.isArray(data?.suggestions) ? data.suggestions : (Array.isArray(data) ? data : [])))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [apiCall])

  // Real trending topics from feed hashtags (not fake hardcoded data)
  const topics = trendingTopics

  return (
    <div>
      <header className="sticky top-0 z-10 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-800 px-4 py-3">
        <div className="relative">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            placeholder="搜索"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onSearch?.(e.target.value)
                e.target.value = ''
              }
            }}
            className="w-full bg-gray-100 dark:bg-gray-800 dark:text-gray-200 dark:placeholder-gray-500 rounded-full py-2.5 pl-10 pr-4 text-sm outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-1 focus:ring-blue-500 transition-all"
          />
        </div>
      </header>

      {/* Trending topics — from real data */}
      <div className="bg-gray-50 dark:bg-gray-900 rounded-2xl m-4">
        <h2 className="font-extrabold text-xl px-4 py-3 dark:text-white">热门话题</h2>
        {topics.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm text-gray-400 dark:text-gray-500">
            发布带 #话题 的动态来上热门
          </div>
        ) : (
          topics.slice(0, 10).map((t, i) => (
            <button
              key={t.hashtag}
              onClick={() => onHashtagClick?.(t.hashtag)}
              className="w-full text-left px-4 py-3 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
            >
              <div className="text-xs text-gray-500 dark:text-gray-400">
                {i < 3 ? '🔥 ' : ''}热门话题
              </div>
              <div className="font-bold text-sm text-blue-600 dark:text-blue-400">{t.hashtag}</div>
              <div className="text-xs text-gray-500 dark:text-gray-400">
                {t.count} 条动态
              </div>
            </button>
          ))
        )}
      </div>

      {/* Suggested users — from server */}
      <div className="bg-gray-50 dark:bg-gray-900 rounded-2xl m-4">
        <h2 className="font-extrabold text-xl px-4 py-3 dark:text-white">推荐关注</h2>
        {loading ? (
          <div className="px-4 py-6 text-center text-sm text-gray-400">加载中...</div>
        ) : suggestions.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm text-gray-400 dark:text-gray-500">暂无推荐</div>
        ) : (
          suggestions.slice(0, 5).map((u) => {
            const displayName = u.name || u.display_name || u.username || '?'
            const username = u.username || (u.handle || '').replace('@', '') || '?'
            const avatarText = displayName.charAt(0).toUpperCase()
            return (
              <div key={u.id || username} className="flex items-center gap-3 px-4 py-3 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors">
                {u.avatar ? (
                  <img src={u.avatar} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white text-sm font-bold shrink-0">
                    {avatarText}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="font-bold text-sm text-gray-900 dark:text-gray-100 truncate">{displayName}</div>
                  <div className="text-sm text-gray-500 dark:text-gray-400 truncate">@{username}</div>
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

export default memo(Explore)
