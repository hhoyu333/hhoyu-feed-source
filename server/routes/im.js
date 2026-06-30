// ── HHOYU IM System ──
// Built on top of existing WebSocket (ws) infrastructure.
// Provides: conversations, typed messages, read receipts, revocation,
// case card messages, privacy modes, room-based broadcasting.

const { authRequired, verifiedRequired } = require('../middleware')
const { contentFilter, containsSensitiveWords } = require('../contentFilter')
const auth = require('../auth')
const db = require('../db')
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const multer = require('multer')
const sharp = require('sharp')

const IM_MEDIA_DIR = path.join(__dirname, '..', 'private-uploads', 'im')
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const MAX_IM_ATTACHMENT_BYTES = Number(process.env.IM_ATTACHMENT_MAX_BYTES || 300 * 1024 * 1024)
const STL_MIME_TYPES = new Set(['model/stl', 'application/sla', 'application/vnd.ms-pki.stl', 'application/octet-stream'])
if (!fs.existsSync(IM_MEDIA_DIR)) fs.mkdirSync(IM_MEDIA_DIR, { recursive: true })

function isImageUpload(file) {
  return /^image\//.test(file?.mimetype || '')
}

function isVideoUpload(file) {
  return /^video\//.test(file?.mimetype || '')
}

function isStlUpload(file) {
  const ext = path.extname(file?.originalname || '').toLowerCase()
  return ext === '.stl' && STL_MIME_TYPES.has(file?.mimetype || 'application/octet-stream')
}

function isGenericFileUpload(file) {
  const ext = path.extname(file?.originalname || '').toLowerCase()
  return ['.pdf', '.zip', '.txt', '.doc', '.docx', '.xls', '.xlsx'].includes(ext)
}

// ── Shared state ──
let broadcastToUser = () => {}
let wsClients = new Map() // userId → Set<WebSocket>
let wsConversationRooms = new Map() // conversationId → Set<WebSocket>

// ── Helpers ──
function getUser(userId) {
  return db.prepare('SELECT id, username, display_name, avatar, role FROM users WHERE id = ? AND is_active = 1').get(userId)
}

function isConversationMember(conversationId, userId) {
  return !!db.prepare(
    'SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL'
  ).get(conversationId, userId)
}

function getConversationReceiverId(conversationId, senderId) {
  const peer = db.prepare(`
    SELECT user_id FROM conversation_members
    WHERE conversation_id = ? AND user_id != ? AND left_at IS NULL
    ORDER BY user_id ASC LIMIT 1
  `).get(conversationId, senderId)
  return peer?.user_id || senderId
}

function canAccessImMedia(filename, userId) {
  const pattern = `%/api/im/media/${filename}%`
  return !!db.prepare(`
    SELECT 1
    FROM messages m
    INNER JOIN conversation_members cm
      ON cm.conversation_id = m.conversation_id
      AND cm.user_id = ?
      AND cm.left_at IS NULL
    WHERE m.deleted_at IS NULL
      AND m.payload LIKE ?
    LIMIT 1
  `).get(userId, pattern)
}

// Blacklist helpers
function isBlocked(userId, otherUserId) {
  return !!db.prepare('SELECT 1 FROM blacklist WHERE user_id = ? AND blocked_user_id = ?').get(userId, otherUserId)
}

function isBlockedByConversationMember(conversationId, userId) {
  const members = db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ? AND left_at IS NULL').all(conversationId, userId)
  for (const m of members) {
    if (!!db.prepare('SELECT 1 FROM blacklist WHERE user_id = ? AND blocked_user_id = ?').get(m.user_id, userId)) return true
  }
  return false
}

function getMessage(messageId) {
  const message = db.prepare(`
    SELECT m.*, s.display_name as sender_name, s.username as sender_username, s.avatar as sender_avatar
    FROM messages m LEFT JOIN users s ON m.sender_id = s.id
    WHERE m.id = ?
  `).get(messageId)
  if (message && typeof message.payload === 'string') {
    try { message.payload = JSON.parse(message.payload || '{}') } catch { message.payload = {} }
  }
  return message
}

function broadcastToConversation(conversationId, data, excludeUserId = null) {
  const room = wsConversationRooms.get(conversationId)
  if (!room) return
  const payload = JSON.stringify(data)
  for (const ws of room) {
    if (ws.readyState === 1 && ws._userId !== excludeUserId) {
      ws.send(payload)
    }
  }
}

// ── WebSocket message routing ──
function handleWsMessage(ws, data) {
  const userId = ws._userId
  if (!userId) return

  switch (data.type) {
    case 'join_conversation': {
      const convId = Number(data.conversationId)
      if (!isConversationMember(convId, userId)) {
        ws.send(JSON.stringify({ type: 'error', message: '无权访问该会话' }))
        return
      }
      if (!wsConversationRooms.has(convId)) wsConversationRooms.set(convId, new Set())
      wsConversationRooms.get(convId).add(ws)
      ws._conversationId = convId
      ws.send(JSON.stringify({ type: 'joined_conversation', conversationId: convId }))
      return
    }
    case 'leave_conversation': {
      const convId = ws._conversationId
      if (convId && wsConversationRooms.has(convId)) {
        wsConversationRooms.get(convId).delete(ws)
      }
      ws._conversationId = null
      return
    }
    case 'message_send': {
      handleSendMessage(ws, data)
      return
    }
    case 'message_read': {
      handleMarkRead(ws, data)
      return
    }
    case 'typing_start': {
      if (ws._conversationId) {
        broadcastToConversation(ws._conversationId, {
          type: 'typing:start', userId, conversationId: ws._conversationId
        }, userId)
      }
      return
    }
    case 'typing_stop': {
      if (ws._conversationId) {
        broadcastToConversation(ws._conversationId, {
          type: 'typing:stop', userId, conversationId: ws._conversationId
        }, userId)
      }
      return
    }
    default: {
      ws.send(JSON.stringify({ type: 'error', message: `Unknown event: ${data.type}` }))
    }
  }
}

function handleSendMessage(ws, data) {
  const senderId = ws._userId
  // data.type is the WS event name ('message_send'), NOT the message content type.
  // Default to 'text' for WS-sent messages (frontend sends only text via WS right now).
  const conversationId = data.conversationId
  const type = 'text'
  const body = data.body || ''
  const payload = data.payload
  const clientMessageId = data.clientMessageId
  const replyToMessageId = data.replyToMessageId

  if (!conversationId || !type) {
    ws.send(JSON.stringify({ type: 'error', message: '缺少必要参数' }))
    return
  }
  if (!isConversationMember(conversationId, senderId)) {
    ws.send(JSON.stringify({ type: 'error', message: '无权在此会话发送消息' }))
    return
  }

  // Blacklist check: if any member has blocked the sender, reject
  if (isBlockedByConversationMember(conversationId, senderId)) {
    ws.send(JSON.stringify({ type: 'error', message: '对方已将你拉黑，无法发送消息' }))
    return
  }

  // Deduplicate by clientMessageId
  if (clientMessageId) {
    const existing = db.prepare('SELECT id FROM messages WHERE client_message_id = ?').get(clientMessageId)
    if (existing) {
      ws.send(JSON.stringify({ type: 'message_ack', clientMessageId, messageId: existing.id, status: 'sent' }))
      return
    }
  }

  const body_ = String(type === 'text' ? body : '').trim()
  const payload_ = payload ? JSON.stringify(payload) : '{}'

  if (type === 'text') {
    if (!body_) return
    if (body_.length > 5000) {
      ws.send(JSON.stringify({ type: 'error', message: '消息过长' }))
      return
    }
    if (containsSensitiveWords(body_)) {
      ws.send(JSON.stringify({ type: 'error', message: '内容包含敏感词' }))
      return
    }
  }

  const info = db.prepare(`
    INSERT INTO messages (conversation_id, sender_id, receiver_id, type, body, payload, client_message_id, reply_to_message_id, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sent')
  `).run(conversationId, senderId, getConversationReceiverId(conversationId, senderId), type, body_, payload_, clientMessageId, replyToMessageId || null)

  const message = getMessage(info.lastInsertRowid)

  // Update conversation last_message
  db.prepare(`UPDATE conversations SET last_message_id = ?, last_message_at = ?, updated_at = datetime('now','localtime') WHERE id = ?`)
    .run(message.id, message.created_at, conversationId)

  // Ack to sender
  ws.send(JSON.stringify({ type: 'message_ack', clientMessageId, messageId: message.id, status: 'sent' }))

  // Broadcast to room (excluding sender)
  broadcastToConversation(conversationId, { type: 'message:new', message }, senderId)

  // Also notify via user-level broadcast (for users not in the room)
  const members = db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ? AND left_at IS NULL')
    .all(conversationId, senderId)
  for (const m of members) {
    broadcastToUser(m.user_id, { type: 'message:new', message })
  }
}

function handleMarkRead(ws, data) {
  const userId = ws._userId
  const { conversationId, messageId } = data
  if (!conversationId) return

  // Update member's last read
  db.prepare(`UPDATE conversation_members SET last_read_message_id = MAX(last_read_message_id, ?), last_read_at = datetime('now','localtime')
    WHERE conversation_id = ? AND user_id = ?`).run(messageId || 0, conversationId, userId)

  // Mark all messages as delivered
  db.prepare(`INSERT OR IGNORE INTO message_receipts (message_id, user_id, delivered_at)
    SELECT m.id, ?, datetime('now','localtime') FROM messages m
    WHERE m.conversation_id = ? AND m.sender_id != ?
      AND m.id NOT IN (SELECT message_id FROM message_receipts WHERE user_id = ?)`).run(userId, conversationId, userId, userId)

  // Mark messages up to messageId as read
  if (messageId) {
    db.prepare(`UPDATE message_receipts SET read_at = datetime('now','localtime')
      WHERE message_id <= ? AND user_id = ? AND read_at IS NULL`).run(messageId, userId)
  }

  // Notify senders
  broadcastToConversation(conversationId, { type: 'message:read', userId, conversationId, messageId })
}

// ── REST API Routes ──
function setupRoutes(app) {
  // List conversations for current user
  app.get('/api/im/conversations', authRequired, (req, res) => {
    const userId = req.user.id
    const conversations = db.prepare(`
      SELECT c.*,
        cm.muted, cm.pinned, cm.last_read_message_id,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.id > COALESCE(cm.last_read_message_id, 0) AND m.sender_id != ? AND m.deleted_at IS NULL) as unread
      FROM conversations c
      INNER JOIN conversation_members cm ON c.id = cm.conversation_id AND cm.user_id = ?
      WHERE cm.left_at IS NULL
      ORDER BY COALESCE(cm.pinned, 0) DESC, c.updated_at DESC
    `).all(userId, userId)

    // Attach last message and other user info for direct chats
    const enriched = conversations.map(c => {
      const lastMsg = c.last_message_id ? getMessage(c.last_message_id) : null
      const other = c.type === 'direct' ? db.prepare(`
        SELECT u.id, u.username, u.display_name, u.avatar
        FROM conversation_members cm JOIN users u ON cm.user_id = u.id
        WHERE cm.conversation_id = ? AND cm.user_id != ? AND cm.left_at IS NULL
        LIMIT 1
      `).get(c.id, userId) : null
      return { ...c, lastMessage: lastMsg, otherUser: other }
    })

    res.json(enriched)
  })

  // Get or create direct conversation
  app.post('/api/im/conversations', authRequired, (req, res) => {
    const userId = req.user.id
    const { otherUserId } = req.body
    if (!otherUserId || otherUserId === userId) return res.status(400).json({ error: '无效的对方用户ID' })

    const other = getUser(otherUserId)
    if (!other) return res.status(404).json({ error: '用户不存在' })

    // Blacklist check
    if (isBlocked(userId, otherUserId)) return res.status(403).json({ error: '你已拉黑该用户' })
    if (isBlocked(otherUserId, userId)) return res.status(403).json({ error: '对方已将你拉黑' })

    // Find existing direct conversation
    const existing = db.prepare(`
      SELECT c.id FROM conversations c
      INNER JOIN conversation_members cm1 ON c.id = cm1.conversation_id AND cm1.user_id = ? AND cm1.left_at IS NULL
      INNER JOIN conversation_members cm2 ON c.id = cm2.conversation_id AND cm2.user_id = ? AND cm2.left_at IS NULL
      WHERE c.type = 'direct'
      LIMIT 1
    `).get(userId, otherUserId)

    if (existing) return res.json({ id: existing.id, otherUser: other })

    // Create new
    const conv = db.prepare('INSERT INTO conversations (type, created_by_id) VALUES (?, ?)').run('direct', userId)
    const convId = conv.lastInsertRowid
    db.prepare('INSERT INTO conversation_members (conversation_id, user_id, role) VALUES (?, ?, ?)').run(convId, userId, 'owner')
    db.prepare('INSERT INTO conversation_members (conversation_id, user_id, role) VALUES (?, ?, ?)').run(convId, otherUserId, 'owner')

    res.status(201).json({ id: convId, otherUser: other })
  })

  // Get messages (paginated)
  app.get('/api/im/conversations/:id/messages', authRequired, (req, res) => {
    const userId = req.user.id
    const convId = Number(req.params.id)
    if (!isConversationMember(convId, userId)) return res.status(403).json({ error: '无权访问' })

    const before = req.query.before ? Number(req.query.before) : Infinity
    const limit = Math.min(Number(req.query.limit) || 50, 100)

    const messages = db.prepare(`
      SELECT m.*, s.display_name as sender_name, s.username as sender_username, s.avatar as sender_avatar
      FROM messages m LEFT JOIN users s ON m.sender_id = s.id
      WHERE m.conversation_id = ? AND m.id < ? AND m.deleted_at IS NULL
      ORDER BY m.id DESC LIMIT ?
    `).all(convId, before, limit)

    // Mark as delivered for messages sent TO me
    db.prepare(`INSERT OR IGNORE INTO message_receipts (message_id, user_id, delivered_at)
      SELECT m.id, ?, datetime('now','localtime') FROM messages m
      WHERE m.conversation_id = ? AND m.sender_id != ? AND m.id < ?
        AND m.id NOT IN (SELECT message_id FROM message_receipts WHERE user_id = ?)`)
      .run(userId, convId, userId, before, userId)

    res.json(messages.reverse().map(message => {
      if (message && typeof message.payload === 'string') {
        try { message.payload = JSON.parse(message.payload || '{}') } catch { message.payload = {} }
      }
      return message
    }))
  })

  // Send typed message (REST fallback)
  app.post('/api/im/conversations/:id/messages', authRequired, verifiedRequired, contentFilter, (req, res) => {
    const userId = req.user.id
    const convId = Number(req.params.id)
    const { body, payload, clientMessageId, replyToMessageId } = req.body
    const type = req.body.type || 'text'
    const bodyText = String(body || '').trim()
    const payloadText = payload ? JSON.stringify(payload) : '{}'

    if (!isConversationMember(convId, userId)) return res.status(403).json({ error: '无权发送' })
    // Blacklist check
    if (isBlockedByConversationMember(convId, userId)) return res.status(403).json({ error: '对方已将你拉黑，无法发送消息' })
    if (bodyText.length > 5000) return res.status(400).json({ error: '消息过长' })
    if (type === 'text') {
      if (!bodyText) return res.status(400).json({ error: '内容不能为空' })
      if (containsSensitiveWords(bodyText)) return res.status(400).json({ error: '内容包含敏感词' })
    }
    if (['image', 'video', 'file', 'material_asset', 'imaging_case_card'].includes(type) && !payload?.url && type !== 'imaging_case_card') {
      return res.status(400).json({ error: '缺少附件地址' })
    }

    // Dedup
    if (clientMessageId) {
      const existing = db.prepare('SELECT id, status FROM messages WHERE client_message_id = ?').get(clientMessageId)
      if (existing) return res.json({ id: existing.id, status: existing.status })
    }

    const info = db.prepare(`
      INSERT INTO messages (conversation_id, sender_id, receiver_id, type, body, payload, client_message_id, reply_to_message_id, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sent')
    `).run(convId, userId, getConversationReceiverId(convId, userId), type, bodyText, payloadText, clientMessageId, replyToMessageId || null)

    const message = getMessage(info.lastInsertRowid)

    db.prepare(`UPDATE conversations SET last_message_id = ?, last_message_at = ?, updated_at = datetime('now','localtime') WHERE id = ?`)
      .run(message.id, message.created_at, convId)

    broadcastToConversation(convId, { type: 'message:new', message }, userId)

    // Notify offline members
    const members = db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ? AND left_at IS NULL')
      .all(convId, userId)
    for (const m of members) broadcastToUser(m.user_id, { type: 'message:new', message })

    res.status(201).json(message)
  })

  // Mark conversation as read
  app.post('/api/im/conversations/:id/read', authRequired, (req, res) => {
    const userId = req.user.id
    const convId = Number(req.params.id)
    const { messageId } = req.body
    if (!isConversationMember(convId, userId)) return res.status(403).json({ error: '无权' })

    db.prepare(`UPDATE conversation_members SET last_read_message_id = MAX(last_read_message_id, ?), last_read_at = datetime('now','localtime')
      WHERE conversation_id = ? AND user_id = ?`).run(messageId || 0, convId, userId)

    // Mark receipts
    db.prepare(`INSERT OR IGNORE INTO message_receipts (message_id, user_id, delivered_at)
      SELECT m.id, ?, datetime('now','localtime') FROM messages m
      WHERE m.conversation_id = ? AND m.sender_id != ? AND m.id <= ?
        AND m.id NOT IN (SELECT message_id FROM message_receipts WHERE user_id = ?)`)
      .run(userId, convId, userId, messageId, userId)

    if (messageId) {
      db.prepare(`UPDATE message_receipts SET read_at = datetime('now','localtime')
        WHERE message_id <= ? AND user_id = ? AND read_at IS NULL`).run(messageId, userId)
    }

    // Also update legacy is_read flag for sidebar unread badge compatibility
    db.prepare('UPDATE messages SET is_read = 1 WHERE conversation_id = ? AND receiver_id = ? AND is_read = 0')
      .run(convId, userId)

    res.json({ success: true })
  })

  // Revoke message
  app.post('/api/im/messages/:id/revoke', authRequired, (req, res) => {
    const userId = req.user.id
    const msgId = Number(req.params.id)

    const msg = db.prepare('SELECT * FROM messages WHERE id = ? AND sender_id = ? AND deleted_at IS NULL').get(msgId, userId)
    if (!msg) return res.status(404).json({ error: '消息不存在或无权撤回' })

    const elapsed = (Date.now() - new Date(msg.created_at + '+08:00').getTime()) / 1000 / 60
    if (elapsed > 5) return res.status(400).json({ error: '超过5分钟，无法撤回' })

    db.prepare(`UPDATE messages SET status = 'revoked', revoked_at = datetime('now','localtime'), body = '', payload = '{}' WHERE id = ?`).run(msgId)

    const updated = getMessage(msgId)
    broadcastToConversation(msg.conversation_id, { type: 'message:revoked', message: updated })
    res.json(updated)
  })

  // Delete message (soft delete, own view only)
  app.delete('/api/im/messages/:id', authRequired, (req, res) => {
    const userId = req.user.id
    const msgId = Number(req.params.id)
    const msg = db.prepare('SELECT * FROM messages WHERE id = ? AND sender_id = ?').get(msgId, userId)
    if (!msg) return res.status(404).json({ error: '消息不存在' })

    db.prepare('UPDATE messages SET deleted_at = datetime(\'now\',\'localtime\') WHERE id = ?').run(msgId)
    res.json({ success: true })
  })

  // Toggle mute
  app.post('/api/im/conversations/:id/mute', authRequired, (req, res) => {
    const userId = req.user.id
    const convId = Number(req.params.id)
    const row = db.prepare('SELECT muted FROM conversation_members WHERE conversation_id = ? AND user_id = ?').get(convId, userId)
    if (!row) return res.status(404).json({ error: 'Not a member' })
    db.prepare('UPDATE conversation_members SET muted = ? WHERE conversation_id = ? AND user_id = ?').run(row.muted ? 0 : 1, convId, userId)
    res.json({ muted: !row.muted })
  })

  // Toggle pin
  app.post('/api/im/conversations/:id/pin', authRequired, (req, res) => {
    const userId = req.user.id
    const convId = Number(req.params.id)
    const row = db.prepare('SELECT pinned FROM conversation_members WHERE conversation_id = ? AND user_id = ?').get(convId, userId)
    if (!row) return res.status(404).json({ error: 'Not a member' })
    db.prepare('UPDATE conversation_members SET pinned = ? WHERE conversation_id = ? AND user_id = ?').run(row.pinned ? 0 : 1, convId, userId)
    res.json({ pinned: !row.pinned })
  })

  // Leave/delete conversation
  app.post('/api/im/conversations/:id/leave', authRequired, (req, res) => {
    const userId = req.user.id
    const convId = Number(req.params.id)
    const row = db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL').get(convId, userId)
    if (!row) return res.status(404).json({ error: '不在该会话中' })
    db.prepare('UPDATE conversation_members SET left_at = datetime(\'now\',\'localtime\') WHERE conversation_id = ? AND user_id = ?').run(convId, userId)
    res.json({ success: true })
  })

  // Delete conversation + all messages for current user (leave + hide all messages)
  app.post('/api/im/conversations/:id/delete-all', authRequired, (req, res) => {
    const userId = req.user.id
    const convId = Number(req.params.id)
    const row = db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?').get(convId, userId)
    if (!row) return res.status(404).json({ error: '不在该会话中' })
    const otherSide = db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ? AND left_at IS NULL LIMIT 1').get(convId, userId)
    db.transaction(() => {
      // Only delete messages sent BY this user (own messages only)
      db.prepare('UPDATE messages SET deleted_at = datetime(\'now\',\'localtime\') WHERE conversation_id = ? AND sender_id = ?').run(convId, userId)
      // Leave the conversation
      db.prepare('UPDATE conversation_members SET left_at = datetime(\'now\',\'localtime\') WHERE conversation_id = ? AND user_id = ?').run(convId, userId)
    })()
    res.json({ success: true, otherUserId: otherSide?.user_id || null })
  })

  // Upload IM attachment. Images are compressed; videos, STL and selected document files are kept as protected binary attachments.
  const mediaUpload = multer({
    storage: multer.diskStorage({
      destination: IM_MEDIA_DIR,
      filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase()
        cb(null, Date.now().toString(36) + '-' + crypto.randomBytes(8).toString('hex') + ext)
      },
    }),
    limits: { fileSize: MAX_IM_ATTACHMENT_BYTES },
    fileFilter: (req, file, cb) => {
      if (isImageUpload(file) || isVideoUpload(file) || isStlUpload(file) || isGenericFileUpload(file)) return cb(null, true)
      cb(new Error('私信附件仅支持图片、视频、STL 和常见文档文件'))
    },
  })

  app.post('/api/im/upload', authRequired, verifiedRequired, mediaUpload.single('file'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: '请选择文件' })
    if (!isImageUpload(req.file)) {
      const filename = path.basename(req.file.filename)
      return res.json({
        url: `/api/im/media/${filename}`,
        filename,
        fileName: req.file.originalname,
        fileType: isStlUpload(req.file) ? 'model/stl' : (req.file.mimetype || 'application/octet-stream'),
        sizeBytes: req.file.size,
      })
    }
    try {
      const outPath = req.file.path.replace(/\.[^.]+$/, '') + '.webp'
      await sharp(req.file.path).resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toFile(outPath)
      fs.unlinkSync(req.file.path)
      const filename = path.basename(outPath)
      res.json({ url: `/api/im/media/${filename}`, thumbnailUrl: `/api/im/media/${filename}`, filename, fileName: req.file.originalname, fileType: 'image/webp', sizeBytes: req.file.size })
    } catch (e) {
      try { fs.unlinkSync(req.file.path) } catch {}
      res.status(500).json({ error: '处理失败' })
    }
  })

  // Serve IM media (only conversation members)
  app.get('/api/im/media/:filename', authRequired, (req, res) => {
    const filename = path.basename(req.params.filename)
    const filepath = path.join(IM_MEDIA_DIR, filename)
    if (!fs.existsSync(filepath)) return res.status(404).json({ error: '文件不存在' })
    if (!canAccessImMedia(filename, req.user.id)) return res.status(403).json({ error: '无权访问该私信附件' })
    res.sendFile(filepath)
  })

  // Unread count
  app.get('/api/im/unread', authRequired, (req, res) => {
    const userId = req.user.id
    const rows = db.prepare(`
      SELECT c.id as conversation_id,
        COUNT(m.id) as count
      FROM conversations c
      INNER JOIN conversation_members cm ON c.id = cm.conversation_id AND cm.user_id = ?
      INNER JOIN messages m ON m.conversation_id = c.id
      WHERE cm.left_at IS NULL AND m.deleted_at IS NULL AND m.sender_id != ?
        AND m.id > COALESCE(cm.last_read_message_id, 0)
      GROUP BY c.id
    `).all(userId, userId)

    const total = rows.reduce((s, r) => s + r.count, 0)
    res.json({ total, conversations: rows })
  })

  // ── Blacklist API ──
  // List blocked users
  app.get('/api/im/blacklist', authRequired, (req, res) => {
    const userId = req.user.id
    const rows = db.prepare(`
      SELECT b.id, b.blocked_user_id, b.created_at,
        u.username, u.display_name, u.avatar
      FROM blacklist b JOIN users u ON b.blocked_user_id = u.id
      WHERE b.user_id = ?
      ORDER BY b.created_at DESC
    `).all(userId)
    res.json(rows)
  })

  // Block a user
  app.post('/api/im/block', authRequired, (req, res) => {
    const userId = req.user.id
    const { blockedUserId } = req.body
    if (!blockedUserId || blockedUserId === userId) return res.status(400).json({ error: '无效的用户' })
    try {
      db.prepare('INSERT OR IGNORE INTO blacklist (user_id, blocked_user_id) VALUES (?, ?)').run(userId, blockedUserId)
      // Leave conversation rooms with this user (force leave)
      const convs = db.prepare(`
        SELECT c.id FROM conversations c
        INNER JOIN conversation_members cm1 ON c.id = cm1.conversation_id AND cm1.user_id = ? AND cm1.left_at IS NULL
        INNER JOIN conversation_members cm2 ON c.id = cm2.conversation_id AND cm2.user_id = ? AND cm2.left_at IS NULL
        WHERE c.type = 'direct'
      `).all(userId, blockedUserId)
      for (const conv of convs) {
        // Soft-leave the conversation
        db.prepare('UPDATE conversation_members SET left_at = datetime(\'now\',\'localtime\') WHERE conversation_id = ? AND user_id = ?')
          .run(conv.id, userId)
      }
      res.json({ success: true })
    } catch (e) {
      res.status(500).json({ error: '拉黑失败' })
    }
  })

  // Unblock a user
  app.post('/api/im/unblock', authRequired, (req, res) => {
    const userId = req.user.id
    const { blockedUserId } = req.body
    if (!blockedUserId) return res.status(400).json({ error: '无效的用户' })
    try {
      db.prepare('DELETE FROM blacklist WHERE user_id = ? AND blocked_user_id = ?').run(userId, blockedUserId)
      // Rejoin the conversation (revert soft-leave from block)
      db.prepare(`
        UPDATE conversation_members SET left_at = NULL
        WHERE user_id = ? AND conversation_id IN (
          SELECT c.id FROM conversations c
          WHERE c.type = 'direct'
          AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id = c.id AND user_id = ?)
          AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id = c.id AND user_id = ?)
        )
      `).run(userId, userId, blockedUserId)
      res.json({ success: true })
    } catch {
      res.status(500).json({ error: '解除拉黑失败' })
    }
  })

  console.log('[IM] API routes registered')

  // ── Send Imaging Case Card ──
  app.post('/api/im/send-imaging-case', authRequired, async (req, res) => {
    return res.status(410).json({
      error: '医学影像直发私信接口已停用。请先将沟通截图或 STL 保存到素材库，再由用户从素材库选择发送。',
    })

    const userId = req.user.id
    const {
      conversationId,
      privacyMode,
      patientAlias,
      title,
      coverUrl,
      images,
      measurements,
      nerveCanals,
      metadata,
      patientInfo,
      studyDate,
      modality,
    } = req.body

    if (!conversationId || !title) return res.status(400).json({ error: '缺少必要参数' })
    if (!isConversationMember(conversationId, userId)) return res.status(403).json({ error: '无权在此会话发送' })

    const mode = privacyMode || 'anonymous'
    if (!['anonymous', 'alias', 'full'].includes(mode)) return res.status(400).json({ error: '无效的隐私模式' })

    // Build patient snapshot based on privacy mode
    let patientSnapshot = null
    if (mode === 'full' && patientInfo) {
      patientSnapshot = patientInfo
    } else if (mode === 'alias' && patientAlias) {
      patientSnapshot = { alias: patientAlias, sex: patientInfo?.sex }
    }

    // Create imaging case
    const caseResult = db.prepare(`
      INSERT INTO imaging_cases (user_id, local_case_id, title, modality, privacy_mode, patient_snapshot, metadata_json, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(userId, '', title, modality || 'CBCT', mode, patientSnapshot ? JSON.stringify(patientSnapshot) : null, JSON.stringify(metadata || {}), 'chat_share')

    const caseId = caseResult.lastInsertRowid

    // Store assets (cover + images)
    if (coverUrl) {
      db.prepare(`INSERT INTO imaging_assets (case_id, user_id, asset_type, url) VALUES (?, ?, ?, ?)`)
        .run(caseId, userId, 'cbct_3d', coverUrl)
    }
    if (Array.isArray(images)) {
      for (const img of images) {
        db.prepare(`INSERT INTO imaging_assets (case_id, user_id, asset_type, url) VALUES (?, ?, ?, ?)`)
          .run(caseId, userId, img.assetType || 'cbct_slice', img.url)
      }
    }
    if (Array.isArray(measurements)) {
      for (const m of measurements) {
        db.prepare(`INSERT INTO imaging_measurements (case_id, user_id, measurement_type, value, unit, points_json, label) VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(caseId, userId, m.type || 'length', m.value || 0, m.unit || 'mm', JSON.stringify(m.points || []), m.label || '')
      }
    }
    if (Array.isArray(nerveCanals)) {
      for (const n of nerveCanals) {
        db.prepare(`INSERT INTO imaging_nerve_canals (case_id, user_id, side, points_json, radius) VALUES (?, ?, ?, ?, ?)`)
          .run(caseId, userId, n.side || 'left', JSON.stringify(n.points || []), n.radius || 1.5)
      }
    }

    // Build case card payload
    const cardPayload = {
      caseId,
      title,
      privacyMode: mode,
      patientSnapshot,
      coverUrl,
      images,
      summary: {
        modality: modality || 'CBCT',
        studyDate,
        measurements: (measurements || []).slice(0, 5),
        nerveCanalMarked: (nerveCanals || []).length > 0,
      },
    }

    // Send as message
    const msgResult = db.prepare(`
      INSERT INTO messages (conversation_id, sender_id, receiver_id, type, body, payload, status)
      VALUES (?, ?, ?, 'imaging_case_card', ?, ?, 'sent')
    `).run(conversationId, userId, userId, title, JSON.stringify(cardPayload))

    const message = getMessage(msgResult.lastInsertRowid)
    db.prepare(`UPDATE conversations SET last_message_id = ?, last_message_at = ?, updated_at = datetime('now','localtime') WHERE id = ?`)
      .run(message.id, message.created_at, conversationId)

    broadcastToConversation(conversationId, { type: 'message:new', message }, userId)
    broadcastToConversation(conversationId, { type: 'case:card:new', message })

    res.status(201).json({ message, caseId })
  })
}

// ── WebSocket Setup ──
function setupWebSocket(server) {
  const { WebSocketServer } = require('ws')
  const wss = new WebSocketServer({ server })

  wss.on('connection', (ws, req) => {
    let authenticated = false
    const authTimeout = setTimeout(() => {
      if (!authenticated) ws.close(4001, 'Auth timeout')
    }, 5000)

    // Cookie auth
    const cookieHeader = req.headers.cookie || ''
    const cookies = Object.fromEntries(
      cookieHeader.split(';').map(c => c.trim().split('=').map(decodeURIComponent)).filter(p => p.length === 2)
    )
    const cookieToken = cookies.token
    if (cookieToken) {
      const decoded = auth.verifyToken(cookieToken)
      if (decoded) {
        clearTimeout(authTimeout)
        authenticated = true
        ws._userId = decoded.id
        if (!wsClients.has(decoded.id)) wsClients.set(decoded.id, new Set())
        wsClients.get(decoded.id).add(ws)
      }
    }

    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(raw)
        if (!authenticated) {
          if (data.type === 'auth' && data.token) {
            const decoded = auth.verifyToken(data.token)
            if (!decoded) { ws.close(4002, 'Invalid token'); return }
            clearTimeout(authTimeout)
            authenticated = true
            ws._userId = decoded.id
            if (!wsClients.has(decoded.id)) wsClients.set(decoded.id, new Set())
            wsClients.get(decoded.id).add(ws)
            ws.send(JSON.stringify({ type: 'auth_ok' }))
            return
          }
          return
        }
        handleWsMessage(ws, data)
      } catch (e) {
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid format' }))
      }
    })

    ws.on('close', () => {
      clearTimeout(authTimeout)
      const uid = ws._userId
      if (uid && wsClients.has(uid)) {
        wsClients.get(uid).delete(ws)
        if (wsClients.get(uid).size === 0) wsClients.delete(uid)
      }
      if (ws._conversationId && wsConversationRooms.has(ws._conversationId)) {
        wsConversationRooms.get(ws._conversationId).delete(ws)
      }
    })
  })

  broadcastToUser = function (userId, data) {
    const clients = wsClients.get(Number(userId))
    if (!clients) return
    const payload = JSON.stringify(data)
    for (const ws of clients) {
      if (ws.readyState === 1) ws.send(payload)
    }
  }

  console.log('[IM] WebSocket server ready')
}

module.exports = { setupRoutes, setupWebSocket, getBroadcast: () => broadcastToUser }
