export type DicomEffectType =
  | 'toothStructure'
  | 'implantConsultation'
  | 'orthodonticEducation'
  | 'jawBoneEducation'
  | 'socialCover'

const PRESENTATIONS: Record<DicomEffectType, {
  title: string
  subtitle: string
  accent: string
  notes: string[]
}> = {
  toothStructure: {
    title: '牙齿结构说明图',
    subtitle: '用于讲解牙冠、牙根与支持组织的影像位置关系',
    accent: '#2563eb',
    notes: ['牙体区域示意', '支持组织观察区', '沟通重点可由医生补充'],
  },
  implantConsultation: {
    title: '种植术前沟通图',
    subtitle: '用于解释种植区域观察思路与沟通流程',
    accent: '#059669',
    notes: ['缺牙区域沟通参考', '骨量评估需由医生完成', '方案需结合临床检查'],
  },
  orthodonticEducation: {
    title: '正畸问题说明图',
    subtitle: '用于帮助理解牙列与咬合关系的基础概念',
    accent: '#7c3aed',
    notes: ['牙列排列观察', '咬合关系沟通', '治疗计划以面诊为准'],
  },
  jawBoneEducation: {
    title: '颌骨 / 牙槽骨科普图',
    subtitle: '用于解释牙槽骨与牙齿支持关系',
    accent: '#ea580c',
    notes: ['骨性结构示意', '影像灰度仅供讲解', '不替代专业读片'],
  },
  socialCover: {
    title: '口腔影像科普',
    subtitle: '一张图了解牙齿与颌骨影像',
    accent: '#db2777',
    notes: ['保护口腔健康', '定期专业检查', '内容仅作科普参考'],
  },
}

const DISCLAIMER = 'AI 生成内容仅用于科普展示和医患沟通参考，不作为诊断依据。'

function loadImage(dataUrl: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('当前切片截图读取失败'))
    image.src = dataUrl
  })
}

function drawFittedImage(ctx: CanvasRenderingContext2D, image: HTMLImageElement, area: { x: number, y: number, width: number, height: number }) {
  const scale = Math.min(area.width / image.width, area.height / image.height)
  const width = image.width * scale
  const height = image.height * scale
  const x = area.x + (area.width - width) / 2
  const y = area.y + (area.height - height) / 2
  ctx.drawImage(image, x, y, width, height)
}

export async function generateDicomPreviewLocally(captureDataUrl: string, type: DicomEffectType) {
  const source = await loadImage(captureDataUrl)
  const presentation = PRESENTATIONS[type]
  const canvas = document.createElement('canvas')
  canvas.width = type === 'socialCover' ? 1080 : 1280
  canvas.height = type === 'socialCover' ? 1350 : 900
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建预览图画布')

  ctx.fillStyle = '#07101d'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = presentation.accent
  ctx.fillRect(0, 0, canvas.width, 12)

  const horizontal = type !== 'socialCover'
  const imageArea = horizontal
    ? { x: 52, y: 106, width: 720, height: 690 }
    : { x: 56, y: 214, width: 968, height: 708 }
  ctx.fillStyle = '#020617'
  ctx.fillRect(imageArea.x, imageArea.y, imageArea.width, imageArea.height)
  drawFittedImage(ctx, source, imageArea)

  ctx.fillStyle = '#ffffff'
  ctx.font = `bold ${horizontal ? 38 : 50}px sans-serif`
  ctx.fillText(presentation.title, 52, horizontal ? 65 : 78)
  ctx.fillStyle = '#cbd5e1'
  ctx.font = `${horizontal ? 18 : 25}px sans-serif`
  ctx.fillText(presentation.subtitle, 52, horizontal ? 94 : 125)

  const noteX = horizontal ? 822 : 56
  let noteY = horizontal ? 190 : 1000
  ctx.font = `bold ${horizontal ? 22 : 30}px sans-serif`
  ctx.fillStyle = '#ffffff'
  ctx.fillText('沟通提示', noteX, noteY)
  noteY += horizontal ? 54 : 62
  ctx.font = `${horizontal ? 19 : 27}px sans-serif`
  presentation.notes.forEach(note => {
    ctx.fillStyle = presentation.accent
    ctx.beginPath()
    ctx.arc(noteX + 8, noteY - 7, horizontal ? 5 : 7, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#e2e8f0'
    ctx.fillText(note, noteX + 25, noteY)
    noteY += horizontal ? 58 : 54
  })

  const noticeY = canvas.height - (horizontal ? 70 : 82)
  ctx.fillStyle = '#111c30'
  ctx.fillRect(0, noticeY - 32, canvas.width, canvas.height - noticeY + 32)
  ctx.fillStyle = '#cbd5e1'
  ctx.font = `${horizontal ? 16 : 21}px sans-serif`
  ctx.fillText(DISCLAIMER, 52, noticeY)
  ctx.fillStyle = '#64748b'
  ctx.font = `${horizontal ? 14 : 18}px sans-serif`
  ctx.fillText('本地预览模式 | 输入为已遮挡边缘标记的当前影像画面', 52, noticeY + (horizontal ? 28 : 36))

  return {
    id: `dicom-preview-${Date.now()}`,
    type,
    title: presentation.title,
    dataUrl: canvas.toDataURL('image/png'),
    disclaimer: DISCLAIMER,
    storage: 'local-preview' as const,
  }
}

export { DISCLAIMER }
