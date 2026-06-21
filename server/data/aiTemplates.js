const DISCLAIMER = 'AI生成内容仅用于科普和医患沟通参考，不作为医疗诊断依据。'
const SYSTEM_PROMPT = [
  '你是一名牙科影像科普与医患沟通助手。',
  '不要输出诊断结论。',
  '不要输出治疗建议。',
  '不要使用“确诊”等医疗术语。',
  '所有内容仅用于科普和沟通参考。',
  '不要伪造医学事实。',
].join('\n')
const SAFETY_RULES = [
  '仅描述截图中可以谨慎表达的可见影像特征，不推断患者身份。',
  '不得输出疾病判断、风险评级、预后预测、处置建议或治疗方案。',
  '避免使用确诊、病变、严重程度等带有结论性质的表达。',
  `内容必须包含提示语：${DISCLAIMER}`,
].join('\n')

const templates = [
  {
    id: 'implant-consultation',
    title: '种植术前沟通',
    category: 'patient_communication',
    credits: 1,
    userPrompt: '围绕缺牙区域影像画面的沟通场景，帮助医生向患者解释可见结构与后续需要由医生面诊确认的事项。',
    style: '专业、克制、容易理解',
    disclaimer: DISCLAIMER,
    watermark: '仅供科普沟通参考',
    enabled: true,
  },
  {
    id: 'wisdom-tooth-explanation',
    title: '智齿说明',
    category: 'patient_education',
    credits: 1,
    userPrompt: '用于智齿相关科普沟通，仅说明画面可见位置关系与需要医生结合检查确认。',
    style: '患者教育、简洁',
    disclaimer: DISCLAIMER,
    watermark: '仅供科普沟通参考',
    enabled: true,
  },
  {
    id: 'bone-volume-education',
    title: '骨量不足说明',
    category: 'patient_education',
    credits: 1,
    userPrompt: '以骨量评估沟通为主题，使用非结论性语言说明影像是沟通参考，具体情况需由专业医生判断。',
    style: '清晰、非诊断性',
    disclaimer: DISCLAIMER,
    watermark: '仅供科普沟通参考',
    enabled: true,
  },
  {
    id: 'alveolar-bone-education',
    title: '牙槽骨吸收说明',
    category: 'patient_education',
    credits: 1,
    userPrompt: '以牙槽骨科普为主题，避免疾病判断，只提供患者可理解的影像沟通文案。',
    style: '严谨、友好',
    disclaimer: DISCLAIMER,
    watermark: '仅供科普沟通参考',
    enabled: true,
  },
  {
    id: 'orthodontic-education',
    title: '正畸问题说明',
    category: 'patient_education',
    credits: 1,
    userPrompt: '围绕正畸沟通场景描述牙列影像画面，强调需结合临床检查，不给出方案。',
    style: '易懂、客观',
    disclaimer: DISCLAIMER,
    watermark: '仅供科普沟通参考',
    enabled: true,
  },
  {
    id: 'social-cover',
    title: '社交媒体封面',
    category: 'social_media',
    credits: 2,
    userPrompt: '制作适用于牙科科普内容的封面表达，标题克制，不夸大效果或暗示诊疗结论。',
    style: '医疗蓝白风、醒目标题',
    disclaimer: DISCLAIMER,
    watermark: 'AI科普内容',
    enabled: true,
  },
  {
    id: 'xiaohongshu-case-card',
    title: '小红书风格病例图',
    category: 'social_media',
    credits: 2,
    userPrompt: '制作社交平台友好的牙科知识卡片，使用轻量排版与中性措辞，不做治疗承诺。',
    style: '小红书风格、简洁卡片',
    disclaimer: DISCLAIMER,
    watermark: 'AI科普内容',
    enabled: true,
  },
  {
    id: 'communication-mode',
    title: '医患沟通模式',
    category: 'patient_communication',
    credits: 1,
    userPrompt: '生成可供医生与患者交流的解释框架，语言温和且不产生诊疗结论。',
    style: '温和、对话友好',
    disclaimer: DISCLAIMER,
    watermark: '仅供科普沟通参考',
    enabled: true,
  },
  {
    id: 'patient-education-mode',
    title: '患者教育模式',
    category: 'patient_education',
    credits: 1,
    userPrompt: '生成通俗的影像科普文字，帮助理解影像查看目的和专业复核必要性。',
    style: '通俗、教学式',
    disclaimer: DISCLAIMER,
    watermark: '仅供科普沟通参考',
    enabled: true,
  },
]

function getTemplate(id) {
  return templates.find(template => template.id === id && template.enabled) || templates[0]
}

function getPublicTemplates() {
  return templates
    .filter(template => template.enabled)
    .map(({ systemPrompt, userPrompt, ...template }) => template)
}

module.exports = { DISCLAIMER, SYSTEM_PROMPT, SAFETY_RULES, templates, getTemplate, getPublicTemplates }
