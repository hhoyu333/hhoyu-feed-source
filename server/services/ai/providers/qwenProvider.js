const { createCompatibleTextProvider } = require('./compatibleTextProvider')
const { getValue } = require('../providerConfigService')

function createQwenProvider() {
  return createCompatibleTextProvider({
    id: 'qwen',
    label: 'Qwen',
    apiKey: getValue('QWEN_API_KEY'),
    url: getValue('QWEN_BASE_URL', 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'),
    model: getValue('QWEN_MODEL', 'qwen-vl-plus'),
    visionEnabled: getValue('QWEN_VISION_ENABLED') === 'true',
  })
}

module.exports = { createQwenProvider }
