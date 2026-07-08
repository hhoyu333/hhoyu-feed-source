import { memo, useEffect, useState, useRef } from 'react'
import ActionBar from './ActionBar.jsx'
import UserAvatar from './UserAvatar.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { getAvatarColor, getInitials, formatTimeAgo, parseHashtags } from '../utils.js'
import { useTimeAgo } from '../hooks/useTimeAgo.js'

function PostItem({ tweet, isOwner, onDelete, onLike, onComment, onBookmark, onRetweet, onOpen, isReplying, replyText, onReplyTextChange, onReplySubmit, onHashtagClick, onUserClick }) {
  const [showMenu, setShowMenu] = useState(false)
  const [showMobileMenu, setShowMobileMenu] = useState(false)
  const [isTouchDevice, setIsTouchDevice] = useState(false)
  const [localVisibility, setLocalVisibility] = useState(tweet.visibility || 'public')
  const menuRef = useRef(null)
  const [lightboxImg, setLightboxImg] = useState(null)
  const [imageZoom, setImageZoom] = useState(1)

  const handleImageWheel = (e) => {
    e.preventDefault()
    e.stopPropagation()
    const factor = e.deltaY > 0 ? 0.9 : 1.1
    setImageZoom(prev => Math.min(5, Math.max(0.5, prev * factor)))
  }

  // Detect touch device — mobile gets popup menu, desktop keeps inline hover
  useEffect(() => {
    const mq = window.matchMedia('(hover: none) and (pointer: coarse)')
    setIsTouchDevice(mq.matches)
    const handler = (e) => setIsTouchDevice(e.matches)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])

  // Click outside to close mobile popup menu
  useEffect(() => {
    if (!showMobileMenu) return
    const handler = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setShowMobileMenu(false)
      }
    }
    document.addEventListener('mousedown', handler)
    document.addEventListener('touchstart', handler)
    return () => {
      document.removeEventListener('mousedown', handler)
      document.removeEventListener('touchstart', handler)
    }
  }, [showMobileMenu])
  const [fullscreenVideo, setFullscreenVideo] = useState(null)
  const [videoPosterFailed, setVideoPosterFailed] = useState(false)
  const [showReportModal, setShowReportModal] = useState(false)
  const [reportReason, setReportReason] = useState('')
  const [reportSending, setReportSending] = useState(false)
  const videoRef = useRef(null)
  const { user, apiCall } = useAuth()
  const { toast, confirm } = useToast()
  const contentParts = parseHashtags(tweet.content)
  const timeAgo = useTimeAgo(tweet.createdAt)

  useEffect(() => {
    setVideoPosterFailed(false)
  }, [tweet.videoPoster])

  useEffect(() => {
    setLocalVisibility(tweet.visibility || 'public')
  }, [tweet.visibility])

  // Admin and provincial can delete any post (unless permission toggled off)
  const canDelete = isOwner || (
    (user?.role === 'admin' || user?.role === 'provincial') &&
    !(user?.permissions && user.permissions.canDelete === false)
  )

  const handleToggleVisibility = async () => {
    const newVis = localVisibility === 'self' ? 'public' : 'self'
    try {
      await apiCall('/api/posts/' + tweet.id + '/visibility', {
        method: 'PUT',
        body: JSON.stringify({ visibility: newVis })
      })
      setLocalVisibility(newVis)
      toast(newVis === 'self' ? '已设为仅自己可见' : '已设为公开', 'success')
    } catch (e) {
      toast(e.message || '修改失败', 'error')
    }
  }

  // Collection of all images for lightbox
  const allImages = tweet.images || (tweet.image ? [tweet.image] : [])

  const userObj = {
    id: tweet.userId,
    displayName: tweet.userName,
    username: tweet.userHandle,
    avatar: tweet.avatar
  }

  const stopCardOpen = (e) => e.stopPropagation()
  const openLightbox = (src) => setLightboxImg(src)
  const openVideoFullscreen = () => {
    if (tweet.video) setFullscreenVideo(tweet.video)
  }
  const handleCardClick = (e) => {
    if (e.target.closest('[data-no-card-open],button,a,input,textarea,select,video')) return
    onOpen?.(tweet.id)
  }

  return (
    <>
    {/* Retweet attribution indicator */}
    {tweet.retweetedBy && (
      <div className="px-4 pt-3 pb-0 flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
        </svg>
        <span
          onClick={(e) => { e.stopPropagation(); onUserClick?.(tweet.retweetedBy.userId) }}
          className="font-bold hover:underline cursor-pointer"
        >
          {tweet.retweetedBy.userName}
        </span>
        <span>转发了</span>
      </div>
    )}
    <article
      tabIndex={0}
      className="group px-4 py-3 border-b border-gray-100 hover:bg-gray-50/50 transition-colors focus-within:bg-gray-50/50 outline-none cursor-pointer"
      onClick={handleCardClick}
      onMouseEnter={() => setShowMenu(true)}
      onMouseLeave={() => setShowMenu(false)}
      onFocus={() => setShowMenu(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setShowMenu(false) }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setShowMenu(false)
        if (e.key === 'Enter' && !e.target.closest('[data-no-card-open],button,a,input,textarea,select,video')) onOpen?.(tweet.id)
      }}
    >
      <div className="flex gap-3">
        {/* Avatar */}
        <div className="shrink-0 cursor-pointer" data-no-card-open onClick={(e) => { stopCardOpen(e); onUserClick?.(tweet.userId) }}
          title={`查看 ${tweet.userName} 的资料`}>
          <UserAvatar user={userObj} size="md" />
        </div>

        {/* Content */}
        <div className="flex-1 min-w-0">
          {/* Header: name + handle + time + action buttons */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1 text-sm min-w-0">
              <span
                data-no-card-open
                onClick={(e) => { stopCardOpen(e); onUserClick?.(tweet.userId) }}
                className="font-bold text-gray-900 dark:text-gray-100 truncate hover:underline cursor-pointer"
              >
                {tweet.userName}
              </span>
              {tweet.verified && (
                <span className="text-[11px] bg-blue-100 text-blue-600 font-medium px-1.5 py-0.5 rounded-full shrink-0 leading-none">
                  已认证
                </span>
              )}
              <span className="text-gray-500 dark:text-gray-400 truncate cursor-pointer"
                data-no-card-open
                onClick={(e) => { stopCardOpen(e); onUserClick?.(tweet.userId) }}>
                {tweet.userHandle}
              </span>
              <span className="text-gray-400 dark:text-gray-500 mx-1" aria-hidden="true">·</span>
              <span className="text-gray-500 dark:text-gray-400 whitespace-nowrap" title={new Date(tweet.createdAt).toLocaleString()}>
                {timeAgo}
              </span>
              {isOwner && localVisibility === 'self' && (
                <>
                  <span className="text-gray-400 dark:text-gray-500 mx-1" aria-hidden="true">·</span>
                  <span className="text-amber-500 dark:text-amber-400 text-xs font-medium whitespace-nowrap flex items-center gap-0.5" title="仅自己可见">
                    <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                    </svg>
                    仅自己
                  </span>
                </>
              )}
            </div>
            <div className="flex items-center gap-0.5">
              {/* Three-dot button + mobile popup wrapper */}
              <div className="relative" ref={menuRef}>
                <button
                  data-no-card-open
                  onClick={(e) => {
                    stopCardOpen(e)
                    if (isTouchDevice) {
                      setShowMobileMenu(v => !v)
                    } else {
                      setShowMenu(v => !v)
                    }
                  }}
                  className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 touch-manipulation"
                  title="更多"
                >
                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                    <circle cx="12" cy="5" r="1.5" />
                    <circle cx="12" cy="12" r="1.5" />
                    <circle cx="12" cy="19" r="1.5" />
                  </svg>
                </button>

                {/* Mobile popup menu */}
                {isTouchDevice && showMobileMenu && (
                  <div className="absolute right-0 top-full mt-1 bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 py-1 z-50 min-w-[140px] animate-fadeIn">
                    {canDelete && (
                      <button
                        data-no-card-open
                        onClick={async (e) => {
                          stopCardOpen(e)
                          setShowMobileMenu(false)
                          const ok = await confirm('确定删除这条动态？')
                          if (ok) onDelete(tweet.id)
                        }}
                        className="w-full px-4 py-3 text-left text-red-500 hover:bg-gray-50 dark:hover:bg-gray-700 flex items-center gap-3 text-sm font-medium transition-colors"
                      >
                        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                        删除
                      </button>
                    )}
                    {isOwner && (
                      <button
                        data-no-card-open
                        onClick={(e) => {
                          stopCardOpen(e)
                          setShowMobileMenu(false)
                          handleToggleVisibility()
                        }}
                        className="w-full px-4 py-3 text-left text-amber-500 hover:bg-gray-50 dark:hover:bg-gray-700 flex items-center gap-3 text-sm font-medium transition-colors"
                      >
                        {localVisibility === 'self' ? (
                          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                          </svg>
                        ) : (
                          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                          </svg>
                        )}
                        {localVisibility === 'self' ? '设为公开' : '设为仅自己可见'}
                      </button>
                    )}
                    <button
                      data-no-card-open
                      onClick={(e) => {
                        stopCardOpen(e)
                        setShowMobileMenu(false)
                        if (!user) { toast('请先登录再举报', 'warning'); return }
                        setReportReason('')
                        setShowReportModal(true)
                      }}
                      className="w-full px-4 py-3 text-left text-orange-500 hover:bg-gray-50 dark:hover:bg-gray-700 flex items-center gap-3 text-sm font-medium transition-colors"
                    >
                      <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M3 21v-4m0 0V5a2 2 0 012-2h6.5l1 1H21l-3 6 3 6h-8.5l-1-1H5a2 2 0 00-2 2zm9-13.5V9" />
                      </svg>
                      举报
                    </button>
                  </div>
                )}
              </div>

              {/* Desktop: inline delete/report buttons (hover-revealed) */}
              {!isTouchDevice && canDelete && showMenu && (
                <button
                  data-no-card-open
                  onClick={async (e) => {
                    stopCardOpen(e)
                    const ok = await confirm('确定删除这条动态？')
                    if (ok) onDelete(tweet.id)
                  }}
                  className="text-red-400 hover:text-red-600 transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-red-50 touch-manipulation"
                  title="删除"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
              )}
              {!isTouchDevice && isOwner && showMenu && (
                <button
                  data-no-card-open
                  onClick={(e) => { stopCardOpen(e); handleToggleVisibility() }}
                  className={`transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full touch-manipulation ${localVisibility === 'self' ? 'text-amber-400 hover:text-amber-600 hover:bg-amber-50' : 'text-gray-400 hover:text-gray-600 hover:bg-gray-100'}`}
                  title={localVisibility === 'self' ? '设为公开' : '设为仅自己可见'}
                >
                  {localVisibility === 'self' ? (
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                    </svg>
                  ) : (
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                    </svg>
                  )}
                </button>
              )}
              {!isTouchDevice && showMenu && (
                <button
                  data-no-card-open
                  onClick={(e) => {
                    stopCardOpen(e)
                    if (!user) { toast('请先登录再举报', 'warning'); return }
                    setReportReason('')
                    setShowReportModal(true)
                  }}
                  className="text-orange-400 hover:text-orange-600 transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-orange-50 touch-manipulation"
                  title="举报"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 21v-4m0 0V5a2 2 0 012-2h6.5l1 1H21l-3 6 3 6h-8.5l-1-1H5a2 2 0 00-2 2zm9-13.5V9" />
                  </svg>
                </button>
              )}
            </div>
          </div>

          {/* Body text or article summary card */}
          {tweet.postType === 'article' ? (
            <div className="mt-2 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden bg-white dark:bg-gray-900">
              {allImages.length > 0 && (
                <img src={allImages[0]} alt="" className="w-full h-36 object-cover" loading="lazy" />
              )}
              <div className="p-4">
                <span className="inline-flex rounded-full bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-300 px-2 py-0.5 text-[11px] font-medium">文章</span>
                <h3 className="mt-2 text-lg font-bold text-gray-900 dark:text-white line-clamp-2">{tweet.articleTitle}</h3>
                <p className="mt-1 text-sm leading-relaxed text-gray-500 dark:text-gray-400 line-clamp-3">
                  {(tweet.content || '').replace(tweet.articleTitle || '', '').trim()}
                </p>
                <span className="mt-3 inline-block text-sm font-medium text-blue-500">阅读全文</span>
              </div>
            </div>
          ) : (
            <div className="mt-0.5 text-[15px] text-gray-900 dark:text-gray-100 leading-relaxed whitespace-pre-wrap break-words">
              {contentParts.map((part, i) =>
                part.isHashtag ? (
                  <span
                    key={i}
                    data-no-card-open
                    onClick={(e) => { stopCardOpen(e); onHashtagClick?.(part.hashtag) }}
                    className="text-blue-500 hover:underline cursor-pointer font-medium"
                  >
                    {part.text}
                  </span>
                ) : (
                  <span key={i}>{part.text}</span>
                )
              )}
            </div>
          )}

          {/* Media: images grid or video */}
          {/* Multiple images grid (2+) */}
          {tweet.postType !== 'article' && allImages.length > 1 && (
            <div className={`mt-3 grid gap-1 rounded-xl overflow-hidden ${
              allImages.length === 2 ? 'grid-cols-2' :
              allImages.length === 3 ? 'grid-cols-2' : 'grid-cols-2'
            }`}>
              {allImages.map((img, i) => (
                <div key={i} className={`${allImages.length === 3 && i === 0 ? 'row-span-2 cursor-pointer' : 'cursor-pointer'}`}
                  data-no-card-open
                  onClick={(e) => { stopCardOpen(e); openLightbox(img) }}>
                  <img
                    src={img}
                    alt={`图片 ${i + 1}`}
                    className="w-full object-cover border border-gray-100 hover:opacity-90 transition-opacity max-h-[260px] min-h-[140px]"
                    loading="lazy"
                  />
                </div>
              ))}
            </div>
          )}

          {/* Single image */}
          {tweet.postType !== 'article' && allImages.length === 1 && !tweet.video && (
            <div className="mt-3 rounded-xl overflow-hidden border border-gray-200 cursor-pointer"
              data-no-card-open
              onClick={(e) => { stopCardOpen(e); openLightbox(allImages[0]) }}>
              <img
                src={allImages[0]}
                alt="动态图片"
                className="w-full max-h-96 object-cover hover:opacity-90 transition-opacity"
                loading="lazy"
              />
            </div>
          )}

          {/* Video — lazy: show poster first, load source on click */}
          {tweet.postType !== 'article' && !tweet.video && ['queued', 'processing'].includes(tweet.mediaStatus) && (
            <div className="mt-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/60 aspect-video flex flex-col items-center justify-center gap-3 text-gray-500 dark:text-gray-400">
              <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
              <span className="text-sm font-medium">视频处理中</span>
            </div>
          )}
          {tweet.postType !== 'article' && !tweet.video && tweet.mediaStatus === 'failed' && (
            <div className="mt-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 aspect-video flex items-center justify-center text-red-600 dark:text-red-400">
              <span className="text-sm font-medium">视频处理失败，请重新上传</span>
            </div>
          )}
          {tweet.postType !== 'article' && tweet.video && (
            <div className="mt-3 rounded-xl overflow-hidden border border-gray-200 relative cursor-pointer group/video"
              data-no-card-open
              onClick={(e) => { stopCardOpen(e); openVideoFullscreen() }}>
              {tweet.videoPoster && !videoPosterFailed ? (
                <>
                  <img src={tweet.videoPoster} alt="" className="w-full max-h-96 object-cover"
                    loading="lazy" onError={() => setVideoPosterFailed(true)} />
                  <div className="absolute inset-0 flex items-center justify-center bg-black/20 group-hover/video:bg-black/30 transition-colors">
                    <div className="w-14 h-14 bg-white/90 rounded-full flex items-center justify-center shadow-lg group-hover/video:scale-110 transition-transform">
                      <svg className="w-6 h-6 text-gray-800 ml-1" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M8 5v14l11-7z" />
                      </svg>
                    </div>
                  </div>
                </>
              ) : (
                <div className="w-full aspect-video flex items-center justify-center bg-gradient-to-br from-gray-800 to-gray-900">
                  <div className="w-14 h-14 bg-white/90 rounded-full flex items-center justify-center shadow-lg group-hover/video:scale-110 transition-transform">
                    <svg className="w-6 h-6 text-gray-800 ml-1" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Action bar */}
          <ActionBar tweet={tweet} onLike={onLike} onComment={onComment} onBookmark={onBookmark} onRetweet={onRetweet} />

          {/* Reply input */}
          {isReplying && (
            <div className="mt-3 flex gap-3 animate-fadeIn" data-no-card-open>
              <UserAvatar user={{ displayName: '你' }} size="sm" />
              <div className="flex-1 flex gap-2">
                <input
                  type="text"
                  value={replyText}
                  onChange={(e) => onReplyTextChange(e.target.value)}
                  placeholder="写下你的回复"
                  className="flex-1 bg-gray-100 rounded-full px-4 py-2 text-sm outline-none focus:ring-1 focus:ring-blue-500"
                  onKeyDown={(e) => { if (e.key === 'Enter') onReplySubmit(tweet.id) }}
                  autoFocus
                />
                <button
                  onClick={() => onReplySubmit(tweet.id)}
                  disabled={!replyText.trim()}
                  className="bg-blue-500 text-white font-bold text-sm rounded-full px-4 py-1 hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  回复
                </button>
              </div>
            </div>
          )}

          {/* Replies preview — show latest 2 comments inline */}
          {tweet.replies && tweet.replies.length > 0 && (
            <div className="mt-3 space-y-3">
              {tweet.replies.slice(0, 2).map((reply) => (
                <div key={reply.id} className={`flex gap-3 pl-2 border-l-2 border-gray-200 ${reply.parentReplyId ? 'ml-8' : ''}`}>
                  <UserAvatar user={{ displayName: reply.userName }} size="sm" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1 text-sm">
                      <span className="font-bold text-gray-900 dark:text-gray-100">{reply.userName}</span>
                      <span className="text-gray-500 dark:text-gray-400">{reply.userHandle}</span>
                      <span className="text-gray-400 dark:text-gray-500">·</span>
                      <span className="text-gray-500 dark:text-gray-400">{formatTimeAgo(reply.createdAt)}</span>
                    </div>
                    <p className="mt-0.5 text-sm text-gray-900 dark:text-gray-100 whitespace-pre-wrap">
                      {reply.parentReplyId && reply.replyingToUserHandle && (
                        <span className="text-blue-500 mr-1">回复 {reply.replyingToUserHandle}</span>
                      )}
                      {reply.content}
                    </p>
                    {!reply.parentReplyId && (
                      <button
                        data-no-card-open
                        onClick={(e) => { stopCardOpen(e); onOpen?.(tweet.id, reply) }}
                        className="mt-1 text-xs text-gray-400 hover:text-blue-500 transition-colors"
                      >
                        回复
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </article>

    {/* Image Lightbox */}
    {lightboxImg && (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 backdrop-blur-sm"
        onClick={() => { setLightboxImg(null); setImageZoom(1) }}
        onWheel={handleImageWheel}>
        <button onClick={() => { setLightboxImg(null); setImageZoom(1) }}
          className="absolute top-4 right-4 w-10 h-10 flex items-center justify-center rounded-full bg-white/20 hover:bg-white/40 text-white text-xl z-10">✕</button>
        <img src={lightboxImg} alt="放大图片"
          className="max-w-[95vw] max-h-[95vh] object-contain rounded-lg shadow-2xl"
          style={{ transform: `scale(${imageZoom})`, transition: 'transform 0.1s ease-out' }}
          onClick={(e) => e.stopPropagation()} />
      </div>
    )}

    {/* Video Fullscreen */}
    {fullscreenVideo && (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black"
        onClick={() => setFullscreenVideo(null)}>
        <button onClick={() => setFullscreenVideo(null)}
          className="absolute top-4 right-4 w-10 h-10 flex items-center justify-center rounded-full bg-white/20 hover:bg-white/40 text-white text-xl z-10">✕</button>
        <video src={fullscreenVideo} controls autoPlay
          className="max-w-full max-h-full"
          onClick={(e) => e.stopPropagation()} />
      </div>
    )}

    {/* Report Modal */}
    {showReportModal && (
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4"
        onClick={(e) => { if (e.target === e.currentTarget) setShowReportModal(false) }}>
        <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
        <div className="relative bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-sm p-6 animate-fadeIn">
          <button onClick={() => setShowReportModal(false)}
            className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800">✕</button>
          <h2 className="text-lg font-bold mb-1 dark:text-white">举报内容</h2>
          <p className="text-xs text-gray-500 mb-4">举报后管理员会尽快处理</p>
          <textarea
            value={reportReason}
            onChange={e => setReportReason(e.target.value)}
            placeholder="请描述举报原因..."
            rows={3}
            className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-xl text-sm outline-none focus:ring-1 focus:ring-blue-500 resize-none bg-white dark:bg-gray-800 dark:text-white"
          />
          <button
            onClick={async () => {
              if (!reportReason.trim()) { toast('请填写举报原因', 'warning'); return }
              setReportSending(true)
              try {
                const postId = String(tweet.id).replace('p', '')
                await apiCall('/api/reports', {
                  method: 'POST',
                  body: JSON.stringify({ targetType: 'post', targetId: parseInt(postId), reason: reportReason.trim() })
                })
                toast('举报已提交', 'success')
                setShowReportModal(false)
              } catch (e) {
                toast(e.message || '举报失败', 'error')
              } finally {
                setReportSending(false)
              }
            }}
            disabled={!reportReason.trim() || reportSending}
            className="mt-3 w-full py-2.5 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-bold rounded-full transition-all"
          >
            {reportSending ? '提交中...' : '提交举报'}
          </button>
        </div>
      </div>
    )}
    </>
  )
}

export default memo(PostItem)
