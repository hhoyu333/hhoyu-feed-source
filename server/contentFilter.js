/**
 * 内容敏感词过滤中间件
 * 前后端双保险：前端拦截 + 后端二次过滤
 * Phase 3: 使用 Aho-Corasick 自动机 + 文本归一化防绕过
 */
const fs = require('fs')
const path = require('path')
const db = require('./db')
const { matchSensitive, getWords, addWord, removeWord } = require('./acFilter')

// 保留旧 API 兼容
let sensitiveWords = []

// 同步加载敏感词列表（用于前端展示等旧代码兼容）
try {
  const wordsPath = path.join(__dirname, 'sensitive-words.json')
  sensitiveWords = JSON.parse(fs.readFileSync(wordsPath, 'utf8'))
} catch (e) {
  console.warn('[ContentFilter] 敏感词库加载失败:', e.message)
}

// AC 自动机已由 acFilter.js 在 require 时自动加载

function containsSensitiveWords(text) {
  if (!text || typeof text !== 'string') return null
  return matchSensitive(text)  // 使用 AC 自动机
}

/**
 * 内容过滤中间件
 * 检查 req.body.content 和 req.body.comment 等文本字段
 */
function contentFilter(req, res, next) {
  // 要检查的文本字段列表
  const textFields = ['content', 'text', 'comment', 'message', 'title', 'description', 'reason', 'articleTitle', 'articleText']
  
  for (const field of textFields) {
    if (!req.body || typeof req.body !== 'object') continue
    const value = req.body[field]
    if (!value || typeof value !== 'string') continue
    const hit = matchSensitive(value)
    if (hit) {
      // ☆ 审计日志：记录被拦截的内容
      try {
        const userId = req.user?.id || null
        db.prepare(`
          INSERT INTO audit_logs (user_id, action, target_type, content_snapshot, ip_address, user_agent, metadata)
          VALUES (?, 'content_blocked', 'post', ?, ?, ?, ?)
        `).run(
          userId,
          value.slice(0, 5000),
          req.ip || 'unknown',
          (req.headers && req.headers['user-agent']) || 'unknown',
          JSON.stringify({ sensitiveWord: hit, field, route: req.originalUrl })
        )
      } catch (e) { console.error('[Audit] 拦截日志写入失败:', e.message) }

      return res.status(400).json({ 
        error: `内容包含敏感词，请修改后重试`,
      })
    }
  }
  
  next()
}

module.exports = { contentFilter, containsSensitiveWords, sensitiveWords, getWords, addWord, removeWord }
