import { useState, useEffect, useRef } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import UserAvatar from '../UserAvatar.jsx'

const TYPE_LABELS = {
  screenshot: '医学截图',
  stl: 'STL 模型',
  ai_communication: 'AI 沟通图',
  video: '短视频',
  case_note: '病例说明',
  file: '文件',
}

const TYPE_ICONS = {
  screenshot: '📷',
  stl: '🧊',
  ai_communication: '🤖',
  video: '🎬',
  case_note: '📄',
  file: '📎',
}

function formatFileSize(value) {
  const bytes = Number(value || 0)
  if (!bytes) return ''
  return bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function MaterialCard({ material, selected, onSelect }) {
  return (
    <div
      onClick={() => onSelect(material)}
      className={`group relative cursor-pointer overflow-hidden rounded-xl border transition-all ${
        selected
          ? 'border-blue-500 shadow-md ring-2 ring-blue-200'
          : 'border-gray-200 hover:border-blue-300 hover:shadow-sm dark:border-gray-700'
      }`}
    >
      {/* Thumbnail */}
      {material.thumbnail_url ? (
        <div className="aspect-[4/3] bg-gray-100 dark:bg-gray-800">
          <img src={material.thumbnail_url} alt="" className="h-full w-full object-cover" loading="lazy" />
        </div>
      ) : (
        <div className="flex aspect-[4/3] items-center justify-center bg-gray-50 text-3xl dark:bg-gray-900">
          {TYPE_ICONS[material.type] || '📎'}
        </div>
      )}
      {/* Info overlay */}
      <div className="p-2">
        <p className="truncate text-xs font-medium">{material.title || '未命名'}</p>
        <p className="mt-0.5 text-[10px] text-gray-500">
          {TYPE_LABELS[material.type] || material.type}
          {material.file_size ? ` · ${formatFileSize(material.file_size)}` : ''}
        </p>
      </div>
      {/* Selected check */}
      {selected && (
        <div className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-blue-500 text-[10px] text-white shadow">
          ✓
        </div>
      )}
    </div>
  )
}

export default function SendPanel({ onClose, onSend }) {
  const { apiCall, user } = useAuth()
  const { toast } = useToast()
  const [materials, setMaterials] = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [description, setDescription] = useState('')
  const [contactSearch, setContactSearch] = useState('')
  const [contacts, setContacts] = useState([])
  const [searching, setSearching] = useState(false)
  const [selectedContact, setSelectedContact] = useState(null)
  const [sending, setSending] = useState(false)
  const searchRef = useRef(null)

  // Load existing materials
  useEffect(() => {
    apiCall('/api/materials?limit=30')
      .then(data => setMaterials(data || []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  // Contact search
  useEffect(() => {
    const q = contactSearch.trim()
    if (q.length < 1) { setContacts([]); return }
    const timer = setTimeout(async () => {
      setSearching(true)
      try {
        const r = await apiCall(`/api/users/search?q=${encodeURIComponent(q)}`)
        setContacts(r || [])
      } catch { setContacts([]) }
      finally { setSearching(false) }
    }, 300)
    return () => clearTimeout(timer)
  }, [contactSearch, apiCall])

  const handleSend = async () => {
    if (!selected || !selectedContact) {
      toast('请选择素材和收件人', 'warning')
      return
    }
    setSending(true)
    try {
      // Create/get conversation
      const conv = await apiCall('/api/im/conversations', {
        method: 'POST',
        body: JSON.stringify({ otherUserId: selectedContact.id }),
      })

      // Send material as message
      const msgType = selected.type === 'stl' ? 'file' :
        selected.type === 'video' ? 'video' :
        selected.type === 'screenshot' ? 'image' : 'file'

      const payload = {
        materialId: selected.id,
        url: selected.file_url,
        thumbnailUrl: selected.thumbnail_url,
        fileName: selected.title,
        fileType: selected.file_type,
        sizeBytes: selected.file_size,
        materialType: selected.type,
      }

      await apiCall(`/api/im/conversations/${conv.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          type: msgType,
          body: description,
          payload,
          clientMessageId: `${user.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        }),
      })

      toast('素材已发送', 'success')
      onSend?.(conv)
      onClose()
    } catch (e) {
      toast(e.message || '发送失败', 'error')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center sm:justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" />

      <div
        className="relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:mx-4 sm:max-w-2xl sm:rounded-2xl dark:bg-gray-950"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between border-b border-gray-100 px-5 py-4 dark:border-gray-800">
          <h2 className="text-base font-bold">发送素材</h2>
          <button onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full text-lg hover:bg-gray-100 dark:hover:bg-gray-800">
            ✕
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5 sm:flex-row">
          {/* Left: Material selection */}
          <div className="flex-1">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500">选择素材</h3>

            {loading ? (
              <div className="flex items-center justify-center py-12 text-sm text-gray-400">加载中...</div>
            ) : materials.length === 0 ? (
              <div className="rounded-xl border-2 border-dashed border-gray-200 p-8 text-center text-sm text-gray-400 dark:border-gray-700">
                暂无素材。<br />
                请先在医学影像页截图或生成 AI 沟通图。
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {materials.map(m => (
                  <MaterialCard key={m.id} material={m} selected={selected?.id === m.id} onSelect={setSelected} />
                ))}
              </div>
            )}
          </div>

          {/* Right: Send config */}
          <div className="flex flex-col gap-4 sm:w-64">
            {/* Selected material preview */}
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500">素材预览</h3>
              {selected ? (
                <div className="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700">
                  {selected.thumbnail_url ? (
                    <img src={selected.thumbnail_url} alt="" className="w-full object-cover" loading="lazy" />
                  ) : (
                    <div className="flex items-center justify-center py-12 text-4xl text-gray-300">
                      {TYPE_ICONS[selected.type] || '📎'}
                    </div>
                  )}
                  <div className="p-3">
                    <p className="truncate text-sm font-semibold">{selected.title}</p>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {TYPE_LABELS[selected.type] || selected.type}
                      {selected.file_size ? ` · ${formatFileSize(selected.file_size)}` : ''}
                    </p>
                    {!selected.is_deidentified && (
                      <p className="mt-1.5 flex items-center gap-1 text-[11px] text-amber-600">
                        ⚠️ 未脱敏，发送前请确认无患者信息
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-center rounded-xl border-2 border-dashed border-gray-200 py-12 text-sm text-gray-400 dark:border-gray-700">
                  请从左侧选择素材
                </div>
              )}
            </div>

            {/* Description */}
            <div>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500">附言（可选）</h3>
              <textarea
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="添加一句说明..."
                rows={2}
                className="w-full resize-none rounded-xl bg-gray-50 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:bg-gray-900"
              />
            </div>

            {/* Recipient */}
            <div>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500">发送给</h3>
              {selectedContact ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 dark:border-blue-800 dark:bg-blue-950/30">
                  <UserAvatar user={{ displayName: selectedContact.display_name, username: selectedContact.username, avatar: selectedContact.avatar }} size="xs" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {selectedContact.display_name || selectedContact.username}
                  </span>
                  <button onClick={() => setSelectedContact(null)} className="shrink-0 text-gray-400 hover:text-gray-600">✕</button>
                </div>
              ) : (
                <div className="relative">
                  <input
                    ref={searchRef}
                    type="text"
                    value={contactSearch}
                    onChange={e => setContactSearch(e.target.value)}
                    placeholder="搜索医生、技师..."
                    className="w-full rounded-xl bg-gray-50 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:bg-gray-900"
                    autoFocus
                  />
                  {contactSearch.trim() && (
                    <div className="absolute left-0 right-0 top-full z-10 mt-1 max-h-40 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-900">
                      {searching ? (
                        <div className="px-3 py-2 text-xs text-gray-400">搜索中...</div>
                      ) : contacts.length === 0 ? (
                        <div className="px-3 py-2 text-xs text-gray-400">未找到用户</div>
                      ) : (
                        contacts.map(u => (
                          <div
                            key={u.id}
                            onClick={() => { setSelectedContact(u); setContactSearch('') }}
                            className="flex cursor-pointer items-center gap-2.5 px-3 py-2.5 text-xs hover:bg-gray-50 dark:hover:bg-gray-800"
                          >
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-400 to-purple-500 text-[10px] font-bold text-white">
                              {(u.display_name || u.username || '?').charAt(0).toUpperCase()}
                            </div>
                            <span className="font-medium">{u.display_name || u.username}</span>
                            <span className="text-gray-400">@{u.username}</span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Send button */}
            <button
              onClick={handleSend}
              disabled={!selected || !selectedContact || sending}
              className="mt-auto flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 text-sm font-bold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
            >
              {sending ? (
                '发送中...'
              ) : (
                <>
                  <span>发送给</span>
                  <span className="max-w-[120px] truncate">
                    {selectedContact ? (selectedContact.display_name || selectedContact.username) : '...'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
