const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const multer = require('multer')
const rateLimit = require('express-rate-limit')
const { authRequired, roleRequired } = require('../middleware')
const db = require('../db')
const { DISCLAIMER, getPublicTemplates } = require('../data/aiTemplates')
const { getAIStatus, reserveCredits, refundCredits } = require('../services/aiCreditService')
const { getUserCoins, updateUserCoins } = require('../services/coinService')
const { sanitizeViewportScreenshot } = require('../services/ai/imageSecurityService')
const { getProviderStatus } = require('../services/ai/providerFactory')
const { getPublicConfig, updateConfig } = require('../services/ai/providerConfigService')
const {
  generateCaseExplanation,
  generateDentalEducationImage,
  generateSocialPost,
} = require('../services/ai/workflowService')

const ASSET_ROOT = path.join(__dirname, '..', 'private-uploads', 'ai-assets')
const DENTAL_IMAGE_BADGE_COST = 15
const IMAGE_GEN_BADGE_COST = 10
if (!fs.existsSync(ASSET_ROOT)) fs.mkdirSync(ASSET_ROOT, { recursive: true })

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'AI请求过于频繁，请稍后再试' },
})
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) => {
    if (['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)) return callback(null, true)
    callback(new Error('仅支持当前查看器导出的图片截图'))
  },
})

function writeLog(userId, action, credits, success, startedAt, provider, templateId, error) {
  db.prepare(
    'INSERT INTO ai_call_logs (user_id, action, credits, success, status_code, duration_ms, error_code, provider, template_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(userId, action, credits, success ? 1 : 0, error?.status || (success ? 200 : 500), Date.now() - startedAt, error?.code || '', provider || '', templateId || '')
}

function reserveDentalImageBadges(userId) {
  return db.transaction(() => {
    const balance = getUserCoins(userId)
    if (!balance || balance.coins < DENTAL_IMAGE_BADGE_COST) {
      return { ok: false, error: `徽章余额不足，需要 ${DENTAL_IMAGE_BADGE_COST} 徽章` }
    }
    updateUserCoins(userId, -DENTAL_IMAGE_BADGE_COST, 'spend', 'AI牙科教育图片生成')
    return { ok: true, cost: DENTAL_IMAGE_BADGE_COST, balance: balance.coins - DENTAL_IMAGE_BADGE_COST }
  })()
}

function refundDentalImageBadges(userId) {
  db.prepare("UPDATE user_coins SET coins = coins + ?, updated_at = datetime('now','localtime') WHERE user_id = ?")
    .run(DENTAL_IMAGE_BADGE_COST, userId)
}

function saveAsset(userId, { type, templateId, content, provider, creditsUsed }) {
  return db.prepare(
    'INSERT INTO ai_generated_assets (user_id, type, template_id, preview_url, content, provider, credits_used) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(userId, type, templateId || '', '', typeof content === 'string' ? content : JSON.stringify(content), provider || '', creditsUsed || 0)
}

async function withScreenshotGeneration(req, res, action, handler) {
  const startedAt = Date.now()
  try {
    const credit = reserveCredits(req.user.id, 1, action)
    if (!credit.ok) return res.status(402).json({ error: credit.error || '积分不足' })
    const screenshot = sanitizeViewportScreenshot(req.file.buffer)
    const response = await handler(screenshot, credit.cost, startedAt)
    return res.json({ ...response.body, account: getAIStatus(req.user.id), disclaimer: DISCLAIMER })
  } catch (err) {
    refundCredits(req.user.id, 1)
    writeLog(req.user.id, action, 1, false, startedAt, '', '', err)
    return res.status(500).json({ error: err.message || 'AI 生成失败' })
  }
}

module.exports = function aiRoutes(app) {
  // ── Provider status ──
  app.get('/api/ai/status', authRequired, (req, res) => {
    res.json({ status: getProviderStatus(), account: getAIStatus(req.user.id), disclaimer: DISCLAIMER })
  })

  // ── Templates ──
  app.get('/api/ai/templates', authRequired, (req, res) => {
    res.json(getPublicTemplates())
  })

  // ── Case Explanation ──
  app.post('/api/ai/case-explanation', authRequired, aiLimiter, upload.single('screenshot'),
    async (req, res) => withScreenshotGeneration(req, res, 'caseExplanation', async (screenshot, cost, startedAt) => {
      const generated = await generateCaseExplanation(screenshot, req.body)
      const asset = db.transaction(() => {
        const saved = saveAsset(req.user.id, {
          type: 'case_explanation', templateId: generated.template.id,
          content: JSON.stringify(generated.result), provider: generated.provider, creditsUsed: cost,
        })
        writeLog(req.user.id, 'caseExplanation', cost, true, startedAt, generated.provider, generated.template.id)
        return saved
      })()
      return { provider: generated.provider, templateId: generated.template.id,
        body: { result: generated.result, asset, provider: generated.provider, fallbackUsed: generated.fallbackUsed } }
    })
  )

  // ── Dental Education Image ──
  app.post('/api/ai/dental-education-image', authRequired, aiLimiter, (req, res) => {
    const reservation = reserveDentalImageBadges(req.user.id)
    if (!reservation.ok) return res.status(402).json({ error: reservation.error })
    const startedAt = Date.now()
    generateDentalEducationImage(req.body)
      .then(generated => {
        const asset = db.transaction(() => {
          const saved = saveAsset(req.user.id, {
            type: 'dental_education', templateId: generated.template.id,
            content: generated.result, provider: generated.provider, creditsUsed: reservation.cost,
          })
          writeLog(req.user.id, 'dentalEducationImage', reservation.cost, true, startedAt, generated.provider, generated.template.id)
          return saved
        })()
        res.json({ result: generated.result, asset, provider: generated.provider, fallbackUsed: generated.fallbackUsed,
          balance: reservation.balance, cost: reservation.cost, disclaimer: DISCLAIMER })
      })
      .catch(err => {
        refundDentalImageBadges(req.user.id)
        writeLog(req.user.id, 'dentalEducationImage', reservation.cost, false, startedAt, '', '', err)
        res.status(500).json({ error: err.message || '生成失败' })
      })
  })

  // ── Social Post ──
  app.post('/api/ai/social-post', authRequired, aiLimiter, upload.single('screenshot'),
    async (req, res) => withScreenshotGeneration(req, res, 'socialPost', async (screenshot, cost, startedAt) => {
      const generated = await generateSocialPost(screenshot, req.body)
      const asset = db.transaction(() => {
        const saved = saveAsset(req.user.id, {
          type: 'social_post', templateId: generated.template.id,
          content: JSON.stringify(generated.result), provider: generated.provider, creditsUsed: cost,
        })
        writeLog(req.user.id, 'socialPost', cost, true, startedAt, generated.provider, generated.template.id)
        return saved
      })()
      return { provider: generated.provider, templateId: generated.template.id,
        body: { result: generated.result, asset, provider: generated.provider, fallbackUsed: generated.fallbackUsed } }
    })
  )

  // ── ComfyUI Health Check ──
  app.get('/api/ai/comfyui-health', authRequired, async (req, res) => {
    const { getValue } = require('../services/ai/providerConfigService')
    const endpoint = getValue('COMFYUI_ENDPOINT')
    if (!endpoint) {
      return res.json({ reachable: false, running: false, modelReady: false, models: [], error: 'COMFYUI_ENDPOINT 未配置' })
    }
    try {
      const baseUrl = endpoint.replace(/\/+$/, '')
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      const resp = await fetch(`${baseUrl}/system_stats`, { signal: controller.signal })
      clearTimeout(timer)
      if (!resp.ok) {
        return res.json({ reachable: true, running: false, modelReady: false, models: [], error: `ComfyUI 返回 ${resp.status}` })
      }
      const stats = await resp.json()
      // system_stats doesn't include models — fetch /object_info for checkpoint list
      let models = []
      try {
        const infoResp = await fetch(baseUrl + '/object_info', { signal: controller.signal })
        if (infoResp.ok) {
          const info = await infoResp.json()
          models = (info?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] || []).filter(Boolean)
        }
      } catch { /* non-critical */ }
      return res.json({
        reachable: true,
        running: true,
        modelReady: models.length > 0,
        models,
        error: null,
      })
    } catch (err) {
      return res.json({ reachable: false, running: false, modelReady: false, models: [], error: err.message })
    }
  })

  // ── Imaging Report (CBCT workstation) ──
  app.post('/api/ai/imaging-report', authRequired, aiLimiter, upload.single('screenshot'), async (req, res) => {
    const startedAt = Date.now()
    try {
      if (!req.file) return res.status(400).json({ error: '请上传截图' })
      const credit = reserveCredits(req.user.id, 1, 'imagingReport')
      if (!credit.ok) return res.status(402).json({ error: credit.error || '积分不足' })

      const screenshot = sanitizeViewportScreenshot(req.file.buffer)
      const { modality, seriesDescription, rows, cols, sliceCount } = req.body || {}
      const parts = []
      if (modality) parts.push(`模态:${modality}`)
      if (rows && cols) parts.push(`${rows}×${cols}`)
      if (sliceCount) parts.push(`${sliceCount}层`)
      const context = parts.length > 0 ? `影像参数: ${parts.join(', ')}。` : ''

      const generated = await generateCaseExplanation(screenshot, { context })
      const saved = db.transaction(() => {
        const asset = db.prepare(
          'INSERT INTO ai_generated_assets (user_id, type, template_id, content, provider, credits_used) VALUES (?,?,?,?,?,?)'
        ).run(req.user.id, 'imaging_report', 'imaging_report',
          typeof generated === 'string' ? generated : JSON.stringify(generated),
          generated?.provider || '', credit.cost)
        writeLog(req.user.id, 'imagingReport', credit.cost, true, startedAt, generated?.provider || '', 'imaging_report')
        return db.prepare('SELECT * FROM ai_generated_assets WHERE id = ?').get(asset.lastInsertRowid)
      })()

      res.json({
        report: generated?.result || generated,
        asset: saved,
        account: getAIStatus(req.user.id),
        disclaimer: '⚠️ AI生成仅供参考，不构成医疗诊断。请结合临床判断。',
      })
    } catch (err) {
      refundCredits(req.user.id, 1)
      writeLog(req.user.id, 'imagingReport', 1, false, Date.now(), '', 'imaging_report', err)
      res.status(500).json({ error: err.message || 'AI 生成失败' })
    }
  })
  // ── Image Generation (txt2img) ──
  const imageUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, callback) => {
      if (['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)) return callback(null, true)
      callback(new Error('仅支持 PNG / JPEG / WebP 图片'))
    },
  })

  app.post('/api/ai/generate-image', authRequired, aiLimiter, async (req, res) => {
    const startedAt = Date.now()
    try {
      const balance = getUserCoins(req.user.id)
      if (!balance || balance.coins < IMAGE_GEN_BADGE_COST) {
        return res.status(402).json({ error: `徽章余额不足，需要 ${IMAGE_GEN_BADGE_COST} 徽章` })
      }
      const { prompt, style, width, height, steps, seed } = req.body || {}
      const { invoke } = require('../services/ai/providerFactory')
      const generated = await invoke('image', 'generateImage', {
        prompt: prompt || '',
        style: style || '真实风格',
        width: parseInt(width) || 1024,
        height: parseInt(height) || 1024,
        steps: parseInt(steps) || 20,
        seed: seed !== undefined ? parseInt(seed) : undefined,
      })
      // generated.result is a Buffer — save to disk
      const buf = generated.result
      const ext = buf[0] === 0xFF && buf[1] === 0xD8 ? 'jpg' : 'png'
      const filename = "ai_txt2img_" + Date.now() + "_" + Math.random().toString(36).slice(2,8) + "." + ext
      const dest = path.join(__dirname, '..', 'uploads', 'ai-images', filename)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, buf)
      const url = '/uploads/ai-images/' + filename
      const spent = updateUserCoins(req.user.id, -IMAGE_GEN_BADGE_COST, 'spend', 'AI文生图')
      writeLog(req.user.id, 'imageGeneration', IMAGE_GEN_BADGE_COST, true, startedAt, generated.provider, 'txt2img')
      res.json({
        url,
        provider: generated.provider,
        fallbackUsed: generated.fallbackUsed,
        balance: spent.balance,
        cost: IMAGE_GEN_BADGE_COST,
        disclaimer: DISCLAIMER,
      })
    } catch (err) {
      updateUserCoins(req.user.id, IMAGE_GEN_BADGE_COST, 'refund', 'AI文生图退款')
      writeLog(req.user.id, 'imageGeneration', 10, false, startedAt, '', '', err)
      res.status(500).json({ error: err.message || '图片生成失败' })
    }
  })

  // ── Image Generation (img2img) ──
  app.post('/api/ai/generate-image-from-image', authRequired, aiLimiter, imageUpload.single('image'), async (req, res) => {
    const startedAt = Date.now()
    try {
      if (!req.file) return res.status(400).json({ error: '请上传一张图片' })
      const balance = getUserCoins(req.user.id)
      if (!balance || balance.coins < IMAGE_GEN_BADGE_COST) {
        return res.status(402).json({ error: `徽章余额不足，需要 ${IMAGE_GEN_BADGE_COST} 徽章` })
      }
      const { prompt, style, denoise, steps, seed } = req.body || {}
      const { invoke } = require('../services/ai/providerFactory')
      const generated = await invoke('image', 'generateImageFromImage', {
        prompt: prompt || '',
        style: style || '真实风格',
        imageBuffer: req.file.buffer,
        denoise: parseFloat(denoise) || 0.65,
        steps: parseInt(steps) || 25,
        seed: seed !== undefined ? parseInt(seed) : undefined,
      })
      // generated.result is a Buffer — save to disk
      const buf = generated.result
      const ext = buf[0] === 0xFF && buf[1] === 0xD8 ? 'jpg' : 'png'
      const filename = "ai_img2img_" + Date.now() + "_" + Math.random().toString(36).slice(2,8) + "." + ext
      const dest = path.join(__dirname, '..', 'uploads', 'ai-images', filename)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, buf)
      const url = '/uploads/ai-images/' + filename
      const spent = updateUserCoins(req.user.id, -IMAGE_GEN_BADGE_COST, 'spend', 'AI图生图')
      writeLog(req.user.id, 'img2imgGeneration', IMAGE_GEN_BADGE_COST, true, startedAt, generated.provider, 'img2img')
      res.json({
        url,
        provider: generated.provider,
        fallbackUsed: generated.fallbackUsed,
        balance: spent.balance,
        cost: IMAGE_GEN_BADGE_COST,
        disclaimer: DISCLAIMER,
      })
    } catch (err) {
      updateUserCoins(req.user.id, IMAGE_GEN_BADGE_COST, 'refund', 'AI图生图退款')
      writeLog(req.user.id, 'img2imgGeneration', 10, false, startedAt, '', '', err)
      res.status(500).json({ error: err.message || '图片生成失败' })
    }
  })

  // ── Admin: AI Provider Config ──
  app.post('/api/ai/config', authRequired, roleRequired('admin'), async (req, res) => {
    try {
      await updateConfig(req.body)
      res.json({ ok: true })
    } catch (err) {
      res.status(400).json({ error: err.message })
    }
  })

  app.get('/api/ai/config', authRequired, roleRequired('admin'), (req, res) => {
    res.json(getPublicConfig())
  })

}
