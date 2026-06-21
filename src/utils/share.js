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

  // ── Electron / Desktop fallback: show share modal ──
  if (capabilities.isElectron) {
    // Set a flag before dispatch so the modal listener can check/cancel
    const shareFlagKey = '__hhoyu_share_handled__'
    window[shareFlagKey] = false

    window.dispatchEvent(
      new CustomEvent('hhoyu:show-share', {
        detail: { title, text, url: shareUrl, fileUrl, fileName },
      })
    )

    if (window[shareFlagKey]) {
      // Modal was displayed and is handling the UX
      await new Promise((resolve) => setTimeout(resolve, 50))
      return { method: 'share-modal', capabilities }
    }

    // Fallback when ShareModal not mounted
    await copyShareText(completeShareText(title, text, shareUrl))
    if (capabilities.isElectron && window.electronAPI?.app?.openExternal) {
      await window.electronAPI.app.openExternal(shareUrl)
      return { method: 'electron-browser', capabilities }
    }
    return { method: 'clipboard', capabilities }
  }

  await copyShareText(completeShareText(title, text, shareUrl))
  return { method: 'clipboard', capabilities }
}
export function shareResultMessage(method) {
  if (method === 'electron-browser') {
    return '已复制完整分享文案并在系统浏览器打开内容，可继续分享到微信或小红书'
  }
  if (method === 'clipboard') {
    return '已复制标题、说明和正式链接，可粘贴到微信朋友圈或小红书'
  }
  return ''
}
