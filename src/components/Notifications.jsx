import { memo } from 'react'
import UserAvatar from './UserAvatar.jsx'
import { formatTimeAgo } from '../utils.js'

const ICONS = {
  like: (
    <svg className="w-5 h-5 text-pink-500" fill="currentColor" viewBox="0 0 24 24">
      <path d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
    </svg>
  ),
  follow: (
    <svg className="w-5 h-5 text-blue-500" fill="currentColor" viewBox="0 0 24 24">
      <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
    </svg>
  ),
  reply: (
    <svg className="w-5 h-5 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" />
    </svg>
  ),
  share: (
    <svg className="w-5 h-5 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
    </svg>
  ),
  gift: (
    <svg className="w-5 h-5 text-amber-500" fill="currentColor" viewBox="0 0 24 24">
      <path d="M20 6h-2.18c.11-.31.18-.65.18-1a2.996 2.996 0 00-5.5-1.65l-.5.67-.5-.68C10.96 2.54 10.05 2 9 2 7.34 2 6 3.34 6 5c0 .35.07.69.18 1H4c-1.1 0-2 .9-2 2v2c0 .55.23 1.05.59 1.41C2.95 11.77 3.45 12 4 12h1v7c0 1.1.9 2 2 2h10c1.1 0 2-.9 2-2v-7h1c.55 0 1.05-.23 1.41-.59.36-.36.59-.86.59-1.41V8c0-1.1-.9-2-2-2zM11 20H7v-7h4v7zm0-9H4V8h7v3zm2-3h7v3h-7V8zm0 10v-7h4v7h-4z" />
    </svg>
  ),
}

const DESCRIPTIONS = {
  like: '赞了你的帖子',
  follow: '关注了你',
  reply: '回复了你的帖子',
  share: '转发了你的帖子',
  gift: '送了徽章给你',
}

const AVATAR_COLORS = ['#e11d48', '#2563eb', '#059669', '#d97706', '#7c3aed', '#db2777', '#0891b2']

function getColor(name) {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (name.charCodeAt(i) + ((hash << 5) - hash)) >>> 0
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]
}

function Notifications({ notifications, onPostClick, onUserClick }) {
  if (!notifications || notifications.length === 0) {
    return (
      <div>
        <header className="sticky top-0 z-10 bg-white/80 dark:bg-black/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-800 px-4 py-3">
          <h1 className="text-xl font-bold dark:text-white">通知</h1>
        </header>
        <div className="flex flex-col items-center justify-center py-20 text-gray-400 dark:text-gray-500">
          <svg className="w-12 h-12 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
          </svg>
          <p className="text-lg">暂无通知</p>
          <p className="text-sm mt-1">当有人与你互动时，会在这里显示。</p>
        </div>
      </div>
    )
  }

  return (
    <div>
      <header className="sticky top-0 z-10 bg-white/80 dark:bg-black/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-800 px-4 py-3">
        <h1 className="text-xl font-bold dark:text-white">通知</h1>
      </header>

      {notifications.map((n) => {
        const displayName = n.fromUser?.displayName || n.fromUser?.username || '未知'
        const preview = n.postPreview || n.tweetContent || ''
        const handleClick = () => {
          if (n.postId && onPostClick) onPostClick('p' + n.postId)
          else if (n.fromUserId && onUserClick) onUserClick('u' + n.fromUserId)
        }
        return (
          <div
            key={n.id}
            onClick={handleClick}
            className={`flex items-start gap-3 px-4 py-3 border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors cursor-pointer ${
              !n.read ? 'bg-blue-50/50 dark:bg-blue-900/20' : ''
            }`}
          >
            <div className="mt-0.5 shrink-0">{ICONS[n.type] || ICONS.gift}</div>
            <div className="flex-1 min-w-0">
              <div onClick={(e) => { e.stopPropagation(); const uid = n.fromUser?.id || n.fromUserId; if (uid && onUserClick) onUserClick('u' + uid) }}>
                <UserAvatar user={n.fromUser || { displayName }} size="sm" className="mb-1.5" />
              </div>
              <p className="text-sm text-gray-900 dark:text-gray-100">
                <span className="font-bold">{displayName}</span> {DESCRIPTIONS[n.type] || '与你互动'}
              </p>
              {preview && (
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                  &ldquo;{preview.slice(0, 80)}{preview.length > 80 ? '...' : ''}&rdquo;
                </p>
              )}
              <span className="text-xs text-gray-400 dark:text-gray-500 mt-1 block">{formatTimeAgo(n.time || n.createdAt)}</span>
            </div>
            {!n.read && (
              <div className="w-2 h-2 rounded-full bg-blue-500 mt-2 shrink-0" />
            )}
          </div>
        )
      })}
    </div>
  )
}

export default memo(Notifications)
