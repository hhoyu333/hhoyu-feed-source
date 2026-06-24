// ── HHOYU Desktop — IPC Sender Guard ──
//
// Every sensitive IPC handler (fs / imaging / auth) must verify that the
// request originated from the trusted renderer origin. Without this, a
// compromised renderer sub-frame or networked page could call native /
// filesystem APIs through the preload bridge.

import { ipcMain, IpcMainInvokeEvent } from 'electron'

let trustedOrigin: string | null = null

/** Configure the single trusted renderer origin (called once at boot). */
export function setTrustedOrigin(origin: string): void {
  trustedOrigin = origin
}

/** Throw if the IPC event did not originate from the trusted renderer. */
export function assertTrustedSender(event: IpcMainInvokeEvent): void {
  if (!trustedOrigin) return // not yet configured (edge case during early boot)
  try {
    const url = event.senderFrame?.url
    if (!url || new URL(url).origin !== trustedOrigin) {
      throw new Error('untrusted IPC sender')
    }
  } catch {
    throw new Error('untrusted IPC sender: invalid URL')
  }
}

/**
 * ipcMain.handle wrapper that runs the sender guard before the handler.
 * Usage: replace `ipcMain.handle(channel, handler)` with
 *         `trustedHandle(channel, handler)`.
 */
export function trustedHandle(
  channel: string,
  fn: Parameters<typeof ipcMain.handle>[1],
): void {
  ipcMain.handle(channel, async (event, ...args) => {
    assertTrustedSender(event)
    return fn(event, ...args)
  })
}
