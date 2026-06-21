/**
 * 邮件验证码服务
 * 个人开发者无需公司资质即可使用（QQ邮箱/163邮箱 SMTP）
 * 
 * 配置方法：
 * 1. QQ邮箱 → 设置 → 账户 → 开启 POP3/SMTP 服务 → 获取授权码
 * 2. 163邮箱 → 设置 → POP3/SMTP/IMAP → 开启 → 新增授权码
 * 3. 将 SMTP 配置填入管理面板「服务配置」
 */

const nodemailer = require('nodemailer')
const fs = require('fs')
const path = require('path')

// 从管理面板配置中读取 SMTP 设置
function loadConfig() {
  try {
    const configPath = path.join(__dirname, 'config.json')
    return JSON.parse(fs.readFileSync(configPath, 'utf8'))
  } catch { return {} }
}

let _transporter = null
let _lastConfig = null

function getTransporter() {
  const config = loadConfig()
  const smtp = config.smtp || {}
  
  // Check if config changed
  const configKey = JSON.stringify(smtp)
  if (_transporter && _lastConfig === configKey) return _transporter
  
  if (!smtp.host || !smtp.user || !smtp.pass) return null
  
  _transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port || 465,
    secure: smtp.secure !== false,
    auth: { user: smtp.user, pass: smtp.pass },
  })
  _lastConfig = configKey
  return _transporter
}

/**
 * 发送验证码邮件
 * @param {string} to - 收件人邮箱
 * @param {string} code - 6位验证码
 */
async function sendVerificationEmail(to, code) {
  const transporter = getTransporter()
  if (!transporter) {
    // SMTP 未配置时不报错，验证码打印到控制台（开发模式）
    console.log(`[Email-DEV] 验证码发送到 ${to}: ${code}`)
    return { success: true, dev: true }
  }

  const config = loadConfig()
  const fromName = config.siteName || 'HHOYU'
  
  try {
    await transporter.sendMail({
      from: `"${fromName}" <${config.smtp.user}>`,
      to,
      subject: `【${fromName}】邮箱验证码`,
      html: `
        <div style="max-width:480px;margin:0 auto;padding:24px;font-family:Arial,sans-serif">
          <h2 style="color:#1d4ed8">${fromName} 邮箱验证</h2>
          <p>您的验证码是：</p>
          <div style="background:#eff6ff;border-radius:8px;padding:16px;text-align:center;margin:16px 0">
            <span style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#1d4ed8">${code}</span>
          </div>
          <p style="color:#6b7280;font-size:13px">验证码 5 分钟内有效，请勿泄露给他人。</p>
          <hr style="border:none;border-top:1px solid #e5e7eb;margin:16px 0">
          <p style="color:#9ca3af;font-size:11px">此邮件由系统自动发送，请勿回复。</p>
        </div>
      `,
    })
    console.log(`[Email] 验证码已发送到 ${to}`)
    return { success: true }
  } catch (err) {
    console.error('[Email] 发送失败:', err.message)
    return { error: '邮件发送失败，请稍后再试' }
  }
}

/**
 * 发送自定义邮件
 */
async function sendEmail({ to, subject, html }) {
  const transporter = getTransporter()
  if (!transporter) return { error: 'SMTP 未配置' }

  const config = loadConfig()
  const fromName = config.siteName || 'HHOYU'
  
  try {
    await transporter.sendMail({
      from: `"${fromName}" <${config.smtp.user}>`,
      to, subject, html,
    })
    return { success: true }
  } catch (err) {
    console.error('[Email] 发送失败:', err.message)
    return { error: err.message }
  }
}

module.exports = { sendVerificationEmail, sendEmail, loadConfig }
