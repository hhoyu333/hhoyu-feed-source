#!/usr/bin/env node
/**
 * Migrate base64 avatars from database to filesystem.
 *
 * Reads all users with data: URI avatars, extracts & compresses them
 * via sharp (128x128, WebP q70), saves to server/uploads/, updates DB.
 *
 * Run: node scripts/migrate-avatars.js
 */

const path = require('path')
const fs = require('fs')
const sharp = require('sharp')

const db = require('../server/db')
const UPLOADS_DIR = path.join(__dirname, '..', 'server', 'uploads')

async function migrate() {
  const users = db.prepare(
    "SELECT id, avatar FROM users WHERE avatar IS NOT NULL AND avatar != '' AND avatar LIKE 'data:%'"
  ).all()

  console.log(`Found ${users.length} users with base64 avatars\n`)

  let migrated = 0
  let totalBytesSaved = 0

  for (const user of users) {
    const { id, avatar } = user
    const matches = avatar.match(/^data:image\/(\w+);base64,(.+)$/)
    if (!matches) {
      console.log(`  [SKIP] User ${id}: invalid data URI format`)
      continue
    }

    const ext = matches[1] === 'jpeg' ? 'jpg' : matches[1]
    const buffer = Buffer.from(matches[2], 'base64')
    const tmpName = `avatar_migrate_${id}_${Date.now()}.${ext}`
    const tmpPath = path.join(UPLOADS_DIR, tmpName)
    const thumbName = `avatar_${id}_${Date.now()}_thumb.webp`
    const thumbPath = path.join(UPLOADS_DIR, thumbName)

    try {
      // Write temp file
      fs.writeFileSync(tmpPath, buffer)

      // Compress + resize with sharp
      await sharp(tmpPath)
        .resize(128, 128, { fit: 'cover' })
        .webp({ quality: 70 })
        .toFile(thumbPath)

      // Cleanup temp
      fs.unlinkSync(tmpPath)

      // Update DB
      db.prepare("UPDATE users SET avatar = ?, updated_at = datetime('now','localtime') WHERE id = ?")
        .run('/uploads/' + thumbName, id)

      const savedBytes = buffer.length - fs.statSync(thumbPath).size
      totalBytesSaved += savedBytes

      console.log(
        `  [OK] User ${id}: ${(buffer.length / 1024).toFixed(0)}KB → ${(fs.statSync(thumbPath).size / 1024).toFixed(0)}KB` +
        ` (saved ${(savedBytes / 1024).toFixed(0)}KB) → /uploads/${thumbName}`
      )
      migrated++
    } catch (err) {
      console.error(`  [ERR] User ${id}: ${err.message}`)
      // Cleanup on failure
      try { fs.unlinkSync(tmpPath) } catch {}
    }
  }

  console.log(`\nDone. Migrated ${migrated}/${users.length} avatars.`)
  console.log(`Total space saved in DB: ${(totalBytesSaved / 1024).toFixed(0)}KB`)
  console.log('Run: kill -HUP <pid> to restart server (or just restart it manually)')
}

migrate().catch(err => {
  console.error('Migration failed:', err)
  process.exit(1)
})
