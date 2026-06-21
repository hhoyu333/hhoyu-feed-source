export function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  // Fallback for non-HTTPS environments
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

export function formatTimeAgo(date) {
  const now = Date.now()
  const diff = now - date
  const seconds = Math.floor(diff / 1000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)

  if (seconds < 5) return 'just now'
  if (seconds < 60) return `${seconds}s`
  if (minutes < 60) return `${minutes}m`
  if (hours < 24) return `${hours}h`
  if (days < 7) return `${days}d`
  return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export function getAvatarColor(name) {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (name.charCodeAt(i) + ((hash << 5) - hash)) >>> 0
  }
  const h = hash % 360
  return `hsl(${h}, 65%, 55%)`
}

export function getInitials(name) {
  return name
    .split(' ')
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
}

export function parseHashtags(text) {
  const parts = []
  const regex = /#(\w[\w\u4e00-\u9fff]*)/g
  let lastIndex = 0
  let match
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: text.slice(lastIndex, match.index), isHashtag: false })
    }
    parts.push({ text: match[0], isHashtag: true, hashtag: match[0] })
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < text.length) {
    parts.push({ text: text.slice(lastIndex), isHashtag: false })
  }
  return parts.length > 0 ? parts : [{ text, isHashtag: false }]
}

export function extractHashtags(text) {
  const regex = /#(\w[\w\u4e00-\u9fff]*)/g
  const tags = []
  let match
  while ((match = regex.exec(text)) !== null) {
    tags.push(match[1])
  }
  return tags
}

// Default hashtag suggestions (used as fallback when no admin-managed tags exist)
export const FEED_HASHTAGS = [
  '#求职招聘', '#口腔行业', '#口腔科普', '#种植牙',
  '#正畸', '#诊所运营', '#患者故事', '#牙科技术',
]

// Common hashtag suggestions for compose
export const HASHTAG_SUGGESTIONS = [
  '#求职招聘', '#口腔行业', '#口腔科普', '#种植牙',
  '#正畸', '#诊所运营', '#患者故事', '#牙科技术',
  '#AI技术', '#开源项目', '#前端开发', '#全栈工程师',
  '#产品设计', '#创业分享', '#技术干货', '#远程办公',
  '#科技资讯', '#程序员日常', '#学习打卡',
]
