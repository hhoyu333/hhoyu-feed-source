import { memo, useState, useEffect } from 'react'
import { useAuth } from '../context/AuthContext.jsx'

function Trending({ following, onFollow, searchQuery, onSearchChange, onSearch, feed, onHashtagClick, onLogin }) {
  const { user, apiCall } = useAuth()
  const [suggestions, setSuggestions] = useState([])
  const [loading, setLoading] = useState(false)
  const [showDownload, setShowDownload] = useState(false)

  useEffect(() => {
    if (!apiCall) return
    setLoading(true)
    apiCall('/api/users/suggestions')
      .then(data => setSuggestions(Array.isArray(data?.suggestions) ? data.suggestions : (Array.isArray(data) ? data : [])))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [apiCall])

  const visibleSuggestions = suggestions.slice(0, 5)

  return (
    <>
      <aside className="hidden lg:block lg:w-60 xl:w-72 2xl:w-80 sticky top-0 h-screen overflow-hidden bg-white dark:bg-black transition-[width] duration-200">
      <div className="flex flex-col h-full">
        {/* Search box */}
        <div className="shrink-0 px-2 xl:px-3 pt-4 pb-2">
          <div className="relative">
            <svg className="absolute left-2.5 xl:left-3 top-1/2 -translate-y-1/2 w-4 xl:w-5 h-4 xl:h-5 text-gray-400 dark:text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => { onSearchChange(e.target.value); onSearch() }}
              placeholder="搜索信息流…"
              className="w-full bg-gray-100 dark:bg-gray-800 dark:text-gray-200 dark:placeholder-gray-500 rounded-full py-2 xl:py-2.5 pl-8 xl:pl-10 pr-3 xl:pr-4 text-xs xl:text-sm outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-1 focus:ring-blue-500 transition-all"
            />
          </div>
        </div>

        {/* Content area */}
        <div className="flex-1 min-h-0 flex flex-col px-2 xl:px-3 pb-4">

          {/* AI Workbench */}
          <div className="flex-[4] min-h-0 mb-2">
            <div className="bg-gradient-to-br from-blue-50 to-purple-50 dark:from-blue-950/30 dark:to-purple-950/30 rounded-2xl overflow-hidden flex flex-col h-full border border-blue-100 dark:border-blue-900/50">
              <h2 className="shrink-0 font-extrabold text-lg xl:text-xl px-3 xl:px-4 py-2.5 xl:py-3 border-b border-blue-100 dark:border-blue-900/50 dark:text-white flex items-center gap-2">
                <span>🤖 AI 工作台</span>
              </h2>
              <div className="flex-1 flex flex-col gap-2 p-3 xl:p-4 overflow-y-auto">
                <p className="text-xs xl:text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
                  AI 辅助诊疗 · 智能整理病历 · 一键生成内容
                </p>

                <a href={user ? "/medical-records/ai" : "#"}
                  onClick={!user ? (e) => { e.preventDefault(); onLogin?.() } : undefined}
                  className="flex items-center gap-3 rounded-xl bg-white/80 dark:bg-gray-900/80 px-3 xl:px-4 py-2.5 xl:py-3 text-xs xl:text-sm font-semibold text-gray-800 dark:text-gray-100 shadow-sm hover:shadow-md transition-shadow border border-blue-200/50 dark:border-gray-700">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100 text-sm dark:bg-blue-900/50">📋</span>
                  <span className="flex-1">AI 电子病历</span>
                  <span className="text-gray-400">→</span>
                </a>

                <a href={user ? "/ai/case-organize" : "#"}
                  onClick={!user ? (e) => { e.preventDefault(); onLogin?.() } : undefined}
                  className="flex items-center gap-3 rounded-xl bg-white/80 dark:bg-gray-900/80 px-3 xl:px-4 py-2.5 xl:py-3 text-xs xl:text-sm font-semibold text-gray-800 dark:text-gray-100 shadow-sm hover:shadow-md transition-shadow border border-purple-200/50 dark:border-gray-700">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-purple-100 text-sm dark:bg-purple-900/50">📂</span>
                  <span className="flex-1">AI 病例整理</span>
                  <span className="text-gray-400">→</span>
                </a>
              </div>
            </div>
          </div>

          {/* Download Desktop Client — prominent card */}
          <button onClick={() => setShowDownload(true)}
            className="shrink-0 mb-2 rounded-2xl bg-gradient-to-br from-blue-500 to-purple-600 dark:from-blue-700 dark:to-purple-800 shadow-lg hover:shadow-xl transition-all hover:scale-[1.02] active:scale-[0.98] w-full overflow-hidden text-left group">
            <div className="px-4 xl:px-5 py-4">
              <div className="flex items-center justify-between mb-3">
                <span className="text-2xl">💻</span>
                <span className="text-white/70 text-xs font-medium bg-white/20 rounded-full px-2.5 py-0.5">免费下载</span>
              </div>
              <p className="text-sm xl:text-base font-extrabold text-white leading-tight">
                想拥有完整体验？
              </p>
              <p className="text-xs xl:text-sm text-white/80 mt-1 leading-relaxed">
                下载 HHOYU 桌面客户端，解锁本地 CBCT 影像处理
              </p>
              <div className="mt-3 flex items-center gap-1.5">
                <span className="text-[10px] text-white/60">macOS</span>
                <span className="w-1 h-1 rounded-full bg-white/30" />
                <span className="text-[10px] text-white/60">Windows</span>
                <span className="ml-auto inline-flex items-center justify-center w-7 h-7 rounded-full bg-white/20 group-hover:bg-white/30 transition-colors">
                  <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" />
                  </svg>
                </span>
              </div>
            </div>
          </button>

          {/* Who to follow */}
          <div className="flex-[4] min-h-0">
            <div className="bg-gray-50 dark:bg-gray-900 rounded-2xl overflow-hidden flex flex-col h-full">
              <h2 className="shrink-0 font-extrabold text-lg xl:text-xl px-3 xl:px-4 py-2.5 xl:py-3 border-b border-gray-100 dark:border-gray-800 dark:text-white">
                推荐关注
              </h2>
              <div className="overflow-y-auto overscroll-contain flex-1">
                {loading ? (
                  <div className="px-3 xl:px-4 py-6 text-center text-xs xl:text-sm text-gray-400">加载中...</div>
                ) : visibleSuggestions.length === 0 ? (
                  <div className="px-3 xl:px-4 py-6 text-center text-xs xl:text-sm text-gray-400">暂无推荐</div>
                ) : (
                  visibleSuggestions.map((u, i) => {
                    const uid = u.id || ('u' + u.id)
                    const isFollowed = following.has(uid)
                    const displayName = u.name || u.display_name || u.username || '?'
                    const username = u.username || (u.handle || '').replace('@', '') || '?'
                    const avatarText = displayName.charAt(0).toUpperCase()
                    return (
                      <div key={uid} className="flex items-center justify-between px-3 xl:px-4 py-2.5 xl:py-3 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors">
                        <div className="flex items-center gap-2.5 xl:gap-3 min-w-0">
                          {u.avatar ? (
                            <img src={u.avatar} alt="" className="w-9 h-9 xl:w-10 xl:h-10 rounded-full object-cover shrink-0" />
                          ) : (
                            <div className="w-9 h-9 xl:w-10 xl:h-10 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white text-xs xl:text-sm font-bold shrink-0">
                              {avatarText}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-bold text-xs xl:text-sm text-gray-900 dark:text-gray-100 truncate">{displayName}</div>
                            <div className="text-xs xl:text-sm text-gray-500 dark:text-gray-400 truncate">@{username}</div>
                          </div>
                        </div>
                        <button
                          onClick={() => { if (!user) { onLogin?.(); return }; onFollow(uid) }}
                          className={`text-xs xl:text-sm font-bold rounded-full px-3 xl:px-4 py-1.5 transition-colors shrink-0 ${
                            isFollowed
                              ? 'bg-white dark:bg-gray-800 text-black dark:text-gray-200 border border-gray-300 dark:border-gray-600 hover:border-red-300 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20'
                              : 'bg-black dark:bg-white text-white dark:text-black hover:bg-gray-800 dark:hover:bg-gray-200'
                          }`}
                        >
                          {isFollowed ? '已关注' : '关注'}
                        </button>
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </aside>

      {/* ── Download Modal ── */}
      {showDownload && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setShowDownload(false)}>
          <div className="w-full max-w-2xl mx-4 rounded-2xl bg-white dark:bg-gray-900 shadow-2xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>

            {/* Header */}
            <div className="sticky top-0 z-10 bg-white dark:bg-gray-900 rounded-t-2xl border-b border-gray-100 dark:border-gray-800 px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-2xl">💻</span>
                <div>
                  <h2 className="text-lg font-extrabold text-gray-900 dark:text-white">HHOYU 桌面客户端</h2>
                  <p className="text-xs text-gray-500 dark:text-gray-400">本地 CBCT 影像处理 + AI 创作，数据更安全</p>
                </div>
              </div>
              <button onClick={() => setShowDownload(false)} className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 text-lg">✕</button>
            </div>

            {!user ? (
              <div className="text-center py-10 px-6">
                <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">请先登录或注册后再下载桌面客户端</p>
                <button onClick={() => { setShowDownload(false); onLogin?.() }}
                  className="bg-blue-500 hover:bg-blue-600 text-white font-bold text-sm rounded-full px-8 py-2.5 transition-colors">
                  登录 / 注册
                </button>
              </div>
            ) : (
              <>
                {/* Two download cards side by side */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-6">

                  {/* macOS Card */}
                  <div className="rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden bg-gradient-to-b from-gray-50 to-white dark:from-gray-800 dark:to-gray-900">
                    <div className="px-5 pt-5 pb-3 flex items-center gap-3">
                      <span className="text-3xl">🍎</span>
                      <div>
                        <h3 className="font-extrabold text-sm text-gray-900 dark:text-white">macOS 版</h3>
                        <p className="text-xs text-gray-500 dark:text-gray-400">Apple Silicon · M1/M2/M3/M4</p>
                      </div>
                    </div>
                    <div className="px-5 pb-2">
                      <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 px-3 py-2.5 text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
                        <p className="font-bold text-amber-800 dark:text-amber-200 mb-1">⚠️ 安装提示</p>
                        <p>首次打开提示「无法验证开发者」：<strong>系统设置 → 隐私与安全性 → 仍要打开</strong></p>
                        <p className="mt-1">或终端执行：<code className="text-[10px] bg-amber-100 dark:bg-amber-900/50 px-1 rounded">xattr -cr /Applications/HHOYU\ Dental\ Imaging.app</code></p>
                      </div>
                    </div>
                    <div className="px-5 pb-5 pt-2">
                      <a href="/downloads/HHOYU-Dental-Imaging-mac-arm64.dmg"
                        className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-blue-500 hover:bg-blue-600 text-white text-sm font-bold transition-colors">
                        <span>⬇</span> 下载 macOS 版
                      </a>
                    </div>
                  </div>

                  {/* Windows Card */}
                  <div className="rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden bg-gradient-to-b from-gray-50 to-white dark:from-gray-800 dark:to-gray-900">
                    <div className="px-5 pt-5 pb-3 flex items-center gap-3">
                      <span className="text-3xl">🪟</span>
                      <div>
                        <h3 className="font-extrabold text-sm text-gray-900 dark:text-white">Windows 版</h3>
                        <p className="text-xs text-gray-500 dark:text-gray-400">x64 · Windows 10+</p>
                      </div>
                    </div>
                    <div className="px-5 pb-2">
                      <div className="rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/50 px-3 py-2.5 text-[11px] text-blue-700 dark:text-blue-300 leading-relaxed">
                        <p className="font-bold text-blue-800 dark:text-blue-200 mb-1">📌 说明</p>
                        <p>浏览器端只保留入口提示，不接收 CBCT / DICOM 原始文件。请下载客户端，在本机完成解析、MPR、3D 查看、全景/植入和沟通截图。</p>
                        <p className="mt-1.5">当前为 Windows 测试版。首次安装可能显示「未知发布者」提示，请仅从 HHOYU 官网下载。</p>
                      </div>
                    </div>
                    <div className="px-5 pb-5 pt-2">
                      <a href="/downloads/HHOYU-Dental-Imaging-win-x64.exe"
                        className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-blue-500 hover:bg-blue-600 text-white text-sm font-bold transition-colors">
                        <span>⬇</span> 下载 Windows 桌面客户端 Beta
                      </a>
                    </div>
                  </div>

                </div>

                {/* Footer disclaimer */}
                <div className="px-6 pb-5 pt-1 border-t border-gray-100 dark:border-gray-800 text-center">
                  <p className="text-[11px] text-gray-400 dark:text-gray-500">
                    仅用于辅助展示与交流，不替代医生诊断。原始 DICOM 影像仅在桌面客户端本地处理，不上传云端。
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}

export default memo(Trending)
