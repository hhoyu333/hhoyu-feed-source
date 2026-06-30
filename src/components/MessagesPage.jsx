import { useState, useEffect, useRef, useCallback } from 'react'
import { useAuth } from '../context/AuthContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import UserAvatar from './UserAvatar.jsx'
import { compressImage } from '../lib/mediaCompress.js'
import LoginRequiredPage from './LoginRequiredPage.jsx'
import CaseImagingCard from './im/CaseImagingCard.jsx'
import ConversationItem from './im/ConversationItem.jsx'
import SendPanel from './im/SendPanel.jsx'

// ── Helpers ──
function parsePayload(payload) {
  if (typeof payload === 'string') {
    try { return JSON.parse(payload) } catch { return {} }
  }
  return payload || {}
}

function getMessagePreview(message) {
  if (!message) return '开始聊天'
  if (message.status === 'revoked') return '[消息已撤回]'
  if (message.type === 'image' || message.media_type === 'image') return '[图片]'
  if (message.type === 'video' || message.media_type === 'video') return '[视频]'
  if (message.type === 'file') {
    const p = parsePayload(message.payload)
    if (p.fileType === 'model/stl') return '[STL 模型]'
    return '[文件]'
  }
  if (message.type === 'imaging_case_card') return '[医学影像卡片]'
  if (message.type === 'material_asset') return '[素材]'
  return message.body || '开始聊天'
}

function formatTime(ts) {
  if (!ts) return ''
  const d = new Date(ts.replace(' ', 'T'))
  const now = new Date()
  const diff = now - d
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return `${Math.floor(diff / 60000)}分前`
  if (diff < 86400000) {
    return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
  }
  return `${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getDate().toString().padStart(2, '0')}`
}

// Format display time for message groups — like WeChat: "2024年1月15日 14:30"
function formatGroupTime(ts) {
  if (!ts) return ''
  const d = new Date(ts.replace(' ', 'T'))
  const now = new Date()
  const isToday = d.toDateString() === now.toDateString()
  const hhmm = `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
  if (isToday) return hhmm
  const MM = (d.getMonth() + 1).toString().padStart(2, '0')
  const DD = d.getDate().toString().padStart(2, '0')
  if (d.getFullYear() === now.getFullYear()) return `${MM}月${DD}日 ${hhmm}`
  return `${d.getFullYear()}年${MM}月${DD}日 ${hhmm}`
}

function formatFileSize(value) {
  const bytes = Number(value || 0)
  if (!bytes) return ''
  return bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

// ── Material card in message bubble ──
function MaterialMessageCard({ message, isMine, ffs }) {
  const payload = parsePayload(message.payload)
  const url = payload.url || payload.mediaUrl || message.media_url
  const fileType = payload.fileType || payload.mimeType || message.media_type || ''
  const isStl = fileType === 'model/stl' || /\.stl$/i.test(payload.fileName || '')
  const title = payload.title || payload.fileName || (isStl ? 'CBCT STL 模型' : '医学沟通素材')

  return (
    <div className={`overflow-hidden rounded-lg border max-w-[240px] ${isMine ? 'border-green-300/40 bg-green-50' : 'border-gray-200 bg-white'}`}>
      {payload.thumbnailUrl ? (
        <div className="aspect-video bg-gray-950">
          <img src={payload.thumbnailUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
        </div>
      ) : null}
      <div className="p-2.5">
        <div className="flex items-start gap-2">
          <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
            isStl ? 'bg-cyan-100 text-cyan-700' : 'bg-amber-100 text-amber-700'
          }`}>{isStl ? '3D' : 'IMG'}</div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold leading-tight">{title}</div>
            <div className={`mt-0.5 text-[11px] ${isMine ? 'text-green-700' : 'text-gray-500'}`}>
              {isStl ? 'STL' : (payload.fileType || '素材')}
              {payload.sizeBytes ? ` · ${ffs(payload.sizeBytes)}` : ''}
            </div>
          </div>
        </div>
        {message.body ? <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed">{message.body}</p> : null}
        {url ? (
          <a href={url} target="_blank" rel="noreferrer"
            className={`mt-1.5 inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ${
              isMine ? 'bg-white/60 text-green-800 hover:bg-white' : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
            }`}>打开</a>
        ) : null}
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════
//  MAIN COMPONENT
// ══════════════════════════════════════════════════
export default function MessagesPage({ onUserClick, startChatWithUser, onChatStarted, onLogin }) {
  const { apiCall, user } = useAuth()
  const { toast } = useToast()
  const [conversations, setConversations] = useState([])
  const [selectedUser, setSelectedUser] = useState(null)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(true)
  const [userSearch, setUserSearch] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [attachment, setAttachment] = useState(null)
  const [sending, setSending] = useState(false)
  const [typingUserId, setTypingUserId] = useState(null)
  const [attachMenuOpen, setAttachMenuOpen] = useState(false)
  const [msgActionOpen, setMsgActionOpen] = useState(null)
  const [replyTo, setReplyTo] = useState(null)
  const [sendPanelOpen, setSendPanelOpen] = useState(false)
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false)
  const [blacklistOpen, setBlacklistOpen] = useState(false)

  const messagesEndRef = useRef(null)
  const wsRef = useRef(null)
  const messagesListRef = useRef(null)
  const containerRef = useRef(null)
  const mediaInputRef = useRef(null)
  const convId = () => selectedUser?.conversation_id || selectedUser?.id

  // ── Keyboard ──
  const [keyboardActive, setKeyboardActive] = useState(false)
  const [containerHeight, setContainerHeight] = useState(null)
  const recalcHeight = useCallback(() => {
    if (typeof window !== 'undefined' && window.visualViewport) {
      const vv = window.visualViewport
      setContainerHeight(Math.round(vv.height))
      setKeyboardActive(vv.height < window.innerHeight * 0.8)
    }
  }, [])
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return
    recalcHeight()
    window.visualViewport.addEventListener('resize', recalcHeight)
    window.visualViewport.addEventListener('scroll', recalcHeight)
    return () => {
      window.visualViewport.removeEventListener('resize', recalcHeight)
      window.visualViewport.removeEventListener('scroll', recalcHeight)
    }
  }, [recalcHeight])
  useEffect(() => {
    document.body.classList.toggle('messages-keyboard-active', keyboardActive)
    return () => document.body.classList.remove('messages-keyboard-active')
  }, [keyboardActive])

  const scrollToBottom = useCallback(() => {
    messagesListRef.current?.scrollTo({ top: messagesListRef.current.scrollHeight })
  }, [])
  const scrollToBottomSafe = useCallback(() => {
    scrollToBottom()
    setTimeout(scrollToBottom, 100)
    setTimeout(scrollToBottom, 300)
  }, [scrollToBottom])

  // ── Data ──
  const loadConversations = useCallback(async () => {
    try {
      const data = await apiCall('/api/im/conversations')
      setConversations(data)
    } catch (e) { /* ignore */ }
    finally { setLoading(false) }
  }, [apiCall])
  useEffect(() => { loadConversations() }, [loadConversations])

  useEffect(() => {
    if (startChatWithUser && startChatWithUser.id) {
      handleStartChat(startChatWithUser)
      onChatStarted?.()
    }
  }, [startChatWithUser])

  useEffect(() => {
    if (!selectedUser) { setMessages([]); return }
    const cid = convId()
    apiCall(`/api/im/conversations/${cid}/messages`)
      .then(msgs => {
        setMessages(msgs || [])
        const lastId = msgs?.[msgs.length - 1]?.id
        apiCall(`/api/im/conversations/${cid}/read`, { method: 'POST', body: JSON.stringify({ messageId: lastId }) })
          .then(() => loadConversations()).catch(() => {})
      })
      .catch(() => setMessages([]))
  }, [selectedUser, apiCall])

  useEffect(() => {
    if (messages.length === 0 || !messagesListRef.current) return
    const conv = conversations.find(c => c.id === convId())
    if (conv?.unread > 0) {
      const idx = messages.findIndex(m => m.sender_id !== user?.id && m.id > (conv.last_read_message_id || 0))
      if (idx >= 0) {
        const el = messagesListRef.current.children[idx]
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        return
      }
    }
    scrollToBottomSafe()
  }, [messages, user?.id])

  // ── Search ──
  useEffect(() => {
    const q = userSearch.trim()
    if (q.length < 1) { setSearchResults([]); return }
    const timer = setTimeout(async () => {
      setSearching(true)
      try { setSearchResults(await apiCall(`/api/users/search?q=${encodeURIComponent(q)}`) || []) }
      catch { setSearchResults([]) }
      finally { setSearching(false) }
    }, 300)
    return () => clearTimeout(timer)
  }, [userSearch, apiCall])

  const handleStartChat = async (foundUser) => {
    try {
      const conv = await apiCall('/api/im/conversations', { method: 'POST', body: JSON.stringify({ otherUserId: foundUser.id }) })
      setSelectedUser({ ...foundUser, conversation_id: conv.id, otherUser: foundUser })
    } catch { setSelectedUser(foundUser) }
    setUserSearch(''); setSearchResults([]); loadConversations()
  }

  const handleReply = (msg) => { setReplyTo(msg); setMsgActionOpen(null) }
  const cancelReply = () => setReplyTo(null)
  const handleRevoke = async (msgId) => {
    try { await apiCall(`/api/im/messages/${msgId}/revoke`, { method: 'POST' }) }
    catch (e) { toast(e.message || '撤回失败', 'error') }
  }
  const handleDelete = async (msgId) => {
    try {
      await apiCall(`/api/im/messages/${msgId}`, { method: 'DELETE' })
      setMessages(prev => prev.filter(m => m.id !== msgId))
    } catch (e) { toast(e.message || '删除失败', 'error') }
  }
  const handleToggleMute = async (cId) => {
    try {
      const res = await apiCall(`/api/im/conversations/${cId}/mute`, { method: 'POST' })
      setConversations(prev => prev.map(c => c.id === cId ? { ...c, muted: res.muted ? 1 : 0 } : c))
    } catch {}
  }
  const handleTogglePin = async (cId) => {
    try {
      const res = await apiCall(`/api/im/conversations/${cId}/pin`, { method: 'POST' })
      setConversations(prev => prev.map(c => c.id === cId ? { ...c, pinned: res.pinned ? 1 : 0 } : c))
    } catch {}
  }

  // ── WebSocket ──
  useEffect(() => {
    if (!user) return
    const isDev = location.hostname === 'localhost' || location.hostname === '127.0.0.1'
    const wsProtocol = isDev ? 'ws' : (location.protocol === 'https:' ? 'wss' : 'ws')
    const wsUrl = `${wsProtocol}://${isDev ? 'localhost:3000' : location.host}`
    let ws
    try { ws = new WebSocket(wsUrl) } catch (e) { console.warn('[Messages WS]', e.message); return }
    wsRef.current = ws

    ws.onopen = () => {
      const token = document.cookie.split('; ').find(c => c.startsWith('token='))?.split('=')[1]
      if (token) ws.send(JSON.stringify({ type: 'auth', token: decodeURIComponent(token) }))
      if (selectedUser) ws.send(JSON.stringify({ type: 'join_conversation', conversationId: convId() }))
    }
    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        if (data.type === 'message:new') {
          if (data.message.conversation_id === convId()) {
            setMessages(prev => prev.find(m => m.id === data.message.id) ? prev : [...prev, data.message])
            // Auto-mark as read for active conversation
            apiCall(`/api/im/conversations/${convId()}/read`, { method: 'POST', body: JSON.stringify({ messageId: data.message.id }) }).catch(() => {})
          }
          loadConversations()
        } else if (data.type === 'message:revoked') {
          setMessages(prev => prev.map(m => m.id === data.message?.id ? data.message : m))
          loadConversations()
        } else if (data.type === 'message_ack') {
          setMessages(prev => prev.map(m =>
            m.client_message_id === data.clientMessageId ? { ...m, id: data.messageId, status: 'sent' } : m
          ))
        } else if (data.type === 'typing:start') { setTypingUserId(data.userId)
        } else if (data.type === 'typing:stop') { setTypingUserId(null)
        } else if (data.type === 'new_message') {
          // Normalize: old API messages may have content but no body
          const msg = data.message.content && !data.message.body
            ? { ...data.message, body: data.message.content }
            : data.message
          if (selectedUser && (msg.sender_id === selectedUser.id || msg.sender_id === user?.id))
            setMessages(prev => [...prev, msg])
          loadConversations()
        } else if (data.type === 'message_sent') {
          const msg = data.message.content && !data.message.body
            ? { ...data.message, body: data.message.content }
            : data.message
          if (selectedUser && msg.receiver_id === selectedUser.id)
            setMessages(prev => [...prev, msg])
          loadConversations()
        } else if (data.type === 'new_notification') {
          window.dispatchEvent(new CustomEvent('new-notification'))
        } else if (data.type === 'error') {
          toast(data.message || '消息发送失败', 'error')
        }
      } catch {}
    }
    ws.onclose = () => {
      setTimeout(() => {
        if (!user) return
        try {
          const nw = new WebSocket(wsUrl); wsRef.current = nw
          nw.onmessage = ws.onmessage; nw.onclose = ws.onclose
        } catch {}
      }, 3000)
    }
    return () => { ws.close() }
  }, [selectedUser?.id, user?.id, toast])

  useEffect(() => () => {
    if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
  }, [attachment?.previewUrl])

  const selectMedia = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setAttachMenuOpen(false)
    if (file.type.startsWith('video/') && file.size > 100 * 1024 * 1024) { toast('视频不能超过 100MB', 'warning'); return }
    if (!file.type.startsWith('video/') && file.size > 200 * 1024 * 1024) { toast('文件不能超过 200MB', 'warning'); return }
    try {
      if (file.type.startsWith('image/')) {
        const c = await compressImage(file, { maxSizeMB: 0.8, maxWidthOrHeight: 1600, initialQuality: 0.78 })
        setAttachment({ type: 'image', file: c.file, previewUrl: c.dataUrl, name: file.name, mimeType: c.file.type || file.type, size: c.file.size })
      } else {
        const t = file.type.startsWith('video/') ? 'video' : 'file'
        setAttachment({ type: t, file, previewUrl: t === 'video' ? URL.createObjectURL(file) : '', name: file.name, mimeType: file.type || (file.name.toLowerCase().endsWith('.stl') ? 'model/stl' : 'application/octet-stream'), size: file.size })
      }
    } catch { toast('附件读取失败', 'error') }
  }

  const sendMessage = async () => {
    const text = input.trim()
    if ((!text && !attachment) || !selectedUser || sending) return
    const cid = convId()
    const cmid = `${user.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    if (attachment) {
      try {
        setSending(true)
        const fd = new FormData()
        fd.append('file', attachment.file, attachment.file.name || attachment.name)
        const ur = await apiCall('/api/im/upload', { method: 'POST', body: fd })
        const mt = attachment.type === 'image' ? 'image' : attachment.type === 'video' ? 'video' : 'file'
        const msg = await apiCall(`/api/im/conversations/${cid}/messages`, {
          method: 'POST', body: JSON.stringify({
            type: mt, body: text,
            payload: { url: ur.url, thumbnailUrl: ur.thumbnailUrl, fileName: attachment.name, fileType: attachment.mimeType, sizeBytes: attachment.size },
            clientMessageId: cmid, replyToMessageId: replyTo?.id || null,
          })
        })
        setMessages(prev => [...prev, msg]); setInput(''); setAttachment(null)
        if (replyTo) setReplyTo(null); loadConversations()
      } catch (e) { toast(e.message || '附件发送失败', 'error') }
      finally { setSending(false) }
      return
    }

    setInput('')
    const opt = { id: -Date.now(), client_message_id: cmid, conversation_id: cid, sender_id: user.id, type: 'text', body: text, sender_name: user.display_name || user.username, sender_username: user.username, sender_avatar: user.avatar, status: 'sending', created_at: new Date().toISOString(), reply_to_message_id: replyTo?.id || null }
    setMessages(prev => [...prev, opt])
    if (replyTo) setReplyTo(null)

    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'message_send', conversationId: cid, body: text, clientMessageId: cmid, replyToMessageId: replyTo?.id || undefined }))
    } else {
      try {
        const msg = await apiCall(`/api/im/conversations/${cid}/messages`, { method: 'POST', body: JSON.stringify({ body: text, clientMessageId: cmid, replyToMessageId: replyTo?.id || null }) })
        setMessages(prev => prev.map(m => m.client_message_id === cmid ? msg : m))
        loadConversations()
      } catch (e) {
        setMessages(prev => prev.map(m => m.client_message_id === cmid ? { ...m, status: 'failed' } : m))
        toast(e.message || '发送失败', 'error')
      }
    }
  }
  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() }
  }

  // ── Blacklist ──
  const [blockedUsers, setBlockedUsers] = useState([])
  const loadBlacklist = useCallback(async () => {
    try { setBlockedUsers(await apiCall('/api/im/blacklist') || []) } catch {}
  }, [apiCall])
  useEffect(() => { loadBlacklist() }, [loadBlacklist])

  const handleBlockUser = async (userId) => {
    try {
      await apiCall('/api/im/block', { method: 'POST', body: JSON.stringify({ blockedUserId: userId }) })
      toast('已拉黑', 'success')
      setSelectedUser(null)
      loadConversations()
      loadBlacklist()
    } catch (e) { toast(e.message || '拉黑失败', 'error') }
    setHeaderMenuOpen(false)
  }
  const handleUnblockUser = async (userId) => {
    try {
      await apiCall('/api/im/unblock', { method: 'POST', body: JSON.stringify({ blockedUserId: userId }) })
      toast('已解除拉黑', 'success')
      loadConversations()
      loadBlacklist()
    } catch (e) { toast(e.message || '解除拉黑失败', 'error') }
    setHeaderMenuOpen(false)
  }

  const handleLeaveConversation = async () => {
    const cid = convId()
    if (!cid) return
    try {
      await apiCall(`/api/im/conversations/${cid}/leave`, { method: 'POST' })
      toast('已删除会话', 'success')
      setSelectedUser(null)
      loadConversations()
    } catch (e) { toast(e.message || '删除失败', 'error') }
    setHeaderMenuOpen(false)
  }

  const handleDeleteAllConversation = async (convId) => {
    if (!convId) return
    try {
      await apiCall(`/api/im/conversations/${convId}/delete-all`, { method: 'POST' })
      toast('已删除会话及消息', 'success')
      if (convId === convId()) setSelectedUser(null)
      loadConversations()
    } catch (e) { toast(e.message || '删除失败', 'error') }
  }

  // ══════ RENDER ══════
  if (!user) {
    return (
      <LoginRequiredPage title="请先登录以使用私信功能"
        icon={<svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>}
        onLogin={onLogin} />
    )
  }

  return (
    <div ref={containerRef}
      style={{ height: containerHeight ? `${containerHeight}px` : undefined }}
      className="messages-container flex h-full min-h-0 bg-[#ededed] dark:bg-black sm:h-auto sm:flex-row">

      {/* ═══ CONVERSATION LIST ═══ */}
      <div className={`${selectedUser ? 'hidden sm:flex' : 'flex'} flex-col border-r border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-950 sm:w-72`}>
        <header className="shrink-0 bg-[#ededed] px-4 py-3 dark:bg-gray-900">
          <h1 className="text-lg font-bold text-gray-800 dark:text-gray-100">消息</h1>
        </header>

        <div className="relative shrink-0 px-3 py-2.5">
          <input type="text" value={userSearch} onChange={e => setUserSearch(e.target.value)}
            placeholder="搜索"
            className="w-full rounded-lg bg-gray-100 px-3 py-2 text-sm outline-none dark:bg-gray-900 dark:text-white" />
          {userSearch.trim() && (
            <div className="absolute left-3 right-3 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-900">
              {searching ? <div className="px-3 py-2.5 text-xs text-gray-400">搜索中...</div>
              : searchResults.length === 0 ? <div className="px-3 py-2.5 text-xs text-gray-400">未找到用户</div>
              : searchResults.map(u => (
                  <div key={u.id} onClick={() => handleStartChat(u)}
                    className="flex cursor-pointer items-center gap-2.5 px-3 py-2.5 transition-colors hover:bg-gray-50 dark:hover:bg-gray-800">
                    <div onClick={(e) => { e.stopPropagation(); onUserClick?.(u.id) }}
                      className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-gradient-to-br from-blue-400 to-purple-500 text-xs font-bold text-white">
                      {(u.display_name || u.username || '?').charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{u.display_name || u.username}</p>
                      <p className="truncate text-[11px] text-gray-400">@{u.username}</p>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>

        {loading ? (
          <div className="p-4 text-center text-xs text-gray-400">加载中...</div>
        ) : conversations.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-gray-400">
            <div>
              <svg className="mx-auto mb-2 h-10 w-10 text-gray-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
              暂无对话
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto">
            {conversations.map(conv => (
              <ConversationItem key={conv.id} conv={conv}
                isSelected={(selectedUser?.conversation_id || selectedUser?.id) === conv.id}
                onSelect={setSelectedUser} onUserClick={onUserClick}
                onTogglePin={handleTogglePin} onToggleMute={handleToggleMute}
                onDeleteAll={handleDeleteAllConversation} />
            ))}
          </div>
        )}
      </div>

      {/* ═══ CHAT WINDOW ═══ */}
      <div className={`${selectedUser ? 'flex' : 'hidden sm:flex'} min-h-0 flex-1 flex-col bg-[#ededed] dark:bg-black`}>
        {!selectedUser ? (
          <div className="flex flex-1 items-center justify-center text-gray-400">
            <div className="text-center">
              <svg className="mx-auto mb-3 h-12 w-12 text-gray-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
              <p className="text-sm">选择一个对话</p>
            </div>
          </div>
        ) : (
          <>
            {/* Chat Header */}
            <header className="flex shrink-0 items-center gap-2 bg-[#ededed] px-4 py-2.5 dark:bg-gray-900">
              <button onClick={() => setSelectedUser(null)} className="flex h-8 w-8 items-center justify-center rounded-full text-gray-600 hover:bg-gray-200 sm:hidden">←</button>
              {(() => {
                const other = selectedUser?.otherUser || selectedUser
                const isTyping = typingUserId === other.id
                return (
                  <div className="flex items-center gap-2.5 flex-1 min-w-0">
                    <div onClick={(e) => { e.stopPropagation(); onUserClick?.(other.id) }} className="cursor-pointer">
                      <UserAvatar user={{ displayName: other.display_name, username: other.username, avatar: other.avatar }} size="sm" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate text-base font-medium leading-tight">{other.display_name || other.username}</h2>
                      <p className={`text-xs leading-tight ${isTyping ? 'font-medium text-green-600' : 'text-gray-500'}`}>
                        {isTyping ? '正在输入…' : ''}
                      </p>
                    </div>
                  </div>
                )
              })()}
              <div className="relative shrink-0">
                <button onClick={() => setHeaderMenuOpen(o => !o)}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-gray-200 dark:hover:bg-gray-700">⋯</button>
                {headerMenuOpen && (() => {
                  const other = selectedUser?.otherUser || selectedUser
                  if (!other) return null
                  const isBlocked = blockedUsers.find(b => Number(b.blocked_user_id) === Number(other.id))
                  return (
                    <div className="absolute right-0 top-full z-30 mt-1 w-44 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-900">
                      <button onClick={() => { setHeaderMenuOpen(false); setBlacklistOpen(true) }}
                        className="flex w-full items-center gap-2 px-4 py-2 text-left text-xs text-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-800">
                        📋 黑名单管理
                      </button>
                      <div className="mx-3 border-t border-gray-100 dark:border-gray-700" />
                      {isBlocked ? (
                        <button onClick={() => handleUnblockUser(other.id)}
                          className="flex w-full items-center gap-2 px-4 py-2 text-left text-xs text-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-800">
                          ✓ 解除拉黑
                        </button>
                      ) : (
                        <button onClick={() => handleBlockUser(other.id)}
                          className="flex w-full items-center gap-2 px-4 py-2 text-left text-xs text-red-600 hover:bg-gray-50 dark:hover:bg-gray-800">
                          ⛔ 拉黑
                        </button>
                      )}
                      <button onClick={handleLeaveConversation}
                        className="flex w-full items-center gap-2 px-4 py-2 text-left text-xs text-red-600 hover:bg-gray-50 dark:hover:bg-gray-800">
                        🗑 删除会话
                      </button>
                    </div>
                  )
                })()}
              </div>
            </header>

            {/* Messages */}
            <div ref={messagesListRef} className="flex-1 space-y-0.5 overflow-y-auto px-4 py-3"
              onClick={() => setMsgActionOpen(null)}>

              {messages.length === 0 && (
                <div className="flex items-center justify-center py-16 text-xs text-gray-400">
                  暂无消息
                </div>
              )}

              {messages.map((msg, idx) => {
                const isMine = msg.sender_id === user?.id
                const isReply = msg.reply_to_message_id
                const repliedMsg = isReply ? messages.find(m => m.id === msg.reply_to_message_id) : null
                const prevMsg = idx > 0 ? messages[idx - 1] : null
                const showTime = !prevMsg || (new Date(msg.created_at?.replace(' ', 'T')) - new Date(prevMsg.created_at?.replace(' ', 'T'))) > 300000
                const consecutive = prevMsg && prevMsg.sender_id === msg.sender_id && !showTime

                if (msg.status === 'revoked') {
                  return (
                    <div key={msg.id} className="flex justify-center py-2">
                      <span className="text-[11px] text-gray-400">
                        {isMine ? '你撤回了一条消息' : '对方撤回了一条消息'}
                      </span>
                    </div>
                  )
                }

                return (
                  <div key={msg.id}>
                    {/* Time group marker — like WeChat */}
                    {showTime && (
                      <div className="flex justify-center py-2">
                        <span className="rounded-sm bg-[#d6d6d6] px-2 py-0.5 text-[11px] text-gray-600 dark:bg-gray-800 dark:text-gray-400">
                          {formatGroupTime(msg.created_at)}
                        </span>
                      </div>
                    )}

                    <div className={`flex items-start gap-2 px-1 ${isMine ? 'flex-row-reverse' : 'flex-row'} ${consecutive ? 'mt-0' : 'mt-2'}`}>
                      {/* Avatar — 双方都显示 */}
                      <div className="shrink-0" style={{ width: 36, height: 36 }}>
                        {!consecutive && (
                          <div onClick={() => isMine ? null : onUserClick?.(msg.sender_id)} className="cursor-pointer">
                            <UserAvatar user={{
                              displayName: isMine ? (user.display_name || user.username) : msg.sender_name,
                              username: isMine ? user.username : msg.sender_username,
                              avatar: isMine ? user.avatar : msg.sender_avatar,
                            }} size="sm" />
                          </div>
                        )}
                      </div>

                      {/* Bubble + meta */}
                      <div className={`flex flex-col max-w-[75%] ${isMine ? 'items-end' : 'items-start'}`}>
                        {/* Reply-to */}
                        {repliedMsg && (
                          <div className={`mb-0.5 max-w-[200px] truncate rounded px-2 py-0.5 text-[10px] leading-tight ${
                            isMine ? 'bg-green-200/50 text-green-900' : 'bg-gray-200 text-gray-600'
                          }`}>
                            <span className="font-medium">↩ {repliedMsg.sender_name || '用户'}</span>
                            <span className="ml-1">{(repliedMsg.body || repliedMsg.content || '').slice(0, 30)}</span>
                          </div>
                        )}

                        {/* Bubble */}
                        <div onClick={() => { if (isMine && msg.status !== 'sending') setMsgActionOpen(msgActionOpen === msg.id ? null : msg.id) }}
                          className={`overflow-hidden leading-relaxed text-sm whitespace-pre-wrap break-words ${
                            isMine
                              ? 'rounded-lg bg-[#95ec69] text-black rounded-br-sm'
                              : 'rounded-lg bg-white text-black rounded-bl-sm dark:bg-gray-800 dark:text-white'
                          } ${msg.status === 'failed' ? 'opacity-60' : ''}`}>
                          {msg.type === 'image' && msg.payload?.url && (
                            <img src={msg.payload.url} alt="图片" className="block max-h-60 w-full object-cover" loading="lazy" />
                          )}
                          {msg.type === 'video' && msg.payload?.url && (
                            <video src={msg.payload.url} controls className="block max-h-60 w-full" />
                          )}
                          {msg.type === 'video' && !msg.payload?.url && msg.media_url && (
                            <video src={msg.media_url} controls className="block max-h-60 w-full" />
                          )}
                          {msg.media_type === 'video' && msg.media_url && msg.type !== 'video' && (
                            <video src={msg.media_url} controls className="block max-h-60 w-full" />
                          )}
                          {msg.media_type === 'image' && msg.media_url && (
                            <img src={msg.media_url} alt="图片" className="block max-h-60 w-full object-cover" loading="lazy" />
                          )}
                          {msg.type === 'file' && (
                            <MaterialMessageCard message={msg} isMine={isMine} ffs={formatFileSize} />
                          )}
                          {msg.body && msg.type !== 'file' && <p className="px-3 py-1.5">{msg.body}</p>}
                          {!msg.body && msg.content && msg.type !== 'file' && <p className="px-3 py-1.5">{msg.content}</p>}
                          {msg.type === 'imaging_case_card' && (
                            <div><CaseImagingCard payload={msg.payload} /></div>
                          )}
                        </div>

                        {/* Status row — compact */}
                        <div className={`mt-0.5 flex items-center gap-1 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
                          {/* Status indicators */}
                          {isMine && msg.status === 'sending' && <span className="text-[10px] text-gray-400">⏳</span>}
                          {isMine && msg.status === 'sent' && <span className="text-[10px] text-gray-400">✓</span>}
                          {isMine && msg.status === 'delivered' && <span className="text-[10px] text-gray-400">✓✓</span>}
                          {isMine && msg.status === 'read' && <span className="text-[10px] text-blue-500">✓✓</span>}
                          {isMine && msg.status === 'failed' && <span className="text-[10px] text-red-500">❗</span>}

                          {/* Time — only shown on non-consecutive */}
                          {!consecutive && <span className="text-[10px] text-gray-400">{formatTime(msg.created_at)}</span>}

                          {/* Actions on hover */}
                          <button onClick={() => handleReply(msg)}
                            className="opacity-0 group-hover:opacity-100 transition-opacity text-gray-400 hover:text-blue-500 text-[10px]">↩</button>
                          {isMine && msg.status !== 'sending' && msg.id === msgActionOpen && (
                            <span className="flex gap-1.5 text-[10px]">
                              <button onClick={() => handleRevoke(msg.id)} className="hover:text-blue-500">撤回</button>
                              <button onClick={() => handleDelete(msg.id)} className="hover:text-red-500">删除</button>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )
              })}
              <div ref={messagesEndRef} />
            </div>

            {/* ─── Input Area ─── */}
            <div className="messages-input-area shrink-0 border-t border-gray-200 bg-[#f7f7f7] px-3 pb-[env(safe-area-inset-bottom)] dark:border-gray-800 dark:bg-gray-900">
              {replyTo && (
                <div className="flex items-center gap-1.5 border-b border-gray-200 px-2 py-1.5 text-[11px] dark:border-gray-700">
                  <span className="text-gray-400 shrink-0">↩</span>
                  <span className="min-w-0 flex-1 truncate text-gray-500">
                    回复 {replyTo.sender_name || '用户'}：{(replyTo.body || '').slice(0, 30)}
                  </span>
                  <button onClick={cancelReply} className="shrink-0 text-gray-400 hover:text-gray-600">✕</button>
                </div>
              )}

              {attachment && (
                <div className="relative mb-1.5 mt-1.5 inline-flex max-w-[200px] overflow-hidden rounded-lg border border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900">
                  {attachment.type === 'image' ? (
                    <img src={attachment.previewUrl} alt="" className="h-14 w-20 object-cover" />
                  ) : attachment.type === 'video' ? (
                    <video src={attachment.previewUrl} className="h-14 w-20 bg-black object-cover" muted />
                  ) : (
                    <div className="flex h-14 w-44 items-center gap-2 px-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-cyan-100 text-[10px] font-bold text-cyan-700">
                        {attachment.name?.toLowerCase().endsWith('.stl') ? '3D' : 'F'}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-medium">{attachment.name}</span>
                        <span className="text-[10px] text-gray-500">{formatFileSize(attachment.size)}</span>
                      </span>
                    </div>
                  )}
                  <button onClick={() => setAttachment(null)} className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/50 text-[10px] text-white">✕</button>
                </div>
              )}

              <div className="flex items-end gap-1.5 py-2">
                <input ref={mediaInputRef} type="file" accept="image/*,video/*,.stl,model/stl,application/sla,application/octet-stream"
                  className="hidden" onChange={selectMedia} />

                {/* + Attach button */}
                <div className="relative shrink-0">
                  <button onClick={() => setAttachMenuOpen(o => !o)}
                    className="flex h-9 w-9 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-200 dark:hover:bg-gray-700"
                    title="添加">+</button>
                  {attachMenuOpen && (
                    <div className="absolute bottom-10 left-0 z-30 w-44 overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg dark:border-gray-700 dark:bg-gray-900">
                      <button type="button" onClick={() => mediaInputRef.current?.click()}
                        className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs hover:bg-gray-50 dark:hover:bg-gray-800">
                        <span className="text-base">📷</span>
                        <span>图片 / 视频 / 文件</span>
                      </button>
                      <button type="button" onClick={() => { setAttachMenuOpen(false); setSendPanelOpen(true) }}
                        className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs hover:bg-gray-50 dark:hover:bg-gray-800">
                        <span className="text-base">📦</span>
                        <span>从素材库选择</span>
                      </button>
                    </div>
                  )}
                </div>

                <textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={handleKeyDown}
                  onFocus={() => { recalcHeight(); scrollToBottomSafe() }}
                  placeholder="输入消息"
                  rows={1}
                  className="max-h-24 min-h-[36px] flex-1 resize-none rounded-lg bg-white px-3 py-2 text-sm leading-tight outline-none dark:bg-gray-800 dark:text-white" />

                <button onClick={sendMessage} disabled={(!input.trim() && !attachment) || sending}
                  className="flex h-9 shrink-0 items-center rounded-lg bg-[#95ec69] px-4 text-sm font-medium text-black transition-opacity hover:opacity-90 disabled:opacity-40">
                  {sending ? '…' : '发送'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Send Panel */}
      {sendPanelOpen && (
        <SendPanel
          onClose={() => setSendPanelOpen(false)}
          onSend={(conv) => {
            if (conv?.id) {
              const otherUser = conv.otherUser || { id: conv.id, display_name: conv.display_name, username: conv.username }
              setSelectedUser({ ...otherUser, conversation_id: conv.id, otherUser })
            }
          }}
        />
      )}

      {/* Blacklist Management Panel */}
      {blacklistOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center sm:justify-center" onClick={() => setBlacklistOpen(false)}>
          <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" />
          <div className="relative max-h-[70vh] w-full overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:mx-4 sm:max-w-md sm:rounded-2xl dark:bg-gray-950"
            onClick={e => e.stopPropagation()}>
            <header className="flex items-center justify-between border-b border-gray-100 px-5 py-4 dark:border-gray-800">
              <h2 className="text-base font-bold">黑名单管理</h2>
              <button onClick={() => setBlacklistOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-full text-lg hover:bg-gray-100">✕</button>
            </header>
            <div className="max-h-[55vh] overflow-y-auto p-4">
              {blockedUsers.length === 0 ? (
                <div className="py-12 text-center text-sm text-gray-400">黑名单为空</div>
              ) : (
                <div className="space-y-2">
                  {blockedUsers.map(b => (
                    <div key={b.id} className="flex items-center gap-3 rounded-xl border border-gray-100 px-3 py-3 dark:border-gray-800">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-gray-400 to-gray-500 text-xs font-bold text-white">
                        {(b.display_name || b.username || '?').charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{b.display_name || b.username}</p>
                        <p className="truncate text-xs text-gray-400">@{b.username}</p>
                      </div>
                      <button onClick={() => { handleUnblockUser(b.blocked_user_id) }}
                        className="shrink-0 rounded-full bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300">
                        解除
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
