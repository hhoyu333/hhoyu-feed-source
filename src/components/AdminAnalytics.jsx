import { useState, useEffect, useRef } from 'react'
import { useAuth } from '../context/AuthContext.jsx'

function StatCard({ label, value, sub, color = 'blue', icon }) {
  const colors = {
    blue: 'border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20',
    green: 'border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/20',
    purple: 'border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-900/20',
    amber: 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20',
    red: 'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20',
    indigo: 'border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-900/20',
  }
  return (
    <div className={`rounded-xl border ${colors[color]} p-4`}>
      <div className="flex items-center gap-2 mb-1">
        {icon && <span className="text-lg">{icon}</span>}
        <span className="text-xs text-gray-500 dark:text-gray-400">{label}</span>
      </div>
      <div className="text-2xl font-bold text-gray-900 dark:text-white">{value}</div>
      {sub && <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">{sub}</div>}
    </div>
  )
}

function MiniBar({ data, maxVal }) {
  if (!data || data.length === 0) return <div className="text-xs text-gray-400 py-4 text-center">暂无数据</div>
  const m = maxVal || Math.max(...data.map(d => d.value), 1)
  return (
    <div className="flex items-end gap-1 h-24 mt-2">
      {data.map((d, i) => (
        <div key={i} className="flex-1 flex flex-col items-center justify-end h-full">
          <div
            className="w-full rounded-t bg-blue-500 dark:bg-blue-400 min-h-[2px] transition-all hover:bg-blue-600"
            style={{ height: `${Math.max((d.value / m) * 100, 2)}%` }}
            title={`${d.label}: ${d.value}`}
          />
          <span className="text-[10px] text-gray-400 mt-1 whitespace-nowrap">{d.label.slice(5)}</span>
        </div>
      ))}
    </div>
  )
}

export default function AdminAnalytics() {
  const { apiCall } = useAuth()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [lastUpdated, setLastUpdated] = useState(null)
  const intervalRef = useRef(null)

  useEffect(() => {
    loadData()
    // Auto-refresh every 30 seconds
    intervalRef.current = setInterval(loadData, 30000)
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
    }
  }, [])

  const loadData = async () => {
    setLoading(true)
    setError('')
    try {
      const d = await apiCall('/api/admin/analytics')
      setData(d)
      setLastUpdated(new Date())
    } catch (e) {
      setError(e.message || '加载失败')
    } finally {
      setLoading(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-gray-400">
        <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin mr-2" />
        加载数据中...
      </div>
    )
  }

  if (error) {
    return (
      <div className="py-10 text-center">
        <div className="text-red-500 mb-3">⚠️ {error}</div>
        <button onClick={loadData} className="px-4 py-2 bg-blue-500 text-white rounded-lg text-sm hover:bg-blue-600">
          重试
        </button>
      </div>
    )
  }

  if (!data) return null

  const { users, posts, engagement, imaging, ai, topPosts, traffic, recharge } = data

  return (
    <div className="p-4 space-y-6">
      {/* ── 总览卡片 ── */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
        <StatCard label="注册用户" value={users?.total || 0} sub={`近7日 +${users?.active7d || 0}`} color="blue" icon="👥" />
        <StatCard label="活跃会话(7d)" value={users?.activeSessions7d || 0} color="indigo" icon="🔑" />
        <StatCard label="总帖子" value={posts?.total || 0} sub={`近7日 +${posts?.new7d || 0}`} color="green" icon="📝" />
        <StatCard label="影像案例" value={imaging?.totalCases || 0} sub={`视频项目 ${imaging?.videoProjects || 0}`} color="purple" icon="🩻" />
        <StatCard label="7日内互动" value={(engagement?.likes7d || 0) + (engagement?.replies7d || 0)} sub={`👍${engagement?.likes7d||0} 💬${engagement?.replies7d||0} 👥${engagement?.follows7d||0}`} color="amber" icon="❤️" />
        <StatCard label="AI调用(7d)" value={ai?.calls7d?.c || 0} sub={`消耗 ${ai?.calls7d?.credits || 0} 积分`} color="red" icon="🤖" />
        <StatCard label="7日分享" value={engagement?.shares7d || 0} color="blue" icon="🔗" />
        <StatCard label="全部访客IP" value={traffic?.allTimeIPs || 0} color="indigo" icon="🌐" />
      </div>

      {/* ── 充值审计 ── */}
      {recharge && recharge.totalOrders > 0 && (
        <div className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-4">
          <h3 className="text-sm font-bold text-red-700 dark:text-red-300 mb-1">💰 充值审计（⚠ 无真实支付网关）</h3>
          <p className="text-xs text-red-500 dark:text-red-400 mb-3">
            以下为历史充值记录（充值功能已于 2026-06-25 关闭）。已支付订单均为模拟支付，未产生真实收入。
          </p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
            <StatCard label="充值订单总数" value={recharge.totalOrders} color="red" icon="📋" />
            <StatCard label="已支付（模拟）" value={recharge.paidOrders} sub={`¥${recharge.totalAmount || 0}`} color="red" icon="⚠️" />
            <StatCard label="已发放徽章" value={recharge.totalActualCoins} color="red" icon="🪙" />
            <StatCard label="潜在徽章（含未支付）" value={recharge.totalPotentialCoins} color="amber" icon="📊" />
          </div>
          {/* Recent orders table */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-gray-500 border-b border-red-200 dark:border-red-800">
                  <th className="py-1 pr-2">订单号</th>
                  <th className="py-1 pr-2">用户</th>
                  <th className="py-1 pr-2">金额</th>
                  <th className="py-1 pr-2">徽章</th>
                  <th className="py-1 pr-2">方式</th>
                  <th className="py-1 pr-2">状态</th>
                  <th className="py-1 pr-2">时间</th>
                </tr>
              </thead>
              <tbody>
                {(recharge.recentOrders || []).map(o => (
                  <tr key={o.id} className={`border-b border-red-100 dark:border-red-900/30 ${o.status === 'paid' ? 'bg-red-100/50 dark:bg-red-900/30' : ''}`}>
                    <td className="py-1 pr-2 font-mono text-gray-500">{o.orderNo?.slice(-8)}</td>
                    <td className="py-1 pr-2 text-gray-700 dark:text-gray-300">
                      {o.user ? (o.user.displayName || o.user.username) : '未知'}
                    </td>
                    <td className="py-1 pr-2">¥{o.amount}</td>
                    <td className="py-1 pr-2 font-bold">{o.coins}</td>
                    <td className="py-1 pr-2">{o.method === 'alipay' ? '支付宝' : '微信'}</td>
                    <td className="py-1 pr-2">
                      <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${o.status === 'paid' ? 'bg-red-200 text-red-700 dark:bg-red-800 dark:text-red-200' : 'bg-gray-200 text-gray-600'}`}>
                        {o.status === 'paid' ? '已支付' : o.status === 'pending' ? '待支付' : o.status}
                      </span>
                    </td>
                    <td className="py-1 pr-2 text-gray-400 whitespace-nowrap">{o.createdAt?.slice(0, 16)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── 每日访问趋势 ── */}
      <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-4">
        <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">📈 每日访问趋势（近7天）</h3>
        <p className="text-xs text-gray-400 mb-3">独立访客（IP），已过滤机器人和静态资源</p>
        <MiniBar
          data={(traffic?.daily || []).map(d => ({ label: d.date, value: d.ips }))}
        />
        <div className="mt-3 text-xs text-gray-400">
          7日页面浏览量: <span className="font-bold text-gray-700 dark:text-gray-300">{traffic?.totalPageViews || 0}</span>
          &nbsp;|&nbsp; API请求: <span className="font-bold text-gray-700 dark:text-gray-300">{traffic?.totalApiRequests || 0}</span>
          &nbsp;|&nbsp; 总请求: <span className="font-bold text-gray-700 dark:text-gray-300">{traffic?.totalRequests || 0}</span>
        </div>
      </div>

      {/* ── 热门页面 ── */}
      <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-4">
        <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300 mb-3">🔥 热门页面 TOP 15</h3>
        <div className="space-y-1">
          {(traffic?.topPages || []).slice(0, 15).map((p, i) => (
            <div key={i} className="flex items-center justify-between text-xs py-1.5 px-2 rounded hover:bg-gray-50 dark:hover:bg-gray-800">
              <span className="text-gray-600 dark:text-gray-400 truncate flex-1 mr-2">{p.path}</span>
              <span className="text-gray-400 font-mono shrink-0">{p.count}</span>
            </div>
          ))}
          {(!traffic?.topPages || traffic.topPages.length === 0) && (
            <div className="text-xs text-gray-400 py-4 text-center">暂无数据</div>
          )}
        </div>
      </div>

      {/* ── 热门帖子 ── */}
      <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-4">
        <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300 mb-3">⭐ 热门帖子 TOP 5</h3>
        <div className="space-y-2">
          {(topPosts || []).map((p, i) => (
            <div key={i} className="flex items-center gap-3 text-xs p-2 rounded-lg bg-gray-50 dark:bg-gray-800">
              <span className="text-gray-400 font-mono w-5">#{i + 1}</span>
              <span className="text-gray-600 dark:text-gray-400 truncate flex-1">{p.preview || '(无文字)'}</span>
              <span className="text-gray-400 shrink-0">👍{p.likes} 💬{p.comments} 🔄{p.shares}</span>
            </div>
          ))}
          {(!topPosts || topPosts.length === 0) && (
            <div className="text-xs text-gray-400 py-4 text-center">暂无帖子</div>
          )}
        </div>
      </div>

      {/* ── 刷新 ── */}
      <div className="flex justify-center items-center gap-3">
        <button onClick={loadData} className="px-4 py-2 text-xs text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-lg transition-colors">
          🔄 刷新数据
        </button>
        {lastUpdated && (
          <span className="text-xs text-gray-400">
            上次刷新: {lastUpdated.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </span>
        )}
      </div>
    </div>
  )
}
