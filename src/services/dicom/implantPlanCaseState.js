const SETTINGS_PATH = 'settings/implant-plans.json'

function validNumber(value) {
  return Number.isFinite(Number(value))
}

function normalizePoint(point) {
  if (!validNumber(point?.x) || !validNumber(point?.y) || !validNumber(point?.z)) return null
  return { x: Number(point.x), y: Number(point.y), z: Number(point.z) }
}

function normalizeImplant(implant, index) {
  const entry = normalizePoint(implant?.entry)
  const apex = normalizePoint(implant?.apex)
  return {
    id: String(implant?.id || `implant-${index + 1}`),
    label: String(implant?.label || `植体 ${index + 1}`),
    entry,
    apex,
    diameter: Math.max(2, Math.min(8, Number(implant?.diameter) || 4)),
    visible: implant?.visible !== false,
  }
}

function normalizeState(state) {
  if (!state) return null
  const implants = Array.isArray(state.implants) ? state.implants.map(normalizeImplant) : []
  return {
    implants,
    activeImplantId: implants.some(implant => implant.id === state.activeImplantId)
      ? String(state.activeImplantId)
      : implants[0]?.id || '',
    updatedAt: String(state.updatedAt || ''),
  }
}

export async function loadImplantPlanCaseState(fsApi, seriesUid) {
  if (!fsApi || !seriesUid) return null
  const config = await fsApi.loadJson(SETTINGS_PATH)
  return normalizeState(config?.cases?.[seriesUid])
}

export async function saveImplantPlanCaseState(fsApi, seriesUid, state) {
  if (!fsApi || !seriesUid) throw new Error('缺少桌面文件接口或序列标识')
  const normalized = normalizeState({ ...state, updatedAt: new Date().toISOString() })
  if (!normalized) throw new Error('植体规划数据无效')
  const saved = await fsApi.loadJson(SETTINGS_PATH)
  const config = saved?.version === 1 && saved.cases ? saved : { version: 1, cases: {} }
  await fsApi.saveJson(SETTINGS_PATH, {
    ...config,
    cases: { ...config.cases, [seriesUid]: normalized },
  })
  return normalized
}

export { SETTINGS_PATH as IMPLANT_PLAN_SETTINGS_PATH }
