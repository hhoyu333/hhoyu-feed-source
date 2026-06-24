// ── Runtime Crash Tracer ──
// Catches ALL unhandled errors + promise rejections.
// Import once at app startup.

window.addEventListener('error', (event) => {
  console.error('[RUNTIME ERROR]', {
    message: event.message,
    filename: event.filename,
    lineno: event.lineno,
    colno: event.colno,
    stack: event.error?.stack,
  })
})

window.addEventListener('unhandledrejection', (event) => {
  console.error('[PROMISE CRASH]', {
    reason: event.reason,
    stack: event.reason?.stack,
  })
})
