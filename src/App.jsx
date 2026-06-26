import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from 'react'
import { Routes, Route, useNavigate, useLocation, useParams } from 'react-router-dom'
import Sidebar from './components/Sidebar.jsx'
import Header from './components/Header.jsx'
import FeedList from './components/FeedList.jsx'
import Trending from './components/Trending.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import MobileTabBar from './components/MobileTabBar.jsx'
import RightSidebarDrawer from './components/RightSidebarDrawer.jsx'
import ShareModal from './components/ShareModal.jsx'
import { useAuth } from './context/AuthContext.jsx'
import { useToast } from './context/ToastContext.jsx'
import { useFeed } from './hooks/useFeed.js'
import { useFollowing } from './hooks/useFollowing.js'
import { useNotifications } from './hooks/useNotifications.js'
import { useDarkMode } from './hooks/useDarkMode.js'
import { useTrendingHashtags } from './hooks/useTrendingHashtags.js'
import { usePushNotifications } from './hooks/usePushNotifications.js'
import { useWebSocket } from './hooks/useWebSocket.js'

// ── Lazy-loaded page components ──
const PostModal = lazy(() => import('./components/PostModal.jsx'))
const ArticleModal = lazy(() => import('./components/ArticleModal.jsx'))
const PostDetailModal = lazy(() => import('./components/PostDetailModal.jsx'))
const AuthModal = lazy(() => import('./components/AuthModal.jsx'))
const TalentPage = lazy(() => import('./components/TalentPage.jsx'))
const JobsPage_New = lazy(() => import('./components/JobsPage.jsx'))
const AdminPage = lazy(() => import('./components/AdminPage.jsx'))
const BookmarksPage = lazy(() => import('./components/BookmarksPage.jsx'))
const Explore = lazy(() => import('./components/Explore.jsx'))
const Notifications = lazy(() => import('./components/Notifications.jsx'))
const Profile = lazy(() => import('./components/Profile.jsx'))
const MessagesPage = lazy(() => import('./components/MessagesPage.jsx'))
const CreatorPage = lazy(() => import('./components/CreatorPage.jsx'))
const CoinShopPage = lazy(() => import('./components/CoinShopPage.jsx'))
const InvitePage = lazy(() => import('./components/InvitePage.jsx'))
const LoginRequiredPage = lazy(() => import('./components/LoginRequiredPage.jsx'))
const DicomPage = lazy(() => import('./pages/dicom/DicomPage.jsx'))
const AIMedicalRecordsPage = lazy(() => import('./pages/medical-records/AIMedicalRecordsPage.jsx'))
const AICaseOrganizePage = lazy(() => import('./pages/ai/AICaseOrganizePage.jsx'))

const PageFallback = () => (
  <div className="flex items-center justify-center py-20 text-gray-400">
    <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin mr-3" />
    加载中...
  </div>
)

const LoginRequiredPanel = ({ title, onLogin }) => (
  <Suspense fallback={
    <div className="flex items-center justify-center py-20 text-gray-400">
      <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin mr-3" />
      加载中...
    </div>
  }>
    <LoginRequiredPage title={title} onLogin={onLogin} />
  </Suspense>
)

const DEFAULT_USER = { id: 'me', name: '你', handle: '@you', bio: '正在用 React & Vite 打造酷东西 🚀', avatar: null }
const PROFILE_STORAGE_KEY = 'twitter-feed-profile'

function toClientUserId(id) {
  if (id === undefined || id === null) return 'me'
  const raw = String(id)
  return raw.startsWith('u') ? raw : `u${raw}`
}

// ── Route path to page name mapping ──
const ROUTE_TO_PAGE = {
  '/': 'home', '/explore': 'explore', '/notifications': 'notifications',
  '/messages': 'messages', '/creator': 'creator', '/bookmarks': 'bookmarks',
  '/jobs': 'jobs', '/talent': 'talent', '/admin-jobs': 'admin-jobs',
  '/coin-shop': 'coin-shop', '/admin': 'admin', '/profile': 'profile',
  '/dicom': 'dicom', '/talent-pool': 'talent-pool', '/medical-records/ai': 'medical-records/ai', '/ai/case-organize': 'ai/case-organize',
}

function getPageFromPath(pathname) {
  for (const [route, page] of Object.entries(ROUTE_TO_PAGE)) {
    if (pathname === route || pathname.startsWith(route + '/')) return page
  }
  if (pathname.startsWith('/post/')) return 'home'
  return 'home'
}

export default function App() {
  const { user, loading: authLoading, setUser, logout, isRole, apiCall } = useAuth()
  const { toast } = useToast()
  const { dark, toggle: toggleDark } = useDarkMode()
  const navigate = useNavigate()
  const location = useLocation()

  const currentPage = getPageFromPath(location.pathname)
  const isDicomWorkspace = currentPage === 'dicom'
  const isFullScreenPage = isDicomWorkspace
  const isElectronDicomRuntime = !!(window.electronAPI?.imaging && window.electronAPI?.fs)

  // ── Current user state ──
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const saved = localStorage.getItem(PROFILE_STORAGE_KEY)
      if (saved) return JSON.parse(saved)
    } catch {}
    return DEFAULT_USER
  })

  // ── UI state (declared early — used by useFeed) ──
  const [activeTab, setActiveTab] = useState('for-you')

  const { feed, feedReady, feedError, isFetching, refreshFeed, fetchNextPage, hasNextPage, isFetchingNextPage, handlePost: rawHandlePost, handleArticlePost: rawHandleArticlePost, handleDelete: rawHandleDelete, handleLike: rawHandleLike, handleComment: rawHandleComment, handleBookmark: rawHandleBookmark, handleRetweet: rawHandleRetweet } = useFeed(currentUser, apiCall, !!user, activeTab)
  const { following, handleFollow } = useFollowing()
  const { notifications, markAllRead, unreadCount, startPolling, stopPolling, fetchNotifications, pollBadgeCount, incrementBadge } = useNotifications()

  const scrollHomeToTop = useCallback((behavior = 'smooth') => {
    const scrollOptions = { top: 0, left: 0, behavior }
    window.scrollTo(scrollOptions)
    document.scrollingElement?.scrollTo?.(scrollOptions)
    document.documentElement.scrollTop = 0
    document.body.scrollTop = 0
    document.querySelector('main')?.scrollIntoView({ block: 'start', behavior })
  }, [])

  // ── Sync authUser into currentUser ──
  useEffect(() => {
    if (user) {
      setCurrentUser(prev => ({ ...prev, id: toClientUserId(user.id), name: user.displayName || user.username,
        handle: '@' + user.username, user_type: user.user_type || '', role: user.role || '',
        coinBalance: user.coinBalance ?? prev.coinBalance ?? 0 }))
    }
  }, [user?.id])

  useEffect(() => { try { localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(currentUser)) } catch {} }, [currentUser])

  // ── WebSocket (extracted hook, exponential backoff) ──
  useWebSocket({
    onNotification: () => pollBadgeCount(apiCall),
    onMessage: () => { apiCall('/api/messages/unread/count').then(r => setUnreadMessages(r.count)).catch(() => {}) },
  })

  useEffect(() => {
    const handler = () => { incrementBadge(); pollBadgeCount(apiCall) }
    window.addEventListener('new-notification', handler)
    return () => window.removeEventListener('new-notification', handler)
  }, [pollBadgeCount, apiCall, incrementBadge])

  useEffect(() => {
    if (user) startPolling(apiCall); else stopPolling()
    return () => stopPolling()
  }, [user?.id])

  // ── UI state (showAuthModal must be declared before requireAuth — TDZ) ──
  const [showAuthModal, setShowAuthModal] = useState(false)
  const [authReturnPath, setAuthReturnPath] = useState(null)

  useEffect(() => {
    if (!isElectronDicomRuntime || authLoading || user || location.pathname !== '/dicom') return
    setAuthReturnPath('/dicom')
    setShowAuthModal(true)
    navigate('/', { replace: true })
  }, [isElectronDicomRuntime, authLoading, user, location.pathname, navigate])

  // ── CBCT 工作区「保活」(keep-alive) ──
  // 影像工作区一旦打开就保持挂载，切到首页/消息/创作者等只用 display:none 隐藏，
  // 不卸载、不释放当前患者的体数据 + Mesh + WebGL 上下文；切回来瞬间恢复，零重载。
  // 渲染由 viewer 内的 IntersectionObserver 在隐藏时自动暂停（不空转烧 GPU）。
  // 真正的释放只发生在：① 加载新患者（DesktopDicomPage 内部 releaseNativeHandles）；
  // ② App 退出（组件真正卸载）。导航切换不再触发释放。
  const [dicomEverOpened, setDicomEverOpened] = useState(false)
  useEffect(() => {
    if (isElectronDicomRuntime && isDicomWorkspace && !authLoading && user) setDicomEverOpened(true)
  }, [isElectronDicomRuntime, isDicomWorkspace, authLoading, user])

  // ── Auth wrappers (P0 fix: useRef for stable references, preserving memo) ──
  const userRef = useRef(user)
  userRef.current = user
  const showAuthModalRef = useRef(setShowAuthModal)
  showAuthModalRef.current = setShowAuthModal
  const requireAuth = useCallback((fn) => (...args) => {
    if (!userRef.current) { showAuthModalRef.current(true); return }
    return fn(...args)
  }, []) // stable — uses refs, never changes
  const handleLike = useMemo(() => requireAuth(rawHandleLike), [requireAuth, rawHandleLike])
  const handleComment = useMemo(() => requireAuth(rawHandleComment), [requireAuth, rawHandleComment])
  const handleBookmark = useMemo(() => requireAuth(rawHandleBookmark), [requireAuth, rawHandleBookmark])
  const handleRetweet = useMemo(() => requireAuth(rawHandleRetweet), [requireAuth, rawHandleRetweet])
  const handleDelete = useMemo(() => requireAuth(rawHandleDelete), [requireAuth, rawHandleDelete])

  // ── Remaining UI state ──
  const [detailPost, setDetailPost] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [showPostModal, setShowPostModal] = useState(false)
  const [showArticleModal, setShowArticleModal] = useState(false)
  const [viewProfileId, setViewProfileId] = useState(null)
  const [messagingUser, setMessagingUser] = useState(null)
  const [unreadMessages, setUnreadMessages] = useState(0)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [coinBalance, setCoinBalance] = useState(user?.coinBalance ?? 0)
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false)
  const [showNotifyPrompt, setShowNotifyPrompt] = useState(false)
  const [searchResults, setSearchResults] = useState(null) // null = not searching
  const [isSearching, setIsSearching] = useState(false)
  const [manualRefreshing, setManualRefreshing] = useState(false)
  const [postPrefill, setPostPrefill] = useState(null) // { content, coverUrl, videoUrl } from CreatorPage publish

  // ── Push Notifications ──
  const { permission, subscribed, subscribe } = usePushNotifications(apiCall, !!user)

  // Show notification prompt 3s after login if not yet granted
  useEffect(() => {
    if (user && permission === 'default' && !subscribed) {
      const timer = setTimeout(() => setShowNotifyPrompt(true), 3000)
      return () => clearTimeout(timer)
    }
    if (!user) setShowNotifyPrompt(false)
  }, [user?.id, permission, subscribed])

  useEffect(() => { if (user?.coinBalance !== undefined) setCoinBalance(user.coinBalance) }, [user?.coinBalance])

  // Listen for coin balance changes from share/gift/spend events
  useEffect(() => {
    const handler = (e) => { if (e.detail !== undefined) setCoinBalance(e.detail) }
    window.addEventListener('coin-balance-changed', handler)
    return () => window.removeEventListener('coin-balance-changed', handler)
  }, [])

  useEffect(() => {
    const handler = (e) => {
      setPostPrefill(e.detail)
      setShowPostModal(true)
    }
    window.addEventListener('publish-content', handler)
    return () => window.removeEventListener('publish-content', handler)
  }, [])

  // ⭐ U3 fix: use React Query soft-refresh instead of hard page reload
  // refreshFeed resets pagination to page 0 and refetches from server
  const handleRefresh = async () => {
    if (manualRefreshing) return
    setManualRefreshing(true)
    if (location.pathname !== '/') navigate('/')
    scrollHomeToTop('smooth')
    window.setTimeout(() => scrollHomeToTop('smooth'), 80)
    try {
      await refreshFeed()
      scrollHomeToTop('smooth')
      toast('已刷新最新动态', 'success')
    } catch {
      toast('刷新失败，请稍后再试', 'error')
    } finally {
      setManualRefreshing(false)
    }
  }

  // ── Handle invite URL params (?register=1&invitedBy=xxx) ──
  const [invitedByUser, setInvitedByUser] = useState(null)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('register') === '1' && params.get('invitedBy')) {
      setInvitedByUser(params.get('invitedBy'))
      setShowAuthModal(true)
      // Clean URL without reload
      const url = new URL(window.location)
      url.searchParams.delete('register')
      url.searchParams.delete('invitedBy')
      window.history.replaceState({}, '', url)
    }
  }, [])

  // ── Server-side search (FTS5) ──
  const handleSearchSubmit = async () => {
    const q = searchQuery.trim()
    if (!q) { setSearchResults(null); return }
    setIsSearching(true)
    try {
      const data = await apiCall(`/api/search?q=${encodeURIComponent(q)}`)
      setSearchResults(data.results || [])
    } catch {
      setSearchResults([])
    } finally {
      setIsSearching(false)
    }
  }

  // Clear search results when query is cleared
  useEffect(() => {
    if (!searchQuery.trim()) setSearchResults(null)
  }, [searchQuery])

  const openPostDetail = (tweetId, replyTarget = null) => {
    const source = searchResults !== null ? searchResults : feed
    const post = source.find(t => t.id === tweetId)
    if (post) setDetailPost({ ...post, initialReplyTo: replyTarget })
  }

  const handleHashtagClick = (hashtag) => { setSearchQuery(hashtag); navigate('/') }

  // ── Deep link /post/:id ──
  const [sharePost, setSharePost] = useState(null)
  const [sharePostLoading, setSharePostLoading] = useState(false)
  const [autoShareWanted, setAutoShareWanted] = useState(false)

  const fetchPostById = useCallback(async (postId) => {
    setSharePostLoading(true)
    try {
      if (apiCall) {
        const data = await apiCall(`/api/posts/${postId}`)
        if (data?.id) { setSharePost(data); navigate('/'); return }
      }
      const local = feed.find(t => t.id === postId || t.id === 'p' + postId)
      if (local) setSharePost(local)
    } catch (e) { console.error('Failed to load shared post:', e) }
    finally { setSharePostLoading(false) }
  }, [apiCall, feed, navigate])

  // Parse /post/:id on mount
  useEffect(() => {
    const match = window.location.pathname.match(/^\/post\/(\d+)$/)
    if (match) {
      // Deep link from desktop: /post/:id?action=share -> one-tap share CTA.
      if (new URLSearchParams(window.location.search).get('action') === 'share') setAutoShareWanted(true)
      const timer = setTimeout(() => fetchPostById('p' + match[1]), 500)
      return () => clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    if (!sharePost && !sharePostLoading && feedReady) {
      const match = window.location.pathname.match(/^\/post\/(\d+)$/)
      if (match) fetchPostById('p' + match[1])
    }
  }, [feedReady])

  // ── Unread messages polling ──
  useEffect(() => {
    if (!user) { setUnreadMessages(0); return }
    const poll = () => { apiCall('/api/messages/unread/count').then(r => setUnreadMessages(r.count)).catch(() => {}) }
    poll()
    const interval = setInterval(poll, 15000)
    return () => clearInterval(interval)
  }, [user?.id])

  // Auto-mark notifications read
  useEffect(() => {
    if (currentPage === 'notifications') { markAllRead(apiCall); fetchNotifications(apiCall) }
  }, [currentPage])

  // ── Feed filtering (memoized) or server search results ──
  const displayedFeed = useMemo(() => {
    // If server search is active, use those results
    if (searchResults !== null) return searchResults
    // Server returns the correct feed per tab (for-you=global, following=followed+retweeted)
    return feed
  }, [feed, searchResults])

  // ── Home feed: guest limited to 10 posts ──
  const homeFeed = useMemo(() => {
    if (!feedReady) return null
    if (searchResults !== null) return displayedFeed
    if (!user && displayedFeed) return displayedFeed.slice(0, 10)
    return displayedFeed
  }, [feedReady, searchResults, displayedFeed, user])

  // ── Shared page props ──
  const feedProps = useMemo(() => ({
    feed, currentUserId: currentUser.id, onDelete: handleDelete, onLike: handleLike,
    onComment: openPostDetail, onBookmark: handleBookmark, onRetweet: handleRetweet, onOpen: openPostDetail, onHashtagClick: handleHashtagClick,
    onUserClick: uid => { if (uid && uid !== 'me') setViewProfileId(uid) }
  }), [feed, currentUser.id, handleDelete, handleLike, handleBookmark, handleRetweet])

  const trendingHashtags = useTrendingHashtags(feed).map(t => t.hashtag).slice(0, 6)

  return (
    <div className="min-h-screen bg-white dark:bg-black text-gray-900 dark:text-gray-100 flex justify-center">
      {/* Left sidebar */}
      <div className={`${mobileMenuOpen ? 'fixed inset-x-0 top-0 bottom-14 z-40 lg:relative lg:z-auto lg:inset-auto' : 'hidden lg:block lg:sticky lg:top-0 lg:self-start'} lg:h-screen`}>
        {mobileMenuOpen && <div className="lg:hidden absolute inset-0 bg-black/40" onClick={() => setMobileMenuOpen(false)} />}
        <div className={`${mobileMenuOpen ? 'relative z-50 h-full w-48 animate-slideIn' : ''}`}>
          <Sidebar current={currentPage} onChange={p => { navigate('/' + (p === 'home' ? '' : p)); setMobileMenuOpen(false) }}
            unreadCount={unreadCount} unreadMessages={unreadMessages} user={user}
            onLogin={() => setShowAuthModal(true)} onLogout={() => { logout(); navigate('/') }}
            isRole={isRole} onCoinClick={() => { navigate('/coin-shop'); setMobileMenuOpen(false) }}
            onCloseMobile={() => setMobileMenuOpen(false)}
            onUserClick={() => { navigate('/profile'); setMobileMenuOpen(false) }} />
        </div>
      </div>

      {/* Auth modal */}
      {showAuthModal && <Suspense fallback={null}><AuthModal
        onAuthenticated={() => {
          if (authReturnPath) navigate(authReturnPath, { replace: true })
          setAuthReturnPath(null)
        }}
        onClose={() => {
          setShowAuthModal(false)
          setInvitedByUser(null)
          setAuthReturnPath(null)
        }}
        invitedBy={invitedByUser}
      /></Suspense>}


      {/* Desktop share guide popup (listens for hhoyu:show-share) */}
      <ShareModal />

      {/* Main content */}
      <main className={`w-full min-h-screen border-r border-gray-200 dark:border-gray-800 ${isDicomWorkspace || isFullScreenPage ? 'max-w-[1380px]' : 'max-w-xl lg:max-w-2xl xl:max-w-3xl'}`}>
        <ErrorBoundary onReset={() => navigate('/')}>
          <Routes>
            {/* Home */}
            <Route path="/" element={<>
              <Header activeTab={activeTab} onTabChange={setActiveTab} searchQuery={searchQuery}
                onSearchChange={setSearchQuery} onSearchSubmit={handleSearchSubmit} onRefresh={handleRefresh} refreshing={isFetching || manualRefreshing} onMenuClick={() => setMobileMenuOpen(true)}
                coinBalance={coinBalance} onCoinClick={() => navigate('/coin-shop')} dark={dark} onToggleDark={toggleDark} />
              <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-800">
                {user && !user.phoneVerified ? (
                  <div className="py-2 text-center text-sm text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 rounded-lg">
                    ⚠️ 请先在「设置」中完成 <span className="font-bold">手机号验证</span> 后才能发帖、评论和私信
                  </div>
                ) : (
                  <div className="cursor-pointer hover:bg-gray-50/50 dark:hover:bg-gray-900/50 transition-colors rounded-lg"
                    onClick={() => { if (!user) { setShowAuthModal(true); return }; setShowPostModal(true) }}>
                    <div className="flex gap-3 items-center px-1">
                      <div className="shrink-0"><div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white text-sm font-bold shadow-sm">
                        {(currentUser.display_name || currentUser.name || '你').charAt(0).toUpperCase()}</div></div>
                      <span className="text-gray-400 dark:text-gray-500 text-lg">有什么新鲜事？</span>
                      <div className="ml-auto"><button onClick={e => { e.stopPropagation(); if (!user) { setShowAuthModal(true); return }; setShowPostModal(true) }}
                        className="bg-blue-500 hover:bg-blue-600 text-white font-bold text-sm rounded-full px-5 py-2 transition-colors">发帖</button></div>
                    </div>
                  </div>
                )}
              </div>
              <FeedList feed={homeFeed} replyingTo={null} replyText={''}
                onReplyTextChange={() => {}} onReplySubmit={() => {}} {...feedProps}
                isSearching={isSearching} searchQuery={searchResults !== null ? searchQuery : ''} searchResultCount={searchResults?.length}
                fetchNextPage={!user ? null : (searchResults !== null ? null : fetchNextPage)}
                hasNextPage={!user ? false : (searchResults !== null ? false : hasNextPage)}
                isFetchingNextPage={searchResults !== null ? false : isFetchingNextPage}
                footer={!user && displayedFeed && displayedFeed.length >= 10 ? (
                  <Suspense fallback={null}>
                    <LoginRequiredPage
                      title={`登录后查看全部 ${displayedFeed.length}+ 条内容`}
                      icon={
                        <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                        </svg>
                      }
                      onLogin={() => setShowAuthModal(true)}
                    />
                  </Suspense>
                ) : null}
              />
            </>} />

            {/* Pages */}
            <Route path="/explore" element={<Suspense fallback={<PageFallback />}><Explore onSearch={q => { setSearchQuery(q); navigate('/') }} feed={feed} onHashtagClick={handleHashtagClick} trendingTopics={trendingHashtags} /></Suspense>} />
            <Route path="/notifications" element={<Suspense fallback={<PageFallback />}><Notifications notifications={notifications} onPostClick={openPostDetail} onUserClick={uid => { if (uid && uid !== 'me') setViewProfileId(uid) }} /></Suspense>} />
            <Route path="/messages" element={<Suspense fallback={<PageFallback />}><MessagesPage
              onUserClick={uid => { if (uid && uid !== 'me') setViewProfileId(uid) }} startChatWithUser={messagingUser}
              onChatStarted={() => setMessagingUser(null)} onLogin={() => setShowAuthModal(true)} /></Suspense>} />
            <Route path="/creator" element={<Suspense fallback={<PageFallback />}><CreatorPage onLogin={() => setShowAuthModal(true)} onOpenDicom={() => navigate('/dicom')} /></Suspense>} />
            <Route path="/dicom" element={
              isElectronDicomRuntime
                ? ((authLoading || !user) ? <PageFallback /> : null /* 桌面端：实际工作区由下方常驻 keep-alive host 渲染 */)
                : <Suspense fallback={<PageFallback />}><DicomPage /></Suspense> /* 浏览器：下载提示，无需保活 */
            } />
            <Route path="/medical-records/ai" element={<Suspense fallback={<PageFallback />}><AIMedicalRecordsPage /></Suspense>} />
            <Route path="/ai/case-organize" element={<Suspense fallback={<PageFallback />}><AICaseOrganizePage /></Suspense>} />
            <Route path="/bookmarks" element={<Suspense fallback={<PageFallback />}><BookmarksPage {...feedProps} onLogin={() => setShowAuthModal(true)} /></Suspense>} />
            <Route path="/jobs" element={<Suspense fallback={<PageFallback />}><JobsPage_New /></Suspense>} />
            <Route path="/talent-pool" element={<Suspense fallback={<PageFallback />}><JobsPage_New /></Suspense>} />
            <Route path="/talent" element={<Suspense fallback={<PageFallback />}><TalentPage /></Suspense>} />
            <Route path="/admin-jobs" element={<Suspense fallback={<PageFallback />}><JobsPage_New admin={isRole('city')} /></Suspense>} />
            <Route path="/coin-shop" element={<Suspense fallback={<PageFallback />}><CoinShopPage
              onLogin={() => setShowAuthModal(true)} onBalanceChange={b => { if (user) setUser({ ...user, coinBalance: b }) }} /></Suspense>} />
            {isRole('city') && <Route path="/admin" element={<Suspense fallback={<PageFallback />}>
              <AdminPage onUserClick={uid => { if (uid && uid !== 'me') setViewProfileId(uid) }} /></Suspense>} />}
            <Route path="/invite/:username" element={<Suspense fallback={<PageFallback />}><InvitePage /></Suspense>} />
            <Route path="/profile" element={authLoading ? <PageFallback /> : !user ? (
              <LoginRequiredPanel title="登录后查看我的主页" onLogin={() => setShowAuthModal(true)} />
            ) : <Suspense fallback={<PageFallback />}><Profile
              feed={feed} currentUser={currentUser} onUpdateProfile={updates => setCurrentUser(p => ({ ...p, ...updates }))}
              onLike={handleLike} onComment={openPostDetail} onBookmark={handleBookmark} onDelete={handleDelete}
              onHashtagClick={handleHashtagClick} onUserClick={uid => { if (uid && uid !== 'me') setViewProfileId(uid) }}
              currentUserId={currentUser.id} onMessageClick={u => { setMessagingUser({ ...u, id: Number(String(u.id).replace('u', '')) }); navigate('/messages') }}
              onFollow={handleFollow} following={following} /></Suspense>} />
          </Routes>
        </ErrorBoundary>
        {/* 常驻 CBCT 工作区（桌面端 keep-alive）：首次打开后保持挂载，
            非 /dicom 路由用 display:none 隐藏，切回零重载。独立 ErrorBoundary，
            影像页崩溃不波及首页。 */}
        {isElectronDicomRuntime && dicomEverOpened && (
          <div style={{ display: isDicomWorkspace ? 'block' : 'none' }} aria-hidden={!isDicomWorkspace}>
            <ErrorBoundary onReset={() => navigate('/')}>
              <Suspense fallback={<PageFallback />}><DicomPage /></Suspense>
            </ErrorBoundary>
          </div>
        )}
      </main>

      {/* Right sidebar */}
      {!isDicomWorkspace && !isFullScreenPage && <Trending following={following} onFollow={handleFollow} searchQuery={searchQuery} onSearchChange={setSearchQuery}
        onSearch={() => navigate('/')} feed={feed} onHashtagClick={handleHashtagClick} onLogin={() => setShowAuthModal(true)} />}

      {!isDicomWorkspace && !isFullScreenPage && <RightSidebarDrawer open={rightDrawerOpen} onClose={() => setRightDrawerOpen(false)} feed={feed}
        following={following} onFollow={handleFollow} onHashtagClick={handleHashtagClick} apiCall={apiCall} onLogin={() => setShowAuthModal(true)} />}

      {/* Post modal */}
      {showPostModal && <Suspense fallback={null}><PostModal
        onPost={rawHandlePost}
        onOpenArticle={() => { setShowPostModal(false); setShowArticleModal(true) }}
        onClose={() => { setShowPostModal(false); setPostPrefill(null) }}
        initialContent={postPrefill?.content || ''}
        initialMediaUrls={postPrefill?.coverUrl || postPrefill?.videoUrl ? { coverUrl: postPrefill.coverUrl, videoUrl: postPrefill.videoUrl } : undefined}
        initialScreenCapture={!!postPrefill?.startScreenCapture}
        initialScreenshotSrc={postPrefill?.screenshotSrc || ''}
        trendingHashtags={trendingHashtags} /></Suspense>}
      {showArticleModal && <Suspense fallback={null}><ArticleModal
        onPublish={rawHandleArticlePost} onClose={() => setShowArticleModal(false)} /></Suspense>}

      {/* Post detail modal */}
      {detailPost && <Suspense fallback={null}><PostDetailModal tweet={detailPost}
        onClose={() => setDetailPost(null)} onLike={handleLike} onBookmark={handleBookmark} onRetweet={handleRetweet} apiCall={apiCall} /></Suspense>}

      {/* Deep-linked share post */}
      {sharePost && <ErrorBoundary onReset={() => setSharePost(null)}><Suspense fallback={null}>
        <PostDetailModal tweet={sharePost} autoShare={autoShareWanted} onClose={() => { setSharePost(null); setAutoShareWanted(false); window.history.replaceState({}, '', '/') }}
          onLike={handleLike} onBookmark={handleBookmark} onRetweet={handleRetweet} apiCall={apiCall} /></Suspense></ErrorBoundary>}
      {sharePostLoading && <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 backdrop-blur-sm">
        <div className="bg-white dark:bg-gray-800 rounded-2xl p-8 shadow-2xl flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-sm text-gray-500 dark:text-gray-300">加载帖子中...</span></div></div>}

      {/* View other user's profile */}
      {viewProfileId && <div className="fixed inset-0 z-50 flex" onClick={e => { if (e.target === e.currentTarget) setViewProfileId(null) }}>
        <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
        <div className="relative w-full max-w-xl mx-auto bg-white dark:bg-black overflow-y-auto animate-fadeIn">
          <Suspense fallback={<div className="flex items-center justify-center py-20 text-gray-400 dark:text-gray-500">加载中...</div>}>
            <Profile feed={feed} currentUser={currentUser} onUpdateProfile={updates => setCurrentUser(p => ({ ...p, ...updates }))}
              profileUserId={viewProfileId} onClose={() => setViewProfileId(null)}
              onLike={handleLike} onComment={openPostDetail} onBookmark={handleBookmark} onDelete={handleDelete}
              onHashtagClick={handleHashtagClick} onUserClick={uid => { if (uid && uid !== 'me') setViewProfileId(uid) }}
              currentUserId={currentUser.id} onMessageClick={u => { setViewProfileId(null); setMessagingUser({ ...u, id: Number(String(u.id).replace('u', '')) }); navigate('/messages') }}
              onFollow={handleFollow} following={following} /></Suspense></div></div>}

      {/* Footer */}
      {!isDicomWorkspace && !isFullScreenPage && <footer className="fixed bottom-0 left-0 w-full text-center text-xs text-gray-400 dark:text-gray-600 py-3 z-10 pointer-events-none hidden lg:block">
        <div className="flex items-center justify-center gap-3">
          <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer" className="hover:text-gray-600 pointer-events-auto">鄂ICP备2026021674号</a>
          <span className="pointer-events-none">|</span>
          <a href="https://www.beian.gov.cn/" target="_blank" rel="noopener noreferrer" className="hover:text-gray-600 pointer-events-auto flex items-center gap-1">
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-0.5 15.5v-5h-1v-1h1v-0.5c0-1.38 1.12-2.5 2.5-2.5h0.5v1H14c-0.55 0-1 0.45-1 1v0.5h2l-0.25 1H13v5h-1.5z"/></svg>
            鄂公网安备42011102006238号
          </a>
        </div>
      </footer>}

      {/* Mobile tab bar */}
      {!isDicomWorkspace && !isFullScreenPage && <MobileTabBar current={currentPage} onChange={p => navigate('/' + (p === 'home' ? '' : p))}
        unreadCount={unreadCount} unreadMessages={unreadMessages}
        onPostClick={() => { if (!user) { setShowAuthModal(true); return }; setShowPostModal(true) }} />}

      {/* Mobile discover peek */}
      {!isDicomWorkspace && !isFullScreenPage && !rightDrawerOpen && <div onClick={() => setRightDrawerOpen(true)} className="lg:hidden fixed right-0 top-1/2 -translate-y-1/2 z-30 cursor-pointer group">
        <div className="w-10 h-10 rounded-l-full bg-white/95 dark:bg-gray-800/95 border border-r-0 border-gray-200 dark:border-gray-600 shadow-lg flex items-center justify-center translate-x-2 group-hover:translate-x-0 transition-transform duration-300 ease-out">
          <svg className="w-4 h-4 text-gray-400 group-hover:text-blue-500 transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14" /></svg></div>
        <svg className="absolute right-0 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-300 dark:text-gray-500 group-hover:opacity-0 transition-opacity duration-200" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
      </div>}

      {/* Notification permission prompt */}
      {showNotifyPrompt && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[150] bg-white dark:bg-gray-800 rounded-2xl shadow-2xl border border-gray-200 dark:border-gray-700 p-4 max-w-sm w-[90vw] animate-slideUp">
          <div className="flex items-start gap-3">
            <span className="text-2xl">🔔</span>
            <div className="flex-1">
              <p className="font-bold text-sm text-gray-900 dark:text-white">开启通知</p>
              <p className="text-xs text-gray-500 mt-1">有新消息、点赞或评论时第一时间通知你</p>
              <div className="flex gap-2 mt-3">
                <button onClick={async () => {
                    const result = await subscribe()
                    setShowNotifyPrompt(false)
                    if (result?.error) toast(result.error, 'warning')
                    else if (result?.success) toast('通知已开启', 'success')
                  }}
                  className="flex-1 bg-blue-500 hover:bg-blue-600 text-white font-bold text-sm rounded-full py-2 transition-colors">开启</button>
                <button onClick={() => setShowNotifyPrompt(false)}
                  className="flex-1 border border-gray-200 dark:border-gray-600 rounded-full py-2 text-sm text-gray-500 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">以后再说</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
