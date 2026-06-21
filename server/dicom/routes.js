const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const multer = require('multer')
const rateLimit = require('express-rate-limit')
const JSZip = require('jszip')
const dicomParser = require('dicom-parser')
const { authRequired } = require('../middleware')
const { ensurePreviewNifti, createRoiNifti } = require('./nifti')

const SESSION_ROOT = path.join(__dirname, '..', 'tmp', 'dicom_sessions')
const INCOMING_ROOT = path.join(SESSION_ROOT, '_incoming')
const MAX_FILE_BYTES = 500 * 1024 * 1024
const MAX_SESSION_BYTES = 500 * 1024 * 1024
const MAX_SESSION_FILES = 5000
const SESSION_TTL_MS = 24 * 60 * 60 * 1000
const MAX_ANNOTATIONS = 500
const MAX_ANNOTATIONS_JSON_BYTES = 1024 * 1024
const DICOM_FILE_READ_LIMIT_PER_MINUTE = MAX_SESSION_FILES + 200

for (const dir of [SESSION_ROOT, INCOMING_ROOT]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

const upload = multer({
  storage: multer.diskStorage({
    destination: INCOMING_ROOT,
    filename: (req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { files: MAX_SESSION_FILES, fileSize: MAX_FILE_BYTES },
})

const dicomFileReadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: DICOM_FILE_READ_LIMIT_PER_MINUTE,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '影像读取请求过于频繁，请稍后再试' },
})

function removeFiles(files) {
  for (const file of files || []) {
    try { fs.unlinkSync(file.path || file) } catch {}
  }
}

function safeSessionId(id) {
  return /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(id || '')) ? id : null
}

function sessionDir(id) {
  const valid = safeSessionId(id)
  if (!valid) return null
  return path.join(SESSION_ROOT, valid)
}

function readSession(id, userId) {
  const dir = sessionDir(id)
  if (!dir) return null
  try {
    const session = JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8'))
    if (Number(session.ownerId) !== Number(userId)) return null
    return { ...session, dir }
  } catch {
    return null
  }
}

function writeSession(session) {
  const { dir, ...data } = session
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify(data, null, 2))
}

function cleanExpiredSessions() {
  const cutoff = Date.now() - SESSION_TTL_MS
  for (const entry of fs.readdirSync(SESSION_ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === '_incoming') continue
    const dir = path.join(SESSION_ROOT, entry.name)
    try {
      if (fs.statSync(dir).mtimeMs < cutoff) fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  }
}

function maskValue(value) {
  if (!value) return ''
  const text = String(value).replace(/\^/g, ' ').trim()
  if (!text) return ''
  if (text.length === 1) return text + '*'
  return text.slice(0, 1) + '*'.repeat(Math.min(4, text.length - 1))
}

function stringValue(dataset, tag) {
  try { return (dataset.string(tag) || '').trim() } catch { return '' }
}

function numberValue(dataset, tag, fallback = null) {
  const value = Number.parseFloat(stringValue(dataset, tag))
  return Number.isFinite(value) ? value : fallback
}

function parsePosition(dataset) {
  const position = stringValue(dataset, 'x00200032').split('\\').map(Number)
  return position.length === 3 && position.every(Number.isFinite) ? position : null
}

function parseOrientation(dataset) {
  const orientation = stringValue(dataset, 'x00200037').split('\\').map(Number)
  return orientation.length === 6 && orientation.every(Number.isFinite) ? orientation : null
}

function parseDicomFile(file, sessionId) {
  const bytes = new Uint8Array(fs.readFileSync(file.path))
  const dataset = dicomParser.parseDicom(bytes)
  const seriesUid = stringValue(dataset, 'x0020000e') || 'series-unassigned'
  const instanceNumber = numberValue(dataset, 'x00200013', 0)
  const position = parsePosition(dataset)
  const orientation = parseOrientation(dataset)
  const pixelElement = dataset.elements.x7fe00010

  return {
    fileId: file.id,
    fileName: file.displayName,
    fileUrl: `/api/dicom/session/${sessionId}/file/${file.id}`,
    seriesUid,
    instanceNumber,
    sortPosition: position ? position[2] : null,
    metadata: {
      patientName: maskValue(stringValue(dataset, 'x00100010')),
      patientId: maskValue(stringValue(dataset, 'x00100020')),
      studyDate: stringValue(dataset, 'x00080020'),
      modality: stringValue(dataset, 'x00080060'),
      seriesDescription: stringValue(dataset, 'x0008103e'),
      sliceThickness: stringValue(dataset, 'x00180050'),
      pixelSpacing: stringValue(dataset, 'x00280030'),
      rows: dataset.uint16('x00280010') || null,
      columns: dataset.uint16('x00280011') || null,
      bitsAllocated: dataset.uint16('x00280100') || null,
      pixelRepresentation: dataset.uint16('x00280103') || 0,
      windowCenter: numberValue(dataset, 'x00281050'),
      windowWidth: numberValue(dataset, 'x00281051'),
      rescaleIntercept: numberValue(dataset, 'x00281052', 0),
      rescaleSlope: numberValue(dataset, 'x00281053', 1),
      imagePositionPatient: position,
      imageOrientationPatient: orientation,
      hasPixelData: !!pixelElement,
    },
  }
}

async function extractDicomZip(zipPath, destination, existingCount, storedBytes) {
  const archive = await JSZip.loadAsync(fs.readFileSync(zipPath))
  const entries = Object.values(archive.files).filter(entry => !entry.dir)
  const extracted = []
  let totalBytes = storedBytes

  for (const entry of entries) {
    const normalized = path.posix.normalize(entry.name.replace(/\\/g, '/'))
    if (normalized.startsWith('../') || normalized.includes('/../') || path.posix.isAbsolute(normalized)) {
      throw new Error('ZIP 包含不安全路径')
    }
    if (path.extname(normalized).toLowerCase() !== '.dcm') continue
    if (existingCount + extracted.length >= MAX_SESSION_FILES) {
      throw new Error('单次上传的 DICOM 切片数量不能超过 5000 个')
    }
    const buffer = await entry.async('nodebuffer')
    totalBytes += buffer.length
    if (totalBytes > MAX_SESSION_BYTES) throw new Error('单次上传的 DICOM 序列解压后总大小不能超过 500MB')
    const id = crypto.randomUUID()
    const diskName = id + '.dcm'
    fs.writeFileSync(path.join(destination, diskName), buffer)
    extracted.push({ id, diskName, displayName: `slice-${String(existingCount + extracted.length + 1).padStart(4, '0')}.dcm`, size: buffer.length })
  }
  return { extracted, totalBytes }
}

function normalizeAnnotations(value) {
  if (!Array.isArray(value)) throw new Error('测量标注格式无效')
  if (value.length > MAX_ANNOTATIONS) throw new Error('测量标注数量超过限制')
  const json = JSON.stringify(value)
  if (Buffer.byteLength(json, 'utf8') > MAX_ANNOTATIONS_JSON_BYTES) {
    throw new Error('测量标注数据超过限制')
  }
  const annotations = JSON.parse(json)
  for (const annotation of annotations) {
    const toolName = annotation?.metadata?.toolName
    if (!['Length', 'Angle'].includes(toolName) || !annotation.data || !annotation.metadata) {
      throw new Error('仅支持长度和角度测量标注')
    }
  }
  return annotations
}

module.exports = function dicomRoutes(app) {
  app.post('/api/dicom/upload', authRequired, (_req, res) => {
    res.status(410).json({
      error: '原始 DICOM 云端上传已停用。请使用 HHOYU Dental Imaging Client 在本机打开影像，仅同步脱敏后的轻量病例素材。',
    })
  })

  /*
   * Historical server-side upload flow is retained below for migration
   * reference only. The public endpoint above intentionally blocks it.
   */
  const disabledLegacyUpload = async (req, res) => {
    const uploaded = req.files || []
    if (uploaded.length === 0) return res.status(400).json({ error: '请选择 DICOM 文件或 ZIP 序列' })
    cleanExpiredSessions()
    const sessionId = crypto.randomUUID()
    const dir = sessionDir(sessionId)
    fs.mkdirSync(dir, { recursive: true })
    const session = { sessionId, ownerId: req.user.id, createdAt: Date.now(), files: [], annotations: [], dir }

    try {
      const incomingBytes = uploaded.reduce((sum, file) => sum + file.size, 0)
      if (incomingBytes > MAX_SESSION_BYTES) throw new Error('单次上传总大小不能超过 500MB')
      let storedBytes = 0

      for (const file of uploaded) {
        const ext = path.extname(file.originalname).toLowerCase()
        if (!['.dcm', '.zip'].includes(ext)) throw new Error('仅支持 .dcm 或 .zip 文件')
        if (ext === '.dcm') {
          storedBytes += file.size
          if (storedBytes > MAX_SESSION_BYTES) throw new Error('单次上传的 DICOM 序列总大小不能超过 500MB')
          const id = crypto.randomUUID()
          const diskName = id + '.dcm'
          fs.renameSync(file.path, path.join(dir, diskName))
          session.files.push({ id, diskName, displayName: `slice-${String(session.files.length + 1).padStart(4, '0')}.dcm`, size: file.size })
        } else {
          const result = await extractDicomZip(file.path, dir, session.files.length, storedBytes)
          fs.unlinkSync(file.path)
          session.files.push(...result.extracted)
          storedBytes = result.totalBytes
        }
      }
      if (session.files.length === 0) throw new Error('未找到可解析的 .dcm 文件')
      writeSession(session)
      res.json({
        sessionId,
        files: session.files.map(({ id, displayName, size }) => ({ id, name: displayName, size })),
        fileCount: session.files.length,
      })
    } catch (error) {
      removeFiles(uploaded)
      fs.rmSync(dir, { recursive: true, force: true })
      res.status(400).json({ error: error.message || 'DICOM 上传失败' })
    }
  }
  void disabledLegacyUpload

  app.post('/api/dicom/parse', authRequired, async (req, res) => {
    const session = readSession(req.body.sessionId, req.user.id)
    if (!session) return res.status(404).json({ error: 'DICOM 会话不存在或已过期' })
    const parsed = []
    const failed = []
    for (const file of session.files) {
      try {
        parsed.push(parseDicomFile({ ...file, path: path.join(session.dir, file.diskName) }, session.sessionId))
      } catch {
        failed.push(file.displayName)
      }
    }
    if (parsed.length === 0) return res.status(422).json({ error: '未能解析有效的 DICOM 影像' })

    const grouped = new Map()
    for (const item of parsed) {
      if (!grouped.has(item.seriesUid)) grouped.set(item.seriesUid, [])
      grouped.get(item.seriesUid).push(item)
    }
    const series = Array.from(grouped.entries()).map(([seriesUid, slices], index) => {
      slices.sort((a, b) => (a.sortPosition ?? a.instanceNumber) - (b.sortPosition ?? b.instanceNumber))
      return {
        id: 'series-' + crypto.createHash('sha256').update(seriesUid).digest('hex').slice(0, 16),
        label: slices[0].metadata.seriesDescription || `Series ${index + 1}`,
        metadata: slices[0].metadata,
        sliceCount: slices.length,
        slices: slices.map(({ fileId, fileName, fileUrl, instanceNumber, metadata }) => ({
          fileId, fileName, fileUrl, instanceNumber, metadata,
        })),
      }
    })
    session.parsed = { series, failedCount: failed.length }
    try {
      session.nifti = { ...(session.nifti || {}), preview: await ensurePreviewNifti(session) }
    } catch (error) {
      session.nifti = { ...(session.nifti || {}), error: error.message || 'NIfTI 生成失败' }
    }
    writeSession(session)
    res.json({ sessionId: session.sessionId, fileCount: parsed.length, failedCount: failed.length, series, nifti: session.nifti })
  })

  app.get('/api/dicom/session/:sessionId/metadata', authRequired, async (req, res) => {
    const session = readSession(req.params.sessionId, req.user.id)
    if (!session) return res.status(404).json({ error: 'DICOM 会话不存在或已过期' })
    if (session.parsed?.series?.length && !session.nifti?.preview) {
      try {
        session.nifti = { ...(session.nifti || {}), preview: await ensurePreviewNifti(session) }
        writeSession(session)
      } catch (error) {
        session.nifti = { ...(session.nifti || {}), error: error.message || 'NIfTI 生成失败' }
      }
    }
    res.json(session.parsed ? { ...session.parsed, nifti: session.nifti } : { series: [], failedCount: 0 })
  })

  app.get('/api/dicom/session/:sessionId/file/:fileId', dicomFileReadLimiter, authRequired, (req, res) => {
    const session = readSession(req.params.sessionId, req.user.id)
    if (!session) return res.status(404).json({ error: 'DICOM 会话不存在或已过期' })
    const file = session.files.find(item => item.id === req.params.fileId)
    if (!file) return res.status(404).json({ error: '影像文件不存在' })
    res.type('application/dicom').sendFile(path.join(session.dir, file.diskName))
  })

  app.get('/api/dicom/session/:sessionId/annotations', authRequired, (req, res) => {
    const session = readSession(req.params.sessionId, req.user.id)
    if (!session) return res.status(404).json({ error: 'DICOM 会话不存在或已过期' })
    res.json({ annotations: session.annotations || [] })
  })

  app.put('/api/dicom/session/:sessionId/annotations', authRequired, (req, res) => {
    const session = readSession(req.params.sessionId, req.user.id)
    if (!session) return res.status(404).json({ error: 'DICOM 会话不存在或已过期' })
    try {
      session.annotations = normalizeAnnotations(req.body.annotations)
      writeSession(session)
      res.json({ success: true, count: session.annotations.length })
    } catch (error) {
      res.status(400).json({ error: error.message || '测量标注保存失败' })
    }
  })

  app.post('/api/dicom/session/:sessionId/volume', authRequired, (req, res) => {
    const session = readSession(req.params.sessionId, req.user.id)
    if (!session) return res.status(404).json({ error: 'DICOM 会话不存在或已过期' })
    if (!session.parsed?.series?.length) return res.status(409).json({ error: '请先解析 DICOM 序列' })
    res.json({ status: 'available', message: 'Volume rendering is available in the Cornerstone3D viewer' })
  })

  app.get('/api/dicom/session/:sessionId/nifti/preview', authRequired, async (req, res) => {
    const session = readSession(req.params.sessionId, req.user.id)
    if (!session) return res.status(404).json({ error: 'DICOM 会话不存在或已过期' })
    try {
      const preview = await ensurePreviewNifti(session)
      session.nifti = { ...(session.nifti || {}), preview }
      writeSession(session)
      res.type('application/gzip').download(path.join(session.dir, preview.fileName), preview.fileName)
    } catch (error) {
      res.status(422).json({ error: error.message || 'NIfTI 生成失败' })
    }
  })

  app.get('/api/dicom/session/:sessionId/nifti/metadata', authRequired, async (req, res) => {
    const session = readSession(req.params.sessionId, req.user.id)
    if (!session) return res.status(404).json({ error: 'DICOM 会话不存在或已过期' })
    try {
      const preview = await ensurePreviewNifti(session)
      session.nifti = { ...(session.nifti || {}), preview }
      writeSession(session)
      res.json(preview)
    } catch (error) {
      res.status(422).json({ error: error.message || 'NIfTI 生成失败' })
    }
  })

  app.post('/api/dicom/session/:sessionId/nifti/roi', authRequired, async (req, res) => {
    const session = readSession(req.params.sessionId, req.user.id)
    if (!session) return res.status(404).json({ error: 'DICOM 会话不存在或已过期' })
    try {
      const roi = await createRoiNifti(session, req.body)
      session.nifti = { ...(session.nifti || {}), roi }
      writeSession(session)
      res.json(roi)
    } catch (error) {
      res.status(422).json({ error: error.message || 'ROI NIfTI 生成失败' })
    }
  })

  app.get('/api/dicom/session/:sessionId/nifti/roi', authRequired, (req, res) => {
    const session = readSession(req.params.sessionId, req.user.id)
    if (!session) return res.status(404).json({ error: 'DICOM 会话不存在或已过期' })
    const roi = session.nifti?.roi
    if (!roi || !fs.existsSync(path.join(session.dir, roi.fileName))) {
      return res.status(404).json({ error: '请先生成 ROI NIfTI' })
    }
    res.type('application/gzip').download(path.join(session.dir, roi.fileName), roi.fileName)
  })

  app.delete('/api/dicom/session/:sessionId', authRequired, (req, res) => {
    const session = readSession(req.params.sessionId, req.user.id)
    if (!session) return res.status(404).json({ error: 'DICOM 会话不存在或已过期' })
    fs.rmSync(session.dir, { recursive: true, force: true })
    res.json({ success: true })
  })
}
