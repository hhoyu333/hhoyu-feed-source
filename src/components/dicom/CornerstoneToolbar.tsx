const TOOLS = [
  { id: 'windowLevel', label: '窗宽窗位', hint: '调节显示对比度 (快捷键 1/2/3)' },
  { id: 'pan', label: '平移', hint: '拖动图像位置' },
  { id: 'zoom', label: '缩放', hint: '放大/缩小视图' },
  { id: 'length', label: '长度测量', hint: '测量两点距离' },
  { id: 'angle', label: '角度测量', hint: '测量两线夹角' },
]

type Props = {
  activeTool: string
  disabled?: boolean
  onSelectTool: (toolId: string) => void
  onReset: () => void
}

export default function CornerstoneToolbar({ activeTool, disabled = false, onSelectTool, onReset }: Props) {
  return (
    <div className="border-b border-gray-800 px-3 py-2 flex flex-wrap items-center gap-2 text-xs text-gray-200">
      {TOOLS.map(tool => (
        <button
          key={tool.id}
          type="button"
          disabled={disabled}
          onClick={() => onSelectTool(tool.id)}
          title={tool.hint}
          className={`h-8 px-3 rounded-md border transition-colors disabled:opacity-45 ${
            activeTool === tool.id
              ? 'bg-blue-600 border-blue-500 text-white'
              : 'bg-gray-900 border-gray-700 hover:bg-gray-800'
          }`}
        >
          {tool.label}
        </button>
      ))}
      <button
        type="button"
        disabled={disabled}
        onClick={onReset}
        className="h-8 px-3 rounded-md border border-gray-700 bg-gray-900 hover:bg-gray-800 disabled:opacity-45"
      >
        重置
      </button>
      <span className="text-gray-500 ml-auto">滚轮切片 · 测量自动保存</span>
    </div>
  )
}
