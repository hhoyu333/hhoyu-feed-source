import { useState, useEffect, useCallback, useRef } from 'react'
import { generateId } from '../utils.js'

export function useNotifications() {
  const [notifications, setNotifications] = useState([])
  const pollingRef = useRef(null)
  const badgePollRef = useRef(null)

  // Fetch full notifications from API
  const fetchNotifications = useCallback(async (apiCall) => {
    if (!apiCall) return
    try {
      const data = await apiCall('/api/notifications?limit=50')
      if (data) {
        // Always update state, even with empty array (clears stale localStorage)
        setNotifications(data.map(n => ({
          id: n.id,
          type: n.type,
          fromUser: n.fromUser || { displayName: n.fromName, username: n.fromUsername, avatar: n.fromAvatar },
          tweetContent: n.postPreview || '',
          read: n.read,
          time: n.createdAt,
          createdAt: n.createdAt,
          postId: n.postId || null,
        })))
      }
    } catch {}
  }, [])

  // Quick badge polling — only fetches count for the sidebar badge
  const [badgeCount, setBadgeCount] = useState(0)
  const lastBadgePollRef = useRef(0)

  const pollBadgeCount = useCallback(async (apiCall) => {
    if (!apiCall) return
    // Rate-limit: don't poll more than once per 2 seconds
    const now = Date.now()
    if (now - lastBadgePollRef.current < 2000) return
    lastBadgePollRef.current = now
    try {
      const data = await apiCall('/api/notifications/unread-count')
      if (data && typeof data.count === 'number') {
        setBadgeCount(data.count)
      }
    } catch {}
  }, [])

  // Start/stop polling based on apiCall availability
  const startPolling = useCallback((apiCall) => {
    if (pollingRef.current) clearInterval(pollingRef.current)
    if (badgePollRef.current) clearInterval(badgePollRef.current)

    // Initial fetch
    fetchNotifications(apiCall)
    pollBadgeCount(apiCall)

    // Full notification list poll — every 30 seconds (less frequent)
    pollingRef.current = setInterval(() => fetchNotifications(apiCall), 30000)

    // Badge count poll — every 15 seconds (balanced: responsive + low server load)
    badgePollRef.current = setInterval(() => pollBadgeCount(apiCall), 15000)
  }, [fetchNotifications, pollBadgeCount])

  const stopPolling = useCallback(() => {
    if (pollingRef.current) { clearInterval(pollingRef.current); pollingRef.current = null }
    if (badgePollRef.current) { clearInterval(badgePollRef.current); badgePollRef.current = null }
  }, [])

  // Cleanup on unmount
  useEffect(() => {
    return () => { 
      if (pollingRef.current) clearInterval(pollingRef.current)
      if (badgePollRef.current) clearInterval(badgePollRef.current)
    }
  }, [])

  const addNotification = (type, fromUser, tweetPreview) => {
    const n = {
      id: generateId(),
      type,
      fromUser,
      tweetPreview: tweetPreview?.slice(0, 50) || '',
      read: false,
      createdAt: Date.now(),
    }
    setNotifications(prev => [n, ...prev])
    setBadgeCount(prev => prev + 1)
  }

  const markAllRead = (apiCall) => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })))
    setBadgeCount(0)
    if (apiCall) {
      apiCall('/api/notifications/read-all', { method: 'POST' })
        .then(() => fetchNotifications(apiCall))
        .catch(() => pollBadgeCount(apiCall))
    }
  }

  // Local unread count from state (for immediate feedback)
  const unreadCount = notifications.filter(n => !n.read).length

  // Optimistic badge increment — for instant feedback on new-notification events
  const incrementBadge = useCallback(() => {
    setBadgeCount(prev => prev + 1)
  }, [])

  // Use badgeCount from API when available (more accurate), fall back to local count
  const effectiveUnreadCount = badgeCount

  return { notifications, addNotification, markAllRead, unreadCount: effectiveUnreadCount, startPolling, stopPolling, fetchNotifications, pollBadgeCount, incrementBadge }
}
