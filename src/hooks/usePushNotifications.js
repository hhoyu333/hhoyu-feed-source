import { useState, useEffect, useCallback } from 'react'

// VAPID public key — generated with: npx web-push generate-vapid-keys
// For production, move to server env. This key is safe to be public.
const VAPID_PUBLIC_KEY = 'BEl62iPQLB7N4mDXEhNvWNZqU8GHPXN6lPzKqP7QWnsGxVJJ8lFjP5mDRoHRN5kEwYkMQlR3tNq8kFvZxW7pLmA'

const SUBSCRIPTION_STORAGE_KEY = 'hhoyu-push-subscription'

export function usePushNotifications(apiCall, isLoggedIn) {
  const [permission, setPermission] = useState(() => {
    try { return typeof Notification !== 'undefined' ? Notification.permission : 'denied' }
    catch { return 'denied' }
  })
  const [subscribed, setSubscribed] = useState(false)

  // Register service worker on mount
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return

    navigator.serviceWorker.register('/sw.js')
      .then(reg => console.log('[SW] Registered:', reg.scope))
      .catch(err => console.warn('[SW] Registration failed:', err))
  }, [])

  // Check existing subscription
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !isLoggedIn) return

    navigator.serviceWorker.ready.then(async (reg) => {
      const sub = await reg.pushManager.getSubscription()
      setSubscribed(!!sub)
    })
  }, [isLoggedIn])

  // Request permission + subscribe
  const subscribe = useCallback(async () => {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      return { error: '浏览器不支持通知' }
    }

    const perm = await Notification.requestPermission()
    setPermission(perm)

    if (perm !== 'granted') {
      return { error: '通知权限被拒绝' }
    }

    const reg = await navigator.serviceWorker.ready
    let sub
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      })
    } catch (e) {
      console.error('[Push] subscribe failed:', e.message)
      return { error: '通知订阅失败: ' + (e.message || '未知错误') }
    }

    // Store locally
    try { localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify(sub)) } catch {}

    // Send to server
    if (apiCall) {
      try {
        await apiCall('/api/push/subscribe', {
          method: 'POST',
          body: JSON.stringify({ subscription: sub }),
        })
      } catch (e) { /* server might not support yet */ }
    }

    setSubscribed(true)
    return { success: true }
  }, [apiCall])

  const unsubscribe = useCallback(async () => {
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    if (sub) {
      await sub.unsubscribe()
      localStorage.removeItem(SUBSCRIPTION_STORAGE_KEY)
      if (apiCall) {
        apiCall('/api/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {})
      }
    }
    setSubscribed(false)
  }, [apiCall])

  return { permission, subscribed, subscribe, unsubscribe }
}

// Convert VAPID key from base64 to Uint8Array
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}
