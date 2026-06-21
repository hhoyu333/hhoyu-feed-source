function providerError(message, code, status = 502) {
  return Object.assign(new Error(message), { code, status })
}

async function postJson(url, apiKey, payload, timeoutMs, providerName, extraHeaders = {}) {
  let lastError
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          ...extraHeaders,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        const error = providerError(`${providerName} 服务请求失败`, 'AI_PROVIDER_REQUEST_FAILED', response.status)
        if ((response.status === 429 || response.status >= 500) && attempt === 0) {
          lastError = error
          continue
        }
        throw error
      }
      return data
    } catch (error) {
      lastError = error.name === 'AbortError'
        ? providerError(`${providerName} 请求超时`, 'AI_TIMEOUT', 504)
        : error
      if (attempt === 1 || (lastError.status && lastError.status < 500 && lastError.status !== 429)) {
        throw lastError
      }
    } finally {
      clearTimeout(timeout)
    }
  }
  throw lastError
}

function readResponseText(response) {
  if (response.output_text) return response.output_text
  return (response.output || [])
    .flatMap(item => item.content || [])
    .filter(content => content.type === 'output_text')
    .map(content => content.text)
    .join('\n')
}

function readChatText(response) {
  return response.choices?.[0]?.message?.content || ''
}

function parseJsonText(text, fallbackKey) {
  const clean = String(text || '').replace(/^```json\s*|\s*```$/g, '').trim()
  try {
    return JSON.parse(clean)
  } catch {
    return fallbackKey ? { [fallbackKey]: clean } : clean
  }
}

module.exports = { providerError, postJson, readResponseText, readChatText, parseJsonText }
