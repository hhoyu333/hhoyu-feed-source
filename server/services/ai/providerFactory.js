const { createOpenAIProvider } = require('./providers/openaiProvider')
const { createDeepSeekProvider } = require('./providers/deepseekProvider')
const { createQwenProvider } = require('./providers/qwenProvider')
const { createMockProvider } = require('./providers/mockProvider')
const { createComfyUIProvider } = require('./providers/comfyuiProvider')
const { getValue } = require('./providerConfigService')

const textFactories = {
  openai: createOpenAIProvider,
  deepseek: createDeepSeekProvider,
  qwen: createQwenProvider,
  mock: createMockProvider,
}

const imageFactories = {
  comfyui: createComfyUIProvider,
  mock: createMockProvider,
}

const videoFactories = {
  comfyui: createComfyUIProvider,
  mock: createMockProvider,
}

function providerName(type) {
  return type === 'text'
    ? getValue('AI_TEXT_PROVIDER', 'openai').toLowerCase()
    : type === 'video'
    ? getValue('AI_IMAGE_PROVIDER', 'comfyui').toLowerCase()
    : getValue('AI_IMAGE_PROVIDER', 'comfyui').toLowerCase()
}

function fallbackName(type) {
  const value = type === 'text'
    ? getValue('AI_TEXT_FALLBACK_PROVIDER')
    : type === 'video'
    ? getValue('AI_IMAGE_FALLBACK_PROVIDER')
    : getValue('AI_IMAGE_FALLBACK_PROVIDER')
  return value ? value.toLowerCase() : ''
}

function create(type, name) {
  const factories = type === 'text' ? textFactories : type === 'video' ? videoFactories : imageFactories
  const factory = factories[name]
  return factory ? factory() : null
}

async function invoke(type, method, input) {
  const primaryName = providerName(type)
  const fallback = fallbackName(type)
  const candidates = [primaryName, fallback].filter((name, index, values) => name && values.indexOf(name) === index)
  let lastError
  for (const name of candidates) {
    const provider = create(type, name)
    if (!provider || typeof provider[method] !== 'function') {
      lastError = Object.assign(new Error(`不支持的 AI Provider: ${name}`), { code: 'AI_PROVIDER_UNSUPPORTED', status: 503 })
      continue
    }
    try {
      const result = await provider[method](input)
      return { result, provider: provider.id, fallbackUsed: name !== primaryName }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError || Object.assign(new Error('AI Provider 未配置'), { code: 'AI_NOT_CONFIGURED', status: 503 })
}

function getProviderStatus() {
  function describe(type, factories) {
    const selected = providerName(type)
    return {
      selected,
      fallback: fallbackName(type) || null,
      providers: Object.keys(factories).map(id => {
        const provider = create(type, id)
        return { id, label: provider.label, selected: id === selected, ...provider.status() }
      }),
    }
  }
  return { text: describe('text', textFactories), image: describe('image', imageFactories), video: describe('video', videoFactories) }
}

module.exports = { invoke, getProviderStatus }
