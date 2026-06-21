/**
 * 审计日志模块 — 合规要求：记录所有用户操作日志
 * 根据《网络安全法》第21条，日志留存不少于六个月（180天）
 */
const db = require('./db')
const fs = require('fs')
const path = require('path')

/**
 * 写入一条审计日志
 * @param {Object} opts
 * @param {number} opts.userId - 操作用户ID
 * @param {string} opts.action - 操作类型 (post.create, post.delete, comment.create, login, register, content_blocked, user.delete, report.handle, etc.)
 * @param {string} [opts.targetType] - 操作对象类型 (post, comment, user, message, report)
 * @param {number} [opts.targetId] - 操作对象ID
 * @param {string} [opts.contentSnapshot] - 操作内容快照（删除前的内容原文）
 * @param {string} [opts.ip] - 操作IP地址
 * @param {string} [opts.userAgent] - 浏览器User-Agent
 * @param {Object} [opts.metadata] - 扩展元数据（JSON对象）
 */
function logAction({ userId, action, targetType, targetId, contentSnapshot, ip, userAgent, metadata }) {
  try {
    db.prepare(`
      INSERT INTO audit_logs (user_id, action, target_type, target_id, content_snapshot, ip_address, user_agent, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId || null,
      action,
      targetType || null,
      targetId || null,
      contentSnapshot || null,
      ip || null,
      userAgent || null,
      JSON.stringify(metadata || {})
    )
  } catch (err) {
    // 审计日志写入失败不中断主流程，但输出错误以便排查
    console.error('[Audit] 审计日志写入失败:', err.message)
  }
}

/**
 * 从 Express request 提取客户端信息
 */
function getRequestInfo(req) {
  return {
    ip: req.ip || req.socket?.remoteAddress || 'unknown',
    userAgent: (req.headers && req.headers['user-agent']) || 'unknown'
  }
}

function removeRetainedMedia(post) {
  let images = []
  try { images = JSON.parse(post.images || '[]') } catch {}
  for (const imageUrl of images) {
    if (imageUrl && imageUrl.startsWith('/uploads/')) {
      try { fs.unlinkSync(path.join(__dirname, imageUrl)) } catch {}
    }
  }
  if (post.video_url && post.video_url.startsWith('/uploads/')) {
    const videoName = path.basename(post.video_url)
    const thumbnailName = videoName.replace(/\.[^.]+$/, '_thumb.jpg')
    try { fs.unlinkSync(path.join(__dirname, 'uploads', videoName)) } catch {}
    try { fs.unlinkSync(path.join(__dirname, 'uploads', thumbnailName)) } catch {}
  }
}

/**
 * 清理超过保留期的审计日志
 * @param {number} retentionDays - 保留天数，默认 180 天（6个月）
 */
function cleanupOldLogs(retentionDays = 180) {
  try {
    const expiredPosts = db.prepare(
      "SELECT id, images, video_url FROM posts WHERE is_deleted = 1 AND deleted_at < datetime('now', 'localtime', ?)"
    ).all(`-${retentionDays} days`)
    for (const post of expiredPosts) removeRetainedMedia(post)

    const purgedContent = db.prepare(
      "UPDATE posts SET content = '', images = '[]', video_url = '', article_title = '', article_html = '' WHERE is_deleted = 1 AND deleted_at < datetime('now', 'localtime', ?) AND (content != '' OR images != '[]' OR video_url != '' OR article_title != '' OR article_html != '')"
    ).run(`-${retentionDays} days`)
    const purgedReplies = db.prepare(
      "DELETE FROM post_replies WHERE post_id IN (SELECT id FROM posts WHERE is_deleted = 1 AND deleted_at < datetime('now', 'localtime', ?))"
    ).run(`-${retentionDays} days`)
    const result = db.prepare(
      "DELETE FROM audit_logs WHERE created_at < datetime('now', 'localtime', ?)"
    ).run(`-${retentionDays} days`)
    if (purgedContent.changes > 0 || purgedReplies.changes > 0) {
      console.log(`[Audit] 清理了 ${purgedContent.changes} 条过期删除卡片内容和 ${purgedReplies.changes} 条关联回复`)
    }
    if (result.changes > 0) {
      console.log(`[Audit] 清理了 ${result.changes} 条过期审计日志（超过 ${retentionDays} 天）`)
    }
  } catch (err) {
    console.error('[Audit] 日志清理失败:', err.message)
  }
}

module.exports = { logAction, getRequestInfo, cleanupOldLogs }
