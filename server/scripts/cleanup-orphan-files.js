#!/usr/bin/env node
/**
 * 孤儿文件清理脚本 (Orphan File Cleanup)
 *
 * 扫描 uploads/ 目录，删除未被任何帖子/头像/身份证引用的文件。
 * 安全：dry-run 模式默认开启，加 --execute 才真正删除。
 *
 * 用法:
 *   node server/scripts/cleanup-orphan-files.js           # dry-run（仅报告）
 *   node server/scripts/cleanup-orphan-files.js --execute # 真正删除
 *   node server/scripts/cleanup-orphan-files.js --older-than 30  # 仅清理 30 天前的文件
 *
 * 建议: 通过 cron 每周运行一次 dry-run，每月运行一次 execute。
 */

const Database = require('better-sqlite3')
const path = require('path')
const fs = require('fs')

const DB_PATH = path.join(__dirname, '..', 'data.db')
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads')
const DRY_RUN = !process.argv.includes('--execute')

// Parse --older-than <days>
const olderIdx = process.argv.indexOf('--older-than')
const OLDER_THAN_DAYS = olderIdx !== -1 ? parseInt(process.argv[olderIdx + 1]) || 0 : 0

function main() {
  if (!fs.existsSync(DB_PATH)) {
    console.error('[cleanup] Database not found:', DB_PATH)
    process.exit(1)
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    console.log('[cleanup] Uploads directory not found, nothing to do.')
    process.exit(0)
  }

  const db = new Database(DB_PATH)
  db.pragma('journal_mode = WAL')

  // ── Collect all referenced file paths ──
  const referenced = new Set()

  // Posts: images (JSON array) + video_url
  const posts = db.prepare(
    "SELECT images, video_url, article_html FROM posts WHERE is_deleted = 0 OR deleted_at >= datetime('now', 'localtime', '-180 days')"
  ).all()
  for (const p of posts) {
    // images: JSON array like ["/uploads/abc.webp", "/uploads/def.webp"]
    try {
      const imgs = JSON.parse(p.images || '[]')
      for (const img of imgs) {
        if (img) referenced.add(path.basename(img))
      }
    } catch {}
    // video_url: "/uploads/video.mp4"
    if (p.video_url) {
      referenced.add(path.basename(p.video_url))
      // video thumbnail: video_thumb.jpg
      const thumbName = path.basename(p.video_url).replace(/\.\w+$/, '_thumb.jpg')
      referenced.add(thumbName)
    }
    const inlineImagePattern = /\/uploads\/([a-zA-Z0-9_.-]+)/g
    let inlineImageMatch
    while ((inlineImageMatch = inlineImagePattern.exec(p.article_html || ''))) {
      referenced.add(inlineImageMatch[1])
    }
  }

  // Users: avatar + id_card_front + id_card_back
  const users = db.prepare('SELECT avatar, id_card_front, id_card_back FROM users WHERE is_active = 1').all()
  for (const u of users) {
    if (u.avatar) referenced.add(path.basename(u.avatar))
    if (u.id_card_front) referenced.add(path.basename(u.id_card_front))
    if (u.id_card_back) referenced.add(path.basename(u.id_card_back))
  }

  // Also keep idcards/ directory files referenced by id_card_front/back (full paths like /uploads/idcards/xxx)
  const idcardUsers = db.prepare('SELECT id_card_front, id_card_back FROM users WHERE is_active = 1 AND (id_card_front IS NOT NULL OR id_card_back IS NOT NULL)').all()
  for (const u of idcardUsers) {
    if (u.id_card_front) referenced.add('idcards/' + path.basename(u.id_card_front))
    if (u.id_card_back) referenced.add('idcards/' + path.basename(u.id_card_back))
  }

  db.close()

  console.log(`[cleanup] Referenced files: ${referenced.size}`)
  console.log(`[cleanup] Mode: ${DRY_RUN ? 'DRY-RUN (no deletions)' : 'EXECUTE (will delete)'}`)
  if (OLDER_THAN_DAYS > 0) {
    console.log(`[cleanup] Only files older than ${OLDER_THAN_DAYS} days`)
  }

  // ── Walk uploads directory ──
  let deletedCount = 0
  let deletedSize = 0
  let keptCount = 0
  const cutoffTime = OLDER_THAN_DAYS > 0 ? Date.now() - OLDER_THAN_DAYS * 86400_000 : 0

  function walkDir(dir, relativePath = '') {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      const relPath = relativePath ? `${relativePath}/${entry.name}` : entry.name

      if (entry.isDirectory()) {
        walkDir(fullPath, relPath)
        continue
      }

      // Check if file is referenced
      if (referenced.has(relPath) || referenced.has(entry.name)) {
        keptCount++
        continue
      }

      // Check age filter
      if (OLDER_THAN_DAYS > 0) {
        const stat = fs.statSync(fullPath)
        if (stat.mtimeMs > cutoffTime) {
          keptCount++
          continue
        }
      }

      const stat = fs.statSync(fullPath)
      console.log(`[cleanup] ${DRY_RUN ? '[DRY-RUN]' : '[DELETE]'} ${relPath} (${(stat.size / 1024).toFixed(1)} KB)`)
      deletedCount++
      deletedSize += stat.size

      if (!DRY_RUN) {
        try {
          fs.unlinkSync(fullPath)
        } catch (err) {
          console.error(`[cleanup] Failed to delete ${relPath}:`, err.message)
        }
      }
    }
  }

  walkDir(UPLOADS_DIR)

  // ── Remove empty subdirectories ──
  if (!DRY_RUN) {
    const subdirs = fs.readdirSync(UPLOADS_DIR, { withFileTypes: true })
    for (const entry of subdirs) {
      if (entry.isDirectory()) {
        const subdirPath = path.join(UPLOADS_DIR, entry.name)
        try {
          const remaining = fs.readdirSync(subdirPath)
          if (remaining.length === 0) {
            fs.rmdirSync(subdirPath)
            console.log(`[cleanup] Removed empty directory: ${entry.name}/`)
          }
        } catch {}
      }
    }
  }

  console.log(`\n[cleanup] Summary:`)
  console.log(`  Kept:     ${keptCount} files`)
  console.log(`  Orphaned: ${deletedCount} files (${(deletedSize / 1024 / 1024).toFixed(2)} MB)`)
  if (DRY_RUN) {
    console.log(`  Run with --execute to actually delete.`)
  }
}

main()
