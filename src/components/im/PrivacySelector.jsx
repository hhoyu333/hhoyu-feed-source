// PrivacySelector.jsx — 病例发送隐私选择器
//
// Three privacy levels for sending case cards to IM:
//   anonymous (默认)  — 只发截图+测量+描述，不含患者身份
//   alias             — 携带患者简称
//   full              — 携带完整患者信息（需二次确认）
//
// Returns: { privacyMode, patientAlias, includeSensitive }
// Caller must check returned privacyMode before proceeding.

import { useState } from 'react'

export const PRIVACY_OPTIONS = [
  {
    id: 'anonymous',
    label: '匿名发送',
    icon: '🛡️',
    desc: '仅发送病例截图、测量结果和描述，不包含患者身份信息。',
    highlight: '推荐 · 默认',
    color: 'border-emerald-500 bg-emerald-50 text-emerald-700',
  },
  {
    id: 'alias',
    label: '患者简称',
    icon: '👤',
    desc: '发送病例截图、测量结果，并携带患者简称（如"张先生"）。',
    highlight: '',
    color: 'border-amber-500 bg-amber-50 text-amber-700',
  },
  {
    id: 'full',
    label: '完整信息',
    icon: '📋',
    desc: '发送病例截图及完整患者信息（姓名、ID、出生日期等）。',
    highlight: '需二次确认',
    color: 'border-red-500 bg-red-50 text-red-700',
  },
]

export default function PrivacySelector({ patientInfo, onConfirm, onCancel }) {
  const [selected, setSelected] = useState('anonymous')
  const [alias, setAlias] = useState('')
  const [showConfirm, setShowConfirm] = useState(false)

  const handleNext = () => {
    if (selected === 'full') {
      setShowConfirm(true)
    } else {
      onConfirm({ privacyMode: selected, patientAlias: selected === 'alias' ? alias : undefined })
    }
  }

  const handleFullConfirm = () => {
    onConfirm({ privacyMode: 'full', patientAlias: alias || undefined })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onCancel}>
      <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl max-w-md w-full mx-4 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        {showConfirm ? (
          /* ── 二次确认：完整信息 ── */
          <div className="p-6">
            <div className="text-center mb-4">
              <div className="w-14 h-14 mx-auto mb-3 bg-red-100 rounded-full flex items-center justify-center">
                <span className="text-2xl">⚠️</span>
              </div>
              <h2 className="text-lg font-bold text-red-700">确认发送完整患者信息</h2>
              <p className="text-sm text-gray-500 mt-2">
                你正在发送包含患者身份信息的病例内容，请确认你已获得授权。
              </p>
            </div>

            {patientInfo && (
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-3 mb-4 text-xs space-y-1">
                <div className="text-gray-400 mb-1">即将发送的信息：</div>
                {patientInfo.patientName && <div><span className="text-gray-500">姓名：</span><span className="font-medium">{patientInfo.patientName}</span></div>}
                {patientInfo.patientId && <div><span className="text-gray-500">患者ID：</span><span className="font-medium">{patientInfo.patientId}</span></div>}
                {patientInfo.birthDate && <div><span className="text-gray-500">出生日期：</span><span className="font-medium">{patientInfo.birthDate}</span></div>}
                {patientInfo.sex && <div><span className="text-gray-500">性别：</span><span className="font-medium">{patientInfo.sex}</span></div>}
                {patientInfo.studyDate && <div><span className="text-gray-500">检查日期：</span><span className="font-medium">{patientInfo.studyDate}</span></div>}
              </div>
            )}

            <div className="flex gap-3">
              <button onClick={() => setShowConfirm(false)} className="flex-1 h-10 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 text-sm font-medium">
                返回修改
              </button>
              <button onClick={handleFullConfirm} className="flex-1 h-10 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-bold">
                确认发送
              </button>
            </div>
          </div>
        ) : (
          /* ── 隐私选择 ── */
          <div className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold">选择隐私级别</h2>
              <button onClick={onCancel} className="w-8 h-8 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 flex items-center justify-center text-gray-400">✕</button>
            </div>

            <div className="space-y-3">
              {PRIVACY_OPTIONS.map(opt => (
                <label key={opt.id} className={`block p-3 rounded-xl border-2 cursor-pointer transition-all ${
                  selected === opt.id ? opt.color : 'border-gray-200 dark:border-gray-700 hover:border-gray-300'
                }`}>
                  <input type="radio" name="privacy" value={opt.id} checked={selected === opt.id}
                    onChange={() => setSelected(opt.id)} className="sr-only" />
                  <div className="flex items-start gap-3">
                    <span className="text-xl mt-0.5">{opt.icon}</span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm">{opt.label}</span>
                        {opt.highlight && <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/60 font-medium">{opt.highlight}</span>}
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">{opt.desc}</p>
                    </div>
                  </div>
                </label>
              ))}
            </div>

            {selected === 'alias' && (
              <div className="mt-3">
                <label className="text-xs text-gray-500 mb-1 block">患者简称（如「张先生」）</label>
                <input type="text" value={alias} onChange={e => setAlias(e.target.value)}
                  placeholder="输入患者简称..." maxLength={10}
                  className="w-full px-3 py-2 border border-gray-200 dark:border-gray-600 rounded-lg text-sm bg-gray-50 dark:bg-gray-800 outline-none focus:ring-1 focus:ring-amber-500" />
              </div>
            )}

            <button onClick={handleNext}
              className="w-full mt-4 h-11 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm transition-colors">
              {selected === 'full' ? '下一步：确认信息' : '确认发送'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
