// ── Length Crash Sentinel ──
// Call assertArrayLike(value, name) before ANY .length access.
// If undefined, it logs the exact stack trace before the runtime error fires.
// Disable in production builds.

export function assertArrayLike(value: any, name: string, metadata?: any): boolean {
  if (value === undefined || value === null || typeof value.length !== 'number') {
    const err = new Error()
    console.error(
      '%c[LENGTH CRASH DETECTED]%c',
      'color:red;font-weight:bold;font-size:14px',
      '',
      {
        variable: name,
        value,
        metadata,
        stack: err.stack,
      }
    )
    debugger // pause execution to inspect call stack in DevTools
    return false
  }
  return true
}
