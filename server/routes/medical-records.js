// ── Medical Records API ──
// AI-powered dental medical records with templates, speech-to-text, export

const { authRequired } = require('../middleware')
const db = require('../db')
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const multer = require('multer')

const AUDIO_DIR = path.join(__dirname, '..', 'private-uploads', 'speech')
if (!fs.existsSync(AUDIO_DIR)) fs.mkdirSync(AUDIO_DIR, { recursive: true })

const audioUpload = multer({
  storage: multer.diskStorage({
    destination: AUDIO_DIR,
    filename: (req, file, cb) => cb(null, Date.now().toString(36) + '-' + crypto.randomBytes(8).toString('hex') + path.extname(file.originalname)),
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['.mp3', '.wav', '.m4a', '.webm', '.ogg'].includes(path.extname(file.originalname).toLowerCase())
    cb(ok ? null : new Error('仅支持 mp3/wav/m4a/webm/ogg 格式'), ok)
  },
})

function getRecord(id, userId) {
  const r = db.prepare('SELECT * FROM medical_records WHERE id = ? AND user_id = ?').get(id, userId)
  if (!r) return null
  try { r.content = JSON.parse(r.content) } catch {}
  try { r.source_input_json = JSON.parse(r.source_input_json) } catch {}
  return r
}

module.exports = function (app) {
  // ── Templates ──
  app.get('/api/medical-records/templates', authRequired, (req, res) => {
    const templates = db.prepare('SELECT * FROM medical_record_templates WHERE is_active = 1 ORDER BY sort_order').all()
    res.json(templates.map(t => ({ ...t, sections: JSON.parse(t.sections) })))
  })

  // ── CRUD ──
  app.get('/api/medical-records', authRequired, (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 20, 100)
    const offset = Number(req.query.offset) || 0
    const records = db.prepare(`
      SELECT mr.*, mrt.name as template_name
      FROM medical_records mr
      LEFT JOIN medical_record_templates mrt ON mr.template_id = mrt.id
      WHERE mr.user_id = ?
      ORDER BY mr.updated_at DESC LIMIT ? OFFSET ?
    `).all(req.user.id, limit, offset)
    res.json(records.map(r => {
      try { r.content = JSON.parse(r.content) } catch {}
      try { r.source_input_json = JSON.parse(r.source_input_json) } catch {}
      return r
    }))
  })

  app.get('/api/medical-records/:id', authRequired, (req, res) => {
    const record = getRecord(Number(req.params.id), req.user.id)
    if (!record) return res.status(404).json({ error: '病历不存在' })
    res.json(record)
  })

  app.post('/api/medical-records', authRequired, (req, res) => {
    const { templateId, patientName, patientAlias, title, content, sourceInput, aiGenerated, doctorReviewed, recordStatus } = req.body
    const info = db.prepare(`
      INSERT INTO medical_records (user_id, template_id, patient_name, patient_alias, title, content, source_input_json, ai_generated, doctor_reviewed, record_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      req.user.id, templateId || null, patientName || '',
      patientAlias || '', title || '', JSON.stringify(content || {}),
      JSON.stringify(sourceInput || {}), aiGenerated ? 1 : 0,
      doctorReviewed ? 1 : 0, recordStatus || 'draft'
    )
    res.status(201).json(getRecord(info.lastInsertRowid, req.user.id))
  })

  app.put('/api/medical-records/:id', authRequired, (req, res) => {
    const id = Number(req.params.id)
    const existing = getRecord(id, req.user.id)
    if (!existing) return res.status(404).json({ error: '病历不存在' })
    const { patientName, patientAlias, title, content, recordStatus, doctorReviewed } = req.body
    const updates = []; const params = []
    if (patientName !== undefined) { updates.push('patient_name = ?'); params.push(patientName) }
    if (patientAlias !== undefined) { updates.push('patient_alias = ?'); params.push(patientAlias) }
    if (title !== undefined) { updates.push('title = ?'); params.push(title) }
    if (content !== undefined) { updates.push('content = ?'); params.push(JSON.stringify(content)) }
    if (recordStatus !== undefined) { updates.push('record_status = ?', 'status = ?'); params.push(recordStatus, recordStatus === 'confirmed' ? 'completed' : 'draft') }
    if (doctorReviewed) { updates.push('doctor_reviewed = 1', "reviewed_at = datetime('now','localtime')") }
    if (updates.length === 0) return res.json(existing)
    updates.push("updated_at = datetime('now','localtime')", 'version = version + 1')
    db.prepare(`UPDATE medical_records SET ${updates.join(', ')} WHERE id = ?`).run(...params, id)
    res.json(getRecord(id, req.user.id))
  })

  app.delete('/api/medical-records/:id', authRequired, (req, res) => {
    const id = Number(req.params.id)
    if (!getRecord(id, req.user.id)) return res.status(404).json({ error: '病历不存在' })
    db.prepare('DELETE FROM medical_records WHERE id = ?').run(id)
    res.json({ success: true })
  })

  // ── Export ──
  app.post('/api/medical-records/:id/export', authRequired, (req, res) => {
    const id = Number(req.params.id)
    const record = getRecord(id, req.user.id)
    if (!record) return res.status(404).json({ error: '病历不存在' })
    const format = req.body.format || 'json'
    const content = typeof record.content === 'object' ? record.content : (() => { try { return JSON.parse(record.content) } catch { return {} } })()
    const statusLabel = record.record_status === 'confirmed' ? '医生已确认' : 'AI草稿，尚未医生确认'
    const doctor = db.prepare('SELECT display_name, username FROM users WHERE id = ?').get(record.user_id)

    const exportData = {
      title: record.title || '病历',
      template: record.template_name || '',
      doctor: doctor?.display_name || doctor?.username || '',
      createdAt: record.created_at,
      status: statusLabel,
      aiDisclaimer: 'AI辅助生成，仅供医生参考，请医生审核确认后使用。',
      sections: content,
    }

    if (format === 'json') {
      db.prepare("UPDATE medical_records SET exported_at = datetime('now','localtime') WHERE id = ?").run(id)
      return res.json(exportData)
    }

    // Text format (simple)
    let text = `${'='.repeat(40)}\n`
    text += `HHOYU 电子病历\n`
    text += `${'='.repeat(40)}\n\n`
    text += `标题：${exportData.title}\n`
    text += `模板：${exportData.template}\n`
    text += `医生：${exportData.doctor}\n`
    text += `时间：${exportData.createdAt}\n`
    text += `状态：${statusLabel}\n\n`
    text += `${'─'.repeat(30)}\n\n`
    for (const [key, val] of Object.entries(exportData.sections)) {
      if (val) text += `${key}：\n${val}\n\n`
    }
    text += `${'─'.repeat(30)}\n`
    text += `\n${exportData.aiDisclaimer}\n`
    db.prepare("UPDATE medical_records SET exported_at = datetime('now','localtime') WHERE id = ?").run(id)
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.send(text)
  })

  // ── Speech-to-Text ──
  app.post('/api/ai/speech-to-text', authRequired, audioUpload.single('audio'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: '请上传音频文件' })
    const userId = req.user.id
    const audioUrl = `/api/speech/audio/${path.basename(req.file.filename)}`

    // Mock transcription (replace with real ASR when provider configured)
    const transcript = '[语音识别未配置] 请配置 ASR Provider 后使用语音转文字功能。上传的音频文件已保存。'
    const segments = [{ start: 0, end: 0, text: transcript }]

    const info = db.prepare(
      'INSERT INTO speech_transcripts (user_id, audio_url, transcript_text, segments_json, provider) VALUES (?, ?, ?, ?, ?)'
    ).run(userId, audioUrl, transcript, JSON.stringify(segments), 'mock')

    res.json({
      id: info.lastInsertRowid,
      transcript,
      segments,
      audioUrl,
      note: '当前使用模拟识别，配置 ASR Key 后可启用真实语音识别',
    })
  })

  // Serve speech audio
  app.get('/api/speech/audio/:filename', authRequired, (req, res) => {
    const filepath = path.join(AUDIO_DIR, path.basename(req.params.filename))
    if (!fs.existsSync(filepath)) return res.status(404).json({ error: '文件不存在' })
    res.sendFile(filepath)
  })

  // ── Desktop sync stubs ──
  app.get('/api/desktop/medical-records/pending', authRequired, (req, res) => {
    const records = db.prepare(`
      SELECT id, title, template_id, record_status, created_at, updated_at
      FROM medical_records WHERE user_id = ? AND record_status IN ('draft','confirmed') AND (exported_at IS NULL OR exported_at < updated_at)
      ORDER BY updated_at DESC LIMIT 20
    `).all(req.user.id)
    res.json(records)
  })

  app.post('/api/desktop/medical-records/:id/mark-synced', authRequired, (req, res) => {
    const id = Number(req.params.id)
    const r = db.prepare('SELECT 1 FROM medical_records WHERE id = ? AND user_id = ?').get(id, req.user.id)
    if (!r) return res.status(404).json({ error: '病历不存在' })
    db.prepare("UPDATE medical_records SET record_status = 'synced', exported_at = datetime('now','localtime') WHERE id = ?").run(id)
    res.json({ success: true })
  })
}
