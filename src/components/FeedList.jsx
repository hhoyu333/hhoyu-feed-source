import { memo, useEffect, useRef } from 'react'
import PostItem from './PostItem.jsx'
import { SkeletonFeed } from './Skeleton.jsx'
import CaseImagingCard from './im/CaseImagingCard.jsx'

function FeedList({ feed, currentUserId, onDelete, onLike, onComment, onBookmark, onRetweet, onOpen, replyingTo, replyText, onReplyTextChange, onReplySubmit, onHashtagClick, onUserClick, fetchNextPage, hasNextPage, isFetchingNextPage, isSearching, searchQuery, searchResultCount, footer }) {
  const sentinelRef = useRef(null)

  // Infinite scroll — fetch next page from server when sentinel is visible
  useEffect(() => {
    if (!hasNextPage || !fetchNextPage || !sentinelRef.current || !feed) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          fetchNextPage()
        }
      },
      { rootMargin: '200px' }
    )
    observer.observe(sentinelRef.current)
    return () => observer.disconnect()
  }, [hasNextPage, fetchNextPage, feed])

  // Skeleton loading (first page loading)
  if (!feed) {
    return <SkeletonFeed count={5} />
  }

  if (feed.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-gray-400">
        <svg className="w-12 h-12 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9a2 2 0 00-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z" />
        </svg>
        <p className="text-lg">暂无动态，来发布第一条吧！</p>
      </div>
    )
  }

  return (
    <div>
      {/* Search status bar */}
      {isSearching && (
        <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800 text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2">
          <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" strokeDasharray="31.4 31.4" />
          </svg>
          搜索中...
        </div>
      )}
      {!isSearching && searchQuery && (
        <div className="px-4 py-2 border-b border-gray-100 dark:border-gray-800 text-sm text-gray-500 dark:text-gray-400">
          搜索「<span className="font-medium text-gray-700 dark:text-gray-200">{searchQuery}</span>」— {searchResultCount ?? 0} 条结果
        </div>
      )}
      {feed.map((tweet) => {
        if (tweet.type === 'imaging_case') {
          return (
            <article key={tweet.id} className="border-b border-gray-100 dark:border-gray-800 p-4">
              <div className="flex items-center gap-2 mb-2">
                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white text-[10px] font-bold">
                  {(tweet.userName || '?').charAt(0)}
                </div>
                <div>
                  <span className="text-sm font-medium">{tweet.userName}</span>
                  <span className="text-xs text-gray-400 ml-1">@{tweet.userUsername}</span>
                </div>
                <span className="ml-auto text-xs text-gray-400">{tweet.privacyLabel}</span>
              </div>
              <CaseImagingCard payload={{ title: tweet.title, privacyMode: tweet.privacyMode, coverUrl: tweet.coverUrl, summary: { modality: tweet.modality, measurementCount: tweet.measurementCount, canalMarked: tweet.canalCount > 0, sliceCount: tweet.sliceCount } }} />
            </article>
          )
        }
        return (
        <PostItem
          key={tweet.feedItemId || tweet.id}
          tweet={tweet}
          isOwner={tweet.userId === currentUserId}
          onDelete={onDelete}
          onLike={onLike}
          onComment={onComment}
          onBookmark={onBookmark}
          onRetweet={onRetweet}
          onOpen={onOpen}
          isReplying={replyingTo === tweet.id}
          replyText={replyText}
          onReplyTextChange={onReplyTextChange}
          onReplySubmit={onReplySubmit}
          onHashtagClick={onHashtagClick}
          onUserClick={onUserClick}
        />
        )
      })}
      {/* Sentinel for infinite scroll trigger */}
      {hasNextPage && (
        <div ref={sentinelRef} className="flex items-center justify-center py-6 text-gray-400">
          {isFetchingNextPage ? (
            <>
              <svg className="animate-spin w-5 h-5 mr-2" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" strokeDasharray="31.4 31.4" />
              </svg>
              加载更多...
            </>
          ) : (
            <span className="text-sm">上滑加载更多</span>
          )}
        </div>
      )}
      {!hasNextPage && feed.length > 0 && !footer && (
        <div className="text-center py-6 text-gray-400 text-sm">已加载全部动态</div>
      )}
      {footer && (
        <div className="mt-2">{footer}</div>
      )}
    </div>
  )
}

export default memo(FeedList)
