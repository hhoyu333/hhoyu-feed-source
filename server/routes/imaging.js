// Imaging API Routes — CBCT/DICOM desktop client integration
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const { authRequired } = require('../middleware')
const multer = require('multer')

const UPLOADS_DIR = path.join(__dirname, '..', 'uploads', 'imaging')
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true })

const ALLOWED_IMAGE_MIME = new Set(['image/webp', 'image/jpeg', 'image/png'])
const ALLOWED_IMAGE_EXT = new Set(['.webp', '.jpg', '.jpeg', '.png'])

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS_DIR,
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase()
      cb(null, `${crypto.randomUUID()}${ext}`)
    },
  }),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB max per file
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase()
    if (!ALLOWED_IMAGE_MIME.has(file.mimetype) || !ALLOWED_IMAGE_EXT.has(ext)) {
      return cb(new Error('云端病例素材仅支持 WebP、JPEG、PNG 图片'))
    }
    cb(null, true)
  },
})

module.exports = function imagingRoutes(app) {
  const db = require('../db')

  // ── Create imaging case ──
  app.post('/api/imaging/cases', authRequired, (req, res) => {
    const { localCaseId, seriesUid, seriesDescription, modality, rows, cols,
      sliceCount, pixelSpacing, sliceThickness, manufacturer } = req.body

    if (!localCaseId) return res.status(400).json({ error: '缺少 localCaseId' })

    const result = db.prepare(`
      INSERT INTO imaging_cases (user_id, local_case_id, series_uid, series_description, modality,
        rows, cols, slice_count, pixel_spacing, slice_thickness, manufacturer,
        visibility, source, anonymized)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'private', 'pc_client', 1)
    `).run(
      req.user.id, localCaseId, seriesUid || '', seriesDescription || '', modality || '',
      rows || 0, cols || 0, sliceCount || 0,
      Array.isArray(pixelSpacing) ? pixelSpacing.join(',') : (pixelSpacing || ''),
      sliceThickness || 0, manufacturer || ''
    )

    const case_ = db.prepare('SELECT * FROM imaging_cases WHERE id = ?').get(result.lastInsertRowid)
    res.status(201).json(case_)
  })

  // ── List my cases ──
  app.get('/api/imaging/cases', authRequired, (req, res) => {
    const cases = db.prepare(
      'SELECT ic.*, (SELECT COUNT(*) FROM imaging_assets WHERE case_id = ic.id) as asset_count FROM imaging_cases ic WHERE ic.user_id = ? ORDER BY ic.created_at DESC'
    ).all(req.user.id)
    res.json(cases)
  })

  // ── Homepage feed: imaging cases as post-like cards ──
  app.get('/api/imaging/cases/feed', authRequired, (req, res) => {
    const cases = db.prepare(`
      SELECT ic.*,
        u.display_name as user_display_name, u.username as user_username, u.avatar as user_avatar,
        (SELECT url FROM imaging_assets WHERE case_id = ic.id AND asset_type = 'dicom_cover' LIMIT 1) as cover_url,
        (SELECT COUNT(*) FROM imaging_assets WHERE case_id = ic.id) as asset_count,
        (SELECT COUNT(*) FROM imaging_measurements WHERE case_id = ic.id) as measurement_count,
        (SELECT COUNT(*) FROM imaging_nerve_canals WHERE case_id = ic.id) as canal_count
      FROM imaging_cases ic
      JOIN users u ON ic.user_id = u.id
      WHERE ic.visibility = 'private'
      ORDER BY ic.created_at DESC
      LIMIT 20
    `).all()

    // Format as post-like items for the frontend
    const items = cases.map(c => {
      const mode = c.privacy_mode || 'anonymous'
      const privacyLabel = mode === 'anonymous' ? '🛡️ 匿名' : mode === 'full' ? '📋 完整' : '👤 简称'
      return {
        id: `case-${c.id}`,
        type: 'imaging_case',
        caseId: c.id,
        userId: c.user_id,
        userName: c.user_display_name || c.user_username,
        userUsername: c.user_username,
        userAvatar: c.user_avatar,
        title: c.series_description || 'DICOM 影像病例',
        modality: c.modality || 'CBCT',
        privacyMode: mode,
        privacyLabel,
        coverUrl: c.cover_url,
        assetCount: c.asset_count,
        measurementCount: c.measurement_count,
        canalCount: c.canal_count,
        sliceCount: c.slice_count,
        rows: c.rows,
        cols: c.cols,
        createdAt: c.created_at,
        // Actions
        viewUrl: `/dicom?case=${c.id}`,
      }
    })
    res.json(items)
  })

  // ── Get single case ──
  app.get('/api/imaging/cases/:id', authRequired, (req, res) => {
    const case_ = db.prepare('SELECT * FROM imaging_cases WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id)
    if (!case_) return res.status(404).json({ error: '病例不存在' })

    const assets = db.prepare('SELECT * FROM imaging_assets WHERE case_id = ?').all(case_.id)
    const measurements = db.prepare('SELECT * FROM imaging_measurements WHERE case_id = ?').all(case_.id)
    const canals = db.prepare('SELECT * FROM imaging_nerve_canals WHERE case_id = ?').all(case_.id)

    res.json({ ...case_, assets, measurements, canals })
  })

  // ── Upload asset (screenshot, etc.) ──
  app.post('/api/imaging/cases/:id/assets', authRequired, upload.single('file'), (req, res) => {
    const case_ = db.prepare('SELECT * FROM imaging_cases WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id)
    if (!case_) return res.status(404).json({ error: '病例不存在' })
    if (!req.file) return res.status(400).json({ error: '请选择脱敏后的轻量图片素材' })

    const { assetType } = req.body
    if (!assetType) return res.status(400).json({ error: '缺少 assetType' })

    const ALLOWED = ['dicom_cover', 'cbct_slice', 'cbct_mpr', 'cbct_3d', 'cbct_measurement', 'cbct_canal']
    if (!ALLOWED.includes(assetType)) return res.status(400).json({ error: `无效的 assetType，允许: ${ALLOWED.join(',')}` })

    const url = `/uploads/imaging/${req.file.filename}`
    const result = db.prepare(
      'INSERT INTO imaging_assets (case_id, user_id, asset_type, url) VALUES (?, ?, ?, ?)'
    ).run(case_.id, req.user.id, assetType, url)

    const asset = db.prepare('SELECT * FROM imaging_assets WHERE id = ?').get(result.lastInsertRowid)
    res.status(201).json(asset)
  })

  // ── Save measurements ──
  app.post('/api/imaging/cases/:id/measurements', authRequired, (req, res) => {
    const case_ = db.prepare('SELECT * FROM imaging_cases WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id)
    if (!case_) return res.status(404).json({ error: '病例不存在' })

    const { measurements } = req.body
    if (!Array.isArray(measurements) || measurements.length === 0) {
      return res.status(400).json({ error: '缺少 measurements 数组' })
    }

    const results = []
    for (const m of measurements) {
      const result = db.prepare(
        'INSERT INTO imaging_measurements (case_id, user_id, measurement_type, value, unit, points_json, label) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(case_.id, req.user.id, m.type || 'length', m.value || 0, m.unit || 'mm',
        JSON.stringify(m.points || []), m.label || '')
      results.push(db.prepare('SELECT * FROM imaging_measurements WHERE id = ?').get(result.lastInsertRowid))
    }
    res.status(201).json(results)
  })

  // ── Save nerve canals ──
  app.post('/api/imaging/cases/:id/nerve-canals', authRequired, (req, res) => {
    const case_ = db.prepare('SELECT * FROM imaging_cases WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id)
    if (!case_) return res.status(404).json({ error: '病例不存在' })

    const { canals } = req.body
    if (!Array.isArray(canals) || canals.length === 0) {
      return res.status(400).json({ error: '缺少 canals 数组' })
    }

    const results = []
    for (const c of canals) {
      const result = db.prepare(
        'INSERT INTO imaging_nerve_canals (case_id, user_id, side, points_json, interpolated_points_json, radius) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(case_.id, req.user.id, c.side || 'left',
        JSON.stringify(c.points || []),
        JSON.stringify(c.interpolatedPoints || []),
        c.radius || 1.5)
      results.push(db.prepare('SELECT * FROM imaging_nerve_canals WHERE id = ?').get(result.lastInsertRowid))
    }
    res.status(201).json(results)
  })

  // ── Sync case (mark as synced) ──
  app.post('/api/imaging/cases/:id/sync', authRequired, (req, res) => {
    const case_ = db.prepare('SELECT * FROM imaging_cases WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id)
    if (!case_) return res.status(404).json({ error: '病例不存在' })

    db.prepare("UPDATE imaging_cases SET updated_at = datetime('now','localtime') WHERE id = ?").run(case_.id)
    res.json({ ...case_, synced: true })
  })

  // ── Save to creator assets (素材库) ──
  app.post('/api/imaging/cases/:id/save-to-library', authRequired, (req, res) => {
    const case_ = db.prepare('SELECT * FROM imaging_cases WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id)
    if (!case_) return res.status(404).json({ error: '病例不存在' })

    const { assetIds } = req.body
    if (!Array.isArray(assetIds) || assetIds.length === 0) {
      return res.status(400).json({ error: '缺少 assetIds' })
    }

    // Get selected imaging assets
    const imagingAssets = db.prepare(
      'SELECT * FROM imaging_assets WHERE id IN (' + assetIds.map(() => '?').join(',') + ') AND case_id = ?'
    ).all(...assetIds, case_.id)

    const results = []
    for (const asset of imagingAssets) {
      // Map imaging asset type to creator asset type
      const typeMap = {
        'dicom_cover': 'dicom_screenshot',
        'cbct_slice': 'cbct_slice',
        'cbct_mpr': 'cbct_mpr',
        'cbct_3d': 'cbct_3d',
        'cbct_measurement': 'cbct_measurement',
        'cbct_canal': 'cbct_canal',
      }

      const result = db.prepare(
        'INSERT INTO creator_assets (user_id, type, preview_url, content, ai_generated, dicom_source) VALUES (?, ?, ?, ?, 0, ?)'
      ).run(req.user.id, typeMap[asset.asset_type] || 'dicom_screenshot',
        asset.url, asset.thumbnail_url || '', 'viewport-screenshot')

      results.push(db.prepare('SELECT * FROM creator_assets WHERE id = ?').get(result.lastInsertRowid))
    }

    res.json({ saved: results.length, assets: results })
  })

  // ── Send case card in DM ──
  app.post('/api/imaging/cases/:id/send-to-dm', authRequired, (req, res) => {
    return res.status(410).json({
      error: '医学病例直发私信接口已停用。请先保存到素材库，再由用户从素材库选择发送。',
    })

    const case_ = db.prepare('SELECT * FROM imaging_cases WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id)
    if (!case_) return res.status(404).json({ error: '病例不存在' })

    const { receiverId, message } = req.body
    if (!receiverId) return res.status(400).json({ error: '缺少 receiverId' })

    // Build case card as structured message
    const cardData = {
      type: 'imaging_case_card',
      caseId: case_.id,
      seriesDescription: case_.series_description,
      modality: case_.modality,
      rows: case_.rows,
      cols: case_.cols,
      sliceCount: case_.slice_count,
      anonymized: true,
    }
    const content = message || `[影像病例] ${case_.series_description || case_.modality || 'CBCT'} — ${case_.rows}×${case_.cols}×${case_.slice_count}`

    const result = db.prepare(
      'INSERT INTO messages (sender_id, receiver_id, content) VALUES (?, ?, ?)'
    ).run(req.user.id, receiverId, JSON.stringify({ text: content, card: cardData }))

    const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(result.lastInsertRowid)
    res.status(201).json(msg)
  })

  // ── Create post draft with case card ──
  app.post('/api/imaging/cases/:id/create-post', authRequired, (req, res) => {
    const case_ = db.prepare('SELECT * FROM imaging_cases WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id)
    if (!case_) return res.status(404).json({ error: '病例不存在' })

    const { content } = req.body

    // Get cover asset
    const cover = db.prepare(
      "SELECT * FROM imaging_assets WHERE case_id = ? AND asset_type = 'dicom_cover' LIMIT 1"
    ).get(case_.id)

    // Build case card as structured content
    const cardHtml = [
      `<div class="imaging-case-card" data-case-id="${case_.id}">`,
      `<h3>📊 ${case_.series_description || case_.modality || 'CBCT 影像病例'}</h3>`,
      `<p>${case_.modality} | ${case_.rows}×${case_.cols} | ${case_.slice_count} 层</p>`,
      cover ? `<img src="${cover.url}" alt="病例封面" style="max-width:100%;border-radius:8px"/>` : '',
      `<p class="text-xs text-gray-400">已脱敏 · 本地工作站导出</p>`,
      `</div>`,
    ].join('\n')

    const postContent = content || `CBCT 影像病例分享：${case_.series_description || case_.modality}`

    const result = db.prepare(
      'INSERT INTO posts (user_id, content, images, post_type) VALUES (?, ?, ?, ?)'
    ).run(req.user.id, postContent + '\n\n' + cardHtml,
      cover ? JSON.stringify([cover.url]) : '[]',
      'post')

    const post = db.prepare(
      'SELECT p.*, u.display_name, u.username FROM posts p LEFT JOIN users u ON p.user_id = u.id WHERE p.id = ?'
    ).get(result.lastInsertRowid)

    res.status(201).json(post)
  })

  console.log('[Imaging API] Routes registered')
}
