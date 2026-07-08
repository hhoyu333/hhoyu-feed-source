const { authRequired, roleRequired, permissionRequired } = require('../middleware')
const auth = require('../auth')
const db = require('../db')
const crypto = require('crypto')
const path = require('path')
const fs = require('fs')
const { execSync } = require('child_process')

// Traffic analytics cache — avoid re-parsing 75MB log on every request
let trafficCache = { data: null, timestamp: 0 }
const TRAFFIC_CACHE_TTL = 60_000 // 60 seconds

module.exports = function adminRoutes(app) {
  // ── 密码重置（管理员） ──
  app.post('/api/admin/users/:id/reset-password', authRequired, roleRequired('city'), async (req, res) => {
    const targetId = parseInt(req.params.id)
    if (targetId === req.user.id) return res.status(400).json({ error: '不能重置自己的密码' })

    const target = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(targetId)
    if (!target) return res.status(404).json({ error: '用户不存在' })
    if (!auth.canManageRole(req.user.role, target.role)) return res.status(403).json({ error: '无法重置同级或上级用户的密码' })

    const defaultPassword = '123456'
    // ⭐ P0 FIX: hashPassword is async — must await. Previously the Promise was stored
    // as "[object Promise]" in the DB, making the user permanently unable to log in.
    const newHash = await auth.hashPassword(defaultPassword)
    db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now','localtime') WHERE id = ?")
      .run(newHash, targetId)

    res.json({ success: true, message: `用户 ${target.username} 的密码已重置为 ${defaultPassword}` })
  })

  // ── 实名认证 ──

  const multer = require('multer')
  const idCardUpload = multer({
    storage: multer.diskStorage({
      destination: path.join(__dirname, '..', 'uploads', 'idcards'),
      filename: (req, file, cb) => {
        const ext = path.extname(file.originalname) || '.jpg'
        cb(null, `id_${req.user.id}_${file.fieldname}_${Date.now()}${ext}`)
      }
    }),
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB per image
    fileFilter: (req, file, cb) => {
      if (file.mimetype.startsWith('image/')) cb(null, true)
      else cb(new Error('仅支持图片格式'))
    }
  })
  const idCardFields = idCardUpload.fields([
    { name: 'idCardFront', maxCount: 1 },
    { name: 'idCardBack', maxCount: 1 },
  ])

  // 提交实名认证信息（用户自行提交，含身份证照片）
  app.post('/api/verification/submit', authRequired, (req, res) => {
    idCardFields(req, res, async (err) => {
      if (err) return res.status(400).json({ error: err.message || '文件上传失败' })

      const realName = (req.body.realName || '').trim()
      const idCard = (req.body.idCard || '').trim()

      if (!realName) return res.status(400).json({ error: '请输入真实姓名' })
      if (!idCard) return res.status(400).json({ error: '请输入身份证号' })
      if (!/^[1-9]\d{5}(18|19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(idCard))
        return res.status(400).json({ error: '身份证号格式不正确' })

      const hash = crypto.createHash('sha256').update(idCard.toUpperCase()).digest('hex')
      const last4 = idCard.slice(-4)

      // 检查是否已认证
      const existing = db.prepare('SELECT verified_at FROM users WHERE id = ?').get(req.user.id)
      if (existing && existing.verified_at) return res.status(400).json({ error: '你已经完成实名认证，无需重复提交' })

      // 获取上传的图片路径
      const frontFile = req.files?.idCardFront?.[0]
      const backFile = req.files?.idCardBack?.[0]
      const frontPath = frontFile ? '/uploads/idcards/' + frontFile.filename : null
      const backPath = backFile ? '/uploads/idcards/' + backFile.filename : null

      db.prepare(
        "UPDATE users SET real_name = ?, id_card_hash = ?, id_card_last4 = ?, id_card_front = COALESCE(?, id_card_front), id_card_back = COALESCE(?, id_card_back), verification_method = 'self', updated_at = datetime('now','localtime') WHERE id = ?"
      ).run(realName, hash, last4, frontPath, backPath, req.user.id)

      // 通知管理员
      const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND is_active = 1").all()
      const insertNotif = db.prepare("INSERT INTO notifications (user_id, from_user_id, type, post_preview) VALUES (?, ?, 'system', ?)")
      for (const admin of admins) {
        insertNotif.run(admin.id, req.user.id, `${req.user.displayName || req.user.username} 提交了实名认证申请`)
      }

      res.json({ success: true, message: '实名信息已提交，等待管理员审核' })
    })
  })

  // 获取自己实名认证状态
  app.get('/api/verification/status', authRequired, (req, res) => {
    const user = db.prepare('SELECT real_name, id_card_last4, id_card_front, id_card_back, verified_at, verification_method FROM users WHERE id = ?').get(req.user.id)
    res.json({
      verified: !!user.verified_at,
      realName: user.real_name || null,
      idCardLast4: user.id_card_last4 || null,
      idCardFront: user.id_card_front || null,
      idCardBack: user.id_card_back || null,
      verifiedAt: user.verified_at || null,
      method: user.verification_method || null
    })
  })

  // 后台管理员 — 获取所有待审核的实名认证
  app.get('/api/verification/pending', authRequired, roleRequired('city'), (req, res) => {
    const users = db.prepare(
      "SELECT id, username, display_name, real_name, id_card_last4, id_card_front, id_card_back, verification_method, updated_at FROM users WHERE real_name IS NOT NULL AND verified_at IS NULL ORDER BY updated_at DESC"
    ).all()
    res.json(users)
  })

  // 后台管理员 — 通过/驳回实名认证
  app.post('/api/verification/review', authRequired, roleRequired('city'), (req, res) => {
    const { userId, approved } = req.body
    if (!userId) return res.status(400).json({ error: '缺少用户 ID' })

    // ★ Read existing ID card paths before update for cleanup
    const verification = db.prepare('SELECT id_card_front, id_card_back FROM users WHERE id = ?').get(userId)
    const filesToClean = []
    if (verification?.id_card_front) filesToClean.push(verification.id_card_front)
    if (verification?.id_card_back) filesToClean.push(verification.id_card_back)

    if (approved) {
      db.prepare(
        "UPDATE users SET verified_at = datetime('now','localtime'), verification_method = 'admin', updated_at = datetime('now','localtime') WHERE id = ?"
      ).run(userId)
      // 通知用户
      const notifContent = '你的实名认证已通过 ✓'
      db.prepare("INSERT INTO notifications (user_id, from_user_id, type, post_preview) VALUES (?, ?, 'system', ?)")
        .run(userId, req.user.id, notifContent)
    } else {
      db.prepare(
        "UPDATE users SET real_name = NULL, id_card_hash = NULL, id_card_last4 = NULL, id_card_front = NULL, id_card_back = NULL, verification_method = NULL, updated_at = datetime('now','localtime') WHERE id = ?"
      ).run(userId)
      // 通知用户
      const notifContent = '你的实名认证未通过，请重新提交'
      db.prepare("INSERT INTO notifications (user_id, from_user_id, type, post_preview) VALUES (?, ?, 'system', ?)")
        .run(userId, req.user.id, notifContent)
    }

    // ★ Cleanup: delete uploaded ID card images after review (privacy)
    for (const filePath of filesToClean) {
      if (filePath && filePath.startsWith('/uploads/')) {
        const absPath = path.join(__dirname, '..', filePath)
        try { fs.unlinkSync(absPath) } catch { /* ignore if missing */ }
      }
    }

    res.json({ success: true })
  })

  // ── 敏感词管理（管理员） ──
  app.get('/api/admin/sensitive-words', authRequired, roleRequired('admin'), (req, res) => {
    const { getWords } = require('../contentFilter')
    res.json({ words: getWords() })
  })

  app.post('/api/admin/sensitive-words', authRequired, roleRequired('admin'), (req, res) => {
    const { word } = req.body
    if (!word || !word.trim()) return res.status(400).json({ error: '请输入敏感词' })
    const { addWord } = require('../contentFilter')
    const ok = addWord(word.trim())
    res.json({ success: ok, word: word.trim() })
  })

  app.delete('/api/admin/sensitive-words/:word', authRequired, roleRequired('admin'), (req, res) => {
    const word = decodeURIComponent(req.params.word)
    const { removeWord } = require('../contentFilter')
    const ok = removeWord(word)
    res.json({ success: ok })
  })

  // ── 审计日志查询（管理员） ──
  app.get('/api/admin/audit-logs', authRequired, roleRequired('city'), (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 50, 200)
    const offset = parseInt(req.query.offset) || 0
    const action = req.query.action
    const userId = parseInt(req.query.userId) || null
    
    let query = `SELECT logs.*, actor.username as actor_username, actor.display_name as actor_display_name
      FROM audit_logs logs
      LEFT JOIN users actor ON actor.id = logs.user_id`
    const conditions = []
    const params = []
    
    if (action) { conditions.push('logs.action = ?'); params.push(action) }
    if (userId) { conditions.push('logs.user_id = ?'); params.push(userId) }
    
    if (conditions.length > 0) query += ' WHERE ' + conditions.join(' AND ')
    query += ' ORDER BY logs.created_at DESC LIMIT ? OFFSET ?'
    params.push(limit, offset)
    
    const logs = db.prepare(query).all(...params)
    const total = db.prepare('SELECT COUNT(*) as c FROM audit_logs').get().c
    
    res.json({ logs, total, hasMore: offset + limit < total })
  })

  // ── 审计留存卡片详情（包括已删除帖子，仅供后台复核） ──
  app.get('/api/admin/audit-logs/:id/post', authRequired, roleRequired('city'), (req, res) => {
    const log = db.prepare(
      `SELECT logs.*, actor.username as actor_username, actor.display_name as actor_display_name
       FROM audit_logs logs
       LEFT JOIN users actor ON actor.id = logs.user_id
       WHERE logs.id = ?`
    ).get(req.params.id)
    if (!log || log.target_type !== 'post' || !log.target_id) {
      return res.status(404).json({ error: '该日志没有可复核的卡片内容' })
    }

    const post = db.prepare(
      `SELECT p.*, author.username as author_username, author.display_name as author_display_name, author.avatar as author_avatar
       FROM posts p
       LEFT JOIN users author ON author.id = p.user_id
       WHERE p.id = ?`
    ).get(log.target_id)
    if (!post) return res.status(404).json({ error: '卡片留存记录不存在' })

    let images = []
    try { images = JSON.parse(post.images || '[]') } catch {}
    res.json({
      log,
      post: {
        id: post.id,
        userId: post.user_id,
        authorName: post.author_display_name || post.author_username || '已注销用户',
        authorUsername: post.author_username || '',
        authorAvatar: post.author_avatar || '',
        content: post.content || '',
        images,
        videoUrl: post.video_url || '',
        createdAt: post.created_at,
        deletedAt: post.deleted_at || '',
        isDeleted: Boolean(post.is_deleted),
      },
    })
  })

  // ── 短信验证码查看（仅系统管理员） ──
  app.get('/api/admin/sms-codes', authRequired, roleRequired('admin'), (req, res) => {
    const { getAllCodes } = require('../services/smsService')
    const codes = getAllCodes()
    res.json({ codes, count: codes.length })
  })

  // ── 手机已验证用户列表（后台管理员） ──
  app.get('/api/admin/phone-verified-users', authRequired, roleRequired('city'), (req, res) => {
    const users = db.prepare(
      `SELECT id, username, display_name, phone, phone_verified_at, verified_at, role, province, city, created_at
       FROM users WHERE phone_verified_at IS NOT NULL
       ORDER BY phone_verified_at DESC`
    ).all()
    // Mask phone middle digits: 138****5678
    const masked = users.map(u => ({
      ...u,
      phone: u.phone ? u.phone.slice(0, 3) + '****' + u.phone.slice(-4) : ''
    }))
    res.json({ users: masked, count: masked.length })
  })

  // ── 数据分析 ──
  app.get('/api/admin/analytics', authRequired, roleRequired('city'), (req, res) => {
    try {
      const now = new Date()
      const nowStr = now.toISOString().slice(0, 19).replace('T', ' ')
      const sevenDaysAgo = new Date(now - 7 * 86400000).toISOString().slice(0, 19).replace('T', ' ')

      // ── Users ──
      const usersTotal = db.prepare('SELECT COUNT(*) as c FROM users').get().c || 0
      const usersActive7d = db.prepare(
        "SELECT COUNT(DISTINCT id) as c FROM users WHERE updated_at >= ? OR created_at >= ?"
      ).get(sevenDaysAgo, sevenDaysAgo).c || 0
      const activeSessions7d = db.prepare(
        "SELECT COUNT(DISTINCT user_id) as c FROM audit_logs WHERE action = 'login' AND created_at >= ?"
      ).get(sevenDaysAgo).c || 0

      // ── Posts ──
      const postsTotal = db.prepare('SELECT COUNT(*) as c FROM posts WHERE is_deleted = 0').get().c || 0
      const postsNew7d = db.prepare(
        'SELECT COUNT(*) as c FROM posts WHERE is_deleted = 0 AND created_at >= ?'
      ).get(sevenDaysAgo).c || 0

      // ── Engagement (7d) ──
      const likes7d = db.prepare(
        "SELECT COUNT(*) as c FROM post_likes WHERE created_at >= ?"
      ).get(sevenDaysAgo).c || 0
      const replies7d = db.prepare(
        "SELECT COUNT(*) as c FROM post_replies WHERE created_at >= ? AND is_deleted = 0"
      ).get(sevenDaysAgo).c || 0
      const follows7d = db.prepare(
        "SELECT COUNT(*) as c FROM follows WHERE created_at >= ?"
      ).get(sevenDaysAgo).c || 0
      const shares7d = db.prepare(
        "SELECT COUNT(*) as c FROM share_records WHERE created_at >= ?"
      ).get(sevenDaysAgo).c || 0

      // ── Imaging ──
      let imagingTotalCases = 0
      let imagingVideoProjects = 0
      try {
        imagingTotalCases = db.prepare('SELECT COUNT(*) as c FROM imaging_cases WHERE is_deleted = 0').get().c || 0
      } catch { /* table may not exist */ }
      try {
        imagingVideoProjects = db.prepare('SELECT COUNT(*) as c FROM video_projects').get().c || 0
      } catch { /* table may not exist */ }

      // ── AI calls (7d) ──
      let aiCalls7d = 0
      let aiCredits7d = 0
      try {
        const aiRow = db.prepare(
          "SELECT COUNT(*) as c, COALESCE(SUM(credits), 0) as credits FROM ai_call_logs WHERE created_at >= ?"
        ).get(sevenDaysAgo)
        if (aiRow) {
          aiCalls7d = aiRow.c || 0
          aiCredits7d = aiRow.credits || 0
        }
      } catch { /* table may not exist */ }

      // ── Top posts ──
      let topPosts = []
      try {
        topPosts = db.prepare(
          `SELECT p.id, p.content as preview,
            COALESCE((SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id), 0) as likes,
            COALESCE((SELECT COUNT(*) FROM post_replies c WHERE c.post_id = p.id AND c.is_deleted = 0), 0) as comments,
            0 as shares
           FROM posts p WHERE p.is_deleted = 0
           ORDER BY (likes + comments) DESC LIMIT 5`
        ).all()
        topPosts = topPosts.map(p => ({
          ...p,
          preview: (p.preview || '').substring(0, 80)
        }))
      } catch { /* ignore */ }

      // ── Traffic (Python script, cached 60s) ──
      let traffic = { daily: [], totalPageViews: 0, totalRequests: 0, totalApiRequests: 0, topPages: [], allTimeIPs: 0 }
      try {
        const now = Date.now()
        if (trafficCache.data && (now - trafficCache.timestamp) < TRAFFIC_CACHE_TTL) {
          traffic = trafficCache.data
        } else {
          const scriptPath = path.join(__dirname, '..', '..', 'scripts', 'caddy_analyze.py')
          const logPath = '/var/log/caddy/hhoyu.log'
          const result = execSync(`python3 "${scriptPath}" --days 7 --log-path "${logPath}"`, {
            timeout: 10000,
            encoding: 'utf8',
            maxBuffer: 1024 * 1024
          })
          if (result) {
            traffic = JSON.parse(result)
            trafficCache = { data: traffic, timestamp: now }
          }
        }
      } catch (e) {
        // If cache is stale but script fails, use stale cache instead of zeros
        if (trafficCache.data && traffic.daily.length === 0) {
          traffic = trafficCache.data
        }
        console.error('[Analytics] Traffic parse error:', e.message)
      }

      // ── Recharge analytics ──
      let rechargeSummary = { totalOrders: 0, paidOrders: 0, totalPotentialCoins: 0, totalActualCoins: 0, totalAmount: 0, recentOrders: [] }
      try {
        const allOrders = db.prepare(`
          SELECT r.id, r.order_no, r.amount, r.coins, r.status, r.payment_method, r.created_at, r.completed_at,
                 u.id as uid, u.username, u.display_name
          FROM recharge_orders r
          LEFT JOIN users u ON r.user_id = u.id
          ORDER BY r.created_at DESC
        `).all()
        rechargeSummary.totalOrders = allOrders.length
        rechargeSummary.paidOrders = allOrders.filter(o => o.status === 'paid').length
        rechargeSummary.totalPotentialCoins = allOrders.reduce((s, o) => s + (o.coins || 0), 0)
        rechargeSummary.totalActualCoins = allOrders.filter(o => o.status === 'paid').reduce((s, o) => s + (o.coins || 0), 0)
        rechargeSummary.totalAmount = allOrders.filter(o => o.status === 'paid').reduce((s, o) => s + (o.amount || 0), 0)
        rechargeSummary.recentOrders = allOrders.slice(0, 50).map(o => ({
          id: o.id,
          orderNo: o.order_no,
          amount: o.amount,
          coins: o.coins,
          status: o.status,
          method: o.payment_method,
          createdAt: o.created_at,
          completedAt: o.completed_at,
          user: o.uid ? { id: o.uid, username: o.username, displayName: o.display_name } : null
        }))
      } catch { /* table may not exist */ }

      res.json({
        users: {
          total: usersTotal,
          active7d: usersActive7d,
          activeSessions7d
        },
        posts: {
          total: postsTotal,
          new7d: postsNew7d
        },
        engagement: {
          likes7d,
          replies7d,
          follows7d,
          shares7d
        },
        imaging: {
          totalCases: imagingTotalCases,
          videoProjects: imagingVideoProjects
        },
        ai: {
          calls7d: { c: aiCalls7d, credits: aiCredits7d }
        },
        topPosts,
        traffic,
        recharge: rechargeSummary
      })
    } catch (err) {
      console.error('[Analytics] Unexpected error:', err)
      res.status(500).json({ error: '数据分析加载失败' })
    }
  })

  // ── 服务配置（管理员） ──
  const configPath = path.join(__dirname, '..', 'config.json')
  function loadConfig() {
    try { return JSON.parse(fs.readFileSync(configPath, 'utf8')) } catch { return {} }
  }
  function saveConfig(config) {
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8')
  }

  app.get('/api/admin/config', authRequired, roleRequired('admin'), (req, res) => {
    const config = loadConfig()
    delete config.smsAccessKey
    delete config.smsSecretKey
    config.smsCredentialsFromEnvironment = Boolean(process.env.SMS_ACCESS_KEY_ID && process.env.SMS_ACCESS_KEY_SECRET)
    res.json(config)
  })

  app.post('/api/admin/config', authRequired, roleRequired('admin'), (req, res) => {
    const config = loadConfig()
    const updates = { ...req.body }
    delete updates.smsAccessKey
    delete updates.smsSecretKey
    delete updates.smsCredentialsFromEnvironment
    delete config.smsAccessKey
    delete config.smsSecretKey
    Object.assign(config, updates)
    saveConfig(config)
    res.json({ success: true })
  })
}
