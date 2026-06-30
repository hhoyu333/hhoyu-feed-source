import { memo, useState, useRef, useEffect } from 'react'
import UserAvatar from '../UserAvatar.jsx'

function getMessagePreview(message) {
  if (!message) return '开始聊天'
  if (message.status === 'revoked') return '[消息已撤回]'
  if (message.type === 'image' || message.media_type === 'image') return '[图片]'
  if (message.type === 'video' || message.media_type === 'video') return '[视频]'
  if (message.type === 'file') {
    try {
      const p = typeof message.payload === 'string' ? JSON.parse(message.payload || '{}') : (message.payload || {})
      if (p.fileType === 'model/stl') return '[STL 模型]'
    } catch {}
    return '[文件]'
  }
  if (message.type === 'imaging_case_card') return '[医学影像卡片]'
  if (message.type === 'material_asset') return '[素材]'
  return message.body || message.content || '开始聊天'
}

function formatTime(ts) {
  if (!ts) return ''
  const d = new Date(ts.replace(' ', 'T'))
  const now = new Date()
  const diff = now - d
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return `${Math.floor(diff / 60000)}分前`
  if (diff < 86400000) {
    return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
  }
  return `${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getDate().toString().padStart(2, '0')}`
}

function getIdentityBadge(user) {
  const role = user.role || ''
  const title = user.title || ''
  const bio = user.bio || ''
  if (role && role !== 'user') return role
  if (title) return title
  if (bio && bio.length <= 10) return bio
  return null
}

// Elegant action menu popup
function ActionMenu({ conv, onTogglePin, onToggleMute, onDeleteAll, onClose }) {
  const menuRef = useRef(null)

  useEffect(() => {
    const handler = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) onClose() }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [onClose])

  const actions = [
    {
      key: 'pin',
      label: conv.pinned ? '取消置顶' : '置顶',
      icon: (
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" />
        </svg>
      ),
      active: conv.pinned,
      activeClass: 'text-amber-500 bg-amber-50 hover:bg-amber-100 dark:text-amber-400 dark:bg-amber-950/30',
      inactiveClass: 'text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800',
      onClick: () => { onTogglePin(conv.id); onClose() },
    },
    {
      key: 'mute',
      label: conv.muted ? '取消免打扰' : '免打扰',
      icon: (
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M11 5L6 9H2v6h4l5 4V5z" />
          <line x1="23" y1="9" x2="17" y2="15" />
          <line x1="17" y1="9" x2="23" y2="15" />
        </svg>
      ),
      active: conv.muted,
      activeClass: 'text-gray-500 bg-gray-100 hover:bg-gray-200 dark:text-gray-400 dark:bg-gray-800',
      inactiveClass: 'text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800',
      onClick: () => { onToggleMute(conv.id); onClose() },
    },
    {
      key: 'delete',
      label: '删除',
      icon: (
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <polyline points="3 6 5 6 21 6" />
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          <line x1="10" y1="11" x2="10" y2="17" />
          <line x1="14" y1="11" x2="14" y2="17" />
        </svg>
      ),
      active: false,
      activeClass: '',
      inactiveClass: 'text-red-500 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30',
      onClick: () => { onDeleteAll?.(conv.id); onClose() },
    },
  ]

  return (
    <div
      ref={menuRef}
      className="absolute right-0 top-full z-40 mt-1 w-44 overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-xl backdrop-blur-sm dark:border-gray-700 dark:bg-gray-900"
      onClick={(e) => e.stopPropagation()}
    >
      {actions.map((a) => (
        <button
          key={a.key}
          onClick={a.onClick}
          className={`flex w-full items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
            a.active ? a.activeClass : a.inactiveClass
          } ${a.key === 'delete' ? 'border-t border-gray-50 dark:border-gray-800' : ''}`}
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-current/5">
            {a.icon}
          </span>
          <span className="font-medium">{a.label}</span>
        </button>
      ))}
    </div>
  )
}

function ConversationItem({ conv, isSelected, onSelect, onUserClick, onTogglePin, onToggleMute, onDeleteAll }) {
  const otherUser = conv.otherUser || conv
  const hasUnread = conv.unread > 0
  const lastMsg = conv.lastMessage
  const identity = getIdentityBadge(otherUser)
  const displayName = otherUser.display_name || otherUser.username
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <div className="relative">
      <div
        onClick={() => { onSelect(conv); setMenuOpen(false) }}
        className={`group relative flex cursor-pointer items-center gap-3 rounded-xl px-3 py-3 transition-all ${
          isSelected
            ? 'bg-blue-50 shadow-sm ring-1 ring-blue-100 dark:bg-blue-950/50 dark:ring-blue-900'
            : 'hover:bg-gray-50 dark:hover:bg-gray-900'
        }`}
      >
        {/* Avatar */}
        <div className="shrink-0">
          <div onClick={(e) => { e.stopPropagation(); onUserClick?.(otherUser.id) }} className="cursor-pointer">
            <UserAvatar
              user={{ displayName: otherUser.display_name, username: otherUser.username, avatar: otherUser.avatar }}
              size="sm"
            />
          </div>
        </div>

        {/* Info */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <span className="flex items-center gap-1.5 min-w-0">
              <span className={`truncate text-sm leading-tight ${
                hasUnread ? 'font-bold text-gray-900 dark:text-gray-100' : 'font-semibold text-gray-800 dark:text-gray-300'
              }`}>
                {displayName}
              </span>
              {identity ? (
                <span className="shrink-0 rounded-md bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-500 dark:bg-gray-800 dark:text-gray-400">
                  {identity}
                </span>
              ) : null}
              {conv.muted ? <span className="text-[10px] shrink-0 opacity-60">🔇</span> : null}
              {conv.pinned ? <span className="text-[10px] shrink-0 opacity-60">📌</span> : null}
            </span>
            <span className="shrink-0 text-[10px] text-gray-400">{formatTime(lastMsg?.created_at)}</span>
          </div>
          <p className={`mt-1 truncate text-xs leading-tight ${
            hasUnread ? 'font-medium text-gray-900 dark:text-gray-100' : 'text-gray-500 dark:text-gray-400'
          }`}>
            {getMessagePreview(lastMsg)}
          </p>
        </div>

        {/* Unread badge */}
        {hasUnread ? (
          <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-blue-500 px-1.5 text-[10px] font-bold leading-none text-white shadow-sm">
            {conv.unread > 9 ? '9+' : conv.unread}
          </span>
        ) : null}

        {/* "..." menu trigger */}
        <div className="relative shrink-0">
          <button
            onClick={(e) => { e.stopPropagation(); setMenuOpen((o) => !o) }}
            className={`flex h-7 w-7 items-center justify-center rounded-full transition-all hover:bg-gray-100 hover:text-gray-600 ${
              menuOpen ? 'text-gray-600 bg-gray-100' : 'text-gray-400 opacity-100 sm:opacity-0 sm:group-hover:opacity-100'
            }`}
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="12" cy="5" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="12" cy="19" r="2" />
            </svg>
          </button>

          {menuOpen && (
            <ActionMenu
              conv={conv}
              onTogglePin={onTogglePin}
              onToggleMute={onToggleMute}
              onDeleteAll={onDeleteAll}
              onClose={() => setMenuOpen(false)}
            />
          )}
        </div>
      </div>
    </div>
  )
}

export default memo(ConversationItem)
