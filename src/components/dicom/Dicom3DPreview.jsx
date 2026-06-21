export default function Dicom3DPreview({ status, onProfessional, onClipping, onPanoramic, busy }) {
  return (
    <section className="p-4">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div>
          <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100">影像查看模式</h2>
          <p className="text-[11px] text-gray-400 mt-1">按 CDX 习惯收敛为 MPR、全景/植入、3D</p>
        </div>
      </div>
      <div className="space-y-2">
        <button onClick={onProfessional} disabled={busy} className="w-full rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50 dark:bg-blue-950/30 p-3 text-left transition-colors hover:border-blue-400 disabled:opacity-45">
          <span className="flex items-center justify-between text-xs font-bold text-blue-700 dark:text-blue-300">
            MPR
            <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] text-white">推荐</span>
          </span>
          <span className="mt-1 block text-[11px] leading-relaxed text-gray-600 dark:text-gray-300">轴位、冠状、矢状和 3D 四窗联动，作为日常 CBCT 浏览主入口。</span>
        </button>
        <button onClick={onPanoramic} disabled={busy} className="w-full rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/20 p-3 text-left transition-colors hover:border-amber-400 disabled:opacity-45">
          <span className="text-xs font-bold text-amber-700 dark:text-amber-300">全景 / 植入</span>
          <span className="mt-1 block text-[11px] leading-relaxed text-gray-600 dark:text-gray-300">整合牙弓 CPR、横断面和神经管定位，作为类似 CDX 全景页的沟通视图。</span>
        </button>
        <button onClick={onClipping} disabled={busy} className="w-full rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/20 p-3 text-left transition-colors hover:border-emerald-400 disabled:opacity-45">
          <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">内部观察 3D</span>
          <span className="mt-1 block text-[11px] leading-relaxed text-gray-600 dark:text-gray-300">用于 3D 颌骨沟通图取景和温和剖开，不承载复杂规划按钮。</span>
        </button>
      </div>
      {status && <p className="mt-3 rounded-lg bg-gray-950 p-3 text-xs leading-relaxed text-blue-300">{status}</p>}
    </section>
  )
}
