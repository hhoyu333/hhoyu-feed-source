import { memo, useMemo } from 'react'
import PostItem from './PostItem.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import LoginRequiredPage from './LoginRequiredPage.jsx'

function BookmarksPage({ feed, currentUserId, onLike, onComment, onBookmark, onHashtagClick, onDelete, onLogin }) {
  const { user } = useAuth()
  const bookmarks = useMemo(() => feed.filter(t => t.bookmarked), [feed])

  if (!user) {
    return (
      <LoginRequiredPage
        title="请先登录以查看收藏"
        icon={
          <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
          </svg>
        }
        onLogin={onLogin}
      />
    )
  }

  if (bookmarks.length === 0) {
    return (
      <div>
        <header className="sticky top-0 z-10 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-700 px-4 py-3">
          <h1 className="text-xl font-bold dark:text-white">收藏</h1>
        </header>
        <div className="flex flex-col items-center justify-center py-20 text-gray-400 dark:text-gray-500">
          <svg className="w-12 h-12 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
          </svg>
          <p className="text-lg">暂无收藏</p>
          <p className="text-sm mt-1">点击推文下方的 📑 按钮即可收藏</p>
        </div>
      </div>
    )
  }

  return (
    <div>
      <header className="sticky top-0 z-10 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-700 px-4 py-3">
        <h1 className="text-xl font-bold dark:text-white">收藏</h1>
        <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">{bookmarks.length} 条收藏</p>
      </header>
      {bookmarks.map(tweet => (
        <PostItem
          key={tweet.id}
          tweet={tweet}
          isOwner={tweet.userId === currentUserId}
          onDelete={onDelete}
          onLike={onLike}
          onComment={onComment}
          
          onBookmark={onBookmark}
          onHashtagClick={onHashtagClick}
        />
      ))}
    </div>
  )
}

export default memo(BookmarksPage)
