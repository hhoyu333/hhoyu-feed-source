import { useState, useEffect, useCallback, useRef } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import useVoiceInput from '../../hooks/useVoiceInput.js'

const DISCLAIMER = '⚠️ AI生成内容仅作为病历草稿，不能替代医生诊断和医疗决策，请医生审核确认后使用。'

const SECTION_LABELS = {
  chiefComplaint: '主诉', presentIllness: '现病史', pastHistory: '既往史',
  oralExam: '口腔检查', imagingFindings: '影像学所见', initialDiagnosis: '初步诊断',
  treatmentAdvice: '治疗建议', procedureRecord: '处置记录', doctorAdvice: '医嘱',
  followUpAdvice: '复诊建议', informedConsent: '知情沟通记录', doctorNotes: '医生备注',
}

const SECTION_ORDER = Object.keys(SECTION_LABELS)

export default function AIMedicalRecordsPage() {
  const { apiCall, user } = useAuth()
  const { toast } = useToast()
  const [templates, setTemplates] = useState([])
  const [records, setRecords] = useState([])
  const [selectedTemplate, setSelectedTemplate] = useState(null)
  const [view, setView] = useState('list')
  const [editRecordId, setEditRecordId] = useState(null)
  const [generating, setGenerating] = useState(false)
  const [polishing, setPolishing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [mode, setMode] = useState('records') // 'records' | 'organize'
  const [organizeResult, setOrganizeResult] = useState(null)

  // Input fields
  const [patientAlias, setPatientAlias] = useState('')
  const [chiefComplaintInput, setChiefComplaintInput] = useState('')
  const [doctorInput, setDoctorInput] = useState('')
  const [examInput, setExamInput] = useState('')
  const [imageNotes, setImageNotes] = useState('')

  // AI result
  const [result, setResult] = useState(null)
  const [editedSections, setEditedSections] = useState({})

  // Voice input
  const voice = useVoiceInput({ continuous: false })
  const [voiceTarget, setVoiceTarget] = useState(null)

  useEffect(() => {
    apiCall('/api/medical-records/templates').then(setTemplates).catch(() => {})
    apiCall('/api/medical-records').then(setRecords).catch(() => {})
  }, [])

  const loadRecords = useCallback(() => {
    apiCall('/api/medical-records').then(setRecords).catch(() => {})
  }, [apiCall])

  const handleSelectTemplate = (t) => {
    setSelectedTemplate(t)
    setResult(null)
    setEditedSections({})
    setEditRecordId(null)
    setPatientAlias('')
    setChiefComplaintInput('')
    setDoctorInput('')
    setExamInput('')
    setImageNotes('')
  }

  const handleVoiceTap = (target) => {
    if (voice.listening) { voice.stop(); return }
    setVoiceTarget(target)
    voice.reset()
    voice.start()
  }

  // Feed voice transcript to active input
  useEffect(() => {
    if (!voice.listening || !voiceTarget) return
    const text = voice.transcript || voice.interim
    if (!text) return
    if (voiceTarget === 'chief') setChiefComplaintInput(text)
    else if (voiceTarget === 'doctor') setDoctorInput(text)
    else if (voiceTarget === 'exam') setExamInput(text)
    else if (voiceTarget === 'image') setImageNotes(text)
  }, [voice.transcript, voice.interim, voice.listening, voiceTarget])

  const handleGenerate = async () => {
    if (!selectedTemplate) { toast('请选择病历模板', 'warning'); return }
    setGenerating(true)
    setResult(null)
    try {
      const data = await apiCall('/api/ai/workflows/run', {
        method: 'POST',
        body: JSON.stringify({
          workflow: 'medical_record_generate',
          input: {
            templateId: selectedTemplate.id,
            templateName: selectedTemplate.name,
            patientAlias: patientAlias || '患者',
            chiefComplaintInput,
            doctorInput,
            examInput,
            imageNotes,
          },
        }),
      })
      const poll = async (taskId) => {
        for (let i = 0; i < 30; i++) {
          await new Promise(r => setTimeout(r, 1000))
          const task = await apiCall(`/api/ai/tasks/${taskId}`)
          if (task.status === 'success') {
            const output = task.output
            setResult(output)
            setEditedSections(SECTION_ORDER.reduce((o, k) => ({ ...o, [k]: output[k] || '' }), {}))
            toast('病历草稿已生成，请审核', 'success')
            return
          }
          if (task.status === 'failed') { toast(task.error || '生成失败', 'error'); return }
        }
        toast('生成超时，请查看任务中心', 'warning')
      }
      if (data?.id) poll(data.id)
    } catch (e) { toast(e.message || '请求失败', 'error') }
    finally { setGenerating(false) }
  }

  const handleOrganizeGenerate = async () => {
    setGenerating(true)
    setOrganizeResult(null)
    try {
      const data = await apiCall('/api/ai/workflows/run', {
        method: 'POST',
        body: JSON.stringify({
          workflow: 'case_organize',
          input: { description: chiefComplaintInput, examination: examInput, diagnosis: doctorInput },
        }),
      })
      const poll = async (taskId) => {
        for (let i = 0; i < 30; i++) {
          await new Promise(r => setTimeout(r, 1000))
          const task = await apiCall(`/api/ai/tasks/${taskId}`)
          if (task.status === 'success') { setOrganizeResult(task.output); toast('整理完成', 'success'); return }
          if (task.status === 'failed') { toast(task.error || '整理失败', 'error'); return }
        }
        toast('超时', 'warning')
      }
      if (data?.id) poll(data.id)
    } catch (e) { toast(e.message || '请求失败', 'error') }
    finally { setGenerating(false) }
  }

  const handlePolish = async () => {
    setPolishing(true)
    try {
      const data = await apiCall('/api/ai/workflows/run', {
        method: 'POST',
        body: JSON.stringify({
          workflow: 'medical_record_polish',
          input: { currentContent: editedSections, doctorNotes: doctorInput },
        }),
      })
      const poll = async (taskId) => {
        for (let i = 0; i < 30; i++) {
          await new Promise(r => setTimeout(r, 1000))
          const task = await apiCall(`/api/ai/tasks/${taskId}`)
          if (task.status === 'success') {
            const output = task.output
            const merged = SECTION_ORDER.reduce((o, k) => ({ ...o, [k]: output[k] || editedSections[k] || '' }), {})
            setEditedSections(merged)
            toast('内容已优化', 'success')
            return
          }
          if (task.status === 'failed') { toast(task.error || '优化失败', 'error'); return }
        }
        toast('优化超时', 'warning')
      }
      if (data?.id) poll(data.id)
    } catch (e) { toast(e.message || '请求失败', 'error') }
    finally { setPolishing(false) }
  }

  const handleSave = async (status) => {
    setSaving(true)
    try {
      const payload = {
        templateId: selectedTemplate?.id || null,
        patientAlias,
        title: `${selectedTemplate?.name || '病历'} - ${patientAlias || '未命名'}`,
        content: editedSections,
        sourceInput: { chiefComplaintInput, doctorInput, examInput, imageNotes },
        aiGenerated: !!result,
        doctorReviewed: status === 'confirmed',
        recordStatus: status,
      }
      if (editRecordId) {
        await apiCall(`/api/medical-records/${editRecordId}`, { method: 'PUT', body: JSON.stringify(payload) })
      } else {
        await apiCall('/api/medical-records', { method: 'POST', body: JSON.stringify(payload) })
      }
      toast(status === 'draft' ? '草稿已保存' : '病历已确认保存', 'success')
      loadRecords()
      setView('list')
    } catch (e) { toast(e.message || '保存失败', 'error') }
    finally { setSaving(false) }
  }

  const handleEdit = (r) => {
    setEditRecordId(r.id)
    setSelectedTemplate(templates.find(t => t.id === r.template_id) || null)
    setPatientAlias(r.patient_alias || '')
    const content = typeof r.content === 'object' ? r.content : {}
    setEditedSections(SECTION_ORDER.reduce((o, k) => ({ ...o, [k]: content[k] || '' }), {}))
    const src = typeof r.source_input_json === 'object' ? r.source_input_json : {}
    setChiefComplaintInput(src.chiefComplaintInput || '')
    setDoctorInput(src.doctorInput || '')
    setExamInput(src.examInput || '')
    setImageNotes(src.imageNotes || '')
    setResult(content)
    setView('edit')
  }

  const handleCopy = () => {
    let text = ''
    for (const key of SECTION_ORDER) {
      if (editedSections[key]) text += `${SECTION_LABELS[key]}：\n${editedSections[key]}\n\n`
    }
    navigator.clipboard?.writeText(text)
    toast('已复制到剪贴板', 'success')
  }

  const handleCopyField = (key) => {
    navigator.clipboard?.writeText(editedSections[key] || '')
    toast(`已复制「${SECTION_LABELS[key]}」`, 'success')
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-gray-400">
        请先登录以使用 AI 电子病历
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-black">
      <header className="sticky top-0 z-10 border-b border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-950">
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <div>
            <h1 className="text-lg font-bold">AI 电子病历助手</h1>
            <p className="text-xs text-amber-600">{DISCLAIMER}</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-full bg-gray-100 p-0.5 text-xs dark:bg-gray-800">
              <button onClick={() => setMode('records')}
                className={`rounded-full px-3 py-1 font-medium transition-colors ${mode === 'records' ? 'bg-white text-blue-600 shadow-sm dark:bg-gray-700' : 'text-gray-500'}`}>
                📋 病历
              </button>
              <button onClick={() => setMode('organize')}
                className={`rounded-full px-3 py-1 font-medium transition-colors ${mode === 'organize' ? 'bg-white text-purple-600 shadow-sm dark:bg-gray-700' : 'text-gray-500'}`}>
                🔖 整理
              </button>
            </div>
            <button onClick={() => { setView(view === 'list' ? 'edit' : 'list'); handleSelectTemplate(null) }}
            className="rounded-full bg-blue-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-blue-700">
            {view === 'list' ? '+ 新建病历' : '返回列表'}
          </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-5xl p-4">
        {view === 'list' ? (
          <div className="space-y-3">
            {records.length === 0 ? (
              <div className="rounded-2xl border-2 border-dashed border-gray-200 p-12 text-center text-sm text-gray-400 dark:border-gray-700">
                暂无病历记录<br />点击右上角「+ 新建病历」
              </div>
            ) : records.map(r => (
              <div key={r.id} className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-950">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="font-bold text-sm">{r.title || '未命名病历'}</h3>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {r.template_name} · {r.patient_alias || r.patient_name || '无患者'} · {r.created_at?.slice(0, 10)}
                    </p>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    r.record_status === 'confirmed' ? 'bg-green-100 text-green-700' :
                    r.record_status === 'synced' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'
                  }`}>
                    {r.record_status === 'confirmed' ? '已确认' : r.record_status === 'synced' ? '已同步' : '草稿'}
                  </span>
                </div>
                {r.ai_generated ? 1 : null && (
                  <p className="mt-1 text-[10px] text-amber-600">🤖 AI辅助生成 · 请审核</p>
                )}
                <div className="mt-3 flex gap-2">
                  <button onClick={() => handleEdit(r)} className="rounded-full bg-gray-100 px-3 py-1 text-xs hover:bg-gray-200">编辑</button>
                  <button onClick={async () => {
                    try { await apiCall(`/api/medical-records/${r.id}`, { method: 'DELETE' }); toast('已删除', 'success'); loadRecords() }
                    catch (e) { toast(e.message || '删除失败', 'error') }
                  }} className="rounded-full bg-red-50 px-3 py-1 text-xs text-red-600 hover:bg-red-100">删除</button>
                  <button onClick={async () => {
                    try {
                      const res = await apiCall(`/api/medical-records/${r.id}/export`, { method: 'POST', body: JSON.stringify({ format: 'json' }) })
                      navigator.clipboard?.writeText(JSON.stringify(res, null, 2))
                      toast('已导出到剪贴板', 'success')
                    } catch (e) { toast(e.message || '导出失败', 'error') }
                  }} className="rounded-full bg-gray-100 px-3 py-1 text-xs">导出</button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <>
            {mode === 'organize' ? (
              /* ── 病例整理模式 ── */
              <div className="max-w-2xl mx-auto space-y-4">
                <div className="rounded-2xl border border-purple-100 bg-purple-50/50 p-4 dark:border-purple-900/50 dark:bg-purple-950/20">
                  <h2 className="text-base font-bold text-purple-900 dark:text-purple-100">🔖 病例整理</h2>
                  <p className="text-xs text-purple-700 dark:text-purple-300">输入病例信息，AI 自动生成标题、摘要、分类、阶段、标签</p>
                </div>

                <InputField label="患者描述 / 主诉" value={chiefComplaintInput} onChange={setChiefComplaintInput} placeholder="如：患者46缺失半年..." voice={voice} voiceTarget={voiceTarget} targetKey="chief" onVoiceTap={handleVoiceTap} />
                <InputField label="检查所见" value={examInput} onChange={setExamInput} placeholder="口内检查所见..." voice={voice} voiceTarget={voiceTarget} targetKey="exam" onVoiceTap={handleVoiceTap} />
                <InputField label="诊断" value={doctorInput} onChange={setDoctorInput} placeholder="初步诊断..." rows={2} />

                <button onClick={handleOrganizeGenerate} disabled={generating}
                  className="w-full rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 py-3 text-sm font-bold text-white shadow-lg hover:shadow-xl disabled:opacity-50">
                  {generating ? '🤖 AI 整理中...' : '🤖 AI 智能整理'}
                </button>

                {organizeResult && (
                  <div className="space-y-3 rounded-2xl border border-purple-100 bg-white p-5 dark:border-purple-900 dark:bg-gray-950">
                    <div className="flex justify-between items-center">
                      <h3 className="text-sm font-bold text-purple-900">📋 整理结果</h3>
                      <button onClick={() => { navigator.clipboard?.writeText(JSON.stringify(organizeResult, null, 2)); toast('已复制', 'success') }}
                        className="text-xs text-gray-400 hover:text-blue-500">📋 复制</button>
                    </div>
                    <div><label className="text-[11px] font-bold text-gray-500">标题</label><p className="mt-0.5 text-sm font-semibold">{organizeResult.title}</p></div>
                    <div><label className="text-[11px] font-bold text-gray-500">摘要</label><p className="mt-0.5 text-sm leading-relaxed text-gray-700 dark:text-gray-300">{organizeResult.summary}</p></div>
                    <div className="flex gap-3">
                      <div className="flex-1"><label className="text-[11px] font-bold text-gray-500">分类</label><p className="mt-0.5"><span className="inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-medium text-blue-700">{organizeResult.classification}</span></p></div>
                      <div className="flex-1"><label className="text-[11px] font-bold text-gray-500">阶段</label><p className="mt-0.5"><span className="inline-block rounded-full bg-purple-100 px-3 py-1 text-xs font-medium text-purple-700">{organizeResult.stage}</span></p></div>
                    </div>
                    <div><label className="text-[11px] font-bold text-gray-500">标签</label><div className="mt-1 flex flex-wrap gap-1.5">{(organizeResult.tags || []).map(tag => (
                      <span key={tag} className="inline-block rounded-full bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700">#{tag}</span>
                    ))}</div></div>
                  </div>
                )}
              </div>
            ) : !selectedTemplate ? (
              <div>
                <h2 className="mb-3 text-sm font-bold text-gray-600">选择病历模板</h2>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {templates.map(t => (
                    <div key={t.id} onClick={() => handleSelectTemplate(t)}
                      className="cursor-pointer rounded-2xl border border-gray-200 bg-white p-4 transition-all hover:border-blue-300 hover:shadow-sm dark:border-gray-800 dark:bg-gray-950">
                      <h3 className="text-sm font-bold">{t.name}</h3>
                      <p className="mt-1 text-xs text-gray-500">{t.description}</p>
                      <p className="mt-2 text-[10px] text-gray-400">{JSON.parse(t.sections).length} 个章节</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-4 lg:flex-row">
                {/* Left: Input */}
                <div className="flex-1 space-y-3">
                  <div className="rounded-2xl border border-blue-100 bg-blue-50/50 p-4 dark:border-blue-900/50 dark:bg-blue-950/20">
                    <h2 className="text-base font-bold text-blue-900 dark:text-blue-100">{selectedTemplate.name}</h2>
                    <p className="text-xs text-blue-700 dark:text-blue-300">{selectedTemplate.description}</p>
                  </div>

                  <InputField label="患者别名" value={patientAlias} onChange={setPatientAlias} placeholder="用于隐私保护，如'患者A'" rows={1} small />
                  <InputField label="主诉 / 患者描述" value={chiefComplaintInput} onChange={setChiefComplaintInput}
                    voice={voice} voiceTarget={voiceTarget} targetKey="chief" onVoiceTap={handleVoiceTap}
                    placeholder="如：患者46缺失半年，想做种植" />
                  <InputField label="医生补充说明" value={doctorInput} onChange={setDoctorInput}
                    voice={voice} voiceTarget={voiceTarget} targetKey="doctor" onVoiceTap={handleVoiceTap}
                    placeholder="医生补充的临床信息..." />
                  <InputField label="检查所见" value={examInput} onChange={setExamInput}
                    voice={voice} voiceTarget={voiceTarget} targetKey="exam" onVoiceTap={handleVoiceTap}
                    placeholder="口内检查、牙周检查等结果..." />
                  <InputField label="影像备注" value={imageNotes} onChange={setImageNotes}
                    voice={voice} voiceTarget={voiceTarget} targetKey="image" onVoiceTap={handleVoiceTap}
                    placeholder="CBCT、X光片等影像关键发现..." rows={2} />

                  <button onClick={handleGenerate} disabled={generating}
                    className="w-full rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 py-3 text-sm font-bold text-white shadow-lg transition-all hover:shadow-xl disabled:opacity-50">
                    {generating ? '🤖 AI 生成病历草稿中...' : '🤖 生成病历草稿'}
                  </button>
                  <p className="text-center text-[10px] text-amber-600">{DISCLAIMER}</p>
                </div>

                {/* Right: Result */}
                <div className="flex-1 space-y-3">
                  {!result ? (
                    <div className="flex items-center justify-center rounded-2xl border-2 border-dashed border-gray-200 p-12 text-sm text-gray-400 dark:border-gray-700">
                      填写左侧信息后点击生成
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-bold text-gray-600">病历草稿</h3>
                        <div className="flex gap-2">
                          <button onClick={handlePolish} disabled={polishing}
                            className="rounded-full bg-gray-100 px-3 py-1 text-[11px] hover:bg-gray-200 disabled:opacity-50">
                            {polishing ? '优化中...' : '✨ 优化'}
                          </button>
                          <button onClick={handleCopy}
                            className="rounded-full bg-blue-100 px-3 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-200">
                            📋 一键复制
                          </button>
                        </div>
                      </div>

                      {result.missingInformation?.length > 0 && (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/20">
                          <p className="text-[11px] font-bold text-amber-700">信息不足：</p>
                          {result.missingInformation.map((m, i) => (
                            <p key={i} className="text-[11px] text-amber-600">· {m}</p>
                          ))}
                        </div>
                      )}

                      {SECTION_ORDER.map(key => (
                        <div key={key} className="rounded-2xl border border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-950">
                          <div className="mb-1 flex items-center justify-between">
                            <label className="text-xs font-bold text-gray-600">{SECTION_LABELS[key]}</label>
                            <button onClick={() => handleCopyField(key)}
                              className="text-[10px] text-gray-400 hover:text-blue-500">复制</button>
                          </div>
                          <textarea value={editedSections[key] || ''}
                            onChange={e => setEditedSections(s => ({ ...s, [key]: e.target.value }))}
                            rows={key === 'riskWarnings' || key === 'missingInformation' ? 1 : 3}
                            className="w-full resize-none rounded-xl bg-gray-50 px-3 py-2 text-sm leading-relaxed outline-none focus:ring-2 focus:ring-blue-500 dark:bg-gray-900 dark:text-white" />
                        </div>
                      ))}

                      {result.riskWarnings?.length > 0 && (
                        <div className="rounded-xl border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-950/20">
                          <p className="text-[11px] font-bold text-red-700">⚠️ 风险提醒：</p>
                          {result.riskWarnings.map((w, i) => (
                            <p key={i} className="text-[11px] text-red-600">· {w}</p>
                          ))}
                        </div>
                      )}

                      <div className="rounded-xl bg-amber-50 p-3 text-center text-[10px] text-amber-700 dark:bg-amber-950/20">
                        {DISCLAIMER}
                      </div>

                      {/* Action buttons */}
                      <div className="flex gap-3">
                        <button onClick={() => handleSave('draft')} disabled={saving}
                          className="flex-1 rounded-xl border border-gray-200 bg-white py-2.5 text-sm font-bold hover:bg-gray-50 dark:border-gray-800 dark:bg-gray-950">
                          保存草稿
                        </button>
                        <button onClick={() => handleSave('confirmed')} disabled={saving}
                          className="flex-1 rounded-xl bg-blue-600 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50">
                          {saving ? '保存中...' : '确认保存'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function InputField({ label, value, onChange, placeholder, rows = 3, small, voice, voiceTarget, targetKey, onVoiceTap }) {
  const isActiveVoice = voice?.listening && voiceTarget === targetKey
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-950">
      <div className="mb-1.5 flex items-center justify-between">
        <label className="text-xs font-bold text-gray-600">{label}</label>
        {voice?.supported && onVoiceTap && (
          <button onClick={() => onVoiceTap(targetKey)}
            className={`flex h-7 w-7 items-center justify-center rounded-full text-xs transition-all ${
              isActiveVoice ? 'bg-green-100 text-green-600 scale-110 shadow-lg' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
            }`} title="语音输入">🎤</button>
        )}
      </div>
      <textarea value={value} onChange={e => onChange(e.target.value)}
        placeholder={placeholder} rows={small ? 1 : rows}
        className="w-full resize-none rounded-xl bg-gray-50 px-3 py-2 text-sm leading-relaxed outline-none focus:ring-2 focus:ring-blue-500 dark:bg-gray-900 dark:text-white" />
    </div>
  )
}
