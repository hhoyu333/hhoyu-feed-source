import { z } from 'zod'

// ── Login Schema ──
export const loginSchema = z.object({
  username: z.string().min(1, '请输入用户名'),
  password: z.string().min(1, '请输入密码'),
})

// ── Register Schema (3-step) ──
// Step 1: Account
export const registerAccountSchema = z.object({
  username: z
    .string()
    .min(3, '用户名至少 3 个字符')
    .max(20, '用户名最多 20 个字符')
    .regex(/^[a-zA-Z0-9_\u4e00-\u9fff]+$/, '用户名只允许字母、数字、下划线和中文'),
  password: z
    .string()
    .min(8, '密码至少 8 个字符')
    .max(64, '密码最多 64 个字符')
    .regex(/[a-z]/, '密码必须包含小写字母')
    .regex(/[A-Z]/, '密码必须包含大写字母')
    .regex(/[0-9]/, '密码必须包含数字'),
  confirmPassword: z.string(),
}).refine(data => data.password === data.confirmPassword, {
  message: '两次密码不一致',
  path: ['confirmPassword'],
})

// Step 2: Profile
export const registerProfileSchema = z.object({
  displayName: z
    .string()
    .min(1, '请输入显示名称')
    .max(30, '名称最多 30 个字符'),
  province: z.string().optional().default(''),
  city: z.string().optional().default(''),
})

// Step 3: Agreement
export const registerAgreementSchema = z.object({
  agreeTerms: z.literal(true, { errorMap: () => ({ message: '请同意服务条款' }) }),
})

// ── Full Register (for final submit) ──
export const registerFullSchema = registerAccountSchema
  .merge(registerProfileSchema)
  .merge(registerAgreementSchema)

// ── Password Strength ──
export function getPasswordStrength(password) {
  if (!password) return { score: 0, label: '', color: '' }
  let score = 0
  if (password.length >= 8) score++
  if (password.length >= 12) score++
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++
  if (/[0-9]/.test(password)) score++
  if (/[^a-zA-Z0-9]/.test(password)) score++
  
  const levels = [
    { score: 0, label: '', color: 'bg-gray-200', width: '0%' },
    { score: 1, label: '弱', color: 'bg-red-500', width: '25%' },
    { score: 2, label: '较弱', color: 'bg-orange-500', width: '50%' },
    { score: 3, label: '中等', color: 'bg-yellow-500', width: '75%' },
    { score: 4, label: '强', color: 'bg-green-500', width: '100%' },
    { score: 5, label: '很强', color: 'bg-emerald-500', width: '100%' },
  ]
  return levels[Math.min(score, 5)]
}

// ── Default Values ──
export const DEFAULT_LOGIN = { username: '', password: '' }

export const DEFAULT_REGISTER = {
  username: '', password: '', confirmPassword: '',
  displayName: '', province: '', city: '',
  agreeTerms: false,
}
