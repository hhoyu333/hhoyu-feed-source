import { useMemo, memo } from 'react'
import UserAvatar from './UserAvatar.jsx'

const ROLE_LABELS = {
  user: '用户', vip: 'VIP', pro: 'Pro', city: '城市管理员', admin: '管理员', superadmin: '超级管理员',
}
const ROLE_BADGES = {
  user: 'bg-gray-400', vip: 'bg-yellow-400', pro: 'bg-purple-500', city: 'bg-blue-500', admin: 'bg-red-500', superadmin: 'bg-red-700',
}

function buildNavItems(user, isRole) {
  const items = [
    { id: 'home', label: '首页', icon: (active) => (
      <svg className="w-6 h-6 xl:w-6 xl:h-6" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 0 : 2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
      </svg>
    )},
    { id: 'dicom', label: 'CT查看', icon: (active) => (
      <svg className="w-6 h-6 xl:w-6 xl:h-6" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 0 : 2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 5.25A2.25 2.25 0 016.75 3h10.5a2.25 2.25 0 012.25 2.25v13.5A2.25 2.25 0 0117.25 21H6.75a2.25 2.25 0 01-2.25-2.25V5.25z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 7.5h8M8 16.5h8M8.25 12h7.5M12 8.25v7.5M9.75 9.75l4.5 4.5M14.25 9.75l-4.5 4.5" />
      </svg>
    )},
    { id: 'explore', label: '发现', icon: (active) => (
      <svg className="w-6 h-6 xl:w-6 xl:h-6" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 0 : 2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
      </svg>
    )},
    { id: 'notifications', label: '通知', icon: (active) => (
      <svg className="w-6 h-6 xl:w-6 xl:h-6" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 0 : 2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
      </svg>
    )},
    { id: 'messages', label: '私信', icon: (active) => (
      <svg className="w-6 h-6 xl:w-6 xl:h-6" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 0 : 2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
      </svg>
    )},
  ]

  if (user) {
    items.push(
      { id: 'bookmarks', label: '收藏', icon: (active) => (
        <svg className="w-6 h-6 xl:w-6 xl:h-6" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 0 : 2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M17.593 3.322c1.1.128 1.907 1.077 1.907 2.185V21L12 17.25 4.5 21V5.507c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0111.186 0z" />
        </svg>
      )},
      { id: 'talent-pool', label: '人才库', icon: (active) => (
        <svg className="w-6 h-6 xl:w-6 xl:h-6" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 0 : 2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
        </svg>
      )},
      { id: 'profile', label: '我的', icon: (active) => (
        <svg className="w-6 h-6 xl:w-6 xl:h-6" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 0 : 2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
        </svg>
      )},
    )
  } else {
    items.push(
      { id: 'profile', label: '登录', icon: (active) => (
        <svg className="w-6 h-6 xl:w-6 xl:h-6" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 0 : 2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
        </svg>
      )},
    )
  }

  // Creator button for all logged-in users
  if (user) {
    items.splice(4, 0, {
      id: 'creator',
      label: '创作者',
      icon: (active) => (
        <svg className="w-6 h-6 xl:w-6 xl:h-6" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 0 : 2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.455 2.456L21.75 6l-1.036.259a3.375 3.375 0 00-2.455 2.456zM16.894 20.567L16.5 21.75l-.394-1.183a2.25 2.25 0 00-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 001.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 001.423 1.423l1.183.394-1.183.394a2.25 2.25 0 00-1.423 1.423z" />
        </svg>
      ),
    })
  }

  return items
}

function Sidebar({ current, onChange, unreadCount, unreadMessages, user, onLogin, onLogout, isRole, onCoinClick, onCloseMobile, onUserClick }) {
  const navItems = buildNavItems(user, isRole)

  return (
    <nav className="flex flex-col w-48 lg:w-16 xl:w-52 h-full bg-white dark:bg-black border-r border-gray-200 dark:border-gray-800 transition-[width] duration-200">
      <div className="shrink-0 px-1 xl:px-3 pt-3 pb-1">
        {onCloseMobile && (
          <div className="relative flex items-center justify-center mb-3 lg:hidden">
            <img src="/logo1.png" alt="Logo" className="w-20 h-20 object-contain rounded-lg shadow-sm dark:hidden" />
            <img src="/logo2.png" alt="Logo" className="w-20 h-20 object-contain rounded-lg shadow-sm hidden dark:block" />
            <button onClick={onCloseMobile} className="absolute top-0 right-0 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800">
              <svg className="w-4 h-4 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}
        <div className="mb-1 hidden lg:flex flex-col items-center w-full">
          <img src="/logo1.png" alt="Logo" className="w-8 lg:w-7 xl:w-12 h-8 lg:h-7 xl:h-12 object-contain rounded-lg shadow-sm mb-1 dark:hidden" />
          <img src="/logo2.png" alt="Logo" className="w-8 lg:w-7 xl:w-12 h-8 lg:h-7 xl:h-12 object-contain rounded-lg shadow-sm mb-1 hidden dark:block" />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-1 xl:px-2 pb-1 overscroll-contain">
        {navItems.map((item) => {
          const active = current === item.id
          return (
            <button
              key={item.id}
              onClick={() => onChange(item.id)}
              className={`flex flex-row items-center justify-center gap-2 xl:gap-4 px-2 py-1.5 xl:py-2 rounded-xl text-xs xl:text-sm transition-colors mb-0.5 relative w-full ${
                active ? 'font-bold text-gray-900 dark:text-gray-100 bg-gray-100 dark:bg-gray-800' : 'font-normal text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
            >
              <span className="flex items-center justify-center shrink-0">{item.icon(active)}</span>
              <span className="hidden xl:inline text-[11px] xl:text-sm leading-tight w-12 text-left">{item.label}</span>
              {item.id === 'notifications' && unreadCount > 0 && (
                <span className="absolute top-1 right-1 min-w-[18px] h-[18px] flex items-center justify-center bg-blue-500 text-white text-[10px] font-bold rounded-full px-1">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
              {item.id === 'messages' && unreadMessages > 0 && (
                <span className="absolute top-1 right-1 min-w-[18px] h-[18px] flex items-center justify-center bg-blue-500 text-white text-[10px] font-bold rounded-full px-1">
                  {unreadMessages > 99 ? '99+' : unreadMessages}
                </span>
              )}
            </button>
          )
        })}

        {isRole && isRole('city') && (
          <button
            onClick={() => onChange('admin')}
            className={`flex flex-row items-center justify-center gap-2 xl:gap-4 px-2 py-1.5 rounded-xl text-xs xl:text-sm transition-colors mb-0.5 w-full ${
              current === 'admin' ? 'font-bold text-red-600 bg-red-50 dark:bg-red-900/30' : 'font-normal text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
            }`}
          >
            <svg className="w-6 h-6 xl:w-6 xl:h-6" fill={current === 'admin' ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={current === 'admin' ? 0 : 2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            <span className="hidden xl:inline text-[11px] xl:text-sm leading-tight w-12 text-left">管理</span>
          </button>
        )}
      </div>

      <div className="shrink-0 border-t border-gray-100 dark:border-gray-800 px-1 xl:px-2 pt-1.5 pb-1">
        {user ? (
          <div className="flex flex-col items-center gap-2">
            <div className="flex flex-col items-center gap-1 cursor-pointer hover:opacity-80 transition-opacity" onClick={onUserClick}>
              <UserAvatar user={user} size="sm" />
              <div className="hidden xl:flex flex-col items-center gap-0.5">
                <span className="font-bold text-[11px] text-gray-900 dark:text-gray-100 text-center truncate">{user.displayName || user.username}</span>
                <span className={`shrink-0 inline-block text-[8px] px-1.5 py-0.5 rounded-full text-white ${ROLE_BADGES[user.role] || 'bg-gray-400'}`}>
                  {ROLE_LABELS[user.role] || user.role}
                </span>
                <span className="text-[10px] text-gray-500">@{user.username}</span>
              </div>
            </div>
            <div className="flex flex-col items-center gap-1 w-full">
              <button
                className="w-full flex items-center justify-center gap-1 text-xs font-medium bg-yellow-50 dark:bg-yellow-900/20 hover:bg-yellow-100 dark:hover:bg-yellow-900/40 text-yellow-700 dark:text-yellow-400 py-1 rounded-lg transition-colors border border-yellow-200 dark:border-yellow-700"
                title="徽章余额"
                onClick={() => onCoinClick?.()}
              >
                <span className="hidden xl:inline">🪙 {user.coinBalance ?? 0}</span>
                <span className="xl:hidden text-sm">🪙</span>
              </button>
              <button onClick={onLogout} className="flex items-center justify-center gap-1.5 text-xs text-gray-400 hover:text-red-500 dark:text-gray-500 dark:hover:text-red-400 transition-colors py-0.5 w-full">
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                </svg>
                <span className="hidden xl:inline">退出</span>
              </button>
            </div>
          </div>
        ) : (
          <button onClick={onLogin} className="w-full py-1.5 bg-gray-900 hover:bg-black text-white font-bold text-xs rounded-full transition-colors">
            <span className="xl:hidden">登</span>
            <span className="hidden xl:inline">登录 / 注册</span>
          </button>
        )}
      </div>
    </nav>
  )
}

export default memo(Sidebar)
