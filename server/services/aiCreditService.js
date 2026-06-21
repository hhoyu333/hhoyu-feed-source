const db = require('../db')

const COSTS = {
  caseExplanation: 1,
  socialPost: 2,
}
const FREE_DAILY_CREDITS = 3
const PRO_MONTHLY_CREDITS = 1000
const PRO_DAILY_LIMIT = Math.max(1, Number(process.env.AI_PRO_DAILY_LIMIT) || 200)

function today() {
  return new Date().toISOString().slice(0, 10)
}

function currentMonth() {
  return new Date().toISOString().slice(0, 7)
}

function normalizeAccount(userId) {
  const user = db.prepare(
    'SELECT id, aiCredits, aiPlan, aiUsageToday, aiUsageDate, aiCreditsResetMonth FROM users WHERE id = ?'
  ).get(userId)
  if (!user) return null
  const plan = user.aiPlan === 'pro' ? 'pro' : 'free'
  let credits = Number.isInteger(user.aiCredits) ? user.aiCredits : FREE_DAILY_CREDITS
  let usageToday = Number.isInteger(user.aiUsageToday) ? user.aiUsageToday : 0
  let usageDate = user.aiUsageDate || ''
  let resetMonth = user.aiCreditsResetMonth || ''
  const day = today()
  const month = currentMonth()

  if (usageDate !== day) {
    usageToday = 0
    usageDate = day
    if (plan === 'free') credits = FREE_DAILY_CREDITS
  }
  if (plan === 'pro' && resetMonth !== month) {
    credits = PRO_MONTHLY_CREDITS
    resetMonth = month
  }
  db.prepare(
    'UPDATE users SET aiCredits = ?, aiPlan = ?, aiUsageToday = ?, aiUsageDate = ?, aiCreditsResetMonth = ? WHERE id = ?'
  ).run(credits, plan, usageToday, usageDate, resetMonth, userId)
  return { credits, plan, usageToday, dailyLimit: plan === 'free' ? FREE_DAILY_CREDITS : PRO_DAILY_LIMIT }
}

function getAIStatus(userId) {
  return normalizeAccount(userId)
}

function reserveCredits(userId, action) {
  const cost = COSTS[action]
  if (!cost) return { error: '不支持的 AI 操作', status: 400 }
  return db.transaction(() => {
    const account = normalizeAccount(userId)
    if (!account) return { error: '用户不存在', status: 404 }
    if (account.credits < cost || account.usageToday + cost > account.dailyLimit) {
      return {
        error: 'AI积分不足，请升级套餐后继续使用',
        code: 'AI_CREDITS_INSUFFICIENT',
        status: 402,
        account,
        cost,
      }
    }
    db.prepare('UPDATE users SET aiCredits = aiCredits - ?, aiUsageToday = aiUsageToday + ? WHERE id = ?')
      .run(cost, cost, userId)
    return { success: true, cost, account: getAIStatus(userId) }
  })()
}

function refundCredits(userId, cost) {
  db.prepare('UPDATE users SET aiCredits = aiCredits + ?, aiUsageToday = MAX(0, aiUsageToday - ?) WHERE id = ?')
    .run(cost, cost, userId)
}

module.exports = { COSTS, getAIStatus, reserveCredits, refundCredits }
