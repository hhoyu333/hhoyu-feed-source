import { useState, useEffect, useMemo } from 'react'
import { useAuth } from '../context/AuthContext.jsx'

const TYPE_LABELS = { '全职': '💼 全职', '兼职': '⏳ 兼职', '实习': '🎓 实习', '远程': '🏠 远程' }

export default function JobsPage({ admin }) {
  const { user, apiCall, isRole } = useAuth()
  const [jobs, setJobs] = useState([])
  const [talents, setTalents] = useState([])
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState(admin ? 'jobs' : 'national')
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [selected, setSelected] = useState(null)
  const [showPost, setShowPost] = useState(false)
  const [postForm, setPostForm] = useState({ title: '', company: '', location: '', salary: '', type: '全职', description: '', requirements: '', contact: '' })
  const [applyMsg, setApplyMsg] = useState('')
  const [msg, setMsg] = useState('')

  const loadData = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (search) params.set('search', search)
      if (typeFilter) params.set('type', typeFilter)
      const [jRes, tRes] = await Promise.all([
        apiCall(`/api/jobs?${params}`),
        admin ? apiCall('/api/talents') : Promise.resolve({ talents: [] }),
      ])
      setJobs(jRes.jobs || [])
      setTalents(tRes.talents || [])
    } catch (e) { console.error(e) }
    finally { setLoading(false) }
  }

  useEffect(() => { loadData() }, [search, typeFilter])

  const handlePost = async (e) => {
    e.preventDefault()
    try {
      await apiCall('/api/jobs', { method: 'POST', body: JSON.stringify(postForm) })
      setShowPost(false)
      setPostForm({ title: '', company: '', location: '', salary: '', type: '全职', description: '', requirements: '', contact: '' })
      setMsg('职位发布成功！')
      loadData()
    } catch (e) { setMsg(e.message) }
  }

  const handleApply = async () => {
    try {
      await apiCall(`/api/jobs/${selected.id}/apply`, { method: 'POST', body: JSON.stringify({ message: applyMsg }) })
      setMsg('申请成功！')
      setApplyMsg('')
    } catch (e) { setMsg(e.message) }
  }

  // ── Tab configs ──
  const tabs = admin
    ? [['jobs', '招聘'], ['talents', '求职']]
    : [['national', '全国'], ['local', '本地']]

  const currentIsJobTab = tab === 'jobs' || tab === 'national'
  // Filter for local vs national
  const filteredData = useMemo(() => {
    if (admin) return jobs
    if (tab === 'national') return jobs
    const p = (user?.province || '').trim()
    if (!p) return jobs
    return jobs.filter(j => (j.location || '').includes(p))
  }, [jobs, tab, user?.province, admin])

  return (
    <div>
      {/* ── Header (same structure as homepage Header) ── */}
      <header className="sticky top-0 z-10 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-700">
        <div className="px-4 py-3 flex items-center justify-between">
          <h1 className="text-xl font-bold dark:text-white">{admin ? '求职招聘' : '求职信息'}</h1>
          {isRole('city') && (
            <div className="flex items-center gap-2">
              <button onClick={() => setShowPost(true)} className="bg-blue-500 hover:bg-blue-600 text-white font-bold text-sm rounded-full px-4 py-2 transition-colors">
                + 发布职位
              </button>
            </div>
          )}
        </div>
        {/* ── Tabs (same style as 推荐/关注) ── */}
        <div className="flex">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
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

      {/* Search */}
      <div className="px-4 py-3 flex gap-2">
        <input type="text" value={search} onChange={e => setSearch(e.target.value)}
          placeholder="搜索职位..." className="flex-1 px-3 py-2 bg-gray-100 dark:bg-gray-700 dark:text-white rounded-full text-sm outline-none focus:ring-1 focus:ring-blue-500" />
        <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)}
          className="px-3 py-2 bg-gray-100 dark:bg-gray-700 dark:text-white rounded-full text-sm outline-none">
          <option value="">全部类型</option>
          <option value="全职">全职</option><option value="兼职">兼职</option>
          <option value="实习">实习</option><option value="远程">远程</option>
        </select>
      </div>

      {msg && <div className="mx-4 mb-2 px-3 py-2 bg-green-50 text-green-700 text-sm rounded-lg">{msg} <button onClick={() => setMsg('')} className="float-right">✕</button></div>}

      {/* ── Content Area ── */}
      {loading ? (
        <div className="text-center py-12 text-gray-400 dark:text-gray-500">加载中...</div>
      ) : admin && tab === 'talents' ? (
        talents.length === 0 ? (
          <div className="text-center py-12 text-gray-400 dark:text-gray-500">暂无求职信息</div>
        ) : (
          <div>
            {talents.map(t => (
              <div key={t.id} className="px-4 py-4 border-b border-gray-100 dark:border-gray-800">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white text-sm font-bold shrink-0">
                    {(t.display_name || 'U').charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between">
                      <div>
                        <h3 className="font-bold text-gray-900 dark:text-white">{t.display_name}</h3>
                        <p className="text-xs text-gray-500 dark:text-gray-400">{[t.province, t.city].filter(Boolean).join(' · ') || '未设置'}</p>
                      </div>
                      {t.job_type && <span className="text-xs bg-green-50 dark:bg-green-900/30 text-green-600 dark:text-green-400 px-2 py-0.5 rounded-full shrink-0">{t.job_type}</span>}
                    </div>
                    <p className="text-sm text-gray-700 dark:text-gray-300 mt-1">{t.job_title}</p>
                    {t.skills && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {t.skills.split(/[,，]/).slice(0, 4).map((s, i) => (
                          <span key={i} className="text-[10px] bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 px-1.5 py-0.5 rounded-full">{s.trim()}</span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        /* ── Job List ── */
        filteredData.length === 0 ? (
          <div className="text-center py-12 text-gray-400 dark:text-gray-500">{tab === 'local' ? '暂无本地职位' : '暂无职位'}</div>
        ) : (
          <div>
            {filteredData.map(job => (
              <div key={job.id} onClick={() => setSelected(job)}
                className="px-4 py-4 border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/50 cursor-pointer transition-colors">
                <div className="flex justify-between items-start">
                  <div>
                    <h3 className="font-bold text-gray-900 dark:text-white">{job.title}</h3>
                    <p className="text-sm text-gray-600 dark:text-gray-400 mt-0.5">{job.company} · {job.location}</p>
                  </div>
                  <span className="text-xs bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 px-2 py-0.5 rounded-full shrink-0">{TYPE_LABELS[job.type] || job.type}</span>
                </div>
                <p className="text-sm font-medium text-red-500 mt-1">{job.salary}</p>
              </div>
            ))}
          </div>
        )
      )}

      {/* Detail modal */}
      {selected && (
        <div className="fixed inset-0 z-40 flex items-start justify-center pt-[8vh]" onClick={e => { if (e.target === e.currentTarget) setSelected(null) }}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
          <div className="relative bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-lg p-6 max-h-[80vh] overflow-y-auto animate-fadeIn">
            <button onClick={() => setSelected(null)} className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400">✕</button>
            <h2 className="text-xl font-bold dark:text-white">{selected.title}</h2>
            <p className="text-gray-600 dark:text-gray-400 mt-1">{selected.company} · {selected.location}</p>
            <p className="text-lg font-bold text-red-500 mt-2">{selected.salary}</p>
            <span className="inline-block mt-2 text-xs bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 px-2 py-0.5 rounded-full">{TYPE_LABELS[selected.type] || selected.type}</span>
            <div className="mt-4"><h4 className="font-bold text-sm text-gray-700 dark:text-gray-300">职位描述</h4>
              <p className="text-sm text-gray-600 dark:text-gray-400 mt-1 whitespace-pre-wrap">{selected.description}</p></div>
            <div className="mt-3"><h4 className="font-bold text-sm text-gray-700 dark:text-gray-300">任职要求</h4>
              <p className="text-sm text-gray-600 dark:text-gray-400 mt-1 whitespace-pre-wrap">{selected.requirements}</p></div>
            {user && !admin && (
              <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700">
                <textarea value={applyMsg} onChange={e => setApplyMsg(e.target.value)} placeholder="写一段申请留言..." rows={2}
                  className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500 resize-none" />
                <button onClick={handleApply} className="mt-2 w-full py-2 bg-blue-500 hover:bg-blue-600 text-white font-bold rounded-full transition-colors">申请职位</button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Post job modal */}
      {showPost && (
        <div className="fixed inset-0 z-40 flex items-start justify-center pt-[8vh]" onClick={e => { if (e.target === e.currentTarget) setShowPost(false) }}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
          <div className="relative bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-lg p-6 animate-fadeIn">
            <button onClick={() => setShowPost(false)} className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400">✕</button>
            <h2 className="text-xl font-bold dark:text-white mb-4">发布职位</h2>
            <form onSubmit={handlePost} className="space-y-3">
              <input required value={postForm.title} onChange={e => setPostForm(p => ({ ...p, title: e.target.value }))} placeholder="职位名称 *" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
              <input required value={postForm.company} onChange={e => setPostForm(p => ({ ...p, company: e.target.value }))} placeholder="公司名称 *" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
              <div className="flex gap-2">
                <input value={postForm.location} onChange={e => setPostForm(p => ({ ...p, location: e.target.value }))} placeholder="地点" className="flex-1 px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
                <input value={postForm.salary} onChange={e => setPostForm(p => ({ ...p, salary: e.target.value }))} placeholder="薪资" className="flex-1 px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
              </div>
              <select value={postForm.type} onChange={e => setPostForm(p => ({ ...p, type: e.target.value }))} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none">
                <option value="全职">全职</option><option value="兼职">兼职</option><option value="实习">实习</option><option value="远程">远程</option>
              </select>
              <textarea value={postForm.description} onChange={e => setPostForm(p => ({ ...p, description: e.target.value }))} placeholder="职位描述" rows={3} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500 resize-none" />
              <textarea value={postForm.requirements} onChange={e => setPostForm(p => ({ ...p, requirements: e.target.value }))} placeholder="任职要求" rows={3} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500 resize-none" />
              <button type="submit" className="w-full py-2.5 bg-blue-500 hover:bg-blue-600 text-white font-bold rounded-full transition-colors">发布</button>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
