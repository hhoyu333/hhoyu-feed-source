// HHOYU Service Worker — handles push notifications
const CACHE_NAME = 'hhoyu-v1'

self.addEventListener('install', (event) => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(clients.claim())
})

// Push notification handler
self.addEventListener('push', (event) => {
  if (!event.data) return

  try {
    const data = event.data.json()
    const options = {
      body: data.body || '',
      icon: '/logo1.png',
      badge: '/logo1.png',
      data: { url: data.url || '/' },
      vibrate: [200, 100, 200],
      tag: data.tag || 'hhoyu-notification',
      renotify: true,
    }
    event.waitUntil(self.registration.showNotification(data.title || 'HHOYU', options))
  } catch {
    // Fallback for plain text
    event.waitUntil(self.registration.showNotification('HHOYU', {
      body: event.data.text(),
      icon: '/logo1.png',
    }))
  }
})

// Click handler — open the linked URL
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data?.url || '/'
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          return client.focus()
        }
      }
      if (clients.openWindow) return clients.openWindow(url)
    })
  )
})
