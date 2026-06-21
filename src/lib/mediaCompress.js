/**
 * Client-side image compression.
 *
 * Video is deliberately not transcoded in the browser. Selected video files
 * upload directly and are optimized asynchronously by the server media worker.
 */

let imageCompression = null

async function getImageCompression() {
  if (!imageCompression) {
    imageCompression = await import('browser-image-compression')
  }
  return imageCompression
}

/**
 * Compress an image for upload and return a preview-friendly data URL.
 */
export async function compressImage(file, opts = {}) {
  const lib = await getImageCompression()
  const options = {
    maxSizeMB: opts.maxSizeMB ?? 0.8,
    maxWidthOrHeight: opts.maxWidthOrHeight ?? 1920,
    useWebWorker: true,
    fileType: opts.fileType ?? 'image/webp',
    initialQuality: opts.initialQuality ?? 0.82,
    ...opts,
  }

  try {
    const compressedFile = await lib.default(file, options)
    const dataUrl = await lib.default.getDataUrlFromFile(compressedFile)
    return { file: compressedFile, dataUrl }
  } catch (err) {
    console.warn('[Compress] Image compression failed, using original:', err.message)
    return { file, dataUrl: await readFileAsDataURL(file) }
  }
}

export async function compressImages(files, opts = {}) {
  return Promise.all(files.map(file => compressImage(file, opts)))
}

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}
