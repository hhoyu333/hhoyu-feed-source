import { app } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import * as util from 'util'

const MAX_LOG_SIZE_BYTES = 20 * 1024 * 1024 // 20 MB before rotation
const FLUSH_INTERVAL_MS = 200
const FLUSH_MAX_LINES = 200

let installed = false
let dirEnsured = false
let buffer: string[] = []
let flushTimer: ReturnType<typeof setTimeout> | null = null
// Serialized write chain: avoids interleaved chunks from concurrent flushes.
let writeChain: Promise<void> = Promise.resolve()

function logPath(): string {
  return path.join(app.getPath('userData'), 'HHOYU-Imaging', 'logs', 'desktop.log')
}

function rotatedPath(): string {
  return logPath() + '.1'
}

function ensureDir(): void {
  if (dirEnsured) return
  const dir = path.dirname(logPath())
  fs.mkdirSync(dir, { recursive: true })
  dirEnsured = true
}

/**
 * Rotate the log file if it has grown beyond MAX_LOG_SIZE_BYTES.
 * The current log is renamed to `desktop.log.1` and a new empty log is started.
 */
function rotateIfNeeded(): void {
  const current = logPath()
  try {
    if (fs.existsSync(current) && fs.statSync(current).size > MAX_LOG_SIZE_BYTES) {
      const rotated = rotatedPath()
      if (fs.existsSync(rotated)) fs.unlinkSync(rotated)
      fs.renameSync(current, rotated)
    }
  } catch {
    // Rotation is best-effort; never block the app because of a log file.
  }
}

function append(level: string, args: unknown[]): void {
  try {
    ensureDir()
    const message = args.map(a => (typeof a === 'string' ? a : util.inspect(a, { depth: 4 }))).join(' ')
    buffer.push(`${new Date().toISOString()} [${level}] ${message}\n`)
    if (buffer.length >= FLUSH_MAX_LINES || !flushTimer) {
      if (!flushTimer) flushTimer = setTimeout(scheduleFlush, FLUSH_INTERVAL_MS)
    }
  } catch {
    // Logging must never prevent the workstation from starting.
  }
}

function scheduleFlush(): void {
  flushTimer = null
  if (buffer.length === 0) return
  const payload = buffer.join('')
  buffer = []

  // Serialize writes so concurrent flushes cannot interleave lines.
  writeChain = writeChain.then(() =>
    fs.promises.writeFile(logPath(), payload, { flag: 'a' }).catch(() => {}),
  )
}

/** Synchronously flush any remaining buffer. Safe to call in exit hooks. */
function flushSync(): void {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
  if (buffer.length === 0) return
  try {
    ensureDir()
    fs.appendFileSync(logPath(), buffer.join(''), 'utf8')
    buffer = []
  } catch {}
}

export function installDesktopLogger(): void {
  if (installed) return
  installed = true
  rotateIfNeeded()

  for (const level of ['log', 'warn', 'error'] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      append(level.toUpperCase(), args)
      original(...args)
    }
  }

  process.on('uncaughtException', error => {
    append('UNCAUGHT', [error.stack || error.message])
    flushSync()
    // Decision (2026-06-19): in a medical-imaging context, continuing to run
    // after a truly unhandled exception risks corrupt state leading to
    // incorrect clinical data. Log what we have, flush it to disk, and exit.
    process.exit(1)
  })

  process.on('unhandledRejection', reason => {
    append('REJECTION', [reason])
    // Do NOT exit on unhandled rejections — they can originate from
    // fire-and-forget Promise chains that are logically safe (e.g. heartbeat
    // cleanup). The rejection is logged for post-mortem analysis.
  })
}
