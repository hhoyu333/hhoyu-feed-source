const { authRequired } = require('../middleware')
const auth = require('../auth')
const db = require('../db')
const { getUserCoins, updateUserCoins } = require('../services/coinService')
const smsService = require('../services/smsService')
const { sendVerificationEmail } = require('../services/emailService')
const { logAction, getRequestInfo } = require('../audit')
const path = require('path')
const fs = require('fs')
const sharp = require('sharp')
const crypto = require('crypto')

const UPLOADS_DIR = path.join(__dirname, '..', 'uploads')
const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  maxAge: 30 * 24 * 3600 * 1000,
  path: '/api/auth/refresh',
}

function hashRefreshToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

function createRefreshSession(req, res, userId) {
  const refreshToken = crypto.randomBytes(48).toString('base64url')
  const expiresAt = new Date(Date.now() + REFRESH_COOKIE_OPTIONS.maxAge).toISOString().replace('T', ' ').slice(0, 19)
  db.prepare(`
    INSERT INTO auth_sessions (user_id, refresh_token_hash, user_agent, ip_address, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(userId, hashRefreshToken(refreshToken), req.headers['user-agent'] || '', req.ip || '', expiresAt)
  res.cookie('refresh_token', refreshToken, REFRESH_COOKIE_OPTIONS)
  return refreshToken
}

function clearRefreshCookie(res) {
  res.clearCookie('refresh_token', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/auth/refresh',
  })
}

module.exports = function authRoutes(app) {
  // ── SMS Verification Routes ──
  // Send verification code (no auth needed — used during registration)
  app.post('/api/auth/send-sms-code', async (req, res) => {
    const { phone } = req.body
    if (!phone) return res.status(400).json({ error: '请输入手机号码' })
    const result = await smsService.sendVerificationCode(phone)
    if (result.error) return res.status(400).json(result)
    res.json(result)
  })

  // Verify code (no auth needed — used during registration)
  app.post('/api/auth/verify-sms-code', async (req, res) => {
    const { phone, code } = req.body
    if (!phone || !code) return res.status(400).json({ error: '手机号和验证码不能为空' })
    const result = await smsService.verifyCode(phone, code)
    if (result.error) return res.status(400).json(result)
    res.json(result)
  })

  // Bind/verify phone for existing users (auth required)
  app.post('/api/auth/bind-phone', authRequired, async (req, res) => {
    const { phone, code } = req.body
    if (!phone || !code) return res.status(400).json({ error: '手机号和验证码不能为空' })
    if (!/^1[3-9]\d{9}$/.test(phone)) return res.status(400).json({ error: '请输入有效的11位手机号码' })
    const result = await smsService.verifyCode(phone, code)
    if (result.error) return res.status(400).json(result)
    // Verification passed — update user's phone and set verified timestamp
    db.prepare("UPDATE users SET phone = ?, phone_verified_at = datetime('now','localtime'), updated_at = datetime('now','localtime') WHERE id = ?")
      .run(phone, req.user.id)
    res.json({ success: true, phoneVerified: true })
  })

  // ── 邮件验证码（个人开发者免费替代方案：QQ邮箱/163邮箱 SMTP） ──
  const emailCodes = new Map() // email -> { code, expiresAt }

  app.post('/api/auth/send-email-code', (req, res) => {
    const { email } = req.body
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return res.status(400).json({ error: '请输入有效的邮箱地址' })

    const code = String(Math.floor(100000 + Math.random() * 900000))
    emailCodes.set(email, { code, expiresAt: Date.now() + 5 * 60 * 1000 })

    sendVerificationEmail(email, code).then(result => {
      if (result.error) return res.status(500).json(result)
      res.json({ success: true, message: '验证码已发送到您的邮箱' })
    })
  })

  app.post('/api/auth/verify-email-code', (req, res) => {
    const { email, code } = req.body
    if (!email || !code) return res.status(400).json({ error: '邮箱和验证码不能为空' })
    const record = emailCodes.get(email)
    if (!record) return res.status(400).json({ error: '请先获取验证码' })
    if (Date.now() > record.expiresAt) {
      emailCodes.delete(email)
      return res.status(400).json({ error: '验证码已过期' })
    }
    if (record.code !== code) return res.status(400).json({ error: '验证码错误' })
    emailCodes.delete(email)
    res.json({ success: true, verified: true })
  })

  // ── Auth Routes ──
  app.post('/api/auth/register', async (req, res) => {
    const result = await auth.register(req.body)
    if (result.error) return res.status(400).json(result)
    // New registered users get 50 free badges
    if (result.user && result.user.id) {
      updateUserCoins(result.user.id, 50, 'earn', '注册赠送 50 徽章')
      // Invite reward: invitee gets +20 bonus
      const invitedBy = req.body.invitedBy
      if (invitedBy) {
        updateUserCoins(result.user.id, 20, 'earn', `通过 @${invitedBy} 的邀请注册，额外奖励 20 徽章`)
        // Inviter gets +10 reward
        const inviter = db.prepare('SELECT id FROM users WHERE username = ?').get(invitedBy)
        if (inviter) {
          updateUserCoins(inviter.id, 10, 'earn', `邀请 @${result.user.username} 注册，奖励 10 徽章`)
          // Auto-follow inviter
          db.prepare('INSERT OR IGNORE INTO follows (follower_id, following_id) VALUES (?, ?)').run(result.user.id, inviter.id)
          // Notify inviter
          db.prepare('INSERT INTO notifications (user_id, from_user_id, type, post_preview) VALUES (?, ?, ?, ?)')
            .run(inviter.id, result.user.id, 'follow', `@${result.user.username} 通过你的邀请注册了 HHOYU`)
        }
      }
    }
    // Set httpOnly cookie (primary auth — immune to XSS token theft)
    // Access token: 24h (short-lived)
    res.cookie('token', result.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 24 * 3600 * 1000,
    })
    createRefreshSession(req, res, result.user.id)
    // ☆ 审计日志：记录注册
    const { ip, userAgent } = getRequestInfo(req)
    logAction({
      userId: result.user.id,
      action: 'register',
      targetType: 'user',
      targetId: result.user.id,
      ip,
      userAgent,
      metadata: { username: result.user.username, phone: req.body.phone || '' }
    })
    res.json(result)
  })

  app.post('/api/auth/login', async (req, res) => {
    const result = await auth.login(req.body)
    if (result.error) return res.status(400).json(result)
    // Set httpOnly cookie (primary auth — immune to XSS token theft)
    // Access token: 24h (short-lived)
    res.cookie('token', result.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 24 * 3600 * 1000,
    })
    createRefreshSession(req, res, result.user.id)
    // ☆ 审计日志：记录登录
    const { ip, userAgent } = getRequestInfo(req)
    logAction({
      userId: result.user.id,
      action: 'login',
      targetType: 'user',
      targetId: result.user.id,
      ip,
      userAgent,
      metadata: { username: result.user.username }
    })
    res.json(result)
  })

  // ⭐ S4 fix: logout clears the httpOnly cookie server-side
  app.post('/api/auth/logout', (req, res) => {
    const refreshToken = req.cookies?.refresh_token
    if (refreshToken) {
      db.prepare("UPDATE auth_sessions SET revoked_at = datetime('now','localtime') WHERE refresh_token_hash = ?")
        .run(hashRefreshToken(refreshToken))
    }
    res.clearCookie('token', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' })
    clearRefreshCookie(res)
    res.json({ success: true })
  })

  // ⭐ Refresh access token using long-lived refresh token
  app.post('/api/auth/refresh', (req, res) => {
    const refreshToken = req.cookies?.refresh_token
    if (!refreshToken) return res.status(401).json({ error: '会话已过期，请重新登录' })

    const sessionHash = hashRefreshToken(refreshToken)
    const session = db.prepare(`
      SELECT * FROM auth_sessions
      WHERE refresh_token_hash = ?
        AND revoked_at IS NULL
        AND datetime(expires_at) > datetime('now','localtime')
    `).get(sessionHash)
    if (!session) {
      clearRefreshCookie(res)
      return res.status(401).json({ error: '会话已过期，请重新登录' })
    }

    const user = auth.getUserById(session.user_id)
    if (!user || !user.is_active) return res.status(401).json({ error: '用户不存在或已禁用' })

    const newToken = auth.generateToken({
      id: user.id, username: user.username, role: user.role
    })
    res.cookie('token', newToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 24 * 3600 * 1000,
    })
    db.prepare("UPDATE auth_sessions SET revoked_at = datetime('now','localtime') WHERE id = ?").run(session.id)
    createRefreshSession(req, res, user.id)
    res.json({ success: true })
  })

  // Username availability check (no auth required)
  app.get('/api/auth/check-username', (req, res) => {
    const username = (req.query.username || '').trim()
    if (!username || username.length < 3) return res.json({ available: false, reason: '用户名至少 3 个字符' })
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username)
    res.json({ available: !existing })
  })

  // Invite landing page info
  app.get('/api/invite/:username', (req, res) => {
    const username = (req.params.username || '').trim()
    const user = db.prepare(
      'SELECT id, username, display_name, avatar, bio, user_type FROM users WHERE username = ? AND is_active = 1'
    ).get(username)
    if (!user) return res.status(404).json({ error: '邀请人不存在' })
    const inviteeCount = db.prepare('SELECT COUNT(*) as c FROM users WHERE invited_by = ?').get(user.id).c
    res.json({ ...user, inviteeCount })
  })

  app.get('/api/auth/me', authRequired, (req, res) => {
    const user = auth.getUserById(req.user.id)
    if (!user) return res.status(404).json({ error: '用户不存在' })
    let perms = {}, resume = {}, instInfo = {}, jobSeek = null, recruitPost = null
    try { perms = JSON.parse(user.permissions || '{}') } catch {}
    try { resume = JSON.parse(user.resume || '{}') } catch {}
    try { instInfo = JSON.parse(user.institution_info || '{}') } catch {}
    try { jobSeek = JSON.parse(user.job_seek || 'null') } catch {}
    try { recruitPost = JSON.parse(user.recruit_post || 'null') } catch {}
    const unreadMsgs = db.prepare('SELECT COUNT(*) as count FROM messages WHERE receiver_id = ? AND is_read = 0').get(req.user.id).count
    const coinRow = getUserCoins(req.user.id)
    const coinBalance = coinRow ? coinRow.coins : 0
    // ☆ 合规：前端需要知道用户是否已实名验证
    const verifiedInfo = db.prepare('SELECT phone, phone_verified_at, verified_at FROM users WHERE id = ?').get(req.user.id)
    res.json({ ...user, roleLabel: auth.ROLE_LABELS[user.role], permissions: perms, resume, institutionInfo: instInfo, job_seek: jobSeek, recruit_post: recruitPost, unreadMessages: unreadMsgs, coinBalance,
      phone: verifiedInfo?.phone || '',
      phoneVerified: !!verifiedInfo?.phone_verified_at,
      identityVerified: !!verifiedInfo?.verified_at
    })
  })

  // ── Profile Routes (own profile) ──
  // ── Change Password (all authenticated users) ──
  app.put('/api/profile/password', authRequired, async (req, res) => {
    const { currentPassword, newPassword } = req.body
    if (!currentPassword || !newPassword)
      return res.status(400).json({ error: '当前密码和新密码不能为空' })
    if (newPassword.length < 6)
      return res.status(400).json({ error: '新密码至少 6 个字符' })

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)
    if (!user) return res.status(404).json({ error: '用户不存在' })

    if (!await auth.verifyPassword(currentPassword, user.password_hash))
      return res.status(403).json({ error: '当前密码不正确' })

    const hash = await auth.hashPassword(newPassword)
    db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now','localtime') WHERE id = ?")
      .run(hash, req.user.id)

    res.json({ success: true, message: '密码修改成功' })
  })

  app.put('/api/profile', authRequired, async (req, res) => {
    const { displayName, phone, province, city, bio, avatar, userType } = req.body
    const updates = {}
    if (displayName !== undefined) updates.display_name = displayName
    if (phone !== undefined) updates.phone = phone
    if (province !== undefined) updates.province = province
    if (city !== undefined) updates.city = city
    if (bio !== undefined) updates.bio = bio
    if (avatar !== undefined) {
      // ★ Cleanup: delete old avatar file before writing new one
      const oldUser = db.prepare('SELECT avatar FROM users WHERE id = ?').get(req.user.id)
      const oldAvatar = oldUser?.avatar

      // Store avatar as file on disk, not base64 in DB
      if (avatar && avatar.startsWith('data:')) {
        const matches = avatar.match(/^data:image\/(\w+);base64,(.+)$/)
        if (matches) {
          const ext = matches[1] === 'jpeg' ? 'jpg' : matches[1]
          const buffer = Buffer.from(matches[2], 'base64')
          const filename = `avatar_${req.user.id}_${Date.now()}.${ext}`
          const filepath = path.join(UPLOADS_DIR, filename)
          fs.writeFileSync(filepath, buffer)
          // 缩小头像图片尺寸
          try {
            const thumbName = `avatar_${req.user.id}_${Date.now()}_thumb.webp`
            const thumbPath = path.join(UPLOADS_DIR, thumbName)
            await sharp(filepath)
              .resize(128, 128, { fit: 'cover' })
              .webp({ quality: 70 })
              .toFile(thumbPath)
            fs.unlinkSync(filepath)
            updates.avatar = '/uploads/' + thumbName
          } catch {
            updates.avatar = '/uploads/' + filename
          }
          // Delete old avatar file after successful new upload
          if (oldAvatar && oldAvatar.startsWith('/uploads/')) {
            const oldPath = path.join(UPLOADS_DIR, oldAvatar.replace('/uploads/', ''))
            try { fs.unlinkSync(oldPath) } catch { /* ignore if missing */ }
          }
        }
      } else if (avatar === null || avatar === '') {
        updates.avatar = null
        // Delete old avatar file when clearing
        if (oldAvatar && oldAvatar.startsWith('/uploads/')) {
          const oldPath = path.join(UPLOADS_DIR, oldAvatar.replace('/uploads/', ''))
          try { fs.unlinkSync(oldPath) } catch { /* ignore if missing */ }
        }
      } else {
        updates.avatar = avatar  // path already
      }
    }
    if (userType !== undefined) updates.user_type = userType
    if (Object.keys(updates).length === 0) return res.status(400).json({ error: '没有要更新的字段' })
    const sets = Object.keys(updates).map(k => `${k} = ?`).join(', ')
    db.prepare(`UPDATE users SET ${sets}, updated_at = datetime('now','localtime') WHERE id = ?`)
      .run(...Object.values(updates), req.user.id)
    res.json({ success: true })
  })

  app.put('/api/profile/job-seek', authRequired, (req, res) => {
    db.prepare("UPDATE users SET job_seek = ?, updated_at = datetime('now','localtime') WHERE id = ?")
      .run(JSON.stringify(req.body), req.user.id)
    res.json({ success: true })
  })

  app.put('/api/profile/recruit', authRequired, (req, res) => {
    db.prepare("UPDATE users SET recruit_post = ?, updated_at = datetime('now','localtime') WHERE id = ?")
      .run(JSON.stringify(req.body), req.user.id)
    res.json({ success: true })
  })

  app.put('/api/profile/resume', authRequired, (req, res) => {
    db.prepare("UPDATE users SET resume = ?, updated_at = datetime('now','localtime') WHERE id = ?")
      .run(JSON.stringify(req.body), req.user.id)
    res.json({ success: true })
  })

  app.put('/api/profile/institution', authRequired, (req, res) => {
    db.prepare("UPDATE users SET institution_info = ?, updated_at = datetime('now','localtime') WHERE id = ?")
      .run(JSON.stringify(req.body), req.user.id)
    res.json({ success: true })
  })

  app.put('/api/profile/toggle/:field', authRequired, (req, res) => {
    const field = req.params.field === 'resume' ? 'show_resume' : req.params.field === 'hiring' ? 'show_hiring' : null
    if (!field) return res.status(400).json({ error: '无效字段' })
    const user = auth.getUserById(req.user.id)
    const current = user[field] || 0
    db.prepare(`UPDATE users SET ${field} = ?, updated_at = datetime('now','localtime') WHERE id = ?`)
      .run(current ? 0 : 1, req.user.id)
    res.json({ [field]: current ? 0 : 1 })
  })
}
