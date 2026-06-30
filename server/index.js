const http = require('http')
const express = require('express')
const cors = require('cors')
const path = require('path')
const fs = require('fs')
const rateLimit = require('express-rate-limit')
const crypto = require('crypto')

require('dotenv').config({ path: path.join(__dirname, '..', '.env') })

// ── Global error handlers ──
process.on('uncaughtException', (err) => {
  console.error('UNCAUGHT EXCEPTION:', err)
})
process.on('unhandledRejection', (reason) => {
  console.error('UNHANDLED REJECTION:', reason)
})

// JWT fallback for development — persisted to file so restarts don't invalidate tokens
const SECRET_FILE = path.join(__dirname, '.jwt_secret')
if (!process.env.JWT_SECRET) {
  try {
    process.env.JWT_SECRET = fs.readFileSync(SECRET_FILE, 'utf8').trim()
    console.log('JWT secret loaded from', SECRET_FILE)
  } catch {
    process.env.JWT_SECRET = require('crypto').randomBytes(32).toString('hex')
    fs.writeFileSync(SECRET_FILE, process.env.JWT_SECRET, { mode: 0o600 })
    console.log('JWT secret created at', SECRET_FILE)
  }
}

const db = require('./db')

const app = express()

// Trust proxy — Caddy sits in front, connects from localhost (127.0.0.1).
// 'loopback' trusts only proxies connecting from loopback addresses (127.0.0.0/8, ::1).
// This gives us the real client IP from X-Forwarded-For without opening rate-limit bypass.
app.set('trust proxy', 'loopback')

app.use(cors({
  origin: process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',')
    : (process.env.NODE_ENV === 'production' ? false : ['http://localhost:3000', 'http://localhost:5173']),
  credentials: true
}))

// ── Rate limiting ──
const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 200,
  // MPR needs one authenticated read per source slice; DICOM file reads have
  // their own high-volume limiter in server/dicom/routes.js.
  skip: req => req.method === 'GET' && /^\/api\/dicom\/session\/[^/]+\/file\/[^/]+$/.test(req.path),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '请求过于频繁，请稍后再试' }
})
const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: { error: '登录尝试过于频繁，请1分钟后再试' }
})
const registerLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 3,
  message: { error: '注册请求过于频繁，请5分钟后再试' }
})
const actionLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  message: { error: '操作过于频繁，请稍后再试' }
})
const postLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  message: { error: '发帖过于频繁，请稍后再试' }
})
const smsLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 5,
  message: { error: '验证码请求过于频繁，请5分钟后再试' }
})

app.use(limiter)
app.use('/api/auth/login', authLimiter)
app.use('/api/auth/register', registerLimiter)
app.use(express.json({ limit: '1mb' }))

// ── Security headers (helmet — defense-in-depth, 4 headers Caddy doesn't set) ──
const helmet = require('helmet')
app.use(helmet({
  crossOriginResourcePolicy: false,  // we serve uploads cross-origin via WS proxy
  contentSecurityPolicy: false       // manually set below with wasm-unsafe-eval
}))
const compression = require('compression')
app.use(compression({ level: 6, threshold: 1024, filter: (req, res) => {
  // Compress all JSON and text responses
  const ct = res.getHeader('Content-Type') || ''
  return ct.includes('json') || ct.includes('text') || ct.includes('javascript')
} }))
console.log('[Compression] gzip compression middleware registered')

// ── Cookie parser (for httpOnly token auth — immune to XSS token theft) ──
const cookieParser = require('cookie-parser')
app.use(cookieParser())

app.get('/api/csrf', (req, res) => {
  const csrfToken = crypto.randomBytes(32).toString('hex')
  res.cookie('csrf_token', csrfToken, {
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 24 * 3600 * 1000,
  })
  res.json({ csrfToken })
})

app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next()
  const csrfExemptPaths = [
    '/csrf',
    '/auth/login',
    '/auth/register',
    '/auth/refresh',
    '/auth/send-sms-code',
    '/auth/verify-sms-code',
    '/auth/send-email-code',
    '/auth/verify-email-code',
  ]
  if (csrfExemptPaths.some(p => req.path.startsWith(p))) return next()
  const cookieToken = req.cookies?.csrf_token
  const headerToken = req.headers['x-csrf-token']
  if (!cookieToken || !headerToken || cookieToken !== headerToken) {
    return res.status(403).json({ error: 'CSRF token invalid' })
  }
  next()
})

// ── HTTP 请求日志（合规：网安法第21条要求日志留存） ──
const morgan = require('morgan')
const logsDir = path.join(__dirname, 'logs')
if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true })
const accessLogStream = fs.createWriteStream(path.join(logsDir, 'access.log'), { flags: 'a' })
// Custom format includes real IP (X-Forwarded-For from Caddy proxy)
morgan.token('real-ip', (req) => req.ip)
app.use(morgan(':real-ip - :remote-user [:date[clf]] ":method :url HTTP/:http-version" :status :res[content-length] ":referrer" ":user-agent" - :response-time ms', {
  stream: accessLogStream
}))

// ── Security headers ──
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('X-XSS-Protection', '1; mode=block')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  // ── Content-Security-Policy — prevents inline script injection (XSS defense)
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; " +
    "script-src 'self' 'wasm-unsafe-eval' blob:; " +
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; " +
    "img-src 'self' data: https: blob:; " +
    "media-src 'self' blob:; " +
    "connect-src 'self' blob: ws: wss:; " +
    "font-src 'self' https://cdn.jsdelivr.net; " +
    "worker-src 'self' blob:"
  )
  // HSTS only in production (behind HTTPS)
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  }
  next()
})

// Enable SharedArrayBuffer for FFmpeg WASM multi-threading.
// Headers also set at Caddy level (/etc/caddy/Caddyfile) for belt-and-suspenders.
app.use((req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless')
  next()
})

// Uploads static serving
app.use('/uploads/ai-assets', (req, res) => res.status(404).json({ error: '素材不存在' }))
app.use('/uploads', express.static(path.join(__dirname, 'uploads')))

// ── Health check endpoint (for load balancers / monitoring) ──
app.get('/health', (req, res) => {
  try {
    db.prepare('SELECT 1').get()
    res.json({ status: 'ok', db: 'ok', uptime: Math.floor(process.uptime()) })
  } catch (err) {
    res.status(503).json({ status: 'error', db: 'fail', error: err.message })
  }
})

// ── Rate-limit sensitive endpoints (P1 fix) ──
app.post('/api/posts', postLimiter)
app.post(['/api/posts/:id/like', '/api/posts/:id/reply', '/api/posts/:id/bookmark', '/api/posts/:id/retweet', '/api/posts/:id/share'], actionLimiter)
app.use(['/api/auth/send-sms-code', '/api/auth/send-email-code'], smsLimiter)

// ── Load route modules ──
const authRoutes = require('./routes/auth')
const postsRoutes = require('./routes/posts')
const jobsRoutes = require('./routes/jobs')
const usersRoutes = require('./routes/users')
const coinsRoutes = require('./routes/coins')
const messagesRoutes = require('./routes/messages')
const adminRoutes = require('./routes/admin')
const dicomRoutes = require('./dicom/routes')
const aiRoutes = require('./routes/ai')
const imagingRoutes = require('./routes/imaging')
const imRoutes = require('./routes/im')
const materialsRoutes = require('./routes/materials')
const medicalRecordsRoutes = require('./routes/medical-records')
const aiRouter = require('./ai/ai-router')
const { startMediaWorker } = require('./services/mediaService')

// ── Create HTTP server ──
const server = http.createServer(app)

// ── Setup WebSocket (IM system, replaces legacy messages WebSocket) ──
imRoutes.setupWebSocket(server)
const broadcastToUser = imRoutes.getBroadcast()

// ── Mount routes (order matters — more specific first) ──
authRoutes(app)

// IM routes (replaces legacy messages routes)
imRoutes.setupRoutes(app)

// Legacy messages routes (keep for backward compatibility)
messagesRoutes(app)
postsRoutes(app, { broadcastToUser })

// Users (needs broadcastToUser for follow notifications)
usersRoutes(app, { broadcastToUser })

// Coins (needs broadcastToUser for gift notifications)
coinsRoutes(app, broadcastToUser)

// Messages (has its own broadcastToUser internally)
messagesRoutes(app, { broadcastToUser })

// Jobs & Admin (no broadcast needed)
jobsRoutes(app)
adminRoutes(app)
dicomRoutes(app)
aiRoutes(app)
imagingRoutes(app)
materialsRoutes(app)
medicalRecordsRoutes(app)
aiRouter(app)
startMediaWorker()

// ── Video Project Routes (kept inline — small module) ──
const { authRequired: authReq } = require('./middleware')
const { getUserCoins, updateUserCoins } = require('./services/coinService')

app.get('/api/video-projects', authReq, (req, res) => {
  const projects = db.prepare(
    'SELECT vp.*, u.display_name as creator_name FROM video_projects vp LEFT JOIN users u ON vp.created_by = u.id WHERE vp.created_by = ? ORDER BY vp.created_at DESC'
  ).all(req.user.id)
  res.json(projects)
})

app.post('/api/video-projects', authReq, (req, res) => {
  const { title, script, style, backend, duration, cover_url, video_url } = req.body
  if (!title || !title.trim()) return res.status(400).json({ error: '请输入视频标题' })
  // Auto-set status to 'completed' when saved with media content
  const hasContent = !!(cover_url || video_url)
  const status = hasContent ? 'completed' : 'draft'
  const info = db.prepare(
    'INSERT INTO video_projects (title, script, style, backend, duration, cover_url, video_url, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(title.trim(), script || '', style || '真实风格', backend || 'mock', parseInt(duration) || 30,
    cover_url || null, video_url || null, status, req.user.id)
  const project = db.prepare('SELECT vp.*, u.display_name as creator_name FROM video_projects vp LEFT JOIN users u ON vp.created_by = u.id WHERE vp.id = ?').get(info.lastInsertRowid)
  res.status(201).json(project)
})

app.put('/api/video-projects/:id', authReq, (req, res) => {
  const project = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(req.params.id)
  if (!project) return res.status(404).json({ error: '视频项目不存在' })
  if (project.created_by !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: '无权编辑' })
  const { title, script, style, backend, duration, cover_url, video_url } = req.body
  const updates = {}
  if (title !== undefined) updates.title = title
  if (script !== undefined) updates.script = script
  if (style !== undefined) updates.style = style
  if (backend !== undefined) updates.backend = backend
  if (duration !== undefined) updates.duration = parseInt(duration)
  if (cover_url !== undefined) updates.cover_url = cover_url || null
  if (video_url !== undefined) updates.video_url = video_url || null
  // Auto-promote status to completed when media gets added
  if ((cover_url || video_url) && (!project.cover_url && !project.video_url)) {
    updates.status = 'completed'
  }
  if (Object.keys(updates).length === 0) return res.status(400).json({ error: '没有要更新的字段' })
  const sets = Object.keys(updates).map(k => `${k} = ?`).join(', ')
  db.prepare(`UPDATE video_projects SET ${sets}, updated_at = datetime('now','localtime') WHERE id = ?`).run(...Object.values(updates), req.params.id)
  const updated = db.prepare('SELECT vp.*, u.display_name as creator_name FROM video_projects vp LEFT JOIN users u ON vp.created_by = u.id WHERE vp.id = ?').get(req.params.id)
  res.json(updated)
})

app.delete('/api/video-projects/:id', authReq, (req, res) => {
  const project = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(req.params.id)
  if (!project) return res.status(404).json({ error: '视频项目不存在' })
  if (project.created_by !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: '无权删除' })
  db.prepare('DELETE FROM video_projects WHERE id = ?').run(req.params.id)
  res.json({ success: true })
})

app.post('/api/video-projects/generate', authReq, async (req, res) => {
  const projectId = req.body.projectId
  if (!projectId) return res.status(400).json({ error: '需要 projectId' })
  const project = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(projectId)
  if (!project) return res.status(404).json({ error: '视频项目不存在' })
  if (project.created_by !== req.user.id) return res.status(403).json({ error: '无权操作' })
  if (!['draft', 'failed'].includes(project.status)) return res.status(409).json({ error: '该视频项目已提交生成，请勿重复扣费' })

  const COIN_COST = 20

  // Atomic deduction inside transaction — eliminates TOCTOU window (P0 fix)
  const coinResult = db.transaction(() => {
    const currentProject = db.prepare('SELECT status FROM video_projects WHERE id = ?').get(projectId)
    if (!currentProject || !['draft', 'failed'].includes(currentProject.status)) {
      return { error: '该视频项目已提交生成，请勿重复扣费', status: 409 }
    }
    const coins = getUserCoins(req.user.id)
    if (coins.coins < COIN_COST) {
      return { error: '徽章不足', balance: coins.coins, required: COIN_COST, status: 402 }
    }
    const deduct = updateUserCoins(req.user.id, -COIN_COST, 'spend', `AI视频生成: ${project.title || '#' + project.id}`)
    if (!deduct.success) {
      return { error: '扣除徽章失败', status: 402 }
    }
    db.prepare("UPDATE video_projects SET status = 'generating', updated_at = datetime('now','localtime') WHERE id = ?").run(projectId)
    return { balance: deduct.balance, status: 200 }
  })()

  if (coinResult.error) {
    return res.status(coinResult.status).json({ error: coinResult.error, balance: coinResult.balance, required: coinResult.required, message: `AI视频生成需要 ${COIN_COST} 徽章，当前余额 ${coinResult.balance}` })
  }

  // Async generation. Failed generation is refunded to keep charging tied to delivered output.
  setTimeout(() => {
    try {
      const success = Math.random() > 0.1
      if (success) {
        const mockVideoUrl = `https://picsum.photos/seed/v${projectId}/640/360.jpg`
        const mockCoverUrl = `https://picsum.photos/seed/vc${projectId}/400/300.jpg`
        db.prepare("UPDATE video_projects SET status = 'completed', video_url = ?, cover_url = ?, updated_at = datetime('now','localtime') WHERE id = ?")
          .run(mockVideoUrl, mockCoverUrl, projectId)
      } else {
        db.transaction(() => {
          db.prepare("UPDATE video_projects SET status = 'failed', updated_at = datetime('now','localtime') WHERE id = ?").run(projectId)
          updateUserCoins(req.user.id, COIN_COST, 'earn', `AI视频生成失败退款: ${project.title || '#' + project.id}`)
        })()
      }
    } catch (e) {
      try {
        db.transaction(() => {
          db.prepare("UPDATE video_projects SET status = 'failed', updated_at = datetime('now','localtime') WHERE id = ?").run(projectId)
          updateUserCoins(req.user.id, COIN_COST, 'earn', `AI视频生成失败退款: ${project.title || '#' + project.id}`)
        })()
      } catch (refundError) {
        console.error('[Video] failed generation refund error:', refundError.message)
      }
    }
  }, 1000 + Math.random() * 2000)

  res.json({ message: '视频生成任务已提交', projectId, status: 'generating', balance: coinResult.balance })
})

// ── Reports API ──
const { authRequired: authR, roleRequired: roleR } = require('./middleware')

app.post('/api/reports', authR, (req, res) => {
  const { targetType, targetId, reason } = req.body
  if (!targetType || !targetId) return res.status(400).json({ error: '缺少举报目标' })
  if (!['post', 'user', 'comment'].includes(targetType)) return res.status(400).json({ error: '无效的举报类型' })
  if (!reason || !reason.trim()) return res.status(400).json({ error: '请填写举报原因' })

  const existing = db.prepare(
    'SELECT id FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status = ?'
  ).get(req.user.id, targetType, targetId, 'pending')
  if (existing) return res.status(400).json({ error: '你已经举报过该内容，等待处理中' })

  db.prepare(
    'INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES (?, ?, ?, ?)'
  ).run(req.user.id, targetType, targetId, reason.trim())

  const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND is_active = 1").all()
  const insertNotif = db.prepare("INSERT INTO notifications (user_id, from_user_id, type, post_preview) VALUES (?, ?, 'system', ?)")
  for (const admin of admins) {
    insertNotif.run(admin.id, req.user.id, `收到举报（${targetType}#${targetId}）：${reason.trim().slice(0, 50)}`)
  }

  res.json({ success: true, message: '举报已提交，管理员将尽快处理' })
})

app.get('/api/reports', authR, roleR('city'), (req, res) => {
  const { status = 'pending', page = 1, limit = 20 } = req.query
  const rows = db.prepare(`
    SELECT r.*, u.display_name as reporter_name, u.username as reporter_username
    FROM reports r LEFT JOIN users u ON r.reporter_id = u.id
    WHERE r.status = ?
    ORDER BY r.created_at DESC LIMIT ? OFFSET ?
  `).all(status, Number(limit), (Number(page) - 1) * Number(limit))

  const total = db.prepare('SELECT COUNT(*) as c FROM reports WHERE status = ?').get(status).c

  const enriched = rows.map(r => {
    let targetPreview = ''
    let targetUser = ''
    if (r.target_type === 'post') {
      const post = db.prepare('SELECT content, user_id FROM posts WHERE id = ?').get(r.target_id)
      if (post) {
        targetPreview = (post.content || '').slice(0, 80)
        const u = db.prepare('SELECT display_name, username FROM users WHERE id = ?').get(post.user_id)
        if (u) targetUser = u.display_name || u.username
      }
    } else if (r.target_type === 'user') {
      const u = db.prepare('SELECT display_name, username FROM users WHERE id = ?').get(r.target_id)
      if (u) targetUser = targetPreview = u.display_name || u.username
    }
    return { ...r, targetPreview, targetUser }
  })

  res.json({ reports: enriched, total, page: Number(page) })
})

app.post('/api/reports/:id/handle', authR, roleR('city'), (req, res) => {
  const { action } = req.body
  const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(req.params.id)
  if (!report) return res.status(404).json({ error: '举报不存在' })

  if (action === 'delete_post' && report.target_type === 'post') {
    const post = db.prepare('SELECT * FROM posts WHERE id = ? AND is_deleted = 0').get(report.target_id)
    if (post) {
      // ☆ 合规：软删除替代物理删除，保留内容快照用于审计
      db.prepare("UPDATE posts SET is_deleted = 1, deleted_at = datetime('now','localtime') WHERE id = ?").run(report.target_id)
      // 同时软删除相关回复
      db.prepare('UPDATE post_replies SET is_deleted = 1 WHERE post_id = ?').run(report.target_id)
      // 写入审计日志
      const { logAction } = require('./audit')
      logAction({
        userId: req.user.id,
        action: 'post.delete',
        targetType: 'post',
        targetId: report.target_id,
        contentSnapshot: post.content,
        ip: req.ip,
        userAgent: req.headers['user-agent'] || '',
        metadata: { reason: 'report_handled', reportId: report.id, images: post.images }
      })
    }
  } else if (action === 'ban_user') {
    db.prepare("UPDATE users SET is_active = 0, updated_at = datetime('now','localtime') WHERE id = ?").run(report.target_id)
  }

  db.prepare("UPDATE reports SET status = ?, handled_by = ?, handled_at = datetime('now','localtime') WHERE id = ?")
    .run(action === 'dismiss' ? 'dismissed' : 'resolved', req.user.id, req.params.id)

  res.json({ success: true })
})

// ── Notifications ──
app.get('/api/notifications', authR, (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 30, 100)
  const rows = db.prepare(
    `SELECT n.*, u.display_name as fromName, u.username as fromUsername, u.avatar as fromAvatar
     FROM notifications n LEFT JOIN users u ON n.from_user_id = u.id
     WHERE n.user_id = ? ORDER BY n.created_at DESC LIMIT ?`
  ).all(req.user.id, limit)

  const notifications = rows.map(n => ({
    id: 'n' + n.id,
    type: n.type,
    fromUser: { id: n.from_user_id, displayName: n.fromName, username: n.fromUsername, avatar: n.fromAvatar },
    postId: n.post_id ? 'p' + n.post_id : null,
    postPreview: n.post_preview?.slice(0, 80) || '',
    read: !!n.is_read,
    createdAt: new Date(n.created_at.replace(' ', 'T')).getTime(),
  }))
  res.json(notifications)
})

app.post('/api/notifications/read-all', authR, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id)
  res.json({ success: true })
})

app.get('/api/notifications/unread-count', authR, (req, res) => {
  const count = db.prepare(
    'SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0'
  ).get(req.user.id).c
  res.json({ count })
})

// ── Serve built frontend in production ──
let _cachedIndexHtml = null
function readIndexHtml() {
  if (!_cachedIndexHtml) {
    _cachedIndexHtml = fs.readFileSync(path.join(__dirname, '..', 'dist', 'index.html'), 'utf8')
  }
  return _cachedIndexHtml
}

const BASE_URL = process.env.BASE_URL || 'https://www.hhoyu.com'

const OGG_COVER = `${BASE_URL}/og-cover.jpg`

const defaultOgTags = `
    <title>HHOYU\uFF5C牙科 AI 工作流平台</title>
    <meta name="description" content="AI 驱动的新一代牙科工作流平台，支持牙科内容生成、病例素材管理、DICOM/CBCT 影像工作流与医患沟通内容生产。" />
    <meta property="og:type" content="website" />
    <meta property="og:locale" content="zh_CN" />
    <meta property="og:url" content="${BASE_URL}/" />
    <meta property="og:site_name" content="HHOYU" />
    <meta property="og:title" content="HHOYU\uFF5C牙科 AI 工作流平台" />
    <meta property="og:description" content="AI 驱动的新一代牙科工作流平台，支持牙科内容生成、病例素材管理、DICOM/CBCT 影像工作流与医患沟通内容生产。" />
    <meta property="og:image" content="${OGG_COVER}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="HHOYU 牙科 AI 工作流平台" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="HHOYU\uFF5C牙科 AI 工作流平台" />
    <meta name="twitter:description" content="AI 驱动的新一代牙科工作流平台，支持牙科内容生成、病例素材管理、DICOM/CBCT 影像工作流与医患沟通内容生产。" />
    <meta name="twitter:image" content="${OGG_COVER}" />
    <meta name="keywords" content="HHOYU,牙科AI,牙科工作流,DICOM,CBCT,种植牙,口腔医疗,牙科内容生成,AI营销" />
    <link rel="canonical" href="${BASE_URL}/" />
    <link rel="icon" type="image/x-icon" href="${BASE_URL}/favicon.ico" />
    <link rel="icon" type="image/png" sizes="192x192" href="${BASE_URL}/icon-192.png" />
    <link rel="icon" type="image/png" sizes="512x512" href="${BASE_URL}/icon-512.png" />
    <link rel="apple-touch-icon" href="${BASE_URL}/apple-touch-icon.png" />`

// ── HTML entity encoding for OG meta safety (prevents attribute injection) ──
function escapeHtml(str) {
  return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;')
}

function renderHtml(title, ogMeta) {
  const html = readIndexHtml()
  // Replace <!--OG_META--> placeholder in index.html with full OG meta block
  const finalTitle = escapeHtml(title)
  const injected = ogMeta.replace(/<title>[^<]*<\/title>/, `<title>${finalTitle}</title>`)
  return html.replace('<!--OG_META-->', injected)
}

// ⚠ SHARE PIPELINE — DO NOT BREAK. Read .hoyu-skills/share-pipeline.md.
// This route must match by PATH and ignore the query string, so /post/:id and
// /post/:id?action=share both get injected OG. Keep og:url clean (no action),
// og:image absolute https, and the <!--OG_META--> placeholder intact.
// SSR for /post/:id — dynamic OG tags
app.get(/^\/post\/(\d+)\/?$/, (req, res) => {
  const postId = parseInt(req.params[0])
  if (isNaN(postId)) { res.send(renderHtml('HHOYU', defaultOgTags)); return }

  const p = db.prepare(
    "SELECT p.content, p.images, p.video_url, COALESCE(u.display_name, '已注销用户') as userName, COALESCE(u.username, 'deleted') as userHandle, u.avatar FROM posts p LEFT JOIN users u ON p.user_id = u.id WHERE p.id = ?"
  ).get(postId)

  if (!p) { res.send(renderHtml('HHOYU', defaultOgTags)); return }

  const content = (p.content || '').trim()
  const snippet = content
    ? escapeHtml(content.slice(0, 200))
    : '分享了一个帖子'
  const title = `${escapeHtml(p.userName)} 在 HHOYU 的帖子`

  let images = []
  try { images = JSON.parse(p.images || '[]') } catch {}
  const ogImage = images[0]
    ? `${BASE_URL}${images[0]}`
    : (p.avatar && !p.avatar.startsWith('data:'))
    ? `${BASE_URL}${p.avatar}`
    : OGG_COVER

  const ogMeta = `
    <meta property="og:site_name" content="HHOYU" />
    <meta property="og:locale" content="zh_CN" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${snippet}" />
    <meta property="og:type" content="article" />
    <meta property="og:url" content="${BASE_URL}/post/${postId}" />
    <meta property="og:image" content="${ogImage}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${snippet}" />
    <meta name="twitter:image" content="${ogImage}" />
  `

  res.send(renderHtml(title, ogMeta))
})

// ── Brotli pre-compressed static assets ──
const distDir = path.join(__dirname, '..', 'dist')
const mimeTypes = {
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
}
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next()
  const accept = req.headers['accept-encoding'] || ''
  if (!accept.includes('br')) return next()
  const originalPath = req.path
  const brPath = path.join(distDir, originalPath + '.br')
  if (!brPath.startsWith(distDir)) return next()
  try {
    if (fs.statSync(brPath).isFile()) {
      const ext = path.extname(originalPath).toLowerCase()
      const contentType = mimeTypes[ext] || 'application/octet-stream'
      res.setHeader('Content-Encoding', 'br')
      res.setHeader('Content-Type', contentType)
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      res.sendFile(brPath)
      return
    }
  } catch {}
  next()
})
// ── Download protection: require login for desktop client downloads ──
app.use('/downloads', authReq, express.static(path.join(__dirname, 'downloads')))

app.use(express.static(distDir, {
  index: false,
  setHeaders: (res, filePath) => {
    if (/\.(js|css|png|jpg|jpeg|webp|svg|ico|woff2|mp4|webm)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    }
  },
}))

// ── robots.txt ──
app.get('/robots.txt', (req, res) => {
  res.type('text/plain')
  res.send(`User-agent: *
Allow: /
Sitemap: ${BASE_URL}/sitemap.xml
`)
})

// ── sitemap.xml ──
app.get('/sitemap.xml', (req, res) => {
  res.type('application/xml')
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${BASE_URL}/</loc>
    <lastmod>${new Date().toISOString().split('T')[0]}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${BASE_URL}/explore</loc>
    <changefreq>daily</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${BASE_URL}/terms</loc>
    <changefreq>monthly</changefreq>
    <priority>0.3</priority>
  </url>
  <url>
    <loc>${BASE_URL}/privacy</loc>
    <changefreq>monthly</changefreq>
    <priority>0.3</priority>
  </url>
</urlset>`)
})

// ── SPA fallback — serve index.html with SSR OG tags for all non-API, non-static routes ──
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' })
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.send(renderHtml('HHOYU｜牙科 AI 工作流平台', defaultOgTags))
})

// ── Push Notification Subscriptions ──
app.post('/api/push/subscribe', authR, (req, res) => {
  const { subscription } = req.body
  if (!subscription?.endpoint) return res.status(400).json({ error: '无效的订阅信息' })
  db.prepare(
    'INSERT OR REPLACE INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)'
  ).run(req.user.id, subscription.endpoint, subscription.keys?.p256dh || '', subscription.keys?.auth || '')
  res.json({ success: true })
})

app.post('/api/push/unsubscribe', authR, (req, res) => {
  const { endpoint } = req.body
  if (!endpoint) return res.status(400).json({ error: '缺少 endpoint' })
  db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(req.user.id, endpoint)
  res.json({ success: true })
})

// ── Terms & Privacy pages (SSR, must come before catch-all) ──
const termsContent = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>用户服务协议 - HHOYU</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 800px; margin: 0 auto; padding: 24px 20px; color: #333; line-height: 1.8; }
  h1 { text-align: center; font-size: 24px; margin-bottom: 8px; }
  h2 { font-size: 18px; margin-top: 32px; border-bottom: 1px solid #eee; padding-bottom: 8px; }
  h3 { font-size: 15px; margin-top: 20px; }
  p, li { font-size: 14px; color: #555; }
  .updated { text-align: center; color: #999; font-size: 12px; margin-bottom: 24px; }
  ul { padding-left: 20px; }
  a { color: #3b82f6; text-decoration: none; }
</style>
</head>
<body>
<h1>HHOYU 用户服务协议</h1>
<p class="updated">更新日期：2025年1月1日 &nbsp;|&nbsp; 生效日期：2025年1月1日</p>

<h2>一、总则</h2>
<p>1.1 欢迎使用 HHOYU 社交平台（以下简称"本平台"）。本平台由 HHOYU 运营团队（以下简称"我们"）提供和维护。</p>
<p>1.2 本协议是您（以下简称"用户"）与我们之间关于使用本平台服务所订立的协议。在注册和使用本平台服务前，请您仔细阅读本协议的全部内容。</p>
<p>1.3 您通过注册、登录或以其他方式使用本平台服务，即表示您已充分阅读、理解并同意接受本协议的全部条款和条件。如果您不同意本协议的任何内容，请停止注册和使用本平台。</p>

<h2>二、用户注册与账号管理</h2>
<h3>2.1 注册条件</h3>
<p>（1）您承诺在注册时提供真实、准确、完整的个人身份信息，包括但不限于用户名、手机号码等，并承诺在信息变更时及时更新。</p>
<p>（2）根据《中华人民共和国网络安全法》及相关法律法规的规定，本平台要求用户在注册时完成手机号码验证，以确保账号与本人在用手机号码的绑定关系。未完成手机号码验证的用户将无法使用完整功能。</p>
<p>（3）您应当对以其用户账号进行的所有活动和事件承担法律责任。</p>
<h3>2.2 账号安全</h3>
<p>（1）您应妥善保管账号和密码，不得将账号提供给第三方使用。因账号密码泄露导致的损失由您自行承担。</p>
<p>（2）如发现账号被未经授权使用，请立即通知我们。</p>
<h3>2.3 账号注销</h3>
<p>您可以通过本平台提供的渠道申请注销账号。账号注销后，我们将依法删除或匿名化处理您的个人信息，法律法规另有规定的除外。</p>

<h2>三、用户行为规范</h2>
<h3>3.1 合法合规使用</h3>
<p>您在使用本平台服务过程中，必须遵守中华人民共和国相关法律法规，不得利用本平台从事违法违规活动，包括但不限于：</p>
<ul>
<li>反对宪法所确定的基本原则的；</li>
<li>危害国家安全，泄露国家秘密，颠覆国家政权，破坏国家统一的；</li>
<li>损害国家荣誉和利益的；</li>
<li>煽动民族仇恨、民族歧视，破坏民族团结的；</li>
<li>破坏国家宗教政策，宣扬邪教和封建迷信的；</li>
<li>散布谣言，扰乱社会秩序，破坏社会稳定的；</li>
<li>散布淫秽、色情、赌博、暴力、凶杀、恐怖或者教唆犯罪的；</li>
<li>侮辱或者诽谤他人，侵害他人合法权益的；</li>
<li>含有法律、行政法规禁止的其他内容的。</li>
</ul>
<h3>3.2 内容发布规则</h3>
<p>（1）您对在本平台发布的所有内容的真实性、合法性负责。</p>
<p>（2）禁止发布垃圾信息、广告信息、骚扰信息或其他影响用户体验的内容。</p>
<p>（3）禁止冒用他人身份或发布虚假信息。</p>
<p>（4）禁止发布侵犯他人知识产权、隐私权、名誉权等合法权益的内容。</p>

<h2>四、平台权利与义务</h2>
<h3>4.1 平台服务</h3>
<p>（1）我们将按照"现状"和"可用"状态提供本平台服务，不对此服务的及时性、安全性、准确性作出任何明示或默示的保证。</p>
<p>（2）我们有权根据业务发展和法律法规要求，调整、中断或终止部分或全部服务。</p>
<h3>4.2 内容管理</h3>
<p>（1）我们有权但无义务对用户发布的内容进行审核。如发现违法违规内容，我们有权采取删除、屏蔽、断开链接等处置措施。</p>
<p>（2）我们有权保存有关违法信息的记录，并根据法律法规要求向有关部门报告。</p>
<h3>4.3 账号处理</h3>
<p>对于违反本协议或相关法律法规的用户，我们有权采取警告、限制功能、暂停使用、封禁账号等措施。</p>

<h2>五、知识产权</h2>
<p>5.1 本平台的所有权、运作权和知识产权（包括但不限于界面设计、程序代码、文字、图片、音频、视频等）归我们或相关权利人所有。</p>
<p>5.2 用户在本平台发布的原创内容，其知识产权归用户或相关权利人所有。用户授予我们在全球范围内免费、非独家、可再许可的使用权。</p>
<p>5.3 未经授权，任何单位和个人不得对平台内容进行复制、修改、传播或用于商业用途。</p>

<h2>六、免责声明</h2>
<p>6.1 用户明确同意其使用本平台服务所存在的风险将完全由其自己承担。</p>
<p>6.2 对于因不可抗力（包括但不限于自然灾害、战争、政策变化、计算机病毒、黑客攻击等）造成的服务中断或数据损失，我们不承担责任。</p>
<p>6.3 我们对用户之间因使用本平台服务而产生的任何纠纷不承担责任。</p>

<h2>七、未成年人保护</h2>
<p>7.1 我们特别提示未满18周岁的未成年人应在法定监护人的监护和指导下阅读本协议并使用本平台服务。</p>
<p>7.2 未成年人使用本平台服务的行为即视为已获得法定监护人的认可。</p>

<h2>八、个人信息保护</h2>
<p>8.1 我们重视您的个人信息保护。有关个人信息收集、使用和保护的详细规则，请参阅我们的 <a href="/privacy">隐私政策</a>。</p>
<p>8.2 我们会采取合理的安全措施保护您的个人信息，防止信息的泄露、丢失或被盗用。</p>

<h2>九、协议修改</h2>
<p>9.1 我们有权根据法律法规变化和业务发展需要修改本协议。</p>
<p>9.2 修改后的协议将在本平台发布，并自发布之日起生效。</p>
<p>9.3 如您不同意修改后的协议，有权停止使用本平台服务。继续使用即视为同意接受修改后的协议。</p>

<h2>十、法律适用与争议解决</h2>
<p>10.1 本协议的订立、执行、解释和争议解决均适用中华人民共和国法律。</p>
<p>10.2 因本协议引起的或与本协议有关的任何争议，双方应友好协商解决；协商不成时，任何一方均可向有管辖权的人民法院提起诉讼。</p>

<h2>十一、联系方式</h2>
<p>如您对本协议有任何疑问或建议，请通过以下方式联系我们：</p>
<p>联系邮箱：support@hhoyu.com</p>
<p>工作时间：周一至周五 9:00-18:00</p>

</body>
</html>`

const privacyContent = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>隐私政策 - HHOYU</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 800px; margin: 0 auto; padding: 24px 20px; color: #333; line-height: 1.8; }
  h1 { text-align: center; font-size: 24px; margin-bottom: 8px; }
  h2 { font-size: 18px; margin-top: 32px; border-bottom: 1px solid #eee; padding-bottom: 8px; }
  h3 { font-size: 15px; margin-top: 20px; }
  p, li { font-size: 14px; color: #555; }
  .updated { text-align: center; color: #999; font-size: 12px; margin-bottom: 24px; }
  ul { padding-left: 20px; }
  a { color: #3b82f6; text-decoration: none; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px; }
  table th, table td { border: 1px solid #ddd; padding: 8px 12px; text-align: left; }
  table th { background: #f5f5f5; color: #333; font-weight: 600; }
</style>
</head>
<body>
<h1>HHOYU 隐私政策</h1>
<p class="updated">更新日期：2025年1月1日 &nbsp;|&nbsp; 生效日期：2025年1月1日</p>

<h2>引言</h2>
<p>HHOYU 社交平台（以下简称"我们"或"本平台"）深知个人信息对您的重要性，我们将按照法律法规的规定，保护您的个人信息安全。本隐私政策旨在向您说明我们如何收集、使用、存储和保护您的个人信息，以及您享有的相关权利。</p>
<p>在使用本平台服务前，请您仔细阅读并充分理解本隐私政策的全部内容。一旦您使用本平台服务，即表示您同意我们按照本隐私政策处理您的个人信息。</p>

<h2>一、我们收集的信息</h2>
<h3>1.1 您主动提供的信息</h3>
<table>
<tr><th>信息类型</th><th>具体内容</th><th>收集目的</th></tr>
<tr><td>注册信息</td><td>用户名、密码、手机号码、省份城市</td><td>创建账号、身份核验、区域服务</td></tr>
<tr><td>个人资料</td><td>显示名称、头像、个人简介</td><td>展示个人信息、用户识别</td></tr>
<tr><td>用户内容</td><td>发布的帖子、评论、点赞、转发内容</td><td>提供核心社交功能</td></tr>
<tr><td>交互信息</td><td>关注、私信、收藏、举报信息</td><td>提供社交互动功能</td></tr>
</table>
<h3>1.2 自动收集的信息</h3>
<table>
<tr><th>信息类型</th><th>具体内容</th><th>收集目的</th></tr>
<tr><td>设备信息</td><td>设备型号、操作系统、浏览器类型</td><td>优化服务体验、安全防护</td></tr>
<tr><td>日志信息</td><td>IP地址、访问时间、操作行为日志</td><td>安全审计、故障排查、合规要求</td></tr>
<tr><td>Cookie</td><td>会话标识、偏好设置</td><td>保持登录状态、提升用户体验</td></tr>
</table>

<h2>二、我们如何使用信息</h2>
<p>2.1 提供、维护和改进我们的服务。</p>
<p>2.2 根据法律法规要求和网络安全需要，进行用户身份核验。</p>
<p>2.3 发现和防止欺诈、滥用和非法行为，维护平台安全。</p>
<p>2.4 在法律法规要求或许可的范围内，配合司法机关和政府部门的合法要求。</p>
<p>2.5 经您明确同意的其他用途。</p>

<h2>三、信息的存储</h2>
<h3>3.1 存储地点</h3>
<p>我们在中华人民共和国境内收集和产生的个人信息将存储在中华人民共和国境内。</p>
<h3>3.2 存储期限</h3>
<p>您的个人信息将在账号有效期内持续存储。根据《中华人民共和国网络安全法》及相关法律法规的要求，用户操作日志等记录将至少保存六个月。账号注销后，我们将依法删除或匿名化处理您的个人信息（法律法规另有规定的除外）。</p>

<h2>四、信息安全</h2>
<p>4.1 我们采用符合行业标准的安全技术措施保护您的个人信息，包括但不限于加密传输（HTTPS）、数据加密存储、访问控制、防火墙等。</p>
<p>4.2 我们建立了个人信息保护管理制度，对员工进行信息安全培训，并定期进行安全评估。</p>
<p>4.3 在发生个人信息安全事件时，我们将按照法律法规的要求及时向您告知并向主管机关报告。</p>

<h2>五、信息共享、转让与披露</h2>
<h3>5.1 共享</h3>
<p>我们不会向第三方共享您的个人信息，但以下情况除外：</p>
<ul>
<li>获得您的明确同意或授权；</li>
<li>与我们的关联公司共享（关联公司同样遵守本隐私政策）；</li>
<li>根据法律法规要求、司法程序或政府机关的合法要求；</li>
<li>为保护我们或用户的合法权益免受损害。</li>
</ul>
<h3>5.2 转让</h3>
<p>我们不会将您的个人信息转让给任何公司、组织和个人，但以下情况除外：</p>
<ul>
<li>获得您的明确同意；</li>
<li>在涉及合并、收购或破产清算时，如涉及个人信息转让，我们会要求接收方继续受本隐私政策的约束。</li>
</ul>
<h3>5.3 公开披露</h3>
<p>我们仅会在以下情况下公开披露您的个人信息：</p>
<ul>
<li>获得您的明确同意；</li>
<li>根据法律法规要求、司法程序或政府机关的合法要求。</li>
</ul>

<h2>六、您的权利</h2>
<p>根据相关法律法规，您享有以下权利：</p>
<ul>
<li><strong>访问权</strong>：您可以查看您的个人资料和发布的内容。</li>
<li><strong>更正权</strong>：您可以修改或更新您的个人信息。</li>
<li><strong>删除权</strong>：在符合法律法规的情况下，您可以请求删除您的个人信息。</li>
<li><strong>撤回同意权</strong>：您可以随时撤回对个人信息收集和使用的同意。</li>
<li><strong>注销账号权</strong>：您可以申请注销账号。</li>
<li><strong>投诉举报权</strong>：您可以通过本政策提供的渠道进行投诉举报。</li>
</ul>

<h2>七、未成年人保护</h2>
<p>7.1 我们特别重视对未成年人个人信息的保护。如果您是未满14周岁的未成年人，在使用本平台服务前，请务必获得您的法定监护人的同意。</p>
<p>7.2 如果您是未成年人的法定监护人，当您对您所监护的未成年人的个人信息有相关疑问时，请通过本政策提供的联系方式与我们联系。</p>

<h2>八、Cookie 和类似技术</h2>
<p>8.1 本平台使用 Cookie 和类似技术来识别您的身份、记录您的偏好设置、保障服务安全。</p>
<p>8.2 您可以通过浏览器设置拒绝或管理 Cookie。但请注意，禁用 Cookie 可能会影响您正常使用本平台的部分功能。</p>

<h2>九、隐私政策的更新</h2>
<p>9.1 我们可能会根据法律法规变化或业务发展需要适时更新本隐私政策。</p>
<p>9.2 更新后的隐私政策将在本平台发布，重大变更将通过页面弹窗等方式提醒您。</p>
<p>9.3 如您在隐私政策更新后继续使用本平台服务，即表示您已充分阅读并同意受更新后的隐私政策约束。</p>

<h2>十、联系方式</h2>
<p>如果您对本隐私政策有任何疑问、意见或建议，或需要行使您的个人信息权利，请通过以下方式联系我们：</p>
<p>联系邮箱：support@hhoyu.com</p>
<p>地址：湖北省武汉市洪山区</p>
<p>工作时间：周一至周五 9:00-18:00</p>
<p>我们将在收到您请求后15个工作日内予以回复。</p>

</body>
</html>`

// Serve terms page
app.get('/terms', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=86400')
  res.send(termsContent)
})

// Serve privacy page
app.get('/privacy', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=86400')
  res.send(privacyContent)
})

// ── Global error handler (must be last) — catches multer errors, content-type errors, etc.
app.use((err, req, res, next) => {
  console.error('[Unhandled]', err.stack || err.message)

  // Map multer errors to user-friendly Chinese messages
  if (err.code === 'LIMIT_FILE_SIZE') {
    const field = err.field || '文件'
    const isChatMedia = field === 'media'
    const isDicomMedia = field === 'files'
    const maxMB = isDicomMedia ? 500 : isChatMedia ? 100 : field === 'video' ? 300 : 15
    const label = isDicomMedia ? 'DICOM 文件' : isChatMedia ? '私信附件' : field === 'video' ? '视频' : '图片'
    return res.status(413).json({ error: `${label}文件过大，超过服务器限制 ${maxMB}MB。请压缩后重试。` })
  }
  if (err.code === 'LIMIT_FILE_COUNT') {
    return res.status(400).json({ error: '上传文件数量超过限制' })
  }
  if (err.code === 'LIMIT_UNEXPECTED_FILE') {
    return res.status(400).json({ error: `不允许的上传字段: ${err.field}` })
  }

  if (res.headersSent) return next(err)
  res.status(err.status || 500).json({
    error: process.env.NODE_ENV === 'production'
      ? '服务器内部错误'
      : err.message || '服务器内部错误'
  })
})

// ── Start server ──
const PORT = process.env.PORT || 3000
server.headersTimeout = 10 * 60 * 1000
server.requestTimeout = 10 * 60 * 1000
server.timeout = 10 * 60 * 1000
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Server running on http://127.0.0.1:${PORT}`)
  console.log(`WebSocket server ready`)
  // ☆ 合规：删除内容留存180天，过期后清理正文、附件和审计日志
  const { cleanupOldLogs } = require('./audit')
  cleanupOldLogs(180)
  const auditCleanupTimer = setInterval(() => cleanupOldLogs(180), 24 * 60 * 60 * 1000)
  auditCleanupTimer.unref()

  // ☆ 可靠性：启动时修复 stuck 的视频生成任务
  // 服务重启后 setTimeout 丢失，status='generating' 永久卡住
  try {
    const stuck = db.prepare("UPDATE video_projects SET status = 'failed', updated_at = datetime('now','localtime') WHERE status = 'generating'").run()
    if (stuck.changes > 0) console.log(`[Video] 修复 ${stuck.changes} 个 stuck 的视频生成任务 → 'failed'`)
  } catch (e) {
    console.error('[Video] 修复 stuck 任务失败:', e.message)
  }
  if (process.env.NODE_ENV !== 'production') {
    console.log('Test accounts:')
    console.log(`  admin / ${process.env.ADMIN_PASSWORD || 'admin123'}     (管理员)`)
    console.log('  provincial1 / 123456 (省级推广员)')
    console.log('  city1 / 123456       (市级推广员)')
    console.log('  user1 / 123456       (普通用户)')
  }
})
