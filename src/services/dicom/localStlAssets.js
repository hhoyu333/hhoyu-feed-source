const INDEX_PATH = 'assets/index.json'

function normalizeAssetList(value) {
  if (Array.isArray(value)) return value
  if (Array.isArray(value?.assets)) return value.assets
  return []
}

export function createStlThumbnail(asset) {
  const title = String(asset.title || 'STL')
  const triangles = Number(asset.triangleCount || 0).toLocaleString()
  const threshold = Number(asset.threshold || 0)
  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#0f172a"/>
        <stop offset="1" stop-color="#164e63"/>
      </linearGradient>
    </defs>
    <rect width="320" height="180" rx="18" fill="url(#g)"/>
    <path d="M102 126 L158 42 L220 126 Z" fill="#67e8f9" fill-opacity="0.18" stroke="#67e8f9" stroke-width="3"/>
    <path d="M102 126 L160 92 L220 126 M158 42 L160 92" stroke="#a5f3fc" stroke-opacity="0.7" stroke-width="2"/>
    <text x="22" y="32" fill="#cffafe" font-family="Arial, sans-serif" font-size="18" font-weight="700">STL</text>
    <text x="22" y="58" fill="#e0f2fe" font-family="Arial, sans-serif" font-size="13">${escapeXml(title).slice(0, 28)}</text>
    <text x="22" y="150" fill="#bae6fd" font-family="Arial, sans-serif" font-size="12">Triangles ${triangles} · TH ${threshold}</text>
  </svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, char => ({
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    "'": '&apos;',
    '"': '&quot;',
  }[char]))
}

export async function loadLocalStlAssets(fsApi) {
  if (!fsApi?.loadJson) return []
  const data = await fsApi.loadJson(INDEX_PATH).catch(() => null)
  return normalizeAssetList(data).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
}

export async function saveLocalStlAssets(fsApi, assets) {
  if (!fsApi?.saveJson) return
  await fsApi.saveJson(INDEX_PATH, { assets })
}

export async function addLocalStlAsset(fsApi, asset) {
  const current = await loadLocalStlAssets(fsApi)
  const nextAsset = {
    id: asset.id || `stl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: 'stl',
    title: asset.title || 'CBCT STL',
    createdAt: asset.createdAt || new Date().toISOString(),
    ...asset,
  }
  nextAsset.thumbnailUrl = asset.thumbnailUrl || createStlThumbnail(nextAsset)
  const next = [nextAsset, ...current.filter(item => item.id !== nextAsset.id)]
  await saveLocalStlAssets(fsApi, next)
  window.dispatchEvent(new CustomEvent('hhoyu:local-assets-updated'))
  return nextAsset
}

export async function addLocalCommunicationAsset(fsApi, asset) {
  const current = await loadLocalStlAssets(fsApi)
  const nextAsset = {
    id: asset.id || `screenshot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: 'screenshot',
    title: asset.title || 'CBCT 沟通截图',
    createdAt: asset.createdAt || new Date().toISOString(),
    localOnly: true,
    ...asset,
  }
  const next = [nextAsset, ...current.filter(item => item.id !== nextAsset.id)]
  await saveLocalStlAssets(fsApi, next)
  window.dispatchEvent(new CustomEvent('hhoyu:local-assets-updated'))
  return nextAsset
}

export async function removeLocalStlAsset(fsApi, assetId) {
  const current = await loadLocalStlAssets(fsApi)
  const asset = current.find(item => item.id === assetId)
  const next = current.filter(item => item.id !== assetId)
  const storedPaths = [
    asset?.relativePath,
    asset?.outputPath,
    asset?.meshMetaPath,
    asset?.meshBinaryPath,
  ].filter(Boolean)
  if (fsApi?.removeFile) {
    await Promise.all([...new Set(storedPaths)].map(storedPath => fsApi.removeFile(storedPath).catch(() => {})))
  }
  await saveLocalStlAssets(fsApi, next)
  window.dispatchEvent(new CustomEvent('hhoyu:local-assets-updated'))
  return asset
}
