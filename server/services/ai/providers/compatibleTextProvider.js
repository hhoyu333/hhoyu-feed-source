const { toDataUrl } = require('../imageSecurityService')
const { getValue } = require('../providerConfigService')
const { providerError, postJson, readChatText, parseJsonText } = require('./providerUtils')

function createCompatibleTextProvider({ id, label, apiKey, url, model, visionEnabled }) {
  const timeoutMs = Math.max(5000, Number(getValue('AI_PROVIDER_TIMEOUT_MS', '45000')) || 45000)
  const configured = Boolean(apiKey && url && model && visionEnabled)
  return {
    id,
    label,
    capabilities: ['text'],
    isConfigured: () => configured,
    status: () => ({
      ready: configured,
      reason: configured ? '' : `${label} 需配置 API Key、模型并启用支持截图输入的视觉端点`,
    }),
    async generateCaseExplanation({ screenshot, prompt }) {
      if (!configured) throw providerError(`${label} 尚未配置视觉工作流`, 'AI_NOT_CONFIGURED', 503)
      const response = await postJson(url, apiKey, {
        model,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: toDataUrl(screenshot) } }] }],
      }, timeoutMs, label)
      const text = readChatText(response)
      const parsed = parseJsonText(text)
      return typeof parsed === 'object'
        ? parsed
        : { plainExplanation: text, patientCommunication: text, socialSummary: text }
    },
    async generateSocialPost({ screenshot, prompt }) {
      if (!configured) throw providerError(`${label} 尚未配置视觉工作流`, 'AI_NOT_CONFIGURED', 503)
      const response = await postJson(url, apiKey, {
        model,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: toDataUrl(screenshot) } }] }],
      }, timeoutMs, label)
      return parseJsonText(readChatText(response), 'body')
    },
    // ── Unified methods ──
    async generate({ prompt, model: modelOverride, temperature, maxTokens }) {
      const m = modelOverride || model
      const response = await postJson(url, apiKey, {
        model: m,
        messages: [{ role: 'user', content: prompt }],
        temperature: temperature ?? 0.7,
        max_tokens: maxTokens || 4096,
      }, timeoutMs, label)
      return readChatText(response)
    },
    async generateJson({ prompt, model: modelOverride }) {
      const m = modelOverride || model
      const response = await postJson(url, apiKey, {
        model: m,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.3,
        max_tokens: 8192,
      }, timeoutMs, label)
      const text = readChatText(response)
      try { return JSON.parse(text) } catch { return { raw: text } }
    },
    async generateVision({ imageUrl, prompt: visionPrompt, model: modelOverride }) {
      if (!configured) throw providerError(`${label} 尚未配置`, 'AI_NOT_CONFIGURED', 503)
      const m = modelOverride || model
      const isDataUrl = imageUrl.startsWith('data:')
      const content = [{ type: 'text', text: visionPrompt }]
      content.push(isDataUrl
        ? { type: 'image_url', image_url: { url: imageUrl } }
        : { type: 'image_url', image_url: { url: toDataUrl(imageUrl) } })
      const response = await postJson(url, apiKey, {
        model: m,
        messages: [{ role: 'user', content }],
        temperature: 0.5,
      }, timeoutMs, label)
      return readChatText(response)
    },
    async generateImage({ prompt, size }) {
      throw providerError(`${label} 图片生成仅支持 OpenAI 和火山方舟`, 'AI_IMAGE_NOT_SUPPORTED', 501)
    },
  }
}

module.exports = { createCompatibleTextProvider }
