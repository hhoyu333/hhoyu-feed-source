import { memo } from 'react'

// Shared avatar component — shows user avatar or initials fallback
export default memo(function UserAvatar({ user, size = 'md', className = '', onClick }) {
  const sizes = { xs: 'w-6 h-6 text-[10px]', sm: 'w-8 h-8 text-xs', md: 'w-10 h-10 text-sm', lg: 'w-24 h-24 text-2xl' }
  const sizeClass = sizes[size] || sizes.md
  const avatarUrl = user?.avatar || user?.avatar_url || null
  const name = user?.displayName || user?.display_name || user?.userName || user?.name || user?.username || '?'
  const initial = name.charAt(0).toUpperCase()

  const Tag = onClick ? 'button' : 'div'

  return (
    <Tag
      onClick={onClick}
      className={`${sizeClass} rounded-full overflow-hidden flex items-center justify-center font-bold shrink-0 ${
        onClick ? 'cursor-pointer hover:ring-2 ring-blue-300 transition-all' : ''
      } ${className}`}
      style={!avatarUrl ? { background: 'linear-gradient(135deg, #3b82f6, #8b5cf6)' } : {}}
    >
      {avatarUrl ? (
        <img src={avatarUrl} alt={name} className="w-full h-full object-cover" />
      ) : (
        <span className="text-white">{initial}</span>
      )}
    </Tag>
  )
})

// Shorthand for clickable avatar that navigates to profile
export function ClickableAvatar({ user, size, onProfileClick }) {
  return <UserAvatar user={user} size={size} onClick={() => onProfileClick?.(user)} />
}
