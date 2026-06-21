const { toDataUrl } = require('../imageSecurityService')
const { getValue } = require('../providerConfigService')
const { providerError, postJson } = require('./providerUtils')

function createStableDiffusionProvider() {
  const endpoint = getValue('STABLE_DIFFUSION_ENDPOINT')
  const apiKey = getValue('STABLE_DIFFUSION_API_KEY', 'local')
  const configured = Boolean(endpoint)
  const timeoutMs = Math.max(5000, Number(getValue('AI_PROVIDER_TIMEOUT_MS', '45000')) || 45000)
  return {
    id: 'stable-diffusion',
    label: 'Stable Diffusion',
    capabilities: ['image'],
    isConfigured: () => configured,
    status: () => ({ ready: configured, reason: configured ? '' : 'STABLE_DIFFUSION_ENDPOINT 未配置' }),
    async generateDentalEducationImage({ screenshot, prompt }) {
      if (!configured) throw providerError('Stable Diffusion 尚未配置', 'AI_NOT_CONFIGURED', 503)
      const response = await postJson(endpoint, apiKey, {
        prompt,
        init_images: [toDataUrl(screenshot)],
        width: 1024,
        height: 1024,
      }, timeoutMs, 'Stable Diffusion')
      const base64 = response.images?.[0] || response.image_base64
      if (!base64) throw providerError('图片 Provider 未返回可保存的图像', 'AI_IMAGE_EMPTY', 502)
      return Buffer.from(base64.replace(/^data:image\/\w+;base64,/, ''), 'base64')
    },
    async generateImage({ prompt, size }) {
      throw Object.assign(new Error('Stable Diffusion 图片生成需要额外配置'), { code: 'SD_NOT_CONFIGURED', status: 501 })
    },
  }
}

module.exports = { createStableDiffusionProvider }
