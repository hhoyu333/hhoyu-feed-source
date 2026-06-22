const SETTINGS_PATH = 'settings/nerve-canal-curves.json'
const COORDINATE_SCHEMA_VERSION = 3

function geometryFingerprint(geometry) {
  if (!geometry) return ''
  const values = [
    ...(geometry.dimensions || []),
    ...(geometry.spacing || []),
    ...(geometry.origin || []),
    ...(geometry.direction || []),
  ].map(value => Number(value).toFixed(6)).join('|')
  let hash = 2166136261
  for (let index = 0; index < values.length; index += 1) {
    hash ^= values.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

export function createNerveCanalCaseIdentity(seriesInstanceUid, geometry, frameOfReferenceUid = '') {
  return {
    seriesInstanceUid: String(seriesInstanceUid || ''),
    frameOfReferenceUid: String(frameOfReferenceUid || ''),
    coordinateSystem: 'DICOM_PATIENT_MM',
    geometryFingerprint: geometryFingerprint(geometry),
  }
}

// Patient-space nerve data remains valid across isotropic resampling and
// alternate render volumes. A geometry fingerprint is provenance, not a hard
// equality gate; series/FoR/coordinate-system mismatches remain hard failures.
export function evaluateNerveCanalIdentity(identity, expectedIdentity) {
  if (!expectedIdentity) return { compatible: true, geometryChanged: false, reason: '' }
  if (!identity) return { compatible: false, geometryChanged: false, reason: 'missing-identity' }
  if (identity.coordinateSystem !== 'DICOM_PATIENT_MM') {
    return { compatible: false, geometryChanged: false, reason: 'coordinate-system' }
  }
  if (identity.seriesInstanceUid !== expectedIdentity.seriesInstanceUid) {
    return { compatible: false, geometryChanged: false, reason: 'series-instance-uid' }
  }
  if (expectedIdentity.frameOfReferenceUid
    && identity.frameOfReferenceUid
    && identity.frameOfReferenceUid !== expectedIdentity.frameOfReferenceUid) {
    return { compatible: false, geometryChanged: false, reason: 'frame-of-reference-uid' }
  }
  return {
    compatible: true,
    geometryChanged: Boolean(identity.geometryFingerprint
      && expectedIdentity.geometryFingerprint
      && identity.geometryFingerprint !== expectedIdentity.geometryFingerprint),
    reason: '',
  }
}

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

function normalizeCanal(canal, side, requiresCoordinateReview = false) {
  const points = Array.isArray(canal?.points) ? canal.points.map(normalizePoint).filter(Boolean) : []
  return {
    side,
    points,
    visible: requiresCoordinateReview ? false : canal?.visible !== false,
    radius: Math.max(0.5, Math.min(5, Number(canal?.radius) || 1.5)),
  }
}

function normalizeState(state, expectedIdentity) {
  if (!state) return null
  const coordinateSchemaVersion = Math.max(0, Math.round(Number(state.coordinateSchemaVersion) || 0))
  const identity = state.identity || null
  const identityCompatibility = evaluateNerveCanalIdentity(identity, expectedIdentity)
  const requiresCoordinateReview = coordinateSchemaVersion < COORDINATE_SCHEMA_VERSION
    || !identityCompatibility.compatible
  return {
    coordinateSchemaVersion,
    requiresCoordinateReview,
    geometryChanged: identityCompatibility.geometryChanged,
    identity,
    revision: Math.max(0, Math.round(Number(state.revision) || 0)),
    activeSide: state.activeSide === 'right' ? 'right' : 'left',
    currentSlice: Math.max(0, Math.round(Number(state.currentSlice) || 0)),
    canals: {
      left: normalizeCanal(state.canals?.left, 'left', requiresCoordinateReview),
      right: normalizeCanal(state.canals?.right, 'right', requiresCoordinateReview),
    },
    updatedAt: String(state.updatedAt || ''),
  }
}

export async function loadNerveCanalCaseState(fsApi, seriesUid, expectedIdentity) {
  if (!fsApi || !seriesUid) return null
  const config = await fsApi.loadJson(SETTINGS_PATH)
  return normalizeState(config?.cases?.[seriesUid], expectedIdentity)
}

export async function saveNerveCanalCaseState(fsApi, seriesUid, state) {
  if (!fsApi || !seriesUid) throw new Error('缺少桌面文件接口或序列标识')
  const normalized = normalizeState({
    ...state,
    coordinateSchemaVersion: COORDINATE_SCHEMA_VERSION,
    identity: state.identity,
    revision: Math.max(Date.now(), Number(state.revision) || 0),
    updatedAt: new Date().toISOString(),
  })
  if (!normalized) throw new Error('神经管标记数据无效')
  const saved = await fsApi.loadJson(SETTINGS_PATH)
  const config = saved?.version === 2 && saved.cases ? saved : { version: 2, cases: saved?.cases || {} }
  await fsApi.saveJson(SETTINGS_PATH, {
    ...config,
    cases: { ...config.cases, [seriesUid]: normalized },
  })
  return normalized
}

export { SETTINGS_PATH as NERVE_CANAL_SETTINGS_PATH }
