export type VtkBoneWindowStyle =
  | 'standard'
  | 'detail'
  | 'soft'
  | 'ultraBone'
  | 'dentalBone'
  | 'density-xray-communication'
  | 'implantPlanning'
  | 'transparentBone'
  | 'paperQuality'
  | 'patientComm'

export type VtkScalarStats = {
  min: number
  max: number
  paddingLow?: number
  paddingHigh?: number
  p01: number
  p35: number
  p55: number
  p64: number
  p72: number
  p82: number
  p86: number
  p90: number
  p94: number
  p96: number
  p98: number
  p99: number
  p995: number
}

export type VtkTransferPoint = [number, number, number, number]
export type VtkOpacityPoint = [number, number]

type VtkVolumeLighting = {
  ambient: number
  diffuse: number
  specular: number
  specularPower: number
  computeNormalFromOpacity: boolean
  volumetricScatteringBlending: number
  globalIlluminationReach: number
  localAmbientOcclusion?: boolean
  laoKernelSize?: number
  laoKernelRadius?: number
}

export type VtkVolumeMaterialPreset = {
  id: VtkBoneWindowStyle
  label: string
  hint: string
  lighting: VtkVolumeLighting
}

export type ResolvedVtkVolumeMaterial = {
  colors: VtkTransferPoint[]
  opacity: VtkOpacityPoint[]
  gradient: [number, number, number, number]
  lighting: VtkVolumeLighting
}

export const VTK_VOLUME_MATERIAL_PRESETS: VtkVolumeMaterialPreset[] = [
  {
    id: 'standard',
    label: '标准骨窗',
    hint: '均衡显示颌骨轮廓、松质骨和牙体层次',
    lighting: {
      ambient: 0.14,
      diffuse: 0.92,
      specular: 0.32,
      specularPower: 52,
      computeNormalFromOpacity: true,
      volumetricScatteringBlending: 0.18,
      globalIlluminationReach: 0.48,
      localAmbientOcclusion: true,
      laoKernelSize: 16,
      laoKernelRadius: 3,
    },
  },
  {
    id: 'detail',
    label: '高清骨窗',
    hint: '强化皮质骨、牙根和细薄骨壁边界',
    lighting: {
      ambient: 0.2,
      diffuse: 0.86,
      specular: 0.34,
      specularPower: 48,
      computeNormalFromOpacity: true,
      volumetricScatteringBlending: 0.025,
      globalIlluminationReach: 0.28,
    },
  },
  {
    id: 'soft',
    label: '柔和沟通图',
    hint: '压低噪声和高光，适合医患沟通截图',
    lighting: {
      ambient: 0.4,
      diffuse: 0.66,
      specular: 0.14,
      specularPower: 20,
      computeNormalFromOpacity: true,
      volumetricScatteringBlending: 0.08,
      globalIlluminationReach: 0.15,
    },
  },
  {
    id: 'ultraBone',
    label: 'Ultra Bone',
    hint: '更高对比度，强化皮质骨边界和骨纹理',
    lighting: {
      ambient: 0.18,
      diffuse: 0.9,
      specular: 0.38,
      specularPower: 56,
      computeNormalFromOpacity: true,
      volumetricScatteringBlending: 0.02,
      globalIlluminationReach: 0.32,
    },
  },
  {
    id: 'dentalBone',
    label: 'Dental Bone',
    hint: '兼顾颌骨、牙根和牙体层次，限制高密度过曝',
    lighting: {
      ambient: 0.22,
      diffuse: 0.84,
      specular: 0.28,
      specularPower: 44,
      computeNormalFromOpacity: true,
      volumetricScatteringBlending: 0.03,
      globalIlluminationReach: 0.28,
    },
  },
  {
    id: 'density-xray-communication',
    label: '密度透视沟通',
    hint: '基于 DICOM 密度突出牙体、皮质骨和金属高密度影',
    lighting: {
      ambient: 0.32,
      diffuse: 0.82,
      specular: 0.12,
      specularPower: 18,
      computeNormalFromOpacity: true,
      volumetricScatteringBlending: 0.06,
      globalIlluminationReach: 0.18,
    },
  },
  {
    id: 'implantPlanning',
    label: 'Implant Planning',
    hint: '压低金属高光，保留高密度结构边界',
    lighting: {
      ambient: 0.24,
      diffuse: 0.74,
      specular: 0.42,
      specularPower: 62,
      computeNormalFromOpacity: true,
      volumetricScatteringBlending: 0.025,
      globalIlluminationReach: 0.22,
    },
  },
  {
    id: 'transparentBone',
    label: 'Transparent Bone',
    hint: '半透明骨窗，便于观察内部结构和神经管叠加',
    lighting: {
      ambient: 0.34,
      diffuse: 0.72,
      specular: 0.14,
      specularPower: 20,
      computeNormalFromOpacity: true,
      volumetricScatteringBlending: 0.12,
      globalIlluminationReach: 0.18,
    },
  },
  {
    id: 'paperQuality',
    label: '论文截图',
    hint: '高画质静态截图 — 骨皮质边界锐利，阴影逼真，适合论文图片和宣传材料',
    lighting: {
      ambient: 0.14,
      diffuse: 0.92,
      specular: 0.32,
      specularPower: 52,
      computeNormalFromOpacity: true,
      volumetricScatteringBlending: 0.18,
      globalIlluminationReach: 0.48,
      localAmbientOcclusion: true,
      laoKernelSize: 16,
      laoKernelRadius: 3,
    },
  },
  {
    id: 'patientComm',
    label: '医患沟通',
    hint: '颌骨层次柔和，适合向患者解释病情，用于截图展示',
    lighting: {
      ambient: 0.28,
      diffuse: 0.82,
      specular: 0.20,
      specularPower: 28,
      computeNormalFromOpacity: true,
      volumetricScatteringBlending: 0.24,
      globalIlluminationReach: 0.36,
      localAmbientOcclusion: true,
      laoKernelSize: 12,
      laoKernelRadius: 2,
    },
  },
]

const PRESETS_BY_ID = Object.fromEntries(
  VTK_VOLUME_MATERIAL_PRESETS.map(preset => [preset.id, preset]),
) as Record<VtkBoneWindowStyle, VtkVolumeMaterialPreset>

// ── ID 归一化：BoneProfile（renderingProfiles.ts）→ VtkBoneWindowStyle ──
const BONE_PROFILE_TO_VTK_STYLE: Record<string, VtkBoneWindowStyle> = {
  standardBone: 'standard',
  highDefinitionBone: 'detail',
  softCommunication: 'soft',
  densityPerspective: 'density-xray-communication',
  // 以下 ID 两套一致，无需映射
  ultraBone: 'ultraBone',
  dentalBone: 'dentalBone',
  implantPlanning: 'implantPlanning',
  transparentBone: 'transparentBone',
  paperQuality: 'paperQuality',
  patientComm: 'patientComm',
}
function resolveVtkStyle(style: string): VtkBoneWindowStyle {
  return BONE_PROFILE_TO_VTK_STYLE[style] || style as VtkBoneWindowStyle
}

function orderedColorPoints(points: VtkTransferPoint[]) {
  let previous = -Number.MAX_VALUE
  return points.map(([value, red, green, blue]) => {
    const next = Math.max(value, previous + 0.001)
    previous = next
    return [next, red, green, blue] as VtkTransferPoint
  })
}

function orderedOpacityPoints(points: VtkOpacityPoint[]) {
  let previous = -Number.MAX_VALUE
  return points.map(([value, alpha]) => {
    const next = Math.max(value, previous + 0.001)
    previous = next
    return [next, alpha] as VtkOpacityPoint
  })
}

function resolveTransfer(style: VtkBoneWindowStyle, stats: VtkScalarStats | null) {
  if (!stats) {
    if (style === 'density-xray-communication') {
      return {
        colors: orderedColorPoints([
          [-1000, 0, 0, 0],
          [650, 0, 0, 0],
          [900, 0.58, 0.56, 0.52],
          [1350, 0.9, 0.86, 0.76],
          [1900, 1, 0.96, 0.88],
          [2800, 0.96, 0.98, 1],
        ]),
        opacity: orderedOpacityPoints([
          [-1000, 0],
          [650, 0],
          [900, 0.04],
          [1350, 0.16],
          [1900, 0.38],
          [2800, 0.78],
          [3600, 0.9],
        ]),
        gradient: [20, 0.32, 190, 0.86] as [number, number, number, number],
      }
    }
    return {
      colors: orderedColorPoints([
        [-1000, 0, 0, 0],
        [250, 0.45, 0.36, 0.18],
        [700, 0.86, 0.77, 0.49],
        [1500, 1, 0.94, 0.72],
        [3200, 0.96, 0.98, 0.96],
      ]),
      opacity: orderedOpacityPoints([
        [-1000, 0],
        [250, 0],
        [650, 0],
        [950, 0.07],
        [1500, 0.46],
        [2800, 0.88],
      ]),
      gradient: [18, 0.65, 180, 1] as [number, number, number, number],
    }
  }

  const range = stats.max - stats.min

  if (style === 'density-xray-communication') {
    const opacity = orderedOpacityPoints([
      [stats.paddingLow ?? stats.p01, 0],
      [stats.p01, 0],
      [stats.p82, 0],
      [stats.p86, 0.035],
      [stats.p90, 0.075],
      [stats.p94, 0.18],
      [stats.p96, 0.34],
      [stats.p98, 0.68],
      [stats.p995, 0.9],
    ])
    if (stats.paddingHigh !== undefined && stats.paddingHigh > stats.p995) {
      const fadeWidth = Math.max(1, (stats.paddingHigh - stats.p995) * 0.02)
      opacity.push(
        [Math.max(stats.p995 + 0.001, stats.paddingHigh - fadeWidth), 0.9],
        [stats.paddingHigh, 0],
      )
    }
    return {
      colors: orderedColorPoints([
        [stats.p01, 0, 0, 0],
        [stats.p82, 0, 0, 0],
        [stats.p86, 0.46, 0.45, 0.42],
        [stats.p90, 0.7, 0.67, 0.6],
        [stats.p94, 0.9, 0.86, 0.76],
        [stats.p98, 1, 0.96, 0.88],
        [stats.p995, 0.94, 0.97, 1],
      ]),
      opacity,
      gradient: [
        Math.max(16, range * 0.007),
        0.28,
        Math.max(180, range * 0.05),
        0.9,
      ] as [number, number, number, number],
    }
  }

  if (style === 'ultraBone') {
    return {
      colors: orderedColorPoints([
        [stats.p01, 0, 0, 0],
        [stats.p55, 0.08, 0.055, 0.025],
        [stats.p64, 0.32, 0.2, 0.08],
        [stats.p72, 0.66, 0.46, 0.2],
        [stats.p86, 0.9, 0.72, 0.38],
        [stats.p94, 1, 0.88, 0.62],
        [stats.p98, 1, 0.97, 0.84],
        [stats.p995, 0.96, 0.99, 0.98],
      ]),
      opacity: orderedOpacityPoints([
        [stats.p01, 0],
        [stats.p72, 0],
        [stats.p82, 0],
        [stats.p86, 0.03],
        [stats.p94, 0.48],
        [stats.p98, 0.84],
        [stats.p995, 0.96],
      ]),
      gradient: [Math.max(10, range * 0.006), 0.9, Math.max(140, range * 0.04), 1] as [number, number, number, number],
    }
  }

  if (style === 'dentalBone') {
    return {
      colors: orderedColorPoints([
        [stats.p01, 0, 0, 0],
        [stats.p55, 0.1, 0.07, 0.035],
        [stats.p64, 0.36, 0.25, 0.12],
        [stats.p72, 0.68, 0.52, 0.28],
        [stats.p86, 0.9, 0.76, 0.48],
        [stats.p94, 1, 0.9, 0.68],
        [stats.p98, 1, 0.98, 0.86],
        [stats.p995, 0.94, 0.97, 0.98],
      ]),
      opacity: orderedOpacityPoints([
        [stats.p01, 0],
        [stats.p72, 0],
        [stats.p82, 0],
        [stats.p86, 0.02],
        [stats.p94, 0.4],
        [stats.p98, 0.74],
        [stats.p995, 0.88],
      ]),
      gradient: [Math.max(12, range * 0.006), 0.8, Math.max(150, range * 0.04), 1] as [number, number, number, number],
    }
  }

  if (style === 'implantPlanning') {
    return {
      colors: orderedColorPoints([
        [stats.p01, 0, 0, 0],
        [stats.p64, 0.1, 0.08, 0.055],
        [stats.p72, 0.42, 0.34, 0.22],
        [stats.p86, 0.76, 0.68, 0.46],
        [stats.p94, 0.98, 0.9, 0.7],
        [stats.p98, 0.98, 0.96, 0.88],
        [stats.p995, 0.76, 0.84, 0.94],
      ]),
      opacity: orderedOpacityPoints([
        [stats.p01, 0],
        [stats.p72, 0],
        [stats.p86, 0],
        [stats.p90, 0.07],
        [stats.p96, 0.38],
        [stats.p99, 0.6],
        [stats.p995, 0.72],
      ]),
      gradient: [Math.max(12, range * 0.006), 0.56, Math.max(160, range * 0.045), 0.96] as [number, number, number, number],
    }
  }

  if (style === 'transparentBone') {
    return {
      colors: orderedColorPoints([
        [stats.p01, 0, 0, 0],
        [stats.p55, 0.12, 0.09, 0.05],
        [stats.p64, 0.38, 0.3, 0.18],
        [stats.p72, 0.7, 0.58, 0.36],
        [stats.p86, 0.96, 0.84, 0.58],
        [stats.p94, 1, 0.94, 0.78],
        [stats.p98, 0.98, 0.98, 0.92],
      ]),
      opacity: orderedOpacityPoints([
        [stats.p01, 0],
        [stats.p72, 0],
        [stats.p82, 0],
        [stats.p86, 0.02],
        [stats.p94, 0.14],
        [stats.p98, 0.3],
        [stats.p995, 0.42],
      ]),
      gradient: [Math.max(10, range * 0.005), 0.42, Math.max(130, range * 0.04), 0.85] as [number, number, number, number],
    }
  }

  if (style === 'detail') {
    return {
      colors: orderedColorPoints([
        [stats.p01, 0, 0, 0],
        [stats.p55, 0.2, 0.14, 0.07],
        [stats.p64, 0.54, 0.42, 0.2],
        [stats.p72, 0.78, 0.66, 0.36],
        [stats.p86, 0.96, 0.86, 0.58],
        [stats.p94, 1, 0.95, 0.76],
        [stats.p98, 1, 0.99, 0.9],
        [stats.p995, 0.98, 0.99, 1],
      ]),
      opacity: orderedOpacityPoints([
        [stats.p01, 0],
        [stats.p72, 0],
        [stats.p82, 0],
        [stats.p86, 0.045],
        [stats.p94, 0.5],
        [stats.p98, 0.84],
        [stats.p995, 0.96],
      ]),
      gradient: [Math.max(12, range * 0.007), 0.84, Math.max(150, range * 0.045), 1] as [number, number, number, number],
    }
  }

  if (style === 'soft') {
    return {
      colors: orderedColorPoints([
        [stats.p01, 0, 0, 0],
        [stats.p55, 0.14, 0.1, 0.05],
        [stats.p64, 0.42, 0.32, 0.17],
        [stats.p72, 0.68, 0.56, 0.34],
        [stats.p86, 0.9, 0.79, 0.54],
        [stats.p94, 1, 0.91, 0.72],
        [stats.p98, 0.98, 0.96, 0.88],
      ]),
      opacity: orderedOpacityPoints([
        [stats.p01, 0],
        [stats.p72, 0],
        [stats.p82, 0],
        [stats.p86, 0.008],
        [stats.p94, 0.2],
        [stats.p98, 0.46],
        [stats.p995, 0.64],
      ]),
      gradient: [Math.max(14, range * 0.007), 0.56, Math.max(160, range * 0.045), 0.92] as [number, number, number, number],
    }
  }

  if (style === 'paperQuality') {
    return {
      colors: orderedColorPoints([
        [stats.p01, 0, 0, 0],
        [stats.p55, 0.12, 0.05, 0.015],
        [stats.p64, 0.36, 0.18, 0.055],
        [stats.p72, 0.62, 0.36, 0.14],
        [stats.p86, 0.84, 0.58, 0.28],
        [stats.p94, 0.96, 0.78, 0.48],
        [stats.p98, 1.0, 0.97, 0.88],
        [stats.p995, 0.96, 0.97, 1.0],
      ]),
      opacity: orderedOpacityPoints([
        [stats.p01, 0],
        [stats.p72, 0],
        [stats.p82, 0],
        [stats.p86, 0.02],
        [stats.p94, 0.40],
        [stats.p98, 0.74],
        [stats.p995, 0.91],
      ]),
      gradient: [Math.max(12, range * 0.006), 0.55, Math.max(150, range * 0.04), 1.0] as [number, number, number, number],
    }
  }

  if (style === 'patientComm') {
    return {
      colors: orderedColorPoints([
        [stats.p01, 0, 0, 0],
        [stats.p55, 0.08, 0.04, 0.012],
        [stats.p64, 0.28, 0.14, 0.04],
        [stats.p72, 0.52, 0.28, 0.10],
        [stats.p86, 0.78, 0.50, 0.22],
        [stats.p94, 0.92, 0.72, 0.40],
        [stats.p98, 0.98, 0.92, 0.80],
        [stats.p995, 0.94, 0.96, 1.0],
      ]),
      opacity: orderedOpacityPoints([
        [stats.p01, 0],
        [stats.p72, 0],
        [stats.p82, 0],
        [stats.p86, 0.015],
        [stats.p94, 0.28],
        [stats.p98, 0.56],
        [stats.p995, 0.72],
      ]),
      gradient: [Math.max(14, range * 0.007), 0.50, Math.max(160, range * 0.045), 0.92] as [number, number, number, number],
    }
  }

  return {
    colors: orderedColorPoints([
      [stats.p01, 0, 0, 0],
      [stats.p35, 0.05, 0.035, 0.018],
      [stats.p55, 0.28, 0.2, 0.09],
      [stats.p64, 0.56, 0.43, 0.2],
      [stats.p72, 0.78, 0.64, 0.36],
      [stats.p86, 0.96, 0.84, 0.57],
      [stats.p94, 1, 0.93, 0.75],
      [stats.p98, 1, 0.98, 0.9],
      [stats.p995, 0.97, 0.99, 0.98],
    ]),
    opacity: orderedOpacityPoints([
      [stats.p01, 0],
      [stats.p72, 0],
      [stats.p82, 0],
      [stats.p86, 0.018],
      [stats.p94, 0.34],
      [stats.p98, 0.66],
      [stats.p995, 0.86],
    ]),
    gradient: [Math.max(14, range * 0.006), 0.76, Math.max(160, range * 0.045), 1] as [number, number, number, number],
  }
}

export function resolveVtkVolumeMaterial(
  style: string,
  stats: VtkScalarStats | null,
): ResolvedVtkVolumeMaterial {
  const resolved = resolveVtkStyle(style)
  const transfer = resolveTransfer(resolved, stats)
  return {
    ...transfer,
    lighting: PRESETS_BY_ID[resolved].lighting,
  }
}

export function getVtkVolumeLighting(style: string) {
  return PRESETS_BY_ID[resolveVtkStyle(style)].lighting
}

export function resolveVtkGhostMaterial(
  stats: VtkScalarStats | null,
  opacityScale = 0.2,
): ResolvedVtkVolumeMaterial {
  const strength = Math.max(0.05, Math.min(0.35, opacityScale))
  if (!stats) {
    return {
      colors: orderedColorPoints([
        [-1000, 0, 0, 0],
        [350, 0.26, 0.28, 0.3],
        [900, 0.62, 0.65, 0.68],
        [1800, 0.82, 0.84, 0.86],
        [3200, 0.9, 0.92, 0.94],
      ]),
      opacity: orderedOpacityPoints([
        [-1000, 0],
        [650, 0],
        [900, 0.04 * strength],
        [1800, 0.34 * strength],
        [3200, 0.64 * strength],
      ]),
      gradient: [20, 0.12, 220, 0.38],
      lighting: {
        ambient: 0.58,
        diffuse: 0.34,
        specular: 0,
        specularPower: 1,
        computeNormalFromOpacity: false,
        volumetricScatteringBlending: 0.1,
        globalIlluminationReach: 0.08,
      },
    }
  }

  const range = stats.max - stats.min
  return {
    colors: orderedColorPoints([
      [stats.p01, 0, 0, 0],
      [stats.p64, 0.16, 0.17, 0.18],
      [stats.p72, 0.38, 0.4, 0.42],
      [stats.p86, 0.66, 0.68, 0.7],
      [stats.p94, 0.82, 0.84, 0.86],
      [stats.p98, 0.9, 0.92, 0.94],
      [stats.p995, 0.94, 0.95, 0.96],
    ]),
    opacity: orderedOpacityPoints([
      [stats.p01, 0],
      [stats.p82, 0],
      [stats.p86, 0],
      [stats.p90, 0.05 * strength],
      [stats.p94, 0.28 * strength],
      [stats.p98, 0.54 * strength],
      [stats.p995, 0.7 * strength],
    ]),
    gradient: [
      Math.max(18, range * 0.008),
      0.1,
      Math.max(190, range * 0.05),
      0.36,
    ],
    lighting: {
      ambient: 0.58,
      diffuse: 0.34,
      specular: 0,
      specularPower: 1,
      computeNormalFromOpacity: false,
      volumetricScatteringBlending: 0.1,
      globalIlluminationReach: 0.08,
    },
  }
}
