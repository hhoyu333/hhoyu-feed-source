import { useState, useEffect, useMemo } from 'react'
import { useAuth } from '../context/AuthContext.jsx'

export default function TalentPage() {
  const { user, apiCall } = useAuth()
  const [talents, setTalents] = useState([])
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState('national')
  const [selected, setSelected] = useState(null)
  const [search, setSearch] = useState('')

  const loadTalents = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (search) params.set('search', search)
      const data = await apiCall(`/api/talents?${params}`)
      setTalents(data.talents || [])
    } catch (e) { console.error(e) }
    finally { setLoading(false) }
  }

  useEffect(() => { loadTalents() }, [search])

  const filtered = useMemo(() => {
    if (tab === 'national') return talents
    const p = (user?.province || '').trim()
    if (!p) return talents
    return talents.filter(t => (t.province || '').includes(p))
  }, [talents, tab, user?.province])

  return (
    <div>
      {/* Header — same structure as homepage */}
      <header className="sticky top-0 z-10 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-700">
        <div className="px-4 py-3">
          <h1 className="text-xl font-bold dark:text-white">人才库</h1>
        </div>
        {/* Tabs — same style as 推荐/关注 */}
        <div className="flex">
          {[['national', '全国'], ['local', '本地']].map(([key, label]) => (
            <button key={key} onClick={() => setTab(key)}
              className={`flex-1 py-3 text-sm font-semibold text-center relative transition-colors ${
                tab === key ? 'text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
              }`}
            >
              {label}
              {tab === key && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-14 h-1 bg-blue-500 rounded-full" />
              )}
            </button>
          ))}
        </div>
      </header>

      <div className="px-4 py-3">
        <input type="text" value={search} onChange={e => setSearch(e.target.value)}
          placeholder="搜索人才..." className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-700 dark:text-white rounded-full text-sm outline-none focus:ring-1 focus:ring-blue-500" />
      </div>

      {loading ? (
        <div className="text-center py-12 text-gray-400 dark:text-gray-500">加载中...</div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-12 text-gray-400 dark:text-gray-500">{tab === 'local' ? '暂无本地人才' : '暂无人才信息'}</div>
      ) : (
        <div>
          {filtered.map(talent => (
            <div key={talent.id} onClick={() => setSelected(talent)}
              className="px-4 py-4 border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/50 cursor-pointer transition-colors">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white text-sm font-bold shrink-0">
                  {(talent.display_name || 'U').charAt(0).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex justify-between items-start">
                    <div>
                      <h3 className="font-bold text-gray-900 dark:text-white">{talent.display_name}</h3>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{[talent.province, talent.city].filter(Boolean).join(' · ') || '未设置地区'}</p>
                    </div>
                    {talent.job_type && <span className="text-xs bg-green-50 dark:bg-green-900/30 text-green-600 dark:text-green-400 px-2 py-0.5 rounded-full shrink-0">{talent.job_type}</span>}
                  </div>
                  {talent.job_title && <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mt-1">{talent.job_title}</p>}
                  {talent.skills && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {talent.skills.split(/[,，]/).slice(0, 4).map((s, i) => (
                        <span key={i} className="text-[10px] bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 px-1.5 py-0.5 rounded-full">{s.trim()}</span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-40 flex items-start justify-center pt-[8vh]" onClick={e => { if (e.target === e.currentTarget) setSelected(null) }}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
          <div className="relative bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-lg p-6 max-h-[80vh] overflow-y-auto animate-fadeIn">
            <button onClick={() => setSelected(null)} className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400">✕</button>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-14 h-14 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white text-xl font-bold shrink-0">
                {(selected.display_name || 'U').charAt(0).toUpperCase()}
              </div>
              <div><h2 className="text-xl font-bold dark:text-white">{selected.display_name}</h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">{[selected.province, selected.city].filter(Boolean).join(' · ') || '未设置地区'}</p></div>
            </div>
            {selected.job_title && (
              <div className="mb-3"><span className="text-xs bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 px-2 py-0.5 rounded-full">{selected.job_type || '全职'}</span>
                <p className="font-bold text-lg dark:text-white mt-1">{selected.job_title}</p>
                {selected.salary && <p className="text-red-500 font-medium">{selected.salary}</p>}</div>
            )}
            {selected.skills && (
              <div className="mb-3"><h4 className="font-bold text-sm text-gray-700 dark:text-gray-300 mb-1">专业技能</h4>
                <div className="flex flex-wrap gap-1">{selected.skills.split(/[,，]/).map((s, i) => (
                  <span key={i} className="text-xs bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 px-2 py-1 rounded-full">{s.trim()}</span>))}</div></div>
            )}
            {selected.experience && (
              <div className="mb-3"><h4 className="font-bold text-sm text-gray-700 dark:text-gray-300 mb-1">工作经历</h4>
                <p className="text-sm text-gray-600 dark:text-gray-400 whitespace-pre-wrap">{selected.experience}</p></div>
            )}
            {selected.education && (
              <div className="mb-3"><h4 className="font-bold text-sm text-gray-700 dark:text-gray-300 mb-1">教育背景</h4>
                <p className="text-sm text-gray-600 dark:text-gray-400 whitespace-pre-wrap">{selected.education}</p></div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
