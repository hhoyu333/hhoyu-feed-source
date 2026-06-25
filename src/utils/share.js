// ⚠ SHARE PIPELINE — DO NOT BREAK. Read .hoyu-skills/share-pipeline.md +
// docs/SHARE_PIPELINE_2026-06-25.md before editing. Invariants: shared URL must
// stay clean (no ?action=share — toPublicShareUrl strips it); ?action=share is
// navigation-only; ActionBar must route through shareHhoyuContent.
const DEFAULT_TITLE = 'HHOYU 火羽｜牙科 AI 工作流平台'
const DEFAULT_TEXT = '来自 HHOYU 火羽的牙科内容与医患沟通素材。'

function absoluteShareUrl(value) {
  if (!value) return window.location.href
  if (/^https?:\/\//i.test(value)) return value
  return new URL(value, window.location.origin).href
}

function completeShareText(title, text, url) {
  return [title || DEFAULT_TITLE, text || DEFAULT_TEXT, url].filter(Boolean).join('\n')
}

// Public web origin (the desktop app's backend is www.hhoyu.com). Used to hand
// desktop shares off to the real web card where the mature share button lives.
const PUBLIC_WEB_BASE = 'https://www.hhoyu.com'
function toPublicShareUrl(value) {
  try {
    const u = new URL(value)
    // Strip the transient deep-link param so it never leaks into the canonical
    // URL that gets copied/shared — WeChat / Xiaohongshu would otherwise scrape a
    // dirty URL and may render a blank or "suspicious" card. action=share is only
    // appended at navigation time (opening the browser), never in the shared link.
    u.searchParams.delete('action')
    const origin = u.hostname.endsWith('hhoyu.com') ? u.origin : PUBLIC_WEB_BASE
    const query = u.searchParams.toString()
    return origin + u.pathname + (query ? '?' + query : '') + u.hash
  } catch {
    return PUBLIC_WEB_BASE
  }
}

async function copyShareText(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value)
    return
  }

  const textarea = document.createElement('textarea')
  textarea.value = value
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  document.execCommand('copy')
  textarea.remove()
}

async function createShareFile(fileUrl, fileName) {
  const response = await fetch(absoluteShareUrl(fileUrl), { credentials: 'include' })
  if (!response.ok) throw new Error(`无法读取分享文件 (${response.status})`)
  const blob = await response.blob()
  return new File([blob], fileName || 'hhoyu-share.png', {
    type: blob.type || 'application/octet-stream',
  })
}

export function getShareCapabilities() {
  return {
    isSecureContext: window.isSecureContext,
    isElectron: Boolean(window.electronAPI),
    hasWebShare: window.isSecureContext && typeof navigator.share === 'function',
    hasFileShare: window.isSecureContext
      && typeof navigator.share === 'function'
      && typeof navigator.canShare === 'function',
  }
}

export async function shareHhoyuContent({
  title = DEFAULT_TITLE,
  text = DEFAULT_TEXT,
  url,
  fileUrl,
  fileName,
}) {
  const shareUrl = absoluteShareUrl(url || fileUrl || window.location.href)
  const capabilities = getShareCapabilities()

  if (capabilities.hasWebShare) {
    if (fileUrl && capabilities.hasFileShare) {
      try {
        const file = await createShareFile(fileUrl, fileName)
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ title, text, url: shareUrl, files: [file] })
          return { method: 'web-share-file', capabilities }
        }
      } catch (error) {
        if (error?.name === 'AbortError') throw error
      }
    }

    await navigator.share({ title, text, url: shareUrl })
    return { method: 'web-share', capabilities }
  }

  // ── Electron / Desktop: show the guide popup, then hand off to the mature
  // web share (the popup opens the public www.hhoyu.com card in the browser). ──
  if (capabilities.isElectron) {
    const publicUrl = toPublicShareUrl(shareUrl)
    await copyShareText(completeShareText(title, text, publicUrl))

    const shareFlagKey = '__hhoyu_share_handled__'
    window[shareFlagKey] = false
    window.dispatchEvent(
      new CustomEvent('hhoyu:show-share', {
        detail: { title, text, url: shareUrl, publicUrl, fileUrl, fileName },
      })
    )
    if (window[shareFlagKey]) {
      return { method: 'share-modal', capabilities }
    }

    if (window.electronAPI?.app?.openExternal) {
      const deepLink = publicUrl + (publicUrl.includes('?') ? '&' : '?') + 'action=share'
      await window.electronAPI.app.openExternal(deepLink)
      return { method: 'electron-web', capabilities }
    }
    return { method: 'clipboard', capabilities }
  }

  await copyShareText(completeShareText(title, text, shareUrl))
  return { method: 'clipboard', capabilities }
}
export function shareResultMessage(method) {
  if (method === 'electron-web') {
    return '已复制文案并在浏览器打开网页卡片，可用网页的分享发到微信、朋友圈、小红书或抖音'
  }
  if (method === 'electron-browser') {
    return '已复制完整分享文案并在系统浏览器打开内容，可继续分享到微信或小红书'
  }
  if (method === 'clipboard') {
    return '已复制标题、说明和正式链接，可粘贴到微信朋友圈或小红书'
  }
  return ''
}
