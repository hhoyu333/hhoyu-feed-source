import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { isElectron } from '../hooks/useDesktopBridge'

const AuthContext = createContext(null)
const API = ''

// ⭐ S4 fix: rely on httpOnly cookie for auth — no localStorage token
// Browser automatically sends the cookie with credentials: 'include'
// On 401, try refreshing the access token via long-lived refresh cookie (24h vs 30d)
let refreshPromise = null
let csrfPromise = null

function readCookie(name) {
  return document.cookie
    .split('; ')
    .find(row => row.startsWith(name + '='))
    ?.split('=')[1]
}

async function getCsrfToken() {
  const existing = readCookie('csrf_token')
  if (existing) return decodeURIComponent(existing)
  if (!csrfPromise) {
    csrfPromise = fetch('/api/csrf', { credentials: 'include' })
      .then(r => r.ok ? r.json() : null)
      .then(data => data?.csrfToken || readCookie('csrf_token') || '')
      .finally(() => { csrfPromise = null })
  }
  return csrfPromise
}

function isCsrfExempt(path) {
  return [
    '/api/auth/login',
    '/api/auth/register',
    '/api/auth/refresh',
    '/api/auth/send-sms-code',
    '/api/auth/verify-sms-code',
    '/api/auth/send-email-code',
    '/api/auth/verify-email-code',
  ].some(p => path.startsWith(p))
}

async function apiCall(path, options = {}) {
  const isFormData = options.body instanceof FormData
  const method = (options.method || 'GET').toUpperCase()
  const headers = isFormData
    ? { ...options.headers }
    : { 'Content-Type': 'application/json', ...options.headers }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !isCsrfExempt(path)) {
    headers['X-CSRF-Token'] = await getCsrfToken()
  }
  const res = await fetch(API + path, { ...options, headers, credentials: 'include' })

  // On 401, try refreshing the token once
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    if (!refreshPromise) {
      refreshPromise = fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' })
        .then(r => r.ok)
        .catch(() => false)
        .finally(() => { refreshPromise = null })
    }
    const refreshed = await refreshPromise
    if (refreshed) {
      // Retry original request with new access token
      const retryRes = await fetch(API + path, { ...options, headers, credentials: 'include' })
      const text = await retryRes.text()
      let data
      try { data = JSON.parse(text) } catch {
        throw new Error(`服务器返回格式错误 (HTTP ${retryRes.status})`)
      }
      if (!retryRes.ok) throw new Error(data.error || `请求失败 (${retryRes.status})`)
      return data
    }
  }

  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch {
    throw new Error(`服务器返回格式错误 (HTTP ${res.status}): ${text.slice(0, 200)}`)
  }
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`)
  return data
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const queryClient = useQueryClient()

  // On mount: try restoring session from httpOnly cookie via /api/auth/me
  useEffect(() => {
    // ⭐ S4 fix: try cookie-based auth — no localStorage check needed
    // credentials: 'include' sends the httpOnly cookie automatically
    fetch('/api/auth/me', { credentials: 'include' })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(u => setUser(u))
      .catch(() => setUser(null))
      .finally(() => setLoading(false))
  }, [])

  const login = useCallback(async (username, password) => {
    const data = await apiCall('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) })
    // Server sets httpOnly cookie which Chromium stores automatically.
    // In Electron: also persist to encrypted local store for native features.
    if (isElectron() && window.electronAPI && data.token) {
      window.electronAPI.auth.setToken(data.token).catch(() => {})
    }
    const fullUser = await apiCall('/api/auth/me')
    setUser(fullUser)
    queryClient.invalidateQueries({ queryKey: ['feed'] })
    return fullUser
  }, [queryClient])

  const register = useCallback(async (form) => {
    const data = await apiCall('/api/auth/register', { method: 'POST', body: JSON.stringify(form) })
    // ⭐ S4 fix: server sets httpOnly cookie — no localStorage needed
    const fullUser = await apiCall('/api/auth/me')
    setUser(fullUser)
    queryClient.invalidateQueries({ queryKey: ['feed'] })
    return fullUser
  }, [queryClient])

  const logout = useCallback(async () => {
    try {
      await apiCall('/api/auth/logout', { method: 'POST' })
    } catch {
      // Even if server call fails, clear local state
    }
    // Electron: clear encrypted token store
    if (isElectron() && window.electronAPI) {
      window.electronAPI.auth.clearToken().catch(() => {})
    }
    setUser(null)
    queryClient.invalidateQueries({ queryKey: ['feed'] })
    queryClient.clear()
    queryClient.setQueryData(['feed'], [])
  }, [queryClient])

  const isRole = useCallback((role) => {
    if (!user) return false
    const hierarchy = { admin: 4, provincial: 3, city: 2, user: 1 }
    return (hierarchy[user.role] || 0) >= (hierarchy[role] || 0)
  }, [user])

  return (
    <AuthContext.Provider value={{ user, loading, setUser, login, register, logout, isRole, apiCall }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
