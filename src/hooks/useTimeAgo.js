import { useState, useEffect } from 'react'
import { formatTimeAgo } from '../utils.js'

export function useTimeAgo(timestamp) {
  const [ago, setAgo] = useState(() => formatTimeAgo(timestamp))

  useEffect(() => {
    let mounted = true
    let timeoutId

    const tick = () => {
      if (!mounted) return
      setAgo(formatTimeAgo(timestamp))
      const diff = Date.now() - timestamp
      const delay = diff < 60000 ? 5000 : 60000
      timeoutId = setTimeout(tick, delay)
    }

    timeoutId = setTimeout(tick, 1000)
    return () => {
      mounted = false
      clearTimeout(timeoutId)
    }
  }, [timestamp])

  return ago
}
