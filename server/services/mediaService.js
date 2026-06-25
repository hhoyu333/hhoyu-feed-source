const fs = require('fs')
const path = require('path')
const { execFile } = require('child_process')
const { promisify } = require('util')
const db = require('../db')

const execFileAsync = promisify(execFile)
let workerStarted = false
let workerTimer = null
const VIDEO_PROCESS_TIMEOUT_MS = Number(process.env.MEDIA_VIDEO_TIMEOUT_MS) || 30 * 60 * 1000

async function probeVideo(filePath) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,pix_fmt,bits_per_raw_sample,profile',
      '-of', 'json',
      filePath,
    ], { timeout: 10000 })
    const stream = JSON.parse(stdout || '{}')?.streams?.[0] || {}
    return {
      codec: String(stream.codec_name || '').trim().toLowerCase(),
      width: parseInt(stream.width, 10) || 0,
      pixFmt: String(stream.pix_fmt || '').trim().toLowerCase(),
      bitsPerRawSample: parseInt(stream.bits_per_raw_sample, 10) || 8,
      profile: String(stream.profile || '').trim().toLowerCase(),
    }
  } catch {
    return { codec: '', width: 0, pixFmt: '', bitsPerRawSample: 0, profile: '' }
  }
}

async function runFfmpeg(args, options = {}) {
  return execFileAsync('ffmpeg', args, {
    timeout: options.timeout || VIDEO_PROCESS_TIMEOUT_MS,
    cwd: options.cwd,
  })
}

function buildEncodeArgs(inputPath, outputPath, encoder) {
  const common = [
    '-y',
    '-i', inputPath,
    '-vf', "scale='min(1280,iw)':-2",
  ]

  if (encoder === 'h264_nvenc') {
    return [
      ...common,
      '-c:v', 'h264_nvenc',
      '-preset', 'p4',
      '-cq', '28',
      '-b:v', '0',
      '-pix_fmt', 'yuv420p',
      '-profile:v', 'high',
      '-tag:v', 'avc1',
      '-c:a', 'aac',
      '-b:a', '96k',
      '-movflags', '+faststart',
      outputPath,
    ]
  }

  return [
    ...common,
    '-c:v', 'libx264',
    '-crf', '28',
    '-preset', 'fast',
    '-pix_fmt', 'yuv420p',
    '-profile:v', 'high',
    '-tag:v', 'avc1',
    '-c:a', 'aac',
    '-b:a', '96k',
    '-movflags', '+faststart',
    outputPath,
  ]
}

async function optimizeUploadedVideo(filePath) {
  const { codec, width, pixFmt, bitsPerRawSample, profile } = await probeVideo(filePath)
  const originalSize = fs.statSync(filePath).size
  const maxFastPathSize = 50 * 1024 * 1024
  const browserSafeH264 = codec === 'h264'
    && pixFmt === 'yuv420p'
    && (!bitsPerRawSample || bitsPerRawSample <= 8)
    && !/10|422|444/.test(profile)

  if (browserSafeH264 && width > 0 && width <= 1280 && originalSize <= maxFastPathSize) {
    const fastPath = filePath + '.fast.mp4'
    try {
      await runFfmpeg(['-y', '-i', filePath, '-c', 'copy', '-movflags', '+faststart', fastPath], { timeout: 30000 })
      if (fs.existsSync(fastPath) && fs.statSync(fastPath).size > 0) {
        fs.unlinkSync(filePath)
        fs.renameSync(fastPath, filePath)
      }
    } catch (err) {
      console.error('[Video] Faststart copy failed:', err.message)
      try { fs.unlinkSync(fastPath) } catch {}
    }
    return { optimized: true, encoder: 'copy', codec, width, pixFmt, profile }
  }

  const compressedPath = filePath + '.cmp.mp4'
  // CPU encoding is the portable default. GPU servers can opt into NVENC
  // through MEDIA_VIDEO_ENCODER=h264_nvenc without changing application code.
  const preferred = process.env.MEDIA_VIDEO_ENCODER === 'h264_nvenc' ? 'h264_nvenc' : 'libx264'
  const encoders = preferred === 'h264_nvenc' ? ['h264_nvenc', 'libx264'] : ['libx264']

  for (const encoder of encoders) {
    try {
      console.log(`[Video] Re-encoding with ${encoder}: codec=${codec || 'unknown'} pix_fmt=${pixFmt || 'unknown'} profile=${profile || 'unknown'} width=${width} size=${(originalSize / 1024 / 1024).toFixed(1)}MB`)
      await runFfmpeg(buildEncodeArgs(filePath, compressedPath, encoder))
      const compressedSize = fs.statSync(compressedPath).size
      if (compressedSize > 0 && compressedSize < originalSize) {
        fs.unlinkSync(filePath)
        fs.renameSync(compressedPath, filePath)
        console.log(`[Video] Re-encode ${encoder}: ${(originalSize / 1024 / 1024).toFixed(1)}MB -> ${(compressedSize / 1024 / 1024).toFixed(1)}MB`)
      } else {
        try { fs.unlinkSync(compressedPath) } catch {}
      }
      return { optimized: true, encoder, codec, width, pixFmt: 'yuv420p', profile: 'high' }
    } catch (err) {
      console.error(`[Video] Re-encode failed with ${encoder}:`, err.message)
      try { fs.unlinkSync(compressedPath) } catch {}
    }
  }

  return { optimized: false, encoder: null, codec, width, pixFmt, profile }
}

async function createVideoThumbnail(filePath) {
  const thumbPath = filePath.replace(/\.\w+$/, '_thumb.jpg')
  const thumbName = path.basename(thumbPath)
  await runFfmpeg([
    '-ss', '00:00:01',
    '-i', path.basename(filePath),
    '-vframes', '1',
    '-vf', 'scale=720:-2',
    '-q:v', '3',
    '-y',
    thumbName,
  ], { timeout: 30000, cwd: path.dirname(filePath) })
  return thumbPath
}

function createMediaJob({ postId, userId, inputPath, posterUrl = '' }) {
  const result = db.prepare(`
    INSERT INTO media_jobs (post_id, user_id, input_path, poster_url)
    VALUES (?, ?, ?, ?)
  `).run(postId, userId, inputPath, posterUrl)
  startMediaWorker()
  return result.lastInsertRowid
}

function getMediaJob(jobId, userId) {
  const job = db.prepare('SELECT * FROM media_jobs WHERE id = ?').get(jobId)
  if (!job || (userId && job.user_id !== userId)) return null
  return formatMediaJob(job)
}

function formatMediaJob(job) {
  return {
    id: job.id,
    postId: 'p' + job.post_id,
    status: job.status,
    outputUrl: job.output_url || '',
    posterUrl: job.poster_url || '',
    error: job.error || '',
    attempts: job.attempts || 0,
    createdAt: job.created_at,
    completedAt: job.completed_at,
  }
}

async function processNextMediaJob() {
  const job = db.prepare(`
    SELECT * FROM media_jobs
    WHERE status = 'queued'
    ORDER BY created_at ASC
    LIMIT 1
  `).get()
  if (!job) return false

  db.prepare(`
    UPDATE media_jobs
    SET status = 'processing', started_at = datetime('now','localtime'), attempts = attempts + 1, error = ''
    WHERE id = ? AND status = 'queued'
  `).run(job.id)

  try {
    await optimizeUploadedVideo(job.input_path)
    let posterUrl = job.poster_url || ''
    try {
      const thumbPath = await createVideoThumbnail(job.input_path)
      posterUrl = '/uploads/' + path.basename(thumbPath)
    } catch (err) {
      console.warn('[MediaJob] thumbnail failed:', err.message)
    }

    const outputUrl = '/uploads/' + path.basename(job.input_path)
    db.transaction(() => {
      db.prepare(`
        UPDATE posts SET video_url = ? WHERE id = ? AND user_id = ?
      `).run(outputUrl, job.post_id, job.user_id)
      db.prepare(`
        UPDATE media_jobs
        SET status = 'completed', output_url = ?, poster_url = ?, completed_at = datetime('now','localtime')
        WHERE id = ?
      `).run(outputUrl, posterUrl, job.id)
    })()
  } catch (err) {
    console.error('[MediaJob] failed:', err.message)
    db.prepare(`
      UPDATE media_jobs
      SET status = 'failed', error = ?, completed_at = datetime('now','localtime')
      WHERE id = ?
    `).run(err.message || '媒体处理失败', job.id)
  }

  return true
}

function startMediaWorker() {
  if (workerStarted) return
  workerStarted = true
  workerTimer = setInterval(async () => {
    try {
      await processNextMediaJob()
    } catch (err) {
      console.error('[MediaJob] worker tick failed:', err.message)
    }
  }, 3000)
  workerTimer.unref?.()
  processNextMediaJob().catch(err => console.error('[MediaJob] initial run failed:', err.message))
}

function stopMediaWorker() {
  if (workerTimer) clearInterval(workerTimer)
  workerTimer = null
  workerStarted = false
}

module.exports = {
  optimizeUploadedVideo,
  createVideoThumbnail,
  createMediaJob,
  getMediaJob,
  processNextMediaJob,
  startMediaWorker,
  stopMediaWorker,
}
