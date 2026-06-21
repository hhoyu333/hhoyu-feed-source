// 统一的未登录提示页面 — 与「我的」页面风格一致
export default function LoginRequiredPage({ title, icon, onLogin }) {
  return (
    <div className="min-h-[65vh] flex flex-col items-center justify-center px-6 text-center gap-4">
      <div className="w-14 h-14 rounded-full bg-gray-100 dark:bg-gray-900 flex items-center justify-center text-gray-500">
        {icon || (
          <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6.75a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.5 20.118a7.5 7.5 0 0115 0" />
          </svg>
        )}
      </div>
      <p className="text-base font-medium text-gray-900 dark:text-gray-100">{title || '登录后查看更多内容'}</p>
      <button onClick={onLogin} className="px-6 py-2.5 rounded-full bg-blue-500 hover:bg-blue-600 text-white font-bold text-sm transition-colors">
        登录
      </button>
    </div>
  )
}
