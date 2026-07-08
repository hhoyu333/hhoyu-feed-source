const { authRequired, roleRequired, permissionRequired, verifiedRequired } = require('../middleware')
const { contentFilter, containsSensitiveWords } = require('../contentFilter')
const { imageModeration, classifyImage } = require('../imageModeration')
const auth = require('../auth')
const db = require('../db')
const { logAction, getRequestInfo } = require('../audit')
const { getUserCoins, updateUserCoins } = require('../services/coinService')
const { sendPushToUser } = require('../services/pushService')
const { createMediaJob, getMediaJob } = require('../services/mediaService')
const path = require('path')
const fs = require('fs')
const multer = require('multer')
const crypto = require('crypto')
const sharp = require('sharp')
const sanitizeHtml = require('sanitize-html')
const { exec } = require('child_process')
const { promisify } = require('util')
const execAsync = promisify(exec)
const POST_MAX_TEXT = 2000
const ARTICLE_MAX_TEXT = 30000

// broadcastToUser will be injected when mounting
let broadcastToUser = () => {}

function createNotification({ recipientId, actorId, type, postId, preview, dedupeEntityId }) {
  if (!recipientId || !actorId || Number(recipientId) === Number(actorId)) return false
  const entityId = dedupeEntityId || postId || 'none'
  const dedupeKey = `${type}:${actorId}:${recipientId}:${entityId}`
  const result = db.prepare(`
    INSERT OR IGNORE INTO notifications
      (user_id, from_user_id, type, post_id, post_preview, dedupe_key)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(recipientId, actorId, type, postId || null, (preview || '').slice(0, 80), dedupeKey)
  return result.changes > 0
}

// ── Input validation middleware ──
function validateContentLength(req, res, next) {
  const content = req.body?.content || req.body?.comment || req.body?.text || ''
  const isReplyRequest = /\/reply\/?$/.test(req.originalUrl || '')
  const contentLimit = isReplyRequest ? 5000 : POST_MAX_TEXT
  if (typeof content === 'string' && content.length > contentLimit) {
    return res.status(400).json({ error: `${isReplyRequest ? '回复' : '动态内容'}不能超过 ${contentLimit} 个字符` })
  }
  if (typeof req.body?.articleText === 'string' && req.body.articleText.length > ARTICLE_MAX_TEXT) {
    return res.status(400).json({ error: `文章正文不能超过 ${ARTICLE_MAX_TEXT} 个字符` })
  }
  next()
}

// ── File upload middleware ──
const MAX_IMAGE_UPLOAD_BYTES = 15 * 1024 * 1024
const MAX_VIDEO_UPLOAD_BYTES = 300 * 1024 * 1024
const storage = multer.diskStorage({
  destination: path.join(__dirname, '..', 'uploads'),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg'
    cb(null, Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex') + ext)
  }
})
const upload = multer({
  storage,
  limits: { fileSize: MAX_VIDEO_UPLOAD_BYTES },
  fileFilter: (req, file, cb) => {
    const allowed = /^(image|video)\//.test(file.mimetype)
    cb(null, allowed)
  }
})

function detectMediaKind(filePath) {
  const fd = fs.openSync(filePath, 'r')
  const buf = Buffer.alloc(16)
  const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0)
  fs.closeSync(fd)
  const head = buf.subarray(0, bytesRead)
  if (head.length >= 12 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image'
  if (head.length >= 8 && head.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image'
  if (head.length >= 12 && head.slice(0, 4).toString('ascii') === 'RIFF' && head.slice(8, 12).toString('ascii') === 'WEBP') return 'image'
  if (head.length >= 12 && head.slice(4, 8).toString('ascii') === 'ftyp') return 'video'
  if (head.length >= 4 && head.slice(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'video'
  return null
}

function cleanupUploadedFiles(files) {
  for (const file of files) {
    try { fs.unlinkSync(file.path) } catch {}
  }
}

function verifyUploadedMedia(req, res, next) {
  const files = [...Object.values(req.files || {}).flat(), ...(req.file ? [req.file] : [])]
  try {
    for (const file of files) {
      const kind = detectMediaKind(file.path)
      if (!kind || !file.mimetype.startsWith(kind + '/')) {
        cleanupUploadedFiles(files)
        return res.status(415).json({ error: '不支持的文件类型' })
      }
      const maxBytes = kind === 'video' ? MAX_VIDEO_UPLOAD_BYTES : MAX_IMAGE_UPLOAD_BYTES
      if (file.size > maxBytes) {
        cleanupUploadedFiles(files)
        const maxMB = Math.round(maxBytes / 1024 / 1024)
        return res.status(413).json({ error: `${kind === 'video' ? '视频' : '图片'}文件过大，超过服务器限制 ${maxMB}MB。` })
      }
    }
    next()
  } catch {
    cleanupUploadedFiles(files)
    return res.status(415).json({ error: '无法识别上传文件' })
  }
}

function sanitizeArticleContent(rawHtml) {
  return sanitizeHtml(String(rawHtml || ''), {
    allowedTags: ['p', 'h2', 'h3', 'strong', 'em', 's', 'blockquote', 'ul', 'ol', 'li', 'br', 'hr', 'a', 'img'],
    allowedAttributes: {
      a: ['href', 'target', 'rel'],
      img: ['src', 'alt', 'title'],
    },
    allowedSchemes: ['http', 'https'],
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: {
          href: attribs.href || '',
          target: '_blank',
          rel: 'noopener noreferrer nofollow',
        },
      }),
      img: (tagName, attribs) => {
        const src = /^\/uploads\/[a-zA-Z0-9_.-]+$/.test(attribs.src || '') ? attribs.src : ''
        return src
          ? { tagName, attribs: { src, alt: String(attribs.alt || '').slice(0, 120) } }
          : { tagName: 'p', text: '' }
      },
    },
  })
}

function articlePlainText(html) {
  return sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} })
    .replace(/\s+/g, ' ')
    .trim()
}

function articleImageUrls(html) {
  const urls = []
  const pattern = /<img[^>]+src="(\/uploads\/[a-zA-Z0-9_.-]+)"/g
  let match
  while ((match = pattern.exec(html))) {
    if (!urls.includes(match[1])) urls.push(match[1])
  }
  return urls
}

function articleFields(row) {
  return {
    postType: row.post_type || 'post',
    articleTitle: row.article_title || '',
    articleHtml: row.article_html || '',
  }
}

// ── Response formatting helpers ──
function formatReply(r) {
  return {
    id: 'r' + r.id,
    parentReplyId: r.parent_reply_id ? 'r' + r.parent_reply_id : null,
    replyingToUserName: r.parentUserName || null,
    replyingToUserHandle: r.parentUserHandle || null,
    userId: 'u' + r.user_id,
    userName: r.userName || 'Unknown',
    userHandle: r.userHandle || '@unknown',
    avatar: r.avatar,
    content: r.content,
    createdAt: new Date(r.created_at.replace(' ', 'T')).getTime(),
  }
}

module.exports = function postsRoutes(app, deps = {}) {
  if (deps.broadcastToUser) broadcastToUser = deps.broadcastToUser

  // ── Posts API ──

  // Images inserted into long-form articles are strictly reviewed before they can be embedded.
  app.post('/api/article-images', authRequired, verifiedRequired, permissionRequired('canPost'), upload.single('image'), verifyUploadedMedia, async (req, res) => {
    const file = req.file
    if (!file || !file.mimetype?.startsWith('image/')) {
      cleanupUploadedFiles(file ? [file] : [])
      return res.status(400).json({ error: '请选择文章图片' })
    }
    try {
      const review = await classifyImage(file.path)
      // classifyImage is fail-open: returns safe=true with error/warning for logging.
      // Only block when the image is explicitly classified as unsafe.
      if (!review.safe) {
        cleanupUploadedFiles([file])
        const { ip, userAgent } = getRequestInfo(req)
        logAction({
          userId: req.user.id,
          action: 'image_blocked',
          targetType: 'article',
          contentSnapshot: `NSFW: ${review.blocked}`,
          ip,
          userAgent,
          metadata: { fileName: file.originalname, blockedCategory: review.blocked, predictions: review.predictions },
        })
        return res.status(400).json({ error: '图片包含不适宜内容，请更换图片' })
      }

      const processedPath = file.path.replace(/(\.\w+)$/, '_article.webp')
      await sharp(file.path)
        .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toFile(processedPath)
      try { fs.unlinkSync(file.path) } catch {}
      const url = '/uploads/' + path.basename(processedPath)
      db.prepare("INSERT OR IGNORE INTO article_assets (user_id, url, review_status) VALUES (?, ?, 'approved')").run(req.user.id, url)
      res.json({ url })
    } catch (err) {
      cleanupUploadedFiles([file])
      console.error('[ArticleImage] review/upload failed:', err.message)
      res.status(503).json({ error: '图片审核未完成，文章图片未插入，请稍后重试' })
    }
  })

  // Create post (with optional image uploads)
  app.post('/api/posts', authRequired, verifiedRequired, permissionRequired('canPost'), upload.fields([
    { name: 'images', maxCount: 4 },
    { name: 'video', maxCount: 1 },
    { name: 'videoPoster', maxCount: 1 }
  ]), verifyUploadedMedia, imageModeration, validateContentLength, contentFilter, async (req, res) => {
    try {
      let { content } = req.body
      const visibility = (req.body.visibility === 'self') ? 'self' : 'public'
      const shareCost = Math.max(0, Math.min(100, parseInt(req.body.shareCost) || 0)) // clamp 0-100
      const imageFiles = req.files?.images || []
      const videoFiles = req.files?.video || []
      const videoPosterFiles = req.files?.videoPoster || []
      const isArticle = req.body.postType === 'article'
      let articleTitle = ''
      let articleHtml = ''
      
      if (isArticle) {
        articleTitle = String(req.body.articleTitle || '').trim()
        if (articleTitle.length > 100) {
          return res.status(400).json({ error: '文章标题不能超过 100 个字符' })
        }
        articleHtml = sanitizeArticleContent(req.body.articleHtml)
        const actualText = articlePlainText(articleHtml)
        if (!articleTitle || !actualText) {
          return res.status(400).json({ error: '文章标题和正文不能为空' })
        }
        if (actualText.length > ARTICLE_MAX_TEXT) {
          return res.status(400).json({ error: `文章正文不能超过 ${ARTICLE_MAX_TEXT} 个字符` })
        }
        const hit = containsSensitiveWords(`${articleTitle}\n${actualText}`)
        if (hit) {
          const { ip, userAgent } = getRequestInfo(req)
          logAction({
            userId: req.user.id,
            action: 'content_blocked',
            targetType: 'article',
            contentSnapshot: `${articleTitle}\n${actualText}`.slice(0, 5000),
            ip,
            userAgent,
            metadata: { sensitiveWord: hit, field: 'articleHtml', route: req.originalUrl },
          })
          return res.status(400).json({ error: '文章内容包含敏感词，请修改后重试' })
        }
        content = `${articleTitle}\n${actualText}`.slice(0, 300)
      }

      if (!isArticle && !content && imageFiles.length === 0 && videoFiles.length === 0)
        return res.status(400).json({ error: '内容、图片或视频不能都为空' })
      if (isArticle && (imageFiles.length > 0 || videoFiles.length > 0)) {
        cleanupUploadedFiles([...imageFiles, ...videoFiles, ...videoPosterFiles])
        return res.status(400).json({ error: '文章媒体请通过正文编辑器插入' })
      }

      // Image processing — skip if already WebP (frontend compressed), otherwise compress
      let imageUrls = isArticle ? articleImageUrls(articleHtml) : []
      if (isArticle && imageUrls.length > 0) {
        for (const url of imageUrls) {
          const approved = db.prepare("SELECT id FROM article_assets WHERE user_id = ? AND url = ? AND review_status = 'approved'").get(req.user.id, url)
          if (!approved) return res.status(400).json({ error: '文章包含未通过审核的图片，请删除后重试' })
        }
      }
      if (!isArticle && imageFiles.length > 0) {
        for (const file of imageFiles) {
          if (file.mimetype.startsWith('image/')) {
            const alreadyWebP = file.mimetype === 'image/webp' || file.originalname?.endsWith('.webp')
            if (alreadyWebP) {
              // Frontend compressed — re-encode to ensure consistent WebP
              // Feed images: resized & re-encoded server-side
              const compressedPath = file.path.replace(/(\.\w+)$/, '_thumb.webp')
              try {
                await sharp(file.path)
                  .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
                  .webp({ quality: 78 })
                  .toFile(compressedPath)
                try { fs.unlinkSync(file.path) } catch {}
                imageUrls.push('/uploads/' + path.basename(compressedPath))
              } catch (sharpErr) {
                // sharp/libvips can't decode some WebP variants (canvas.toBlob, etc.)
                console.warn('[Image] sharp WebP decode failed, using original:', sharpErr.message)
                imageUrls.push('/uploads/' + path.basename(file.path))
              }
            } else {
              // Raw image — compress with sharp
              const compressedPath = file.path.replace(/(\.\w+)$/, '_thumb.webp')
              try {
                await sharp(file.path)
                  .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
                  .webp({ quality: 82 })
                  .toFile(compressedPath)
                try { fs.unlinkSync(file.path) } catch {}
                imageUrls.push('/uploads/' + path.basename(compressedPath))
              } catch (sharpErr) {
                console.warn('[Image] sharp decode failed, using original:', sharpErr.message)
                imageUrls.push('/uploads/' + path.basename(file.path))
              }
            }
          } else {
            imageUrls.push('/uploads/' + path.basename(file.path))
          }
        }
      }

      // Video storage — queue background optimization + thumbnail generation
      let videoUrl = ''
      let pendingVideoPath = ''
      let fallbackPosterUrl = ''
      if (videoFiles.length === 0 && videoPosterFiles.length > 0) {
        cleanupUploadedFiles(videoPosterFiles)
      }
      if (videoFiles.length > 0) {
        const vf = videoFiles[0]
        
        // Server-side duration check (defense in depth)
        // ⭐ Multer generates filenames from Date.now().toString(36) + random —
        // no spaces, quotes, or special characters. Double-quote wrapping is safe.
        let videoSecs = 0
        try {
          const { stdout } = await execAsync(
            `ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "${vf.path}"`,
            { timeout: 15000 }
          )
          videoSecs = parseFloat(stdout.trim())
          if (videoSecs > 300) {
            // Clean up uploaded file
            try { fs.unlinkSync(vf.path) } catch {}
            cleanupUploadedFiles(videoPosterFiles)
            return res.status(400).json({ error: `视频时长不能超过 5 分钟（当前 ${Math.round(videoSecs / 60)} 分 ${Math.round(videoSecs % 60)} 秒）` })
          }
        } catch { /* skip if ffprobe unavailable */ }

        if (videoPosterFiles.length > 0) {
          const posterFile = videoPosterFiles[0]
          const fallbackPath = vf.path.replace(/\.\w+$/, '_poster.webp')
          try {
            await sharp(posterFile.path)
              .resize(720, 720, { fit: 'inside', withoutEnlargement: true })
              .webp({ quality: 72 })
              .toFile(fallbackPath)
            try { fs.unlinkSync(posterFile.path) } catch {}
            fallbackPosterUrl = '/uploads/' + path.basename(fallbackPath)
          } catch (sharpErr) {
            console.warn('[Video] fallback poster conversion failed:', sharpErr.message)
            fallbackPosterUrl = '/uploads/' + path.basename(posterFile.path)
          }
        }

        pendingVideoPath = vf.path
        // Heavy video optimization runs in the media worker after the post is created.

      }

      const result = db.prepare(
        'INSERT INTO posts (user_id, content, images, video_url, visibility, share_cost, post_type, article_title, article_html) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(req.user.id, content || '', JSON.stringify(imageUrls), videoUrl, visibility, shareCost, isArticle ? 'article' : 'post', articleTitle, articleHtml)
      if (isArticle && imageUrls.length > 0) {
        const updateAsset = db.prepare('UPDATE article_assets SET post_id = ? WHERE user_id = ? AND url = ?')
        for (const url of imageUrls) updateAsset.run(result.lastInsertRowid, req.user.id, url)
      }
      const mediaJobId = pendingVideoPath
        ? createMediaJob({ postId: result.lastInsertRowid, userId: req.user.id, inputPath: pendingVideoPath, posterUrl: fallbackPosterUrl })
        : null

      // Award badges for publishing and surface the resulting balance to the client.
      const publishReward = updateUserCoins(req.user.id, 1, 'post', isArticle ? '发布文章' : '发布动态')

      const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(result.lastInsertRowid)
      const user = auth.getUserById(req.user.id)

      // ☆ 审计日志：记录发帖
      const { ip, userAgent } = getRequestInfo(req)
      logAction({
        userId: req.user.id,
        action: 'post.create',
        targetType: 'post',
        targetId: result.lastInsertRowid,
        contentSnapshot: content || '(media only)',
        ip,
        userAgent,
        metadata: { postType: isArticle ? 'article' : 'post', hasImages: imageUrls.length > 0, hasVideo: !!pendingVideoPath, mediaJobId }
      })

      res.json({
        ...post,
        ...articleFields(post),
        visibility: post.visibility || 'public',
        images: JSON.parse(post.images || '[]'),
        video_url: post.video_url || '',
        videoPoster: fallbackPosterUrl,
        mediaJobId,
        mediaStatus: mediaJobId ? 'queued' : 'none',
        reward: publishReward.success ? 1 : 0,
        balance: publishReward.success ? publishReward.balance : undefined,
        userName: user.display_name || user.username,
        userHandle: '@' + user.username,
        userAvatar: user.avatar || null,
        liked: false,
        bookmarked: false,
        retweeted: false,
      })
    } catch (err) {
      console.error('Post creation error:', err)
      res.status(500).json({ error: process.env.NODE_ENV === 'production' ? '发布失败，请稍后重试' : '发布失败: ' + err.message })
    }
  })

  // Get feed — public, no auth required
  app.get('/api/media-jobs/:id', authRequired, (req, res) => {
    const jobId = parseInt(req.params.id, 10)
    if (!jobId) return res.status(400).json({ error: '无效的媒体任务' })
    const job = getMediaJob(jobId, req.user.id)
    if (!job) return res.status(404).json({ error: '媒体任务不存在' })
    res.json(job)
  })

  app.get('/api/feed', (req, res) => {
    // Resolve current user from token if provided (optional auth)
    let currentUserId = null
    const token = req.cookies?.token || (req.headers.authorization || '').replace('Bearer ', '')
    if (token) {
      const decoded = auth.verifyToken(token)
      if (decoded) currentUserId = decoded.id
    }

    // Guest users: hard cap at 10 posts regardless of requested limit
    const maxLimit = currentUserId ? 50 : 10
    const rawLimit = Math.min(parseInt(req.query.limit) || 20, maxLimit)
    const limit = rawLimit + 1  // fetch one extra to detect hasMore correctly
    const offset = parseInt(req.query.offset) || 0
    const tab = req.query.tab || 'for-you'

    let posts
    if (tab === 'following') {
      if (currentUserId) {
        // Include both direct posts from followed users AND posts retweeted by followed users.
        // Uses LEFT JOIN on a subquery to get the most recent retweeter the viewer follows.
        // When retweetedByUserId is set but author is not followed, the post appears solely
        // because someone retweeted it — we surface retweetedBy in the response.
        // When author IS followed, we clear retweetedBy to avoid misleading attribution.
        const followedIds = db.prepare(
          'SELECT following_id FROM follows WHERE follower_id = ?'
        ).all(currentUserId).map(r => r.following_id)
        const followedSet = new Set(followedIds)

        posts = db.prepare(`
          SELECT p.*,
            COALESCE(u.display_name, '已注销用户') as userName,
            COALESCE(u.username, 'deleted') as userHandle,
            u.avatar as userAvatar,
            u.verified_at as userVerified,
            rt.retweetedByUserId,
            rt_u.display_name as retweetedByUserName,
            rt_u.username as retweetedByUserHandle,
            rt_u.avatar as retweetedByUserAvatar,
            COALESCE(rt.retweetedAt, p.created_at) as sort_time
          FROM posts p
          JOIN users u ON p.user_id = u.id
          LEFT JOIN (
            SELECT rt2.post_id,
              rt2.user_id as retweetedByUserId,
              MAX(rt2.created_at) as retweetedAt
            FROM post_retweets rt2
            WHERE rt2.user_id IN (${followedIds.length ? followedIds.map(() => '?').join(',') : '0'})
            GROUP BY rt2.post_id
          ) rt ON rt.post_id = p.id
          LEFT JOIN users rt_u ON rt_u.id = rt.retweetedByUserId
          WHERE (p.user_id IN (${followedIds.length ? followedIds.map(() => '?').join(',') : '0'})
            OR rt.retweetedByUserId IS NOT NULL)
            AND p.is_deleted = 0
            AND (p.visibility = 'public' OR p.user_id = ?)
          ORDER BY sort_time DESC
          LIMIT ? OFFSET ?
        `).all(...followedIds, ...followedIds, currentUserId, limit, offset)

        // Clear retweetedBy for posts where the author is already followed —
        // we only flag it when the post appears *because* someone retweeted it.
        for (const p of posts) {
          if (p.retweetedByUserId && followedSet.has(p.user_id)) {
            p.retweetedByUserId = null
            p.retweetedByUserName = null
            p.retweetedByUserHandle = null
            p.retweetedByUserAvatar = null
          }
        }
      } else {
        posts = db.prepare(
          "SELECT p.*, COALESCE(u.display_name, '已注销用户') as userName, COALESCE(u.username, 'deleted') as userHandle, u.avatar as userAvatar, u.verified_at as userVerified FROM posts p LEFT JOIN users u ON p.user_id = u.id WHERE p.is_deleted = 0 AND p.visibility = 'public' ORDER BY p.created_at DESC LIMIT ? OFFSET ?"
        ).all(limit, offset)
      }
    } else {
      // Hot feed — engagement weighted + time decay (Hacker News style)
      // Own retweets are treated as fresh feed activity, so a repost visibly rises to the top.
      if (currentUserId) {
        posts = db.prepare(
          `SELECT p.*,
            COALESCE(u.display_name, '已注销用户') as userName,
            COALESCE(u.username, 'deleted') as userHandle,
            u.avatar as userAvatar,
            u.verified_at as userVerified,
            self_rt.user_id as retweetedByUserId,
            rt_u.display_name as retweetedByUserName,
            rt_u.username as retweetedByUserHandle,
            rt_u.avatar as retweetedByUserAvatar,
            COALESCE(self_rt.created_at, p.created_at) as sort_time
          FROM posts p
          LEFT JOIN users u ON p.user_id = u.id
          LEFT JOIN post_retweets self_rt ON self_rt.post_id = p.id AND self_rt.user_id = ?
          LEFT JOIN users rt_u ON rt_u.id = self_rt.user_id
          WHERE p.is_deleted = 0
            AND (p.visibility = 'public' OR p.user_id = ?)
          ORDER BY sort_time DESC,
            (p.likes * 1 + p.comments_count * 2 + p.retweets_count * 3 + p.bookmarks_count * 1 + p.shares * 2) * 1.0
              / MAX(1.0, (julianday('now') - julianday(p.created_at)) * 24 + 1) DESC,
            p.created_at DESC
          LIMIT ? OFFSET ?`
        ).all(currentUserId, currentUserId, limit, offset)
      } else {
        posts = db.prepare(
          `SELECT p.*,
            COALESCE(u.display_name, '已注销用户') as userName,
            COALESCE(u.username, 'deleted') as userHandle,
            u.avatar as userAvatar,
            u.verified_at as userVerified
          FROM posts p
          LEFT JOIN users u ON p.user_id = u.id
          WHERE p.is_deleted = 0
            AND p.visibility = 'public'
          ORDER BY (p.likes * 1 + p.comments_count * 2 + p.retweets_count * 3 + p.bookmarks_count * 1 + p.shares * 2) * 1.0
            / MAX(1.0, (julianday('now') - julianday(p.created_at)) * 24 + 1) DESC,
            p.created_at DESC
          LIMIT ? OFFSET ?`
        ).all(limit, offset)
      }
    }

    // Slice extra row used for hasMore detection
    const hasMore = posts.length > rawLimit
    if (hasMore) posts = posts.slice(0, rawLimit)

    // Batch query user interaction status — N+1 → 3 queries total
    let liked = new Set(), bookmarked = new Set(), retweeted = new Set(), mediaJobs = new Map()
    if (currentUserId && posts.length > 0) {
      const ids = posts.map(p => p.id)
      const placeholders = ids.map(() => '?').join(',')
      liked = new Set(
        db.prepare(`SELECT post_id FROM post_likes WHERE user_id = ? AND post_id IN (${placeholders})`)
          .all(currentUserId, ...ids).map(r => r.post_id)
      )
      bookmarked = new Set(
        db.prepare(`SELECT post_id FROM post_bookmarks WHERE user_id = ? AND post_id IN (${placeholders})`)
          .all(currentUserId, ...ids).map(r => r.post_id)
      )
      retweeted = new Set(
        db.prepare(`SELECT post_id FROM post_retweets WHERE user_id = ? AND post_id IN (${placeholders})`)
          .all(currentUserId, ...ids).map(r => r.post_id)
      )
    }
    if (posts.length > 0) {
      const ids = posts.map(p => p.id)
      const placeholders = ids.map(() => '?').join(',')
      mediaJobs = new Map(
        db.prepare(`SELECT post_id, id, status, output_url, poster_url FROM media_jobs WHERE post_id IN (${placeholders})`)
          .all(...ids)
          .map(r => [r.post_id, r])
      )
    }

    // Batch query replies for all posts in feed
    let repliesByPost = {}
    if (posts.length > 0) {
      const ids = posts.map(p => p.id)
      const placeholders = ids.map(() => '?').join(',')
      const replies = db.prepare(
        `SELECT r.*, COALESCE(u.display_name, '已注销用户') as userName, '@' || u.username as userHandle, u.avatar,
                COALESCE(pu.display_name, '已注销用户') as parentUserName,
                CASE WHEN pu.username IS NOT NULL THEN '@' || pu.username ELSE NULL END as parentUserHandle
         FROM post_replies r
         LEFT JOIN users u ON r.user_id = u.id
         LEFT JOIN post_replies pr ON r.parent_reply_id = pr.id
         LEFT JOIN users pu ON pr.user_id = pu.id
         WHERE r.post_id IN (${placeholders}) AND r.is_deleted = 0
         ORDER BY r.post_id, r.created_at ASC`
      ).all(...ids)
      for (const r of replies) {
        if (!repliesByPost[r.post_id]) repliesByPost[r.post_id] = []
        repliesByPost[r.post_id].push(formatReply(r))
      }
    }

    const feed = posts.map(p => {
      const postId = p.id
      const mediaJob = mediaJobs.get(postId)
      return {
        id: 'p' + postId,
        feedItemId: p.retweetedByUserId ? `p${postId}:retweet:u${p.retweetedByUserId}:${p.sort_time || p.created_at}` : 'p' + postId,
        userId: 'u' + p.user_id,
        userName: p.userName || 'Unknown',
        userHandle: '@' + (p.userHandle || 'unknown'),
        avatar: p.userAvatar && !p.userAvatar.startsWith('data:') ? p.userAvatar : null,
        verified: !!p.userVerified,
        content: p.content,
        ...articleFields(p),
        images: JSON.parse(p.images || '[]'),
        video: p.video_url || null,
        videoPoster: mediaJob
          ? (mediaJob.poster_url || null)
          : (p.video_url ? p.video_url.replace(/\.\w+$/, '_thumb.jpg') : null),
        mediaJobId: mediaJob?.id || null,
        mediaStatus: mediaJob?.status || 'none',
        likes: p.likes || 0,
        comments: p.comments_count || 0,
        shares: p.shares || 0,
        bookmarks: p.bookmarks_count || 0,
        retweets: p.retweets_count || 0,
        shareCost: p.share_cost || 0,
        visibility: p.visibility || 'public',
        liked: liked.has(postId),
        bookmarked: bookmarked.has(postId),
        retweeted: retweeted.has(postId),
        retweetedBy: p.retweetedByUserId ? {
          userId: 'u' + p.retweetedByUserId,
          userName: p.retweetedByUserName || 'Unknown',
          userHandle: '@' + (p.retweetedByUserHandle || 'unknown'),
          avatar: p.retweetedByUserAvatar || null,
        } : null,
        createdAt: new Date((p.retweetedByUserId ? (p.sort_time || p.created_at) : p.created_at).replace(' ', 'T')).getTime(),
        replies: repliesByPost[postId] || [],
      }
    })

    res.json({ feed, hasMore })
  })

  // Search posts via FTS5
  app.get('/api/search', (req, res) => {
    const q = (req.query.q || '').trim()
    if (!q || q.length < 1) return res.json({ results: [] })

    const rawLimit = Math.min(parseInt(req.query.limit) || 20, 50)
    const limit = rawLimit + 1  // fetch one extra to detect hasMore correctly
    const offset = parseInt(req.query.offset) || 0

    // Resolve current user for interaction status
    let currentUserId = null
    const token = req.cookies?.token || (req.headers.authorization || '').replace('Bearer ', '')
    if (token) {
      const decoded = auth.verifyToken(token)
      if (decoded) currentUserId = decoded.id
    }

    const rows = db.prepare(`
      SELECT p.id, p.user_id, p.content, p.images, p.video_url, p.post_type, p.article_title, p.article_html, p.likes, p.comments_count,
             p.shares, p.bookmarks_count, p.retweets_count, p.share_cost, p.created_at,
             COALESCE(u.display_name, '已注销用户') as userName,
             COALESCE(u.username, 'deleted') as userHandle,
             u.avatar as userAvatar,
             highlight(posts_fts, 0, '<mark>', '</mark>') as snippet
      FROM posts_fts f
      JOIN posts p ON p.id = f.rowid
      LEFT JOIN users u ON p.user_id = u.id
      WHERE posts_fts MATCH ? AND p.is_deleted = 0 AND p.visibility = 'public'
      ORDER BY rank
      LIMIT ? OFFSET ?
    `).all(q, limit, offset)

    // Batch query interaction status
    let liked = new Set(), bookmarked = new Set()
    if (currentUserId && rows.length > 0) {
      const ids = rows.map(r => r.id)
      const ph = ids.map(() => '?').join(',')
      liked = new Set(db.prepare(`SELECT post_id FROM post_likes WHERE user_id=? AND post_id IN (${ph})`).all(currentUserId, ...ids).map(r => r.post_id))
      bookmarked = new Set(db.prepare(`SELECT post_id FROM post_bookmarks WHERE user_id=? AND post_id IN (${ph})`).all(currentUserId, ...ids).map(r => r.post_id))
    }

    // Slice extra row used for hasMore detection
    const hasMore = rows.length > rawLimit
    if (hasMore) rows = rows.slice(0, rawLimit)

    const results = rows.map(p => ({
      id: 'p' + p.id,
      userId: 'u' + p.user_id,
      userName: p.userName || 'Unknown',
      userHandle: '@' + (p.userHandle || 'unknown'),
      avatar: p.userAvatar && !p.userAvatar.startsWith('data:') ? p.userAvatar : null,
      content: p.content,
      ...articleFields(p),
      snippet: p.snippet || p.content.slice(0, 200),
      images: JSON.parse(p.images || '[]'),
      video: p.video_url || null,
      videoPoster: p.video_url ? p.video_url.replace(/\.\w+$/, '_thumb.jpg') : null,
      likes: p.likes || 0,
      comments: p.comments_count || 0,
      shares: p.shares || 0,
      bookmarks: p.bookmarks_count || 0,
      retweets: p.retweets_count || 0,
      shareCost: p.share_cost || 0,
      liked: liked.has(p.id),
      bookmarked: bookmarked.has(p.id),
      createdAt: new Date(p.created_at.replace(' ', 'T')).getTime(),
      replies: [],
    }))

    res.json({ results, hasMore })
  })

  // Get single post by ID — public, no auth required
  app.get('/api/posts/:id', (req, res) => {
    let postId = req.params.id.replace('p', '')
    // Resolve current user from token if provided (optional auth)
    let currentUserId = null
    const token = req.cookies?.token || (req.headers.authorization || '').replace('Bearer ', '')
    if (token) {
      const decoded = auth.verifyToken(token)
      if (decoded) currentUserId = decoded.id
    }

    const p = db.prepare(
      "SELECT p.*, COALESCE(u.display_name, '已注销用户') as userName, COALESCE(u.username, 'deleted') as userHandle, u.avatar as userAvatar, u.verified_at as userVerified FROM posts p LEFT JOIN users u ON p.user_id = u.id WHERE p.id = ? AND p.is_deleted = 0"
    ).get(postId)
    if (!p) return res.status(404).json({ error: '帖子不存在' })
    // Self-only posts are only visible to the author
    if (p.visibility === 'self' && p.user_id !== currentUserId) {
      return res.status(404).json({ error: '帖子不存在' })
    }

    let liked = false, bookmarked = false, retweeted = false
    if (currentUserId) {
      liked = !!db.prepare('SELECT id FROM post_likes WHERE user_id = ? AND post_id = ?').get(currentUserId, postId)
      bookmarked = !!db.prepare('SELECT id FROM post_bookmarks WHERE user_id = ? AND post_id = ?').get(currentUserId, postId)
      retweeted = !!db.prepare('SELECT id FROM post_retweets WHERE user_id = ? AND post_id = ?').get(currentUserId, postId)
    }
    // Query replies for this post
    const replies = db.prepare(
      `SELECT r.*, COALESCE(u.display_name, '已注销用户') as userName, '@' || u.username as userHandle, u.avatar,
              COALESCE(pu.display_name, '已注销用户') as parentUserName,
              CASE WHEN pu.username IS NOT NULL THEN '@' || pu.username ELSE NULL END as parentUserHandle
       FROM post_replies r
       LEFT JOIN users u ON r.user_id = u.id
       LEFT JOIN post_replies pr ON r.parent_reply_id = pr.id
       LEFT JOIN users pu ON pr.user_id = pu.id
       WHERE r.post_id = ? AND r.is_deleted = 0
       ORDER BY r.created_at ASC`
    ).all(postId)
    const replyList = replies.map(formatReply)
    const mediaJob = db.prepare('SELECT id, status, output_url, poster_url FROM media_jobs WHERE post_id = ? ORDER BY id DESC LIMIT 1').get(postId)

    res.json({
      id: 'p' + postId,
      userId: 'u' + p.user_id,
      userName: p.userName || 'Unknown',
      userHandle: '@' + (p.userHandle || 'unknown'),
      avatar: p.userAvatar && !p.userAvatar.startsWith('data:') ? p.userAvatar : null,
      verified: !!p.userVerified,
      content: p.content,
      ...articleFields(p),
      images: JSON.parse(p.images || '[]'),
      video: p.video_url || null,
      videoPoster: mediaJob
        ? (mediaJob.poster_url || null)
        : (p.video_url ? p.video_url.replace(/\.\w+$/, '_thumb.jpg') : null),
      mediaJobId: mediaJob?.id || null,
      mediaStatus: mediaJob?.status || 'none',
      likes: p.likes || 0,
      comments: p.comments_count || 0,
      shares: p.shares || 0,
      bookmarks: p.bookmarks_count || 0,
      retweets: p.retweets_count || 0,
      shareCost: p.share_cost || 0,
      visibility: p.visibility || 'public',
      liked,
      bookmarked,
      retweeted,
      createdAt: new Date(p.created_at.replace(' ', 'T')).getTime(),
      replies: replyList,
    })
  })

  // ── Post Interactions (like/bookmark/retweet/share) ──

  // Toggle like
  app.post('/api/posts/:id/like', authRequired, (req, res) => {
    const postId = parseInt(req.params.id.replace('p', ''))
    const post = db.prepare('SELECT * FROM posts WHERE id = ? AND is_deleted = 0').get(postId)
    if (!post) return res.status(404).json({ error: '帖子不存在' })

    const existing = db.prepare('SELECT id FROM post_likes WHERE user_id = ? AND post_id = ?').get(req.user.id, postId)
    if (existing) {
      const result = db.transaction(() => {
        db.prepare('DELETE FROM post_likes WHERE id = ?').run(existing.id)
        db.prepare('UPDATE posts SET likes = MAX(0, likes - 1) WHERE id = ?').run(postId)
        return { liked: false, likes: Math.max(0, (post.likes || 0) - 1) }
      })()
      res.json(result)
    } else {
      const result = db.transaction(() => {
        db.prepare('INSERT INTO post_likes (user_id, post_id) VALUES (?, ?)').run(req.user.id, postId)
        db.prepare('UPDATE posts SET likes = likes + 1 WHERE id = ?').run(postId)
        // Notify post owner
        createNotification({ recipientId: post.user_id, actorId: req.user.id, type: 'like', postId, preview: post.content })
        return { liked: true, likes: (post.likes || 0) + 1 }
      })()
      // Side effects outside transaction (WS + push after commit)
      if (post.user_id !== req.user.id) {
        broadcastToUser(post.user_id, { type: 'new_notification' })
        sendPushToUser(post.user_id, { title: '❤️ 新的赞', body: `${req.user.username} 赞了你的帖子` })
      }
      res.json(result)
    }
  })

  // Toggle bookmark
  app.post('/api/posts/:id/bookmark', authRequired, (req, res) => {
    const postId = parseInt(req.params.id.replace('p', ''))
    const post = db.prepare('SELECT * FROM posts WHERE id = ? AND is_deleted = 0').get(postId)
    if (!post) return res.status(404).json({ error: '帖子不存在' })

    const existing = db.prepare('SELECT id FROM post_bookmarks WHERE user_id = ? AND post_id = ?').get(req.user.id, postId)
    if (existing) {
      const result = db.transaction(() => {
        db.prepare('DELETE FROM post_bookmarks WHERE id = ?').run(existing.id)
        db.prepare('UPDATE posts SET bookmarks_count = MAX(0, bookmarks_count - 1) WHERE id = ?').run(postId)
        return { bookmarked: false, bookmarks: Math.max(0, (post.bookmarks_count || 0) - 1) }
      })()
      res.json(result)
    } else {
      const result = db.transaction(() => {
        db.prepare('INSERT INTO post_bookmarks (user_id, post_id) VALUES (?, ?)').run(req.user.id, postId)
        db.prepare('UPDATE posts SET bookmarks_count = bookmarks_count + 1 WHERE id = ?').run(postId)
        return { bookmarked: true, bookmarks: (post.bookmarks_count || 0) + 1 }
      })()
      res.json(result)
    }
  })

  // Toggle retweet
  app.post('/api/posts/:id/retweet', authRequired, (req, res) => {
    const postId = parseInt(req.params.id.replace('p', ''))
    const post = db.prepare('SELECT * FROM posts WHERE id = ? AND is_deleted = 0').get(postId)
    if (!post) return res.status(404).json({ error: '帖子不存在' })

    const existing = db.prepare('SELECT id FROM post_retweets WHERE user_id = ? AND post_id = ?').get(req.user.id, postId)
    if (existing) {
      const result = db.transaction(() => {
        db.prepare('DELETE FROM post_retweets WHERE id = ?').run(existing.id)
        db.prepare('UPDATE posts SET retweets_count = MAX(0, retweets_count - 1) WHERE id = ?').run(postId)
        return { retweeted: false, retweets: Math.max(0, (post.retweets_count || 0) - 1) }
      })()
      res.json(result)
    } else {
      const result = db.transaction(() => {
        db.prepare('INSERT INTO post_retweets (user_id, post_id) VALUES (?, ?)').run(req.user.id, postId)
        db.prepare('UPDATE posts SET retweets_count = retweets_count + 1 WHERE id = ?').run(postId)
        createNotification({ recipientId: post.user_id, actorId: req.user.id, type: 'retweet', postId, preview: post.content })
        const retweet = db.prepare('SELECT created_at FROM post_retweets WHERE user_id = ? AND post_id = ?').get(req.user.id, postId)
        return {
          retweeted: true,
          retweets: (post.retweets_count || 0) + 1,
          retweetedAt: retweet?.created_at || null,
          retweetedBy: {
            userId: 'u' + req.user.id,
            userName: req.user.displayName || req.user.username,
            userHandle: '@' + req.user.username,
            avatar: req.user.avatar || null,
          },
        }
      })()
      // Side effects outside transaction
      if (post.user_id !== req.user.id) {
        broadcastToUser(post.user_id, { type: 'new_notification' })
        sendPushToUser(post.user_id, { title: '🔄 新的转发', body: `${req.user.username} 转发了你的帖子` })
      }
      res.json(result)
    }
  })

  // Share (count-only, no toggle) — supports creator economy
  // Share (count-only, no toggle) — supports creator economy
  // If post has share_cost > 0, badges are transferred atomically from sharer to creator
  app.post('/api/posts/:id/share', authRequired, (req, res) => {
    const postId = parseInt(req.params.id.replace('p', ''))
    const post = db.prepare('SELECT shares, user_id, content, share_cost FROM posts WHERE id = ? AND is_deleted = 0').get(postId)
    if (!post) return res.status(404).json({ error: '帖子不存在' })

    const cost = post.share_cost || 0

    // If creator has set a price, do atomic transfer
    if (cost > 0 && post.user_id !== req.user.id) {
      const creator = db.prepare('SELECT display_name, username FROM users WHERE id = ?').get(post.user_id)
      const sharerName = req.user.username || '用户'
      const creatorName = creator?.display_name || creator?.username || '创作者'

      // ── Atomic transaction: balance check + deduct + credit + count + notify (C4 fix) ──
      try {
        const result = db.transaction(() => {
          // Balance check INSIDE transaction — eliminates TOCTOU window
          const sharerCoins = getUserCoins(req.user.id)
          if (!sharerCoins || sharerCoins.coins < cost) {
            throw Object.assign(new Error(`分享需要 ${cost} 徽章，当前余额 ${sharerCoins?.coins || 0}`), { statusCode: 402 })
          }

          const deduct = updateUserCoins(req.user.id, -cost, 'spend', `分享 @${creatorName} 的帖子（支付 ${cost} 徽章）`)
          if (!deduct.success) {
            throw new Error('扣除徽章失败')
          }

          updateUserCoins(post.user_id, cost, 'earn', `@${sharerName} 分享了你的帖子（收益 +${cost}）`)
          db.prepare('UPDATE posts SET shares = shares + 1 WHERE id = ?').run(postId)

          // Notify post owner (DB insert stays in txn for atomicity)
          createNotification({ recipientId: post.user_id, actorId: req.user.id, type: 'share', postId, preview: post.content })

          return { balance: deduct.balance }
        })()

        // WS notification and post-read (outside txn — side effects after commit)
        broadcastToUser(post.user_id, { type: 'new_notification' })
        sendPushToUser(post.user_id, { title: '📤 新的分享', body: `${req.user.username} 分享了你的帖子` })
        const updated = db.prepare('SELECT shares FROM posts WHERE id = ?').get(postId)
        return res.json({ shares: updated.shares, cost, balance: result.balance })
      } catch (err) {
        if (err.statusCode) {
          return res.status(err.statusCode).json({ error: err.message })
        }
        console.error('Share transfer failed:', err)
        return res.status(500).json({ error: '分享失败，请重试' })
      }
    }

    // Free share — wrap in transaction for atomicity (P0 fix)
    const result = db.transaction(() => {
      db.prepare('UPDATE posts SET shares = shares + 1 WHERE id = ?').run(postId)
      const updated = db.prepare('SELECT shares FROM posts WHERE id = ?').get(postId)
      // Notify post owner
      createNotification({ recipientId: post.user_id, actorId: req.user.id, type: 'share', postId, preview: post.content })
      return updated
    })()
    const updated = result
    // Side effects outside transaction
    if (post.user_id !== req.user.id) {
      broadcastToUser(post.user_id, { type: 'new_notification' })
      sendPushToUser(post.user_id, { title: '📤 新的分享', body: `${req.user.username} 分享了你的帖子` })
    }

    res.json({ shares: updated.shares, cost: 0 })
  })

  // Update share cost for own posts
  app.put('/api/posts/:id/share-cost', authRequired, (req, res) => {
    const postId = parseInt(req.params.id.replace('p', ''))
    const post = db.prepare('SELECT user_id FROM posts WHERE id = ? AND is_deleted = 0').get(postId)
    if (!post) return res.status(404).json({ error: '帖子不存在' })
    if (post.user_id !== req.user.id) return res.status(403).json({ error: '只能修改自己的帖子' })

    const cost = Math.max(0, Math.min(100, parseInt(req.body.shareCost) || 0))
    db.prepare('UPDATE posts SET share_cost = ? WHERE id = ?').run(cost, postId)
    res.json({ shareCost: cost })
  })

  // Post a reply (comment)
  app.post('/api/posts/:id/reply', authRequired, verifiedRequired, validateContentLength, contentFilter, (req, res) => {
    const postId = parseInt(req.params.id.replace('p', ''))
    const { content } = req.body
    if (!content || !content.trim()) return res.status(400).json({ error: '回复内容不能为空' })

    const post = db.prepare('SELECT * FROM posts WHERE id = ? AND is_deleted = 0').get(postId)
    if (!post) return res.status(404).json({ error: '帖子不存在' })

    let parentReply = null
    if (req.body.parentReplyId) {
      const requestedParentId = parseInt(String(req.body.parentReplyId).replace(/^r/, ''))
      parentReply = db.prepare(
        `SELECT r.*, COALESCE(u.display_name, u.username, '已注销用户') as userName, '@' || u.username as userHandle
         FROM post_replies r LEFT JOIN users u ON r.user_id = u.id
         WHERE r.id = ? AND r.post_id = ? AND r.is_deleted = 0`
      ).get(requestedParentId, postId)
      if (!parentReply) return res.status(400).json({ error: '要回复的内容不存在' })
      if (parentReply.parent_reply_id) return res.status(400).json({ error: '当前仅支持一层回复' })
    }

    const result = db.transaction(() => {
      const replyResult = db.prepare(
        'INSERT INTO post_replies (post_id, user_id, content, parent_reply_id) VALUES (?, ?, ?, ?)'
      ).run(postId, req.user.id, content.trim(), parentReply?.id || null)
      db.prepare('UPDATE posts SET comments_count = comments_count + 1 WHERE id = ?').run(postId)
      return replyResult
    })()
    const replyResult = result

    // ☆ 审计日志：记录评论
    const { ip, userAgent } = getRequestInfo(req)
    logAction({
      userId: req.user.id,
      action: 'comment.create',
      targetType: 'comment',
      targetId: replyResult.lastInsertRowid,
      contentSnapshot: content.trim(),
      ip,
      userAgent,
      metadata: { postId }
    })

    if (post.user_id !== req.user.id) {
      createNotification({ recipientId: post.user_id, actorId: req.user.id, type: 'reply', postId, preview: post.content, dedupeEntityId: replyResult.lastInsertRowid })
      broadcastToUser(post.user_id, { type: 'new_notification' })
      sendPushToUser(post.user_id, { title: '💬 新的回复', body: `${req.user.username} 回复了你的帖子` })
    }

    if (parentReply && parentReply.user_id !== req.user.id && parentReply.user_id !== post.user_id) {
      createNotification({ recipientId: parentReply.user_id, actorId: req.user.id, type: 'reply', postId, preview: content.trim(), dedupeEntityId: replyResult.lastInsertRowid })
      broadcastToUser(parentReply.user_id, { type: 'new_notification' })
      sendPushToUser(parentReply.user_id, { title: '💬 有人回复了你', body: `${req.user.username} 回复了你的评论` })
    }

    // For a new top-level reply, notify other participants as before.
    if (!parentReply) {
      const participants = db.prepare(
        'SELECT DISTINCT user_id FROM post_replies WHERE post_id = ? AND user_id != ? AND user_id != ?'
      ).all(postId, req.user.id, post.user_id)
      for (const p of participants) {
        createNotification({ recipientId: p.user_id, actorId: req.user.id, type: 'reply', postId, preview: post.content, dedupeEntityId: replyResult.lastInsertRowid })
        broadcastToUser(p.user_id, { type: 'new_notification' })
      }
    }

    const user = db.prepare('SELECT display_name, username, avatar FROM users WHERE id = ?').get(req.user.id)
    const reply = db.prepare('SELECT * FROM post_replies WHERE id = ?').get(replyResult.lastInsertRowid)
    const count = db.prepare('SELECT comments_count FROM posts WHERE id = ?').get(postId).comments_count
    res.json({
      id: 'r' + reply.id,
      userId: 'u' + req.user.id,
      userName: user.display_name || user.username,
      userHandle: '@' + user.username,
      avatar: user.avatar,
      content: reply.content,
      parentReplyId: reply.parent_reply_id ? 'r' + reply.parent_reply_id : null,
      replyingToUserName: parentReply?.userName || null,
      replyingToUserHandle: parentReply?.userHandle || null,
      createdAt: new Date(reply.created_at.replace(' ', 'T')).getTime(),
      comments_count: count,
    })
  })

  // ── Get replies for a post (paginated) ──
  app.get('/api/posts/:id/replies', (req, res) => {
    const postId = parseInt(req.params.id.replace('p', ''))
    const limit = Math.min(parseInt(req.query.limit) || 20, 50)
    const offset = parseInt(req.query.offset) || 0
    const rows = db.prepare(
      `SELECT r.*, u.display_name as userName, '@' || u.username as userHandle, u.avatar,
              COALESCE(pu.display_name, '已注销用户') as parentUserName,
              CASE WHEN pu.username IS NOT NULL THEN '@' || pu.username ELSE NULL END as parentUserHandle
       FROM post_replies r
       LEFT JOIN users u ON r.user_id = u.id
       LEFT JOIN post_replies pr ON r.parent_reply_id = pr.id
       LEFT JOIN users pu ON pr.user_id = pu.id
       WHERE r.post_id = ? AND r.is_deleted = 0
       ORDER BY r.created_at ASC LIMIT ? OFFSET ?`
    ).all(postId, limit, offset)
    const replies = rows.map(formatReply)
    const count = db.prepare('SELECT COUNT(*) as c FROM post_replies WHERE post_id = ? AND is_deleted = 0').get(postId).c
    res.json({ replies, hasMore: offset + limit < count, total: count })
  })

  // Update post visibility (owner only)
  app.put('/api/posts/:id/visibility', authRequired, (req, res) => {
    const postId = parseInt(req.params.id.replace('p', ''))
    const post = db.prepare('SELECT user_id, visibility FROM posts WHERE id = ? AND is_deleted = 0').get(postId)
    if (!post) return res.status(404).json({ error: '帖子不存在' })
    if (post.user_id !== req.user.id) return res.status(403).json({ error: '只能修改自己的帖子' })

    const newVisibility = req.body.visibility === 'self' ? 'self' : 'public'
    db.prepare("UPDATE posts SET visibility = ? WHERE id = ?").run(newVisibility, postId)
    res.json({ visibility: newVisibility })
  })

  // Delete post (soft delete — content preserved for audit compliance)
  app.delete('/api/posts/:id', authRequired, (req, res) => {
    const postId = parseInt(req.params.id.replace('p', ''))
    const post = db.prepare('SELECT * FROM posts WHERE id = ? AND is_deleted = 0').get(postId)
    if (!post) return res.status(404).json({ error: '帖子不存在' })
    if (post.user_id !== req.user.id && req.user.role !== 'admin' && req.user.role !== 'provincial')
      return res.status(403).json({ error: '无权删除' })

    const { ip, userAgent } = getRequestInfo(req)

    // Soft delete: mark post as deleted, keep all data for audit
    db.prepare("UPDATE posts SET is_deleted = 1, deleted_at = datetime('now','localtime') WHERE id = ?").run(postId)

    // Soft delete all replies to this post
    db.prepare("UPDATE post_replies SET is_deleted = 1 WHERE post_id = ?").run(postId)

    // Nullify notifications pointing to this post
    db.prepare('UPDATE notifications SET post_id = NULL WHERE post_id = ?').run(postId)

    // Preserve attached media with the soft-deleted post for the 180-day audit window.

    // Audit log: record deletion with content snapshot
    logAction({
      userId: req.user.id,
      action: 'post.delete',
      targetType: 'post',
      targetId: postId,
      contentSnapshot: post.content,
      ip,
      userAgent,
      metadata: { images: post.images, deletedBy: req.user.username }
    })

    res.json({ success: true })
  })
}
