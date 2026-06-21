// AI Core — Unified Workflow Runner
// All new AI workflows register here.
// Each workflow is a function that receives { userId, ...input } and returns output.

const ai = require('../providers')
const { getPublicTemplates } = require('../../data/aiTemplates')

// Workflow registry
const workflows = {}

function register(name, fn) {
  workflows[name] = fn
}

async function run(name, input) {
  const fn = workflows[name]
  if (!fn) throw Object.assign(new Error(`未知 Workflow: ${name}`), { code: 'WORKFLOW_NOT_FOUND', status: 404 })
  return fn(input)
}

// ── Built-in Workflows ──

// 1. Generate medical record (enhanced with safety rules + structured output)
register('medical_record_generate', async (input) => {
  const { templateId, templateName, chiefComplaintInput, doctorInput, examInput, imageNotes, patientAlias } = input
  const DISCLAIMER = 'AI辅助生成，仅供医生参考，请医生审核确认后使用。'

  const template = templateId
    ? (require('../../db')).prepare('SELECT * FROM medical_record_templates WHERE id = ?').get(templateId)
    : null
  const tName = template ? template.name : (templateName || '口腔常规门诊病历')

  // Build template-specific instructions
  const templateInstructions = {
    '种植初诊': `- 重点覆盖：缺牙部位、缺牙时间、牙槽骨情况、邻牙状况、影像检查建议`,
    '种植术前评估': `- 重点覆盖：缺牙区骨高度/骨宽度、神经管风险、上颌窦风险、邻牙情况、软组织情况、术前准备`,
    '种植术后复查': `- 重点覆盖：术后天数、术区愈合情况、感染/出血/疼痛评估、种植体稳定性、软组织情况、咬合检查`,
    '拔牙记录': `- 重点覆盖：拔牙部位、拔牙原因、麻醉方式、术中情况、术后医嘱、风险提醒`,
    '修复初诊': `- 重点覆盖：修复部位、修复要求、基牙情况、咬合关系、修复方案建议`,
    '正畸初诊': `- 重点覆盖：面型检查、口内检查、影像学分析、诊断、矫治方案`,
    '牙周初诊': `- 重点覆盖：牙周检查（PD、CAL、BI、松动度）、影像学所见、牙周治疗计划`,
    '知情沟通记录': `- 重点覆盖：治疗目的、可能风险、替代方案、费用与周期说明、患者理解情况`,
    '复诊病程记录': `- 重点覆盖：本次就诊原因、处理措施、治疗效果、医嘱、复诊建议`,
  }
  const specificInstructions = templateInstructions[tName] || '- 按标准门诊病历格式书写'

  const prompt = `你是一位专业口腔医生，正在填写一份「${tName}」电子病历草稿。

【安全规则 - 必须遵守】
1. 不允许给出最终诊断结论，诊断必须使用"初步考虑""建议结合检查确认"等表述
2. 不允许推荐确定性植体型号
3. 不允许判断患者一定适合某项手术
4. 不允许替医生签名
5. 如果输入涉及急性感染、出血、严重疼痛、药物过敏、全身疾病风险，必须加入riskWarnings
6. 信息不足时在missingInformation中列出，不允许编造
7. 使用简体中文、专业术语
8. 患者姓名用"${patientAlias || '患者'}"替代，不使用真实姓名

【输入信息】
- 主诉/患者描述：${chiefComplaintInput || '未提供'}
- 医生补充说明：${doctorInput || '未提供'}
- 检查所见：${examInput || '未提供'}
- 影像备注：${imageNotes || '未提供'}

【模板专项要求】
${specificInstructions}

【输出要求 - 严格JSON格式】
{
  "chiefComplaint": "主诉内容",
  "presentIllness": "现病史 - 包含发病时间、症状发展过程、诊治经过",
  "pastHistory": "既往史 - 系统性疾病、过敏史、吸烟史等",
  "oralExam": "口腔检查 - 口内软硬组织检查结果",
  "imagingFindings": "影像学所见 - 影像检查关键发现",
  "initialDiagnosis": "初步诊断 - 以"初步考虑"开头，建议结合检查确认",
  "treatmentAdvice": "治疗建议 - 给出可选方案，由医生确认",
  "procedureRecord": "处置记录 - 本次处理措施",
  "doctorAdvice": "医嘱 - 术后注意事项",
  "followUpAdvice": "复诊建议 - 复诊时间及目的",
  "informedConsent": "知情沟通记录 - 沟通内容及患者意愿",
  "doctorNotes": "医生备注 - 补充说明",
  "riskWarnings": ["风险提醒项1", "风险提醒项2"],
  "missingInformation": ["缺失信息项1", "缺失信息项2"],
  "doctorReviewRequired": true,
  "disclaimer": "${DISCLAIMER}"
}

注意：不要包含任何markdown代码块标记，返回纯JSON。`

  const ai = require('../providers')
  const result = await ai.generateJson(prompt, {
    chiefComplaint: '', presentIllness: '', pastHistory: '', oralExam: '',
    imagingFindings: '', initialDiagnosis: '', treatmentAdvice: '',
    procedureRecord: '', doctorAdvice: '', followUpAdvice: '',
    informedConsent: '', doctorNotes: '', riskWarnings: [],
    missingInformation: [], doctorReviewRequired: true,
    disclaimer: DISCLAIMER,
  })
  return { ...result, templateName: tName }
})

// 1b. Polish existing medical record content
register('medical_record_polish', async (input) => {
  const { currentContent, doctorNotes } = input
  const DISCLAIMER = 'AI辅助生成，仅供医生参考，请医生审核确认后使用。'
  const prompt = `你是一位专业口腔医生，正在优化一份电子病历草稿。

【当前病历内容】
${JSON.stringify(currentContent, null, 2)}

【医生补充意见】
${doctorNotes || '无补充'}

【安全规则】
1. 保留所有已有的合理内容
2. 根据医生补充意见优化相应字段
3. 不允许新增诊断
4. 信息不足时在missingInformation中列出
5. 保持JSON结构与原来一致

请返回优化后的完整JSON病历。`

  const ai = require('../providers')
  const result = await ai.generateJson(prompt)
  return { ...result, disclaimer: DISCLAIMER }
})

// 2. Organize case (title, summary, classification, stage, tags)
register('case_organize', async (input) => {
  const { description, diagnosis, images, symptoms, examination } = input
  const prompt = `你是一位专业口腔医生助手。请根据以下病例信息，生成结构化的病例整理结果。

病例信息：
- 患者描述：${description || symptoms || '未提供'}
- 检查所见：${examination || '未提供'}
- 诊断：${diagnosis || '未提供'}

请生成以下内容（严格 JSON 格式）：
1. title: 简洁的病例标题（10-20字）
2. summary: 病例摘要（50-100字，包含关键发现）
3. classification: 病例分类（从以下选择：种植, 正畸, 修复, 牙周, 拔牙, 儿童牙科, 口腔颌面外科, 其他）
4. stage: 病历阶段（从以下选择：初诊, 术前评估, 术后复查, 复诊, 复查）
5. tags: 标签数组（2-5个，从以下选择或合理推断：即刻种植, ALL-ON-4, 骨量不足, 上颌窦提升, 前牙美学, 数字化导板, 微创拔牙, 阻生智齿, 隐形矫治, 固定矫治, 全口修复, 贴面修复, 冠修复, 牙周治疗, 根管治疗, 儿童龋病, 口腔颌面肿瘤, 颞下颌关节）

输出格式：
{
  "title": "...",
  "summary": "...",
  "classification": "...",
  "stage": "...",
  "tags": ["...", "..."]
}`

  const ai = require('../providers')
  const result = await ai.generateJson(prompt)
  return result
})

// 3. Generate tags
register('case_tag_generate', async (input) => {
  // ... will be implemented in P0-6
  return { status: 'pending', message: '标签生成 Workflow 待实现' }
})

// 4. Generate content (social posts, articles, etc.)
register('content_generate', async (input) => {
  const { contentType, caseDescription, images } = input
  const prompt = buildContentPrompt(contentType, caseDescription)
  const result = await ai.generate(prompt)
  return { content: result }
})

// 5. Generate image
register('image_generate', async (input) => {
  const { prompt, style, size } = input
  const buffer = await ai.imageGenerate(prompt, { style, size })
  return { image: buffer.toString('base64'), format: 'png' }
})

// Prompt builders
function buildContentPrompt(contentType, description) {
  const templates = {
    wechat: '请以微信朋友圈的风格写一段牙科科普文案，要求通俗易懂、有亲和力',
    xiaohongshu: '请以小红色的风格写一段牙科科普文案，要求有话题感、emoji、分段',
    video_script: '请写一段 60 秒短视频脚本，包含开场、讲解、呼吁行动三个部分',
    patient_education: '请用患者能听懂的语言解释以下牙科情况',
  }
  const basePrompt = templates[contentType] || '请生成一段牙科相关的文案'
  return `${basePrompt}。\n\n病例信息：${description || '无'}\n\n要求：使用简体中文，专业但不晦涩，体现医生专业形象。`
}

module.exports = { register, run, workflows }
