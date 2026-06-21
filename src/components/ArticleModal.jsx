import { useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Link from '@tiptap/extension-link'
import Placeholder from '@tiptap/extension-placeholder'
import UserAvatar from './UserAvatar.jsx'
import { useAuth } from '../context/AuthContext.jsx'

const MAX_TITLE_CHARS = 100
const MAX_ARTICLE_CHARS = 30000

function ToolButton({ active = false, disabled = false, onClick, children, title }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`h-8 min-w-8 px-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-40 ${
        active
          ? 'bg-blue-100 text-blue-600 dark:bg-blue-900/50 dark:text-blue-300'
          : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700'
      }`}
    >
      {children}
    </button>
  )
}

export default function ArticleModal({ onPublish, onClose }) {
  const { apiCall } = useAuth()
  const [title, setTitle] = useState('')
  const [shareCost, setShareCost] = useState(0)
  const [publishing, setPublishing] = useState(false)
  const [uploadingImage, setUploadingImage] = useState(false)
  const [error, setError] = useState('')
  const imageInputRef = useRef(null)

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: false }),
      Link.configure({
        autolink: true,
        linkOnPaste: true,
        openOnClick: false,
        HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer nofollow' },
      }),
      Image.configure({ inline: false, allowBase64: false }),
      Placeholder.configure({ placeholder: '开始写正文，可在段落之间插入已审核图片...' }),
    ],
    content: '',
    editorProps: {
      attributes: {
        class: 'article-editor-content min-h-[420px] px-6 py-5 outline-none text-gray-900 dark:text-gray-100',
      },
    },
  })

  const bodyText = editor?.getText({ blockSeparator: '\n\n' }).trim() || ''
  const remaining = MAX_ARTICLE_CHARS - bodyText.length
  const canPublish = title.trim() && bodyText && remaining >= 0 && !publishing && !uploadingImage

  const addLink = () => {
    if (!editor) return
    const current = editor.getAttributes('link').href || ''
    const href = window.prompt('输入链接地址', current)
    if (href === null) return
    if (!href.trim()) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
      return
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: href.trim() }).run()
  }

  const handleImageSelect = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !editor) return
    setUploadingImage(true)
    setError('')
    try {
      const formData = new FormData()
      formData.append('image', file, file.name || 'article-image')
      const result = await apiCall('/api/article-images', { method: 'POST', body: formData, headers: {} })
      editor.chain().focus().setImage({ src: result.url, alt: file.name || '文章图片' }).run()
    } catch (err) {
      setError(err.message || '图片审核或上传失败')
    } finally {
      setUploadingImage(false)
    }
  }

  const handlePublish = async () => {
    if (!canPublish || !editor) return
    setPublishing(true)
    setError('')
    try {
      const ok = await onPublish({
        articleTitle: title.trim(),
        articleHtml: editor.getHTML(),
        articleText: bodyText,
        shareCost,
      })
      if (ok) onClose()
      else setError('文章发布失败，请重试')
    } catch (err) {
      setError(err.message || '文章发布失败，请重试')
    } finally {
      setPublishing(false)
    }
  }

  return (
    <div className="hidden lg:flex fixed inset-0 z-[95] items-center justify-center bg-black/45 backdrop-blur-sm p-8">
      <div className="w-full max-w-5xl h-[calc(100vh-4rem)] bg-white dark:bg-gray-900 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <header className="h-16 px-6 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <UserAvatar user={{ displayName: '你' }} size="sm" />
            <div>
              <h2 className="font-bold text-gray-900 dark:text-white">写文章</h2>
              <p className="text-xs text-gray-400">长图文内容将在审核通过后发布</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <select
              value={shareCost}
              onChange={(event) => setShareCost(Number(event.target.value))}
              className="text-xs bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-full px-3 py-2 text-gray-600 dark:text-gray-300 outline-none"
            >
              <option value="0">免费分享</option>
              <option value="5">5 徽章</option>
              <option value="10">10 徽章</option>
              <option value="20">20 徽章</option>
              <option value="50">50 徽章</option>
            </select>
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full">取消</button>
            <button
              type="button"
              onClick={handlePublish}
              disabled={!canPublish}
              className="px-6 py-2 bg-blue-500 hover:bg-blue-600 disabled:bg-blue-200 dark:disabled:bg-blue-900 text-white font-bold text-sm rounded-full transition-colors"
            >
              {publishing ? '发布中...' : '发布文章'}
            </button>
          </div>
        </header>

        <div className="px-8 pt-6 pb-3">
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value.slice(0, MAX_TITLE_CHARS))}
            placeholder="文章标题"
            className="w-full text-3xl font-bold bg-transparent text-gray-900 dark:text-white placeholder-gray-300 dark:placeholder-gray-600 outline-none"
          />
          <div className="mt-2 text-right text-xs text-gray-400">{title.length}/{MAX_TITLE_CHARS}</div>
        </div>

        <div className="mx-8 flex items-center gap-1 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-2 py-2 shrink-0">
          <ToolButton title="二级标题" active={editor?.isActive('heading', { level: 2 })} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}>H2</ToolButton>
          <ToolButton title="三级标题" active={editor?.isActive('heading', { level: 3 })} onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}>H3</ToolButton>
          <ToolButton title="加粗" active={editor?.isActive('bold')} onClick={() => editor?.chain().focus().toggleBold().run()}><strong>B</strong></ToolButton>
          <ToolButton title="斜体" active={editor?.isActive('italic')} onClick={() => editor?.chain().focus().toggleItalic().run()}><em>I</em></ToolButton>
          <ToolButton title="删除线" active={editor?.isActive('strike')} onClick={() => editor?.chain().focus().toggleStrike().run()}><span className="line-through">S</span></ToolButton>
          <ToolButton title="无序列表" active={editor?.isActive('bulletList')} onClick={() => editor?.chain().focus().toggleBulletList().run()}>列表</ToolButton>
          <ToolButton title="有序列表" active={editor?.isActive('orderedList')} onClick={() => editor?.chain().focus().toggleOrderedList().run()}>编号</ToolButton>
          <ToolButton title="引用" active={editor?.isActive('blockquote')} onClick={() => editor?.chain().focus().toggleBlockquote().run()}>引用</ToolButton>
          <ToolButton title="插入链接" active={editor?.isActive('link')} onClick={addLink}>链接</ToolButton>
          <ToolButton title="插入图片（先审核后插入）" disabled={uploadingImage} onClick={() => imageInputRef.current?.click()}>
            {uploadingImage ? '审核中...' : '插入图片'}
          </ToolButton>
          <input ref={imageInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageSelect} />
        </div>

        {error && (
          <div className="mx-8 mt-3 px-4 py-2 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-sm">{error}</div>
        )}

        <div className="mx-8 my-4 flex-1 min-h-0 overflow-y-auto rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
          <EditorContent editor={editor} />
        </div>

        <footer className="px-8 pb-4 text-xs flex justify-between text-gray-400 shrink-0">
          <span>标题与正文文字、正文插图均在发布流程中执行审核</span>
          <span className={remaining < 0 ? 'text-red-500 font-medium' : ''}>{bodyText.length}/{MAX_ARTICLE_CHARS}</span>
        </footer>
      </div>
    </div>
  )
}
