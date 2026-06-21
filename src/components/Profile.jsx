import { memo, useState, useEffect, useMemo } from 'react'
import { useAuth } from '../context/AuthContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import JobSeekModal from './JobSeekModal.jsx'
import RecruitModal from './RecruitModal.jsx'
import FeedList from './FeedList.jsx'

const USER_TYPE_LABELS = { tech: '医疗技术人员', institution: '医疗机构' }

function toClientUserId(id) {
  if (id === undefined || id === null) return undefined
  const raw = String(id)
  return raw.startsWith('u') ? raw : `u${raw}`
}

function toServerUserId(id) {
  if (id === undefined || id === null) return ''
  return String(id).replace(/^u/, '')
}

function Profile({ feed, currentUser, onUpdateProfile, profileUserId, onClose,
  onLike, onComment, onBookmark, onDelete, onHashtagClick, onUserClick, currentUserId, onMessageClick, onFollow, following }) {
  const { user: authUser, loading: authLoading, apiCall } = useAuth()
  const [editing, setEditing] = useState(false)
  const [settingsTab, setSettingsTab] = useState('profile')
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [showJobSeek, setShowJobSeek] = useState(false)
  const [showRecruit, setShowRecruit] = useState(false)
  const [tab, setTab] = useState('posts')
  const [showResumeView, setShowResumeView] = useState(false)

  const normalizedProfileUserId = toClientUserId(profileUserId)
  const authClientUserId = authUser ? toClientUserId(authUser.id) : undefined
  const isOwn = !profileUserId || (authClientUserId && normalizedProfileUserId === authClientUserId)

  // Load profile data
  useEffect(() => {
    // ⭐ U4 fix: if own profile but auth still loading, wait — don't fall to fallback
    if (isOwn && !authUser && authLoading) return
    
    const loadProfile = async () => {
      if (isOwn && authUser) {
        // Retry up to 3 times with 1s delay for transient failures
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const u = await apiCall('/api/auth/me')
            setProfile(u)
            setLoading(false)
            return
          } catch (e) {
            if (attempt === 3) {
              // Final fallback: use authUser which already has user_type (from AuthContext)
              setProfile(authUser)
              setLoading(false)
            } else {
              await new Promise(r => setTimeout(r, 1000))
            }
          }
        }
      } else if (profileUserId) {
        apiCall(`/api/users/${toServerUserId(profileUserId)}/profile`)
          .then(u => { setProfile(u); setLoading(false) })
          .catch(() => {
            const seedTweet = feed.find(t => t.userId === normalizedProfileUserId)
            if (seedTweet) {
              setProfile({ id: seedTweet.userId, username: seedTweet.userHandle, display_name: seedTweet.userName, role: 'user', avatar: seedTweet.avatar })
            }
            setLoading(false)
          })
      } else {
        setProfile(currentUser)
        setLoading(false)
      }
    }
    loadProfile()
  }, [profileUserId, authUser?.id, authUser?.user_type])

  const displayUser = profile || currentUser
  const profileId = toClientUserId(displayUser?.id)

  // Compute follow/follower counts from feed data
  const followingSet = following || new Set()
  const isFollowing = followingSet.has(profileId)
  // Count unique seed users who appear in feed (simulate followers)
  const seedUserIds = new Set(feed.filter(t => t.userId !== 'me').map(t => t.userId))
  const followerCount = seedUserIds.size + 2 // base count for database users
  const followingCount = Math.max(followingSet.size, 1) // at least 1

  // Build following user list from feed seed users
  const seedUserMap = {}
  feed.forEach(t => {
    if (t.userId && t.userId !== 'me' && !seedUserMap[t.userId]) {
      seedUserMap[t.userId] = { id: t.userId, name: t.userName, handle: t.userHandle, avatar: t.avatar }
    }
  })
  const followingUsers = [...followingSet].map(id => seedUserMap[id] || { id, name: id, handle: '@' + id, avatar: null }).filter(Boolean)

  const reloadProfile = async () => {
    if (isOwn && authUser) {
      try {
        const u = await apiCall('/api/auth/me')
        setProfile(u)
      } catch {
        // Keep existing profile data on failure
      }
    }
  }

  // Filter feed for tabs (memoized — MUST be before any early return, React hooks rule)
  const userPosts = useMemo(() => feed.filter(t => t.userId === profileId), [feed, profileId])
  const likedPosts = useMemo(() => feed.filter(t => t.liked === true), [feed])
  const bookmarkedPosts = useMemo(() => feed.filter(t => t.bookmarked === true), [feed])

  if (loading) return <div className="py-12 text-center text-gray-400">加载中...</div>
  if (!displayUser) return <div className="py-12 text-center text-gray-400">用户不存在</div>

  const currentTabFeed = tab === 'posts' ? userPosts : tab === 'likes' ? likedPosts : bookmarkedPosts

  return (
    <div>
      {onClose && (
        <header className="sticky top-0 z-10 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-700 px-4 py-3 flex items-center gap-3">
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100">←</button>
          <h1 className="text-lg font-bold truncate">{displayUser.display_name || displayUser.username}</h1>
        </header>
      )}

      {/* Cover */}
      <div className="h-32 bg-gradient-to-r from-blue-400 to-purple-500" />

      <div className="px-4 -mt-12 mb-4">
        <div className="flex justify-between items-end">
          <div className="relative">
            {displayUser.avatar ? (
              <img src={displayUser.avatar} alt="" className="w-24 h-24 rounded-full object-cover border-4 border-white shadow-sm" />
            ) : (
              <div className="w-24 h-24 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white text-2xl font-bold border-4 border-white shadow-sm">
                {(displayUser.display_name || displayUser.username || 'U').charAt(0).toUpperCase()}
              </div>
            )}
            {isOwn && !editing && (
              <button onClick={() => document.getElementById('quick-avatar-input')?.click()}
                className="absolute bottom-0 right-0 w-8 h-8 bg-gray-800 hover:bg-black text-white rounded-full flex items-center justify-center border-2 border-white transition-colors shadow"
                title="更换头像">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                </svg>
              </button>
            )}
            <QuickAvatarUpload onUploaded={reloadProfile} />
          </div>
          {isOwn && !editing && (
            <div className="flex gap-2">
              {displayUser?.user_type === 'institution' ? (
                <button onClick={() => setShowRecruit(true)}
                  className="bg-green-500 hover:bg-green-600 text-white font-bold text-sm rounded-full px-5 py-2 transition-colors shadow-sm">
                  💼 发布招聘
                </button>
              ) : (
                <button onClick={() => setShowJobSeek(true)}
                  className="bg-blue-500 hover:bg-blue-600 text-white font-bold text-sm rounded-full px-5 py-2 transition-colors shadow-sm">
                  📋 发布求职
                </button>
              )}
              <button onClick={() => setEditing(true)}
                className="border border-gray-300 dark:border-gray-600 rounded-full px-4 py-1.5 font-bold text-sm hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors flex items-center gap-1.5"
                title="编辑个人资料">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                <span className="hidden sm:inline">设置</span>
              </button>
            </div>
          )}
          {!isOwn && (
            <div className="flex gap-2">
              <button onClick={() => onFollow?.(profileId)}
                className={`font-bold text-sm rounded-full px-5 py-2 transition-colors shadow-sm ${
                  isFollowing ? 'border border-gray-300 hover:bg-red-50 hover:text-red-600 hover:border-red-300' : 'bg-blue-500 hover:bg-blue-600 text-white'
                }`}>
                {isFollowing ? '✓ 已关注' : '+ 关注'}
              </button>
              {onMessageClick && (
                <button onClick={() => onMessageClick(displayUser)}
                  className="bg-blue-500 hover:bg-blue-600 text-white font-bold text-sm rounded-full px-5 py-2 transition-colors shadow-sm">
                  💬 发私信
                </button>
              )}
            </div>
          )}
        </div>

        {/* ── Edit mode panel (independent, below avatar area) ── */}
        {isOwn && editing && (
          <div className="mt-6 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl shadow-sm overflow-hidden">
            {/* Tab bar */}
            <div className="flex border-b border-gray-100">
              <button onClick={() => setSettingsTab('profile')}
                className={`flex-1 py-3 text-sm font-medium text-center border-b-2 transition-colors ${
                  settingsTab === 'profile' ? 'border-blue-500 text-blue-600 bg-blue-50/30' : 'border-transparent text-gray-500 hover:text-gray-700 hover:bg-gray-50'
                }`}>📝 个人资料</button>
              <button onClick={() => setSettingsTab('settings')}
                className={`flex-1 py-3 text-sm font-medium text-center border-b-2 transition-colors ${
                  settingsTab === 'settings' ? 'border-blue-500 text-blue-600 bg-blue-50/30' : 'border-transparent text-gray-500 hover:text-gray-700 hover:bg-gray-50'
                }`}>🔐 账号设置</button>
              <button onClick={() => setSettingsTab('verification')}
                className={`flex-1 py-3 text-sm font-medium text-center border-b-2 transition-colors ${
                  settingsTab === 'verification' ? 'border-blue-500 text-blue-600 bg-blue-50/30' : 'border-transparent text-gray-500 hover:text-gray-700 hover:bg-gray-50'
                }`}>🛡 实名认证</button>
            </div>
            {/* Tab content */}
            <div className="p-5">
              {settingsTab === 'profile' && (
                <EditProfilePanel user={displayUser} apiCall={apiCall} onDone={() => { setEditing(false); reloadProfile(); onUpdateProfile({}) }} />
              )}
              {settingsTab === 'settings' && (
                <SettingsPanel apiCall={apiCall} onSuccess={() => setSettingsTab('profile')} />
              )}
              {settingsTab === 'verification' && (
                <VerificationPanel apiCall={apiCall} onReload={reloadProfile} />
              )}
            </div>
          </div>
        )}

        {!editing && (
          <>
            <h2 className="font-extrabold text-xl mt-2">{displayUser.display_name || displayUser.username}</h2>
            <p className="text-gray-500 text-sm">@{displayUser.username?.replace(/^@/, '')}</p>
            {displayUser.user_type && (
              <span className="inline-block mt-1 text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">
                {USER_TYPE_LABELS[displayUser.user_type] || displayUser.user_type}
              </span>
            )}
            <p className="mt-2 text-sm text-gray-900">{displayUser.bio || '暂无简介'}</p>
            <div className="flex gap-4 mt-2 text-sm text-gray-500">
              <span><strong className="text-gray-900">{followingCount}</strong> 关注</span>
              <span><strong className="text-gray-900">{followerCount}</strong> 粉丝</span>
            </div>

            {/* Resume section (non-institution users) */}
            {(() => {
              const ut = (displayUser?.user_type || '').trim()
              if (ut === 'institution') return null
              return (
                <ResumeSection user={displayUser} isOwn={isOwn} apiCall={apiCall}
                  onView={() => setShowResumeView(true)} onReload={reloadProfile} />
              )
            })()}

            {/* Institution section */}
            {(() => {
              const ut = (displayUser?.user_type || '').trim()
              if (ut !== 'institution') return null
              return (
                <InstitutionSection user={displayUser} isOwn={isOwn} apiCall={apiCall} />
              )
            })()}

            {/* ── Tabs ── */}
            <div className="mt-5 border-b border-gray-200">
              <div className="flex">
                <button onClick={() => setTab('posts')}
                  className={`flex-1 py-3 text-sm font-medium text-center border-b-2 transition-colors ${tab === 'posts' ? 'border-blue-500 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
                  📝 帖子
                </button>
                {isOwn && (
                  <button onClick={() => setTab('likes')}
                    className={`flex-1 py-3 text-sm font-medium text-center border-b-2 transition-colors ${tab === 'likes' ? 'border-blue-500 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
                    ♥ 点赞
                  </button>
                )}
                {isOwn && (
                  <button onClick={() => setTab('bookmarks')}
                    className={`flex-1 py-3 text-sm font-medium text-center border-b-2 transition-colors ${tab === 'bookmarks' ? 'border-blue-500 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
                    🔖 收藏
                  </button>
                )}
                <button onClick={() => setTab('following')}
                  className={`flex-1 py-3 text-sm font-medium text-center border-b-2 transition-colors ${tab === 'following' ? 'border-blue-500 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
                  👥 关注
                </button>
              </div>
            </div>

            {/* Tab content */}
            {tab === 'following' ? (
              <div>
                {followingUsers.length === 0 ? (
                  <div className="text-center py-12 text-gray-400 text-sm">暂未关注任何人</div>
                ) : (
                  followingUsers.map(u => (
                    <div key={u.id} className="flex items-center gap-3 px-4 py-3 border-b border-gray-50 hover:bg-gray-50 cursor-pointer transition-colors"
                      onClick={() => onUserClick?.(u.id)}>
                      <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white text-sm font-bold shrink-0">
                        {(u.name || u.id).charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-gray-900 truncate">{u.name}</p>
                        <p className="text-xs text-gray-400">{u.handle}</p>
                      </div>
                      <button onClick={(e) => { e.stopPropagation(); onFollow?.(u.id) }}
                        className={`text-xs font-bold rounded-full px-3 py-1 transition-colors ${
                          followingSet.has(u.id) ? 'border border-gray-300 hover:bg-red-50 hover:text-red-600' : 'bg-blue-500 text-white hover:bg-blue-600'
                        }`}>
                        {followingSet.has(u.id) ? '已关注' : '+ 关注'}
                      </button>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <FeedList
                feed={currentTabFeed}
                currentUserId={currentUserId}
              onDelete={onDelete}
              onLike={onLike}
              onComment={onComment}
              
              onBookmark={onBookmark}
              onHashtagClick={onHashtagClick}
              onUserClick={onUserClick}
            />
            )}
          </>
        )}
      </div>

      {/* Job post modals */}
      {showJobSeek && <JobSeekModal onClose={() => setShowJobSeek(false)} onSaved={reloadProfile} />}
      {showRecruit && <RecruitModal onClose={() => setShowRecruit(false)} onSaved={reloadProfile} />}

      {/* Resume view modal */}
      {showResumeView && <ResumeViewModal user={displayUser} onClose={() => setShowResumeView(false)} />}
    </div>
  )
}

// ── Edit Profile Panel (inline) ──
function EditProfilePanel({ user, apiCall, onDone }) {
  const [form, setForm] = useState({
    displayName: user.display_name || '', phone: user.phone || '',
    province: user.province || '', city: user.city || '',
    bio: user.bio || '', userType: user.user_type || ''
  })
  // SMS verification state
  const [phoneInput, setPhoneInput] = useState(user.phone || '')
  const [phoneVerified, setPhoneVerified] = useState(!!user.phone_verified_at)
  const [smsCode, setSmsCode] = useState('')
  const [smsSent, setSmsSent] = useState(false)
  const [smsSending, setSmsSending] = useState(false)
  const [smsVerifying, setSmsVerifying] = useState(false)
  const [smsError, setSmsError] = useState('')
  const [smsCountdown, setSmsCountdown] = useState(0)

  // Countdown timer
  useEffect(() => {
    if (smsCountdown <= 0) return
    const t = setInterval(() => setSmsCountdown(c => c - 1), 1000)
    return () => clearInterval(t)
  }, [smsCountdown])

  const handleSendSms = async () => {
    if (!/^1[3-9]\d{9}$/.test(phoneInput)) { setSmsError('请输入有效的11位手机号码'); return }
    setSmsSending(true); setSmsError('')
    try {
      await apiCall('/api/auth/send-sms-code', { method: 'POST', body: JSON.stringify({ phone: phoneInput }) })
      setSmsSent(true); setSmsCountdown(60)
    } catch (e) { setSmsError(e.message) }
    finally { setSmsSending(false) }
  }

  const handleVerifySms = async () => {
    if (smsCode.length !== 6) return
    setSmsVerifying(true); setSmsError('')
    try {
      await apiCall('/api/auth/bind-phone', { method: 'POST', body: JSON.stringify({ phone: phoneInput, code: smsCode }) })
      setPhoneVerified(true)
      setForm(p => ({ ...p, phone: phoneInput }))
      setSmsSent(false); setSmsCode('')
    } catch (e) { setSmsError(e.message) }
    finally { setSmsVerifying(false) }
  }

  const save = async () => {
    try {
      await apiCall('/api/profile', { method: 'PUT', body: JSON.stringify(form) })
      onDone()
    } catch (e) { toast(e.message, 'error') }
  }

  return (
    <div className="w-full space-y-4">
      {/* Name */}
      <div>
        <label className="block text-xs font-medium text-gray-500 mb-1.5">名称</label>
        <input value={form.displayName} onChange={e => setForm(p => ({...p, displayName: e.target.value}))} placeholder="显示名称"
          className="w-full px-3.5 py-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg text-sm dark:text-white outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-100 placeholder:text-gray-300 dark:placeholder:text-gray-500" />
      </div>

      {/* Province & City */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1.5">省份</label>
          <input value={form.province} onChange={e => setForm(p => ({...p, province: e.target.value}))} placeholder="省份"
            className="w-full px-3.5 py-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg text-sm dark:text-white outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-100 placeholder:text-gray-300 dark:placeholder:text-gray-500" />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1.5">城市</label>
          <input value={form.city} onChange={e => setForm(p => ({...p, city: e.target.value}))} placeholder="城市"
            className="w-full px-3.5 py-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg text-sm dark:text-white outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-100 placeholder:text-gray-300 dark:placeholder:text-gray-500" />
        </div>
      </div>

      {/* Phone with SMS verification */}
      <div>
        <label className="block text-xs font-medium text-gray-500 mb-1.5">手机号</label>
        <div className="flex gap-2">
          <input value={phoneInput} onChange={e => setPhoneInput(e.target.value.replace(/\D/g, '').slice(0, 11))}
            placeholder="手机号" disabled={phoneVerified}
            className="flex-1 px-3.5 py-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg text-sm dark:text-white outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-100 placeholder:text-gray-300 dark:placeholder:text-gray-500 disabled:bg-gray-50 dark:disabled:bg-gray-700 disabled:text-gray-400 dark:disabled:text-gray-500" />
          {phoneVerified ? (
            <span className="shrink-0 px-3 py-2.5 text-sm text-green-600 font-medium">✓ 已验证</span>
          ) : !smsSent ? (
            <button onClick={handleSendSms} disabled={smsSending || phoneInput.length !== 11}
              className="shrink-0 px-4 py-2.5 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 text-white text-sm font-bold rounded-lg transition-all active:scale-[0.98]">
              {smsSending ? '发送中...' : '发送验证码'}
            </button>
          ) : null}
        </div>
        {smsError && <p className="text-xs text-red-500 mt-1">{smsError}</p>}
        {smsSent && !phoneVerified && (
          <div className="mt-2 flex gap-2">
            <input type="text" value={smsCode} onChange={e => setSmsCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="6位验证码" maxLength={6}
              className="flex-1 px-3.5 py-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg text-sm dark:text-white text-center tracking-[0.5em] outline-none focus:border-green-400 focus:ring-2 focus:ring-green-100" />
            <button onClick={handleVerifySms} disabled={smsVerifying || smsCode.length !== 6}
              className="shrink-0 px-4 py-2.5 bg-green-500 hover:bg-green-600 disabled:opacity-50 text-white text-sm font-bold rounded-lg transition-all active:scale-[0.98]">
              {smsVerifying ? '验证中...' : '验证'}
            </button>
            {smsCountdown > 0 ? (
              <span className="self-center text-xs text-gray-400">{smsCountdown}秒后重发</span>
            ) : (
              <button onClick={handleSendSms} disabled={smsSending}
                className="shrink-0 text-xs text-blue-500 hover:underline self-center">重发</button>
            )}
          </div>
        )}
      </div>

      {/* Bio */}
      <div>
        <label className="block text-xs font-medium text-gray-500 mb-1.5">简介</label>
        <textarea value={form.bio} onChange={e => setForm(p => ({...p, bio: e.target.value}))} placeholder="介绍一下自己..."
          rows={3}
          className="w-full px-3.5 py-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg text-sm dark:text-white outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-100 placeholder:text-gray-300 dark:placeholder:text-gray-500 resize-none" />
      </div>

      {/* User type */}
      <div>
        <label className="block text-xs font-medium text-gray-500 mb-1.5">用户类型</label>
        <select value={form.userType} onChange={e => setForm(p => ({...p, userType: e.target.value}))}
          className="w-full px-3.5 py-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg text-sm dark:text-white outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-100">
          <option value="">普通用户</option>
          <option value="tech">医疗技术人员</option>
          <option value="institution">医疗机构</option>
        </select>
      </div>

      {/* Buttons */}
      <div className="flex gap-3 pt-2">
        <button onClick={() => onDone()}
          className="flex-1 py-2.5 border border-gray-200 dark:border-gray-600 rounded-xl font-bold text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors active:scale-[0.98]">
          取消
        </button>
        <button onClick={save}
          className="flex-1 py-2.5 bg-gray-900 hover:bg-gray-800 text-white rounded-xl font-bold text-sm transition-colors active:scale-[0.98]">
          保存
        </button>
      </div>
    </div>
  )
}

// ── Resume Section (tech users — control panel for self) ──
function ResumeSection({ user, isOwn, apiCall, onView, onReload }) {
  const jobSeek = (() => {
    try { return typeof user.job_seek === 'string' ? JSON.parse(user.job_seek) : (user.job_seek || null) }
    catch { return null }
  })()

  const hasResume = jobSeek && (jobSeek.title || jobSeek.skills || jobSeek.experience || jobSeek.education)
  const isVisible = !!(jobSeek && jobSeek.visible)

  const toggleVisibility = async () => {
    const nextVisible = !isVisible
    try {
      const updated = { ...jobSeek, visible: nextVisible }
      await apiCall('/api/profile/job-seek', { method: 'PUT', body: JSON.stringify(updated) })
      onReload()
    } catch (e) { toast(e.message, 'error') }
  }

  // Others only see if visible and they're an institution type
  if (!isOwn) {
    // For now, only show if job_seek has visible=true (any user type can see if public)
    // TODO: restrict to institution only if needed
    if (!hasResume || !isVisible) return null
    return (
      <div className="mt-4 p-4 bg-gray-50 rounded-xl">
        <h3 className="font-bold text-sm mb-2">📋 个人简历</h3>
        <div className="text-sm space-y-1">
          {jobSeek.title && <p><span className="text-gray-500">求职意向：</span>{jobSeek.title}</p>}
          {jobSeek.skills && <p><span className="text-gray-500">技能：</span>{jobSeek.skills}</p>}
          {jobSeek.experience && <p className="whitespace-pre-wrap"><span className="text-gray-500">经历：</span>{jobSeek.experience}</p>}
          {jobSeek.education && <p><span className="text-gray-500">教育：</span>{jobSeek.education}</p>}
          {jobSeek.salary && <p><span className="text-gray-500">期望薪资：</span>{jobSeek.salary} · {jobSeek.type}</p>}
        </div>
      </div>
    )
  }

  // Self view: show control buttons only
  return (
    <div className="mt-4 p-4 bg-gray-50 rounded-xl">
      <div className="flex justify-between items-center">
        <h3 className="font-bold text-sm">📋 个人简历</h3>
        <div className="flex gap-2">
          {hasResume && (
            <button onClick={onView}
              className="text-xs px-3 py-1 rounded-full border border-blue-300 text-blue-600 hover:bg-blue-50 transition-colors">
              👁 查看
            </button>
          )}
          {hasResume && (
            <button onClick={toggleVisibility}
              className={`text-xs px-3 py-1 rounded-full transition-colors ${isVisible ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-gray-200 text-gray-600 hover:bg-gray-300'}`}>
              {isVisible ? '🔓 已公开' : '🔒 已隐藏'}
            </button>
          )}
        </div>
      </div>
      <p className="text-xs text-gray-400 mt-2">
        {hasResume ? (
          <>已有简历 · {isVisible ? '对外可见' : '仅自己可见'}</>
        ) : (
          '暂未创建简历，点击上方 📋 发布求职 来创建'
        )}
      </p>
    </div>
  )
}

// ── Resume View Modal (read-only) ──
function ResumeViewModal({ user, onClose }) {
  const jobSeek = (() => {
    try { return typeof user.job_seek === 'string' ? JSON.parse(user.job_seek) : (user.job_seek || null) }
    catch { return null }
  })()

  if (!jobSeek) return null

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[5vh]" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
      <div className="relative bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-lg p-6 max-h-[85vh] overflow-y-auto animate-fadeIn">
        <button onClick={onClose} className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400">✕</button>
        <h2 className="text-xl font-bold mb-4">📋 个人简历</h2>

        <div className="space-y-3 text-sm">
          {jobSeek.title && (
            <div>
              <span className="text-gray-500 font-medium">求职意向</span>
              <p className="mt-0.5 text-gray-900">{jobSeek.title}</p>
            </div>
          )}
          {jobSeek.skills && (
            <div>
              <span className="text-gray-500 font-medium">专业技能</span>
              <p className="mt-0.5 text-gray-900">{jobSeek.skills}</p>
            </div>
          )}
          {jobSeek.experience && (
            <div>
              <span className="text-gray-500 font-medium">工作经历</span>
              <p className="mt-0.5 text-gray-900 whitespace-pre-wrap">{jobSeek.experience}</p>
            </div>
          )}
          {jobSeek.education && (
            <div>
              <span className="text-gray-500 font-medium">教育背景</span>
              <p className="mt-0.5 text-gray-900">{jobSeek.education}</p>
            </div>
          )}
          {(jobSeek.salary || jobSeek.type) && (
            <div>
              <span className="text-gray-500 font-medium">工作期望</span>
              <p className="mt-0.5 text-gray-900">{jobSeek.salary || '-'} · {jobSeek.type || '-'}</p>
            </div>
          )}
          {jobSeek.images && jobSeek.images.length > 0 && (
            <div>
              <span className="text-gray-500 font-medium">作品/证书（{jobSeek.images.length}张）</span>
              <div className="flex gap-2 mt-1 flex-wrap">
                {jobSeek.images.map((img, i) => (
                  <img key={i} src={img} alt="" className="w-24 h-24 rounded-lg object-cover border" />
                ))}
              </div>
            </div>
          )}
          <div className="pt-2 border-t">
            <span className={`text-xs px-2 py-0.5 rounded-full ${jobSeek.visible ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'}`}>
              {jobSeek.visible ? '🔓 对外可见' : '🔒 已隐藏'}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Institution Section ──
function InstitutionSection({ user, isOwn, apiCall }) {
  const [editing, setEditing] = useState(false)
  const { toast } = useToast()
  const [info, setInfo] = useState(() => {
    try { return typeof user.institutionInfo === 'string' ? JSON.parse(user.institutionInfo) : (user.institutionInfo || {}) }
    catch { return {} }
  })
  const [show, setShow] = useState(!!user.show_hiring)
  const [form, setForm] = useState({ name: info.name || '', type: info.type || '', scale: info.scale || '', hiring: info.hiring || '', contact: info.contact || '' })

  const toggle = async () => {
    try { const r = await apiCall('/api/profile/toggle/hiring', { method: 'PUT' }); setShow(!!r.show_hiring) }
    catch (e) { toast(e.message, 'error') }
  }

  const save = async () => {
    try { await apiCall('/api/profile/institution', { method: 'PUT', body: JSON.stringify(form) }); setInfo(form); setEditing(false) }
    catch (e) { toast(e.message, 'error') }
  }

  if (!show && !isOwn) return null

  return (
    <div className="mt-4 p-4 bg-gray-50 rounded-xl">
      <div className="flex justify-between items-center mb-2">
        <h3 className="font-bold text-sm">🏥 机构信息</h3>
        {isOwn && <button onClick={toggle} className={`text-xs px-2 py-1 rounded-full ${show ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'}`}>{show ? '已公开' : '已隐藏'}</button>}
      </div>
      {editing ? (
        <div className="space-y-2">
          <input value={form.name} onChange={e => setForm(p => ({...p, name: e.target.value}))} placeholder="机构名称" className="w-full px-2 py-1.5 border rounded text-sm" />
          <input value={form.type} onChange={e => setForm(p => ({...p, type: e.target.value}))} placeholder="机构类型（如口腔诊所）" className="w-full px-2 py-1.5 border rounded text-sm" />
          <input value={form.scale} onChange={e => setForm(p => ({...p, scale: e.target.value}))} placeholder="规模（如 20-50人）" className="w-full px-2 py-1.5 border rounded text-sm" />
          <textarea value={form.hiring} onChange={e => setForm(p => ({...p, hiring: e.target.value}))} placeholder="招聘需求" rows={2} className="w-full px-2 py-1.5 border rounded text-sm resize-none" />
          <input value={form.contact} onChange={e => setForm(p => ({...p, contact: e.target.value}))} placeholder="联系方式" className="w-full px-2 py-1.5 border rounded text-sm" />
          <div className="flex gap-2">
            <button onClick={() => setEditing(false)} className="flex-1 py-1.5 border border-gray-300 dark:border-gray-600 rounded-full text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800">取消</button>
            <button onClick={save} className="flex-1 py-1.5 bg-blue-500 text-white rounded-full text-sm">保存</button>
          </div>
        </div>
      ) : info.name ? (
        <div className="text-sm space-y-1">
          <p><span className="text-gray-500">名称：</span>{info.name}</p>
          {info.type && <p><span className="text-gray-500">类型：</span>{info.type}</p>}
          {info.scale && <p><span className="text-gray-500">规模：</span>{info.scale}</p>}
          {info.hiring && <p><span className="text-gray-500">招聘：</span>{info.hiring}</p>}
          {info.contact && <p><span className="text-gray-500">联系：</span>{info.contact}</p>}
          {isOwn && <button onClick={() => setEditing(true)} className="text-blue-500 text-xs mt-1 hover:underline">编辑机构信息</button>}
        </div>
      ) : (
        <p className="text-sm text-gray-400">{isOwn ? '点击编辑机构信息' : '暂无机构信息'}</p>
      )}
      {isOwn && !info.name && (
        <button onClick={() => setEditing(true)} className="text-blue-500 text-xs hover:underline">+ 编辑机构信息</button>
      )}
    </div>
  )
}

export default memo(Profile)

// ── Real-Name Verification Panel (for Profile settings) ──
function VerificationPanel({ apiCall, onReload }) {
  const { toast } = useToast()
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [realName, setRealName] = useState('')
  const [idCard, setIdCard] = useState('')
  const [idCardFront, setIdCardFront] = useState(null)
  const [idCardBack, setIdCardBack] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    apiCall('/api/verification/status')
      .then(s => { setStatus(s); setLoading(false) })
      .catch(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-8 text-center text-gray-400 text-sm">加载中...</div>

  // Already verified
  if (status?.verified) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2 mb-4 pt-2">
          <div className="w-8 h-8 rounded-lg bg-green-50 flex items-center justify-center">🛡</div>
          <div>
            <h3 className="text-sm font-bold text-gray-900">实名认证</h3>
            <p className="text-xs text-gray-400">已完成</p>
          </div>
        </div>
        <div className="bg-green-50 border border-green-100 rounded-xl p-4 space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-gray-500">真实姓名</span><span className="font-medium">{status.realName}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-gray-500">身份证</span><span className="font-medium">****{status.idCardLast4}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-gray-500">认证时间</span><span className="font-medium text-green-600">{new Date(status.verifiedAt).toLocaleDateString()}</span>
          </div>
        </div>
        <p className="text-center text-green-600 dark:text-green-400 text-sm font-medium">✓ 已通过实名认证</p>
      </div>
    )
  }

  // Submitted, waiting for review
  if (status?.realName) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2 mb-4 pt-2">
          <div className="w-8 h-8 rounded-lg bg-yellow-50 flex items-center justify-center">⏳</div>
          <div>
            <h3 className="text-sm font-bold text-gray-900">实名认证</h3>
            <p className="text-xs text-gray-400">审核中</p>
          </div>
        </div>
        <div className="bg-yellow-50 border border-yellow-100 rounded-xl p-4 space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-gray-500">真实姓名</span><span className="font-medium">{status.realName}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-gray-500">身份证</span><span className="font-medium">****{status.idCardLast4}</span>
          </div>
        </div>
        <p className="text-center text-yellow-600 text-sm">⏳ 实名信息已提交，等待管理员审核</p>
      </div>
    )
  }

  // Not submitted yet — show form
  const submitVerification = async () => {
    if (!realName.trim()) { setError('请输入真实姓名'); return }
    if (!idCard.trim()) { setError('请输入身份证号'); return }
    if (!/^[1-9]\d{5}(18|19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(idCard)) {
      setError('请输入有效的18位身份证号码'); return
    }
    setError('')
    setSubmitting(true)
    try {
      const fd = new FormData()
      fd.append('realName', realName.trim())
      fd.append('idCard', idCard.trim().toUpperCase())
      if (idCardFront) fd.append('idCardFront', idCardFront)
      if (idCardBack) fd.append('idCardBack', idCardBack)
      await apiCall('/api/verification/submit', { method: 'POST', body: fd })
      toast('实名信息已提交，等待审核', 'success')
      // Reload status
      const s = await apiCall('/api/verification/status')
      setStatus(s)
      onReload()
    } catch (err) {
      setError(err.message || '提交失败')
    } finally {
      setSubmitting(false)
    }
  }

  const lbl = 'block text-xs font-medium text-gray-500 mb-1'
  const inp = 'w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-600 rounded-lg outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 dark:bg-gray-700 dark:text-white'

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-4 pt-2">
        <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center">🛡</div>
        <div>
          <h3 className="text-sm font-bold text-gray-900">实名认证</h3>
          <p className="text-xs text-gray-400">提交后由管理员审核，通过后获得认证标识</p>
        </div>
      </div>

      {error && <div className="px-3 py-2 bg-red-50 dark:bg-red-900/30 border border-red-100 dark:border-red-800 text-red-600 dark:text-red-400 text-xs rounded-lg">{error}</div>}

      <div>
        <label className={lbl}>真实姓名</label>
        <input type="text" value={realName} onChange={e => setRealName(e.target.value)}
          className={inp} placeholder="请输入真实姓名" />
      </div>
      <div>
        <label className={lbl}>身份证号</label>
        <input type="text" value={idCard} onChange={e => setIdCard(e.target.value.replace(/\s/g, '').slice(0, 18))}
          className={inp} placeholder="18 位身份证号码" />
      </div>

      {/* ID card photo upload */}
      <div>
        <label className={lbl}>身份证照片（选填，可加快审核）</label>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <p className="text-xs text-gray-400 mb-1">人像面（正面）</p>
            <label className={`flex flex-col items-center justify-center border-2 border-dashed rounded-xl cursor-pointer transition-colors h-24 ${idCardFront ? 'border-green-400 bg-green-50 dark:bg-green-900/20' : 'border-gray-300 dark:border-gray-600 hover:border-blue-400'}`}>
              {idCardFront
                ? <span className="text-green-600 dark:text-green-400 text-sm">✓ 已选择</span>
                : <span className="text-gray-400 text-xs">点击上传</span>}
              <input type="file" accept="image/*" className="hidden"
                onChange={e => setIdCardFront(e.target.files?.[0] || null)} />
            </label>
          </div>
          <div>
            <p className="text-xs text-gray-400 mb-1">国徽面（反面）</p>
            <label className={`flex flex-col items-center justify-center border-2 border-dashed rounded-xl cursor-pointer transition-colors h-24 ${idCardBack ? 'border-green-400 bg-green-50 dark:bg-green-900/20' : 'border-gray-300 dark:border-gray-600 hover:border-blue-400'}`}>
              {idCardBack
                ? <span className="text-green-600 dark:text-green-400 text-sm">✓ 已选择</span>
                : <span className="text-gray-400 text-xs">点击上传</span>}
              <input type="file" accept="image/*" className="hidden"
                onChange={e => setIdCardBack(e.target.files?.[0] || null)} />
            </label>
          </div>
        </div>
      </div>

      <button onClick={submitVerification} disabled={submitting}
        className="w-full py-2.5 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 text-white font-bold rounded-xl transition-all active:scale-[0.98] text-sm">
        {submitting ? '提交中...' : '提交实名认证'}
      </button>
      <p className="text-xs text-gray-400 text-center">你的信息将被安全存储，仅用于实名审核</p>
    </div>
  )
}

// ── Quick Avatar Upload (hidden input + auto-save) ──
function QuickAvatarUpload({ onUploaded }) {
  const { apiCall } = useAuth()
  const { toast } = useToast()
  const handleFile = async (e) => {
    const f = e.target.files?.[0]
    if (!f) return
    const reader = new FileReader()
    reader.onload = async () => {
      try {
        await apiCall('/api/profile', { method: 'PUT', body: JSON.stringify({ avatar: reader.result }) })
        onUploaded()
      } catch (err) { toast(err.message, 'error') }
    }
    reader.readAsDataURL(f)
  }
  return <input id="quick-avatar-input" type="file" accept="image/*" className="hidden" onChange={handleFile} />
}

// ── Settings Panel (password change) ──
function SettingsPanel({ apiCall, onSuccess }) {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')

  const save = async () => {
    setMsg(''); setError('')
    if (!form.currentPassword || !form.newPassword || !form.confirmPassword) {
      setError('请填写所有字段'); return
    }
    if (form.newPassword.length < 6) {
      setError('新密码至少 6 个字符'); return
    }
    if (form.newPassword !== form.confirmPassword) {
      setError('两次密码输入不一致'); return
    }

    try {
      const res = await apiCall('/api/profile/password', {
        method: 'PUT', body: JSON.stringify({
          currentPassword: form.currentPassword,
          newPassword: form.newPassword
        })
      })
      setMsg(res.message || '密码修改成功')
      setForm({ currentPassword: '', newPassword: '', confirmPassword: '' })
      setTimeout(() => onSuccess?.(), 1500)
    } catch (e) {
      setError(e.message)
    }
  }

  return (
    <div className="w-full">
      {/* Header */}
      <div className="flex items-center gap-2 mb-6 pt-2">
        <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center">
          <svg className="w-4 h-4 text-blue-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
        </div>
        <div>
          <h3 className="text-sm font-bold text-gray-900">修改密码</h3>
          <p className="text-xs text-gray-400">定期更换密码可提升账户安全性</p>
        </div>
      </div>

      {/* Alert messages */}
      {msg && (
        <div className="mb-4 px-4 py-3 bg-green-50 border border-green-100 text-green-700 text-sm rounded-xl flex items-center gap-2.5">
          <svg className="w-4 h-4 shrink-0 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {msg}
        </div>
      )}
      {error && (
        <div className="mb-4 px-4 py-3 bg-red-50 border border-red-100 text-red-600 text-sm rounded-xl flex items-center gap-2.5">
          <svg className="w-4 h-4 shrink-0 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {error}
        </div>
      )}

      {/* Form card */}
      <div className="bg-gray-50 dark:bg-gray-800/50 rounded-xl p-5 space-y-4">
        {/* Current password */}
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1.5">当前密码</label>
          <input type="password" value={form.currentPassword}
            onChange={e => setForm(p => ({...p, currentPassword: e.target.value}))}
            placeholder="输入当前密码"
            className="w-full px-3.5 py-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg text-sm dark:text-white outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-100 placeholder:text-gray-300 dark:placeholder:text-gray-500" />
        </div>

        {/* Divider */}
        <div className="border-t border-gray-200" />

        {/* New password */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1.5">新密码</label>
            <input type="password" value={form.newPassword}
              onChange={e => setForm(p => ({...p, newPassword: e.target.value}))}
              placeholder="至少 6 位"
              className="w-full px-3.5 py-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg text-sm dark:text-white outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-100 placeholder:text-gray-300 dark:placeholder:text-gray-500" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1.5">确认新密码</label>
            <input type="password" value={form.confirmPassword}
              onChange={e => setForm(p => ({...p, confirmPassword: e.target.value}))}
              placeholder="再次输入"
              className="w-full px-3.5 py-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg text-sm dark:text-white outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-100 placeholder:text-gray-300 dark:placeholder:text-gray-500" />
          </div>
        </div>

        {/* Hint */}
        {form.newPassword && form.newPassword.length < 6 && (
          <p className="text-xs text-amber-500 flex items-center gap-1">
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            密码长度至少 6 个字符
          </p>
        )}

        {/* Password strength indicator */}
        {form.newPassword && form.newPassword.length >= 6 && (
          <div className="flex items-center gap-2">
            <div className="flex-1 h-1.5 bg-gray-200 rounded-full overflow-hidden">
              <div className={`h-full rounded-full transition-all duration-300 ${
                form.newPassword.length < 8 ? 'w-1/3 bg-red-400' :
                form.newPassword.length < 12 ? 'w-2/3 bg-yellow-400' : 'w-full bg-green-400'
              }`} />
            </div>
            <span className="text-xs text-gray-400 shrink-0">
              {form.newPassword.length < 8 ? '弱' : form.newPassword.length < 12 ? '中' : '强'}
            </span>
          </div>
        )}
      </div>

      {/* Action */}
      <button onClick={save}
        className="mt-5 w-full py-2.5 bg-gray-900 hover:bg-gray-800 text-white text-sm font-bold rounded-xl transition-colors shadow-sm active:scale-[0.98]">
        确认修改
      </button>
    </div>
  )
}
