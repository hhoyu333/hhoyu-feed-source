// ── 3D 骨面网格 · 磁盘持久化缓存 ──
// 把提取好的分层网格（骨/金属/气道/下颌/牙齿）落盘到桌面端 app-data 目录，
// 同一病例重新打开（甚至重启 App 后）直接从磁盘加载，省去昂贵的原生重新提取。
//
// 格式：每病例两个文件（在 APP_DATA_DIR/mesh-cache/ 下）
//   <key>.json  元数据（各层在二进制块里的偏移/长度、计数、bounds、metrics）
//   <key>.bin   所有层的 pointsBuffer/polysBuffer 顺序拼接的二进制块

const CACHE_DIR = 'mesh-cache'
const VERSION = 1
const LAYERS = ['bone', 'metal', 'airway', 'mandible', 'teeth'] as const
const MAX_CACHE_CASES = 20

function safeKey(seriesId: string): string {
  return (seriesId || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)
}
function fsApi(): any {
  return (window as any).electronAPI?.fs
}

async function pruneMeshDiskCache(keepKey: string): Promise<void> {
  const fs = fsApi()
  if (!fs?.listDir || !fs?.loadJson || !fs?.removeFile) return
  try {
    const entries: string[] = await fs.listDir(CACHE_DIR)
    const jsonFiles = entries.filter(name => name.endsWith('.json'))
    if (jsonFiles.length <= MAX_CACHE_CASES) return

    const metas = await Promise.all(jsonFiles.map(async file => {
      const key = file.slice(0, -5)
      try {
        const meta = await fs.loadJson(`${CACHE_DIR}/${file}`)
        return { key, savedAt: Number(meta?.savedAt) || 0 }
      } catch {
        return { key, savedAt: 0 }
      }
    }))

    const stale = metas
      .filter(item => item.key !== keepKey)
      .sort((a, b) => a.savedAt - b.savedAt)
      .slice(0, Math.max(0, jsonFiles.length - MAX_CACHE_CASES))

    await Promise.all(stale.flatMap(({ key }) => [
      fs.removeFile(`${CACHE_DIR}/${key}.json`).catch(() => {}),
      fs.removeFile(`${CACHE_DIR}/${key}.bin`).catch(() => {}),
    ]))
    if (stale.length > 0) console.info('[MeshDiskCache] pruned', stale.length, 'old cases')
  } catch (e) {
    console.warn('[MeshDiskCache] prune failed:', e)
  }
}

/** 把 worker 返回的 nativeResult 落盘。返回是否成功。 */
export async function saveMeshToDisk(seriesId: string, nativeResult: any): Promise<boolean> {
  const fs = fsApi()
  if (!fs?.writeFile || !fs?.saveJson || !nativeResult) return false
  try {
    const key = safeKey(seriesId)
    const parts: ArrayBuffer[] = []
    let offset = 0
    const layers: Record<string, any> = {}
    for (const name of LAYERS) {
      const layer = nativeResult?.[name]
      const pb: ArrayBuffer | undefined = layer?.pointsBuffer
      const lb: ArrayBuffer | undefined = layer?.polysBuffer
      if (!pb || !lb || pb.byteLength === 0) continue
      layers[name] = {
        pointsOffset: offset, pointsLen: pb.byteLength,
        polysOffset: offset + pb.byteLength, polysLen: lb.byteLength,
        pointCount: layer.pointCount ?? 0,
        triangleCount: layer.triangleCount ?? 0,
        bounds: layer.bounds ?? null,
      }
      parts.push(pb, lb)
      offset += pb.byteLength + lb.byteLength
    }
    if (Object.keys(layers).length === 0) return false
    const blob = new Uint8Array(offset)
    let p = 0
    for (const part of parts) { blob.set(new Uint8Array(part), p); p += part.byteLength }
    await fs.writeFile(`${CACHE_DIR}/${key}.bin`, blob.buffer)
    await fs.saveJson(`${CACHE_DIR}/${key}.json`, {
      version: VERSION, seriesId, savedAt: Date.now(), layers, metrics: nativeResult?.metrics ?? null,
    })
    console.info('[MeshDiskCache] saved', key, `${(offset / 1048576).toFixed(1)}MB`)
    void pruneMeshDiskCache(key)
    return true
  } catch (e) {
    console.warn('[MeshDiskCache] save failed:', e)
    return false
  }
}

/** 从磁盘加载持久化的网格，返回 nativeResult 形状或 null。 */
export async function loadMeshFromDisk(seriesId: string): Promise<any | null> {
  const fs = fsApi()
  if (!fs?.loadJson || !fs?.readFileBuffer || !fs?.getAppDataPath) return null
  try {
    const key = safeKey(seriesId)
    const meta = await fs.loadJson(`${CACHE_DIR}/${key}.json`)
    if (!meta || meta.version !== VERSION || !meta.layers) return null
    const appData: string = await fs.getAppDataPath()
    const sep = appData.includes('\\') ? '\\' : '/'
    const blob: ArrayBuffer = await fs.readFileBuffer(`${appData}${sep}${CACHE_DIR}${sep}${key}.bin`)
    if (!blob || blob.byteLength === 0) return null
    const result: any = { metrics: meta.metrics ?? {} }
    for (const name of Object.keys(meta.layers)) {
      const L = meta.layers[name]
      result[name] = {
        pointsBuffer: blob.slice(L.pointsOffset, L.pointsOffset + L.pointsLen),
        polysBuffer: blob.slice(L.polysOffset, L.polysOffset + L.polysLen),
        pointCount: L.pointCount, triangleCount: L.triangleCount, bounds: L.bounds,
      }
    }
    if (!result.bone?.pointsBuffer) return null
    console.info('[MeshDiskCache] loaded', key, `${(blob.byteLength / 1048576).toFixed(1)}MB`)
    return result
  } catch (e) {
    console.warn('[MeshDiskCache] load failed:', e)
    return null
  }
}
