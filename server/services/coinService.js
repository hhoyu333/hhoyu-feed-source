// ── Coin Service ──
// Shared coin functions used across routes

const db = require('../db')

function getUserCoins(userId) {
  let row = db.prepare('SELECT * FROM user_coins WHERE user_id = ?').get(userId)
  if (!row) {
    db.prepare('INSERT INTO user_coins (user_id, coins, total_earned) VALUES (?, 10, 10)').run(userId)
    db.prepare('INSERT INTO coin_transactions (user_id, amount, balance_after, type, reason) VALUES (?, 10, 10, ?, ?)')
      .run(userId, 'earn', '新用户注册奖励')
    return { user_id: userId, coins: 10, total_earned: 10, total_spent: 0 }
  }
  return row
}

function updateUserCoins(userId, amount, type, reason) {
  // ── Atomic read-modify-write transaction — prevents race conditions (C2 fix) ──
  return db.transaction(() => {
    const current = db.prepare('SELECT coins, total_earned, total_spent FROM user_coins WHERE user_id = ?').get(userId)
    const currentCoins = current ? current.coins : 0
    const newBalance = currentCoins + amount
    if (newBalance < 0) return { success: false, error: '徽章不足', balance: currentCoins, required: Math.abs(amount) }

    const totalEarned = amount > 0 ? (current?.total_earned || 0) + amount : (current?.total_earned || 0)
    const totalSpent = amount < 0 ? (current?.total_spent || 0) + Math.abs(amount) : (current?.total_spent || 0)

    db.prepare(`INSERT INTO user_coins (user_id, coins, total_earned, total_spent) VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET coins = ?, total_earned = ?, total_spent = ?, updated_at = datetime('now','localtime')`)
      .run(userId, newBalance, totalEarned, totalSpent, newBalance, totalEarned, totalSpent)

    db.prepare('INSERT INTO coin_transactions (user_id, amount, balance_after, type, reason) VALUES (?, ?, ?, ?, ?)')
      .run(userId, amount, newBalance, type, reason || '')

    return { success: true, balance: newBalance, amount }
  })()
}

module.exports = { getUserCoins, updateUserCoins }
