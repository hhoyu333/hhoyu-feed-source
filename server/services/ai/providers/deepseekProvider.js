const { createCompatibleTextProvider } = require('./compatibleTextProvider')
const { getValue } = require('../providerConfigService')

function createDeepSeekProvider() {
  return createCompatibleTextProvider({
    id: 'deepseek',
    label: 'DeepSeek',
    apiKey: getValue('DEEPSEEK_API_KEY'),
    url: getValue('DEEPSEEK_BASE_URL', 'https://api.deepseek.com/chat/completions'),
    model: getValue('DEEPSEEK_MODEL'),
    visionEnabled: getValue('DEEPSEEK_VISION_ENABLED') === 'true',
  })
}

module.exports = { createDeepSeekProvider }
