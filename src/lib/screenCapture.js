export async function captureScreenFrameDataUrl() {
  if (typeof navigator?.mediaDevices?.getDisplayMedia !== 'function') {
    throw new Error('当前环境不支持屏幕捕获')
  }

  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true })
  try {
    const video = document.createElement('video')
    video.srcObject = stream
    video.muted = true
    video.playsInline = true
    await video.play()

    await new Promise((resolve, reject) => {
      if (video.readyState >= 2) return resolve()
      const timer = window.setTimeout(() => {
        if (video.readyState >= 2) resolve()
        else reject(new Error('截图超时：无法捕获屏幕画面'))
      }, 3000)
      video.addEventListener('loadeddata', () => {
        window.clearTimeout(timer)
        resolve()
      }, { once: true })
    })

    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth || 1920
    canvas.height = video.videoHeight || 1080
    const ctx = canvas.getContext('2d')
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/webp', 0.9)
  } finally {
    stream.getTracks().forEach(track => track.stop())
  }
}
