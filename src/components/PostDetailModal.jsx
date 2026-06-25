import { useState, useEffect, useRef } from 'react'
import ActionBar from './ActionBar.jsx'
import UserAvatar from './UserAvatar.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { useQueryClient } from '@tanstack/react-query'
import { formatTimeAgo, parseHashtags } from '../utils.js'
import { shareHhoyuContent } from '../utils/share.js'

function PostDetailModal({ tweet, onClose, onLike, onBookmark, onRetweet, apiCall, autoShare }) {
  const [localTweet, setLocalTweet] = useState(tweet)
  const [showShareCta, setShowShareCta] = useState(Boolean(autoShare))
  const [comments, setComments] = useState([])
  const [loading, setLoading] = useState(true)
  const [hasMore, setHasMore] = useState(false)
  const [offset, setOffset] = useState(0)
  const [replyText, setReplyText] = useState('')
  const [replyingTo, setReplyingTo] = useState(tweet.initialReplyTo || null)
  const [submitting, setSubmitting] = useState(false)
  const [lightboxImg, setLightboxImg] = useState(null)
  const [fullscreenVideo, setFullscreenVideo] = useState(null)
  const [imageZoom, setImageZoom] = useState(1)

  const handleImageWheel = (e) => {
    e.preventDefault()
    e.stopPropagation()
    const factor = e.deltaY > 0 ? 0.9 : 1.1
    setImageZoom(prev => Math.min(5, Math.max(0.5, prev * factor)))
  }
  const inputRef = useRef(null)
  const { user } = useAuth()
  const { toast } = useToast()
  const queryClient = useQueryClient()

  useEffect(() => {
    setLocalTweet(tweet)
    setReplyingTo(tweet.initialReplyTo || null)
  }, [tweet])

  const postId = localTweet.id.replace('p', '')
  const contentParts = parseHashtags(localTweet.content)
  const allImages = localTweet.images || (localTweet.image ? [localTweet.image] : [])

  const userObj = {
    id: localTweet.userId,
    displayName: localTweet.userName,
    username: localTweet.userHandle,
    avatar: localTweet.avatar,
  }

  const syncLocalInteraction = (kind) => {
    setLocalTweet(prev => {
      if (!prev) return prev
      if (kind === 'like') {
        const liked = !prev.liked
        return { ...prev, liked, likes: Math.max(0, (prev.likes || 0) + (liked ? 1 : -1)) }
      }
      if (kind === 'bookmark') {
        const bookmarked = !prev.bookmarked
        return { ...prev, bookmarked, bookmarks: Math.max(0, (prev.bookmarks || 0) + (bookmarked ? 1 : -1)) }
      }
      if (kind === 'retweet') {
        const retweeted = !prev.retweeted
        return { ...prev, retweeted, retweets: Math.max(0, (prev.retweets || 0) + (retweeted ? 1 : -1)) }
      }
      return prev
    })
  }

  const handleLocalLike = (id) => {
    syncLocalInteraction('like')
    onLike?.(id)
  }

  const handleLocalBookmark = (id) => {
    syncLocalInteraction('bookmark')
    onBookmark?.(id)
  }

  const handleLocalRetweet = (id) => {
    syncLocalInteraction('retweet')
    onRetweet?.(id)
  }

  const handleLocalShare = (res) => {
    setLocalTweet(prev => prev ? { ...prev, shares: res?.shares ?? ((prev.shares || 0) + 1) } : prev)
  }

  // Fetch comments on mount
  useEffect(() => {
    fetchComments()
  }, [])

  const fetchComments = async (append = false) => {
    try {
      setLoading(true)
      const currentOffset = append ? offset : 0
      const res = await apiCall(`/api/posts/${postId}/replies?limit=20&offset=${currentOffset}`)
      const data = res.replies || []
      if (append) {
        setComments(prev => [...prev, ...data])
      } else {
        setComments(data)
      }
      setHasMore(res.hasMore || false)
      setOffset(currentOffset + data.length)
    } catch (e) {
      console.error('Failed to fetch comments:', e)
    } finally {
      setLoading(false)
    }
  }

  const loadMore = () => {
    setLoading(true)
    fetchComments(true)
  }

  const handleReplySubmit = async () => {
    if (!replyText.trim()) return
    if (!user) {
      toast('请先登录再回复', 'warning')
      return
    }
    // Defensive: postId must be a valid number
    let numericPostId = postId
    if (typeof localTweet?.id === 'number') {
      numericPostId = String(localTweet.id)
    } else if (typeof localTweet?.id === 'string') {
      numericPostId = localTweet.id.replace(/^p/, '')
    }
    if (!numericPostId || isNaN(Number(numericPostId))) {
      console.error('[ReplyDebug] invalid post context:', { tweetId: localTweet?.id, postId, numericPostId, tweet: localTweet })
      toast('回复失败: 帖子无效，请刷新后重试', 'error')
      return
    }
    try {
      setSubmitting(true)
      const res = await apiCall(`/api/posts/${numericPostId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ content: replyText.trim(), parentReplyId: replyingTo?.id || null }),
      })
      if (!res) {
        throw new Error('服务器无响应')
      }
      // res is the raw server response — it IS the reply object (no .reply/.data wrapper)
      const newReply = {
        id: res.id || Date.now(),
        content: res.content || replyText.trim(),
        userName: res.userName || user?.displayName || user?.username || '用户',
        userHandle: res.userHandle || (user?.username ? '@' + user.username : ''),
        avatar: res.avatar || user?.avatar || null,
        parentReplyId: res.parentReplyId || null,
        replyingToUserName: res.replyingToUserName || null,
        replyingToUserHandle: res.replyingToUserHandle || null,
        createdAt: res.createdAt || Date.now(),
      }
      setComments(prev => {
        if (!Array.isArray(prev)) return [newReply]
        return [newReply, ...prev]
      })
      setLocalTweet(prev => prev ? { ...prev, comments: (prev.comments || 0) + 1 } : prev)
      // Sync reply count to feed cache so ActionBar updates immediately
      queryClient.setQueriesData({ queryKey: ['feed'], exact: false }, (old) => {
        if (!old) return old
        const pages = old.pages.map(page => ({
          ...page,
          posts: page.posts.map(t =>
            t.id === localTweet.id ? { ...t, comments: (t.comments || 0) + 1 } : t
          )
        }))
        return { pages, pageParams: old.pageParams }
      })
      setReplyText('')
      setReplyingTo(null)
    } catch (e) {
      console.error('[ReplyDebug] error:', e.message, { tweetId: localTweet?.id, postId, numericPostId })
      toast('回复失败: ' + (e.message || '未知错误'), 'error')
    } finally {
      setSubmitting(false)
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleReplySubmit()
    }
  }

  const openLightbox = (src) => setLightboxImg(src)
  const openVideoFullscreen = () => {
    if (localTweet.video) setFullscreenVideo({ src: localTweet.video, poster: localTweet.videoPoster || '' })
  }

  return (
    <>
      {/* Overlay */}
      <div
        className="fixed inset-0 z-[90] flex items-start justify-center pt-0 sm:pt-8 pb-0 overflow-y-auto"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose()
        }}
      >
        {/* Backdrop blur */}
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" />

        {/* Modal */}
        <div className="relative bg-white dark:bg-gray-900 w-full sm:max-w-lg sm:rounded-2xl shadow-2xl min-h-screen sm:min-h-0 sm:max-h-[90vh] flex flex-col animate-fadeIn z-10">
          {showShareCta && (
            <div className="flex items-center gap-2 bg-blue-600 px-4 py-2.5 text-sm text-white sm:rounded-t-2xl">
              <span className="flex-1">一键分享这条内容到微信 / 朋友圈 / 小红书 / 抖音</span>
              <button
                onClick={async () => {
                  try {
                    const pid = String(localTweet.id).startsWith('p') ? String(localTweet.id).slice(1) : localTweet.id
                    const url = window.location.origin + '/post/' + pid
                    const title = `${localTweet.userName || ''} 在 HHOYU 的帖子`
                    const text = localTweet.content?.slice(0, 200) ? `${localTweet.content.slice(0, 200).replace(/\n/g, ' ')} — 来自 HHOYU` : '在 HHOYU 分享了一个帖子'
                    await shareHhoyuContent({ title, text, url })
                  } catch (e) { if (e?.name !== 'AbortError') toast(e.message || '分享失败', 'error') }
                  setShowShareCta(false)
                }}
                className="rounded-full bg-white px-3 py-1 text-xs font-bold text-blue-700 hover:bg-blue-50"
              >立即分享</button>
              <button onClick={() => setShowShareCta(false)} className="text-white/80 hover:text-white" aria-label="关闭">✕</button>
            </div>
          )}
          {/* Close button */}
          <div className="sticky top-0 bg-white dark:bg-gray-900 z-10 flex items-center px-3 py-2 border-b border-gray-100 dark:border-gray-700 sm:rounded-t-2xl">
            <button
              onClick={onClose}
              className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Scrollable content */}
          <div className="flex-1 overflow-y-auto">
            {/* Post header */}
            <div className="px-4 pt-3 pb-1">
              <div className="flex items-center gap-3">
                <UserAvatar user={userObj} size="md" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1 text-sm">
                    <span className="font-bold text-gray-900 dark:text-gray-100 truncate">{localTweet.userName}</span>
                    {localTweet.verified && (
                      <span className="text-[11px] bg-blue-100 text-blue-600 font-medium px-1.5 py-0.5 rounded-full shrink-0 leading-none">已认证</span>
                    )}
                    <span className="text-gray-500 dark:text-gray-400 truncate">{localTweet.userHandle}</span>
                    <span className="text-gray-400 dark:text-gray-500 mx-1">·</span>
                    <span className="text-gray-500 dark:text-gray-400 whitespace-nowrap" title={new Date(localTweet.createdAt).toLocaleString()}>
                      {formatTimeAgo(localTweet.createdAt)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Post content */}
            {localTweet.postType === 'article' ? (
              <div className="px-5 pt-4 pb-3">
                <span className="inline-flex rounded-full bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-300 px-2 py-0.5 text-xs font-medium">文章</span>
                <h1 className="mt-3 mb-5 text-2xl font-bold leading-tight text-gray-900 dark:text-white">{localTweet.articleTitle}</h1>
                <div className="article-content" dangerouslySetInnerHTML={{ __html: localTweet.articleHtml || '' }} />
              </div>
            ) : (
              <div className="px-4 py-2 text-[15px] text-gray-900 dark:text-gray-100 leading-relaxed whitespace-pre-wrap break-words">
                {contentParts.map((part, i) =>
                  part.isHashtag ? (
                    <span key={i} className="text-blue-500 hover:underline cursor-pointer font-medium">{part.text}</span>
                  ) : (
                    <span key={i}>{part.text}</span>
                  )
                )}
              </div>
            )}

            {/* Media */}
            {localTweet.postType !== 'article' && allImages.length > 1 && (
              <div className={`mx-4 mt-2 grid gap-1 rounded-xl overflow-hidden ${
                allImages.length === 2 ? 'grid-cols-2' : 'grid-cols-2'
              }`}>
                {allImages.map((img, i) => (
                  <div key={i} className={`${allImages.length === 3 && i === 0 ? 'row-span-2 cursor-pointer' : 'cursor-pointer'}`}
                    onClick={() => openLightbox(img)}>
                    <img src={img} alt={`图片 ${i + 1}`}
                      className="w-full object-cover border border-gray-100 dark:border-gray-700 hover:opacity-90 transition-opacity"
                      style={{ maxHeight: '260px', minHeight: '140px' }}
                      loading="lazy"
                    />
                  </div>
                ))}
              </div>
            )}

            {localTweet.postType !== 'article' && allImages.length === 1 && !localTweet.video && (
              <div className="mx-4 mt-2 rounded-xl overflow-hidden border border-gray-200 dark:border-gray-700 cursor-pointer"
                onClick={() => openLightbox(allImages[0])}>
                <img src={allImages[0]} alt="动态图片"
                  className="w-full max-h-96 object-cover hover:opacity-90 transition-opacity"
                  loading="lazy"
                />
              </div>
            )}

            {localTweet.postType !== 'article' && !localTweet.video && ['queued', 'processing'].includes(localTweet.mediaStatus) && (
              <div className="mx-4 mt-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/60 aspect-video flex flex-col items-center justify-center gap-3 text-gray-500 dark:text-gray-400">
                <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                <span className="text-sm font-medium">视频处理中</span>
              </div>
            )}
            {localTweet.postType !== 'article' && !localTweet.video && localTweet.mediaStatus === 'failed' && (
              <div className="mx-4 mt-2 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 aspect-video flex items-center justify-center text-red-600 dark:text-red-400">
                <span className="text-sm font-medium">视频处理失败，请重新上传</span>
              </div>
            )}

            {localTweet.postType !== 'article' && localTweet.video && (
              <div className="mx-4 mt-2 rounded-xl overflow-hidden border border-gray-200 dark:border-gray-700 relative cursor-pointer group/video"
                onClick={openVideoFullscreen}>
                <video src={localTweet.video} className="w-full max-h-96" controls preload="metadata"
                  poster={localTweet.videoPoster || ''} />
                <div className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 group-hover/video:opacity-100 transition-opacity pointer-events-none">
                  <div className="w-14 h-14 bg-white/90 rounded-full flex items-center justify-center shadow-lg">
                    <svg className="w-6 h-6 text-gray-800 ml-1" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  </div>
                </div>
              </div>
            )}

            {/* Action bar */}
            <div className="px-4 py-1">
              <ActionBar tweet={localTweet} onLike={handleLocalLike} onComment={() => inputRef.current?.focus()} onBookmark={handleLocalBookmark} onRetweet={handleLocalRetweet} onShared={handleLocalShare} />
            </div>

            {/* Divider */}
            <div className="border-b border-gray-100 dark:border-gray-700 mx-4" />

            {/* Comments section */}
            <div className="px-4 py-3">
              <h3 className="text-base font-bold text-gray-900 dark:text-gray-100 mb-3">评论</h3>

              {loading && comments.length === 0 ? (
                <div className="flex justify-center py-10">
                  <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                </div>
              ) : comments.length === 0 ? (
                <div className="text-center py-10 text-gray-400 dark:text-gray-500 text-sm">暂无评论</div>
              ) : (
                <div className="space-y-4">
                  {comments.map((reply, idx) => (
                    <div key={reply.id || idx} className={`flex gap-3 ${reply.parentReplyId ? 'ml-10 pl-3 border-l-2 border-gray-100 dark:border-gray-800' : ''}`}>
                      <UserAvatar user={{ displayName: reply.userName || reply.displayName || '用户', avatar: reply.avatar }} size="sm" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1 text-sm">
                          <span className="font-bold text-gray-900 dark:text-gray-100 truncate">{reply.userName || reply.displayName}</span>
                          <span className="text-gray-500 dark:text-gray-400 truncate">{reply.userHandle || ''}</span>
                          <span className="text-gray-400 dark:text-gray-500">·</span>
                          <span className="text-gray-500 dark:text-gray-400 whitespace-nowrap">{formatTimeAgo(reply.createdAt)}</span>
                        </div>
                        <p className="mt-0.5 text-sm text-gray-900 dark:text-gray-100 whitespace-pre-wrap break-words">
                          {reply.parentReplyId && reply.replyingToUserHandle && (
                            <span className="text-blue-500 mr-1">回复 {reply.replyingToUserHandle}</span>
                          )}
                          {reply.content}
                        </p>
                        {!reply.parentReplyId && (
                          <button
                            onClick={() => { setReplyingTo(reply); inputRef.current?.focus() }}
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

              {/* Load more */}
              {hasMore && !loading && (
                <div className="text-center mt-4">
                  <button
                    onClick={loadMore}
                    className="px-6 py-2 text-sm text-blue-500 font-medium hover:bg-blue-50 dark:hover:bg-blue-900/30 rounded-full transition-colors"
                  >
                    加载更多
                  </button>
                </div>
              )}

              {loading && comments.length > 0 && (
                <div className="flex justify-center py-4">
                  <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                </div>
              )}
            </div>
          </div>

          {/* Fixed bottom reply input */}
          <div className="sticky bottom-0 bg-white dark:bg-gray-900 border-t border-gray-100 dark:border-gray-700 px-4 py-3">
            {replyingTo && (
              <div className="mb-2 ml-11 flex items-center justify-between rounded-lg bg-gray-50 dark:bg-gray-800 px-3 py-2 text-xs text-gray-500 dark:text-gray-300">
                <span>回复 {replyingTo.userHandle || replyingTo.userName}</span>
                <button onClick={() => setReplyingTo(null)} className="ml-2 text-gray-400 hover:text-gray-700 dark:hover:text-white">取消</button>
              </div>
            )}
            <div className="flex items-center gap-3">
              <UserAvatar user={user ? { displayName: user.displayName || user.username || '我', avatar: user.avatar } : { displayName: '?' }} size="sm" />
              <div className="flex-1 flex gap-2">
                <input
                  ref={inputRef}
                  type="text"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={user ? (replyingTo ? `回复 ${replyingTo.userHandle || replyingTo.userName}...` : '写下你的回复...') : '登录后可回复'}
                  className="flex-1 bg-gray-100 dark:bg-gray-800 dark:text-gray-100 rounded-full px-4 py-2 text-sm outline-none focus:ring-1 focus:ring-blue-500"
                  disabled={!user}
                />
                <button
                  onClick={handleReplySubmit}
                  disabled={!replyText.trim() || submitting || !user}
                  className="bg-blue-500 text-white font-bold text-sm rounded-full px-4 py-1 hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {submitting ? '...' : '回复'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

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
          <video
            src={fullscreenVideo.src}
            poster={fullscreenVideo.poster}
            controls
            autoPlay
            playsInline
            preload="metadata"
            className="max-w-full max-h-full bg-black"
            onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </>
  )
}

export default PostDetailModal
