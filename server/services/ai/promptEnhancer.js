/**
 * Prompt Enhancer — Chinese→English translation + style mapping + quality tags
 *
 * Solves ComfyUI/SDXL's poor Chinese support by:
 * 1. Detecting Chinese characters in prompts
 * 2. Translating to English via the configured LLM text provider (direct API call)
 * 3. Mapping Chinese style names to English SD style keywords
 * 4. Injecting quality boosters and negative prompts
 * 5. Caching translations (LRU, max 500 entries) to avoid re-translation
 *
 * NOTE: Direct LLM API call (not via providerFactory) to avoid circular dependency
 * (comfyuiProvider → promptEnhancer → providerFactory → comfyuiProvider)
 */
const { getValue } = require('./providerConfigService')
const { postJson, readChatText } = require('./providers/providerUtils')

// ── Chinese style → English SD prompt keywords ──
const STYLE_TAGS = {
  '真实风格': 'photorealistic, hyperrealistic, highly detailed texture, 8K, dslr photo',
  '动漫风格': '2D anime illustration, cel shaded anime artwork, studio ghibli, makoto shinkai, flat color, clean lineart, anime screencap, anime key visual, vibrant colors, japanese anime, pixiv, no realism',
  '3D渲染': '3D render, octane render, unreal engine 5, ray tracing, CGI, blender, cinema 4D, 3D artwork, digital 3D, physically based rendering, global illumination, subsurface scattering, ambient occlusion, depth of field, bokeh, 8K render, no photograph, no 2D drawing',
  '水彩手绘': 'watercolor painting, hand-drawn illustration, watercolor on paper, wet-on-wet technique, soft washes, delicate brushstrokes, artistic, painterly style, ink and wash, visible paper texture, gentle color bleeding, traditional watercolor, aquarelle, no digital art, no photograph, no 3D',
  '赛博朋克': 'cyberpunk, neon lights, futuristic city, blade runner aesthetic, rain-slicked streets, holographic displays, chrome and steel, high tech low life, dystopian sci-fi, volumetric neon glow, cityscape at night, cybernetic, synthwave colors, purple and cyan lighting, no photorealism, no natural lighting',
  '复古胶片': 'vintage film photography, retro aesthetic, analog film, film grain, warm tones, kodak portra 400, fujifilm superia, light leaks, lens flare, 35mm film, nostalgic, muted colors, soft vintage glow, polaroid, lomography, no digital sharpness, no modern HDR, no CGI',
  '科普短片': 'scientific visualization, educational illustration, medical illustration style, clean vector art, infographic style, precise diagram, anatomical reference, scientific accuracy, clear labeling, minimalist design, isometric view, flat design with subtle gradients, studio lighting, white background, no photorealism, no artistic blur',
  '温馨感人': 'warm atmosphere, emotional storytelling, heartwarming scene, golden hour lighting, soft focus, shallow depth of field, intimate moment, cozy ambient light, tender expression, warm color palette, kodak gold, nostalgic glow, film-like softness, gentle bokeh, no harsh lighting, no cold tones, no sterile environment',
}

// Quality boosters appended to ALL prompts
const POSITIVE_BOOST = 'masterpiece, best quality, highly detailed, sharp focus, professional'

// Negative prompt — prevents common SD artifacts
const NEGATIVE_DEFAULT = [
  'lowres', 'bad anatomy', 'bad hands', 'text', 'error',
  'missing fingers', 'extra digit', 'fewer digits', 'cropped',
  'worst quality', 'low quality', 'normal quality',
  'jpeg artifacts', 'signature', 'watermark', 'username', 'blurry',
  'deformed', 'disfigured', 'ugly', 'extra limbs',
].join(', ')

// Anti-realism negative prompt — used for anime/illustration/非写实 styles
const NEGATIVE_ANTI_REALISM = NEGATIVE_DEFAULT + ', ' + [
  'photorealistic', 'realistic', 'photograph', 'photo',
  'hyperrealistic', '8K', 'dslr', 'raw photo', 'detailed texture',
].join(', ')

// Styles that should suppress realistic rendering (all non-真实风格)
const NON_REALISTIC_STYLES = new Set(['动漫风格', '3D渲染', '水彩手绘', '赛博朋克', '复古胶片', '科普短片', '温馨感人'])

// ── Chinese detection ──
const CHINESE_RE = /[\u4e00-\u9fff]/
function hasChinese(text) {
  return CHINESE_RE.test(text)
}

// ── LRU Cache ──
const MAX_CACHE = 500
const cache = new Map()

function cacheGet(key) {
  const entry = cache.get(key)
  if (!entry) return null
  // LRU: move to end
  cache.delete(key)
  cache.set(key, entry)
  return entry
}

function cacheSet(key, value) {
  if (cache.size >= MAX_CACHE) {
    // Delete oldest (first inserted)
    const first = cache.keys().next().value
    cache.delete(first)
  }
  cache.set(key, value)
}

// ── Core: enhance a prompt ──

/**
 * Translate Chinese text to English SD prompt via DeepSeek API.
 */
async function translateViaDeepSeek(chineseText) {
  const apiKey = getValue('DEEPSEEK_API_KEY')
  const baseUrl = getValue('DEEPSEEK_BASE_URL', 'https://api.deepseek.com/chat/completions')
  const model = getValue('DEEPSEEK_MODEL', 'deepseek-chat')

  if (!apiKey || !baseUrl) return null  // no LLM configured, skip

  const systemMsg = `You are a Stable Diffusion prompt translator. Translate the user's Chinese image generation prompt into a detailed, descriptive English prompt suitable for SDXL. Include ALL visual details: subject, style, lighting, composition, camera angle, mood, colors. Output ONLY the English prompt — no explanations, no quotes, no prefixes.`

  try {
    const response = await postJson(baseUrl, apiKey, {
      model,
      messages: [
        { role: 'system', content: systemMsg },
        { role: 'user', content: chineseText },
      ],
      temperature: 0.3,
      max_tokens: 300,
    }, 15000, 'DeepSeek')
    const translated = (readChatText(response) || '').trim()
    // Sanity: if result still contains Chinese, the LLM didn't translate
    if (!translated || hasChinese(translated)) return null
    return translated
  } catch {
    return null  // translation failed → use original
  }
}

/**
 * @param {string} rawPrompt  — user's raw prompt (may contain Chinese)
 * @param {string} style      — style name in Chinese (e.g. "真实风格"), optional
 * @returns {Promise<{positive: string, negative: string, translated: boolean}>}
 */
async function enhancePrompt(rawPrompt, style) {
  const trimmed = (rawPrompt || '').trim()
  if (!trimmed) {
    return { positive: POSITIVE_BOOST, negative: NEGATIVE_DEFAULT, translated: false }
  }

  // 1. Detect Chinese
  const needsTranslation = hasChinese(trimmed)

  // 2. Check cache
  const cacheKey = `${trimmed}|${style || ''}`
  const cached = cacheGet(cacheKey)
  if (cached) return { ...cached, translated: needsTranslation }

  // 3. Translate if needed
  let englishPrompt = trimmed
  if (needsTranslation) {
    const translated = await translateViaDeepSeek(trimmed)
    if (translated) englishPrompt = translated
  }

  // 4. Map style to English tags
  const styleTag = style ? (STYLE_TAGS[style] || '') : ''

  // 5. Build final positive prompt
  const parts = [englishPrompt, styleTag, POSITIVE_BOOST].filter(Boolean)
  const positive = parts.join(', ')

  // 6. Select negative prompt based on style
  const negative = (style && NON_REALISTIC_STYLES.has(style))
    ? NEGATIVE_ANTI_REALISM
    : NEGATIVE_DEFAULT

  // 7. Cache and return
  const result = { positive, negative, translated: needsTranslation }
  cacheSet(cacheKey, result)
  return result
}

module.exports = { enhancePrompt, hasChinese }
