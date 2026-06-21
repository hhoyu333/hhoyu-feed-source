const { verifyToken, hasRole } = require('./auth')
const db = require('./db')

function authRequired(req, res, next) {
  // Read token from httpOnly cookie first (XSS-immune), then fallback to Authorization header
  const token = req.cookies?.token || (req.headers.authorization || '').replace('Bearer ', '')
  if (!token) return res.status(401).json({ error: '请先登录' })
  
  const payload = verifyToken(token)
  if (!payload) return res.status(401).json({ error: '登录已过期，请重新登录' })
  
  req.user = payload
  next()
}

function roleRequired(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: '请先登录' })
    const ok = roles.some(r => hasRole(req.user.role, r))
    if (!ok) return res.status(403).json({ error: '权限不足' })
    next()
  }
}

// Check if user has a specific permission enabled (from permissions JSON)
// Default: all permissions are enabled unless explicitly set to false
function permissionRequired(key) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: '请先登录' })
    const user = db.prepare('SELECT permissions FROM users WHERE id = ?').get(req.user.id)
    if (!user) return res.status(401).json({ error: '用户不存在' })
    let perms = {}
    try { perms = JSON.parse(user.permissions || '{}') } catch {}
    // The system administrator always retains complete administrative access.
    if (req.user.role === 'admin') return next()
    // For others, default true unless explicitly false
    if (perms[key] === false) return res.status(403).json({ error: `权限不足：${key}` })
    next()
  }
}

// ☆ 合规（网安法第24条）：强制手机号实名验证后才能发帖/评论/私信
function verifiedRequired(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '请先登录' })
  // Admin 免除实名要求（管理后台操作）
  if (req.user.role === 'admin') return next()
  const user = db.prepare('SELECT phone, phone_verified_at FROM users WHERE id = ?').get(req.user.id)
  if (!user) return res.status(401).json({ error: '用户不存在' })
  if (!user.phone || !user.phone_verified_at) {
    return res.status(403).json({ 
      error: '请先完成手机号验证后才能发布内容',
      code: 'PHONE_NOT_VERIFIED'
    })
  }
  next()
}

module.exports = { authRequired, roleRequired, permissionRequired, verifiedRequired }
