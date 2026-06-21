/**
 * 图片内容审核中间件
 * 使用 nsfwjs (TensorFlow.js) 进行 NSFW 检测
 * 开源项目: https://github.com/infinitered/nsfwjs
 * 无需外部 API，纯本地运行
 */

const fs = require('fs')
const path = require('path')

let _model = null
let _modelLoading = false
let _modelError = null
let _tf = null
let _nsfwjs = null

// NSFW classification thresholds
const THRESHOLDS = {
  Porn: 0.5,     // > 50% porn → block
  Hentai: 0.5,   // > 50% hentai → block
  Sexy: 0.8,     // > 80% sexy → block (high threshold to avoid false positives)
  // Drawing and Neutral are always allowed
}

/**
 * Load the NSFW model (lazy, cached)
 */
async function getModel() {
  if (_model) return _model
  if (_modelError) throw _modelError
  if (_modelLoading) {
    // Wait for ongoing load
    await new Promise(resolve => setTimeout(resolve, 100))
    return getModel()
  }

  _modelLoading = true
  try {
    if (!_tf || !_nsfwjs) {
      if (process.platform === 'win32') {
        const tfDllDir = path.join(__dirname, 'node_modules', '@tensorflow', 'tfjs-node', 'deps', 'lib')
        if (fs.existsSync(tfDllDir) && !(process.env.PATH || '').includes(tfDllDir)) {
          process.env.PATH = `${tfDllDir};${process.env.PATH || ''}`
        }
      }
      _tf = require('@tensorflow/tfjs-node')
      _nsfwjs = require('nsfwjs')
    }
    console.log('[ImageMod] 正在加载 NSFW 检测模型...')
    _model = await _nsfwjs.load()
    console.log('[ImageMod] NSFW 模型加载完成')
    return _model
  } catch (err) {
    _modelError = err
    console.error('[ImageMod] NSFW 模型加载失败:', err.message)
    console.warn('[ImageMod] 图片审核功能将不可用，但不影响文本审核')
    throw err
  } finally {
    _modelLoading = false
  }
}

/**
 * Classify a single image file
 * @param {string} filePath - path to image file
 * @returns {{ safe: boolean, predictions: Array, blocked: string|null }}
 */
async function classifyImage(filePath) {
  try {
    // Check if file exists and is readable
    if (!fs.existsSync(filePath)) {
      return { safe: true, predictions: [], blocked: null, error: 'file not found' }
    }

    const model = await getModel()
    if (!model) {
      // Model failed to load — allow the image (fail open to not block legitimate posts)
      console.warn('[ImageMod] 模型未加载，跳过审核')
      return { safe: true, predictions: [], blocked: null, warning: 'model unavailable' }
    }

    // Read image as buffer
    const buffer = fs.readFileSync(filePath)
    const image = await _tf.node.decodeImage(buffer, 3)
    
    // Classify
    const predictions = await model.classify(image)
    image.dispose()

    // Check against thresholds
    let blocked = null
    for (const pred of predictions) {
      const threshold = THRESHOLDS[pred.className]
      if (threshold && pred.probability > threshold) {
        blocked = pred.className
        break
      }
    }

    return {
      safe: !blocked,
      predictions: predictions.map(p => ({
        className: p.className,
        probability: Math.round(p.probability * 100) / 100
      })),
      blocked,
    }
  } catch (err) {
    console.error('[ImageMod] 图片分类失败:', err.message)
    // Fail open — don't block posts due to moderation errors
    return { safe: true, predictions: [], blocked: null, error: err.message }
  }
}

/**
 * Express middleware: check uploaded images for NSFW content
 * Expects req.files to be available (multer processed)
 */
async function imageModeration(req, res, next) {
  const files = []
  if (req.files?.images) files.push(...req.files.images)
  if (req.files?.video) files.push(...req.files.video)
  if (req.file) files.push(req.file)

  if (files.length === 0) return next()

  try {
    for (const file of files) {
      // Only check images (skip videos — video moderation is more complex)
      if (!file.mimetype || !file.mimetype.startsWith('image/')) continue

      const result = await classifyImage(file.path)
      
      if (!result.safe) {
        // Log to audit
        const { logAction } = require('./audit')
        const { getRequestInfo } = require('./audit')
        const { ip, userAgent } = getRequestInfo(req)
        logAction({
          userId: req.user?.id || null,
          action: 'image_blocked',
          targetType: 'post',
          contentSnapshot: `NSFW: ${result.blocked}`,
          ip,
          userAgent,
          metadata: { 
            fileName: file.originalname,
            blockedCategory: result.blocked,
            predictions: result.predictions
          }
        })

        // Clean up blocked file
        try { fs.unlinkSync(file.path) } catch {}

        return res.status(400).json({
          error: `图片包含不适宜内容（${result.blocked}），请更换图片`,
          code: 'NSFW_IMAGE'
        })
      }
    }
    next()
  } catch (err) {
    console.error('[ImageMod] 审核过程异常:', err.message)
    next() // Fail open
  }
}

module.exports = { classifyImage, imageModeration, getModel }
