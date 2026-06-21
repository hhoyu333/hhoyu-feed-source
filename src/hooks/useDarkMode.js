import { useState, useEffect, useCallback } from 'react'

const DARK_MODE_KEY = 'hhyou-dark-mode'

export function useDarkMode() {
  const [dark, setDark] = useState(() => {
    try {
      const saved = localStorage.getItem(DARK_MODE_KEY)
      if (saved !== null) return saved === 'true'
    } catch {}
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  })

  useEffect(() => {
    const root = document.documentElement
    if (dark) {
      root.classList.add('dark')
    } else {
      root.classList.remove('dark')
    }
    try { localStorage.setItem(DARK_MODE_KEY, String(dark)) } catch {}
  }, [dark])

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const handler = (e) => {
      try {
        const saved = localStorage.getItem(DARK_MODE_KEY)
        if (saved === null) setDark(e.matches)
      } catch {}
    }
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])

  const toggle = useCallback(() => setDark(d => !d), [])

  return { dark, toggle }
}
