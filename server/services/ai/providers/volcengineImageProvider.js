const { toDataUrl } = require('../imageSecurityService')
const { getValue } = require('../providerConfigService')
const { providerError, postJson } = require('./providerUtils')

function createVolcengineImageProvider() {
  const apiKey = getValue('VOLCENGINE_API_KEY')
  const endpoint = getValue('VOLCENGINE_IMAGE_ENDPOINT', 'https://ark.cn-beijing.volces.com/api/v3/images/generations')
  const model = getValue('VOLCENGINE_IMAGE_MODEL')
  const configured = Boolean(apiKey && model)
  const timeoutMs = Math.max(5000, Number(getValue('AI_PROVIDER_TIMEOUT_MS', '45000')) || 45000)
  return {
    id: 'volcengine',
    label: '火山方舟',
    capabilities: ['image'],
    isConfigured: () => configured,
    status: () => ({ ready: configured, reason: configured ? '' : '需配置 VOLCENGINE_API_KEY 和图片模型/Endpoint ID' }),
    async generateDentalEducationImage({ screenshot, prompt }) {
      if (!configured) throw providerError('火山方舟图片服务尚未配置', 'AI_NOT_CONFIGURED', 503)
      const response = await postJson(endpoint, apiKey, {
        model,
        prompt,
        image: toDataUrl(screenshot),
        size: '1024x1024',
        response_format: 'b64_json',
        sequential_image_generation: 'disabled',
        watermark: true,
      }, timeoutMs, '火山方舟')
      const base64 = response.data?.[0]?.b64_json || response.b64_json || response.image_base64
      if (!base64) throw providerError('图片 Provider 未返回可保存的图像', 'AI_IMAGE_EMPTY', 502)
      return Buffer.from(base64, 'base64')
    },
    async generateImage({ prompt, size }) {
      if (!configured) throw providerError('火山方舟图片服务尚未配置', 'AI_NOT_CONFIGURED', 503)
      const response = await postJson(endpoint, apiKey, {
        model,
        prompt,
        size: size || '1024x1024',
        response_format: 'b64_json',
        n: 1,
      }, timeoutMs, '火山方舟')
      const base64 = response.data?.[0]?.b64_json || response.b64_json
      if (!base64) throw providerError('AI未返回图片', 'AI_IMAGE_EMPTY', 502)
      return Buffer.from(base64, 'base64')
    },
  }
}

module.exports = { createVolcengineImageProvider }
