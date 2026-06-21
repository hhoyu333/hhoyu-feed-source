const SETTINGS_PATH = 'settings/nerve-canal-curves.json'

function validNumber(value) {
  return Number.isFinite(Number(value))
}

function normalizePoint(point) {
  if (!validNumber(point?.position?.x) || !validNumber(point?.position?.y) || !validNumber(point?.position?.z)) return null
  return {
    position: {
      x: Number(point.position.x),
      y: Number(point.position.y),
      z: Number(point.position.z),
    },
    sliceIndex: Math.max(0, Math.round(Number(point.sliceIndex) || 0)),
    radius: Math.max(0.5, Math.min(5, Number(point.radius) || 1.5)),
  }
}

function normalizeCanal(canal, side) {
  const points = Array.isArray(canal?.points) ? canal.points.map(normalizePoint).filter(Boolean) : []
  return {
    side,
    points,
    visible: canal?.visible !== false,
    radius: Math.max(0.5, Math.min(5, Number(canal?.radius) || 1.5)),
  }
}

function normalizeState(state) {
  if (!state) return null
  return {
    activeSide: state.activeSide === 'right' ? 'right' : 'left',
    currentSlice: Math.max(0, Math.round(Number(state.currentSlice) || 0)),
    canals: {
      left: normalizeCanal(state.canals?.left, 'left'),
      right: normalizeCanal(state.canals?.right, 'right'),
    },
    updatedAt: String(state.updatedAt || ''),
  }
}

export async function loadNerveCanalCaseState(fsApi, seriesUid) {
  if (!fsApi || !seriesUid) return null
  const config = await fsApi.loadJson(SETTINGS_PATH)
  return normalizeState(config?.cases?.[seriesUid])
}

export async function saveNerveCanalCaseState(fsApi, seriesUid, state) {
  if (!fsApi || !seriesUid) throw new Error('缺少桌面文件接口或序列标识')
  const normalized = normalizeState({ ...state, updatedAt: new Date().toISOString() })
  if (!normalized) throw new Error('神经管标记数据无效')
  const saved = await fsApi.loadJson(SETTINGS_PATH)
  const config = saved?.version === 1 && saved.cases ? saved : { version: 1, cases: {} }
  await fsApi.saveJson(SETTINGS_PATH, {
    ...config,
    cases: { ...config.cases, [seriesUid]: normalized },
  })
  return normalized
}

export { SETTINGS_PATH as NERVE_CANAL_SETTINGS_PATH }
