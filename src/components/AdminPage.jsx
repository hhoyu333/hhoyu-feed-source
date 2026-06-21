import { useState, useEffect } from 'react'
import { useAuth } from '../context/AuthContext.jsx'
import AdminAnalytics from './AdminAnalytics.jsx'
import { useToast } from '../context/ToastContext.jsx'

const ROLE_OPTIONS = [
  { value: 'admin', label: '管理员', color: 'bg-red-500' },
  { value: 'provincial', label: '省级推广员', color: 'bg-purple-500' },
  { value: 'city', label: '市级推广员', color: 'bg-blue-500' },
  { value: 'user', label: '普通用户', color: 'bg-gray-400' },
]

const PERMISSION_MODULES = [
  { key: 'canPost', label: '发帖权限', desc: '允许发布图文动态', icon: '📝' },
  { key: 'canComment', label: '评论权限', desc: '允许评论和回复', icon: '💬' },
  { key: 'canDelete', label: '删帖权限', desc: '允许删除任意帖子', icon: '🗑️' },
  { key: 'canApply', label: '求职申请', desc: '允许申请职位', icon: '📩' },
  { key: 'canPostJob', label: '发布职位', desc: '允许发布招聘信息', icon: '💼' },
  { key: 'canManageUsers', label: '用户管理', desc: '允许管理下级用户', icon: '👥' },
  { key: 'canManageHashtags', label: '话题管理', desc: '允许编辑话题标签', icon: '#️' },
]

function timeRemaining(expiresAt) {
  if (!expiresAt) return null
  const now = new Date()
  const exp = new Date(expiresAt.replace(' ', 'T'))
  const diff = exp - now
  if (diff <= 0) return '已过期'
  const days = Math.floor(diff / 86400000)
  if (days > 365) return `${Math.floor(days / 30)} 个月`
  if (days > 30) return `${days} 天`
  const hours = Math.floor(diff / 3600000)
  if (days > 0) return `${days} 天 ${hours % 24} 小时`
  return `${hours} 小时`
}

export default function AdminPage({ onUserClick }) {
const { user, apiCall } = useAuth()
  const { toast, confirm } = useToast()
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState('')
  const [collapsedUsers, setCollapsedUsers] = useState(new Set())
  const [roleFilter, setRoleFilter] = useState(null)
  const [editingUser, setEditingUser] = useState(null)
  const [userSearch, setUserSearch] = useState('')
  const [hashtagInput, setHashtagInput] = useState('')
  const [hashtags, setHashtags] = useState(() => {
    try { return JSON.parse(localStorage.getItem('admin-hashtags') || '[]') }
    catch { return [] }
  })
  const [showHashtagSection, setShowHashtagSection] = useState(false)
  const [activeTab, setActiveTab] = useState('users')
  // 实名审核
  const [pendingVerifications, setPendingVerifications] = useState([])
  const [verificationLoading, setVerificationLoading] = useState(false)
  // 举报处理
  const [reports, setReports] = useState([])
  const [reportsLoading, setReportsLoading] = useState(false)
  const [reportFilter, setReportFilter] = useState('pending')
  // 敏感词管理
  const [sensitiveWords, setSensitiveWords] = useState([])
  const [newWord, setNewWord] = useState('')
  const [wordsLoading, setWordsLoading] = useState(false)
  // 审计日志
  const [auditLogs, setAuditLogs] = useState([])
  const [auditTotal, setAuditTotal] = useState(0)
  const [auditPage, setAuditPage] = useState(0)
  const [auditFilter, setAuditFilter] = useState('')
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditReview, setAuditReview] = useState(null)
  // 服务配置
  const [serviceConfig, setServiceConfig] = useState({})
  const [configLoading, setConfigLoading] = useState(false)
  const [configSaved, setConfigSaved] = useState(false)
  const [aiProviderConfig, setAiProviderConfig] = useState({})
  const [aiProviderStatus, setAiProviderStatus] = useState(null)
  const [aiConfigSaved, setAiConfigSaved] = useState(false)
  // 已验证用户列表
  const [phoneVerifiedUsers, setPhoneVerifiedUsers] = useState([])
  const [phoneVerifiedLoading, setPhoneVerifiedLoading] = useState(false)

  const saveHashtags = (newTags) => {
    setHashtags(newTags)
    localStorage.setItem('admin-hashtags', JSON.stringify(newTags))
    // Also update window for PostModal usage
    window.__hashtags = newTags
  }

  const addHashtag = () => {
    const tag = hashtagInput.trim()
    if (!tag || hashtags.includes(tag)) return
    saveHashtags([...hashtags, tag])
    setHashtagInput('')
  }

  const removeHashtag = (tag) => {
    saveHashtags(hashtags.filter(t => t !== tag))
  }

  // Persist to window for PostModal
  useEffect(() => {
    if (hashtags.length > 0) window.__hashtags = hashtags
  }, [hashtags])

  // Default collapse all
  useEffect(() => {
    if (users.length > 0) {
      setCollapsedUsers(new Set(users.map(u => u.id)))
    }
  }, [users.length])
  const [editForm, setEditForm] = useState({})

  const loadUsers = async () => {
    try {
      const data = await apiCall('/api/users')
      setUsers(data)
    } catch (e) { setMsg(e.message) }
    finally { setLoading(false) }
  }

  const loadVerifications = async () => {
    try {
      setVerificationLoading(true)
      const data = await apiCall('/api/verification/pending')
      setPendingVerifications(data)
    } catch (e) { setMsg(e.message) }
    finally { setVerificationLoading(false) }
  }

  const handleVerificationReview = async (userId, approved) => {
    try {
      await apiCall('/api/verification/review', {
        method: 'POST', body: JSON.stringify({ userId, approved })
      })
      setMsg(approved ? '已通过实名认证' : '已驳回实名认证')
      setTimeout(() => setMsg(''), 2000)
      loadVerifications()
    } catch (e) { setMsg(e.message) }
  }

  const loadReports = async (status) => {
    try {
      setReportsLoading(true)
      const data = await apiCall(`/api/reports?status=${status}`)
      setReports(data.reports || data)
    } catch (e) { setMsg(e.message) }
    finally { setReportsLoading(false) }
  }

  const handleReportAction = async (reportId, action) => {
    try {
      await apiCall(`/api/reports/${reportId}/handle`, {
        method: 'POST', body: JSON.stringify({ action })
      })
      const labels = { dismiss: '已忽略举报', delete_post: '已删除帖子', ban_user: '已封禁用户' }
      setMsg(labels[action] || '操作成功')
      setTimeout(() => setMsg(''), 2000)
      loadReports(reportFilter)
    } catch (e) { setMsg(e.message) }
  }

  useEffect(() => { loadUsers() }, [])

  useEffect(() => {
    if (activeTab === 'verification') loadVerifications()
  }, [activeTab])

  useEffect(() => {
    if (activeTab === 'reports') loadReports(reportFilter)
  }, [activeTab, reportFilter])

  const hierarchy = { admin: 4, provincial: 3, city: 2, user: 1 }
  const userLevel = hierarchy[user.role] || 0

  const canManage = (targetRole) => (hierarchy[targetRole] || 0) < userLevel

  const changeRole = async (userId, newRole) => {
    try {
      const res = await apiCall(`/api/users/${userId}/role`, {
        method: 'PUT', body: JSON.stringify({ role: newRole })
      })
      setUsers(prev => prev.map(u => u.id === userId ? {
        ...u, role: newRole,
        roleLabel: ROLE_OPTIONS.find(r => r.value === newRole)?.label || newRole,
        expires_at: res.expiresAt || null
      } : u))
      setMsg('角色更新成功')
      setTimeout(() => setMsg(''), 2000)
    } catch (e) { setMsg(e.message) }
  }

  const togglePermission = async (userId, key) => {
    try {
      const u = users.find(u => u.id === userId)
      const current = u?.permissions?.[key] ?? true
      const res = await apiCall(`/api/users/${userId}/permissions`, {
        method: 'PUT', body: JSON.stringify({ [key]: !current })
      })
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, permissions: res.permissions } : u))
    } catch (e) { setMsg(e.message) }
  }

  const openEdit = (u) => {
    setEditingUser(u.id)
    setEditForm({
      displayName: u.display_name || '',
      phone: u.phone || '',
      province: u.province || '',
      city: u.city || '',
      bio: u.bio || '',
    })
  }

  const saveEdit = async () => {
    try {
      await apiCall(`/api/users/${editingUser}`, { method: 'PUT', body: JSON.stringify(editForm) })
      setUsers(prev => prev.map(u => u.id === editingUser ? {
        ...u,
        display_name: editForm.displayName,
        phone: editForm.phone,
        province: editForm.province,
        city: editForm.city,
        bio: editForm.bio,
      } : u))
      setEditingUser(null)
      setMsg('用户信息已更新')
      setTimeout(() => setMsg(''), 2000)
    } catch (e) { setMsg(e.message) }
  }

  const deleteUser = async (userId, username) => {
    const ok = await confirm(`确定删除用户「${username}」吗？\n该操作不可撤销。`)
      if (!ok) return
    try {
      await apiCall(`/api/users/${userId}`, { method: 'DELETE' })
      setUsers(prev => prev.filter(u => u.id !== userId))
      setMsg(`已删除「${username}」`)
      setTimeout(() => setMsg(''), 2000)
    } catch (e) { setMsg(e.message) }
  }

  const resetPassword = async (userId, username) => {
    const ok = await confirm(`确定重置用户「${username}」的密码为 123456 吗？`)
    if (!ok) return
    try {
      const res = await apiCall(`/api/admin/users/${userId}/reset-password`, { method: 'POST' })
      setMsg(res.message || `密码已重置`)
      setTimeout(() => setMsg(''), 2000)
    } catch (e) { setMsg(e.message) }
  }

  // ── 敏感词管理 ──
  const loadSensitiveWords = async () => {
    setWordsLoading(true)
    try { const data = await apiCall('/api/admin/sensitive-words'); setSensitiveWords(data.words || []) }
    catch { /* 403 if not admin */ }
    finally { setWordsLoading(false) }
  }
  const addSensitiveWord = async () => {
    if (!newWord.trim()) return
    await apiCall('/api/admin/sensitive-words', { method: 'POST', body: JSON.stringify({ word: newWord.trim() }) })
    setNewWord('')
    loadSensitiveWords()
  }
  const removeSensitiveWord = async (word) => {
    await apiCall(`/api/admin/sensitive-words/${encodeURIComponent(word)}`, { method: 'DELETE' })
    loadSensitiveWords()
  }

  // ── 审计日志 ──
  const loadAuditLogs = async (page = 0) => {
    setAuditLoading(true)
    try {
      const params = new URLSearchParams({ limit: '50', offset: String(page * 50) })
      if (auditFilter) params.set('action', auditFilter)
      const data = await apiCall(`/api/admin/audit-logs?${params}`)
      setAuditLogs(data.logs || [])
      setAuditTotal(data.total || 0)
      setAuditPage(page)
    } catch { /* 403 */ }
    finally { setAuditLoading(false) }
  }

  const openAuditPost = async (log) => {
    setAuditReview({ log, loading: true, error: '', post: null })
    try {
      const data = await apiCall(`/api/admin/audit-logs/${log.id}/post`)
      setAuditReview({ ...data, loading: false, error: '' })
    } catch (e) {
      setAuditReview({ log, loading: false, error: e.message || '无法读取留存卡片', post: null })
    }
  }

  // ── 服务配置 ──
  const loadConfig = async () => {
    setConfigLoading(true)
    try { const data = await apiCall('/api/admin/config'); setServiceConfig(data) }
    catch { /* 403 */ }
    finally { setConfigLoading(false) }
  }
  const saveConfig = async () => {
    setConfigLoading(true)
    await apiCall('/api/admin/config', { method: 'POST', body: JSON.stringify(serviceConfig) })
    setConfigSaved(true); setTimeout(() => setConfigSaved(false), 2000)
    setConfigLoading(false)
  }

  const loadAIProviderConfig = async () => {
    try {
      const data = await apiCall('/api/admin/ai-provider-config')
      setAiProviderConfig(data.config || {})
      setAiProviderStatus(data.providers || null)
    } catch (e) { toast(e.message || '加载 AI 配置失败', 'error') }
  }

  const saveAIProviderConfig = async () => {
    try {
      const data = await apiCall('/api/admin/ai-provider-config', {
        method: 'PUT',
        body: JSON.stringify(aiProviderConfig),
      })
      setAiProviderConfig(data.config || {})
      setAiProviderStatus(data.providers || null)
      setAiConfigSaved(true)
      setTimeout(() => setAiConfigSaved(false), 2000)
      toast('AI Provider 配置已安全保存', 'success')
    } catch (e) { toast(e.message || '保存 AI 配置失败', 'error') }
  }

  const loadPhoneVerifiedUsers = async () => {
    setPhoneVerifiedLoading(true)
    try { const data = await apiCall('/api/admin/phone-verified-users'); setPhoneVerifiedUsers(data.users || []) }
    catch { /* 403 */ }
    finally { setPhoneVerifiedLoading(false) }
  }

  const stats = {
    total: users.length,
    active: users.filter(u => u.is_active).length,
    admins: users.filter(u => u.role === 'admin').length,
    provincials: users.filter(u => u.role === 'provincial').length,
    cities: users.filter(u => u.role === 'city').length,
    regulars: users.filter(u => u.role === 'user').length,
  }

  return (
    <div>
      <header className="sticky top-0 z-10 bg-white/80 dark:bg-black/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-800 px-4 py-3 flex items-center justify-between">
        <h1 className="text-xl font-bold dark:text-white">管理后台</h1>
        <span className="text-xs text-gray-400 dark:text-gray-500">{ROLE_OPTIONS.find(r => r.value === user.role)?.label}面板</span>
      </header>

      {/* Tab navigation */}
      <div className="px-4 pt-3 pb-2">
        <div className="flex bg-gray-100 dark:bg-gray-800 rounded-full p-1">
          <button
            onClick={() => setActiveTab('users')}
            className={`flex-1 py-2 text-sm font-bold rounded-full transition-all ${
              activeTab === 'users' ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
            }`}
          >
            用户管理
          </button>
          {(user.role === 'admin' || user.role === 'provincial' || user.role === 'city') && (
          <button
            onClick={() => setActiveTab('verification')}
            className={`flex-1 py-2 text-sm font-bold rounded-full transition-all ${
              activeTab === 'verification' ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
            }`}
          >
            实名审核
          </button>
          )}
          {(user.role === 'admin' || user.role === 'provincial' || user.role === 'city') && (
          <button
            onClick={() => setActiveTab('reports')}
            className={`flex-1 py-2 text-sm font-bold rounded-full transition-all ${
              activeTab === 'reports' ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
            }`}
          >
            举报处理
          </button>
          )}
          {user.role === 'admin' && (
          <button
            onClick={() => { setActiveTab('words'); loadSensitiveWords() }}
            className={`flex-1 py-2 text-sm font-bold rounded-full transition-all ${
              activeTab === 'words' ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
            }`}
          >
            敏感词
          </button>
          )}
          {(user.role === 'admin' || user.role === 'provincial' || user.role === 'city') && (
          <button
            onClick={() => { setActiveTab('audit'); loadAuditLogs() }}
            className={`flex-1 py-2 text-sm font-bold rounded-full transition-all ${
              activeTab === 'audit' ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
            }`}
          >
            审计日志
          </button>
          )}
          {user.role === 'admin' && (
          <button
            onClick={() => { setActiveTab('config'); loadConfig(); loadAIProviderConfig() }}
            className={`flex-1 py-2 text-sm font-bold rounded-full transition-all ${
              activeTab === 'config' ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
            }`}
          >
            服务配置
          </button>
          )}
          {(user.role === 'admin' || user.role === 'provincial' || user.role === 'city') && (
          <button
            onClick={() => { setActiveTab('sms'); loadPhoneVerifiedUsers() }}
            className={`flex-1 py-2 text-sm font-bold rounded-full transition-all ${
              activeTab === 'sms' ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
            }`}
          >
            已验证用户
          </button>
          )}
          {(user.role === 'admin' || user.role === 'provincial' || user.role === 'city') && (
          <button
            onClick={() => { setActiveTab('analytics') }}
            className={`flex-1 py-2 text-sm font-bold rounded-full transition-all ${
              activeTab === 'analytics' ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
            }`}
          >
            📊 数据分析
          </button>
          )}
        </div>
      </div>

      {msg && (
        <div className="mx-4 mt-1 px-3 py-2 bg-blue-50 text-blue-700 text-sm rounded-lg animate-fadeIn">
          {msg} <button onClick={() => setMsg('')} className="float-right">✕</button>
        </div>
      )}

      {activeTab === 'users' && (
      <div>
        {/* Stats */}
        <div className="px-4 py-4">
        <div className="grid grid-cols-4 gap-2">
          <div className="bg-gray-50 rounded-xl p-3 text-center">
            <div className="text-2xl font-bold text-gray-900">{stats.total}</div>
            <div className="text-xs mt-0.5 text-gray-500">总用户</div>
          </div>
          <div className="bg-green-50 rounded-xl p-3 text-center">
            <div className="text-2xl font-bold text-green-600">{stats.active}</div>
            <div className="text-xs mt-0.5 text-gray-500">活跃</div>
          </div>
          <div className="bg-purple-50 rounded-xl p-3 text-center">
            <div className="text-2xl font-bold text-purple-600">{stats.admins + stats.provincials}</div>
            <div className="text-xs mt-0.5 text-gray-500">管理</div>
          </div>
          <div className="bg-blue-50 rounded-xl p-3 text-center">
            <div className="text-2xl font-bold text-blue-600">{stats.regulars}</div>
            <div className="text-xs mt-0.5 text-gray-500">用户</div>
          </div>
        </div>
      </div>

      {/* Role filter buttons */}
      <div className="px-4 pb-3 grid grid-cols-4 gap-2">
        {ROLE_OPTIONS.map(r => {
          const count = users.filter(u => u.role === r.value).length
          if (count === 0) return null
          const active = roleFilter === r.value
          return (
            <button
              key={r.value}
              onClick={() => setRoleFilter(active ? null : r.value)}
              className={`${r.color} text-white rounded-xl py-4 px-2 text-center transition-all hover:scale-105 active:scale-95 ${
                active ? 'ring-2 ring-offset-1 ring-gray-800 scale-105' : 'opacity-90 hover:opacity-100'
              }`}
            >
              <div className="text-2xl font-bold">{count}</div>
              <div className="text-xs mt-0.5 opacity-90">{r.label}</div>
            </button>
          )
        })}
      </div>

      {/* Hashtag management is reserved for the system administrator. */}
      {user.role === 'admin' && (
      <div className="px-4 pb-3">
        <button
          onClick={() => setShowHashtagSection(!showHashtagSection)}
          className="flex items-center gap-2 text-sm font-bold text-gray-700 dark:text-gray-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
        >
          <svg className={`w-4 h-4 transition-transform ${showHashtagSection ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
          # 话题标签管理 ({hashtags.length})
        </button>
        {showHashtagSection && (
          <div className="mt-2 p-3 bg-gray-50 dark:bg-gray-800 rounded-xl animate-fadeIn">
            <div className="flex gap-2 mb-3">
              <input
                type="text"
                value={hashtagInput}
                onChange={e => setHashtagInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && addHashtag()}
                placeholder="输入话题标签..."
                className="flex-1 px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500"
              />
              <button onClick={addHashtag} className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white text-sm font-bold rounded-lg transition-colors">
                添加
              </button>
            </div>
            {hashtags.length === 0 ? (
              <p className="text-xs text-gray-400">暂无自定义话题</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {hashtags.map(tag => (
                  <span key={tag} className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 text-blue-700 text-xs rounded-full">
                    #{tag}
                    <button onClick={() => removeHashtag(tag)} className="ml-0.5 text-blue-400 hover:text-red-500">✕</button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* Bulk permission management */}
      <div className="px-4 pb-4">
        <div className="bg-amber-50 rounded-xl p-3 border border-amber-200">
          <div className="flex items-center gap-2 mb-2">
            <svg className="w-4 h-4 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
            </svg>
            <span className="text-sm font-bold text-amber-800">⚙️ 批量权限管理</span>
          </div>
          <p className="text-xs text-amber-700 mb-3">
            选择一个角色后，可一键批量开关该角色下所有用户的功能权限。修改将立即生效。
          </p>
          {!roleFilter ? (
            <p className="text-xs text-amber-500">👆 请先点击上方的角色过滤按钮选择目标角色</p>
          ) : (
            <div className="space-y-2">
              {PERMISSION_MODULES.map(mod => {
                const filteredUsers = users.filter(u => u.role === roleFilter && canManage(u.role))
                const allEnabled = filteredUsers.every(u => u.permissions?.[mod.key] !== false)
                const someEnabled = filteredUsers.some(u => u.permissions?.[mod.key] !== false)
                return (
                  <div key={mod.key} className="flex items-center justify-between py-1">
                    <span className="text-xs text-amber-800">{mod.icon} {mod.label}</span>
                    <button
                      onClick={async () => {
                        const newVal = !allEnabled
                        setMsg(`正在批量更新 ${ROLE_OPTIONS.find(r => r.value === roleFilter)?.label} 的 ${mod.label}...`)
                        try {
                          for (const u of filteredUsers) {
                            await apiCall(`/api/users/${u.id}/permissions`, {
                              method: 'PUT', body: JSON.stringify({ [mod.key]: newVal })
                            })
                          }
                          await loadUsers()
                          setMsg(`${ROLE_OPTIONS.find(r => r.value === roleFilter)?.label} 的 ${mod.label} 已批量${newVal ? '开启' : '关闭'}`)
                          setTimeout(() => setMsg(''), 2000)
                        } catch (e) { setMsg(e.message) }
                      }}
                      className={`relative w-10 h-6 rounded-full transition-colors ${allEnabled ? 'bg-green-500' : 'bg-gray-300'}`}>
                      <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${allEnabled ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* User list */}
      <div className="px-4">
        {/* Search input */}
        <div className="mb-3">
          <input
            type="text"
            value={userSearch}
            onChange={e => setUserSearch(e.target.value)}
            placeholder="🔍 搜索用户名或显示名..."
            className="w-full px-4 py-2.5 bg-gray-100 dark:bg-gray-800 dark:text-white dark:placeholder-gray-500 rounded-full text-sm outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        <h3 className="font-bold text-sm text-gray-700 dark:text-gray-300 mb-2">
          用户管理
          {roleFilter && (
            <span className="ml-2 text-xs font-normal text-blue-500 cursor-pointer" onClick={() => setRoleFilter(null)}>
              · {ROLE_OPTIONS.find(r => r.value === roleFilter)?.label} · 清除
            </span>
          )}
        </h3>
        {loading ? (
          <div className="text-center py-8 text-gray-400">加载中...</div>
        ) : (
          <div className="space-y-2">
            {users.filter(u => {
              const matchRole = roleFilter ? u.role === roleFilter : true
              const q = userSearch.trim().toLowerCase()
              const matchSearch = q ? (u.username.toLowerCase().includes(q) || (u.display_name || '').toLowerCase().includes(q)) : true
              return matchRole && matchSearch
            }).map(u => {
              const isSelf = u.id === user.id
              const manageable = canManage(u.role)
              const isExpanded = !collapsedUsers.has(u.id)
              const remaining = timeRemaining(u.expires_at)
              const isExpired = remaining === '已过期'

              return (
                <div key={u.id} className="bg-gray-50 dark:bg-gray-800 rounded-xl overflow-hidden">
                  <div className="flex items-center justify-between py-3 px-3 hover:bg-gray-100 dark:hover:bg-gray-700 cursor-pointer transition-colors"
                    onClick={() => setCollapsedUsers(prev => {
                      const next = new Set(prev)
                      if (next.has(u.id)) next.delete(u.id)
                      else next.add(u.id)
                      return next
                    })}>
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-9 h-9 rounded-full ${ROLE_OPTIONS.find(r => r.value === u.role)?.color || 'bg-gray-400'} flex items-center justify-center text-white text-xs font-bold shrink-0 cursor-pointer`}
                        onClick={(e) => { e.stopPropagation(); onUserClick?.(u.id) }}
                        title={`查看 ${u.display_name || u.username} 的资料`}>
                        {(u.display_name || u.username).charAt(0)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-gray-900 dark:text-white truncate">{u.display_name || u.username}</span>
                          {isSelf && <span className="text-[10px] bg-blue-100 text-blue-600 px-1.5 py-0.5 rounded-full">我</span>}
                        </div>
                        <div className="text-xs text-gray-500">
                          @{u.username}
                          {remaining && (
                            <span className={`ml-2 ${isExpired ? 'text-red-500 font-bold' : 'text-orange-500'}`}>
                              ⏱ {isExpired ? '已过期' : '剩余 ' + remaining}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0" onClick={e => e.stopPropagation()}>
                      {isSelf ? (
                        <span className="text-xs text-gray-400">当前用户</span>
                      ) : manageable ? (
                        <select value={u.role} onChange={e => changeRole(u.id, e.target.value)}
                          className="text-xs px-2 py-1 border border-gray-200 dark:border-gray-600 rounded-lg outline-none bg-white dark:bg-gray-800 dark:text-white cursor-pointer focus:ring-2 focus:ring-blue-500/30">
                          {ROLE_OPTIONS.filter(r => (hierarchy[r.value] || 0) < userLevel).map(r => (
                            <option key={r.value} value={r.value}>{r.label}</option>
                          ))}
                        </select>
                      ) : (
                        <span className={`text-xs px-2 py-0.5 rounded-full ${ROLE_OPTIONS.find(r => r.value === u.role)?.color || 'bg-gray-400'} text-white`}>
                          {u.roleLabel || u.role}
                        </span>
                      )}
                      {/* Edit button */}
                      {!isSelf && manageable && (
                        <button onClick={() => openEdit(u)}
                          className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-blue-50 text-gray-400 hover:text-blue-500 transition-colors" title="编辑">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                          </svg>
                        </button>
                      )}
                      {/* Reset password button */}
                      {!isSelf && manageable && (
                        <button onClick={() => resetPassword(u.id, u.username)}
                          className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-amber-50 text-gray-400 hover:text-amber-500 transition-colors" title="重置密码">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
                          </svg>
                        </button>
                      )}
                      {/* Delete button */}
                      {!isSelf && manageable && (
                        <button onClick={() => deleteUser(u.id, u.username)}
                          className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-red-50 text-gray-400 hover:text-red-500 transition-colors" title="删除">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      )}
                      <svg className={`w-4 h-4 text-gray-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                      </svg>
                    </div>
                  </div>

                  {/* Permission panel */}
                  {isExpanded && manageable && (
                    <div className="px-4 pb-4 pt-1 border-t border-gray-100 dark:border-gray-700">
                      <div className="text-xs text-gray-400 dark:text-gray-500 mb-2 font-medium">功能权限开关</div>
                      <div className="space-y-2">
                        {PERMISSION_MODULES.map(mod => {
                          const enabled = u.permissions?.[mod.key] ?? (mod.key !== 'canPostJob' && mod.key !== 'canManageUsers')
                          return (
                            <div key={mod.key} className="flex items-center justify-between py-1.5">
                              <div className="flex items-center gap-2">
                                <span>{mod.icon}</span>
                                <div>
                                  <div className="text-sm text-gray-700">{mod.label}</div>
                                  <div className="text-[11px] text-gray-400">{mod.desc}</div>
                                </div>
                              </div>
                              <button onClick={() => togglePermission(u.id, mod.key)}
                                className={`relative w-10 h-6 rounded-full transition-colors ${enabled ? 'bg-blue-500' : 'bg-gray-300'}`}>
                                <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Edit user modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={e => { if (e.target === e.currentTarget) setEditingUser(null) }}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
          <div className="relative bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-sm p-6 animate-fadeIn">
            <button onClick={() => setEditingUser(null)} className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400">✕</button>
            <h2 className="text-lg font-bold mb-4">编辑用户</h2>
            <div className="space-y-3">
              <input value={editForm.displayName} onChange={e => setEditForm(p => ({ ...p, displayName: e.target.value }))}
                placeholder="显示名称" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
              <input value={editForm.phone} onChange={e => setEditForm(p => ({ ...p, phone: e.target.value }))}
                placeholder="手机号" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
              <div className="flex gap-2">
                <input value={editForm.province} onChange={e => setEditForm(p => ({ ...p, province: e.target.value }))}
                  placeholder="省份" className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
                <input value={editForm.city} onChange={e => setEditForm(p => ({ ...p, city: e.target.value }))}
                  placeholder="城市" className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
              </div>
              <textarea value={editForm.bio} onChange={e => setEditForm(p => ({ ...p, bio: e.target.value }))}
                placeholder="个人简介" rows={2} className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500 resize-none" />
              <button onClick={saveEdit} className="w-full py-2.5 bg-blue-500 hover:bg-blue-600 text-white font-bold rounded-full transition-colors">保存</button>
            </div>
          </div>
        </div>
      )}
        </div>
      )}

      {/* 实名审核 Tab */}
      {activeTab === 'verification' && (
      <div className="px-4">
        <h3 className="font-bold text-sm text-gray-700 dark:text-gray-300 mb-2 mt-2">待审核实名认证</h3>
        {verificationLoading ? (
          <div className="text-center py-8 text-gray-400 dark:text-gray-500">加载中...</div>
        ) : pendingVerifications.length === 0 ? (
          <div className="text-center py-8 text-gray-400 dark:text-gray-500">暂无待审核</div>
        ) : (
          <div className="space-y-2">
            {pendingVerifications.map(item => (
              <div key={item.id || item.userId} className="bg-gray-50 dark:bg-gray-800 rounded-xl p-3">
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <div className="font-bold text-sm text-gray-900 dark:text-white">{item.displayName || item.username}</div>
                    <div className="text-xs text-gray-500 dark:text-gray-400">@{item.username}</div>
                  </div>
                </div>
                <div className="text-xs text-gray-700 dark:text-gray-300 space-y-1 mb-3">
                  <div>真实姓名：<span className="font-medium">{item.realName || item.real_name}</span></div>
                  <div>身份证后4位：<span className="font-medium">{item.idCardLast4 || item.id_card_last4}</span></div>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => handleVerificationReview(item.userId || item.id, true)}
                    className="flex-1 py-2 bg-green-500 hover:bg-green-600 text-white text-sm font-bold rounded-full transition-colors"
                  >
                    通过
                  </button>
                  <button
                    onClick={() => handleVerificationReview(item.userId || item.id, false)}
                    className="flex-1 py-2 bg-red-500 hover:bg-red-600 text-white text-sm font-bold rounded-full transition-colors"
                  >
                    驳回
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      {/* 举报处理 Tab */}
      {activeTab === 'reports' && (
      <div className="px-4">
        <div className="flex items-center justify-between mb-3 mt-2">
          <h3 className="font-bold text-sm text-gray-700 dark:text-gray-300">举报处理</h3>
          <select
            value={reportFilter}
            onChange={e => setReportFilter(e.target.value)}
            className="text-xs px-3 py-1.5 border border-gray-200 dark:border-gray-600 rounded-full outline-none bg-white dark:bg-gray-800 dark:text-white cursor-pointer focus:ring-1 focus:ring-blue-500/50"
          >
            <option value="pending">待处理</option>
            <option value="resolved">已处理</option>
            <option value="dismissed">已忽略</option>
          </select>
        </div>
        {reportsLoading ? (
          <div className="text-center py-8 text-gray-400">加载中...</div>
        ) : reports.length === 0 ? (
          <div className="text-center py-8 text-gray-400">暂无举报</div>
        ) : (
          <div className="space-y-2">
            {reports.map(report => (
              <div key={report.id} className="bg-gray-50 dark:bg-gray-800 rounded-xl p-3">
                <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">
                  举报人：<span className="text-gray-700 dark:text-gray-200 font-medium">{report.reporterName || report.reporter_username || report.reporter}</span>
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">
                  目标类型：<span className="text-gray-700 dark:text-gray-200">{report.targetType === 'post' ? '帖子' : report.targetType === 'user' ? '用户' : report.targetType || '未知'}</span>
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">
                  目标预览：<span className="text-gray-700 dark:text-gray-200">{report.targetPreview || report.content_preview || '(无)'}</span>
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mb-3">
                  举报原因：<span className="text-gray-700 dark:text-gray-200">{report.reason}</span>
                </div>
                {reportFilter === 'pending' && (
                <div className="flex gap-2">
                  <button
                    onClick={() => handleReportAction(report.id, 'dismiss')}
                    className="flex-1 py-2 bg-gray-400 hover:bg-gray-500 text-white text-sm font-bold rounded-full transition-colors"
                  >
                    忽略
                  </button>
                  <button
                    onClick={() => handleReportAction(report.id, 'delete_post')}
                    className="flex-1 py-2 bg-orange-500 hover:bg-orange-600 text-white text-sm font-bold rounded-full transition-colors"
                  >
                    删帖
                  </button>
                  <button
                    onClick={() => handleReportAction(report.id, 'ban_user')}
                    className="flex-1 py-2 bg-red-500 hover:bg-red-600 text-white text-sm font-bold rounded-full transition-colors"
                  >
                    封禁用户
                  </button>
                </div>
                )}
                {reportFilter !== 'pending' && (
                <div className="text-xs text-gray-400">
                  状态：{report.status === 'resolved' ? '已处理 (删帖/封禁)' : '已忽略'}
                </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      {/* ── 敏感词管理 Tab ── */}
      {activeTab === 'words' && (
      <div className="px-4 py-4">
        <div className="flex gap-2 mb-4">
          <input value={newWord} onChange={e => setNewWord(e.target.value)}
            placeholder="添加敏感词..." className="flex-1 px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none"
            onKeyDown={e => e.key === 'Enter' && addSensitiveWord()} />
          <button onClick={addSensitiveWord} className="px-4 py-2 bg-red-500 hover:bg-red-600 text-white text-sm font-bold rounded-lg">添加</button>
        </div>
        {wordsLoading ? <div className="text-center py-8 text-gray-400">加载中...</div> : sensitiveWords.length === 0 ? (
          <div className="text-center py-8 text-gray-400">暂无敏感词</div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {sensitiveWords.map(w => (
              <span key={w} className="inline-flex items-center gap-1 px-3 py-1.5 bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 rounded-full text-sm group">
                {w}
                <button onClick={() => removeSensitiveWord(w)} className="ml-1 w-4 h-4 flex items-center justify-center rounded-full hover:bg-red-200 dark:hover:bg-red-800 text-red-400 hover:text-red-600">×</button>
              </span>
            ))}
          </div>
        )}
      </div>
      )}

      {/* ── 审计日志 Tab ── */}
      {activeTab === 'audit' && (
      <div className="px-4 py-4">
        <div className="flex gap-2 mb-4">
          <select value={auditFilter} onChange={e => { setAuditFilter(e.target.value); loadAuditLogs(0) }}
            className="px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none">
            <option value="">全部操作</option>
            <option value="register">注册</option>
            <option value="login">登录</option>
            <option value="post.create">发帖</option>
            <option value="post.delete">删帖</option>
            <option value="comment.create">评论</option>
            <option value="content_blocked">内容拦截</option>
            <option value="image_blocked">图片拦截</option>
            <option value="user.delete">用户禁用</option>
          </select>
          <span className="text-xs self-center text-gray-400">共 {auditTotal} 条</span>
        </div>
        {auditLoading ? <div className="text-center py-8 text-gray-400">加载中...</div> : auditLogs.length === 0 ? (
          <div className="text-center py-8 text-gray-400">暂无日志</div>
        ) : (
          <>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-gray-400 border-b border-gray-100 dark:border-gray-800">
                <th className="pb-2 pr-2">时间</th><th className="pb-2 pr-2">操作人</th><th className="pb-2 pr-2">操作</th><th className="pb-2 pr-2">内容 / 留存卡片</th><th className="pb-2">IP</th>
              </tr></thead>
              <tbody>
                {auditLogs.map(log => (
                  <tr key={log.id} className="border-b border-gray-50 dark:border-gray-900">
                    <td className="py-2 pr-2 text-gray-500 whitespace-nowrap">{log.created_at?.slice(5,16)}</td>
                    <td className="py-2 pr-2 whitespace-nowrap">
                      {log.user_id ? (
                        <button type="button" onClick={() => onUserClick?.(log.user_id)} className="text-blue-600 dark:text-blue-400 hover:underline">
                          {log.actor_display_name || log.actor_username || `用户 #${log.user_id}`}
                        </button>
                      ) : <span className="text-gray-400">系统</span>}
                    </td>
                    <td className="py-2 pr-2">
                      <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300">{log.action}</span>
                    </td>
                    <td className="py-2 pr-2 text-gray-600 dark:text-gray-400 max-w-[250px]">
                      <div className="truncate">{log.content_snapshot || '-'}</div>
                      {log.target_type === 'post' && log.target_id && (
                        <button type="button" onClick={() => openAuditPost(log)} className="mt-1 text-blue-600 dark:text-blue-400 hover:underline font-medium">
                          查看留存卡片 #{log.target_id}
                        </button>
                      )}
                    </td>
                    <td className="py-2 text-gray-400">{log.ip_address}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex gap-2 mt-3 justify-center">
            <button onClick={() => loadAuditLogs(auditPage - 1)} disabled={auditPage === 0}
              className="px-3 py-1 bg-gray-100 dark:bg-gray-800 rounded text-sm disabled:opacity-30">上一页</button>
            <span className="px-3 py-1 text-sm text-gray-500">第 {auditPage + 1} 页</span>
            <button onClick={() => loadAuditLogs(auditPage + 1)} disabled={auditLogs.length < 50}
              className="px-3 py-1 bg-gray-100 dark:bg-gray-800 rounded text-sm disabled:opacity-30">下一页</button>
          </div>
          </>
      )}
        </div>
      )}

      {auditReview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={e => { if (e.target === e.currentTarget) setAuditReview(null) }}>
          <div className="absolute inset-0 bg-black/45 backdrop-blur-sm" />
          <div className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-gray-900 shadow-2xl p-5">
            <button type="button" onClick={() => setAuditReview(null)} className="absolute right-4 top-4 text-gray-400 hover:text-gray-700 dark:hover:text-white">关闭</button>
            <h3 className="font-bold text-gray-900 dark:text-white">审计留存卡片</h3>
            <p className="mt-1 text-xs text-gray-400">日志 #{auditReview.log.id} · 仅供后台审查</p>
            {auditReview.loading ? (
              <div className="py-12 text-center text-sm text-gray-400">正在读取留存内容...</div>
            ) : auditReview.error ? (
              <div className="mt-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 text-sm text-red-600 dark:text-red-300">{auditReview.error}</div>
            ) : (
              <AuditRetainedPost post={auditReview.post} onUserClick={onUserClick} />
            )}
          </div>
        </div>
      )}

      {/* ── 已验证用户 Tab ── */}
      {activeTab === 'sms' && (
      <div className="px-4 py-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-bold text-sm text-gray-700 dark:text-gray-300">✅ 手机已验证用户</h3>
          <button onClick={loadPhoneVerifiedUsers} className="text-xs px-3 py-1.5 bg-blue-500 hover:bg-blue-600 text-white rounded-full transition-colors">
            刷新
          </button>
        </div>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-3">
          显示所有已完成手机号短信验证的用户。手机号中间4位已脱敏处理。
        </p>
        {phoneVerifiedLoading ? (
          <div className="text-center py-8 text-gray-400 dark:text-gray-500">加载中...</div>
        ) : phoneVerifiedUsers.length === 0 ? (
          <div className="text-center py-8 text-gray-400 dark:text-gray-500">
            <div className="text-4xl mb-2">📭</div>
            <p>暂无已验证用户</p>
            <p className="text-xs mt-1 text-gray-400">用户通过注册流程完成手机验证后会出现在这里</p>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="text-xs text-gray-400 mb-1">共 {phoneVerifiedUsers.length} 位已验证用户</div>
            {phoneVerifiedUsers.map((u) => (
              <div key={u.id} className="bg-gray-50 dark:bg-gray-800 rounded-xl p-3 flex items-center justify-between">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className="font-bold text-sm text-gray-900 dark:text-white truncate">{u.display_name || u.username}</span>
                    <span className="text-xs text-gray-400">@{u.username}</span>
                    {u.verified_at && <span className="text-xs px-1.5 py-0.5 bg-green-100 dark:bg-green-900/30 text-green-600 dark:text-green-400 rounded-full font-medium">已实名</span>}
                  </div>
                  <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                    <span>📱 {u.phone}</span>
                    <span>🕐 {u.phone_verified_at?.slice(0, 16)}</span>
                    {u.role !== 'user' && <span className="px-1.5 py-0.5 bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400 rounded-full text-[10px] font-medium">{u.role}</span>}
                  </div>
                  {(u.province || u.city) && (
                    <div className="text-[10px] text-gray-400 mt-0.5">📍 {[u.province, u.city].filter(Boolean).join(' · ')}</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      {/* ── 服务配置 Tab ── */}
      {activeTab === 'config' && (
      <div className="px-4 py-4 space-y-4">
        {configLoading ? <div className="text-center py-8 text-gray-400">加载中...</div> : (
          <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">📱 SMS 短信服务</label>
            <input value={serviceConfig.smsProvider || ''} onChange={e => setServiceConfig(c => ({...c, smsProvider: e.target.value}))}
              placeholder="服务商 (如: aliyun / tencent)" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none mb-2" />
            <p className="text-xs text-amber-600 dark:text-amber-400 mb-2">
              AccessKey ID / Secret 仅从服务器环境变量读取，当前{serviceConfig.smsCredentialsFromEnvironment ? '已配置' : '未配置'}。
            </p>
            <input value={serviceConfig.smsSchemeName || ''} onChange={e => setServiceConfig(c => ({...c, smsSchemeName: e.target.value}))}
              placeholder="认证方案名称 (Scheme Name — 可选，留空使用默认方案)" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none mb-2" />
            <input value={serviceConfig.smsSignName || ''} onChange={e => setServiceConfig(c => ({...c, smsSignName: e.target.value}))}
              placeholder="短信签名 (Sign Name — 必填)" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none mb-2" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">📧 邮件验证码 (SMTP)</label>
            <p className="text-xs text-gray-400 mb-2">个人开发者可用QQ邮箱/163邮箱免费SMTP。QQ邮箱→设置→账户→开启SMTP→获取授权码</p>
            <input value={serviceConfig.smtp?.host || ''} onChange={e => setServiceConfig(c => ({...c, smtp: {...c.smtp, host: e.target.value}}))}
              placeholder="SMTP 服务器 (如: smtp.qq.com)" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none mb-2" />
            <input value={serviceConfig.smtp?.port?.toString() || ''} onChange={e => setServiceConfig(c => ({...c, smtp: {...c.smtp, port: parseInt(e.target.value) || 465}}))}
              placeholder="端口 (默认 465)" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none mb-2" />
            <input value={serviceConfig.smtp?.user || ''} onChange={e => setServiceConfig(c => ({...c, smtp: {...c.smtp, user: e.target.value}}))}
              placeholder="邮箱地址 (如: yourname@qq.com)" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none mb-2" />
            <input value={serviceConfig.smtp?.pass || ''} onChange={e => setServiceConfig(c => ({...c, smtp: {...c.smtp, pass: e.target.value}}))} type="password"
              placeholder="SMTP 授权码 (不是QQ密码)" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none" />
          </div>
          <div className="rounded-xl border border-purple-100 dark:border-purple-900/40 bg-purple-50/40 dark:bg-purple-950/10 p-3">
            <label className="block text-sm font-bold text-gray-800 dark:text-gray-200 mb-1">AI 牙科工作流 Provider</label>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
              仅管理员可配置。密钥在服务端加密保存，页面不会读取或回显已保存的 Key。
            </p>
            <div className="grid grid-cols-2 gap-2 mb-2">
              <select value={aiProviderConfig.AI_TEXT_PROVIDER || 'openai'} onChange={e => setAiProviderConfig(c => ({...c, AI_TEXT_PROVIDER: e.target.value}))}
                className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none">
                <option value="openai">文字: OpenAI</option>
                <option value="qwen">文字: Qwen</option>
                <option value="deepseek">文字: DeepSeek</option>
                <option value="mock">文字: Mock</option>
              </select>
              <select value={aiProviderConfig.AI_IMAGE_PROVIDER || 'volcengine'} onChange={e => setAiProviderConfig(c => ({...c, AI_IMAGE_PROVIDER: e.target.value}))}
                className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none">
                <option value="volcengine">图片: 火山方舟</option>
                <option value="openai">图片: OpenAI</option>
                <option value="stable-diffusion">图片: Stable Diffusion</option>
                <option value="mock">图片: Mock</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2 mb-3">
              <select value={aiProviderConfig.AI_TEXT_FALLBACK_PROVIDER || ''} onChange={e => setAiProviderConfig(c => ({...c, AI_TEXT_FALLBACK_PROVIDER: e.target.value}))}
                className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none">
                <option value="">文字无 fallback</option>
                <option value="openai">fallback: OpenAI</option>
                <option value="qwen">fallback: Qwen</option>
                <option value="mock">fallback: Mock</option>
              </select>
              <select value={aiProviderConfig.AI_IMAGE_FALLBACK_PROVIDER || ''} onChange={e => setAiProviderConfig(c => ({...c, AI_IMAGE_FALLBACK_PROVIDER: e.target.value}))}
                className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none">
                <option value="">图片无 fallback</option>
                <option value="openai">fallback: OpenAI</option>
                <option value="stable-diffusion">fallback: Stable Diffusion</option>
                <option value="mock">fallback: Mock</option>
              </select>
            </div>
            <ProviderConfigStatus status={aiProviderStatus} />
            <ProviderSecretField label="OpenAI API Key" name="OPENAI_API_KEY" config={aiProviderConfig} setConfig={setAiProviderConfig} />
            <div className="grid grid-cols-2 gap-2">
              <ConfigTextField placeholder="OpenAI 文字模型" name="OPENAI_TEXT_MODEL" config={aiProviderConfig} setConfig={setAiProviderConfig} />
              <ConfigTextField placeholder="OpenAI 图片模型" name="OPENAI_IMAGE_MODEL" config={aiProviderConfig} setConfig={setAiProviderConfig} />
            </div>
            <ProviderSecretField label="DeepSeek API Key" name="DEEPSEEK_API_KEY" config={aiProviderConfig} setConfig={setAiProviderConfig} />
            <div className="grid grid-cols-2 gap-2">
              <ConfigTextField placeholder="DeepSeek 视觉模型" name="DEEPSEEK_MODEL" config={aiProviderConfig} setConfig={setAiProviderConfig} />
              <VisionToggle name="DEEPSEEK_VISION_ENABLED" config={aiProviderConfig} setConfig={setAiProviderConfig} />
            </div>
            <ProviderSecretField label="Qwen API Key" name="QWEN_API_KEY" config={aiProviderConfig} setConfig={setAiProviderConfig} />
            <div className="grid grid-cols-2 gap-2">
              <ConfigTextField placeholder="Qwen 视觉模型，如 qwen-vl-plus" name="QWEN_MODEL" config={aiProviderConfig} setConfig={setAiProviderConfig} />
              <VisionToggle name="QWEN_VISION_ENABLED" config={aiProviderConfig} setConfig={setAiProviderConfig} />
            </div>
            <ProviderSecretField label="火山方舟 API Key" name="VOLCENGINE_API_KEY" config={aiProviderConfig} setConfig={setAiProviderConfig} />
            <ConfigTextField placeholder="火山图片模型 / Endpoint ID" name="VOLCENGINE_IMAGE_MODEL" config={aiProviderConfig} setConfig={setAiProviderConfig} />
            <ProviderSecretField label="Stable Diffusion API Key（可选）" name="STABLE_DIFFUSION_API_KEY" config={aiProviderConfig} setConfig={setAiProviderConfig} />
            <ConfigTextField placeholder="Stable Diffusion / ComfyUI 端点" name="STABLE_DIFFUSION_ENDPOINT" config={aiProviderConfig} setConfig={setAiProviderConfig} />
            <button onClick={saveAIProviderConfig}
              className={`w-full mt-2 py-2.5 font-bold rounded-full text-white text-sm transition-all ${aiConfigSaved ? 'bg-green-500' : 'bg-purple-600 hover:bg-purple-700'}`}>
              {aiConfigSaved ? 'AI 配置已保存' : '保存 AI Provider 配置'}
            </button>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">🤖 AI 视频生成接口</label>
            <input value={serviceConfig.aiProvider || ''} onChange={e => setServiceConfig(c => ({...c, aiProvider: e.target.value}))}
              placeholder="AI 服务商 (如: openai / deepseek)" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none mb-2" />
            <input value={serviceConfig.aiApiKey || ''} onChange={e => setServiceConfig(c => ({...c, aiApiKey: e.target.value}))} type="password"
              placeholder="API Key" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none mb-2" />
            <input value={serviceConfig.aiBaseUrl || ''} onChange={e => setServiceConfig(c => ({...c, aiBaseUrl: e.target.value}))}
              placeholder="API Base URL" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none mb-2" />
            <input value={serviceConfig.aiModel || ''} onChange={e => setServiceConfig(c => ({...c, aiModel: e.target.value}))}
              placeholder="模型名称 (如: gpt-4o)" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none" />
          </div>
          <button onClick={saveConfig}
            className={`w-full py-2.5 font-bold rounded-full text-white text-sm transition-all ${
              configSaved ? 'bg-green-500' : 'bg-blue-500 hover:bg-blue-600'
            }`}>
            {configSaved ? '✅ 已保存' : configLoading ? '保存中...' : '保存配置'}
          </button>
          </>
        )}
      </div>
      )}

      {/* ── 数据分析 Tab ── */}
      {activeTab === 'analytics' && (
        <AdminAnalytics />
      )}
    </div>
  )
}

function ConfigTextField({ placeholder, name, config, setConfig }) {
  return (
    <input value={config[name] || ''} onChange={e => setConfig(c => ({ ...c, [name]: e.target.value }))}
      placeholder={placeholder} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none mb-2" />
  )
}

function AuditRetainedPost({ post, onUserClick }) {
  if (!post) return null
  return (
    <article className="mt-4 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
      <div className="flex justify-between gap-3 text-xs text-gray-500 dark:text-gray-400">
        <button type="button" onClick={() => post.userId && onUserClick?.(post.userId)} className="font-semibold text-gray-800 dark:text-gray-100 hover:text-blue-600 dark:hover:text-blue-400">
          {post.authorName}{post.authorUsername ? ` @${post.authorUsername}` : ''}
        </button>
        {post.isDeleted && <span className="shrink-0 rounded-full bg-red-50 dark:bg-red-950/40 px-2 py-0.5 text-red-600 dark:text-red-300">已删除留存</span>}
      </div>
      <p className="mt-2 text-xs text-gray-400">
        发布于 {post.createdAt || '-'}{post.deletedAt ? ` · 删除于 ${post.deletedAt}` : ''}
      </p>
      <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-gray-800 dark:text-gray-100">
        {post.content || '(仅媒体内容)'}
      </p>
      {post.images?.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-2">
          {post.images.map((src, index) => (
            <img key={`${src}-${index}`} src={src} alt={`留存附件 ${index + 1}`} className="w-full max-h-56 rounded-lg object-cover border border-gray-100 dark:border-gray-800" />
          ))}
        </div>
      )}
      {post.videoUrl && (
        <video src={post.videoUrl} controls className="mt-4 w-full max-h-72 rounded-lg bg-black" />
      )}
      {post.isDeleted && (
        <p className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-950/25 p-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
          此内容不在公开内容流中展示，仅作为删除记录的审计留存提供查看。
        </p>
      )}
    </article>
  )
}

function ProviderSecretField({ label, name, config, setConfig }) {
  const configured = config[`${name}_CONFIGURED`]
  const source = config[`${name}_SOURCE`]
  return (
    <div className="mb-2">
      <div className="flex justify-between text-xs mb-1">
        <span className="text-gray-500 dark:text-gray-400">{label}</span>
        <span className={configured ? 'text-green-600 dark:text-green-400' : 'text-gray-400'}>
          {configured ? `已配置${source === 'environment' ? '（环境变量）' : ''}` : '未配置'}
        </span>
      </div>
      <input value={config[name] || ''} onChange={e => setConfig(c => ({ ...c, [name]: e.target.value }))} type="password"
        placeholder={configured ? '留空则保留当前密钥' : '输入 API Key'}
        disabled={source === 'environment'}
        className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 disabled:opacity-50 outline-none" />
    </div>
  )
}

function ProviderConfigStatus({ status }) {
  if (!status) return null
  const text = status.text?.providers?.find(provider => provider.id === status.text.selected)
  const image = status.image?.providers?.find(provider => provider.id === status.image.selected)
  return (
    <div className="grid grid-cols-2 gap-2 mb-3 text-xs">
      <div className="rounded-lg bg-white dark:bg-gray-800 p-2">
        <p className="text-gray-400">文字服务状态</p>
        <p className={text?.ready ? 'text-green-600' : 'text-amber-600'}>{status.text?.selected} · {text?.ready ? '可用' : '待配置'}</p>
      </div>
      <div className="rounded-lg bg-white dark:bg-gray-800 p-2">
        <p className="text-gray-400">图片服务状态</p>
        <p className={image?.ready ? 'text-green-600' : 'text-amber-600'}>{status.image?.selected} · {image?.ready ? '可用' : '待配置'}</p>
      </div>
    </div>
  )
}

function VisionToggle({ name, config, setConfig }) {
  return (
    <select value={config[name] || 'false'} onChange={e => setConfig(c => ({ ...c, [name]: e.target.value }))}
      className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 outline-none mb-2">
      <option value="false">截图输入未启用</option>
      <option value="true">截图输入已启用</option>
    </select>
  )
}
