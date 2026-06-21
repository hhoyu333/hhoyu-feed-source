import { useState, useEffect, useCallback } from 'react'
import { useAuth } from '../context/AuthContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import LoginRequiredPage from './LoginRequiredPage.jsx'

const RECHARGE_PLANS = [
  { price: 10, coins: 100, desc: '适合尝鲜体验', popular: false },
  { price: 50, coins: 600, desc: '送 100 徽章', popular: false },
  { price: 100, coins: 1300, desc: '送 300 徽章', popular: true },
  { price: 300, coins: 4200, desc: '送 1200 徽章', popular: false },
]

export default function CoinShopPage({ onBalanceChange, onLogin }) {
const { user, apiCall } = useAuth()
  const { toast, confirm } = useToast()
  const [balance, setBalance] = useState(null)
  const [items, setItems] = useState([])
  const [transactions, setTransactions] = useState([])
  const [tab, setTab] = useState('shop')
  const [signinMsg, setSigninMsg] = useState('')
  const [buying, setBuying] = useState(null)
  // Recharge state
  const [rechargeModal, setRechargeModal] = useState(null)
  const [qrModal, setQrModal] = useState(null)
  // Gifting state
  const [giftModal, setGiftModal] = useState(false)
  const [giftSearch, setGiftSearch] = useState('')
  const [giftUsers, setGiftUsers] = useState([])
  const [giftAmount, setGiftAmount] = useState(1)
  const [giftSelected, setGiftSelected] = useState(null)
  const [giftSearching, setGiftSearching] = useState(false)
  const [giftConfirm, setGiftConfirm] = useState(null)

  const loadBalance = useCallback(async () => {
    try {
      const data = await apiCall('/api/coins/balance')
      setBalance(data)
      onBalanceChange?.(data.coins)
    } catch (e) { /* ignore */ }
  }, [apiCall])

  const loadItems = useCallback(async () => {
    try { const data = await apiCall('/api/coins/shop'); setItems(data) }
    catch (e) { /* ignore */ }
  }, [apiCall])

  const loadTransactions = useCallback(async () => {
    try { const data = await apiCall('/api/coins/transactions?limit=20'); setTransactions(data) }
    catch (e) { /* ignore */ }
  }, [apiCall])

  useEffect(() => { loadBalance(); loadItems(); loadTransactions() }, [])

  // ── Debounced user search for gifting ──
  useEffect(() => {
    if (tab !== 'gift' || giftSearch.length < 2) { setGiftUsers([]); return }
    setGiftSearching(true)
    const timer = setTimeout(async () => {
      try {
        const users = await apiCall(`/api/coins/users/search?q=${encodeURIComponent(giftSearch)}`)
        setGiftUsers(users || [])
      } catch { setGiftUsers([]) }
      setGiftSearching(false)
    }, 300)
    return () => clearTimeout(timer)
  }, [giftSearch, tab])

  const handleSignin = async () => {
    try {
      const res = await apiCall('/api/coins/signin', { method: 'POST' })
      setBalance(prev => ({ ...prev, coins: res.balance, canSignIn: false }))
      setSigninMsg('签到成功！+5 🪙')
      setTimeout(() => setSigninMsg(''), 3000)
      loadTransactions()
      onBalanceChange?.(res.balance)
    } catch (e) { setSigninMsg(e.message); setTimeout(() => setSigninMsg(''), 3000) }
  }

  const handleBuy = async (item) => {
    const ok = await confirm(`确定用 ${item.price} 徽章购买「${item.name}」吗？`)
      if (!ok) return
    setBuying(item.id)
    try {
      const res = await apiCall('/api/coins/spend', {
        method: 'POST',
        body: JSON.stringify({ itemId: item.id, price: item.price, name: item.name })
      })
      toast(`购买成功！剩余 ${res.balance} 徽章`, 'success')
      loadBalance(); loadTransactions()
      onBalanceChange?.(res.balance)
    } catch (e) { toast(e.message, 'error') }
    finally { setBuying(null) }
  }

  // ── Gifting ──
  const openGift = () => {
    setGiftSearch('')
    setGiftUsers([])
    setGiftAmount(1)
    setGiftSelected(null)
    setGiftConfirm(null)
    setGiftModal(true)
  }

  const handleGiftConfirm = () => {
    if (!giftSelected || giftAmount < 1) return
    setGiftConfirm({ user: giftSelected, amount: giftAmount })
  }

  const doGift = async () => {
    if (!giftConfirm) return
    try {
      const res = await apiCall('/api/coins/gift', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: giftConfirm.user.id, amount: giftConfirm.amount })
      })
      toast(`成功赠送 ${giftConfirm.amount} 个徽章给 ${giftConfirm.user.displayName || giftConfirm.user.username}`, 'success')
      setGiftModal(false)
      setGiftConfirm(null)
      loadBalance(); loadTransactions()
      onBalanceChange?.(res.balance)
    } catch (e) { toast(e.message, 'error') }
  }

  // ── Recharge ──
  const handleRecharge = (plan) => {
    setRechargeModal(plan)
  }

  const doRecharge = async (method) => {
    if (!rechargeModal) return
    setRechargeModal(null)
    try {
      const res = await apiCall('/api/recharge/create', {
        method: 'POST',
        body: JSON.stringify({ amount: rechargeModal.price, coins: rechargeModal.coins, paymentMethod: method })
      })
      setQrModal({ ...res, method })
    } catch (e) { toast(e.message, 'error') }
  }

  const handleSimulatePayment = async () => {
    if (!qrModal) return
    try {
      const res = await apiCall('/api/recharge/complete', {
        method: 'POST',
        body: JSON.stringify({ orderNo: qrModal.order_no })
      })
      if (res.success) {
        setQrModal(null)
        toast(`充值成功！+${qrModal.coins} 徽章，当前余额 ${res.balance}`, 'success')
        loadBalance(); loadTransactions()
        onBalanceChange?.(res.balance)
      } else {
        toast(res.error || '充值失败', 'error')
      }
    } catch (e) { toast(e.message, 'error') }
  }

  const formatTime = (ts) => {
    if (!ts) return ''
    const d = new Date(ts.replace(' ', 'T'))
    return `${d.getMonth()+1}/${d.getDate()} ${d.getHours().toString().padStart(2,'0')}:${d.getMinutes().toString().padStart(2,'0')}`
  }

  if (!user) return (
    <LoginRequiredPage
      title="请先登录以使用徽章中心"
      icon={
        <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      }
      onLogin={onLogin}
    />
  )

  return (
    <div>
      <header className="sticky top-0 z-10 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-700 px-4 py-3 flex items-center justify-between">
        <h1 className="text-xl font-bold">🪙 徽章中心</h1>
      </header>

      {/* Balance card */}
      <div className="px-4 py-4">
        <div className="bg-gradient-to-r from-yellow-400 to-amber-500 rounded-2xl p-5 text-white shadow-lg">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm opacity-90">我的余额</p>
              <p className="text-4xl font-bold mt-1">{balance?.coins ?? '...'}</p>
              <p className="text-xs opacity-80 mt-1">
                累计获得 {balance?.total_earned ?? 0} · 累计消费 {balance?.total_spent ?? 0}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <button
                onClick={handleSignin}
                disabled={!balance?.canSignIn}
                className={`px-4 py-2 rounded-full text-sm font-bold transition-colors ${
                  balance?.canSignIn
                    ? 'bg-white text-amber-600 hover:bg-yellow-50'
                    : 'bg-white/30 text-white/70 cursor-not-allowed'
                }`}>
                {balance?.canSignIn ? '📅 签到 +5' : '✓ 已签到'}
              </button>
            </div>
          </div>
          {signinMsg && (
            <p className="mt-3 text-sm bg-white/20 rounded-full px-4 py-1.5 inline-block">{signinMsg}</p>
          )}
        </div>
      </div>

      {/* Rules hint — complete guide */}
      <div className="px-4 pb-2">
        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-3 text-xs text-amber-700 dark:text-amber-300 space-y-2">
          <p className="font-bold text-sm mb-1">💰 徽章获取方式</p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1">
            <span>📅 每日签到 +5</span>
            <span>🎁 新注册送 50</span>
            <span>📝 发布动态/文章 +1</span>
            <span>📤 付费分享收益</span>
            <span>🎯 创作者收益</span>
            <span>💳 充值购买</span>
          </div>
          <hr className="border-amber-200 dark:border-amber-700" />
          <p className="font-bold text-sm mb-1">💡 使用方式</p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1">
            <span>📤 分享付费帖子</span>
            <span>🎬 AI视频生成 -20</span>
            <span>🩻 医学影像 AI 图片 -15</span>
            <span>🎁 赠送给好友</span>
            <span>🛒 商城兑换</span>
          </div>
          <hr className="border-amber-200 dark:border-amber-700" />
          <p className="font-bold text-sm mb-1">🔧 创作者经济</p>
          <p>发帖时可设置「分享价格」（0~50徽章），其他人分享你的帖子需支付徽章，收益直接到账你的余额。</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-gray-200">
        <div className="flex px-4">
          <button onClick={() => setTab('shop')}
            className={`py-3 px-4 text-sm font-medium border-b-2 transition-colors ${tab === 'shop' ? 'border-amber-500 text-amber-600' : 'border-transparent text-gray-500'}`}>
            🛒 徽章商城
          </button>
          <button onClick={() => setTab('gift')}
            className={`py-3 px-4 text-sm font-medium border-b-2 transition-colors ${tab === 'gift' ? 'border-amber-500 text-amber-600' : 'border-transparent text-gray-500'}`}>
            🎁 赠送
          </button>
          <button onClick={() => setTab('history')}
            className={`py-3 px-4 text-sm font-medium border-b-2 transition-colors ${tab === 'history' ? 'border-amber-500 text-amber-600' : 'border-transparent text-gray-500'}`}>
            📋 交易记录
          </button>
          <button onClick={() => setTab('invite')}
            className={`py-3 px-4 text-sm font-medium border-b-2 transition-colors ${tab === 'invite' ? 'border-amber-500 text-amber-600' : 'border-transparent text-gray-500'}`}>
            👥 邀请好友
          </button>
        </div>
      </div>

      {/* Shop tab */}
      {tab === 'shop' && (
        <div className="px-4 py-4 space-y-5">
          {/* Recharge section */}
          <div className="bg-gray-50 rounded-xl p-4">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-lg">💰</span>
              <h3 className="font-bold text-gray-800">充值徽章</h3>
              <span className="text-xs text-gray-400">选择充值金额获取徽章</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {RECHARGE_PLANS.map((plan, i) => (
                <div
                  key={i}
                  className={`relative rounded-xl p-3 text-center border-2 transition-colors ${
                    plan.popular
                      ? 'border-amber-400 bg-amber-50/50'
                      : 'border-gray-200 bg-white hover:border-amber-200'
                  }`}>
                  {plan.popular && (
                    <span className="absolute -top-2 right-2 bg-amber-500 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
                      推荐
                    </span>
                  )}
                  <div className="text-2xl font-extrabold text-amber-500">🪙 {plan.coins}</div>
                  <div className="text-lg font-semibold text-gray-800">¥{plan.price}</div>
                  <div className="text-[11px] text-gray-400 mb-2">{plan.desc}</div>
                  <button
                    onClick={() => handleRecharge(plan)}
                    className={`w-full py-1.5 rounded-full text-xs font-bold transition-colors ${
                      plan.popular
                        ? 'bg-amber-500 hover:bg-amber-600 text-white'
                        : 'bg-white border border-amber-300 text-amber-600 hover:bg-amber-50'
                    }`}>
                    立即充值
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Shop items */}
          {items.length === 0 ? (
            <div className="text-center py-8 text-gray-400">暂无商品</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {items.map(item => {
                const affordable = (balance?.coins || 0) >= item.price
                return (
                  <div key={item.id} className="bg-gray-50 rounded-xl p-4 flex flex-col">
                    <div className="text-3xl mb-2">
                      {item.category === 'video' ? '🎬' : item.category === 'promotion' ? '📢' : item.category === 'cosmetic' ? '✨' : '💬'}
                    </div>
                    <h3 className="font-bold text-sm mb-1">{item.name}</h3>
                    <p className="text-xs text-gray-500 mb-3 flex-1">{item.description}</p>
                    <div className="flex items-center justify-between">
                      <span className="text-amber-600 font-bold text-lg">🪙 {item.price}</span>
                      <button
                        onClick={() => handleBuy(item)}
                        disabled={!affordable || buying === item.id}
                        className={`px-4 py-1.5 rounded-full text-xs font-bold transition-colors ${
                          affordable
                            ? 'bg-amber-500 hover:bg-amber-600 text-white'
                            : 'bg-gray-200 text-gray-400 cursor-not-allowed'
                        }`}>
                        {buying === item.id ? '购买中...' : affordable ? '购买' : '徽章不足'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Gift tab */}
      {tab === 'gift' && (
        <div className="px-4 py-4">
          <div className="bg-gray-50 rounded-xl p-4">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-lg">🎁</span>
              <h3 className="font-bold text-gray-800">赠送徽章</h3>
              <span className="text-xs text-gray-400">将徽章赠送给其他用户</span>
            </div>

            {/* Search user */}
            <div className="relative mb-3">
              <input
                type="text"
                value={giftSearch}
                onChange={e => setGiftSearch(e.target.value)}
                placeholder="搜索用户名..."
                className="w-full px-3 py-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-xl text-sm outline-none focus:ring-1 focus:ring-amber-500 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500"
              />
              {giftSearching && (
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400">搜索中...</span>
              )}
            </div>

            {/* Search results */}
            {giftUsers.length > 0 && !giftSelected && (
              <div className="mb-3 max-h-48 overflow-y-auto space-y-1 border border-gray-200 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-800">
                {giftUsers.map(u => (
                  <button
                    key={u.id}
                    onClick={() => setGiftSelected(u)}
                    className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-amber-50 transition-colors text-left"
                  >
                    <div className="w-8 h-8 rounded-full bg-amber-200 flex items-center justify-center text-sm font-bold text-amber-700 shrink-0">
                      {(u.displayName || u.username)[0]}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{u.displayName || u.username}</p>
                      <p className="text-xs text-gray-400">@{u.username}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {giftSearch.length >= 2 && giftUsers.length === 0 && !giftSearching && (
              <p className="text-xs text-gray-400 mb-3 text-center">未找到用户</p>
            )}

            {/* Selected user */}
            {giftSelected && (
              <div className="mb-3 p-3 bg-white dark:bg-gray-800 rounded-xl border border-amber-200 dark:border-amber-700">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-full bg-amber-200 flex items-center justify-center text-sm font-bold text-amber-700 shrink-0">
                      {(giftSelected.displayName || giftSelected.username)[0]}
                    </div>
                    <div>
                      <p className="text-sm font-medium">{giftSelected.displayName || giftSelected.username}</p>
                      <p className="text-xs text-gray-400">@{giftSelected.username}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => { setGiftSelected(null); setGiftSearch(''); setGiftUsers([]) }}
                    className="text-gray-400 hover:text-gray-600 text-lg leading-none"
                  >✕</button>
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <label className="text-sm text-gray-600">赠送数量：</label>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setGiftAmount(v => Math.max(1, v - 1))}
                      className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 text-sm font-bold"
                    >−</button>
                    <input
                      type="number"
                      value={giftAmount}
                      onChange={e => setGiftAmount(Math.max(1, parseInt(e.target.value) || 1))}
                      className="w-16 text-center py-1.5 border border-gray-200 rounded-lg text-sm outline-none focus:ring-1 focus:ring-amber-500"
                      min={1}
                    />
                    <button
                      onClick={() => setGiftAmount(v => v + 1)}
                      className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 text-sm font-bold"
                    >+</button>
                  </div>
                  <span className="text-xs text-gray-400">余额: {balance?.coins ?? 0}</span>
                </div>
                <button
                  onClick={handleGiftConfirm}
                  disabled={giftAmount < 1 || (balance?.coins || 0) < giftAmount}
                  className="mt-3 w-full py-2.5 bg-amber-500 hover:bg-amber-600 disabled:bg-gray-300 text-white font-bold text-sm rounded-full transition-colors"
                >
                  {giftAmount < 1 || (balance?.coins || 0) >= giftAmount ? '🎁 确认赠送' : '徽章不足'}
                </button>
              </div>
            )}

            {!giftSelected && (
              <p className="text-xs text-gray-400 text-center py-4">输入用户名搜索要赠送的用户</p>
            )}
          </div>
        </div>
      )}

      {/* Transaction history */}
      {tab === 'history' && (
        <div className="px-4 py-4">
          {transactions.length === 0 ? (
            <div className="text-center py-8 text-gray-400">暂无交易记录</div>
          ) : (
            <div className="space-y-2">
              {transactions.map(tx => {
                const isEarn = tx.type === 'earn' || tx.type === 'signin' || tx.type === 'post' || tx.type === 'like_reward'
                const typeLabels = { earn: '收入', signin: '签到', spend: '消费', admin_adjust: '调整', post: '发帖奖励', like_reward: '获赞奖励' }
                return (
                  <div key={tx.id} className="flex items-center justify-between py-2 px-3 bg-gray-50 rounded-lg">
                    <div className="min-w-0">
                      <p className="text-sm text-gray-800 truncate">{tx.reason}</p>
                      <p className="text-xs text-gray-400">{typeLabels[tx.type] || tx.type} · {formatTime(tx.created_at)}</p>
                    </div>
                    <span className={`font-bold text-sm shrink-0 ml-2 ${isEarn ? 'text-green-600' : 'text-red-500'}`}>
                      {isEarn ? '+' : ''}{tx.amount} 🪙
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Invite tab */}
      {tab === 'invite' && (
        <div className="px-4 py-4 space-y-4">
          <div className="bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-900/20 dark:to-orange-900/20 rounded-2xl p-5 border border-amber-200 dark:border-amber-800">
            <div className="text-center mb-4">
              <div className="text-4xl mb-2">👥</div>
              <h3 className="font-bold text-lg text-gray-900 dark:text-white">邀请好友加入 HHOYU</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                好友通过你的链接注册后，你将获得 <span className="font-bold text-amber-600">10 徽章</span> 奖励
              </p>
            </div>

            {user && (
              <>
                <div className="bg-white dark:bg-gray-800 rounded-xl p-3 border border-gray-200 dark:border-gray-600 mb-3">
                  <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">你的邀请链接</p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-sm text-blue-600 dark:text-blue-400 bg-gray-50 dark:bg-gray-700 px-3 py-2 rounded-lg truncate select-all">
                      hhoyu.com/invite/{user.username}
                    </code>
                    <button
                      onClick={() => {
                        const url = `https://www.hhoyu.com/invite/${user.username}`
                        if (navigator.clipboard) {
                          navigator.clipboard.writeText(url).then(() => toast('链接已复制', 'success'))
                        }
                      }}
                      className="shrink-0 px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white text-sm font-bold rounded-lg transition-colors"
                    >
                      📋 复制
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-center">
                  <div className="bg-white dark:bg-gray-800 rounded-xl p-3 border border-gray-200 dark:border-gray-600">
                    <div className="text-2xl font-bold text-gray-900 dark:text-white">10</div>
                    <div className="text-xs text-gray-500 dark:text-gray-400">每邀请 🪙</div>
                  </div>
                  <div className="bg-white dark:bg-gray-800 rounded-xl p-3 border border-gray-200 dark:border-gray-600">
                    <div className="text-2xl font-bold text-amber-600">70</div>
                    <div className="text-xs text-gray-500 dark:text-gray-400">好友获得 🪙</div>
                  </div>
                </div>
              </>
            )}
          </div>

          {!user && (
            <LoginRequiredPage
              title="登录后可获取专属邀请链接"
              icon={
                <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                </svg>
              }
              onLogin={onLogin}
            />
          )}
        </div>
      )}

      {/* ── Confirm gift modal ── */}
      {giftConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={() => setGiftConfirm(null)}>
          <div className="absolute inset-0 bg-black/40" />
          <div className="relative bg-white dark:bg-gray-800 rounded-2xl w-[360px] max-w-[95vw] shadow-2xl animate-fadeIn p-6 text-center">
            <div className="text-4xl mb-3">🎁</div>
            <h2 className="text-lg font-bold mb-2">确认赠送</h2>
            <p className="text-sm text-gray-600 mb-4">
              确定赠送 <span className="text-amber-600 font-bold text-lg">{giftConfirm.amount}</span> 个徽章给
              <span className="font-bold block mt-1">{giftConfirm.user.displayName || giftConfirm.user.username}</span>
              <span className="text-xs text-gray-400">@{giftConfirm.user.username}</span>
            </p>
            <div className="flex gap-3 justify-center">
              <button
                onClick={() => setGiftConfirm(null)}
                className="px-6 py-2.5 border border-gray-300 text-gray-600 font-medium text-sm rounded-full hover:bg-gray-50 transition-colors"
              >
                取消
              </button>
              <button
                onClick={doGift}
                className="px-6 py-2.5 bg-amber-500 hover:bg-amber-600 text-white font-bold text-sm rounded-full transition-colors"
              >
                确认赠送
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Recharge: Payment method modal ── */}
      {rechargeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={() => setRechargeModal(null)}>
          <div className="absolute inset-0 bg-black/40" />
          <div className="relative bg-white dark:bg-gray-800 rounded-2xl w-[400px] max-w-[95vw] shadow-2xl animate-fadeIn">
            <div className="p-5 text-center border-b border-gray-100">
              <h2 className="text-lg font-bold">选择支付方式</h2>
              <p className="text-sm text-gray-500 mt-1">
                ¥{rechargeModal.price} → <span className="text-amber-500 font-bold">{rechargeModal.coins} 徽章</span>
              </p>
              <button onClick={() => setRechargeModal(null)} className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
            </div>
            <div className="p-6 space-y-3">
              <button
                onClick={() => doRecharge('alipay')}
                className="w-full py-4 flex items-center justify-center gap-3 border border-gray-200 rounded-xl hover:bg-blue-50 hover:border-blue-300 transition-colors">
                <span className="text-2xl">💙</span>
                <span className="font-medium">支付宝支付</span>
              </button>
              <button
                onClick={() => doRecharge('wechat')}
                className="w-full py-4 flex items-center justify-center gap-3 border border-gray-200 rounded-xl hover:bg-green-50 hover:border-green-300 transition-colors">
                <span className="text-2xl">💚</span>
                <span className="font-medium">微信支付</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Recharge: QR code modal ── */}
      {qrModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={() => setQrModal(null)}>
          <div className="absolute inset-0 bg-black/40" />
          <div className="relative bg-white dark:bg-gray-800 rounded-2xl w-[380px] max-w-[95vw] shadow-2xl animate-fadeIn">
            <div className="p-5 text-center border-b border-gray-100">
              <h2 className="text-lg font-bold">扫码支付</h2>
              <button onClick={() => setQrModal(null)} className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
            </div>
            <div className="p-6 text-center space-y-4">
              <p className="text-sm text-gray-500">
                请使用<span className="font-medium text-gray-700">{qrModal.method === 'alipay' ? '支付宝' : '微信'}</span>扫描下方二维码
              </p>
              <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-xl p-3 inline-block">
                <img src={qrModal.qr_code} alt="支付二维码" className="w-48 h-48" />
              </div>
              <p className="text-xs text-gray-400">订单号: {qrModal.order_no}</p>
              <p className="text-lg font-bold">¥{qrModal.amount}</p>
              <div className="flex gap-2 justify-center pt-2">
                <button
                  onClick={handleSimulatePayment}
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-600 text-white font-bold text-sm rounded-full transition-colors">
                  我已支付（模拟）
                </button>
                <button
                  onClick={async () => {
                    try {
                      const res = await apiCall(`/api/recharge/status?orderNo=${qrModal.order_no}`)
                      if (res.status === 'paid') {
                        setQrModal(null)
                        toast('已支付！徽章已到账', 'success')
                        loadBalance(); loadTransactions()
                        onBalanceChange?.(res.balance)
                      } else {
                        toast('订单等待支付中...', 'info')
                      }
                    } catch (e) { toast(e.message, 'error') }
                  }}
                  className="px-5 py-2 border border-gray-300 text-gray-600 font-medium text-sm rounded-full hover:bg-gray-50 transition-colors">
                  查询状态
                </button>
              </div>
              <p className="text-[11px] text-gray-400">支付成功后徽章将自动到账</p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
