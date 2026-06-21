const { getValue } = require('../providerConfigService')
const { providerError } = require('./providerUtils')
const { enhancePrompt } = require('../promptEnhancer')
const crypto = require('crypto')

const DEFAULT_MODEL = 'RealVisXL_V5.0_fp16.safetensors'
const GENERAL_MODEL = 'sd_xl_base_1.0.safetensors'

// Styles that benefit from the photorealistic checkpoint
const REALISTIC_STYLES = new Set(['真实风格'])

function resolveModel(explicitModel, style) {
  if (explicitModel) {
    console.log('[ComfyUI] Model explicitly specified:', explicitModel)
    return explicitModel
  }
  const chosen = (style && REALISTIC_STYLES.has(style)) ? DEFAULT_MODEL : GENERAL_MODEL
  console.log(`[ComfyUI] resolveModel: style="${style}" → ${chosen}`)
  return chosen
}

const NEGATIVE_PROMPT = [
  'low quality', 'blurry', 'distorted', 'deformed', 'ugly',
  'bad anatomy', 'bad proportions', 'extra limbs', 'cloned face',
  'disfigured', 'gross proportions', 'malformed limbs',
  'missing arms', 'missing legs', 'extra arms', 'extra legs',
  'fused fingers', 'too many fingers', 'long neck',
  'watermark', 'text', 'signature',
].join(', ')

function randomSeed() {
  return Math.floor(Math.random() * 0xFFFFFFFF)
}

// ═══════════════════════════════════════════════════════════
// Workflow Builders
// ═══════════════════════════════════════════════════════════

/**
 * TXT2IMG — Standard SDXL text-to-image workflow.
 * Prompt → CLIPTextEncode → KSampler → VAEDecode → SaveImage
 */
function buildTxt2ImgWorkflow(prompt, { seed, width, height, steps, cfg, model, negativePrompt } = {}) {
  return {
    '4': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: model || DEFAULT_MODEL },
    },
    '5': {
      class_type: 'EmptyLatentImage',
      inputs: {
        width: width ?? 1024,
        height: height ?? 1024,
        batch_size: 1,
      },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: { text: prompt, clip: ['4', 1] },
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: { text: negativePrompt || NEGATIVE_PROMPT, clip: ['4', 1] },
    },
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed: seed ?? randomSeed(),
        steps: steps ?? 20,
        cfg: cfg ?? 7,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: 1,
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: ['5', 0],
      },
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: { samples: ['3', 0], vae: ['4', 2] },
    },
    '9': {
      class_type: 'SaveImage',
      inputs: { filename_prefix: 'hhoyu_txt2img', images: ['8', 0] },
    },
  }
}

/**
 * IMG2IMG — Load an image, encode to latent, denoise partially, decode.
 * User uploads image → we upload to ComfyUI input dir → reference by filename.
 */
function buildImg2ImgWorkflow(prompt, imageFilename, { seed, steps, cfg, denoise, model, negativePrompt } = {}) {
  return {
    '4': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: model || DEFAULT_MODEL },
    },
    '10': {
      class_type: 'LoadImage',
      inputs: { image: imageFilename },
    },
    '11': {
      class_type: 'VAEEncode',
      inputs: { pixels: ['10', 0], vae: ['4', 2] },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: { text: prompt, clip: ['4', 1] },
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: { text: negativePrompt || NEGATIVE_PROMPT, clip: ['4', 1] },
    },
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed: seed ?? randomSeed(),
        steps: steps ?? 20,
        cfg: cfg ?? 7,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: denoise ?? 0.65,  // img2img: partial denoise
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: ['11', 0],
      },
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: { samples: ['3', 0], vae: ['4', 2] },
    },
    '9': {
      class_type: 'SaveImage',
      inputs: { filename_prefix: 'hhoyu_img2img', images: ['8', 0] },
    },
  }
}

// ═══════════════════════════════════════════════════════════
// CogVideoX Text-to-Video Workflow
// ═══════════════════════════════════════════════════════════

const COGVIDEO_MODEL = 'THUDM/CogVideoX-5b'

function buildCogVideoWorkflow(prompt, { seed, width, height, numFrames, steps, cfg, negativePrompt } = {}) {
  const fps = 8
  return {
    '20': {
      class_type: 'DownloadAndLoadCogVideoModel',
      inputs: {
        model: COGVIDEO_MODEL,
        precision: 'fp16',
        quantization: 'disabled',
        load_device: 'main_device',
        enable_sequential_cpu_offload: false,
        attention_mode: 'sdpa',
      },
    },
    '21': {
      class_type: 'CLIPLoader',
      inputs: {
        clip_name: 't5xxl_fp16.safetensors',
        type: 'sd3',
      },
    },
    '22': {
      class_type: 'CogVideoTextEncode',
      inputs: {
        clip: ['21', 0],
        prompt,
      },
    },
    '23': {
      class_type: 'CogVideoTextEncode',
      inputs: {
        clip: ['21', 0],
        prompt: negativePrompt || NEGATIVE_PROMPT,
      },
    },
    '24': {
      class_type: 'CogVideoSampler',
      inputs: {
        model: ['20', 0],
        positive: ['22', 0],
        negative: ['23', 0],
        seed: seed ?? randomSeed(),
        steps: steps ?? 30,
        cfg: cfg ?? 7,
        num_frames: numFrames ?? 49,
        samples: ['24a', 0],
        scheduler: 'CogVideoXDPMScheduler',
        denoise_strength: 1.0,
        teacache_args: ['24b', 0],
      },
    },
    '24a': {
      class_type: 'EmptyLatentImage',
      inputs: {
        width: (width ?? 720),
        height: (height ?? 480),
        batch_size: numFrames ?? 49,
      },
    },
    '24b': {
      class_type: 'CogVideoXTeaCache',
      inputs: {
        rel_l1_thresh: 0.3,
      },
    },
    '25': {
      class_type: 'CogVideoDecode',
      inputs: {
        vae: ['20', 1],
        samples: ['24', 0],
        enable_vae_tiling: false,
        tile_sample_min_height: 240,
        tile_sample_min_width: 360,
        tile_overlap_factor_height: 0.2,
        tile_overlap_factor_width: 0.2,
        auto_tile_size: false,
      },
    },
    '26': {
      class_type: 'VHS_VideoCombine',
      inputs: {
        images: ['25', 0],
        frame_rate: fps,
        loop_count: 0,
        filename_prefix: 'hhoyu_cogvideo',
        format: 'video/h264-mp4',
        pingpong: false,
        save_output: true,
        pix_fmt: 'yuv420p',
        crf: 19,
        save_metadata: true,
        trim_to_audio: false,
      },
    },
  }
}

// ═══════════════════════════════════════════════════════════
// ComfyUI API Helpers
// ═══════════════════════════════════════════════════════════

async function submitWorkflow(endpoint, workflow, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 15000))

  try {
    const body = JSON.stringify({ prompt: workflow })
    console.log('[ComfyUI] Workflow nodes:', Object.keys(workflow).join(','))
    console.log('[ComfyUI] Workflow body (first 500 chars):', body.substring(0, 500))
    const res = await fetch(`${endpoint}/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: controller.signal,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const detail = data.error?.message || data.error || res.statusText
      console.error('[ComfyUI] Submit failed. Full response:', JSON.stringify(data).substring(0, 1000))
      throw providerError(`ComfyUI 提交失败: ${detail}`, 'COMFYUI_SUBMIT_FAILED', res.status)
    }
    if (data.node_errors && Object.keys(data.node_errors).length > 0) {
      console.error('[ComfyUI] Node errors:', JSON.stringify(data.node_errors))
      throw providerError(`ComfyUI 工作流节点错误: ${JSON.stringify(data.node_errors)}`, 'COMFYUI_NODE_ERROR', 502)
    }
    return data.prompt_id
  } finally {
    clearTimeout(timer)
  }
}

async function waitForResult(endpoint, promptId, timeoutMs) {
  const deadline = Date.now() + Math.min(timeoutMs, 600000)
  const intervals = [2000, 2000, 5000, 5000, 10000, 10000, 15000, 15000, 15000, 15000]
  let intervalIdx = 0

  while (Date.now() < deadline) {
    await sleep(intervals[intervalIdx] ?? 10000)
    if (intervalIdx < intervals.length - 1) intervalIdx++

    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 8000)
      const res = await fetch(`${endpoint}/history/${promptId}`, {
        signal: controller.signal,
      })
      clearTimeout(timer)
      const data = await res.json().catch(() => ({}))
      const entry = data[promptId]
      if (entry && entry.outputs) {
        return entry.outputs
      }
    } catch (err) {
      if (err.name === 'AbortError') continue
      throw err
    }
  }

  throw providerError('ComfyUI 生成超时', 'COMFYUI_TIMEOUT', 504)
}

async function downloadImage(endpoint, imageInfo, timeoutMs) {
  const { filename, subfolder, type } = imageInfo
  const params = new URLSearchParams({ filename, subfolder: subfolder || '', type: type || 'output' })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 30000))

  try {
    const res = await fetch(`${endpoint}/view?${params}`, { signal: controller.signal })
    if (!res.ok) {
      throw providerError(`ComfyUI 下载图片失败: HTTP ${res.status}`, 'COMFYUI_DOWNLOAD_FAILED', 502)
    }
    const arrayBuffer = await res.arrayBuffer()
    return Buffer.from(arrayBuffer)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Upload an image to ComfyUI's input directory so LoadImage nodes can find it.
 */
async function uploadImageToComfyUI(endpoint, imageBuffer, filename, timeoutMs) {
  const formData = new FormData()
  // In Node.js we use a Blob-like approach
  const blob = new (require('buffer').Blob || (() => { throw new Error('Blob not available') }))()
  // Node 18+ has Blob; for older we fall back to node-fetch or manual multipart
  // Use a simple multipart upload approach
  const boundary = '----ComfyUIUpload' + crypto.randomBytes(8).toString('hex')
  const CRLF = '\r\n'

  const parts = [
    `--${boundary}`,
    `Content-Disposition: form-data; name="image"; filename="${filename}"`,
    `Content-Type: image/png`,
    '',
    '',
  ]
  const header = Buffer.from(parts.join(CRLF), 'utf8')
  const footer = Buffer.from(`${CRLF}--${boundary}--${CRLF}`, 'utf8')

  const body = Buffer.concat([header, imageBuffer, footer])

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 15000))

  try {
    const res = await fetch(`${endpoint}/upload/image`, {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      body,
      signal: controller.signal,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw providerError(`ComfyUI 上传图片失败: ${data.error || res.statusText}`, 'COMFYUI_UPLOAD_FAILED', 502)
    }
    return data.name || filename  // ComfyUI returns the stored filename
  } finally {
    clearTimeout(timer)
  }
}

function findFirstImage(outputs) {
  for (const nodeId of Object.keys(outputs)) {
    const nodeOutput = outputs[nodeId]
    if (nodeOutput.images && nodeOutput.images.length > 0) {
      return nodeOutput.images[0]
    }
  }
  throw providerError('ComfyUI 未返回图片', 'COMFYUI_NO_IMAGE', 502)
}

function findFirstVideo(outputs) {
  // VHS_VideoCombine outputs gifs under 'gifs' key (also used for mp4)
  for (const nodeId of Object.keys(outputs)) {
    const nodeOutput = outputs[nodeId]
    if (nodeOutput.gifs && nodeOutput.gifs.length > 0) {
      return nodeOutput.gifs[0]
    }
  }
  // Fallback: check for images (CogVideoXDecode might output image frames)
  for (const nodeId of Object.keys(outputs)) {
    const nodeOutput = outputs[nodeId]
    if (nodeOutput.images && nodeOutput.images.length > 0) {
      return nodeOutput.images[0]
    }
  }
  throw providerError('ComfyUI 未返回视频', 'COMFYUI_NO_VIDEO', 502)
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// ═══════════════════════════════════════════════════════════
// Provider Factory
// ═══════════════════════════════════════════════════════════

function createComfyUIProvider() {
  const endpoint = getValue('COMFYUI_ENDPOINT')
    ? getValue('COMFYUI_ENDPOINT').replace(/\/+$/, '')
    : ''
  const configured = Boolean(endpoint)
  const timeoutMs = Math.max(5000, Number(getValue('AI_PROVIDER_TIMEOUT_MS', '120000')) || 120000)

  const provider = {
    id: 'comfyui',
    label: 'ComfyUI (本地)',
    capabilities: ['image', 'image-to-image', 'video'],
    isConfigured: () => configured,
    status: () => ({
      ready: configured,
      reason: configured ? '' : 'COMFYUI_ENDPOINT 未配置',
    }),

    /** Text → Image */
    async generateImage({ prompt, width, height, steps, cfg, seed, model, style }) {
      if (!configured) throw providerError('ComfyUI 尚未配置', 'AI_NOT_CONFIGURED', 503)
      if (!prompt || !prompt.trim()) throw providerError('生成提示词为空', 'COMFYUI_EMPTY_PROMPT', 400)

      // Translate Chinese → English + inject style tags + quality boosters
      const enhanced = await enhancePrompt(prompt, style)
      if (enhanced.translated) {
        console.log('[ComfyUI] Prompt translated:', enhanced.positive.substring(0, 120) + '...')
      }

      const workflow = buildTxt2ImgWorkflow(enhanced.positive, {
        seed: seed ?? randomSeed(),
        width: width ?? 1024,
        height: height ?? 1024,
        steps: steps ?? 20,
        cfg: cfg ?? 7,
        model: resolveModel(model, style),
        negativePrompt: enhanced.negative,
      })

      const promptId = await submitWorkflow(endpoint, workflow, timeoutMs)
      const outputs = await waitForResult(endpoint, promptId, timeoutMs)
      const imageInfo = findFirstImage(outputs)
      return downloadImage(endpoint, imageInfo, timeoutMs)
    },

    /** Image → Image (variation / style transfer) */
    async generateImageFromImage({ prompt, imageBuffer, denoise, steps, cfg, seed, model, style }) {
      if (!configured) throw providerError('ComfyUI 尚未配置', 'AI_NOT_CONFIGURED', 503)
      if (!imageBuffer) throw providerError('未提供输入图片', 'COMFYUI_NO_INPUT_IMAGE', 400)

      // Upload input image to ComfyUI
      const uploadName = `hhoyu_input_${Date.now()}_${randomSeed().toString(36)}.png`
      const storedName = await uploadImageToComfyUI(endpoint, imageBuffer, uploadName, timeoutMs)

      // Translate + enhance prompt
      const enhanced = await enhancePrompt(prompt || '', style)
      if (enhanced.translated) {
        console.log('[ComfyUI] Img2Img prompt translated:', enhanced.positive.substring(0, 120) + '...')
      }

      const workflow = buildImg2ImgWorkflow(enhanced.positive, storedName, {
        seed: seed ?? randomSeed(),
        steps: steps ?? 25,       // img2img often benefits from more steps
        cfg: cfg ?? 7,
        denoise: denoise ?? 0.65,
        model: resolveModel(model, style),
        negativePrompt: enhanced.negative,
      })

      const promptId = await submitWorkflow(endpoint, workflow, timeoutMs)
      const outputs = await waitForResult(endpoint, promptId, timeoutMs)
      const imageInfo = findFirstImage(outputs)
      return downloadImage(endpoint, imageInfo, timeoutMs)
    },

    /** Generate multiple images from a prompt (for video frames) */
    async generateImageBatch({ prompt, count, width, height, steps, cfg, model, style }) {
      if (!configured) throw providerError('ComfyUI 尚未配置', 'AI_NOT_CONFIGURED', 503)
      if (!prompt || !prompt.trim()) throw providerError('生成提示词为空', 'COMFYUI_EMPTY_PROMPT', 400)
      const n = Math.min(count || 1, 30)

      // Translate + enhance once (not per frame — reuse cache)
      const enhanced = await enhancePrompt(prompt, style)
      if (enhanced.translated) {
        console.log('[ComfyUI] Batch prompt translated:', enhanced.positive.substring(0, 120) + '...')
      }

      const buffers = []
      for (let i = 0; i < n; i++) {
        const framePrompt = [
          enhanced.positive,
          i > 0 ? `frame ${i + 1}, slight variation` : 'opening frame',
        ].join(', ')

        const workflow = buildTxt2ImgWorkflow(framePrompt, {
          seed: randomSeed(),
          width: width ?? 1024,
          height: height ?? 576,  // 16:9 for video
          steps: steps ?? 20,
          cfg: cfg ?? 7,
          model: resolveModel(model, style),
          negativePrompt: enhanced.negative,
        })

        const promptId = await submitWorkflow(endpoint, workflow, timeoutMs)
        const outputs = await waitForResult(endpoint, promptId, timeoutMs)
        const imageInfo = findFirstImage(outputs)
        buffers.push(await downloadImage(endpoint, imageInfo, timeoutMs))
      }

      return buffers
    },

    /** CogVideoX text-to-video — true video generation */
    async generateVideo({ prompt, width, height, numFrames, steps, cfg, seed, style }) {
      if (!configured) throw providerError('ComfyUI 尚未配置', 'AI_NOT_CONFIGURED', 503)
      if (!prompt || !prompt.trim()) throw providerError('生成提示词为空', 'COMFYUI_EMPTY_PROMPT', 400)

      // Translate + enhance prompt (reuse existing pipeline)
      const enhanced = await enhancePrompt(prompt, style)
      if (enhanced.translated) {
        console.log('[ComfyUI] CogVideo prompt translated:', enhanced.positive.substring(0, 120) + '...')
      }

      const videoTimeout = Math.max(timeoutMs, 600000)  // video needs up to 10 min
      const workflow = buildCogVideoWorkflow(enhanced.positive, {
        seed: seed ?? randomSeed(),
        width: width ?? 720,
        height: height ?? 480,
        numFrames: numFrames ?? 49,   // 6s @ 8fps
        steps: steps ?? 50,
        cfg: cfg ?? 7,
        negativePrompt: enhanced.negative,
      })

      console.log(`[ComfyUI] CogVideoX: ${numFrames || 49} frames, ${width || 720}x${height || 480}, ${steps || 50} steps`)
      console.log('[ComfyUI] Submitting CogVideo workflow...')
      const promptId = await submitWorkflow(endpoint, workflow, videoTimeout)
      console.log('[ComfyUI] CogVideoX prompt_id:', promptId)
      const outputs = await waitForResult(endpoint, promptId, videoTimeout)
      const videoInfo = findFirstVideo(outputs)
      const videoBuffer = await downloadImage(endpoint, videoInfo, videoTimeout)

      return {
        buffer: videoBuffer,
        filename: videoInfo.filename || `cogvideo_${promptId}.mp4`,
        numFrames: numFrames || 49,
      }
    },

    // Legacy method — kept for backward compat with dental education workflow
    async generateDentalEducationImage({ prompt }) {
      return provider.generateImage({ prompt, width: 1024, height: 1024 })
    },
  }

  return provider
}

module.exports = { createComfyUIProvider }
