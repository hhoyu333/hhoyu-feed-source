const SETTINGS_PATH = 'settings/cpr-arch-curves.json'

function validNumber(value) {
  return Number.isFinite(Number(value))
}

function validPoint(point) {
  return validNumber(point?.x) && validNumber(point?.y) && validNumber(point?.z)
}

function normalizeState(state) {
  if (!Array.isArray(state?.controls) || state.controls.length < 2 || !state.controls.every(validPoint)) return null
  return {
    controls: state.controls.map(point => ({ x: Number(point.x), y: Number(point.y), z: Number(point.z) })),
    slabWidth: Math.max(1, Math.round(Number(state.slabWidth) || 8)),
    surfaceOffsetMm: Math.max(-60, Math.min(60, Number(state.surfaceOffsetMm) || 0)),
    projectionMode: state.projectionMode === 'average' ? 'average' : 'mip',
    axialIndex: Math.max(0, Math.round(Number(state.axialIndex) || 0)),
    selectedIndex: Math.max(0, Math.round(Number(state.selectedIndex) || 0)),
    crossSectionSizeMm: Math.max(20, Math.min(120, Number(state.crossSectionSizeMm) || 80)),
    crossSectionOutputPx: Math.max(128, Math.min(640, Math.round(Number(state.crossSectionOutputPx) || 320))),
    crossSectionWindowCenter: Number.isFinite(Number(state.crossSectionWindowCenter))
      ? Number(state.crossSectionWindowCenter)
      : 400,
    crossSectionWindowWidth: Math.max(1, Number(state.crossSectionWindowWidth) || 2000),
    crossSectionLineAngleDeg: ((Number(state.crossSectionLineAngleDeg) || 0) % 360 + 360) % 360,
    updatedAt: String(state.updatedAt || ''),
  }
}

export async function loadCprCaseState(fsApi, seriesUid) {
  if (!fsApi || !seriesUid) return null
  const config = await fsApi.loadJson(SETTINGS_PATH)
  return normalizeState(config?.cases?.[seriesUid])
}

export async function saveCprCaseState(fsApi, seriesUid, state) {
  if (!fsApi || !seriesUid) throw new Error('缺少桌面文件接口或序列标识')
  const normalized = normalizeState({ ...state, updatedAt: new Date().toISOString() })
  if (!normalized) throw new Error('牙弓控制点数据无效')
  const saved = await fsApi.loadJson(SETTINGS_PATH)
  const config = saved?.version === 1 && saved.cases ? saved : { version: 1, cases: {} }
  await fsApi.saveJson(SETTINGS_PATH, {
    ...config,
    cases: { ...config.cases, [seriesUid]: normalized },
  })
  return normalized
}
