const sharp = require('sharp')

async function sanitizeViewportScreenshot(buffer) {
  const normalized = await sharp(buffer, { limitInputPixels: 4096 * 4096 })
    .rotate()
    .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 9 })
    .toBuffer()
  const metadata = await sharp(normalized).metadata()
  const width = metadata.width || 1
  const height = metadata.height || 1
  const edgeX = Math.min(Math.max(12, Math.round(width * 0.07)), Math.max(0, Math.floor((width - 1) / 2)))
  const edgeY = Math.min(Math.max(20, Math.round(height * 0.12)), Math.max(0, Math.floor((height - 1) / 2)))
  const black = { r: 0, g: 0, b: 0, alpha: 1 }
  return sharp(normalized)
    .extract({
      left: edgeX,
      top: edgeY,
      width: Math.max(1, width - (edgeX * 2)),
      height: Math.max(1, height - (edgeY * 2)),
    })
    .extend({ top: edgeY, bottom: edgeY, left: edgeX, right: edgeX, background: black })
    .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 9 })
    .toBuffer()
}

function toDataUrl(buffer) {
  return `data:image/png;base64,${buffer.toString('base64')}`
}

module.exports = { sanitizeViewportScreenshot, toDataUrl }
