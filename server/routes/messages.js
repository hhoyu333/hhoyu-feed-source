// ── Messages & WebSocket Routes ──
const { authRequired, verifiedRequired } = require('../middleware')
const { contentFilter, containsSensitiveWords } = require('../contentFilter')
const auth = require('../auth')
const db = require('../db')
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const multer = require('multer')
const sharp = require('sharp')

let broadcastToUser = () => {}
const PRIVATE_MEDIA_DIR = path.join(__dirname, '..', 'private-uploads', 'messages')
const MAX_CHAT_IMAGE_BYTES = 10 * 1024 * 1024
const MAX_CHAT_VIDEO_BYTES = 100 * 1024 * 1024
if (!fs.existsSync(PRIVATE_MEDIA_DIR)) fs.mkdirSync(PRIVATE_MEDIA_DIR, { recursive: true })

const mediaUpload = multer({
  storage: multer.diskStorage({
    destination: PRIVATE_MEDIA_DIR,
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname) || (file.fieldname === 'poster' ? '.jpg' : '')
      cb(null, Date.now().toString(36) + '-' + crypto.randomBytes(8).toString('hex') + ext)
    },
  }),
  limits: { fileSize: MAX_CHAT_VIDEO_BYTES },
  fileFilter: (req, file, cb) => cb(null, file.fieldname === 'poster' ? /^image\//.test(file.mimetype) : /^(image|video)\//.test(file.mimetype)),
})

function cleanupFiles(files) {
  for (const file of files) {
    try { fs.unlinkSync(file.path) } catch {}
  }
}

function detectMediaType(filePath) {
  const fd = fs.openSync(filePath, 'r')
  const buffer = Buffer.alloc(16)
  const length = fs.readSync(fd, buffer, 0, buffer.length, 0)
  fs.closeSync(fd)
  const head = buffer.subarray(0, length)
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image'
  if (head.length >= 8 && head.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image'
  if (head.length >= 12 && head.slice(0, 4).toString('ascii') === 'RIFF' && head.slice(8, 12).toString('ascii') === 'WEBP') return 'image'
  if (head.length >= 12 && head.slice(4, 8).toString('ascii') === 'ftyp') return 'video'
  if (head.length >= 4 && head.slice(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'video'
  return null
}

function getMessage(messageId) {
  return db.prepare(`
    SELECT m.*, s.display_name as sender_name, s.username as sender_username, s.avatar as sender_avatar
    FROM messages m LEFT JOIN users s ON m.sender_id = s.id
    WHERE m.id = ?
  `).get(messageId)
}

// WebSocket state (shared with index.js via injection)
let wss = null
let clients = null

function handleWsMessage(ws, data) {
  const senderId = ws._userId
  const receiverId = Number(data.receiverId)
  const content = String(data.content).trim()

  if (!content) return
  if (content.length > 5000) {
    ws.send(JSON.stringify({ type: 'error', message: '内容不能超过 5000 个字符' }))
    return
  }
  if (receiverId === senderId) return
  const sender = db.prepare('SELECT role, phone, phone_verified_at FROM users WHERE id = ? AND is_active = 1').get(senderId)
  if (!sender || (sender.role !== 'admin' && (!sender.phone || !sender.phone_verified_at))) {
    ws.send(JSON.stringify({ type: 'error', message: '请先完成手机号验证后才能发送私信' }))
    return
  }
  if (containsSensitiveWords(content)) {
    ws.send(JSON.stringify({ type: 'error', message: '内容包含敏感词，请修改后重试' }))
    return
  }

  const receiver = db.prepare('SELECT id FROM users WHERE id = ? AND is_active = 1').get(receiverId)
  if (!receiver) {
    ws.send(JSON.stringify({ type: 'error', message: '用户不存在' }))
    return
  }

  const info = db.prepare(
    'INSERT INTO messages (sender_id, receiver_id, content) VALUES (?, ?, ?)'
  ).run(senderId, receiverId, content)

  const message = db.prepare(`
    SELECT m.*, s.display_name as sender_name, s.username as sender_username, s.avatar as sender_avatar
    FROM messages m LEFT JOIN users s ON m.sender_id = s.id
    WHERE m.id = ?
  `).get(info.lastInsertRowid)

  ws.send(JSON.stringify({ type: 'message_sent', message }))
  broadcastToUser(receiverId, { type: 'new_message', message })
}

function setupWebSocket(server) {
  const http = require('http')
  const { WebSocketServer } = require('ws')
  wss = new WebSocketServer({ server })
  clients = new Map()

  // Parse cookies from request headers
  function parseCookies(cookieHeader) {
    if (!cookieHeader) return {}
    return Object.fromEntries(cookieHeader.split(';').map(c => c.trim().split('=').map(decodeURIComponent)))
  }

  wss.on('connection', (ws, req) => {
    let authenticated = false
    const authTimeout = setTimeout(() => {
      if (!authenticated) { ws.close(4001, 'Authentication timeout') }
    }, 5000)

    // ⭐ S4 fix: try cookie-based auth from upgrade request first
    // (no need for client to send an auth message)
    const cookies = parseCookies(req.headers.cookie || '')
    const cookieToken = cookies.token
    if (cookieToken) {
      const decoded = auth.verifyToken(cookieToken)
      if (decoded) {
        clearTimeout(authTimeout)
        authenticated = true
        const userId = decoded.id
        ws._userId = userId
        if (!clients.has(userId)) clients.set(userId, new Set())
        clients.get(userId).add(ws)
        console.log(`WebSocket: user ${userId} connected via cookie (${clients.get(userId).size} connections)`)
      }
    }

    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(raw)
        // First message must be auth (fallback if cookie not available)
        if (!authenticated) {
          if (data.type === 'auth' && data.token) {
            const decoded = auth.verifyToken(data.token)
            if (!decoded) { ws.close(4002, 'Invalid token'); return }
            clearTimeout(authTimeout)
            authenticated = true
            const userId = decoded.id
            ws._userId = userId
            if (!clients.has(userId)) clients.set(userId, new Set())
            clients.get(userId).add(ws)
            console.log(`WebSocket: user ${userId} connected (${clients.get(userId).size} connections)`)
            return
          }
          ws.close(4001, 'Missing auth')
          return
        }
        // Subsequent messages: normal handling
        if (data.type === 'send_message' && data.receiverId && data.content) {
          handleWsMessage(ws, data)
        }
      } catch (e) {
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid message format' }))
      }
    })

    ws.on('close', () => {
      clearTimeout(authTimeout)
      const userId = ws._userId
      if (userId && clients.has(userId)) {
        const userClients = clients.get(userId)
        userClients.delete(ws)
        if (userClients.size === 0) clients.delete(userId)
      }
    })

    ws.on('error', () => {
      const uid = ws._userId
      if (uid && clients.has(uid)) {
        const userClients = clients.get(uid)
        userClients.delete(ws)
        if (userClients.size === 0) clients.delete(uid)
      }
    })
  })

  // Expose broadcast and clients for other modules
  broadcastToUser = function broadcastToUser(userId, data) {
    const userClients = clients.get(Number(userId))
    if (!userClients) return
    const payload = JSON.stringify(data)
    for (const ws of userClients) {
      if (ws.readyState === 1) ws.send(payload)
    }
  }
}

module.exports = function messagesRoutes(app, deps = {}) {
  // If WebSocket is already set up, use its broadcast
  if (deps.broadcastToUser) broadcastToUser = deps.broadcastToUser

  // List conversations
  app.get('/api/messages', authRequired, (req, res) => {
    const userId = req.user.id
    const conversations = db.prepare(`
      SELECT u.id, u.username, u.display_name, u.avatar,
        m.content as last_message, m.media_type as last_media_type, m.created_at as last_time, m.sender_id as last_sender,
        (SELECT COUNT(*) FROM messages WHERE receiver_id = ? AND sender_id = u.id AND is_read = 0) as unread
      FROM users u
      INNER JOIN (
        SELECT CASE WHEN sender_id = ? THEN receiver_id ELSE sender_id END as other_id,
               MAX(created_at) as max_time
        FROM messages
        WHERE sender_id = ? OR receiver_id = ?
        GROUP BY other_id
      ) latest ON u.id = latest.other_id
      LEFT JOIN messages m ON (
        (m.sender_id = ? AND m.receiver_id = u.id) OR
        (m.sender_id = u.id AND m.receiver_id = ?)
      ) AND m.created_at = latest.max_time
      WHERE u.is_active = 1
      GROUP BY u.id
      ORDER BY latest.max_time DESC
    `).all(userId, userId, userId, userId, userId, userId)

    res.json(conversations)
  })

  // Get chat history
  app.get('/api/messages/:userId', authRequired, (req, res) => {
    const myId = req.user.id
    const otherId = Number(req.params.userId)

    const messages = db.prepare(`
      SELECT m.*, s.display_name as sender_name, s.username as sender_username, s.avatar as sender_avatar
      FROM messages m
      LEFT JOIN users s ON m.sender_id = s.id
      WHERE (m.sender_id = ? AND m.receiver_id = ?)
         OR (m.sender_id = ? AND m.receiver_id = ?)
      ORDER BY m.created_at ASC
      LIMIT 100
    `).all(myId, otherId, otherId, myId)

    db.prepare('UPDATE messages SET is_read = 1 WHERE sender_id = ? AND receiver_id = ? AND is_read = 0')
      .run(otherId, myId)

    res.json(messages)
  })

  // Send message (REST fallback — now creates proper IM message)
  app.post('/api/messages', authRequired, verifiedRequired, contentFilter, (req, res) => {
    const { receiverId, content } = req.body
    if (!receiverId || !content || !content.trim()) return res.status(400).json({ error: '接收者和内容不能为空' })
    if (content.trim().length > 5000) return res.status(400).json({ error: '内容不能超过 5000 个字符' })
    if (Number(receiverId) === req.user.id) return res.status(400).json({ error: '不能给自己发消息' })

    const receiver = db.prepare('SELECT id FROM users WHERE id = ? AND is_active = 1').get(receiverId)
    if (!receiver) return res.status(404).json({ error: '用户不存在' })

    const bodyText = content.trim()

    // Find or create IM conversation for backward-compatibility
    let conv = db.prepare(`
      SELECT c.id FROM conversations c
      INNER JOIN conversation_members cm1 ON c.id = cm1.conversation_id AND cm1.user_id = ? AND cm1.left_at IS NULL
      INNER JOIN conversation_members cm2 ON c.id = cm2.conversation_id AND cm2.user_id = ? AND cm2.left_at IS NULL
      WHERE c.type = 'direct' LIMIT 1
    `).get(req.user.id, receiverId)

    const info = db.transaction(() => {
      if (!conv) {
        const convResult = db.prepare('INSERT INTO conversations (type, created_by_id) VALUES (?, ?)').run('direct', req.user.id)
        const convId = convResult.lastInsertRowid
        db.prepare('INSERT INTO conversation_members (conversation_id, user_id, role) VALUES (?, ?, ?)').run(convId, req.user.id, 'owner')
        db.prepare('INSERT INTO conversation_members (conversation_id, user_id, role) VALUES (?, ?, ?)').run(convId, receiverId, 'owner')
        conv = { id: convId }
      }

      const msgInfo = db.prepare(
        'INSERT INTO messages (conversation_id, sender_id, receiver_id, type, body, content, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(conv.id, req.user.id, receiverId, 'text', bodyText, bodyText, 'sent')

      db.prepare(`UPDATE conversations SET last_message_id = ?, last_message_at = datetime('now','localtime'), updated_at = datetime('now','localtime') WHERE id = ?`)
        .run(msgInfo.lastInsertRowid, conv.id)

      return msgInfo
    })()

    const message = db.prepare(`
      SELECT m.*, s.display_name as sender_name, s.username as sender_username, s.avatar as sender_avatar
      FROM messages m LEFT JOIN users s ON m.sender_id = s.id
      WHERE m.id = ?
    `).get(info.lastInsertRowid)

    broadcastToUser(receiverId, { type: 'message:new', message })

    res.json(message)
  })

  // Send protected image/video attachment. Files are never exposed through public /uploads.
  app.post('/api/messages/media', authRequired, verifiedRequired, mediaUpload.fields([
    { name: 'media', maxCount: 1 },
    { name: 'poster', maxCount: 1 },
  ]), async (req, res) => {
    const mediaFile = req.files?.media?.[0]
    const posterFile = req.files?.poster?.[0]
    const uploaded = Object.values(req.files || {}).flat()
    const receiverId = Number(req.body.receiverId)
    const content = String(req.body.content || '').trim()
    if (!mediaFile) {
      cleanupFiles(uploaded)
      return res.status(400).json({ error: '请选择要发送的图片或视频' })
    }
    if (!receiverId || receiverId === req.user.id) {
      cleanupFiles(uploaded)
      return res.status(400).json({ error: '接收者无效' })
    }
    if (content.length > 5000) {
      cleanupFiles(uploaded)
      return res.status(400).json({ error: '内容不能超过 5000 个字符' })
    }
    if (content && containsSensitiveWords(content)) {
      cleanupFiles(uploaded)
      return res.status(400).json({ error: '内容包含敏感词，请修改后重试' })
    }
    const receiver = db.prepare('SELECT id FROM users WHERE id = ? AND is_active = 1').get(receiverId)
    if (!receiver) {
      cleanupFiles(uploaded)
      return res.status(404).json({ error: '用户不存在' })
    }

    const mediaType = detectMediaType(mediaFile.path)
    if (!mediaType || (mediaType === 'image' && mediaFile.size > MAX_CHAT_IMAGE_BYTES) || (mediaType === 'video' && mediaFile.size > MAX_CHAT_VIDEO_BYTES)) {
      cleanupFiles(uploaded)
      return res.status(415).json({ error: '附件格式不支持或文件过大' })
    }

    let mediaPath = mediaFile.path
    let posterPath = ''
    try {
      if (mediaType === 'image') {
        mediaPath = mediaFile.path.replace(/\.[^.]+$/, '') + '.webp'
        await sharp(mediaFile.path).resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toFile(mediaPath)
        fs.unlinkSync(mediaFile.path)
      } else if (posterFile && detectMediaType(posterFile.path) === 'image') {
        posterPath = posterFile.path.replace(/\.[^.]+$/, '') + '.webp'
        await sharp(posterFile.path).resize(720, 720, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toFile(posterPath)
        fs.unlinkSync(posterFile.path)
      } else if (posterFile) {
        cleanupFiles([posterFile])
      }

      const mediaUrl = `/api/messages/media/${path.basename(mediaPath)}`
      const posterUrl = posterPath ? `/api/messages/media/${path.basename(posterPath)}` : ''

      // Find or create IM conversation
      let conv = db.prepare(`
        SELECT c.id FROM conversations c
        INNER JOIN conversation_members cm1 ON c.id = cm1.conversation_id AND cm1.user_id = ? AND cm1.left_at IS NULL
        INNER JOIN conversation_members cm2 ON c.id = cm2.conversation_id AND cm2.user_id = ? AND cm2.left_at IS NULL
        WHERE c.type = 'direct' LIMIT 1
      `).get(req.user.id, receiverId)

      const info = db.transaction(() => {
        if (!conv) {
          const convResult = db.prepare('INSERT INTO conversations (type, created_by_id) VALUES (?, ?)').run('direct', req.user.id)
          const convId = convResult.lastInsertRowid
          db.prepare('INSERT INTO conversation_members (conversation_id, user_id, role) VALUES (?, ?, ?)').run(convId, req.user.id, 'owner')
          db.prepare('INSERT INTO conversation_members (conversation_id, user_id, role) VALUES (?, ?, ?)').run(convId, receiverId, 'owner')
          conv = { id: convId }
        }

        const msgInfo = db.prepare(
          'INSERT INTO messages (conversation_id, sender_id, receiver_id, type, body, content, media_url, media_type, media_poster_url, payload, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(conv.id, req.user.id, receiverId, mediaType, content, content, mediaUrl, mediaType, posterUrl,
          JSON.stringify({ url: mediaUrl, thumbnailUrl: posterUrl, fileName: path.basename(mediaPath), fileType: mediaType === 'image' ? 'image/*' : 'video/*' }),
          'sent')

        db.prepare(`UPDATE conversations SET last_message_id = ?, last_message_at = datetime('now','localtime'), updated_at = datetime('now','localtime') WHERE id = ?`)
          .run(msgInfo.lastInsertRowid, conv.id)

        return msgInfo
      })()
      const message = getMessage(info.lastInsertRowid)
      broadcastToUser(receiverId, { type: 'message:new', message })
      res.json(message)
    } catch (error) {
      cleanupFiles([mediaFile, posterFile].filter(Boolean))
      if (mediaPath !== mediaFile.path) cleanupFiles([{ path: mediaPath }])
      if (posterPath) cleanupFiles([{ path: posterPath }])
      res.status(500).json({ error: '附件处理失败，请重试' })
    }
  })

  // Only participants in the message may fetch a private attachment.
  app.get('/api/messages/media/:filename', authRequired, (req, res) => {
    const filename = path.basename(req.params.filename)
    const resourceUrl = `/api/messages/media/${filename}`
    const allowed = db.prepare(
      `SELECT id FROM messages
       WHERE (media_url = ? OR media_poster_url = ?)
         AND (sender_id = ? OR receiver_id = ?)
       LIMIT 1`
    ).get(resourceUrl, resourceUrl, req.user.id, req.user.id)
    if (!allowed) return res.status(404).json({ error: '附件不存在' })
    res.sendFile(path.join(PRIVATE_MEDIA_DIR, filename))
  })

  // Mark messages as read
  app.put('/api/messages/read/:userId', authRequired, (req, res) => {
    db.prepare('UPDATE messages SET is_read = 1 WHERE sender_id = ? AND receiver_id = ? AND is_read = 0')
      .run(req.params.userId, req.user.id)
    res.json({ success: true })
  })

  // Get unread count
  app.get('/api/messages/unread/count', authRequired, (req, res) => {
    const count = db.prepare('SELECT COUNT(*) as count FROM messages WHERE receiver_id = ? AND is_read = 0 AND sender_id != ?').get(req.user.id, req.user.id).count
    res.json({ count })
  })
}

module.exports.setupWebSocket = setupWebSocket
module.exports.getBroadcast = () => broadcastToUser
