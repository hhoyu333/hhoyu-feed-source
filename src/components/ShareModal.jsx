import { useState, useEffect } from 'react'
import { useToast } from '../context/ToastContext.jsx'

// ── Desktop share guide ──
// On the desktop app the system cannot post directly into WeChat / Douyin, so we
// reuse the MATURE web share: this popup explains the flow and opens the matching
// www.hhoyu.com card page in the default browser, where the user taps the card's
// share button. Triggered by `hhoyu:show-share` (dispatched from utils/share.js).

const DEFAULT_TITLE = 'HHOYU 火羽｜牙科 AI 工作流平台'

async function copyText(value) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(value); return true }
  } catch { /* fall through */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = value; ta.style.position = 'fixed'; ta.style.opacity = '0'
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove()
    return true
  } catch { return false }
}

async function openUrl(target) {
  const api = window.electronAPI?.app?.openExternal
  try { if (api) { await api(target); return } } catch { /* fall through */ }
  window.open(target, '_blank', 'noopener')
}

export default function ShareModal() {
  const { toast } = useToast()
  const [data, setData] = useState(null)

  useEffect(() => {
    const handler = (e) => {
      window.__hhoyu_share_handled__ = true
      setData(e.detail || {})
    }
    window.addEventListener('hhoyu:show-share', handler)
    return () => window.removeEventListener('hhoyu:show-share', handler)
  }, [])

  if (!data) return null

  const { title, text, url, publicUrl, fileUrl } = data
  const webUrl = publicUrl || url || 'https://www.hhoyu.com'
  const fullText = [title || DEFAULT_TITLE, text, webUrl].filter(Boolean).join('\n')
  const close = () => setData(null)

  const openWeb = async () => {
    await copyText(fullText)
    // Deep-link straight to share so the web card surfaces the share immediately.
    const target = webUrl + (webUrl.includes('?') ? '&' : '?') + 'action=share'
    await openUrl(target)
    toast('已在浏览器打开网页卡片，按提示一键分享', 'success')
    close()
  }
  const copyAll = async () => {
    const ok = await copyText(fullText)
    toast(ok ? '文案 + 链接已复制' : '复制失败', ok ? 'success' : 'error')
  }
  const copyLink = async () => {
    const ok = await copyText(webUrl)
    toast(ok ? '链接已复制' : '复制失败', ok ? 'success' : 'error')
  }

  const channels = [
    { label: '微信', icon: '💬' },
    { label: '朋友圈', icon: '🌈' },
    { label: '小红书', icon: '📕' },
    { label: '抖音', icon: '🎵' },
    { label: '微博', icon: '🔴' },
  ]

  const steps = [
    '点下方「打开网页卡片」，用默认浏览器打开这条内容在 www.hhoyu.com 的卡片页。',
    '在网页卡片底部点「分享」按钮，调起系统分享面板。',
    '选择微信 / 朋友圈 / 小红书 / 抖音 等完成分享（文案和链接已自动复制，可直接粘贴）。',
  ]

  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/50 sm:items-center" onClick={close}>
      <div
        className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-2xl animate-fadeIn dark:bg-gray-900 sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-bold text-gray-900 dark:text-white">分享到外部平台</h3>
          <button onClick={close} className="rounded-full p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800" aria-label="关闭">
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {(fileUrl || title) && (
          <div className="mb-4 flex items-center gap-3 rounded-xl bg-gray-50 p-3 dark:bg-gray-800/60">
            {fileUrl ? (
              <img src={fileUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
            ) : (
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-gray-200 text-xl dark:bg-gray-700">📄</div>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-gray-900 dark:text-white">{title || DEFAULT_TITLE}</p>
              <p className="truncate text-xs text-gray-500 dark:text-gray-400">{text || webUrl}</p>
            </div>
          </div>
        )}

        <div className="mb-4 rounded-xl border border-blue-100 bg-blue-50/60 p-3 dark:border-blue-900/40 dark:bg-blue-950/30">
          <p className="mb-2 text-xs font-medium text-blue-700 dark:text-blue-300">桌面端分享说明</p>
          <ol className="space-y-1.5">
            {steps.map((s, i) => (
              <li key={i} className="flex gap-2 text-xs text-gray-600 dark:text-gray-300">
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[10px] font-bold text-white">{i + 1}</span>
                <span>{s}</span>
              </li>
            ))}
          </ol>
          <div className="mt-3 flex items-center gap-3 border-t border-blue-100 pt-2 dark:border-blue-900/40">
            <span className="text-[11px] text-gray-400 dark:text-gray-500">可分享到</span>
            {channels.map((c) => (
              <span key={c.label} className="flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400">
                <span className="text-base">{c.icon}</span>{c.label}
              </span>
            ))}
          </div>
        </div>

        <button onClick={openWeb} className="mb-2 w-full rounded-xl bg-blue-600 px-3 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700">
          打开网页卡片去分享
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={copyAll} className="rounded-xl border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800">复制文案+链接</button>
          <button onClick={copyLink} className="rounded-xl border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800">仅复制链接</button>
        </div>

        <p className="mt-3 text-center text-[11px] text-gray-400 dark:text-gray-500">
          桌面端无法直接发布到微信/抖音，统一用网页卡片的成熟分享，体验与网页一致。
        </p>
      </div>
    </div>
  )
}
