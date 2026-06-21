import { useState, useEffect, useCallback, useRef } from 'react'
import { useAuth } from '../context/AuthContext.jsx'

const FOLLOWING_STORAGE_KEY = 'twitter-feed-following-v2'

function loadFollowing() {
  try {
    const saved = localStorage.getItem(FOLLOWING_STORAGE_KEY)
    if (saved) return new Set(JSON.parse(saved))
  } catch {}
  return new Set()
}

export function useFollowing() {
  const { apiCall, user } = useAuth()
  const [following, setFollowing] = useState(loadFollowing)
  const syncedRef = useRef(false)

  // Sync following state from server on login / user change
  useEffect(() => {
    syncedRef.current = false          // reset on user change
    if (!user) return
    syncedRef.current = true
    ;(async () => {
      try {
        const data = await apiCall('/api/users/' + user.id + '/following/check')
        if (data && Array.isArray(data.following)) {
          const serverSet = new Set(data.following.map(id => 'u' + id))
          setFollowing(serverSet)
        }
      } catch {}
    })()
  }, [user?.id])

  useEffect(() => {
    const timer = setTimeout(() => {
      try { localStorage.setItem(FOLLOWING_STORAGE_KEY, JSON.stringify([...following])) } catch {}
    }, 1000)
    return () => clearTimeout(timer)
  }, [following])

  const handleFollow = useCallback(async (userId) => {
    // Optimistic update
    setFollowing(prev => {
      const next = new Set(prev)
      if (next.has(userId)) next.delete(userId)
      else next.add(userId)
      return next
    })

    // Sync to server
    const rawId = parseInt(String(userId).replace('u', ''))
    if (rawId && apiCall) {
      try {
        const result = await apiCall('/api/users/' + rawId + '/follow', { method: 'POST' })
        // If server says unfollowed but we still have it, revert
        if (!result.following) {
          setFollowing(prev => {
            const next = new Set(prev)
            next.delete(userId)
            return next
          })
        }
      } catch {
        // Revert on error
        setFollowing(prev => {
          const next = new Set(prev)
          // Toggle back
          if (next.has(userId)) next.delete(userId)
          else next.add(userId)
          return next
        })
      }
    }
  }, [apiCall])

  const isFollowing = useCallback((userId) => following.has(userId), [following])

  return { following, handleFollow, isFollowing }
}
