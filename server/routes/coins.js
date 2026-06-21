const { authRequired, roleRequired } = require('../middleware')
const db = require('../db')
const { getUserCoins, updateUserCoins } = require('../services/coinService')
const { sendPushToUser } = require('../services/pushService')
const crypto = require('crypto')

function genOrderNo() {
  const ts = Date.now().toString(36)
  const rand = crypto.randomBytes(4).toString('hex')
  return `RC${ts}${rand}`.toUpperCase()
}

module.exports = function coinsRoutes(app, broadcastToUser) {
  // ── Coins / Badges ──

  // Get coin balance
  app.get('/api/coins/balance', authRequired, (req, res) => {
    const coins = getUserCoins(req.user.id)
    const checkedIn = db.prepare(
      "SELECT COUNT(*) as c FROM coin_transactions WHERE user_id = ? AND type = 'signin' AND date(created_at) = date('now','localtime')"
    ).get(req.user.id)
    res.json({ ...coins, canSignIn: !checkedIn || checkedIn.c === 0 })
  })

  // Get transaction history
  app.get('/api/coins/transactions', authRequired, (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 30, 100)
    const txns = db.prepare(
      'SELECT * FROM coin_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
    ).all(req.user.id, limit)
    res.json(txns)
  })

  // Daily signin — atomic check+credit to prevent double-credit race (P0 fix)
  app.post('/api/coins/signin', authRequired, (req, res) => {
    const result = db.transaction(() => {
      const checkedIn = db.prepare(
        "SELECT COUNT(*) as c FROM coin_transactions WHERE user_id = ? AND type = 'signin' AND date(created_at) = date('now','localtime')"
      ).get(req.user.id)
      if (checkedIn && checkedIn.c > 0) return { error: '今天已签到', status: 400 }

      return updateUserCoins(req.user.id, 5, 'signin', '每日签到')
    })()

    if (result.error) return res.status(result.status).json({ error: result.error })
    res.json(result)
  })

  // System administrator only: adjust user coins.
  app.post('/api/coins/adjust', authRequired, roleRequired('admin'), (req, res) => {
    const { userId, amount, reason } = req.body
    if (!userId || !amount) return res.status(400).json({ error: '请提供 userId 和 amount' })
    const result = updateUserCoins(parseInt(userId), parseInt(amount), 'admin_adjust', reason || '管理员调整')
    if (!result.success) return res.status(400).json(result)
    res.json(result)
  })

  // ── Coin Shop ──

  app.get('/api/coins/shop', authRequired, (req, res) => {
    const items = db.prepare(
      'SELECT * FROM coin_shop_items WHERE is_active = 1 ORDER BY sort_order'
    ).all()
    res.json(items)
  })

  app.post('/api/coins/spend', authRequired, (req, res) => {
    const { itemId, price, name } = req.body
    if (!price || price <= 0) return res.status(400).json({ error: '无效价格' })
    const result = updateUserCoins(req.user.id, -price, 'spend', name ? `购买: ${name}` : '消费')
    if (!result.success) return res.status(400).json(result)
    res.json(result)
  })

  // ── Recharge ──

  app.post('/api/recharge/create', authRequired, (req, res) => {
    const { amount, coins, paymentMethod } = req.body
    if (!amount || !coins) return res.status(400).json({ error: '请提供金额和徽章数' })
    const orderNo = genOrderNo()
    const method = paymentMethod || 'alipay'
    db.prepare(
      'INSERT INTO recharge_orders (user_id, order_no, amount, coins, payment_method) VALUES (?, ?, ?, ?, ?)'
    ).run(req.user.id, orderNo, amount, coins, method)

    // Generate a fake QR code (placeholder SVG encoded as data URI)
    const qrSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#fff"/><text x="100" y="80" text-anchor="middle" font-size="14" fill="#333">${method === 'alipay' ? '支付宝' : '微信支付'}</text><text x="100" y="110" text-anchor="middle" font-size="20" font-weight="bold" fill="#333">¥${amount}</text><text x="100" y="140" text-anchor="middle" font-size="12" fill="#999">模拟支付二维码</text><text x="100" y="160" text-anchor="middle" font-size="10" fill="#aaa">订单: ${orderNo}</text></svg>`
    const qrCodeUrl = 'data:image/svg+xml,' + encodeURIComponent(qrSvg)

    res.json({ order_no: orderNo, amount, coins, payment_method: method, status: 'pending', qr_code: qrCodeUrl })
  })

  app.post('/api/recharge/complete', authRequired, (req, res) => {
    const { orderNo } = req.body
    if (!orderNo) return res.status(400).json({ error: '请提供订单号' })
    const order = db.prepare('SELECT * FROM recharge_orders WHERE order_no = ?').get(orderNo)
    if (!order) return res.status(404).json({ error: '订单不存在' })
    if (order.user_id !== req.user.id) return res.status(403).json({ error: '无权操作此订单' })
    if (order.status === 'paid') return res.status(400).json({ error: '订单已支付' })

    // Mark paid
    db.prepare("UPDATE recharge_orders SET status = 'paid', completed_at = datetime('now','localtime') WHERE order_no = ?").run(orderNo)

    // Add coins
    const coinResult = updateUserCoins(req.user.id, order.coins, 'earn', `充值 ${order.coins} 徽章 (¥${order.amount})`)
    res.json({ success: true, order: { ...order, status: 'paid' }, balance: coinResult.balance })
  })

  app.get('/api/recharge/status', authRequired, (req, res) => {
    const { orderNo } = req.query
    if (!orderNo) return res.status(400).json({ error: '请提供订单号' })
    const order = db.prepare('SELECT * FROM recharge_orders WHERE order_no = ?').get(orderNo)
    if (!order) return res.status(404).json({ error: '订单不存在' })
    res.json({ status: order.status, order_no: order.order_no, coins: order.coins })
  })

  // ── Badge Gifting ──

  // Search users by username/displayName for gifting
  app.get('/api/coins/users/search', authRequired, (req, res) => {
    const q = (req.query.q || '').trim()
    if (!q || q.length < 2) return res.json([])
    const users = db.prepare(
      `SELECT id, username, display_name, avatar FROM users
       WHERE is_active = 1 AND (username LIKE ? OR display_name LIKE ?)
       ORDER BY username ASC LIMIT 20`
    ).all(`%${q}%`, `%${q}%`)
    res.json(users.map(u => ({ id: u.id, username: u.username, displayName: u.display_name, avatar: u.avatar })))
  })

  // Gift badges to another user
  app.post('/api/coins/gift', authRequired, (req, res) => {
    const { targetUserId, amount } = req.body
    const giftAmount = parseInt(amount)
    if (!targetUserId || !giftAmount || giftAmount < 1) {
      return res.status(400).json({ error: '请提供有效的用户和赠送数量' })
    }
    if (targetUserId === req.user.id) {
      return res.status(400).json({ error: '不能赠送给自己' })
    }

    // ── Atomic transaction: check + deduct + credit + notify (C3 fix) ──
    let deductResult
    try {
      const result = db.transaction(() => {
        // Check sender balance (inside txn for consistency)
        const senderCoins = getUserCoins(req.user.id)
        if (!senderCoins || senderCoins.coins < giftAmount) {
          return { error: '徽章不足', status: 402 }
        }

        // Check target user exists
        const targetUser = db.prepare('SELECT id, username, display_name FROM users WHERE id = ? AND is_active = 1').get(targetUserId)
        if (!targetUser) {
          return { error: '用户不存在', status: 404 }
        }

        // Deduct from sender
        const deduct = updateUserCoins(req.user.id, -giftAmount, 'spend', `赠送徽章给 ${targetUser.display_name || targetUser.username}`)
        if (!deduct.success) {
          return { error: '扣除徽章失败', status: 402 }
        }

        // Credit recipient
        updateUserCoins(targetUserId, giftAmount, 'earn', `收到 ${req.user.username} 赠送的徽章`)

        // Notify recipient
        db.prepare('INSERT INTO notifications (user_id, from_user_id, type, post_preview) VALUES (?, ?, ?, ?)')
          .run(targetUserId, req.user.id, 'gift', `送你 ${giftAmount} 个徽章`)

        return { balance: deduct.balance, targetUser: { id: targetUser.id, username: targetUser.username, displayName: targetUser.display_name } }
      })()

      if (result.error) {
        return res.status(result.status).json({ error: result.error })
      }

      // WS notification (outside txn — side effect after commit)
      deductResult = result
    } catch (err) {
      console.error('Gift transaction failed:', err)
      return res.status(500).json({ error: '赠送失败，请重试' })
    }

    if (broadcastToUser) {
      broadcastToUser(targetUserId, { type: 'new_notification' })
    }
    sendPushToUser(targetUserId, { title: '🎁 收到礼物', body: `${req.user.username} 送了你 ${giftAmount} 个徽章` })

    res.json({ success: true, balance: deductResult.balance, targetUser: deductResult.targetUser })
  })
}
