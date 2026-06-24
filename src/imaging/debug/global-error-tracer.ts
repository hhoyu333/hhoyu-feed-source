// ── Global Error Tracer for Interactive 3D ──
// Captures exact stack trace of 'undefined reading length' crashes.
// Mounted as side-effect import by VtkJsBoneWindowViewer.

window.addEventListener('error', (event) => {
  if (String(event.message).includes('undefined') && String(event.message).includes('length')) {
    console.error('[GLOBAL LENGTH CRASH]', {
      message: event.message,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
      stack: event.error?.stack,
    })
  }
})

window.addEventListener('unhandledrejection', (event) => {
  console.error('[UNHANDLED PROMISE]', {
    reason: event.reason,
    stack: event.reason?.stack,
  })
})
