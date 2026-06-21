const { toDataUrl } = require('../imageSecurityService')
const { getValue } = require('../providerConfigService')
const { providerError, postJson, readResponseText, parseJsonText } = require('./providerUtils')

const API_URL = 'https://api.openai.com/v1/responses'

function createOpenAIProvider() {
  const timeoutMs = Math.max(5000, Number(getValue('AI_PROVIDER_TIMEOUT_MS', getValue('OPENAI_TIMEOUT_MS', '45000'))) || 45000)
  const apiKey = getValue('OPENAI_API_KEY')
  const textModel = getValue('OPENAI_TEXT_MODEL', 'gpt-4.1-mini')
  const imageModel = getValue('OPENAI_IMAGE_MODEL', textModel)
  return {
    id: 'openai',
    label: 'OpenAI',
    capabilities: ['text', 'image'],
    isConfigured: () => Boolean(apiKey),
    status: () => ({ ready: Boolean(apiKey), reason: apiKey ? '' : 'OPENAI_API_KEY 未配置' }),
    async generateCaseExplanation({ screenshot, prompt }) {
      if (!apiKey) throw providerError('AI服务尚未配置', 'AI_NOT_CONFIGURED', 503)
      const response = await postJson(API_URL, apiKey, {
        model: textModel,
        store: false,
        input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }, { type: 'input_image', image_url: toDataUrl(screenshot), detail: 'high' }] }],
      }, timeoutMs, 'OpenAI')
      const text = readResponseText(response)
      const parsed = parseJsonText(text)
      return typeof parsed === 'object'
        ? parsed
        : { plainExplanation: text, patientCommunication: text, socialSummary: text }
    },
    async generateSocialPost({ screenshot, prompt }) {
      if (!apiKey) throw providerError('AI服务尚未配置', 'AI_NOT_CONFIGURED', 503)
      const response = await postJson(API_URL, apiKey, {
        model: textModel,
        store: false,
        input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }, { type: 'input_image', image_url: toDataUrl(screenshot), detail: 'low' }] }],
      }, timeoutMs, 'OpenAI')
      return parseJsonText(readResponseText(response), 'body')
    },
    async generateDentalEducationImage({ screenshot, prompt }) {
      if (!apiKey) throw providerError('AI图片服务尚未配置', 'AI_NOT_CONFIGURED', 503)
      const response = await postJson(API_URL, apiKey, {
        model: imageModel,
        store: false,
        tools: [{ type: 'image_generation', quality: 'low', size: '1024x1024' }],
        input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }, { type: 'input_image', image_url: toDataUrl(screenshot), detail: 'high' }] }],
      }, timeoutMs, 'OpenAI')
      const imageOutput = (response.output || []).find(item => item.type === 'image_generation_call' && item.result)
      if (!imageOutput) throw providerError('AI未返回图片结果', 'AI_IMAGE_EMPTY', 502)
      return Buffer.from(imageOutput.result, 'base64')
    },
    // ── Unified methods (Responses API) ──
    async generate({ prompt, model: modelOverride, temperature, maxTokens }) {
      if (!apiKey) throw providerError('AI服务尚未配置', 'AI_NOT_CONFIGURED', 503)
      const m = modelOverride || textModel
      const response = await postJson(API_URL, apiKey, {
        model: m,
        store: false,
        input: prompt,
        temperature: temperature ?? 0.7,
        max_output_tokens: maxTokens || 4096,
      }, timeoutMs, 'OpenAI')
      return readResponseText(response)
    },
    async generateJson({ prompt, model: modelOverride }) {
      if (!apiKey) throw providerError('AI服务尚未配置', 'AI_NOT_CONFIGURED', 503)
      const m = modelOverride || textModel
      const response = await postJson(API_URL, apiKey, {
        model: m,
        store: false,
        input: prompt,
        temperature: 0.3,
        max_output_tokens: 8192,
        text: { format: { type: 'json_object' } },
      }, timeoutMs, 'OpenAI')
      const text = readResponseText(response)
      try { return JSON.parse(text) } catch { return { raw: text } }
    },
    async generateVision({ imageUrl, prompt: visionPrompt, model: modelOverride }) {
      if (!apiKey) throw providerError('AI服务尚未配置', 'AI_NOT_CONFIGURED', 503)
      const m = modelOverride || textModel
      const response = await postJson(API_URL, apiKey, {
        model: m,
        store: false,
        input: [{ role: 'user', content: [{ type: 'input_text', text: visionPrompt }, { type: 'input_image', image_url: toDataUrl(imageUrl), detail: 'high' }] }],
      }, timeoutMs, 'OpenAI')
      return readResponseText(response)
    },
    async generateImage({ prompt: imgPrompt, style, size }) {
      if (!apiKey) throw providerError('AI图片服务尚未配置', 'AI_NOT_CONFIGURED', 503)
      const response = await postJson(API_URL, apiKey, {
        model: imageModel,
        store: false,
        tools: [{ type: 'image_generation', quality: 'standard', size: size || '1024x1024' }],
        input: [{ role: 'user', content: [{ type: 'input_text', text: imgPrompt }] }],
      }, timeoutMs, 'OpenAI')
      const imageOutput = (response.output || []).find(item => item.type === 'image_generation_call' && item.result)
      if (!imageOutput) throw providerError('AI未返回图片结果', 'AI_IMAGE_EMPTY', 502)
      return Buffer.from(imageOutput.result, 'base64')
    },
  }
}

module.exports = { createOpenAIProvider }
