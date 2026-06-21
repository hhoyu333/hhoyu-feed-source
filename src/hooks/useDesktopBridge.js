/**
 * useDesktopBridge — detect Electron environment and expose native APIs
 *
 * In Electron: provides window.electronAPI
 * In Browser: returns null gracefully (all desktop functions become no-ops)
 *
 * @typedef {import('../../desktop/src/renderer/electron-api').ElectronAPI} ElectronAPI
 */

import { useState, useEffect, useCallback } from 'react'

const IS_ELECTRON = typeof window !== 'undefined' && !!window.electronAPI

export function isElectron() {
  return IS_ELECTRON
}

export function useDesktopBridge() {
  /** @type {ElectronAPI | null} */
  const api = IS_ELECTRON ? window.electronAPI : null
  const [platform, setPlatform] = useState('browser')
  const [appVersion, setAppVersion] = useState('')

  useEffect(() => {
    if (!api) return
    api.app.getPlatform().then(setPlatform)
    api.app.getVersion().then(setAppVersion)
  }, [api])

  /** Login via Electron IPC (stores token in encrypted electron-store) */
  const desktopLogin = useCallback(async (username, password) => {
    if (!api) throw new Error('Not running in Electron')
    return api.auth.login(username, password)
  }, [api])

  /** Get stored token from electron-store */
  const getToken = useCallback(async () => {
    if (!api) return null
    return api.auth.getToken()
  }, [api])

  /** Clear stored token */
  const clearToken = useCallback(async () => {
    if (!api) return
    await api.auth.clearToken()
  }, [api])

  /** Get stored user from electron-store */
  const getStoredUser = useCallback(async () => {
    if (!api) return null
    return api.auth.getUser()
  }, [api])

  return {
    isElectron: IS_ELECTRON,
    api,
    platform,
    appVersion,
    desktopLogin,
    getToken,
    clearToken,
    getStoredUser,
  }
}
