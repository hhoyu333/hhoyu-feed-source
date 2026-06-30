import { useEffect, useRef, useCallback } from 'react'

/**
 * useWebSocket — shared WebSocket hook with exponential backoff.
 *
 * ⭐ S4 fix: Authentication via httpOnly cookie (sent automatically by browser
 * on WebSocket upgrade). No localStorage token needed.
 *
 * Usage:
 *   const { send } = useWebSocket({
 *     onNotification: () => pollBadgeCount(apiCall),
 *     onMessage: (data) => { ... },
 *   })
 *
 * Features:
 *   - Cookie-based auth (httpOnly — immune to XSS token theft)
 *   - Exponential backoff on reconnect: 2s → 4s → 8s → ... → 60s cap
 *   - Resets backoff on successful connection
 *   - Clean teardown on unmount
 */

const INITIAL_BACKOFF = 2000
const MAX_BACKOFF = 60000
const BACKOFF_MULTIPLIER = 2

export function useWebSocket({ onNotification, onMessage, onConnect, onDisconnect } = {}) {
  const wsRef = useRef(null)
  const mountedRef = useRef(true)
  const backoffRef = useRef(INITIAL_BACKOFF)
  const timerRef = useRef(null)
  const handlersRef = useRef({ onNotification, onMessage, onConnect, onDisconnect })

  // Keep handler refs fresh without re-creating the WS
  handlersRef.current = { onNotification, onMessage, onConnect, onDisconnect }

  const send = useCallback((data) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(data))
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true

    // Connect to backend WebSocket server
    // In Electron dev or when API is proxied to remote, connect directly to remote WS
    const isDev = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
    // If localhost but also have Electron API, we're in hybrid mode — connect to remote
    const remoteServerUrl = window.electronAPI ? 'wss://www.hhoyu.com' : null
    const wsHost = remoteServerUrl || (isDev ? 'localhost:3000' : window.location.host)
    const wsProtocol = remoteServerUrl ? 'wss' : (isDev ? 'ws' : (window.location.protocol === 'https:' ? 'wss' : 'ws'))
    const wsUrl = remoteServerUrl || `${wsProtocol}://${wsHost}`

    const handleMessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        const h = handlersRef.current
        if (data.type === 'new_notification') h.onNotification?.()
        else if (data.type === 'new_message' || data.type === 'message:new') h.onMessage?.(data)
      } catch { /* ignore malformed messages */ }
    }

    const connect = () => {
      if (!mountedRef.current) return

      try {
        const ws = new WebSocket(wsUrl)
        wsRef.current = ws

        ws.onopen = () => {
          // ⭐ S4 fix: httpOnly cookie auto-sent on upgrade — no auth message needed
          // Server reads cookie from upgrade request headers
          // Reset backoff on successful connection
          backoffRef.current = INITIAL_BACKOFF
          handlersRef.current.onConnect?.()
        }

        ws.onmessage = handleMessage

        ws.onclose = () => {
          if (!mountedRef.current) return
          handlersRef.current.onDisconnect?.()
          // Exponential backoff
          const delay = backoffRef.current
          backoffRef.current = Math.min(backoffRef.current * BACKOFF_MULTIPLIER, MAX_BACKOFF)
          timerRef.current = setTimeout(connect, delay)
        }

        ws.onerror = () => {
          // onerror is always followed by onclose — no need to handle separately
        }
      } catch (e) {
        console.warn('[WS] Connection failed:', e.message)
        if (mountedRef.current) {
          timerRef.current = setTimeout(connect, backoffRef.current)
        }
      }
    }

    connect()

    return () => {
      mountedRef.current = false
      clearTimeout(timerRef.current)
      if (wsRef.current) {
        wsRef.current.onclose = null // prevent reconnect on intentional close
        wsRef.current.close()
        wsRef.current = null
      }
    }
  }, []) // intentionally empty — auth via cookie

  return { send, wsRef }
}
