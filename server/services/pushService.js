// ── Web Push Service ──
// Sends browser push notifications to subscribed users.
// Called from notification-creation points: like, reply, follow, share, gift.

const webpush = require('web-push')
const db = require('../db')

// VAPID keys — generated with: npx web-push generate-vapid-keys
// For production, move to env vars.
const VAPID_KEYS = {
  publicKey: 'BEl62iPQLB7N4mDXEhNvWNZqU8GHPXN6lPzKqP7QWnsGxVJJ8lFjP5mDRoHRN5kEwYkMQlR3tNq8kFvZxW7pLmA',
  privateKey: process.env.VAPID_PRIVATE_KEY || 'CHANGE_ME_in_production',
}

let initialized = false
let disabled = process.env.PUSH_NOTIFICATIONS_ENABLED === 'false'

function init() {
  if (initialized || disabled) return
  if (!process.env.VAPID_PRIVATE_KEY || VAPID_KEYS.privateKey === 'CHANGE_ME_in_production') {
    disabled = true
    return
  }
  try {
    webpush.setVapidDetails(
      'mailto:admin@hhoyu.com',
      VAPID_KEYS.publicKey,
      VAPID_KEYS.privateKey,
    )
    initialized = true
    console.log('[Push] VAPID initialized successfully')
  } catch (err) {
    console.warn('[Push] VAPID initialization failed; push notifications disabled.')
    initialized = false
    disabled = true
  }
}

/**
 * Send a push notification to a user's all subscribed devices.
 * Non-blocking — failures are logged but don't throw.
 */
async function sendPushToUser(userId, payload) {
  init()
  if (disabled || !initialized) return

  const subs = db.prepare(
    'SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?'
  ).all(userId)

  if (!subs.length) return

  const pushPayload = JSON.stringify({
    title: payload.title || 'HHOYU',
    body: payload.body || '你有新的互动',
    icon: '/logo1.png',
    badge: '/logo1.png',
    tag: payload.tag || 'notification',
    data: payload.data || {},
  })

  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        pushPayload,
      )
    } catch (err) {
      // 410 Gone = subscription expired — clean up
      if (err.statusCode === 410) {
        db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(sub.endpoint)
      }
      // Other errors (network, etc.) — silently ignore
    }
  }
}

module.exports = { sendPushToUser }
