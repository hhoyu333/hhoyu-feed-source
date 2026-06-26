import { loadLocalStlAssets, saveLocalStlAssets } from './localStlAssets.js'
import {
  meshLayersToBinaryStl,
  normalizeNativeMeshResult,
  packMeshLayers,
  unpackMeshLayers,
} from '../../imaging/mesh/meshAssetSerialization'

const MESH_ASSET_DIR = 'assets/meshes'
const VERSION = 1

function safeId(value: string): string {
  return String(value || 'mesh').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)
}

function appDataJoin(appData: string, relativePath: string): string {
  const sep = appData.includes('\\') ? '\\' : '/'
  return `${appData}${sep}${relativePath.replace(/[\\/]/g, sep)}`
}

function createMeshThumbnail(asset: any) {
  const title = String(asset.title || 'CBCT Mesh')
  const triangles = Number(asset.triangleCount || 0).toLocaleString()
  const localCount = Number(asset.roiLocalLayerCount || 0)
  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#111827"/>
        <stop offset="1" stop-color="#0f766e"/>
      </linearGradient>
    </defs>
    <rect width="320" height="180" rx="18" fill="url(#g)"/>
    <path d="M82 118 C112 62 171 41 228 72 C247 83 249 111 228 126 C178 160 116 150 82 118 Z" fill="#f5e6c8" fill-opacity="0.24" stroke="#f8e7c4" stroke-width="3"/>
    <path d="M116 121 C138 92 179 82 211 99 M132 137 C151 117 188 111 215 123" fill="none" stroke="#fdf7ed" stroke-opacity="0.72" stroke-width="2"/>
    <text x="22" y="34" fill="#ccfbf1" font-family="Arial, sans-serif" font-size="18" font-weight="700">MESH</text>
    <text x="22" y="60" fill="#ecfeff" font-family="Arial, sans-serif" font-size="13">${escapeXml(title).slice(0, 28)}</text>
    <text x="22" y="150" fill="#99f6e4" font-family="Arial, sans-serif" font-size="12">Triangles ${triangles} · Local ${localCount}</text>
  </svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function escapeXml(value: string) {
  return String(value).replace(/[<>&'"]/g, char => ({
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    "'": '&apos;',
    '"': '&quot;',
  }[char] || char))
}

export async function saveLocalMeshAsset(fsApi: any, payload: {
  seriesId?: string
  title?: string
  nativeResult: any
  roiLocalLayers?: any[]
  caseLabel?: string
}) {
  if (!fsApi?.writeFile || !fsApi?.saveJson) throw new Error('本地文件系统不可用')
  const nativeResult = normalizeNativeMeshResult(payload.nativeResult)
  if (!nativeResult?.bone?.pointsBuffer) throw new Error('当前没有可保存的 3D 骨面 Mesh')

  const id = `mesh-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const base = `${MESH_ASSET_DIR}/${safeId(id)}`
  const meshBinaryPath = `${base}.bin`
  const meshMetaPath = `${base}.json`
  const stlPath = `${base}.stl`
  const roiLocalLayers = payload.roiLocalLayers || []
  const packed = packMeshLayers(nativeResult, roiLocalLayers)
  if (!packed.byteLength) throw new Error('Mesh 数据为空，无法保存')

  const stlParts: Array<{ name: string; layer: any }> = []
  if (nativeResult.bone) stlParts.push({ name: 'bone', layer: nativeResult.bone })
  roiLocalLayers
    .filter(layer => layer.kind === 'local-tooth-root')
    .forEach((layer, index) => stlParts.push({ name: `local-tooth-root-${index + 1}`, layer }))
  const stl = meshLayersToBinaryStl(stlParts, safeId(payload.title || id))

  await fsApi.writeFile(meshBinaryPath, packed.buffer)
  await fsApi.writeFile(stlPath, stl.buffer)
  await fsApi.saveJson(meshMetaPath, {
    version: VERSION,
    id,
    seriesId: payload.seriesId || '',
    title: payload.title || 'CBCT 3D Mesh',
    savedAt: Date.now(),
    metrics: nativeResult.metrics ?? null,
    layers: packed.layers,
  })

  const current = await loadLocalStlAssets(fsApi)
  const triangleCount = Number(nativeResult.bone?.triangleCount || stl.triangleCount || 0)
  const asset = {
    id,
    type: 'mesh',
    meshKind: 'cbct-bone-surface',
    title: payload.title || 'CBCT 3D Mesh',
    createdAt: new Date().toISOString(),
    localOnly: true,
    seriesId: payload.seriesId || '',
    caseLabel: payload.caseLabel || '',
    fileName: `${safeId(payload.title || id)}.stl`,
    fileType: 'model/stl',
    relativePath: stlPath,
    outputPath: stlPath,
    meshMetaPath,
    meshBinaryPath,
    fileSizeBytes: packed.byteLength + stl.buffer.byteLength,
    triangleCount,
    roiLocalLayerCount: roiLocalLayers.length,
    thumbnailUrl: createMeshThumbnail({ title: payload.title, triangleCount, roiLocalLayerCount: roiLocalLayers.length }),
  }
  await saveLocalStlAssets(fsApi, [asset, ...current.filter((item: any) => item.id !== id)])
  window.dispatchEvent(new CustomEvent('hhoyu:local-assets-updated'))
  return asset
}

export async function loadLatestLocalMeshAssetPayload(fsApi: any, seriesId?: string) {
  if (!fsApi?.loadJson || !fsApi?.readFileBuffer || !fsApi?.getAppDataPath) return null
  const assets = await loadLocalStlAssets(fsApi)
  const meshAssets = assets.filter((asset: any) => asset.type === 'mesh' && asset.meshMetaPath && asset.meshBinaryPath)
  const selected = meshAssets.find((asset: any) => seriesId && asset.seriesId === seriesId) || meshAssets[0]
  return loadLocalMeshAssetPayload(fsApi, selected)
}

export async function loadLocalMeshAssetPayloadById(fsApi: any, assetId: string) {
  if (!fsApi?.loadJson) return null
  const assets = await loadLocalStlAssets(fsApi)
  const selected = assets.find((asset: any) => String(asset.id) === String(assetId))
  return loadLocalMeshAssetPayload(fsApi, selected)
}

async function loadLocalMeshAssetPayload(fsApi: any, selected: any) {
  if (!selected) return null
  if (selected.type !== 'mesh' || !selected.meshMetaPath || !selected.meshBinaryPath) return { asset: selected, nativeResult: null, roiLocalLayers: [] }
  const meta = await fsApi.loadJson(selected.meshMetaPath)
  if (!meta || meta.version !== VERSION) return null
  const appData = await fsApi.getAppDataPath()
  const buffer = await fsApi.readFileBuffer(appDataJoin(appData, selected.meshBinaryPath))
  const decoded = unpackMeshLayers(meta, buffer)
  return { asset: selected, ...decoded }
}
