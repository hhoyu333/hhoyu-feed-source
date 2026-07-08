import { useState, useRef, useEffect, useCallback } from 'react'
import Cropper from 'react-easy-crop'
import UserAvatar from './UserAvatar.jsx'
import { HASHTAG_SUGGESTIONS } from '../utils.js'
import { compressImage } from '../lib/mediaCompress.js'

const MAX_CHARS = 2000
const MAX_IMAGES = 4

async function getCroppedImg(imageSrc, pixelCrop) {
const image = await new Promise((resolve, reject) => {
const img = new Image()
img.onload = () => resolve(img)
img.onerror = reject
img.src = imageSrc
})
const canvas = document.createElement('canvas')
const ctx = canvas.getContext('2d')
canvas.width = pixelCrop.width
canvas.height = pixelCrop.height
ctx.drawImage(
image,
pixelCrop.x, pixelCrop.y,
pixelCrop.width, pixelCrop.height,
0, 0,
pixelCrop.width, pixelCrop.height
)
return new Promise((resolve) => {
canvas.toBlob((blob) => {
resolve(new File([blob], 'screenshot-crop.jpg', { type: 'image/jpeg' }))
}, 'image/jpeg', 0.92)
})
}

async function imageSourceToObjectUrl(src, fileName = 'screenshot.webp') {
if (!src) return { file: null, url: '' }
if (src.startsWith('blob:')) return { file: null, url: src }
const response = await fetch(src)
const blob = await response.blob()
const file = new File([blob], fileName, { type: blob.type || 'image/webp' })
return { file, url: URL.createObjectURL(file) }
}

function revokeObjectUrl(url) {
if (typeof url === 'string' && url.startsWith('blob:')) URL.revokeObjectURL(url)
}

// ── Format helpers ──
function formatSize(bytes) {
if (!bytes || bytes === 0) return '0 B'
if (bytes < 1024) return bytes + ' B'
if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}

async function createVideoPoster(file, duration) {
const src = URL.createObjectURL(file)
const video = document.createElement('video')
video.preload = 'auto'
video.muted = true
video.playsInline = true
try {
await new Promise((resolve, reject) => {
video.onloadeddata = resolve
video.onerror = () => reject(new Error('无法读取视频画面'))
video.src = src
})
const captureAt = Math.min(1, Math.max(0, (duration || video.duration || 0) / 10))
if (captureAt > 0) {
await new Promise((resolve) => {
video.onseeked = resolve
video.currentTime = captureAt
})
}
const maxWidth = 720
const scale = Math.min(1, maxWidth / (video.videoWidth || maxWidth))
const canvas = document.createElement('canvas')
canvas.width = Math.max(1, Math.round((video.videoWidth || maxWidth) * scale))
canvas.height = Math.max(1, Math.round((video.videoHeight || 405) * scale))
canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
const blob = await new Promise((resolve, reject) => {
canvas.toBlob(result => result ? resolve(result) : reject(new Error('封面生成失败')), 'image/jpeg', 0.82)
})
return new File([blob], 'video-poster.jpg', { type: 'image/jpeg' })
} finally {
URL.revokeObjectURL(src)
}
}

export default function PostModal({ onPost, onOpenArticle, onClose, initialContent = '', initialMediaUrls, initialScreenCapture = false, initialScreenshotSrc = '', trendingHashtags = [] }) {
const [text, setText] = useState(initialContent)
const [images, setImages] = useState([])
const [videoFile, setVideoFile] = useState(null)
const [videoPosterFile, setVideoPosterFile] = useState(null)
const [videoUrl, setVideoUrl] = useState(null)
const [showHashtags, setShowHashtags] = useState(false)
const [loading, setLoading] = useState(false)
const [error, setError] = useState(null)
const [uploadProgress, setUploadProgress] = useState(0)
const [videoOriginalSize, setVideoOriginalSize] = useState(0)
const [shareCost, setShareCost] = useState(0)
const [visibility, setVisibility] = useState('self')
const imageInputRef = useRef(null)
const videoInputRef = useRef(null)
const textareaRef = useRef(null)
const [screenshotFile, setScreenshotFile] = useState(null)
const [screenshotSrc, setScreenshotSrc] = useState(null)
const [screenshotCrop, setScreenshotCrop] = useState({ x: 0, y: 0 })
const [screenshotZoom, setScreenshotZoom] = useState(1)
const [screenshotCropPixels, setScreenshotCropPixels] = useState(null)
const autoScreenCaptureStartedRef = useRef(false)
const hasInitialScreenshot = !!initialScreenshotSrc
const canUseSystemScreenCapture = typeof navigator?.mediaDevices?.getDisplayMedia === 'function' && !hasInitialScreenshot

const addImages = useCallback(async (files) => {
const available = MAX_IMAGES - images.length
const toAdd = files.filter(file => file?.type.startsWith('image/')).slice(0, available)
if (toAdd.length === 0) return
setLoading(true)
try {
const compressed = await Promise.all(toAdd.map(file => compressImage(file)))
setImages(prev => [...prev, ...compressed.map(result => result.dataUrl)].slice(0, MAX_IMAGES))
setError(null)
} catch {
setError('图片处理失败，请更换图片后重试')
} finally {
setLoading(false)
}
}, [images.length])

// ── Screen capture ──
const handleScreenCapture = useCallback(async () => {
try {
const stream = await navigator.mediaDevices.getDisplayMedia({ video: true })
const video = document.createElement('video')
video.srcObject = stream
video.play()

// Wait until video has rendered at least one real frame
await new Promise((resolve, reject) => {
const checkReady = () => {
// readyState >= 2 = HAVE_CURRENT_DATA: at least one frame available
if (video.readyState >= 2) return resolve()
// Also listen for loadeddata as a fallback
video.addEventListener('loadeddata', resolve, { once: true })
// Timeout after 3s to avoid hanging
setTimeout(() => {
if (video.readyState >= 2) resolve()
else reject(new Error('截图超时：无法捕获屏幕画面'))
}, 3000)
}
checkReady()
})

const canvas = document.createElement('canvas')
canvas.width = video.videoWidth || 1920
canvas.height = video.videoHeight || 1080
const ctx = canvas.getContext('2d')
ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
stream.getTracks().forEach(t => t.stop())

const blob = await new Promise(r => canvas.toBlob(r, 'image/webp', 0.9))
const file = new File([blob], 'screenshot.webp', { type: 'image/webp' })
const src = URL.createObjectURL(file)
setScreenshotFile(file)
setScreenshotSrc(src)
setScreenshotCrop({ x: 0, y: 0 })
setScreenshotZoom(1)
setScreenshotCropPixels(null)
} catch (err) {
if (err.name !== 'AbortError') {
const message = /not supported/i.test(err.message || '')
? '当前环境不支持系统截屏。请在医学影像页点击“沟通截图”，会直接截取当前影像视窗。'
: (err.message || '请允许屏幕捕获权限')
setError('截图失败: ' + message)
}
}
}, [])

useEffect(() => {
if (!initialScreenCapture || autoScreenCaptureStartedRef.current) return
autoScreenCaptureStartedRef.current = true
const timer = window.setTimeout(() => handleScreenCapture(), 300)
return () => window.clearTimeout(timer)
}, [initialScreenCapture, handleScreenCapture])

useEffect(() => {
if (!initialScreenshotSrc || autoScreenCaptureStartedRef.current) return
autoScreenCaptureStartedRef.current = true
let disposed = false
imageSourceToObjectUrl(initialScreenshotSrc).then(({ file, url }) => {
if (disposed) {
revokeObjectUrl(url)
return
}
setScreenshotFile(file)
setScreenshotSrc(url)
setScreenshotCrop({ x: 0, y: 0 })
setScreenshotZoom(1)
setScreenshotCropPixels(null)
}).catch(() => setError('截图载入失败，请重试'))
return () => { disposed = true }
}, [initialScreenshotSrc])

const allHashtags = [...new Set([
...(JSON.parse(localStorage.getItem('admin-hashtags') || '[]')),
...trendingHashtags,
...HASHTAG_SUGGESTIONS,
])]
const remaining = MAX_CHARS - text.length
const isOverLimit = remaining < 0
const canSubmit = (text.trim().length > 0 || images.length > 0 || videoFile) && !isOverLimit && !loading

useEffect(() => { textareaRef.current?.focus() }, [])
useEffect(() => {
const handler = (e) => { if (e.key === 'Escape') onClose() }
window.addEventListener('keydown', handler)
return () => window.removeEventListener('keydown', handler)
}, [onClose])
useEffect(() => { return () => { if (videoUrl) URL.revokeObjectURL(videoUrl) } }, [])
useEffect(() => { return () => { revokeObjectUrl(screenshotSrc) } }, [screenshotSrc])

// ── Pre-attach media from CreatorPage publish ──
useEffect(() => {
  if (!initialMediaUrls) return
  const { coverUrl, videoUrl: prefillVideoUrl } = initialMediaUrls

  // Preload cover image
  if (coverUrl && images.length === 0) {
    const loadCover = async () => {
      try {
        const resp = await fetch(coverUrl)
        const blob = await resp.blob()
        const file = new File([blob], 'cover.jpg', { type: blob.type || 'image/jpeg' })
        const compressed = await compressImage(file)
        setImages([compressed.dataUrl])
      } catch (e) {
        console.warn('[PostModal] Failed to pre-attach cover:', e.message)
      }
    }
    loadCover()
  }

  // Preload video (only if no video already selected and no images loaded)
  if (prefillVideoUrl && !videoFile && images.length === 0) {
    const loadVideo = async () => {
      try {
        const resp = await fetch(prefillVideoUrl)
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
        const blob = await resp.blob()
        if (!blob.type.startsWith('video/')) return
        const file = new File([blob], 'video.mp4', { type: blob.type || 'video/mp4' })
        const previewUrl = URL.createObjectURL(file)
        if (videoUrl) URL.revokeObjectURL(videoUrl)
        setVideoUrl(previewUrl)
        setVideoOriginalSize(file.size)
        setVideoFile(file)
        try {
          const duration = await new Promise((resolve) => {
            const v = document.createElement('video')
            v.preload = 'metadata'
            v.onloadedmetadata = () => resolve(v.duration || 0)
            v.onerror = () => resolve(0)
            v.src = previewUrl
          })
          if (duration > 0) {
            setVideoPosterFile(await createVideoPoster(file, duration))
          }
        } catch {
          setVideoPosterFile(null)
        }
      } catch (e) {
        console.warn('[PostModal] Failed to pre-attach video:', e.message)
      }
    }
    loadVideo()
  }
}, [initialMediaUrls?.coverUrl, initialMediaUrls?.videoUrl]) // eslint-disable-line

// ── Paste handler: auto-detect clipboard images ──
useEffect(() => {
const handler = async (e) => {
const items = e.clipboardData?.items
if (!items || images.length >= MAX_IMAGES) return
for (const item of items) {
if (item.type.startsWith('image/')) {
e.preventDefault()
const file = item.getAsFile()
if (!file) continue
await addImages([file])
break
}
}
}
document.addEventListener('paste', handler)
return () => document.removeEventListener('paste', handler)
}, [addImages, images.length])

// ── Compress selected images and add them to the post ──
const handleImagesSelect = useCallback(async (e) => {
const files = Array.from(e.target.files || [])
await addImages(files)
e.target.value = ''
}, [addImages])

const confirmScreenshotCrop = useCallback(async () => {
if (!screenshotSrc || !screenshotCropPixels) return
setLoading(true)
try {
const croppedFile = await getCroppedImg(screenshotSrc, screenshotCropPixels)
const { dataUrl } = await compressImage(croppedFile)
setImages(prev => [...prev, dataUrl].slice(0, MAX_IMAGES))
setError(null)
} catch {
try {
if (!screenshotFile) throw new Error('缺少截图文件')
const { dataUrl } = await compressImage(screenshotFile)
setImages(prev => [...prev, dataUrl].slice(0, MAX_IMAGES))
} catch {
setError('截图处理失败，请重试')
}
} finally {
setLoading(false)
revokeObjectUrl(screenshotSrc)
setScreenshotFile(null)
setScreenshotSrc(null)
setScreenshotCropPixels(null)
}
}, [screenshotFile, screenshotSrc, screenshotCropPixels])

const cancelScreenshotCrop = () => {
revokeObjectUrl(screenshotSrc)
setScreenshotFile(null)
setScreenshotSrc(null)
setScreenshotCropPixels(null)
}

// Large videos are uploaded once and compressed asynchronously by the media worker.
const handleVideoSelect = useCallback(async (e) => {
const file = e.target.files?.[0]
if (!file || !file.type.startsWith('video/')) return

const MAX_RAW_MB = 300
if (file.size > MAX_RAW_MB * 1024 * 1024) {
const sizeMB = (file.size / 1024 / 1024).toFixed(1)
setError(`视频文件过大（${sizeMB}MB），单个视频不能超过 ${MAX_RAW_MB}MB。请裁剪后重试。`)
e.target.value = ''
return
}

const tempUrl = URL.createObjectURL(file)
const videoEl = document.createElement('video')
videoEl.preload = 'metadata'
const duration = await new Promise((resolve) => {
videoEl.onloadedmetadata = () => { URL.revokeObjectURL(tempUrl); resolve(videoEl.duration) }
videoEl.onerror = () => { URL.revokeObjectURL(tempUrl); resolve(0) }
videoEl.src = tempUrl
})
if (duration > 300) {
setError(`视频时长不能超过 5 分钟（当前 ${Math.round(duration / 60)} 分 ${Math.round(duration % 60)} 秒），请剪辑后重试`)
e.target.value = ''
return
}
const previewUrl = URL.createObjectURL(file)
if (videoUrl) URL.revokeObjectURL(videoUrl)
setVideoUrl(previewUrl)
setVideoOriginalSize(file.size)
setVideoFile(file)
try {
setVideoPosterFile(await createVideoPoster(file, duration))
} catch {
setVideoPosterFile(null)
}
setError(null)
setImages([]); e.target.value = ''
}, [videoUrl])

const handleSubmit = async () => {
if (!canSubmit) return
setLoading(true); setError(null)
try {
if (videoFile && videoFile.size > 300 * 1024 * 1024) {
const sizeMB = (videoFile.size / 1024 / 1024).toFixed(1)
setError(`视频文件过大（${sizeMB}MB），超过服务器限制 300MB。请尝试上传更短的视频。`)
setLoading(false)
return
}
setUploadProgress(0)
const ok = await onPost(text.trim(), images, videoFile, shareCost, videoPosterFile, videoFile ? (p) => setUploadProgress(p) : null, null, visibility)
if (ok) { setText(''); setImages([]); setVideoFile(null); setVideoPosterFile(null); setUploadProgress(0); if (videoUrl) { URL.revokeObjectURL(videoUrl); setVideoUrl(null) }; onClose() }
else setError('发布失败，请重试')
} catch (err) { 
// ⭐ H3 fix: Show the actual server error message instead of generic fallback
setError(err.message || '发布失败，请重试')
}
finally { setLoading(false) }
}

const handleKeyDown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); handleSubmit() } }
const removeImage = (index) => setImages(prev => prev.filter((_, i) => i !== index))
const removeVideo = () => { if (videoUrl) URL.revokeObjectURL(videoUrl); setVideoFile(null); setVideoPosterFile(null); setVideoUrl(null); setVideoOriginalSize(0) }
const insertHashtag = (tag) => {
setText(prev => prev + (prev && !prev.endsWith(' ') && !prev.endsWith('\n') ? ' ' : '') + tag + ' ')
setShowHashtags(false); textareaRef.current?.focus()
}
useEffect(() => {
const el = textareaRef.current
if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 300) + 'px' }
}, [text])

const progressPercent = Math.max(0, Math.min(100, (text.length / MAX_CHARS) * 100))
const progressColor = text.length > MAX_CHARS ? '#ef4444' : text.length > MAX_CHARS - 200 ? '#f59e0b' : '#3b82f6'
const gridClass = images.length === 1 ? 'grid-cols-1' : images.length === 2 ? 'grid-cols-2' : images.length === 3 ? 'grid-cols-2' : 'grid-cols-2'

return (
<>
<div className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh]" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
<div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
<div className="relative w-full max-w-xl bg-white dark:bg-gray-900 rounded-2xl shadow-2xl overflow-hidden animate-fadeIn">
{/* Header */}
<div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700">
<button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors">
<svg className="w-5 h-5 text-gray-700 dark:text-gray-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
</button>
<span className="text-sm text-gray-400">{images.length > 0 ? `${images.length} 张图片` : videoFile ? '视频' : '文字'}</span>
</div>

{/* Error */}
{error && (
<div className="mx-4 mt-3 px-4 py-2.5 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl text-sm text-red-700 dark:text-red-400">
{error}<button onClick={() => setError(null)} className="float-right text-red-400 hover:text-red-600">✕</button>
</div>
)}

{/* Body */}
<div className="px-4 pt-3 pb-4">
<div className="flex gap-3">
<div className="shrink-0"><UserAvatar user={{ displayName: '你' }} size="md" /></div>
<div className="flex-1 min-w-0">
<textarea ref={textareaRef} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={handleKeyDown}
placeholder="有什么新鲜事？" rows={4} maxLength={MAX_CHARS + 100}
className="w-full resize-none bg-transparent text-lg text-gray-900 dark:text-gray-100 placeholder-gray-400 outline-none py-1 leading-relaxed min-h-[120px]" />

{/* Image grid preview */}
{images.length > 0 && (
<div className={`grid ${gridClass} gap-1.5 mt-2 rounded-xl overflow-hidden`}>
{images.map((img, i) => (
<div key={i} className={`relative group ${images.length === 3 && i === 0 ? 'row-span-2' : ''}`}>
<img src={img} alt={`图片 ${i + 1}`} className="w-full object-cover rounded-lg"
style={{ maxHeight: images.length === 1 ? '280px' : '180px', minHeight: '100px' }} />
{/* Remove button — top-right */}
<button onClick={() => removeImage(i)}
className="absolute top-1.5 right-1.5 w-6 h-6 bg-black/60 hover:bg-black/80 text-white rounded-full flex items-center justify-center text-xs z-10">✕</button>
</div>
))}
</div>
)}

{/* Video preview */}
{videoUrl && (
<div className="relative mt-2 rounded-xl overflow-hidden bg-black">
<video src={videoUrl} className="w-full max-h-56" controls preload="metadata" />
<div className="absolute bottom-2 left-2 rounded-full bg-black/65 px-2.5 py-1 text-xs text-white/90">
{formatSize(videoOriginalSize)} · 发布后自动优化
</div>
<button onClick={removeVideo} className="absolute top-2 right-2 w-7 h-7 bg-black/60 hover:bg-black/80 text-white rounded-full flex items-center justify-center z-10">✕</button>
</div>
)}
</div>
</div>
</div>

{/* Footer toolbar */}
<div className="border-t border-gray-100 dark:border-gray-800">
{showHashtags && (
<div className="px-4 pt-3 pb-2">
<div className="flex items-center gap-1.5 overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
{allHashtags.map((tag) => (
<button key={tag} onClick={() => insertHashtag(tag)}
className="shrink-0 px-2 py-1 text-[11px] text-blue-500 dark:text-blue-400 bg-blue-50/60 dark:bg-blue-900/30 hover:bg-blue-100 dark:hover:bg-blue-900/50 rounded-md transition-colors whitespace-nowrap border border-blue-100 dark:border-blue-800">
{tag}</button>
))}
</div>
</div>
)}
<div className="px-4 py-3 flex items-center justify-between">
<div className="flex items-center gap-2">
<button onClick={() => imageInputRef.current?.click()} disabled={videoFile !== null || images.length >= MAX_IMAGES}
className={`w-9 h-9 flex items-center justify-center rounded-full transition-colors ${
images.length >= MAX_IMAGES ? 'text-gray-300 cursor-not-allowed' :
videoFile ? 'text-gray-300 cursor-not-allowed' :
images.length > 0 ? 'bg-green-50 dark:bg-green-900/30 text-green-500' : 'text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30'
}`} title={`添加图片 (${images.length}/${MAX_IMAGES})`}>
<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
</button>
{/* Screenshot crop tool. Hidden when a medical-image screenshot is already loaded. */}
{canUseSystemScreenCapture && (
<button onClick={handleScreenCapture} disabled={videoFile !== null || images.length >= MAX_IMAGES}
className={`w-9 h-9 flex items-center justify-center rounded-full transition-colors ${
images.length >= MAX_IMAGES || videoFile ? 'text-gray-300 cursor-not-allowed' :
'text-gray-500 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/30'
}`} title="截屏裁剪（选择屏幕后框选区域）">
<svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="6" r="3"/><path d="M8.12 8.12L19 19"/><path d="M21 5L8.12 15.88"/><circle cx="6" cy="18" r="3"/></svg>
</button>
)}
<button onClick={() => videoInputRef.current?.click()} disabled={images.length > 0}
className={`w-9 h-9 flex items-center justify-center rounded-full transition-colors ${
videoFile ? 'bg-purple-50 dark:bg-purple-900/30 text-purple-500' :
images.length > 0 ? 'text-gray-300 cursor-not-allowed' : 'text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/30'
}`} title="添加视频">
<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
</button>
<button onClick={onOpenArticle}
className="hidden lg:flex w-9 h-9 items-center justify-center rounded-full text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
title="写文章">
<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5A3.375 3.375 0 0010.125 2.25H8.25m0 12.75h7.5m-7.5 3h7.5M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.625a9 9 0 00-9-9z" /></svg>
</button>
<div className="relative">
<button onClick={() => setShowHashtags(!showHashtags)}
className={`w-9 h-9 flex items-center justify-center rounded-full transition-colors ${showHashtags ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-500' : 'text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30'}`} title="话题标签">
<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14" /></svg>
</button>
</div>
<input ref={imageInputRef} type="file" accept="image/*" className="hidden" onChange={handleImagesSelect} />
<input ref={videoInputRef} type="file" accept="video/*" className="hidden" onChange={handleVideoSelect} />
</div>

<div className="flex items-center gap-3">
<select value={shareCost} onChange={e => setShareCost(Number(e.target.value))}
className="text-xs bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-full px-2 py-1 text-gray-600 dark:text-gray-400 outline-none focus:ring-1 focus:ring-amber-400 cursor-pointer"
title="设置分享价格">
<option value="0">🔄 免费分享</option>
<option value="5">🪙 5 徽章</option><option value="10">🪙 10 徽章</option>
<option value="20">🪙 20 徽章</option><option value="50">🪙 50 徽章</option>
</select>
<select value={visibility} onChange={e => setVisibility(e.target.value)}
className="text-xs bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-full px-2 py-1 text-gray-600 dark:text-gray-400 outline-none focus:ring-1 focus:ring-blue-400 cursor-pointer"
title="可见范围">
<option value="public">🌐 公开</option>
<option value="self">🔒 仅自己</option>
</select>
{text.length > 0 && (
<div className="flex items-center gap-1.5">
<svg className="w-6 h-6 -rotate-90" viewBox="0 0 32 32">
<circle cx="16" cy="16" r="14" fill="none" stroke="#e5e7eb" strokeWidth="2.5" />
<circle cx="16" cy="16" r="14" fill="none" stroke={progressColor} strokeWidth="2.5"
strokeDasharray={`${2 * Math.PI * 14}`} strokeDashoffset={`${2 * Math.PI * 14 * (1 - progressPercent / 100)}`}
strokeLinecap="round" className="transition-all duration-300" />
</svg>
{text.length > MAX_CHARS - 200 && <span className={`text-xs font-medium ${isOverLimit ? 'text-red-500' : 'text-yellow-500'}`}>{remaining}</span>}
</div>
)}
<button onClick={handleSubmit} disabled={!canSubmit}
className={`px-5 py-2 rounded-full font-bold text-sm transition-all ${
canSubmit ? 'bg-blue-500 text-white hover:bg-blue-600 active:scale-95' : 'bg-blue-200 dark:bg-blue-800 text-white cursor-not-allowed'
} ${loading ? 'opacity-70' : ''}`}>
{loading ? (uploadProgress > 0 ? `上传中 ${uploadProgress}%` : '发布中...') : '发帖'}
</button>
</div>
</div>
</div>
</div>

{/* PC screenshot crop overlay; uploaded images bypass this flow. */}
{screenshotSrc && (
<div className="fixed inset-0 z-[100] flex flex-col bg-black">
<div className="flex items-center justify-between px-4 py-3 bg-black/80 text-white shrink-0">
<button onClick={cancelScreenshotCrop} className="text-sm font-medium px-3 py-1.5 rounded-full hover:bg-white/10 transition-colors">取消</button>
<span className="text-sm text-white/70">截屏裁剪 - 拖动定位，滚轮缩放</span>
<button onClick={confirmScreenshotCrop}
className="text-sm font-bold bg-blue-500 hover:bg-blue-600 px-5 py-1.5 rounded-full transition-colors">
确认裁剪
</button>
</div>
<div className="flex-1 relative">
<Cropper
image={screenshotSrc}
crop={screenshotCrop}
zoom={screenshotZoom}
aspect={4 / 3}
onCropChange={setScreenshotCrop}
onZoomChange={setScreenshotZoom}
onCropComplete={(_, area) => setScreenshotCropPixels(area)}
cropShape="rect"
showGrid={true}
style={{ containerStyle: { backgroundColor: '#111' } }}
/>
</div>
<div className="flex items-center justify-center gap-3 px-4 py-4 bg-black/90 shrink-0">
<span className="text-white/50 text-sm">缩小</span>
<input
type="range"
min={1}
max={3}
step={0.01}
value={screenshotZoom}
onChange={(e) => setScreenshotZoom(Number(e.target.value))}
className="w-48 h-1 accent-blue-500"
/>
<span className="text-white/50 text-sm">放大</span>
</div>
</div>
)}
</div>
</>
)
}
