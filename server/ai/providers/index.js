// AI Core — Unified Provider Interface
// Wraps existing provider infrastructure with a clean, unified API.
// All new AI features MUST use this interface, never direct provider access.

const { invoke } = require('../../services/ai/providerFactory')
const { getValue } = require('../../services/ai/providerConfigService')

// ── Unified generate: text completion ──
async function generate(prompt, options = {}) {
  const { model, temperature, maxTokens } = options
  const result = await invoke('text', 'generate', {
    prompt,
    model: model || getValue('AI_TEXT_MODEL'),
    temperature: temperature ?? 0.7,
    maxTokens: maxTokens || 4096,
  })
  return result.result
}

// ── Unified generateJson: structured output ──
async function generateJson(prompt, schema = null) {
  const schemaInstruction = schema
    ? `\n\n你必须以严格的 JSON 格式返回，结构如下：\n\`\`\`json\n${JSON.stringify(schema, null, 2)}\n\`\`\`\n确保返回的是纯 JSON，不要包含 markdown 代码块标记外的任何内容。`
    : '\n\n返回严格 JSON 格式。'
  const result = await invoke('text', 'generateJson', { prompt: prompt + schemaInstruction })
  return result.result
}

// ── Unified generateVision: image understanding ──
async function generateVision(imageUrl, prompt) {
  const result = await invoke('text', 'generateVision', { imageUrl, prompt })
  return result.result
}

// ── Unified imageGenerate: image creation ──
async function imageGenerate(prompt, options = {}) {
  const { style, size } = options
  const result = await invoke('image', 'generateImage', { prompt, style, size })
  return result.result
}

// ── Speak to text (reserved) ──
async function speechToText(audio) {
  // Future: integrate Whisper / FunASR
  throw Object.assign(new Error('语音识别功能尚未接入'), { code: 'SPEECH_NOT_CONFIGURED', status: 501 })
}

module.exports = {
  generate,
  generateJson,
  generateVision,
  imageGenerate,
  speechToText,
}
