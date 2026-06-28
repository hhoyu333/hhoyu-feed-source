const jwt = require('jsonwebtoken')
const bcrypt = require('bcryptjs')
const db = require('./db')

const JWT_SECRET = process.env.JWT_SECRET
if (!JWT_SECRET) {
  console.error('FATAL: JWT_SECRET environment variable is required')
  process.exit(1)
}
const TOKEN_EXPIRY = process.env.JWT_EXPIRY || '24h'
const REFRESH_EXPIRY = '30d'

const ROLE_HIERARCHY = { admin: 4, provincial: 3, city: 2, user: 1 }
const ROLE_LABELS = { admin: '管理员', provincial: '省级推广员', city: '市级推广员', user: '普通用户' }

async function hashPassword(password) {
  return bcrypt.hash(password, 10)
}

async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash)
}

function generateToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: TOKEN_EXPIRY }
  )
}

function generateRefreshToken(user) {
  return jwt.sign(
    { id: user.id, type: 'refresh' },
    JWT_SECRET,
    { expiresIn: REFRESH_EXPIRY }
  )
}

function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET)
  } catch {
    return null
  }
}

async function register({ username, password, displayName, role, phone, province, city, userType, invitedBy, smsCode }) {
  if (!username || !password) return { error: '用户名和密码不能为空' }
  if (password.length < 8) return { error: '密码至少8位' }
  if (password.length > 128) return { error: '密码不能超过128位' }
  if (!/[A-Z]/.test(password)) return { error: '密码需包含至少一个大写字母' }
  if (!/[0-9]/.test(password)) return { error: '密码需包含至少一个数字' }
  // ☆ 合规：注册必须提供手机号
  if (!phone || !/^1[3-9]\d{9}$/.test(phone)) return { error: '请提供有效的11位手机号码' }
  // ☆ 合规：必须通过短信验证码验证
  if (!smsCode) return { error: '请先验证手机号' }
  const smsService = require('./services/smsService')
  const verifyResult = await smsService.verifyCode(phone, smsCode)
  if (verifyResult.error) return { error: verifyResult.error }
  
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username)
  if (existing) return { error: '用户名已存在' }

  // Validate invitedBy
  let inviterId = null
  if (invitedBy) {
    const inviter = db.prepare('SELECT id FROM users WHERE username = ? AND is_active = 1').get(invitedBy)
    if (inviter) inviterId = inviter.id
  }
  
  const hash = await hashPassword(password)
  // ⭐ Security: self-registration always defaults to 'user' role.
  // admin/provincial/city roles can only be assigned by existing admins
  // through the admin panel (admin.js upgradeUser).
  const allowedRole = 'user'
  
  const info = db.prepare(
    `INSERT INTO users (username, password_hash, display_name, role, user_type, phone, province, city, invited_by, phone_verified_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))`
  ).run(username, hash, displayName || username, allowedRole, userType || 'tech', phone, province || '', city || '', inviterId)
  
  const user = { id: info.lastInsertRowid, username, displayName: displayName || username, role: allowedRole }
  // ⭐ 注册成功，消费验证码
  smsService.consumeVerification(phone)
  const token = generateToken(user)
  return { user, token }
}

async function login({ username, password }) {
  if (!username || !password) return { error: '请输入用户名和密码' }
  
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username)
  if (!user) return { error: '用户名或密码错误' }
  if (!user.is_active) return { error: '账号已被禁用' }
  if (!await verifyPassword(password, user.password_hash)) return { error: '用户名或密码错误' }
  
  // Auto-downgrade expired roles
  if (user.role !== 'admin' && user.role !== 'user' && user.expires_at) {
    if (new Date(user.expires_at) < new Date()) {
      db.prepare("UPDATE users SET role = 'user', expires_at = NULL, updated_at = datetime('now','localtime') WHERE id = ?").run(user.id)
      user.role = 'user'
    }
  }
  
  const payload = { id: user.id, username: user.username, displayName: user.display_name, role: user.role }
  const token = generateToken(payload)
  return { user: payload, token }
}

function getUserById(id) {
  return db.prepare('SELECT id, username, display_name, role, user_type, phone, province, city, bio, avatar, resume, institution_info, show_resume, show_hiring, job_seek, recruit_post, permissions, expires_at, is_active, created_at FROM users WHERE id = ?').get(id)
}

function listUsers(role) {
  if (role === 'admin') {
    return db.prepare('SELECT id, username, display_name, role, user_type, province, city, phone, bio, avatar, resume, institution_info, show_resume, show_hiring, permissions, expires_at, is_active, created_at FROM users ORDER BY created_at DESC').all()
  } else if (role === 'provincial') {
    return db.prepare('SELECT id, username, display_name, role, user_type, province, city, phone, bio, avatar, resume, institution_info, show_resume, show_hiring, permissions, expires_at, is_active, created_at FROM users WHERE role IN (?,?) ORDER BY created_at DESC').all('city', 'user')
  } else if (role === 'city') {
    return db.prepare('SELECT id, username, display_name, role, user_type, province, city, phone, bio, avatar, resume, institution_info, show_resume, show_hiring, permissions, expires_at, is_active, created_at FROM users WHERE role = ? ORDER BY created_at DESC').all('user')
  }
  return []
}

function hasRole(userRole, minRole) {
  return (ROLE_HIERARCHY[userRole] || 0) >= (ROLE_HIERARCHY[minRole] || 0)
}

function canManageRole(userRole, targetRole) {
  return (ROLE_HIERARCHY[userRole] || 0) > (ROLE_HIERARCHY[targetRole] || 0)
}

module.exports = {
  hashPassword, verifyPassword, generateToken, generateRefreshToken, verifyToken,
  register, login, getUserById, listUsers, hasRole, canManageRole,
  ROLE_HIERARCHY, ROLE_LABELS
}
