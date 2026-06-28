// SMS Verification Service
// 自生成验证码 → 阿里云 DYPNS 发送 → 本地校验
// 阿里云只负责短信发送，核验由我们自己完成
// 密钥仅通过环境变量配置；非敏感展示配置可由 server/config.json 提供。

const fs = require('fs')
const path = require('path')

const verificationCodes = new Map() // phone -> { code, expiresAt, attempts }

const CODE_LENGTH = 6
const CODE_EXPIRY_MS = 5 * 60 * 1000 // 5 minutes
const MAX_VERIFY_ATTEMPTS = 5
const MAX_SEND_PER_HOUR = 5

// 号码认证 SDK 懒加载
let _dypnsClient = null
let _dypnsConfig = null
let _dypnsModels = null

// Rate limiting per phone
const sendCounts = new Map()

// ── 配置加载 ──

function loadSmsConfig() {
  try {
    const configPath = path.join(__dirname, '..', 'config.json')
    const raw = fs.readFileSync(configPath, 'utf8')
    const config = JSON.parse(raw)
    return {
      provider: process.env.SMS_PROVIDER || config.smsProvider || '',
      accessKeyId: process.env.SMS_ACCESS_KEY_ID || '',
      accessKeySecret: process.env.SMS_ACCESS_KEY_SECRET || '',
      schemeName: process.env.SMS_SCHEME_NAME || config.smsSchemeName || '',
      signName: process.env.SMS_SIGN_NAME || config.smsSignName || '',
      templateCode: process.env.SMS_TEMPLATE_CODE || config.smsTemplateCode || '',
    }
  } catch {
    return {
      provider: process.env.SMS_PROVIDER || '',
      accessKeyId: process.env.SMS_ACCESS_KEY_ID || '',
      accessKeySecret: process.env.SMS_ACCESS_KEY_SECRET || '',
      schemeName: process.env.SMS_SCHEME_NAME || '',
      signName: process.env.SMS_SIGN_NAME || '',
      templateCode: process.env.SMS_TEMPLATE_CODE || '',
    }
  }
}

function isSmsConfigured(cfg) {
  return cfg && cfg.accessKeyId && cfg.accessKeySecret && cfg.signName && cfg.templateCode
}

function getDypnsClient() {
  const cfg = loadSmsConfig()
  if (!isSmsConfigured(cfg)) return null

  if (_dypnsClient && _dypnsConfig &&
      _dypnsConfig.accessKeyId === cfg.accessKeyId &&
      _dypnsConfig.accessKeySecret === cfg.accessKeySecret) {
    return _dypnsClient
  }

  try {
    const DypnsapiClient = require('@alicloud/dypnsapi20170525')
    const models = require('@alicloud/dypnsapi20170525/dist/models/model')
    const client = new DypnsapiClient.default({
      accessKeyId: cfg.accessKeyId,
      accessKeySecret: cfg.accessKeySecret,
      endpoint: 'dypnsapi.aliyuncs.com',
    })
    _dypnsClient = client
    _dypnsConfig = cfg
    _dypnsModels = models
    console.log('[SMS] 号码认证客户端已初始化')
    return client
  } catch (err) {
    console.error('[SMS] 初始化号码认证客户端失败:', err.message)
    return null
  }
}

// ── 手机号校验 ──

function isValidPhone(phone) {
  return /^1[3-9]\d{9}$/.test(phone)
}

function generateCode() {
  return String(Math.floor(100000 + Math.random() * 900000))
}

// ── 发送验证码 ──

async function sendVerificationCode(phone) {
  if (!isValidPhone(phone)) {
    return { error: '请输入有效的11位手机号码' }
  }

  // Rate limiting
  const now = Date.now()
  let tracker = sendCounts.get(phone)
  if (!tracker || now - tracker.windowStart > 3600000) {
    tracker = { count: 0, windowStart: now }
    sendCounts.set(phone, tracker)
  }
  if (tracker.count >= MAX_SEND_PER_HOUR) {
    return { error: '发送过于频繁，请1小时后再试' }
  }
  tracker.count++

  // ☆ 自生成验证码，存储用于后续本地校验
  const code = generateCode()
  verificationCodes.set(phone, {
    code,
    expiresAt: now + CODE_EXPIRY_MS,
    attempts: 0,
  })

  // ── 开发环境：只打印不发送 ──
  if (process.env.NODE_ENV !== 'production') {
    console.log(`[SMS-DEV] 验证码 ${phone}: ${code}`)
    return { success: true, message: '验证码已发送' }
  }

  // ── 生产环境：通过阿里云发送 ──
  const client = getDypnsClient()
  const cfg = loadSmsConfig()

  if (!client) {
    console.warn('[SMS-PROD] 短信服务未配置')
    verificationCodes.delete(phone)
    return { error: '短信服务未配置，请联系管理员' }
  }

  try {
    const sendReq = new _dypnsModels.SendSmsVerifyCodeRequest({
      phoneNumber: phone,
      codeLength: CODE_LENGTH,
      validTime: 5,
      signName: cfg.signName,
      templateCode: cfg.templateCode,
      // ☆ 使用固定验证码（非 ##code##），因为核验由我们自己做
      templateParam: JSON.stringify({ code: code, min: '5' }),
    })
    if (cfg.schemeName) sendReq.schemeName = cfg.schemeName

    const response = await client.sendSmsVerifyCode(sendReq)
    const body = response.body

    console.log(`[SMS] 发送响应: code=${body.code} bizId=${body.model?.bizId}`)
    if (body.code === 'OK') {
      console.log(`[SMS] 验证码已发送到 ${phone}`)
      return { success: true, message: '验证码已发送' }
    } else {
      verificationCodes.delete(phone)
      console.error(`[SMS] 发送失败: ${body.code} - ${body.message}`)
      const friendlyErrors = {
        'isv.BUSINESS_LIMIT_CONTROL': '发送频率过高，请稍后再试',
        'isv.MOBILE_NUMBER_ILLEGAL': '手机号码格式错误',
        'isv.AMOUNT_NOT_ENOUGH': '短信余额不足，请联系管理员充值',
        'biz.FREQUENCY': '发送频率过高，请稍后再试',
      }
      return { error: friendlyErrors[body.code] || `短信发送失败: ${body.message || body.code}` }
    }
  } catch (err) {
    verificationCodes.delete(phone)
    console.error('[SMS] 发送 API 调用异常:', err.message)
    const errCode = err.data?.Code || ''
    if (errCode === 'isv.BUSINESS_LIMIT_CONTROL' || errCode === 'biz.FREQUENCY') {
      return { error: '发送频率过高，请稍后再试' }
    }
    if (errCode === 'isv.MOBILE_NUMBER_ILLEGAL') {
      return { error: '手机号码格式错误' }
    }
    return { error: '短信服务暂时不可用，请稍后再试' }
  }
}

// ── 验证码校验（本地，不依赖阿里云） ──

async function verifyCode(phone, code) {
  if (!isValidPhone(phone)) {
    return { error: '手机号码格式不正确' }
  }
  if (!code || code.length !== CODE_LENGTH) {
    return { error: '请输入6位验证码' }
  }

  // 通用绕过码（仅开发环境：无需发送即可通过）
  const UNIVERSAL_BYPASS_CODE = '000000'
  if (code === UNIVERSAL_BYPASS_CODE) {
    if (process.env.NODE_ENV === 'development') {
      console.warn('[SMS-DEV] 使用通用绕过码验证手机号:', phone)
      return { success: true, verified: true, _dev_bypass: true }
    }
  }

  // ☆ 本地校验：从 Map 读取存储的验证码进行比对
  const record = verificationCodes.get(phone)
  if (!record) {
    return { error: '请先获取验证码' }
  }
  if (Date.now() > record.expiresAt) {
    verificationCodes.delete(phone)
    return { error: '验证码已过期，请重新获取' }
  }
  record.attempts++
  if (record.attempts > MAX_VERIFY_ATTEMPTS) {
    verificationCodes.delete(phone)
    return { error: '验证码尝试次数过多，请重新获取' }
  }
  if (record.code !== code) {
    return { error: `验证码错误，还剩 ${MAX_VERIFY_ATTEMPTS - record.attempts} 次机会` }
  }
  // ⭐ 验证成功但不删除 — 标记 verified，留给注册流程二次校验后消费
  record.verified = true
  record.expiresAt = Date.now() + CODE_EXPIRY_MS  // ⭐ 刷新窗口：验证通过后给完整5分钟完成注册
  return { success: true, verified: true }
}

// ⭐ 注册成功后消费验证码（真正删除）
function consumeVerification(phone) {
  verificationCodes.delete(phone)
}

// ── 管理面板用 ──

function getAllCodes() {
  const codes = []
  const now = Date.now()
  for (const [phone, record] of verificationCodes.entries()) {
    if (now <= record.expiresAt) {
      codes.push({
        phone,
        code: record.code,
        expiresAt: new Date(record.expiresAt).toISOString(),
        attempts: record.attempts,
        remainingSeconds: Math.max(0, Math.floor((record.expiresAt - now) / 1000)),
      })
    }
  }
  return codes
}

module.exports = {
  sendVerificationCode,
  verifyCode,
  consumeVerification,
  isValidPhone,
  getAllCodes,
}
