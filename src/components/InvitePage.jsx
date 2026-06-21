import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'

export default function InvitePage() {
  const { username } = useParams()
  const navigate = useNavigate()
  const [inviter, setInviter] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!username) { setError('无效邀请链接'); setLoading(false); return }
    fetch(`/api/invite/${encodeURIComponent(username)}`)
      .then(r => { if (!r.ok) throw new Error(r.status === 404 ? '邀请人不存在' : '加载失败'); return r.json() })
      .then(data => setInviter(data))
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }, [username])

  const handleRegister = () => {
    navigate(`/?register=1&invitedBy=${encodeURIComponent(username)}`)
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-white dark:bg-black flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (error || !inviter) {
    return (
      <div className="min-h-screen bg-white dark:bg-black flex items-center justify-center">
        <div className="text-center">
          <div className="text-4xl mb-4">😕</div>
          <p className="text-gray-500 dark:text-gray-400">{error || '邀请链接无效'}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white dark:bg-black flex flex-col items-center justify-center px-6">
      {/* Avatar */}
      <div className="w-20 h-20 rounded-full bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center text-white text-3xl font-bold mb-4 shadow-lg">
        {inviter.display_name?.charAt(0) || inviter.username?.charAt(0) || '?'}
      </div>

      {/* Inviter info */}
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-1">
        {inviter.display_name || inviter.username}
      </h1>
      <p className="text-gray-500 dark:text-gray-400 mb-6">
        @{inviter.username} 邀请你加入 HHOYU
      </p>

      {/* Badge */}
      <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-2xl p-5 max-w-sm w-full text-center mb-6">
        <p className="text-sm text-gray-600 dark:text-gray-300 mb-2">
          一个医疗人的社区
        </p>
        <div className="flex items-center justify-center gap-4 text-sm">
          <span className="text-amber-600 dark:text-amber-400 font-bold">🎁 注册即送 70 徽章</span>
        </div>
      </div>

      {/* CTA */}
      <button
        onClick={handleRegister}
        className="w-full max-w-sm py-3 bg-blue-500 hover:bg-blue-600 text-white font-bold text-lg rounded-full transition-colors shadow-lg shadow-blue-500/25"
      >
        立即注册
      </button>

      <p className="text-xs text-gray-400 dark:text-gray-600 mt-4">
        已有账号？
        <button onClick={() => navigate('/')} className="text-blue-500 hover:underline ml-1">立即登录</button>
      </p>
    </div>
  )
}
