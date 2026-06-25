import { useState, memo } from 'react'
import { useAuth } from '../context/AuthContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { useQueryClient } from '@tanstack/react-query'
import { shareHhoyuContent } from '../utils/share.js'

function ActionBar({ tweet, onLike, onComment, onBookmark, onRetweet, onShared }) {
  const [animating, setAnimating] = useState(false)
  const [sharing, setSharing] = useState(false)
  const { user, apiCall } = useAuth()
  const { toast, confirm } = useToast()
  const queryClient = useQueryClient()

  const shareCost = tweet.shareCost || 0

  const stopCardOpen = (e) => e.stopPropagation()

  const handleLike = (e) => {
    stopCardOpen(e)
    setAnimating(true)
    onLike(tweet.id)
    setTimeout(() => setAnimating(false), 300)
  }

  const handleComment = (e) => {
    stopCardOpen(e)
    onComment(tweet.id)
  }

  const handleBookmark = (e) => {
    stopCardOpen(e)
    onBookmark(tweet.id)
  }

  const handleRetweet = (e) => {
    stopCardOpen(e)
    const willRetweet = !tweet.retweeted
    onRetweet(tweet.id)
    if (user) toast(willRetweet ? '已转发到你的主页' : '已取消转发', 'success')
  }

  const handleWebShare = async (e) => {
    stopCardOpen(e)
    if (sharing) return

    if (shareCost > 0) {
      if (!user || !apiCall) {
        toast('请先登录后分享付费内容', 'warning')
        return
      }
      const ok = await confirm(
        `分享此帖需要支付 ${shareCost} 徽章给创作者「${tweet.userName}」，确认分享？`
      )
      if (!ok) return
    }

    setSharing(true)
    try {
      const postId = tweet.id.startsWith('p') ? tweet.id.slice(1) : tweet.id
      const url = window.location.origin + '/post/' + postId
      const title = `${tweet.userName} 在 HHOYU 的帖子`
      const text = tweet.content?.slice(0, 200) ? `${tweet.content.slice(0, 200).replace(/\n/g, ' ')} — 来自 HHOYU` : '在 HHOYU 分享了一个帖子'
      const recordShare = async () => {
        if (!apiCall) return
        const res = await apiCall(`/api/posts/${postId}/share`, { method: 'POST' })
        onShared?.(res)
        queryClient.invalidateQueries({ queryKey: ['feed'] })
        if (res.cost > 0) {
          toast(`已支付 ${res.cost} 徽章给创作者`, 'success')
          queryClient.invalidateQueries({ queryKey: ['coins'] })
          if (res.balance !== undefined) {
            window.dispatchEvent(new CustomEvent('coin-balance-changed', { detail: res.balance }))
          }
        }
      }

      // Paid sharing must settle before exposing a shareable link.
      if (shareCost > 0) await recordShare()

      // Unified share: web → system share sheet; desktop → ShareModal (微信/朋友圈/小红书/抖音)
      await shareHhoyuContent({ title, text, url })

      if (shareCost === 0) await recordShare()
    } catch (e) {
      if (e?.name !== 'AbortError') toast(e.message || '分享失败', 'error')
    } finally {
      setSharing(false)
    }
  }

  return (
    <div className="flex items-center justify-between max-w-md mt-1 -ml-2" data-no-card-open>
      {/* Comment */}
      <button
        onClick={handleComment}
        className="flex items-center gap-1.5 px-2 py-1.5 rounded-full text-sm text-gray-500 hover:text-blue-600 hover:bg-blue-100 dark:text-gray-400 dark:hover:text-blue-400 dark:hover:bg-blue-900/40 transition-colors"
      >
        <svg className="w-[18px] h-[18px]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
        </svg>
        <span>{tweet.comments > 0 ? tweet.comments : ''}</span>
      </button>

      {/* Share — with cost badge + confirmation for paid shares */}
      <button
        onClick={handleWebShare}
        disabled={sharing}
        title={shareCost > 0 ? `分享需支付 ${shareCost} 徽章给创作者` : '分享帖子'}
        className={`flex items-center gap-1.5 px-2 py-1.5 rounded-full text-sm transition-colors disabled:opacity-50 ${
          shareCost > 0
            ? 'text-amber-600 dark:text-amber-400 hover:text-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/40'
            : 'text-gray-500 dark:text-gray-400 hover:text-green-600 hover:bg-green-100 dark:hover:text-green-400 dark:hover:bg-green-900/40'
        }`}
      >
        <svg className="w-[18px] h-[18px]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
        </svg>
        {sharing ? (
          <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
        ) : (
          <>
            {tweet.shares > 0 && <span className="tabular-nums">{tweet.shares}</span>}
            {shareCost > 0 && (
              <span className="text-[11px] font-bold bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 px-1.5 py-0.5 rounded-full ml-0.5">
                🪙{shareCost}
              </span>
            )}
          </>
        )}
      </button>

      {/* Retweet — internal repost */}
      <button
        onClick={handleRetweet}
        aria-pressed={tweet.retweeted}
        className={`flex items-center gap-1.5 px-2 py-1.5 rounded-full text-sm transition-colors ${
          tweet.retweeted
            ? 'text-green-500 hover:bg-green-100 dark:hover:bg-green-900/40'
            : 'text-gray-500 dark:text-gray-400 hover:text-green-500 hover:bg-green-100 dark:hover:text-green-400 dark:hover:bg-green-900/40'
        }`}
      >
        <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill={tweet.retweeted ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
        </svg>
        <span>{tweet.retweets > 0 ? tweet.retweets : ''}</span>
      </button>

      {/* Bookmark */}
      <button
        onClick={handleBookmark}
        aria-pressed={tweet.bookmarked}
        className={`flex items-center gap-1.5 px-2 py-1.5 rounded-full text-sm transition-colors ${
          tweet.bookmarked
            ? 'text-yellow-500 hover:bg-yellow-100 dark:hover:bg-yellow-900/40'
            : 'text-gray-500 dark:text-gray-400 hover:text-yellow-500 hover:bg-yellow-100 dark:hover:text-yellow-400 dark:hover:bg-yellow-900/40'
        }`}
      >
        <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill={tweet.bookmarked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
        </svg>
        <span>{tweet.bookmarks > 0 ? tweet.bookmarks : ''}</span>
      </button>

      {/* Like */}
      <button
        onClick={handleLike}
        aria-pressed={tweet.liked}
        className={`flex items-center gap-1.5 px-2 py-1.5 rounded-full text-sm transition-all duration-200 ${
          tweet.liked
            ? 'text-pink-500 hover:bg-pink-100 dark:hover:bg-pink-900/40'
            : 'text-gray-500 dark:text-gray-400 hover:text-pink-500 hover:bg-pink-100 dark:hover:text-pink-400 dark:hover:bg-pink-900/40'
        } ${animating ? 'scale-110' : ''}`}
      >
        <svg className={`w-[18px] h-[18px] transition-all duration-200 ${animating ? 'animate-heartBeat' : ''}`} viewBox="0 0 24 24" fill={tweet.liked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={tweet.liked ? 0 : 2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
        </svg>
        <span className={tweet.liked ? 'font-semibold' : ''}>{tweet.likes > 0 ? tweet.likes : ''}</span>
      </button>
    </div>
  )
}

export default memo(ActionBar)
