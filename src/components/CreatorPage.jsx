import { Component, useState, useEffect, useCallback, useRef } from 'react'
import { useAuth } from '../context/AuthContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import LoginRequiredPage from './LoginRequiredPage.jsx'
import '@kitware/vtk.js/Rendering/Profiles/Geometry'
import { createStlThumbnail, loadLocalStlAssets, removeLocalStlAsset } from '../services/dicom/localStlAssets.js'
import { loadLocalMeshAssetPayloadById } from '../services/dicom/localMeshAssets.ts'
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow'
import vtkSTLReader from '@kitware/vtk.js/IO/Geometry/STLReader'
import { createMeshActor, createMeshActorFromNative } from '../imaging/mesh/vtk/VtkJsMeshActorFactory.ts'
import { shareHhoyuContent, shareResultMessage } from '../utils/share.js'

const STYLE_OPTIONS = ['真实风格', '动漫风格', '3D渲染', '水彩手绘', '赛博朋克', '复古胶片', '科普短片', '温馨感人']
const ENGINE_OPTIONS = [
  { value: 'comfyui', label: '🖼️ ComfyUI (本地)' },
  { value: 'mock', label: '🎭 模拟生成 (开发测试)' },
]
const AI_MODES = [
  { id: 'txt2img', label: '🎨 文生图', desc: '用文字描述生成图片' },
  { id: 'txt2video', label: '🎬 文生视频', desc: '用文字描述生成短视频' },
  { id: 'img2img', label: '🔄 图生图', desc: '上传图片进行风格变换' },
  { id: 'frames2video', label: '🎞️ 首尾帧', desc: '首帧+尾帧生成过渡视频' },
]
const STATUS_MAP = {
  draft: { label: '草稿', color: 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300' },
  generating: { label: '生成中...', color: 'bg-yellow-100 dark:bg-yellow-900/40 text-yellow-700 dark:text-yellow-400' },
  completed: { label: '已完成', color: 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-400' },
  failed: { label: '失败', color: 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-400' },
}
const VIDEO_GENERATION_BADGE_COST = 20
const HHOYU_SHARE_TITLE = 'HHOYU 火羽｜牙科 AI 工作流平台'
const HHOYU_SHARE_TEXT = 'AI 驱动的新一代牙科工作流平台，支持牙科内容生成、病例素材管理、DICOM/CBCT 影像工作流与医患沟通内容生产。'

function absoluteUrl(url) {
  if (!url) return window.location.origin
  if (/^https?:\/\//i.test(url)) return url
  return `${window.location.origin}${url.startsWith('/') ? '' : '/'}${url}`
}

// ── LocalCaseLibrary (Electron only) ──
function formatAssetBytes(value) {
  const bytes = Number(value || 0)
  if (!bytes) return '-'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function localAssetKindLabel(asset) {
  const kind = inferAssetMediaType(asset)
  if (kind === 'mesh') return 'MESH 包'
  if (kind === 'stl') return 'STL 文件'
  if (kind === 'video') return '视频'
  if (kind === 'image' || asset?.type === 'screenshot') return '截图'
  return '文件'
}

function appDataPath(appData, relativePath) {
  const sep = String(appData || '').includes('\\') ? '\\' : '/'
  return `${String(appData || '').replace(/[\\/]+$/, '')}${sep}${String(relativePath || '').replace(/[\\/]/g, sep)}`
}

function inferAssetMediaType(asset) {
  const fileType = String(asset?.fileType || '').toLowerCase()
  const rawType = String(asset?.type || '').toLowerCase()
  const title = String(asset?.title || '').toLowerCase()
  const fileName = String(asset?.fileName || asset?.relativePath || asset?.outputPath || '').toLowerCase()
  if (rawType === 'mesh' || asset?.meshMetaPath || asset?.meshBinaryPath) return 'mesh'
  if (
    rawType === 'stl'
    || fileType === 'model/stl'
    || fileName.endsWith('.stl')
    || title.includes('stl')
    || Number(asset?.triangleCount || 0) > 0
    || asset?.threshold !== undefined
  ) return 'stl'
  if (fileType.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(fileName)) return 'video'
  if (fileType.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(fileName) || asset?.type === 'screenshot') return 'image'
  return 'file'
}

function normalizeLocalAssetForDisplay(asset) {
  const kind = inferAssetMediaType(asset)
  const isMesh = kind === 'mesh'
  const isStl = kind === 'stl'
  return {
    ...asset,
    displayKind: localAssetKindLabel(asset),
    thumbnailUrl: asset.thumbnailUrl || (isMesh || isStl ? createStlThumbnail({
      ...asset,
      title: isMesh ? `${asset.title || 'CBCT Mesh'} · Mesh 包` : `${asset.title || 'CBCT STL'} · STL 文件`,
    }) : ''),
    fileName: asset.fileName || (isMesh ? 'HHOYU Mesh 包 + STL' : isStl ? 'STL 文件' : '本地素材'),
  }
}

class LocalMeshPreviewBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }
  static getDerivedStateFromError(error) {
    return { error }
  }
  componentDidCatch(error) {
    console.error('[Local Mesh Preview] boundary caught:', error)
  }
  render() {
    if (this.state.error) {
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="max-w-md rounded-2xl bg-white p-5 text-center shadow-2xl dark:bg-gray-950">
            <h2 className="text-sm font-bold text-gray-900 dark:text-white">3D 素材预览失败</h2>
            <p className="mt-2 text-xs text-gray-500">{this.state.error?.message || '当前素材无法预览'}</p>
            <button onClick={this.props.onClose} className="mt-4 rounded-full bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700">关闭</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

function LocalMeshPreviewModal({ asset, onClose, toast }) {
  const containerRef = useRef(null)
  const [status, setStatus] = useState('正在打开 3D 素材...')

  useEffect(() => {
    let disposed = false
    let objectUrl = ''
    let resizeObserver = null
    const actors = []
    const fsApi = window.electronAPI?.fs
    const container = containerRef.current
    if (!asset || !container || !fsApi?.readFileBuffer || !fsApi?.getAppDataPath) {
      setStatus('本地 3D 预览不可用')
      return
    }

    const genericRenderWindow = vtkGenericRenderWindow.newInstance({ background: [0, 0, 0] })
    genericRenderWindow.setContainer(container)
    genericRenderWindow.resize()
    const renderer = genericRenderWindow.getRenderer()
    const renderWindow = genericRenderWindow.getRenderWindow()
    renderer.setBackground(0.015, 0.015, 0.015)

    const addActor = result => {
      if (!result?.actor) return
      renderer.addActor(result.actor)
      actors.push(result)
    }

    async function load() {
      try {
        const kind = inferAssetMediaType(asset)
        if (kind === 'mesh') {
          const payload = await loadLocalMeshAssetPayloadById(fsApi, asset.id)
          if (!payload?.nativeResult?.bone?.pointsBuffer) throw new Error('Mesh 内部包缺少骨面数据')
          addActor(createMeshActorFromNative(payload.nativeResult.bone.pointsBuffer, new Int32Array(payload.nativeResult.bone.polysBuffer), { preset: 'clinical', opacity: 0.92 }))
          if (payload.nativeResult.metal?.pointsBuffer) {
            const metal = createMeshActorFromNative(payload.nativeResult.metal.pointsBuffer, new Int32Array(payload.nativeResult.metal.polysBuffer), { color: [0.62, 0.69, 0.78], opacity: 1 })
            metal.actor.getProperty().setSpecular?.(0.75)
            addActor(metal)
          }
          for (const layer of payload.roiLocalLayers || []) {
            addActor(createMeshActorFromNative(layer.pointsBuffer, new Int32Array(layer.polysBuffer), {
              color: layer.color,
              opacity: layer.opacity ?? (layer.kind === 'ghost-bone' ? 0.14 : 1),
            }))
          }
        } else {
          const appData = await fsApi.getAppDataPath()
          const buffer = await fsApi.readFileBuffer(appDataPath(appData, asset.relativePath || asset.outputPath))
          const reader = vtkSTLReader.newInstance()
          reader.parseAsArrayBuffer(buffer)
          const polyData = reader.getOutputData?.(0) || reader.getOutputData?.()
          addActor(createMeshActor(polyData, { preset: 'clinical', opacity: 0.94 }))
        }
        if (disposed) return
        renderer.resetCamera()
        renderer.resetCameraClippingRange()
        try { renderWindow.render() } catch (renderError) { console.warn('[Local Mesh Preview] render skipped:', renderError) }
        setStatus(kind === 'mesh' ? 'Mesh 已打开：可旋转、缩放查看' : 'STL 已打开：可旋转、缩放查看')
      } catch (error) {
        console.error('[Local Mesh Preview] failed:', error)
        if (!disposed) {
          setStatus(error?.message || '3D 素材打开失败')
          toast?.(error?.message || '3D 素材打开失败', 'error')
        }
      }
    }

    resizeObserver = new ResizeObserver(() => {
      genericRenderWindow.resize()
      try { renderWindow.render() } catch (renderError) { console.warn('[Local Mesh Preview] resize render skipped:', renderError) }
    })
    resizeObserver.observe(container)
    load()

    return () => {
      disposed = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      resizeObserver?.disconnect()
      for (const result of actors) {
        try { renderer.removeActor(result.actor) } catch {}
        try { result.actor?.delete?.() } catch {}
        try { result.mapper?.delete?.() } catch {}
      }
      genericRenderWindow.delete()
    }
  }, [asset, toast])

  if (!asset) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4" onClick={onClose}>
      <div className="flex h-[86vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-gray-800 bg-black shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-gray-800 px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-white">{asset.title || asset.fileName || '3D 素材'}</h2>
            <p className="mt-0.5 text-xs text-gray-400">{localAssetKindLabel(asset)} · {status}</p>
          </div>
          <button onClick={onClose} className="rounded-full border border-gray-700 px-3 py-1.5 text-xs font-bold text-gray-100 hover:bg-gray-900">关闭</button>
        </div>
        <div ref={containerRef} className="min-h-0 flex-1" />
      </div>
    </div>
  )
}

function LocalCaseLibrary({ apiCall, toast, confirm, onOpenDicom }) {
  const [patients, setPatients] = useState([])
  const [assets, setAssets] = useState([])
  const [loading, setLoading] = useState(true)
  const [chatConversations, setChatConversations] = useState([])
  const [sendingAsset, setSendingAsset] = useState(null)
  const [sendConversation, setSendConversation] = useState(null)
  const [sendNote, setSendNote] = useState('')
  const [sendingToChat, setSendingToChat] = useState(false)
  const [chatLoading, setChatLoading] = useState(false)
  const [previewAsset, setPreviewAsset] = useState(null)
  const [preview3dAsset, setPreview3dAsset] = useState(null)

  const loadLocal = useCallback(async () => {
    if (!window.electronAPI?.fs) { setLoading(false); return }
    setLoading(true)
    try {
      const [caseDirs, stlAssets] = await Promise.all([
        window.electronAPI.fs.listDir('cases').catch(() => []),
        loadLocalStlAssets(window.electronAPI.fs).catch(() => []),
      ])
      setPatients(caseDirs.filter(n => !n.startsWith('.')).map(n => ({ name: n })))
      setAssets(stlAssets.map(normalizeLocalAssetForDisplay))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadLocal()
    const onUpdated = () => loadLocal()
    window.addEventListener('hhoyu:local-assets-updated', onUpdated)
    return () => window.removeEventListener('hhoyu:local-assets-updated', onUpdated)
  }, [loadLocal])

  const shareAsset = async (asset) => {
    const title = asset.title || 'HHOYU 火羽｜CBCT 三维素材'
    const text = `HHOYU 火羽本地 CBCT 三维模型素材\n${asset.fileName || asset.outputPath || ''}`
    try {
      const result = await shareHhoyuContent({ title, text, url: window.location.href })
      const message = shareResultMessage(result.method)
      if (message) toast(message, 'success')
    } catch (e) {
      if (e?.name !== 'AbortError') toast(e.message || '分享失败', 'error')
    }
  }

  const openAsset = async (asset) => {
    const kind = inferAssetMediaType(asset)
    if (kind === 'mesh' || kind === 'stl') {
      setPreview3dAsset(asset)
      return
    }
    if (kind === 'image' || kind === 'video') {
      const fsApi = window.electronAPI?.fs
      if (!fsApi?.readFileBuffer || !fsApi?.getAppDataPath) return toast('本地预览不可用', 'warning')
      try {
        const appData = await fsApi.getAppDataPath()
        const buffer = await fsApi.readFileBuffer(appDataPath(appData, asset.relativePath || asset.outputPath))
        const blob = new Blob([buffer], { type: asset.fileType || (kind === 'video' ? 'video/mp4' : 'image/png') })
        const url = URL.createObjectURL(blob)
        setPreviewAsset({ asset, kind, url })
      } catch (e) {
        toast(e.message || '打开本地素材失败', 'error')
      }
    }
  }

  const closePreviewAsset = () => {
    if (previewAsset?.url) URL.revokeObjectURL(previewAsset.url)
    setPreviewAsset(null)
  }

  const openSendAsset = async (asset) => {
    setSendingAsset(asset)
    setSendConversation(null)
    setSendNote('')
    setChatLoading(true)
    try {
      const data = await apiCall('/api/im/conversations')
      setChatConversations(data || [])
    } catch {
      setChatConversations([])
    } finally {
      setChatLoading(false)
    }
  }

  const sendAssetToConversation = async () => {
    if (!sendingAsset || !sendConversation || sendingToChat) return
    setSendingToChat(true)
    try {
      const appData = await window.electronAPI.fs.getAppDataPath()
      const sourcePath = sendingAsset.outputPath || sendingAsset.relativePath
      const buffer = await window.electronAPI.fs.readFileBuffer(appDataPath(appData, sourcePath))
      const kind = inferAssetMediaType(sendingAsset)
      const fileType = sendingAsset.fileType || (kind === 'stl' || kind === 'mesh' ? 'model/stl' : 'application/octet-stream')
      const file = new File([buffer], sendingAsset.fileName || (kind === 'stl' || kind === 'mesh' ? 'cbct.stl' : 'hhoyu-asset'), { type: fileType })
      const form = new FormData()
      form.append('file', file, file.name)
      const upload = await apiCall('/api/im/upload', { method: 'POST', body: form })
      const messageType = kind === 'image' ? 'image' : kind === 'video' ? 'video' : 'file'
      await apiCall(`/api/im/conversations/${sendConversation.conversation_id || sendConversation.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          type: messageType,
          body: sendNote.trim() || `${sendingAsset.title || 'CBCT 素材'} · ${formatAssetBytes(sendingAsset.fileSizeBytes)}`,
          payload: {
            url: upload.url,
            thumbnailUrl: upload.thumbnailUrl || sendingAsset.thumbnailUrl,
            title: sendingAsset.title || 'CBCT 三维素材',
            fileName: file.name,
            fileType,
            sizeBytes: sendingAsset.fileSizeBytes,
          },
          clientMessageId: `stl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        }),
      })
      setSendingAsset(null)
      setSendConversation(null)
      setSendNote('')
      toast('素材已发送到私信', 'success')
    } catch (e) {
      toast(e.message || '发送失败', 'error')
    } finally {
      setSendingToChat(false)
    }
  }

  const deleteAsset = async (asset) => {
    const ok = await confirm('确定删除这个本地素材？')
    if (!ok) return
    await removeLocalStlAsset(window.electronAPI.fs, asset.id)
    await loadLocal()
    toast('已删除本地素材', 'success')
  }

  if (loading) return <div className="p-8 text-center text-gray-400 text-sm">加载中...</div>
  if (patients.length === 0 && assets.length === 0) return (
    <div className="p-12 text-center text-gray-400">
      <div className="text-4xl mb-3">💻</div>
      <p className="text-sm">暂无本地素材</p>
      <p className="text-xs mt-1 text-gray-500">影像工作台生成的 Mesh / STL 文件会显示在这里</p>
    </div>
  )
  return (
    <>
      <div className="px-4 py-3 flex gap-4 text-sm text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-800">
        <span>本地素材 <strong className="text-gray-900 dark:text-white">{assets.length}</strong></span>
        <span>本地病例 <strong className="text-gray-900 dark:text-white">{patients.length}</strong></span>
      </div>
      {assets.length > 0 && (
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {assets.map(asset => (
            <div key={asset.id} className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden bg-white dark:bg-gray-900">
              <button type="button" onClick={() => openAsset(asset)} className="group block aspect-video w-full bg-gray-900 text-left">
                {asset.thumbnailUrl ? (
                  <img src={asset.thumbnailUrl} alt="" className="w-full h-full object-cover transition-transform group-hover:scale-[1.02]" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xs font-bold text-gray-400">
                    {localAssetKindLabel(asset)}
                  </div>
                )}
                <span className="sr-only">打开素材</span>
              </button>
              <div className="p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-bold text-sm text-gray-900 dark:text-white truncate">{asset.title}</h3>
                    <p className="mt-1 text-xs text-gray-500 truncate">{asset.fileName || (asset.type === 'mesh' ? 'Mesh 素材' : 'STL 文件')}</p>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    inferAssetMediaType(asset) === 'mesh'
                      ? 'bg-teal-100 text-teal-700'
                      : inferAssetMediaType(asset) === 'stl'
                        ? 'bg-cyan-100 text-cyan-700'
                        : 'bg-gray-100 text-gray-600'
                  }`}>{asset.displayKind || localAssetKindLabel(asset)}</span>
                </div>
                <p className="mt-2 text-xs text-gray-400">
                  {formatAssetBytes(asset.fileSizeBytes)}
                  {(inferAssetMediaType(asset) === 'mesh' || inferAssetMediaType(asset) === 'stl') ? ` · ${Number(asset.triangleCount || 0).toLocaleString()} 面` : ''}
                  {inferAssetMediaType(asset) === 'mesh' ? ' · 含可恢复 Mesh 数据' : inferAssetMediaType(asset) === 'stl' ? ' · 标准 STL' : ''}
                </p>
                <div className="mt-3 flex justify-end gap-1">
                  <button onClick={() => shareAsset(asset)} className="h-8 px-2 rounded-full text-xs text-purple-600 hover:bg-purple-50 dark:hover:bg-purple-900/30">分享</button>
                  <button onClick={() => openSendAsset(asset)} className="h-8 px-2 rounded-full text-xs text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-900/30">私信</button>
                  <button onClick={() => deleteAsset(asset)} className="h-8 px-2 rounded-full text-xs text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30">删除</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {patients.length > 0 && (
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {patients.map(p => (
            <div key={p.name} className="rounded-lg border border-gray-200 dark:border-gray-700 p-4 hover:border-blue-400 transition-colors cursor-pointer">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center text-blue-600 font-bold text-sm">{p.name.charAt(0).toUpperCase()}</div>
                <div><div className="font-medium text-sm dark:text-white">{p.name}</div><div className="text-xs text-gray-400">本地档案</div></div>
              </div>
            </div>
          ))}
        </div>
      )}
      {previewAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={closePreviewAsset}>
          <div className="relative max-h-[90vh] w-full max-w-5xl" onClick={e => e.stopPropagation()}>
            <button onClick={closePreviewAsset} className="absolute -top-10 right-0 text-sm font-bold text-white hover:text-gray-300">关闭</button>
            {previewAsset.kind === 'video' ? (
              <video src={previewAsset.url} controls autoPlay playsInline className="max-h-[86vh] w-full rounded-lg bg-black" />
            ) : (
              <img src={previewAsset.url} alt={previewAsset.asset?.title || '本地素材'} className="mx-auto max-h-[86vh] rounded-lg object-contain" />
            )}
          </div>
        </div>
      )}
      {preview3dAsset && (
        <LocalMeshPreviewBoundary onClose={() => setPreview3dAsset(null)}>
          <LocalMeshPreviewModal
            asset={preview3dAsset}
            toast={toast}
            onClose={() => setPreview3dAsset(null)}
          />
        </LocalMeshPreviewBoundary>
      )}
      {sendingAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setSendingAsset(null)}>
          <div className="w-full max-w-4xl rounded-3xl bg-white p-5 shadow-2xl dark:bg-gray-950" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-bold text-gray-900 dark:text-white">发送素材到私信</h2>
                <p className="mt-1 text-xs text-gray-500">先确认接收人和素材内容，再发送。</p>
              </div>
              <button onClick={() => setSendingAsset(null)} className="h-8 w-8 rounded-full text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800">✕</button>
            </div>
            <div className="mt-5 grid gap-4 md:grid-cols-[minmax(0,1fr)_320px]">
              <div className="rounded-2xl border border-gray-200 p-3 dark:border-gray-800">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-gray-900 dark:text-white">选择接收人</h3>
                  <span className="text-xs text-gray-400">{chatConversations.length} 个会话</span>
                </div>
                {chatLoading ? (
                  <div className="py-8 text-center text-sm text-gray-400">加载会话...</div>
                ) : chatConversations.length === 0 ? (
                  <div className="py-8 text-center text-sm text-gray-400">暂无会话，请先在消息页发起对话</div>
                ) : (
                  <div className="max-h-80 space-y-2 overflow-y-auto">
                    {chatConversations.map(conv => {
                      const other = conv.otherUser || conv
                      const selected = (sendConversation?.id || sendConversation?.conversation_id) === (conv.id || conv.conversation_id)
                      return (
                        <button
                          key={conv.id || conv.conversation_id}
                          onClick={() => setSendConversation(conv)}
                          className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition-colors ${
                            selected ? 'bg-blue-50 ring-1 ring-blue-200 dark:bg-blue-950/50 dark:ring-blue-900' : 'hover:bg-gray-50 dark:hover:bg-gray-900'
                          }`}
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-400 to-purple-500 text-sm font-bold text-white">
                            {(other.display_name || other.username || '?').charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium dark:text-white">{other.display_name || other.username || '会话'}</p>
                            <p className="truncate text-xs text-gray-400">@{other.username || ''}</p>
                          </div>
                          {selected ? <span className="text-xs font-bold text-blue-600">已选</span> : null}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
              <div className="rounded-2xl border border-gray-200 p-4 dark:border-gray-800">
                <h3 className="text-sm font-bold text-gray-900 dark:text-white">素材确认</h3>
                <div className="mt-3 overflow-hidden rounded-2xl border border-gray-200 bg-gray-50 dark:border-gray-800 dark:bg-gray-900">
                  {sendingAsset.thumbnailUrl ? (
                    <div className="aspect-video bg-gray-950">
                      <img src={sendingAsset.thumbnailUrl} alt="" className="h-full w-full object-cover" />
                    </div>
                  ) : null}
                  <div className="p-3">
                    <div className="truncate text-sm font-semibold text-gray-900 dark:text-white">{sendingAsset.title || 'CBCT 三维素材'}</div>
                    <div className="mt-1 text-xs text-gray-500">{sendingAsset.fileName}</div>
                    <div className="mt-1 text-xs text-gray-400">{formatAssetBytes(sendingAsset.fileSizeBytes)} · {Number(sendingAsset.triangleCount || 0).toLocaleString()} 面</div>
                  </div>
                </div>
                <div className="mt-3 rounded-2xl bg-amber-50 p-3 text-xs leading-5 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                  请确认素材不包含不应公开的患者身份信息。聊天只发送用户确认过的素材，不直接发送原始 DICOM。
                </div>
                <textarea
                  value={sendNote}
                  onChange={e => setSendNote(e.target.value)}
                  rows={3}
                  placeholder="可选：给对方补充一句说明..."
                  className="mt-3 w-full resize-none rounded-2xl border border-gray-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={sendAssetToConversation}
                  disabled={!sendConversation || sendingToChat}
                  className="mt-3 h-10 w-full rounded-full bg-blue-600 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-40"
                >
                  {sendingToChat ? '发送中...' : '确认发送到私信'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export default function CreatorPage({ onLogin, onOpenDicom }) {
  const { user, apiCall } = useAuth()
  const { toast, confirm } = useToast()
  const [tab, setTab] = useState('library')
  const [libraryMode, setLibraryMode] = useState('cloud')

  // ═══════════════ Projects state ═══════════════
  const [projects, setProjects] = useState([])
  const [materials, setMaterials] = useState([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [playingVideo, setPlayingVideo] = useState(null)  // { src, poster } to play in overlay
  const [form, setForm] = useState({ title: '', script: '', style: '真实风格', backend: 'comfyui', duration: '30' })
  const [saving, setSaving] = useState(false)
  const [previewImage, setPreviewImage] = useState(null)

  // ═══════════════ AI Creation state (创作工坊) ═══════════════
  const [aiMode, setAiMode] = useState('txt2img')
  const [prompt, setPrompt] = useState('')
  const [engine, setEngine] = useState('comfyui')
  const [style, setStyle] = useState('真实风格')
  const [generating, setGenerating] = useState(false)
  const [aiResult, setAiResult] = useState(null)
  const [aiError, setAiError] = useState(null)
  const [aiSaved, setAiSaved] = useState(false)

  // ComfyUI health check (红绿灯)
  const [comfyHealth, setComfyHealth] = useState(null)
  const [healthLoading, setHealthLoading] = useState(false)

  // Image-specific
  const [imgWidth, setImgWidth] = useState(1024)
  const [imgHeight, setImgHeight] = useState(1024)
  const [imgSteps, setImgSteps] = useState(20)

  // Video-specific
  const [frameCount, setFrameCount] = useState(49)  // CogVideoX default: 49 frames (~6s @ 8fps)
  const [fps, setFps] = useState(8)
  const [videoWidth, setVideoWidth] = useState(720)   // CogVideoX native
  const [videoHeight, setVideoHeight] = useState(480)

  // img2img
  const [sourceImage, setSourceImage] = useState(null)
  const [sourcePreview, setSourcePreview] = useState(null)
  const [denoise, setDenoise] = useState(0.65)
  const sourceFileRef = useRef(null)

  // frames2video
  const [startImage, setStartImage] = useState(null)
  const [startPreview, setStartPreview] = useState(null)
  const [endImage, setEndImage] = useState(null)
  const [endPreview, setEndPreview] = useState(null)
  const [f2vFrameCount, setF2vFrameCount] = useState(8)
  const [f2vFps, setF2vFps] = useState(8)

  // ═══════════════ ScriptGen state ═══════════════
  const [scriptGen, setScriptGen] = useState({ url: '', style: '真实风格', duration: '30', prompt: '' })
  const [scriptGenAnalyzing, setScriptGenAnalyzing] = useState(false)
  const [scriptGenResult, setScriptGenResult] = useState(null)

  // ── Projects CRUD ──
  const loadProjects = useCallback(async () => {
    try { const data = await apiCall('/api/video-projects'); setProjects(data) }
    catch { /* ignore */ }
    finally { setLoading(false) }
  }, [apiCall])

  const loadMaterials = useCallback(async () => {
    try { const data = await apiCall('/api/materials?limit=40'); setMaterials(data || []) }
    catch { setMaterials([]) }
  }, [apiCall])

  const [shares, setShares] = useState([])
  const [sharesLoading, setSharesLoading] = useState(false)
  const loadShares = useCallback(async () => {
    setSharesLoading(true)
    try { const data = await apiCall('/api/shares'); setShares(data.shares || []) }
    catch { /* ignore */ }
    finally { setSharesLoading(false) }
  }, [apiCall])

  useEffect(() => { loadProjects(); loadMaterials() }, [loadProjects, loadMaterials])
  useEffect(() => {
    const onMaterialsUpdated = () => loadMaterials()
    window.addEventListener('hhoyu:materials-updated', onMaterialsUpdated)
    return () => window.removeEventListener('hhoyu:materials-updated', onMaterialsUpdated)
  }, [loadMaterials])
  useEffect(() => { if (tab === 'shares') loadShares() }, [tab, loadShares])

  useEffect(() => {
    const hasGenerating = projects.some(p => p.status === 'generating')
    if (!hasGenerating) return
    const interval = setInterval(loadProjects, 3000)
    return () => clearInterval(interval)
  }, [projects, loadProjects])

  // ComfyUI 红绿灯健康检查 — studio tab 可见时每 15s 轮询
  useEffect(() => {
    let cancelled = false
    let timer = null

    async function check() {
      if (tab !== 'studio') return
      setHealthLoading(true)
      try {
        const data = await apiCall('/api/ai/comfyui-health')
        if (!cancelled) setComfyHealth(data)
      } catch { /* silently ignore */ }
      finally { if (!cancelled) setHealthLoading(false) }
    }

    check()
    timer = setInterval(check, 15000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [tab, apiCall])

  const openCreate = () => { setEditingId(null); setForm({ title: '', script: '', style: '真实风格', backend: 'comfyui', duration: '30' }); setShowModal(true) }
  const openEdit = (p) => {
    setEditingId(p.id)
    setForm({ title: p.title || '', script: p.script || '', style: p.style || '真实风格', backend: p.backend || 'comfyui', duration: String(p.duration || '30') })
    setShowModal(true)
  }
  const handleSave = async () => {
    if (!form.title.trim()) return toast('请输入视频标题', 'warning')
    setSaving(true)
    try {
      if (editingId) await apiCall(`/api/video-projects/${editingId}`, { method: 'PUT', body: JSON.stringify(form) })
      else await apiCall('/api/video-projects', { method: 'POST', body: JSON.stringify(form) })
      setShowModal(false); loadProjects()
    } catch (e) { toast(e.message, 'error') }
    finally { setSaving(false) }
  }
  const handleDelete = async (id) => {
    const ok = await confirm('确定删除此项目？')
    if (!ok) return
    try { await apiCall(`/api/video-projects/${id}`, { method: 'DELETE' }); loadProjects() }
    catch (e) { toast(e.message, 'error') }
  }
  const handleShare = async (projectId, e) => {
    e?.stopPropagation()
    try {
      const project = projects.find(p => p.id === projectId)
      if (!project) return

      const title = project.title || 'AI 创作作品'
      const text = project.script
        ? `${project.script.slice(0, 200).replace(/\\n/g, ' ')}\n\n来自 HHOYU AI 创作工坊`
        : `${project.title} · ${project.style || ''}\n\n${HHOYU_SHARE_TEXT}`
      const url = absoluteUrl(project.video_url || project.cover_url || '/')

      const result = await shareHhoyuContent({
        title,
        text,
        url,
        fileUrl: project.cover_url || project.video_url || '',
        fileName: project.cover_url ? 'hhoyu-asset.png' : 'hhoyu-video.mp4',
      })
      const message = shareResultMessage(result.method)
      if (message) toast(message, 'success')

      // Record internally
      try { await apiCall('/api/shares', { method: 'POST', body: JSON.stringify({ projectId }) }); loadShares() } catch {}
    } catch (e) {
      if (e?.name !== 'AbortError') toast(e.message || '分享失败', 'error')
    }
  }

  const handleShareMaterial = async (material) => {
    try {
      const title = material.title || HHOYU_SHARE_TITLE
      const url = absoluteUrl(material.file_url || material.thumbnail_url || '/')
      const text = [
        material.description || 'HHOYU 医学沟通素材',
        '医生已保存脱敏后的影像截图素材，可用于医患沟通、病例说明或后续 AI 沟通图生成。',
        HHOYU_SHARE_TEXT,
      ].filter(Boolean).join('\n')
      const result = await shareHhoyuContent({
        title,
        text,
        url,
        fileUrl: material.file_url || material.thumbnail_url || '',
        fileName: material.title ? `${material.title}.png` : 'hhoyu-cbct-screenshot.png',
      })
      const message = shareResultMessage(result.method)
      if (message) toast(message, 'success')
    } catch (e) {
      if (e?.name !== 'AbortError') toast(e.message || '分享失败', 'error')
    }
  }

  const handlePublishMaterial = (material) => {
    window.dispatchEvent(new CustomEvent('publish-content', {
      detail: {
        title: material.title || '医学沟通素材',
        description: material.description || '',
        coverUrl: material.file_url || material.thumbnail_url || '',
        videoUrl: '',
        style: '',
      }
    }))
  }

  const handleDeleteMaterial = async (materialId) => {
    const ok = await confirm('确定删除此素材？')
    if (!ok) return
    try {
      await apiCall(`/api/materials/${materialId}`, { method: 'DELETE' })
      toast('素材已删除', 'success')
      loadMaterials()
    } catch (e) { toast(e.message || '删除失败', 'error') }
  }
  const handlePublish = (project) => {
    // Dispatch custom event that App.jsx listens to, opening PostModal with content
    window.dispatchEvent(new CustomEvent('publish-content', {
      detail: {
        title: project.title,
        description: project.script || '',
        coverUrl: project.cover_url || '',
        videoUrl: project.video_url || '',
        style: project.style || '',
      }
    }))
  }
  const handleGenerate = async (projectId) => {
    const ok = await confirm(`AI 视频生成将消耗 ${VIDEO_GENERATION_BADGE_COST} 徽章，生成失败会自动退回。确认继续？`)
    if (!ok) return
    try {
      const res = await apiCall('/api/video-projects/generate', { method: 'POST', body: JSON.stringify({ projectId }) })
      if (res.balance !== undefined) window.dispatchEvent(new CustomEvent('coin-balance-changed', { detail: res.balance }))
      toast(`已扣除 ${VIDEO_GENERATION_BADGE_COST} 徽章，视频正在生成`, 'success')
      loadProjects()
    } catch (e) { toast(e.message, 'error') }
  }

  // ── AI: Image select helper ──
  const handleImageSelect = (file, setImage, setPreview) => {
    if (!file) return
    if (!file.type.startsWith('image/')) { toast('请选择图片文件', 'warning'); return }
    setImage(file)
    const reader = new FileReader()
    reader.onload = (e) => setPreview(e.target.result)
    reader.readAsDataURL(file)
  }

  const resetAiResult = () => { setAiResult(null); setAiError(null); setAiSaved(false) }

  // ── AI: Save to project ──
  const handleSaveToProject = async () => {
    if (!aiResult || aiSaved) return
    try {
      const title = prompt.trim().substring(0, 50) || '未命名项目'
      const isVideo = aiResult.type === 'video'
      const payload = { title, style, backend: engine, duration: isVideo ? (aiResult.frameCount || 8) : 0 }
      if (isVideo) payload.video_url = aiResult.url
      else payload.cover_url = aiResult.url
      await apiCall('/api/video-projects', { method: 'POST', body: JSON.stringify(payload) })
      setAiSaved(true)
      toast('已保存到我的项目', 'success')
      loadProjects()
    } catch (e) { toast(e.message || '保存失败', 'error') }
  }

  // ── AI: Generate handlers ──
  const handleTxt2Img = async () => {
    if (!prompt.trim()) return toast('请输入图片描述', 'warning')
    const ok = await confirm('文生图将消耗 10 徽章，生成失败会自动退回。确认继续？')
    if (!ok) return
    setGenerating(true); resetAiResult()
    try {
      const res = await apiCall('/api/ai/generate-image', {
        method: 'POST', body: JSON.stringify({ prompt: prompt.trim(), style, width: imgWidth, height: imgHeight, steps: imgSteps }),
      })
      if (res.balance !== undefined) window.dispatchEvent(new CustomEvent('coin-balance-changed', { detail: res.balance }))
      setAiResult({ type: 'image', ...res })
    } catch (e) { setAiError(e.message) }
    finally { setGenerating(false) }
  }

  const handleImg2Img = async () => {
    if (!sourceImage) return toast('请上传源图片', 'warning')
    const ok = await confirm('图生图将消耗 10 徽章，生成失败会自动退回。确认继续？')
    if (!ok) return
    setGenerating(true); resetAiResult()
    try {
      const fd = new FormData(); fd.append('image', sourceImage)
      fd.append('prompt', prompt ? prompt.trim() : ''); fd.append('style', style); fd.append('denoise', String(denoise)); fd.append('steps', '25')
      const res = await apiCall('/api/ai/generate-image-from-image', { method: 'POST', body: fd })
      if (res.balance !== undefined) window.dispatchEvent(new CustomEvent('coin-balance-changed', { detail: res.balance }))
      setAiResult({ type: 'image', ...res })
    } catch (e) { setAiError(e.message) }
    finally { setGenerating(false) }
  }

  const handleTxt2Video = async () => {
    if (!prompt.trim()) return toast('请输入视频描述', 'warning')
    const ok = await confirm('文生视频将消耗 20 徽章，生成失败会自动退回。确认继续？')
    if (!ok) return
    setGenerating(true); resetAiResult()
    try {
      const res = await apiCall('/api/ai/generate-video', {
        method: 'POST', body: JSON.stringify({ prompt: prompt.trim(), style, frameCount, fps, width: videoWidth, height: videoHeight }),
      })
      if (res.balance !== undefined) window.dispatchEvent(new CustomEvent('coin-balance-changed', { detail: res.balance }))
      setAiResult({ type: 'video', ...res })
    } catch (e) { setAiError(e.message) }
    finally { setGenerating(false) }
  }

  const handleFrames2Video = async () => {
    if (!startImage || !endImage) return toast('请上传首帧和尾帧图片', 'warning')
    const ok = await confirm('首尾帧视频将消耗 20 徽章，生成失败会自动退回。确认继续？')
    if (!ok) return
    setGenerating(true); resetAiResult()
    try {
      const fd = new FormData(); fd.append('startImage', startImage); fd.append('endImage', endImage)
      fd.append('prompt', prompt ? prompt.trim() : 'smooth cinematic transition'); fd.append('style', style)
      fd.append('frameCount', String(f2vFrameCount)); fd.append('fps', String(f2vFps))
      const res = await apiCall('/api/ai/generate-video-from-frames', { method: 'POST', body: fd })
      if (res.balance !== undefined) window.dispatchEvent(new CustomEvent('coin-balance-changed', { detail: res.balance }))
      setAiResult({ type: 'video', ...res })
    } catch (e) { setAiError(e.message) }
    finally { setGenerating(false) }
  }

  // ── ScriptGen ──
  const handleScriptGenAnalyze = async () => {
    if (!scriptGen.url.trim()) return toast('请输入参考视频链接', 'warning')
    setScriptGenAnalyzing(true); setScriptGenResult(null)
    await new Promise(r => setTimeout(r, 2000))
    const mockScript = [
      { shot: 1, duration: 3, scene: '开场镜头展示主题', dialogue: '欢迎观看AI生成短视频', camera: '中景正面', notes: '自然光' },
      { shot: 2, duration: 5, scene: '主体内容展示', dialogue: '这里是核心内容讲解', camera: '特写', notes: '重点突出' },
      { shot: 3, duration: 4, scene: '对比展示', dialogue: '前后效果对比', camera: '分屏对比', notes: '清晰展示差异' },
      { shot: 4, duration: 5, scene: '细节呈现', dialogue: '每一个细节都精心设计', camera: '侧面中景', notes: '配合图示' },
      { shot: 5, duration: 3, scene: '收尾画面', dialogue: '感谢观看', camera: '正面特写', notes: '温馨结尾' },
    ]
    setScriptGenResult({ title: 'AI生成视频脚本', duration: parseInt(scriptGen.duration), shots: mockScript, source: 'AI分析' })
    setScriptGenAnalyzing(false)
  }

  const handleScriptGenSave = async () => {
    if (!scriptGenResult) return
    try {
      await apiCall('/api/video-projects', { method: 'POST', body: JSON.stringify({
        title: scriptGenResult.title || 'AI生成脚本项目', script: JSON.stringify(scriptGenResult.shots),
        style: scriptGen.style, duration: String(scriptGenResult.duration), backend: 'comfyui'
      })})
      toast('脚本已保存到我的项目！', 'success')
      loadProjects(); setTab('library')
    } catch (e) { toast(e.message, 'error') }
  }

  const copyUrl = (url) => {
    navigator.clipboard.writeText(url).then(() => toast('链接已复制', 'success')).catch(() => {})
  }

  if (!user) return (
    <LoginRequiredPage
      title="请先登录以使用AI视频创作"
      icon={
        <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.455 2.456L21.75 6l-1.036.259a3.375 3.375 0 00-2.455 2.456zM16.894 20.567L16.5 21.75l-.394-1.183a2.25 2.25 0 00-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 001.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 001.423 1.423l1.183.394-1.183.394a2.25 2.25 0 00-1.423 1.423z" />
        </svg>
      }
      onLogin={onLogin}
    />
  )

  return (
    <div>
      {/* Header */}
      <header className="sticky top-0 z-10 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-700 px-4 py-3 flex items-center justify-between">
        <h1 className="text-xl font-bold dark:text-white">🤖 AI 视频创作</h1>
        <button onClick={openCreate} className="bg-blue-500 hover:bg-blue-600 text-white font-bold text-sm rounded-full px-5 py-2 transition-colors">+ 新建项目</button>
      </header>

      {/* ── Tabs ── */}
      <div className="border-b border-gray-200 dark:border-gray-700">
        <div className="flex px-4 overflow-x-auto">
          {[
            { id: 'library', label: '📦 素材库' },
            { id: 'ai-tools', label: '📋 AI病历' },
            { id: 'dicom', label: '🩻 医学影像' },
            { id: 'studio', label: '🎬 创作工坊' },
            { id: 'shares', label: '📤 分享记录' },
          ].map(t => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={`py-3 px-4 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${tab === t.id ? 'border-blue-500 text-blue-600' : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'}`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>


      {/* ════════════════ TAB: 素材库 ════════════════ */}
      {tab === 'library' && (<>
        {window.electronAPI && (
          <div className="flex gap-2 px-4 py-2 border-b border-gray-100 dark:border-gray-800">
            {['cloud', 'local'].map(m => (
              <button key={m} onClick={() => setLibraryMode(m)}
                className={`text-xs px-3 py-1 rounded-full ${libraryMode === m ? 'bg-blue-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-500'}`}>
                {m === 'cloud' ? '☁️ 云端' : '💻 本地'}
              </button>
            ))}
          </div>
        )}
        {libraryMode === 'cloud' ? (<>
          <div className="px-4 py-3 flex gap-4 text-sm text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-800">
            <span>全部 <strong className="text-gray-900 dark:text-white">{projects.length}</strong></span>
            <span>生成中 <strong className="text-yellow-600 dark:text-yellow-400">{projects.filter(p => p.status === 'generating').length}</strong></span>
            <span>已完成 <strong className="text-green-600 dark:text-green-400">{projects.filter(p => p.status === 'completed').length}</strong></span>
          </div>
          {loading ? (<div className="text-center py-12 text-gray-400 dark:text-gray-500">加载中...</div>)
           : projects.length === 0 ? (
            <div className="text-center py-16 text-gray-400 dark:text-gray-500">
              <svg className="w-16 h-16 mx-auto mb-4 text-gray-300 dark:text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5l4.72-4.72a.75.75 0 011.28.53v11.38a.75.75 0 01-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25h-9A2.25 2.25 0 002.25 7.5v9a2.25 2.25 0 002.25 2.25z" />
              </svg>
              <p className="mt-2 text-lg">暂无云端素材</p>
              <button onClick={() => setTab('studio')} className="mt-4 bg-blue-500 hover:bg-blue-600 text-white font-bold text-sm rounded-full px-6 py-2.5">去创作工坊</button>
            </div>
          ) : (
            <div>{projects.map(p => { const st = STATUS_MAP[p.status] || STATUS_MAP.draft
              return (
                <div key={p.id} className="px-4 py-4 border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50/50 dark:hover:bg-gray-800/50 transition-colors">
                  <div className="flex items-start gap-3">
                    <div
                      className={`w-20 h-14 shrink-0 rounded-lg overflow-hidden bg-gray-100 dark:bg-gray-700 flex items-center justify-center relative cursor-pointer group`}
                      onClick={() => {
                        if (p.video_url) setPlayingVideo({ src: p.video_url, poster: p.cover_url || '' })
                        else if (p.cover_url) setPreviewImage({ src: p.cover_url, title: p.title || '图片素材' })
                      }}
                    >
                      {p.cover_url ? (<img src={p.cover_url} alt="" className="w-full h-full object-cover" loading="lazy" decoding="async" />) : p.video_url ? (
                        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-gray-800 to-gray-900">
                          <svg className="w-7 h-7 text-white/80" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
                        </div>
                      ) : (
                        <svg className="w-6 h-6 text-gray-300 dark:text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5l4.72-4.72a.75.75 0 011.28.53v11.38a.75.75 0 01-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25h-9A2.25 2.25 0 002.25 7.5v9a2.25 2.25 0 002.25 2.25z" /></svg>
                      )}
                      {p.video_url && (
                        <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                          <svg className="w-8 h-8 text-white drop-shadow-lg" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
                        </div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-gray-900 dark:text-white truncate">{p.title}</h3>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-full shrink-0 ${st.color}`}>{st.label}</span>
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                        {p.style} · {p.backend}
                        {p.duration > 0 ? ` · ${p.duration}秒` : ''}
                        {p.video_url && !p.cover_url ? ' · 🎬视频' : p.cover_url && !p.video_url ? ' · 🖼️图片' : ''}
                      </p>
                      {p.script && (<p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5 truncate">{p.script.substring(0, 80)}</p>)}
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <button onClick={(e) => handleShare(p.id, e)} className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-purple-50 dark:hover:bg-purple-900/30 text-purple-500 dark:text-purple-400" title="分享">
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M7.217 10.907a2.25 2.25 0 100 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186l9.566-5.314m-9.566 7.5l9.566 5.314m0 0a2.25 2.25 0 103.935 2.186 2.25 2.25 0 00-3.935-2.186zm0-12.814a2.25 2.25 0 103.933-2.185 2.25 2.25 0 00-3.933 2.185z" /></svg>
                      </button>
                      {(p.status === 'completed' || p.cover_url || p.video_url) && (
                        <button onClick={() => handlePublish(p)} className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-green-50 dark:hover:bg-green-900/30 text-green-600 dark:text-green-400" title="发布到动态">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5" /></svg>
                        </button>
                      )}
                      {(p.status === 'draft' || p.status === 'failed') && (
                        <button onClick={() => handleGenerate(p.id)} className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-blue-50 dark:hover:bg-blue-900/30 text-blue-600 dark:text-blue-400" title="生成视频">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M5 3l14 9-14 9V3z" /></svg>
                        </button>
                      )}
                      {p.status !== 'generating' && (<>
                        <button onClick={() => openEdit(p)} className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400" title="编辑">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                        </button>
                        <button onClick={() => handleDelete(p.id)} className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-red-50 dark:hover:bg-red-900/30 text-red-400 dark:text-red-300" title="删除">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                        </button>
                      </>)}
                    </div>
                  </div>
                </div>
              )
            })}</div>
          )}
          {/* Video Player Overlay */}
          {playingVideo && (
            <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={() => setPlayingVideo(null)}>
              <div className="relative max-w-4xl w-full max-h-[90vh]" onClick={e => e.stopPropagation()}>
                <button onClick={() => setPlayingVideo(null)} className="absolute -top-10 right-0 text-white hover:text-gray-300 text-sm font-bold z-10">✕ 关闭</button>
                <video
                  src={playingVideo.src}
                  poster={playingVideo.poster}
                  controls
                  autoPlay
                  playsInline
                  preload="metadata"
                  className="w-full max-h-[85vh] rounded-lg bg-black"
                />
              </div>
            </div>
          )}
        </>) : (<>
          <div className="border-b border-gray-100 px-4 py-3 dark:border-gray-800">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-gray-900 dark:text-white">医学沟通素材</h2>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">CBCT 沟通截图、AI 沟通图和病例说明先保存在这里，再由你决定发帖、私信或外部分享。</p>
              </div>
              <button onClick={loadMaterials} className="rounded-full bg-gray-100 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700">刷新</button>
            </div>
            {materials.length === 0 ? (
              <div className="rounded-xl border border-dashed border-gray-200 px-4 py-5 text-center text-sm text-gray-400 dark:border-gray-800">
                暂无医学素材。可在医学影像页点击“沟通截图”，框选后保存到素材库。
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {materials.slice(0, 6).map(material => (
                  <article key={material.id} className="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-900">
                    <button
                      type="button"
                      onClick={() => {
                        const url = material.file_url || material.thumbnail_url
                        if (!url) return
                        if (String(material.file_type || '').startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(url)) {
                          setPlayingVideo({ src: url, poster: material.thumbnail_url || '' })
                        } else {
                          setPreviewImage({ src: url, title: material.title || '医学沟通素材' })
                        }
                      }}
                      className="block aspect-video w-full bg-gray-100 text-left dark:bg-black"
                    >
                      {material.thumbnail_url || material.file_url ? (
                        <img src={material.thumbnail_url || material.file_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                      ) : (
                        <div className="flex h-full items-center justify-center text-3xl text-gray-300">📎</div>
                      )}
                    </button>
                    <div className="p-3">
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <h3 className="truncate text-sm font-semibold text-gray-900 dark:text-white">{material.title || '医学沟通素材'}</h3>
                          <p className="mt-1 line-clamp-2 text-xs text-gray-500 dark:text-gray-400">{material.description || '已保存到云端素材库，等待用户确认后再分享。'}</p>
                        </div>
                        <span className="rounded-full bg-cyan-50 px-2 py-0.5 text-[10px] text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300">
                          {material.type === 'screenshot' ? '截图' : material.type}
                        </span>
                      </div>
                      <div className="mt-3 flex items-center justify-end gap-1.5">
                        <button type="button" onClick={() => handlePublishMaterial(material)} className="rounded-full bg-green-50 px-3 py-1.5 text-xs font-medium text-green-600 hover:bg-green-100 dark:bg-green-950/40 dark:text-green-300" title="发帖">发帖</button>
                        <button type="button" onClick={() => handleShareMaterial(material)} className="rounded-full bg-purple-50 px-3 py-1.5 text-xs font-medium text-purple-600 hover:bg-purple-100 dark:bg-purple-950/40 dark:text-purple-300">分享</button>
                        <button type="button" onClick={() => handleDeleteMaterial(material.id)} className="rounded-full bg-red-50 px-3 py-1.5 text-xs font-medium text-red-500 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-300">删除</button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
          <LocalCaseLibrary apiCall={apiCall} toast={toast} confirm={confirm} onOpenDicom={onOpenDicom} />
        </>)}
      </>)}

      {previewImage && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={() => setPreviewImage(null)}>
          <div className="relative max-w-5xl w-full max-h-[90vh]" onClick={e => e.stopPropagation()}>
            <button onClick={() => setPreviewImage(null)} className="absolute -top-10 right-0 text-white hover:text-gray-300 text-sm font-bold z-10">✕ 关闭</button>
            <img src={previewImage.src} alt={previewImage.title || '图片素材'} className="mx-auto max-h-[85vh] rounded-lg object-contain" />
          </div>
        </div>
      )}

      {/* ════════════════ TAB: 医学影像 ════════════════ */}
      {tab === 'dicom' && (
        <div className="p-4">
          <div className="rounded-lg border border-gray-200 dark:border-gray-800 overflow-hidden">
            <div className="p-5 border-b border-gray-100 dark:border-gray-800">
              <h2 className="text-base font-bold text-gray-900 dark:text-white">桌面 CBCT / DICOM 医学影像工作站</h2>
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400 leading-relaxed">
                原始影像仅在桌面客户端本地处理。支持切片查看、专业 MPR、内部观察 3D、全景视图与神经管标记；需要协作时，仅上传脱敏后的轻量病例素材。
              </p>
            </div>
            <div className="p-5 flex flex-wrap items-center justify-between gap-4 bg-gray-50 dark:bg-gray-900/50">
              <p className="text-xs text-gray-400">原始 DICOM 不上传云端</p>
              <button onClick={onOpenDicom} className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-5 py-2 rounded-full transition-colors">
                打开影像工作站
              </button>
            </div>
            <div className="px-5 pb-5 bg-gray-50 dark:bg-gray-900/50">
              <div className="rounded-lg border border-blue-200 bg-blue-50 dark:border-blue-900 dark:bg-blue-950/30 px-4 py-4">
                <p className="text-sm font-bold text-blue-900 dark:text-blue-100">还没有安装桌面客户端？</p>
                <p className="mt-2 text-xs leading-relaxed text-blue-700 dark:text-blue-200">
                  浏览器端只保留入口提示，不接收 CBCT / DICOM 原始文件。请下载 HHOYU Dental Imaging Client，在本机完成解析、MPR、3D 查看、全景/植入和沟通截图。
                </p>
                <a
                  href="/downloads/HHOYU-Dental-Imaging-win-x64.exe"
                  download
                  className="mt-4 inline-flex h-10 items-center rounded-full bg-blue-600 px-4 text-xs font-bold text-white transition-colors hover:bg-blue-700"
                >
                  下载 Windows 桌面客户端 Beta
                </a>
                <p className="mt-3 text-xs leading-relaxed text-blue-700 dark:text-blue-200">
                  当前为 Windows 测试版。首次安装可能显示“未知发布者”提示，请仅从 HHOYU 官网下载。
                </p>
                <p className="mt-3 text-xs text-blue-700 dark:text-blue-200">仅用于辅助展示与交流，不替代医生诊断。</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ════════════════ TAB: AI 工具 ════════════════ */}
      {tab === 'ai-tools' && (
        <div className="p-4 space-y-4">
          <div className="rounded-lg border border-blue-100 dark:border-blue-900/50 bg-gradient-to-br from-blue-50 to-purple-50 dark:from-blue-950/20 dark:to-purple-950/20 overflow-hidden">
            <div className="p-5 border-b border-blue-100 dark:border-blue-900/50">
              <h2 className="text-base font-bold text-gray-900 dark:text-white">📋 AI 电子病历助手</h2>
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400 leading-relaxed">
                文字/语音输入 → AI 生成结构化病历草稿 → 医生审核修改 → 保存/导出<br />
                也支持 🔖 病例整理（自动标题、摘要、分类、阶段、标签）
              </p>
            </div>
            <div className="p-5 flex flex-wrap items-center justify-between gap-4 bg-white/50 dark:bg-gray-950/30">
              <p className="text-xs text-amber-600">⚠️ AI辅助生成，仅供医生参考</p>
              <a href="/medical-records/ai" className="inline-block bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-5 py-2 rounded-full transition-colors">
                打开 AI 工具
              </a>
            </div>
          </div>
        </div>
      )}


      {/* ════════════════ TAB: 创作工坊 (AI 4 modes) ════════════════ */}
      {tab === 'studio' && (
        <div className="flex flex-col lg:flex-row gap-4 p-4 max-w-6xl mx-auto min-h-0">
          {/* ── LEFT: Config Panel ── */}
          <div className="lg:w-80 xl:w-96 shrink-0 space-y-3">
            {/* ComfyUI 红绿灯 */}
            <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 px-4 py-3">
              <div className="flex items-center gap-3">
                {healthLoading && !comfyHealth ? (
                  <span className="text-xs text-gray-400">检测中...</span>
                ) : comfyHealth ? (
                  <>
                    <div className="flex items-center gap-1.5" title={comfyHealth.reachable ? '端点可达' : '无法连接'}>
                      <span className={`w-2.5 h-2.5 rounded-full ${comfyHealth.reachable ? 'bg-green-500 shadow-[0_0_6px_rgba(34,197,94,0.6)]' : 'bg-red-500'}`} />
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">端点</span>
                    </div>
                    <div className="flex items-center gap-1.5" title={comfyHealth.running ? '服务运行中' : '服务未启动'}>
                      <span className={`w-2.5 h-2.5 rounded-full ${comfyHealth.running ? 'bg-green-500 shadow-[0_0_6px_rgba(34,197,94,0.6)]' : comfyHealth.reachable ? 'bg-yellow-500' : 'bg-red-500'}`} />
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">服务</span>
                    </div>
                    <div className="flex items-center gap-1.5" title={comfyHealth.modelReady ? `模型: ${(comfyHealth.models || []).join(', ')}` : '模型未加载'}>
                      <span className={`w-2.5 h-2.5 rounded-full ${comfyHealth.modelReady ? 'bg-green-500 shadow-[0_0_6px_rgba(34,197,94,0.6)]' : comfyHealth.running ? 'bg-yellow-500' : 'bg-red-500'}`} />
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">模型</span>
                    </div>
                    <span className="text-[10px] text-gray-400 ml-auto">
                      {comfyHealth.reachable && comfyHealth.running && comfyHealth.modelReady ? 'ComfyUI 就绪' :
                       !comfyHealth.reachable ? '离线' : '启动中...'}
                    </span>
                  </>
                ) : (
                  <span className="text-xs text-gray-400">--</span>
                )}
              </div>
            </div>

            <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 shadow-sm">
              {/* AI Mode Selector — clean 2×2 */}
              <label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-2 uppercase tracking-wide">创作模式</label>
              <div className="grid grid-cols-2 gap-2 mb-4">
                {AI_MODES.map(m => (
                  <button key={m.id} onClick={() => { setAiMode(m.id); resetAiResult() }}
                    className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border-2 transition-all text-left ${
                      aiMode === m.id ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20 shadow-sm' : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'}`}>
                    <span className="text-lg shrink-0">{m.label.slice(0, 2)}</span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold dark:text-white leading-tight truncate">{m.label.slice(2)}</div>
                      <div className="text-[10px] text-gray-500 dark:text-gray-400 leading-tight hidden sm:block">{m.desc}</div>
                    </div>
                  </button>
                ))}
              </div>

              {/* Prompt — full width */}
              <label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1.5">创作描述</label>
              <textarea value={prompt} onChange={e => setPrompt(e.target.value)}
                placeholder={aiMode === 'txt2img' ? '描述你想要生成的图片...' : aiMode === 'txt2video' ? '描述视频内容...' : '描述你想要的变换效果...'}
                rows={3} className="w-full px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500 resize-none" />

              {/* Engine + Style — equal-width grid */}
              <div className="grid grid-cols-2 gap-2.5 mt-3 mb-3">
                <div>
                  <label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1">生成引擎</label>
                  <select value={engine} onChange={e => setEngine(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500">
                    {ENGINE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1">画面风格</label>
                  <select value={style} onChange={e => setStyle(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500">
                    {STYLE_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              </div>

              {/* Mode-specific params */}
              {aiMode === 'txt2img' && (
                <div className="flex gap-2 mb-3">
                  <div className="flex-1"><label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1">宽度</label>
                    <select value={imgWidth} onChange={e => setImgWidth(Number(e.target.value))} className="w-full px-2 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-xs outline-none">
                      <option value={512}>512</option><option value={768}>768</option><option value={1024}>1024</option></select></div>
                  <div className="flex-1"><label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1">高度</label>
                    <select value={imgHeight} onChange={e => setImgHeight(Number(e.target.value))} className="w-full px-2 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-xs outline-none">
                      <option value={512}>512</option><option value={768}>768</option><option value={1024}>1024</option></select></div>
                  <div className="flex-1"><label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1">步数</label>
                    <select value={imgSteps} onChange={e => setImgSteps(Number(e.target.value))} className="w-full px-2 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-xs outline-none">
                      <option value={15}>15</option><option value={20}>20</option><option value={30}>30</option></select></div>
                </div>
              )}
              {aiMode === 'txt2video' && (
                <div className="flex gap-2 mb-3">
                  <div className="flex-1"><label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1">时长</label>
                    <select value={frameCount} onChange={e => setFrameCount(Number(e.target.value))} className="w-full px-2 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-xs outline-none">
                      <option value={49}>6秒 (49帧)</option><option value={73}>9秒 (73帧)</option><option value={97}>12秒 (97帧)</option><option value={121}>15秒 (121帧)</option><option value={145}>18秒 (145帧)</option></select></div>
                  <div className="flex-1"><label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1">帧率</label>
                    <select value={fps} onChange={e => setFps(Number(e.target.value))} className="w-full px-2 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-xs outline-none" disabled>
                      <option value={8}>8 fps (固定)</option></select></div>
                </div>
              )}
              {aiMode === 'img2img' && (
                <>
                  <div className="mb-3">
                    <div onClick={() => sourceFileRef.current?.click()}
                      className="border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-xl p-4 text-center cursor-pointer hover:border-blue-400 transition-colors">
                      {sourcePreview ? <img src={sourcePreview} alt="" className="max-h-32 mx-auto rounded-lg" /> : (
                        <div className="text-gray-400 dark:text-gray-500"><svg className="w-8 h-8 mx-auto mb-1" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" /></svg><p className="text-xs">点击上传源图片</p></div>)}
                    </div>
                    <input ref={sourceFileRef} type="file" accept="image/*" className="hidden" onChange={e => handleImageSelect(e.target.files[0], setSourceImage, setSourcePreview)} />
                  </div>
                  <div className="mb-3">
                    <label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1">变换强度: {denoise.toFixed(2)}</label>
                    <input type="range" min="0.1" max="0.95" step="0.05" value={denoise} onChange={e => setDenoise(parseFloat(e.target.value))} className="w-full accent-blue-500" />
                    <div className="flex justify-between text-[10px] text-gray-400"><span>保留原图</span><span>大幅变换</span></div>
                  </div>
                </>
              )}
              {aiMode === 'frames2video' && (
                <>
                  <div className="grid grid-cols-2 gap-3 mb-3">
                    <div><label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1">首帧</label>
                      <div onClick={() => document.getElementById('sfInput')?.click()} className="border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-xl p-3 text-center cursor-pointer hover:border-blue-400 transition-colors min-h-[80px] flex items-center justify-center">
                        {startPreview ? <img src={startPreview} alt="" className="max-h-16 mx-auto rounded-lg" /> : <div className="text-gray-400 dark:text-gray-500"><svg className="w-5 h-5 mx-auto" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" /></svg></div>}
                      </div>
                      <input id="sfInput" type="file" accept="image/*" className="hidden" onChange={e => handleImageSelect(e.target.files[0], setStartImage, setStartPreview)} />
                    </div>
                    <div><label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1">尾帧</label>
                      <div onClick={() => document.getElementById('efInput')?.click()} className="border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-xl p-3 text-center cursor-pointer hover:border-blue-400 transition-colors min-h-[80px] flex items-center justify-center">
                        {endPreview ? <img src={endPreview} alt="" className="max-h-16 mx-auto rounded-lg" /> : <div className="text-gray-400 dark:text-gray-500"><svg className="w-5 h-5 mx-auto" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" /></svg></div>}
                      </div>
                      <input id="efInput" type="file" accept="image/*" className="hidden" onChange={e => handleImageSelect(e.target.files[0], setEndImage, setEndPreview)} />
                    </div>
                  </div>
                  <div className="flex gap-2 mb-3">
                    <div className="flex-1"><label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1">帧数</label>
                      <select value={f2vFrameCount} onChange={e => setF2vFrameCount(Number(e.target.value))} className="w-full px-2 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-xs outline-none">
                        <option value={4}>4帧</option><option value={8}>8帧</option><option value={12}>12帧</option></select></div>
                    <div className="flex-1"><label className="text-[11px] text-gray-500 dark:text-gray-400 font-medium block mb-1">帧率</label>
                      <select value={f2vFps} onChange={e => setF2vFps(Number(e.target.value))} className="w-full px-2 py-2 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-xs outline-none">
                        <option value={4}>4 fps</option><option value={8}>8 fps</option><option value={12}>12 fps</option></select></div>
                  </div>
                </>
              )}

              {/* Generate button */}
              <button
                onClick={
                  aiMode === 'txt2img' ? handleTxt2Img :
                  aiMode === 'txt2video' ? handleTxt2Video :
                  aiMode === 'img2img' ? handleImg2Img : handleFrames2Video
                }
                disabled={generating}
                className={`w-full py-3 rounded-xl font-bold text-sm text-white transition-all disabled:opacity-50 ${
                  aiMode === 'txt2img' ? 'bg-gradient-to-r from-blue-500 to-purple-500 hover:from-blue-600 hover:to-purple-600' :
                  aiMode === 'txt2video' ? 'bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600' :
                  aiMode === 'img2img' ? 'bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600' :
                  'bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600'
                }`}>
                {generating ? '⏳ AI 正在创作中...' :
                  aiMode === 'txt2img' ? '🎨 生成图片 · 10 徽章' :
                  aiMode === 'txt2video' ? '🎬 生成视频 · 20 徽章' :
                  aiMode === 'img2img' ? '🔄 开始变换 · 10 徽章' :
                  '🎞️ 生成过渡视频 · 20 徽章'}
              </button>
              {generating && (
                <div className="mt-3"><div className="h-2 bg-gray-200 dark:bg-gray-600 rounded-full overflow-hidden"><div className="h-full bg-gradient-to-r from-blue-500 to-purple-500 animate-pulse rounded-full" style={{width:'60%'}} /></div>
                  <p className="text-center text-xs text-gray-400 dark:text-gray-500 mt-2">AI 正在创作中...</p></div>
              )}
            </div>
          </div>

          {/* ── RIGHT: Preview Panel ── */}
          <div className="flex-1 min-w-0">
            {aiError && (
              <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-2xl p-5 text-red-600 dark:text-red-400 text-sm">
                <div className="flex items-start gap-2">
                  <span className="text-lg shrink-0">❌</span>
                  <div>
                    <p className="font-bold mb-1">生成失败</p>
                    <p className="text-sm">{aiError}</p>
                  </div>
                </div>
              </div>
            )}

            {aiResult && (
              <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
                <div className="p-5 border-b border-gray-100 dark:border-gray-700">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-sm dark:text-white">生成结果</h3>
                    <div className="flex gap-1.5">
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300">{aiResult.provider || engine}</span>
                      {aiSaved && <span className="text-[10px] px-2 py-0.5 rounded-full bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-400">已保存</span>}
                      {aiResult.isPoster && <span className="text-[10px] px-2 py-0.5 rounded-full bg-yellow-100 dark:bg-yellow-900/40 text-yellow-700 dark:text-yellow-300">{aiResult.note}</span>}
                    </div>
                  </div>
                </div>
                {aiResult.type === 'image' && aiResult.url && (
                  <div className="bg-gray-50 dark:bg-gray-900">
                    <img src={aiResult.url} alt="" className="w-full h-auto" />
                    <div className="p-4 flex gap-2">
                      <a href={aiResult.url} target="_blank" rel="noreferrer" className="flex-1 py-2.5 text-center text-sm bg-blue-500 hover:bg-blue-600 text-white font-bold rounded-full transition-colors">🔍 查看大图</a>
                      <button onClick={() => copyUrl(aiResult.url)} className="py-2.5 px-4 text-sm border border-gray-300 dark:border-gray-600 dark:text-gray-300 rounded-full hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">📋 复制链接</button>
                    </div>
                  </div>
                )}
                {aiResult.type === 'video' && aiResult.url && (
                  <div className="bg-gray-50 dark:bg-gray-900">
                    {aiResult.isPoster ? <img src={aiResult.url} alt="" className="w-full h-auto" />
                      : <video src={aiResult.url} controls className="w-full" />}
                    <div className="p-4 flex gap-2">
                      <a href={aiResult.url} target="_blank" rel="noreferrer" className="flex-1 py-2.5 text-center text-sm bg-purple-500 hover:bg-purple-600 text-white font-bold rounded-full transition-colors">🎬 播放</a>
                      <button onClick={() => copyUrl(aiResult.url)} className="py-2.5 px-4 text-sm border border-gray-300 dark:border-gray-600 dark:text-gray-300 rounded-full hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">📋 复制链接</button>
                    </div>
                  </div>
                )}
                <div className="p-4 space-y-2">
                  <button onClick={handleSaveToProject} disabled={aiSaved}
                    className={`w-full py-3 rounded-full font-bold text-sm transition-all ${
                      aiSaved ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 cursor-default'
                              : 'bg-gradient-to-r from-green-500 to-emerald-500 hover:from-green-600 hover:to-emerald-600 text-white shadow-sm'}`}>
                    {aiSaved ? '✅ 已保存到我的项目' : '💾 保存到我的项目'}
                  </button>
                  {aiSaved && (
                    <button onClick={() => { setTab('library'); loadProjects() }}
                      className="w-full py-2 text-sm text-blue-600 dark:text-blue-400 hover:underline font-medium">
                      📁 查看我的项目 →
                    </button>
                  )}
                </div>
              </div>
            )}

            {!aiResult && !generating && !aiError && (
              <div className="bg-white dark:bg-gray-800 rounded-2xl border-2 border-dashed border-gray-300 dark:border-gray-600 flex flex-col items-center justify-center text-center"
                style={{minHeight: '360px'}}>
                <div className="w-16 h-16 rounded-full bg-gray-100 dark:bg-gray-700 flex items-center justify-center mb-4">
                  <svg className="w-8 h-8 text-gray-400 dark:text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909M3.75 21h16.5A2.25 2.25 0 0022.5 18.75V5.25A2.25 2.25 0 0020.25 3H3.75A2.25 2.25 0 001.5 5.25v13.5A2.25 2.25 0 003.75 21z" />
                  </svg>
                </div>
                <h3 className="text-base font-bold text-gray-400 dark:text-gray-500 mb-1">预览区域</h3>
                <p className="text-sm text-gray-400 dark:text-gray-500 max-w-xs">在左侧配置创作参数，点击生成按钮开始 AI 创作</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ════════════════ TAB: 分享记录 ════════════════ */}
      {tab === 'shares' && (
        <div className="p-4">
          {sharesLoading ? (
            <div className="text-center py-12 text-gray-400">加载中...</div>
          ) : shares.length === 0 ? (
            <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-8 text-center text-gray-400 dark:text-gray-500">
              <svg className="w-16 h-16 mx-auto mb-4 text-gray-300 dark:text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M7.217 10.907a2.25 2.25 0 100 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186l9.566-5.314m-9.566 7.5l9.566 5.314m0 0a2.25 2.25 0 103.935 2.186 2.25 2.25 0 00-3.935-2.186zm0-12.814a2.25 2.25 0 103.933-2.185 2.25 2.25 0 00-3.933 2.185z" />
              </svg>
              <p className="text-lg">暂无分享记录</p>
              <p className="mt-1 text-sm">在「我的项目」中点击分享按钮，即可保存到这里</p>
            </div>
          ) : (
            <div className="space-y-2">
              {shares.map(s => (
                <div key={s.id} className="flex items-center gap-3 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-3">
                  <div className="w-14 h-10 shrink-0 rounded-lg overflow-hidden bg-gray-100 dark:bg-gray-700 flex items-center justify-center">
                    {s.cover_url ? <img src={s.cover_url} alt="" className="w-full h-full object-cover" /> : (
                      <svg className="w-4 h-4 text-gray-300 dark:text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5l4.72-4.72a.75.75 0 011.28.53v11.38a.75.75 0 01-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25h-9A2.25 2.25 0 002.25 7.5v9a2.25 2.25 0 002.25 2.25z" /></svg>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-gray-900 dark:text-white truncate">{s.title}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">{s.style} · {s.duration}秒</p>
                  </div>
                  <span className="text-[10px] text-gray-400">{new Date(s.shared_at).toLocaleDateString()}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Create/Edit Project Modal ── */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-[5vh]" onClick={e => { if (e.target === e.currentTarget) setShowModal(false) }}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
          <div className="relative bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-lg p-6 max-h-[85vh] overflow-y-auto animate-fadeIn">
            <button onClick={() => setShowModal(false)} className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400">✕</button>
            <h2 className="text-xl font-bold dark:text-white mb-4">{editingId ? '编辑项目' : '新建项目'}</h2>
            <div className="space-y-3">
              <div><label className="text-xs text-gray-500 dark:text-gray-400 font-medium block mb-1">标题 *</label>
                <input value={form.title} onChange={e => setForm(p => ({...p, title: e.target.value}))} placeholder="如：种植牙科普30秒" className="w-full px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" /></div>
              <div><label className="text-xs text-gray-500 dark:text-gray-400 font-medium block mb-1">脚本 / 提示词</label>
                <textarea value={form.script} onChange={e => setForm(p => ({...p, script: e.target.value}))} placeholder="描述你的视频内容..." rows={4} className="w-full px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500 resize-y" /></div>
              <div className="flex gap-2">
                <div className="flex-1"><label className="text-xs text-gray-500 dark:text-gray-400 font-medium block mb-1">风格</label>
                  <select value={form.style} onChange={e => setForm(p => ({...p, style: e.target.value}))} className="w-full px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none">{STYLE_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}</select></div>
                <div className="w-28"><label className="text-xs text-gray-500 dark:text-gray-400 font-medium block mb-1">时长(秒)</label>
                  <select value={form.duration} onChange={e => setForm(p => ({...p, duration: e.target.value}))} className="w-full px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none"><option value="15">15</option><option value="30">30</option><option value="60">60</option><option value="90">90</option></select></div>
              </div>
              <div><label className="text-xs text-gray-500 dark:text-gray-400 font-medium block mb-1">生成引擎</label>
                <select value={form.backend} onChange={e => setForm(p => ({...p, backend: e.target.value}))} className="w-full px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none">{ENGINE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
              <div className="flex gap-2 pt-2">
                <button onClick={() => setShowModal(false)} className="flex-1 py-2.5 border border-gray-300 dark:border-gray-600 dark:text-gray-300 rounded-full font-bold text-sm hover:bg-gray-50 dark:hover:bg-gray-700">取消</button>
                <button onClick={handleSave} disabled={saving} className="flex-1 py-2.5 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 text-white font-bold rounded-full text-sm">{saving ? '保存中...' : editingId ? '保存' : '创建'}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
