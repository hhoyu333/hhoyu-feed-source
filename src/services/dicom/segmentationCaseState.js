const SETTINGS_PATH = 'settings/segmentation-labelmaps.json'

function safeSeriesId(seriesUid) {
  return String(seriesUid || '').replace(/[^a-zA-Z0-9._-]/g, '_')
}

function binaryPathForSeries(seriesUid) {
  return `cases/segmentations/${safeSeriesId(seriesUid)}.labelmap.uint8`
}

function joinAppDataPath(root, relativePath) {
  return `${String(root).replace(/[\\/]+$/, '')}/${relativePath}`
}

function asUint8Array(values) {
  if (values instanceof Uint8Array) return new Uint8Array(values)
  const output = new Uint8Array(values.length)
  for (let index = 0; index < values.length; index += 1) {
    output[index] = Number(values[index]) || 0
  }
  return output
}

export async function loadSegmentationCaseState(fsApi, seriesUid, labelmapVolume) {
  if (!fsApi || !seriesUid || !labelmapVolume?.voxelManager) return null
  const saved = await fsApi.loadJson(SETTINGS_PATH)
  const entry = saved?.cases?.[seriesUid]
  if (!entry?.binaryPath) return null
  const appDataPath = await fsApi.getAppDataPath()
  const buffer = await fsApi.readFileBuffer(joinAppDataPath(appDataPath, entry.binaryPath))
  const scalarData = new Uint8Array(buffer)
  if (scalarData.length !== labelmapVolume.voxelManager.getScalarDataLength()) {
    throw new Error('已有分割草稿尺寸与当前 DICOM 序列不一致')
  }
  labelmapVolume.voxelManager.setScalarData(scalarData)
  labelmapVolume.modified()
  return entry
}

export async function saveSegmentationCaseState(fsApi, seriesUid, labelmapVolume) {
  if (!fsApi || !seriesUid || !labelmapVolume?.voxelManager) {
    throw new Error('缺少桌面文件接口、序列标识或 Labelmap 数据')
  }
  const binaryPath = binaryPathForSeries(seriesUid)
  const scalarData = asUint8Array(labelmapVolume.voxelManager.getScalarData())
  await fsApi.writeFile(binaryPath, scalarData.buffer)
  const saved = await fsApi.loadJson(SETTINGS_PATH)
  const config = saved?.version === 1 && saved.cases ? saved : { version: 1, cases: {} }
  const entry = {
    binaryPath,
    dimensions: [...labelmapVolume.dimensions],
    spacing: [...labelmapVolume.spacing],
    origin: [...labelmapVolume.origin],
    direction: [...labelmapVolume.direction],
    byteLength: scalarData.byteLength,
    updatedAt: new Date().toISOString(),
  }
  await fsApi.saveJson(SETTINGS_PATH, {
    ...config,
    cases: { ...config.cases, [seriesUid]: entry },
  })
  return entry
}

export { SETTINGS_PATH as SEGMENTATION_SETTINGS_PATH }
