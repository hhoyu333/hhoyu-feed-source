const { SYSTEM_PROMPT, SAFETY_RULES, getTemplate } = require('../../data/aiTemplates')

const SOCIAL_STYLES = new Set(['小红书风格', '微信朋友圈风格', '医患沟通风格', '牙科科普风格'])
const IMAGE_STYLES = new Set(['医疗蓝白风', '牙科科普风', '极简医学风', '小红书风格', '医患沟通风格'])

function cleanRequirement(value) {
  return typeof value === 'string' ? value.trim().slice(0, 240) : ''
}

function buildPrompt({ templateId, operation, requirements, style }) {
  const template = getTemplate(templateId)
  const supplemental = cleanRequirement(requirements)
  const requestedStyle = operation === 'dentalImage'
    ? (IMAGE_STYLES.has(style) ? style : '牙科科普风')
    : (SOCIAL_STYLES.has(style) ? style : template.style)
  const outputRules = operation === 'caseExplanation'
    ? '返回严格 JSON，键为 plainExplanation、patientCommunication、socialSummary；每一项使用简体中文并保持简洁。'
    : operation === 'socialPost'
      ? '返回严格 JSON，键为 title、body、tags、coverCaption；tags 为三个不夸大结论的话题标签。'
      : `生成一张${requestedStyle}的牙科科普或医患沟通图。图片底部必须包含水印“${template.watermark}”。`

  return {
    template,
    prompt: [
      SYSTEM_PROMPT,
      `模板：${template.title}\n模板要求：${template.userPrompt}`,
      supplemental ? `用户补充要求：${supplemental}` : '用户补充要求：无',
      `风格规则：${requestedStyle}`,
      `输出要求：${outputRules}`,
      `安全限制：\n${SAFETY_RULES}`,
    ].join('\n\n'),
  }
}

module.exports = { buildPrompt, SOCIAL_STYLES, IMAGE_STYLES }
