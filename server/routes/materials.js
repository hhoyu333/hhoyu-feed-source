// ── Materials API ──
const { authRequired } = require('../middleware')
const db = require('../db')
const path = require('path')
const fs = require('fs')
const multer = require('multer')
const sharp = require('sharp')
const crypto = require('crypto')

const MATERIAL_DIR = path.join(__dirname, '..', 'private-uploads', 'materials')
if (!fs.existsSync(MATERIAL_DIR)) fs.mkdirSync(MATERIAL_DIR, { recursive: true })

const upload = multer({
  storage: multer.diskStorage({
    destination: MATERIAL_DIR,
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase()
      cb(null, Date.now().toString(36) + '-' + crypto.randomBytes(8).toString('hex') + ext)
    },
  }),
  limits: { fileSize: Number(process.env.IM_ATTACHMENT_MAX_BYTES || 300 * 1024 * 1024) },
})

function detectTypeFromMime(mime, originalname) {
  if (/^image\//.test(mime)) return 'screenshot'
  if (/^video\//.test(mime)) return 'video'
  const ext = path.extname(originalname).toLowerCase()
  if (ext === '.stl') return 'stl'
  if (['.pdf', '.doc', '.docx', '.txt'].includes(ext)) return 'case_note'
  return 'file'
}

module.exports = function (app) {
  // ── List user's materials ──
  app.get('/api/materials', authRequired, (req, res) => {
    const userId = req.user.id
    const type = req.query.type || ''
    const limit = Math.min(Number(req.query.limit) || 50, 100)
    const offset = Number(req.query.offset) || 0

    let sql = 'SELECT * FROM materials WHERE user_id = ?'
    const params = [userId]
    if (type) { sql += ' AND type = ?'; params.push(type) }
    sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?'
    params.push(limit, offset)

    const rows = db.prepare(sql).all(...params)
    res.json(rows)
  })

  // ── Upload and create material ──
  app.post('/api/materials', authRequired, upload.single('file'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: '请选择文件' })
    const userId = req.user.id
    const type = req.body.type || detectTypeFromMime(req.file.mimetype, req.file.originalname)
    const title = req.body.title || req.file.originalname
    const description = req.body.description || ''
    const source = req.body.source || 'manual_upload'
    const sourceId = req.body.sourceId || ''
    const isDeidentified = req.body.isDeidentified === 'true' || req.body.isDeidentified === true ? 1 : 0

    let thumbnailUrl = ''
    let fileUrl = `/api/materials/media/${path.basename(req.file.filename)}`

    // Generate thumbnail for images
    try {
      if (/^image\//.test(req.file.mimetype)) {
        const thumbName = 'thumb-' + path.basename(req.file.filename).replace(/\.\w+$/, '.webp')
        const thumbPath = path.join(MATERIAL_DIR, thumbName)
        await sharp(req.file.path).resize(400, 400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toFile(thumbPath)
        thumbnailUrl = `/api/materials/media/${thumbName}`
      }
    } catch { /* thumbnail optional */ }

    const info = db.prepare(
      'INSERT INTO materials (user_id, type, source, source_id, title, description, thumbnail_url, file_url, file_type, file_size, is_deidentified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(userId, type, source, sourceId, title, description, thumbnailUrl, fileUrl, req.file.mimetype, req.file.size, isDeidentified)

    const material = db.prepare('SELECT * FROM materials WHERE id = ?').get(info.lastInsertRowid)
    res.status(201).json(material)
  })

  // ── Get single material ──
  app.get('/api/materials/:id', authRequired, (req, res) => {
    const material = db.prepare('SELECT * FROM materials WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id)
    if (!material) return res.status(404).json({ error: '素材不存在' })
    res.json(material)
  })

  // ── Delete material ──
  app.delete('/api/materials/:id', authRequired, (req, res) => {
    const material = db.prepare('SELECT * FROM materials WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id)
    if (!material) return res.status(404).json({ error: '素材不存在' })

    // Clean up files
    try {
      if (material.file_url) {
        const f = path.join(MATERIAL_DIR, path.basename(material.file_url))
        if (fs.existsSync(f)) fs.unlinkSync(f)
      }
      if (material.thumbnail_url) {
        const t = path.join(MATERIAL_DIR, path.basename(material.thumbnail_url))
        if (fs.existsSync(t)) fs.unlinkSync(t)
      }
    } catch {}

    db.prepare('DELETE FROM materials WHERE id = ?').run(req.params.id)
    res.json({ success: true })
  })

  // ── Serve material media ──
  app.get('/api/materials/media/:filename', (req, res) => {
    const filepath = path.join(MATERIAL_DIR, path.basename(req.params.filename))
    if (!fs.existsSync(filepath)) return res.status(404).json({ error: '文件不存在' })
    res.sendFile(filepath)
  })
}
