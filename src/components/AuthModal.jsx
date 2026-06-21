import { useState, useEffect, useRef, useCallback } from 'react'
import { useForm } from 'react-hook-form'
import { useAuth } from '../context/AuthContext.jsx'
import { REGIONS, PROVINCES } from '../lib/RegionSelector.jsx'

// Inline versions for debugging
const DEFAULT_LOGIN = { username: '', password: '' }
const DEFAULT_REGISTER = { username: '', password: '', confirmPassword: '', displayName: '', agreeTerms: false }

function getPasswordStrength(password) {
  if (!password) return { score: 0, label: '', color: '', width: '0%' }
  let score = 0
  if (password.length >= 8) score++
  if (password.length >= 12) score++
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++
  if (/[0-9]/.test(password)) score++
  if (/[^a-zA-Z0-9]/.test(password)) score++
  const levels = [
    { label: '', color: 'bg-gray-200', width: '0%' },
    { label: '弱', color: 'bg-red-500', width: '25%' },
    { label: '较弱', color: 'bg-orange-500', width: '50%' },
    { label: '中等', color: 'bg-yellow-500', width: '75%' },
    { label: '强', color: 'bg-green-500', width: '100%' },
    { label: '很强', color: 'bg-emerald-500', width: '100%' },
  ]
  return levels[Math.min(score, 5)]
}

function validateUsername(username) {
  if (!username || username.length < 3) return '用户名至少 3 个字符'
  if (username.length > 20) return '用户名最多 20 个字符'
  if (!/^[a-zA-Z0-9_\u4e00-\u9fff]+$/.test(username)) return '用户名只允许字母、数字、下划线和中文'
  return null
}

function validatePassword(password) {
  if (!password || password.length < 8) return '密码至少 8 个字符'
  if (password.length > 64) return '密码最多 64 个字符'
  if (!/[a-z]/.test(password)) return '密码必须包含小写字母'
  if (!/[A-Z]/.test(password)) return '密码必须包含大写字母'
  if (!/[0-9]/.test(password)) return '密码必须包含数字'
  return null
}

function validateConfirm(password, confirm) {
  if (password !== confirm) return '两次密码不一致'
  return null
}

function validateDisplayName(name) {
  if (!name || name.length < 1) return '请输入显示名称'
  if (name.length > 30) return '名称最多 30 个字符'
  return null
}

function validatePhone(phone) {
  if (!phone || !/^1[3-9]\d{9}$/.test(phone)) return '请输入有效的11位手机号码'
  return null
}

function StepIndicator({ step, total }) {
  return (
    <div className="flex items-center justify-center gap-1.5 mb-6">
      {Array.from({ length: total }, (_, i) => i + 1).map(i => (
        <div key={i} className={`h-1.5 rounded-full transition-all duration-300 ${
          i <= step ? 'bg-blue-500 w-8' : 'bg-gray-200 dark:bg-gray-600 w-4'
        }`} />
      ))}
    </div>
  )
}

function PasswordStrength({ password }) {
  const strength = getPasswordStrength(password)
  if (!password) return null
  return (
    <div className="mt-1">
      <div className="h-1.5 bg-gray-200 dark:bg-gray-600 rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all duration-300 ${strength.color}`} style={{ width: strength.width }} />
      </div>
      <p className="text-[10px] text-gray-400 dark:text-gray-500 mt-0.5">密码强度：{strength.label}</p>
    </div>
  )
}

function UsernameStatus({ status, username }) {
  if (!username || username.length < 3) return null
  if (status === 'checking') return <span className="text-yellow-500 text-xs">检查中...</span>
  if (status === 'available') return <span className="text-green-500 text-xs">✓ 可用</span>
  if (status === 'taken') return <span className="text-red-500 text-xs">✗ 已被占用</span>
  return null
}

// Shared input style — used for all text inputs in the modal
const inputBase = 'w-full px-3 py-2.5 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500'
const inputNormal = 'border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white placeholder:text-gray-400 dark:placeholder:text-gray-500'
const inputError = 'border-red-300 bg-red-50 dark:bg-red-900/20'

export default function AuthModal({ onClose, invitedBy }) {
  const { login, register, apiCall } = useAuth()
  const [tab, setTab] = useState(invitedBy ? 'register' : 'login')
  const [step, setStep] = useState(1)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [usernameStatus, setUsernameStatus] = useState(null)
  const checkTimer = useRef(null)

  // ── Phone + SMS state (step 1) ──
  const [phone, setPhone] = useState('')
  const [smsCode, setSmsCode] = useState('')
  const [smsSending, setSmsSending] = useState(false)
  const [smsSent, setSmsSent] = useState(false)
  const [smsError, setSmsError] = useState('')
  const [smsCountdown, setSmsCountdown] = useState(0)
  const countdownRef = useRef(null)

  // ── Step 3: Profile info (optional) ──
  const [userType, setUserType] = useState('tech')
  const [regProvince, setRegProvince] = useState('')
  const [regCity, setRegCity] = useState('')

  const loginForm = useForm({ defaultValues: DEFAULT_LOGIN })
  const regForm = useForm({ defaultValues: DEFAULT_REGISTER })

  const checkUsername = useCallback(async (username) => {
    if (!username || username.length < 3) { setUsernameStatus(null); return }
    setUsernameStatus('checking')
    try {
      const res = await apiCall(`/api/auth/check-username?username=${encodeURIComponent(username)}`)
      setUsernameStatus(res.available ? 'available' : 'taken')
    } catch { setUsernameStatus(null) }
  }, [apiCall])

  const watchedUsername = regForm.watch('username')

  useEffect(() => {
    if (checkTimer.current) clearTimeout(checkTimer.current)
    if (tab === 'register' && step === 2) {
      checkTimer.current = setTimeout(() => checkUsername(watchedUsername), 500)
    }
    return () => { if (checkTimer.current) clearTimeout(checkTimer.current) }
  }, [watchedUsername, tab, step, checkUsername])

  // Cleanup countdown on unmount
  useEffect(() => {
    return () => { if (countdownRef.current) clearInterval(countdownRef.current) }
  }, [])

  // ── Step 1: SMS handlers ──
  const handleSendSms = async () => {
    const pe = validatePhone(phone)
    if (pe) { setSmsError(pe); return }
    setSmsError('')
    setSmsSending(true)
    try {
      await apiCall('/api/auth/send-sms-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone }),
      })
      setSmsSent(true)
      setSmsCountdown(60)
      if (countdownRef.current) clearInterval(countdownRef.current)
      countdownRef.current = setInterval(() => {
        setSmsCountdown(prev => {
          if (prev <= 1) { clearInterval(countdownRef.current); return 0 }
          return prev - 1
        })
      }, 1000)
    } catch (err) {
      setSmsError(err.message || '发送验证码失败')
    } finally {
      setSmsSending(false)
    }
  }

  const handleVerifyAndNext = async () => {
    if (!smsCode || smsCode.length !== 6) { setSmsError('请输入6位验证码'); return }
    setSmsError('')
    setSubmitting(true)
    try {
      const result = await apiCall('/api/auth/verify-sms-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, code: smsCode }),
      })
      if (result.verified) {
        setStep(2)
      } else {
        setSmsError('验证失败，请重试')
      }
    } catch (err) {
      setSmsError(err.message || '验证码错误')
    } finally {
      setSubmitting(false)
    }
  }

  // ── Step 2 → 3: validate account fields, advance ──
  const handleAccountNext = () => {
    const data = regForm.getValues()
    const ue = validateUsername(data.username)
    if (ue) { regForm.setError('username', { message: ue }); return }
    if (usernameStatus === 'checking') { regForm.setError('username', { message: '正在检查用户名，请稍候…' }); return }
    if (usernameStatus === 'taken') { regForm.setError('username', { message: '用户名已被占用' }); return }

    const pe = validatePassword(data.password)
    if (pe) { regForm.setError('password', { message: pe }); return }

    const ce = validateConfirm(data.password, data.confirmPassword)
    if (ce) { regForm.setError('confirmPassword', { message: ce }); return }

    const de = validateDisplayName(data.displayName)
    if (de) { regForm.setError('displayName', { message: de }); return }

    setStep(3)
  }

  // ── Step 3: Register (with or without profile info) ──
  const doRegister = async (withProfile) => {
    const data = regForm.getValues()
    if (!data.agreeTerms) { regForm.setError('agreeTerms', { message: '请同意服务条款' }); setStep(2); return }

    setError('')
    setSubmitting(true)
    try {
      await register({
        username: data.username,
        password: data.password,
        displayName: data.displayName,
        phone,
        smsCode,
        userType: withProfile ? userType : 'tech',
        province: withProfile ? regProvince : '',
        city: withProfile ? regCity : '',
        role: 'user',
        invitedBy: invitedBy || undefined,
      })
      onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  const handleLogin = async (data) => {
    if (!data.username) { loginForm.setError('username', { message: '请输入用户名' }); return }
    if (!data.password) { loginForm.setError('password', { message: '请输入密码' }); return }
    setError('')
    setSubmitting(true)
    try { await login(data.username, data.password); onClose() }
    catch (err) { setError(err.message) }
    finally { setSubmitting(false) }
  }

  const switchTab = (t) => {
    setTab(t); setStep(1); setError(''); setUsernameStatus(null)
    setPhone(''); setSmsCode(''); setSmsSent(false); setSmsError(''); setSmsCountdown(0)
    if (countdownRef.current) clearInterval(countdownRef.current)
    loginForm.reset(DEFAULT_LOGIN); regForm.reset(DEFAULT_REGISTER)
    setUserType('tech'); setRegProvince(''); setRegCity('')
  }

  const { register: reg, formState: { errors: loginErrors } } = loginForm
  const { register: regReg, formState: { errors: regErrors }, watch } = regForm
  const password = watch('password')

  // Inline classes reused across many elements
  const lbl = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1'
  const inp = (err) => `${inputBase} ${err ? inputError : inputNormal}`
  const h3 = 'text-sm font-bold text-gray-500 dark:text-gray-400 mb-1'
  const mute = 'text-xs text-gray-400 dark:text-gray-500'
  const backBtn = 'flex-1 py-2.5 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 font-medium rounded-full hover:bg-gray-50 dark:hover:bg-gray-800'
  const primaryBtn = 'flex-1 py-2.5 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 text-white font-bold rounded-full transition-all active:scale-[0.98]'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={(e) => {
      if (tab === 'register' && step > 1) return
      if (e.target === e.currentTarget) onClose()
    }}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
      <div className="relative bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-sm p-6 animate-fadeIn text-gray-900 dark:text-gray-100 max-h-[90vh] overflow-y-auto">
        <button onClick={onClose} className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
        </button>

        <div className="flex mb-6 bg-gray-100 dark:bg-gray-700 rounded-full p-1">
          {[{ key: 'login', label: '登录' }, { key: 'register', label: '注册' }].map(t => (
            <button key={t.key} onClick={() => switchTab(t.key)}
              className={`flex-1 py-2 rounded-full text-sm font-bold transition-all ${tab === t.key ? 'bg-white dark:bg-gray-600 shadow-sm text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400'}`}>
              {t.label}
            </button>
          ))}
        </div>

        {error && <div className="mb-4 px-3 py-2.5 bg-red-50 dark:bg-red-900/30 border border-red-100 dark:border-red-800 text-red-600 dark:text-red-400 text-sm rounded-xl">{error}</div>}

        {/* LOGIN FORM — unchanged */}
        {tab === 'login' && (
          <form onSubmit={loginForm.handleSubmit(handleLogin)} className="space-y-4 animate-fadeIn">
            <div>
              <label className={lbl}>用户名</label>
              <input {...reg('username')} className={inp(!!loginErrors.username)} />
              {loginErrors.username && <p className="text-red-500 text-xs mt-1">{loginErrors.username.message}</p>}
            </div>
            <div>
              <label className={lbl}>密码</label>
              <input {...reg('password')} type="password" className={inp(!!loginErrors.password)} />
              {loginErrors.password && <p className="text-red-500 text-xs mt-1">{loginErrors.password.message}</p>}
            </div>
            <button type="submit" disabled={submitting}
              className="w-full py-2.5 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 text-white font-bold rounded-full transition-all active:scale-[0.98]">
              {submitting ? '登录中...' : '登录'}
            </button>
          </form>
        )}

        {/* REGISTER FORM — 3-step: phone → account → profile (optional) */}
        {tab === 'register' && (
          <div>
            <StepIndicator step={step} total={3} />

            {/* Invite banner */}
            {invitedBy && step === 1 && (
              <div className="mb-4 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl text-sm text-amber-800 dark:text-amber-200 flex items-center gap-2">
                <span>🎁</span>
                <span>你正通过 <strong>@{invitedBy}</strong> 的邀请注册，注册成功后将额外获得 <strong>20 徽章</strong></span>
              </div>
            )}

            {/* Step 1: Phone Verification */}
            {step === 1 && (
              <div className="space-y-4 animate-fadeIn">
                <h3 className={h3}>手机验证</h3>
                <p className={`${mute} -mt-2`}>根据网络安全法要求，注册需验证手机号码</p>

                {smsError && <div className="px-3 py-2 bg-red-50 dark:bg-red-900/30 border border-red-100 dark:border-red-800 text-red-600 dark:text-red-400 text-xs rounded-lg">{smsError}</div>}

                <div>
                  <label className={lbl}>手机号码</label>
                  <input type="tel" value={phone}
                    onChange={e => setPhone(e.target.value.replace(/\D/g, '').slice(0, 11))}
                    placeholder="请输入11位手机号码" maxLength={11}
                    className={`${inputBase} ${inputNormal}`}
                    disabled={smsSent} />
                </div>

                {!smsSent ? (
                  <button onClick={handleSendSms} disabled={smsSending || phone.length !== 11}
                    className={`w-full ${primaryBtn}`}>
                    {smsSending ? '发送中...' : '发送验证码'}
                  </button>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-green-600 dark:text-green-400">验证码已发送至 {phone}</p>
                    <div>
                      <label className={lbl}>验证码</label>
                      <div className="flex gap-2">
                        <input type="text" value={smsCode}
                          onChange={e => setSmsCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="6位验证码" maxLength={6}
                          className={`flex-1 ${inputBase} ${inputNormal} text-center tracking-[0.5em]`}
                          onKeyDown={e => { if (e.key === 'Enter') handleVerifyAndNext() }} />
                        <button onClick={handleVerifyAndNext}
                          disabled={submitting || smsCode.length !== 6}
                          className="px-4 py-2.5 bg-green-500 hover:bg-green-600 disabled:opacity-50 text-white font-bold rounded-xl transition-all active:scale-[0.98] text-sm">
                          {submitting ? '验证中...' : '验证'}
                        </button>
                      </div>
                    </div>
                    <div className="text-center">
                      {smsCountdown > 0 ? (
                        <span className="text-xs text-gray-400 dark:text-gray-500">{smsCountdown}秒后可重新发送</span>
                      ) : (
                        <button onClick={handleSendSms} disabled={smsSending}
                          className="text-xs text-blue-500 hover:underline">
                          重新发送验证码
                        </button>
                      )}
                    </div>
                    <button onClick={() => { setSmsSent(false); setSmsCode(''); setSmsError('') }}
                      className="w-full text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-300">
                      更换手机号
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Step 2: Account Setup */}
            {step === 2 && (
              <form onSubmit={(e) => { e.preventDefault(); handleAccountNext() }} className="space-y-4 animate-fadeIn">
                <h3 className={h3}>设置账号信息</h3>
                <div className="flex items-center gap-2 text-xs text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-900/20 px-3 py-2 rounded-lg">
                  <span>✓</span> 手机号 {phone} 已通过验证
                  <button type="button" onClick={() => setStep(1)}
                    className="ml-auto text-blue-500 hover:underline">修改</button>
                </div>

                <div>
                  <label className={lbl}>用户名</label>
                  <div className="relative">
                    <input {...regReg('username')} className={inp(!!regErrors.username)} />
                    <div className="absolute right-3 top-1/2 -translate-y-1/2">
                      <UsernameStatus status={usernameStatus} username={watchedUsername} />
                    </div>
                  </div>
                  {regErrors.username && <p className="text-red-500 text-xs mt-1">{regErrors.username.message}</p>}
                </div>

                <div>
                  <label className={lbl}>密码</label>
                  <input {...regReg('password')} type="password" className={inp(!!regErrors.password)} />
                  <PasswordStrength password={password} />
                  {regErrors.password && <p className="text-red-500 text-xs mt-1">{regErrors.password.message}</p>}
                  {!regErrors.password && password && (
                    <div className="mt-1.5 space-y-0.5">
                      {[{ ok: password.length >= 8, label: '至少 8 个字符' },
                        { ok: /[a-z]/.test(password), label: '包含小写字母' },
                        { ok: /[A-Z]/.test(password), label: '包含大写字母' },
                        { ok: /[0-9]/.test(password), label: '包含数字' }
                      ].map((r, i) => (
                        <div key={i} className="flex items-center gap-1.5 text-[11px]">
                          <span className={r.ok ? 'text-green-500' : 'text-gray-300 dark:text-gray-600'}>{r.ok ? '✓' : '○'}</span>
                          <span className={r.ok ? 'text-green-700 dark:text-green-400' : 'text-gray-400 dark:text-gray-500'}>{r.label}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label className={lbl}>确认密码</label>
                  <input {...regReg('confirmPassword')} type="password" className={inp(!!regErrors.confirmPassword)} />
                  {regErrors.confirmPassword && <p className="text-red-500 text-xs mt-1">{regErrors.confirmPassword.message}</p>}
                </div>

                <div>
                  <label className={lbl}>显示名称</label>
                  <input {...regReg('displayName')} className={inp(!!regErrors.displayName)} />
                  {regErrors.displayName && <p className="text-red-500 text-xs mt-1">{regErrors.displayName.message}</p>}
                </div>

                <div className="flex gap-2 pt-1">
                  <button type="button" onClick={() => setStep(1)} className={backBtn}>上一步</button>
                  <button type="submit" className={primaryBtn}>下一步</button>
                </div>
              </form>
            )}

            {/* Step 3: Profile Info (optional) */}
            {step === 3 && (
              <div className="space-y-4 animate-fadeIn">
                <h3 className={h3}>完善资料 <span className="text-xs text-gray-400 font-normal">（选填，可跳过）</span></h3>
                <p className={`${mute} -mt-2`}>完善以下信息可解锁<strong>人才市场</strong>和<strong>招聘功能</strong>，也可注册后随时在个人资料中修改</p>

                {/* User Type */}
                <div>
                  <label className={lbl}>用户类型</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { value: 'tech', label: '医疗技术人员', desc: '查看招聘、发布简历', icon: '🩺' },
                      { value: 'institution', label: '医疗机构', desc: '查看人才库、发布招聘', icon: '🏥' },
                    ].map(opt => {
                      const selected = userType === opt.value
                      return (
                        <button key={opt.value} type="button"
                          onClick={() => setUserType(opt.value)}
                          className={`p-3 rounded-xl border-2 text-left transition-all ${
                            selected ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/30' : 'border-gray-200 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-500'
                          }`}>
                          <div className="text-lg mb-0.5">{opt.icon}</div>
                          <div className="text-sm font-bold text-gray-900 dark:text-gray-100">{opt.label}</div>
                          <div className="text-[10px] text-gray-500 dark:text-gray-400">{opt.desc}</div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Province / City */}
                <div className="flex gap-2">
                  <div className="flex-1">
                    <label className={lbl}>省份</label>
                    <select value={regProvince}
                      onChange={e => { setRegProvince(e.target.value); setRegCity('') }}
                      className={`${inputBase} ${inputNormal} bg-white dark:bg-gray-700`}>
                      <option value="">请选择</option>
                      {PROVINCES.filter(p => p !== '全国').map(p => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex-1">
                    <label className={lbl}>城市</label>
                    <select value={regCity}
                      onChange={e => setRegCity(e.target.value)}
                      disabled={!regProvince}
                      className={`${inputBase} ${inputNormal} bg-white dark:bg-gray-700 disabled:opacity-50`}>
                      <option value="">请选择</option>
                      {(REGIONS[regProvince] || []).map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="checkbox" {...regReg('agreeTerms')}
                    className="mt-0.5 w-4 h-4 rounded border-gray-300 dark:border-gray-600 text-blue-500 focus:ring-blue-500 dark:bg-gray-700" />
                  <span className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                    我已阅读并同意 <a href="/terms" target="_blank" className="text-blue-500 hover:underline" onClick={e => e.stopPropagation()}>服务条款</a> 和 <a href="/privacy" target="_blank" className="text-blue-500 hover:underline" onClick={e => e.stopPropagation()}>隐私政策</a>
                  </span>
                </label>
                {regErrors.agreeTerms && <p className="text-red-500 text-xs">{regErrors.agreeTerms.message}</p>}

                <div className="flex gap-2 pt-1">
                  <button type="button" onClick={() => setStep(2)} className={backBtn}>上一步</button>
                  <button type="button" onClick={() => doRegister(true)} disabled={submitting}
                    className={primaryBtn}>
                    {submitting ? '创建中...' : '创建账号'}
                  </button>
                </div>
                <button type="button" onClick={() => doRegister(false)} disabled={submitting}
                  className="w-full text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 py-1">
                  跳过，稍后完善（可在个人资料中随时修改）
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
