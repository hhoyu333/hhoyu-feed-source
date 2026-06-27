import * as fs from 'fs'
import * as http from 'http'
import * as https from 'https'
import * as path from 'path'
import { URL } from 'url'

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
}

function isProxyPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/') || pathname === '/uploads' || pathname.startsWith('/uploads/')
}

function localizeSetCookie(value: string): string {
  return value
    .replace(/;\s*secure/ig, '')
    .replace(/;\s*domain=[^;]*/ig, '')
}

function sendStatic(res: http.ServerResponse, filePath: string): void {
  const ext = path.extname(filePath).toLowerCase()
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream')
  res.setHeader('Cache-Control', ext === '.html' ? 'no-store' : 'public, max-age=31536000, immutable')
  fs.createReadStream(filePath).pipe(res)
}

function proxyRequest(targetBase: URL, req: http.IncomingMessage, res: http.ServerResponse): void {
  const target = new URL(req.url || '/', targetBase)
  const headers = { ...req.headers, host: target.host }
  delete headers['connection']

  const proxy = https.request({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port || 443,
    path: `${target.pathname}${target.search}`,
    method: req.method,
    headers,
  }, proxyRes => {
    const responseHeaders = { ...proxyRes.headers }
    const setCookie = responseHeaders['set-cookie']
    if (Array.isArray(setCookie)) {
      responseHeaders['set-cookie'] = setCookie.map(localizeSetCookie)
    }
    res.writeHead(proxyRes.statusCode || 502, responseHeaders)
    proxyRes.pipe(res)
  })

  proxy.on('error', error => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
    }
    res.end(JSON.stringify({ error: `Desktop proxy failed: ${error.message}` }))
  })

  req.pipe(proxy)
}

export function startBundledRendererServer(rendererDir: string, serverUrl: string): Promise<{ url: string; close: () => Promise<void> }> {
  const targetBase = new URL(serverUrl)
  const indexPath = path.join(rendererDir, 'index.html')

  const server = http.createServer((req, res) => {
    try {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1')
      if (isProxyPath(parsed.pathname)) {
        proxyRequest(targetBase, req, res)
        return
      }

      const relativePath = parsed.pathname === '/' ? 'index.html' : decodeURIComponent(parsed.pathname.slice(1))
      const resolvedPath = path.resolve(rendererDir, relativePath)
      if (!resolvedPath.startsWith(path.resolve(rendererDir))) {
        res.writeHead(403)
        res.end('Forbidden')
        return
      }

      if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
        sendStatic(res, resolvedPath)
        return
      }

      sendStatic(res, indexPath)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(message)
    }
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      const address = server.address()
      if (!address || typeof address === 'string') {
        reject(new Error('Unable to bind bundled renderer server'))
        return
      }
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: () => new Promise<void>(done => server.close(() => done())),
      })
    })
  })
}
