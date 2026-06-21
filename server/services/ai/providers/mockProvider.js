const sharp = require('sharp')
const { DISCLAIMER } = require('../../../data/aiTemplates')

function createMockProvider() {
  return {
    id: 'mock',
    label: 'Mock',
    capabilities: ['text', 'image'],
    isConfigured: () => true,
    status: () => ({ ready: true, reason: '仅用于开发验证，不调用外部模型' }),
    async generateCaseExplanation({ template }) {
      return {
        plainExplanation: `这是“${template.title}”的科普演示内容，仅说明当前截图可用于沟通参考，具体情况需由专业医生结合检查确认。${DISCLAIMER}`,
        patientCommunication: `您看到的是当前影像切片的沟通画面，医生会结合口内检查进一步说明。${DISCLAIMER}`,
        socialSummary: `牙科影像沟通示例：影像需要由专业医生结合检查解读。${DISCLAIMER}`,
      }
    },
    async generateSocialPost({ template }) {
      return {
        title: `${template.title}｜牙科影像科普`,
        body: `一张影像能帮助沟通，但不能替代专业检查。${DISCLAIMER}`,
        tags: ['#牙科科普', '#医患沟通', '#口腔健康'],
        coverCaption: '影像沟通，仅供科普参考',
      }
    },
    async generateDentalEducationImage({ template }) {
      const svg = `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg"><rect width="1024" height="1024" fill="#eff6ff"/><rect x="72" y="72" width="880" height="880" rx="36" fill="#fff" stroke="#bfdbfe" stroke-width="4"/><text x="110" y="170" font-size="42" fill="#1d4ed8" font-family="Arial">${template.title}</text><text x="110" y="240" font-size="25" fill="#334155" font-family="Arial">AI workflow preview</text><path d="M205 450 Q300 345 395 450 T585 450 T775 450" fill="none" stroke="#60a5fa" stroke-width="18"/><text x="110" y="888" font-size="25" fill="#64748b" font-family="Arial">${template.watermark}</text></svg>`
      return sharp(Buffer.from(svg)).png().toBuffer()
    },
    // ── Unified mock methods ──
    async generate({ prompt }) {
      return `[Mock] ${prompt.slice(0, 100)}...\n\n这是一条模拟回复，仅用于开发测试。实际调用需要配置 AI Provider。`
    },
    async generateJson({ prompt }) {
      return { mock: true, result: `模拟 JSON 响应: ${prompt.slice(0, 60)}`, provider: 'mock' }
    },
    async generateVision({ imageUrl, prompt }) {
      return `[Mock Vision] 图片分析结果。图片: ${imageUrl.slice(0, 50)}... 问题: ${prompt.slice(0, 100)}...`
    },
    async generateImage({ prompt }) {
      const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg"><rect width="512" height="512" fill="#f0fdf4"/><text x="40" y="256" font-size="24" fill="#166534" font-family="Arial">Mock Image: ${prompt.slice(0, 40)}</text></svg>`
      return sharp(Buffer.from(svg)).png().toBuffer()
    },
  }
}

module.exports = { createMockProvider }
