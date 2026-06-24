import { net, safeStorage } from 'electron'
import Store from 'electron-store'
import { trustedHandle } from './guard'

interface StoredAuth {
  token?: string
  protectedToken: string
  user: Record<string, unknown>
  serverUrl: string
}

const store = new Store<StoredAuth>({
  name: 'auth',
  clearInvalidConfig: true,
  defaults: {
    protectedToken: '',
    user: {},
    serverUrl: 'https://www.hhoyu.com',
  },
})

function protectToken(token: string): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('系统凭据保护服务暂不可用，无法安全保存登录状态')
  }
  store.set('protectedToken', safeStorage.encryptString(token).toString('base64'))
  store.delete('token')
}

function readToken(): string | null {
  const protectedToken = store.get('protectedToken')
  if (protectedToken && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(protectedToken, 'base64'))
    } catch {
      store.delete('protectedToken')
    }
  }

  // Migrate tokens written by older desktop builds.
  const legacyToken = store.get('token')
  if (legacyToken && safeStorage.isEncryptionAvailable()) {
    protectToken(legacyToken)
    return legacyToken
  }
  return null
}

export function registerAuthHandlers(): void {
  trustedHandle('auth:login', async (_event, username: string, password: string) => {
    const serverUrl = store.get('serverUrl')
    const response = await net.fetch(`${serverUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })

    if (!response.ok) {
      const body = await response.json().catch(() => ({}))
      throw new Error((body as { error?: string }).error || '登录失败')
    }

    const data = (await response.json()) as { token: string; user: Record<string, unknown> }
    protectToken(data.token)
    store.set('user', data.user)
    return data
  })

  trustedHandle('auth:get-token', () => {
    return readToken()
  })

  trustedHandle('auth:set-token', (_event, token: string) => {
    protectToken(token)
  })

  trustedHandle('auth:clear-token', () => {
    store.delete('token')
    store.delete('protectedToken')
    store.delete('user')
  })

  trustedHandle('auth:get-user', () => {
    const user = store.get('user')
    return user && Object.keys(user).length > 0 ? user : null
  })
}
