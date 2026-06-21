// 素材协作侧栏内容 — 在私信页的右侧栏展示
// 由 App.jsx（桌面右侧栏）和 MessagesPage（移动端 bottom sheet）共用

export default function MaterialSidebarContent({ compact }) {
  const spacing = compact ? 'p-3' : 'p-4'
  return (
    <div className={`space-y-3 ${compact ? '' : 'p-4'}`}>
      <div className={`rounded-2xl border border-blue-100 bg-blue-50/60 ${spacing} dark:border-blue-900/50 dark:bg-blue-950/30`}>
        <h3 className="text-xs font-bold text-blue-950 dark:text-blue-100">素材协作</h3>
        <p className="mt-1.5 text-xs leading-relaxed text-blue-800/80 dark:text-blue-200/70">
          建议从素材库发送已确认的截图、STL、视频或病例说明，避免误传原始病例。
        </p>
      </div>
      <div className={`rounded-2xl border border-gray-200 ${spacing} dark:border-gray-800`}>
        <h3 className="text-xs font-bold">本会话素材</h3>
        <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
          后续会汇总当前会话中的沟通截图、STL、AI 图和视频，方便再次转发或保存。
        </p>
      </div>
    </div>
  )
}
