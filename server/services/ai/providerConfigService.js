const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const CONFIG_PATH = path.join(__dirname, '..', '..', 'ai-provider-config.enc')
const SETTINGS = [
  'AI_TEXT_PROVIDER',
  'AI_IMAGE_PROVIDER',
  'AI_TEXT_FALLBACK_PROVIDER',
  'AI_IMAGE_FALLBACK_PROVIDER',
  'AI_PROVIDER_TIMEOUT_MS',
  'OPENAI_API_KEY',
  'OPENAI_TEXT_MODEL',
  'OPENAI_IMAGE_MODEL',
  'DEEPSEEK_API_KEY',
  'DEEPSEEK_BASE_URL',
  'DEEPSEEK_MODEL',
  'DEEPSEEK_VISION_ENABLED',
  'QWEN_API_KEY',
  'QWEN_BASE_URL',
  'QWEN_MODEL',
  'QWEN_VISION_ENABLED',
  'VOLCENGINE_API_KEY',
  'VOLCENGINE_IMAGE_ENDPOINT',
  'VOLCENGINE_IMAGE_MODEL',
  'STABLE_DIFFUSION_ENDPOINT',
  'STABLE_DIFFUSION_API_KEY',
  'COMFYUI_ENDPOINT',
  'COMFYUI_API_KEY',
]
const SECRET_SETTINGS = new Set([
  'OPENAI_API_KEY',
  'DEEPSEEK_API_KEY',
  'QWEN_API_KEY',
  'VOLCENGINE_API_KEY',
  'STABLE_DIFFUSION_API_KEY',
  'COMFYUI_API_KEY',
])

function encryptionKey() {
  const value = process.env.AI_CONFIG_ENCRYPTION_KEY || process.env.JWT_SECRET
  if (!value) throw new Error('AI 配置加密密钥未设置')
  return crypto.createHash('sha256').update(value).digest()
}

function readStoredConfig() {
  try {
    const encrypted = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      encryptionKey(),
      Buffer.from(encrypted.iv, 'base64')
    )
    decipher.setAuthTag(Buffer.from(encrypted.tag, 'base64'))
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(encrypted.content, 'base64')),
      decipher.final(),
    ]).toString('utf8')
    return JSON.parse(plaintext)
  } catch {
    return {}
  }
}

function saveStoredConfig(config) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const content = Buffer.concat([cipher.update(JSON.stringify(config), 'utf8'), cipher.final()])
  const encrypted = {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    content: content.toString('base64'),
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(encrypted), { encoding: 'utf8', mode: 0o600 })
}

function getValue(name, fallback = '') {
  if (process.env[name] !== undefined && process.env[name] !== '') return process.env[name]
  const stored = readStoredConfig()
  return stored[name] !== undefined && stored[name] !== '' ? stored[name] : fallback
}

function getPublicConfig() {
  const stored = readStoredConfig()
  const result = {}
  for (const name of SETTINGS) {
    if (SECRET_SETTINGS.has(name)) {
      result[name] = ''
      result[`${name}_CONFIGURED`] = Boolean(process.env[name] || stored[name])
      result[`${name}_SOURCE`] = process.env[name] ? 'environment' : stored[name] ? 'admin' : ''
    } else {
      result[name] = process.env[name] || stored[name] || ''
      result[`${name}_LOCKED`] = Boolean(process.env[name])
    }
  }
  return result
}

function updateConfig(input) {
  const stored = readStoredConfig()
  for (const name of SETTINGS) {
    if (!(name in input) || process.env[name]) continue
    const value = typeof input[name] === 'string' ? input[name].trim() : ''
    if (SECRET_SETTINGS.has(name) && !value) continue
    stored[name] = value
  }
  saveStoredConfig(stored)
  return getPublicConfig()
}

module.exports = { getValue, getPublicConfig, updateConfig }
