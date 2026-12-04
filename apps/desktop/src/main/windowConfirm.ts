import type { BrowserWindow, IpcMain, MessageBoxOptions, WebContents } from 'electron'
import { DJ_CONFIRM_CLOSE, DJ_CONFIRM_CLOSE_REPLY, type DjConfirmClose } from '../shared/djApi'

type Ask = (win: BrowserWindow | null, opts: MessageBoxOptions) => Promise<number>

// Keeps the showMessageBox shape (answer = index of the button) so every caller of
// ensureClosed and its sharedPrompt stay as they are; only where the question shows changes.
// The native box is the last resort for writes that have no window to ask in.
export function createWindowConfirm(deps: { ipc: Pick<IpcMain, 'on'>; native: Ask }): Ask {
  const waiting = new Map<number, { asked: WebContents; settle: (confirmed: boolean) => void }>()
  let nextId = 0
  // Only the page the question went to may answer it, as a yes closes the DJ's program.
  deps.ipc.on(DJ_CONFIRM_CLOSE_REPLY, (e, id: unknown, confirmed: unknown) => {
    if (typeof id !== 'number') return
    const question = waiting.get(id)
    if (question && e.sender === question.asked) question.settle(confirmed === true)
  })

  return (win, opts) => {
    if (!win || win.isDestroyed()) return deps.native(null, opts)
    const id = nextId++
    const confirmIndex = opts.defaultId ?? 0
    const cancelIndex = opts.cancelId ?? 1
    return new Promise<number>((resolve) => {
      const settle = (confirmed: boolean): void => {
        waiting.delete(id)
        win.removeListener('closed', onClosed)
        win.webContents.removeListener('did-start-navigation', onNavigated)
        win.webContents.removeListener('render-process-gone', onGone)
        resolve(confirmed ? confirmIndex : cancelIndex)
      }
      // A window closed with the question up can never answer it; the write it guards must
      // not hang, and closing is not a yes.
      const onClosed = (): void => settle(false)
      // A reload or a crash brings up a page that never got the question, so it would wait
      // until the window closes.
      const onNavigated = (details: { isMainFrame: boolean; isSameDocument: boolean }): void => {
        if (details.isMainFrame && !details.isSameDocument) settle(false)
      }
      const onGone = (): void => settle(false)
      waiting.set(id, { asked: win.webContents, settle })
      win.once('closed', onClosed)
      win.webContents.on('did-start-navigation', onNavigated)
      win.webContents.once('render-process-gone', onGone)
      const question: DjConfirmClose = {
        id,
        title: opts.message,
        message: opts.detail ?? '',
        confirmLabel: opts.buttons?.[confirmIndex] ?? '',
        cancelLabel: opts.buttons?.[cancelIndex] ?? '',
      }
      win.webContents.send(DJ_CONFIRM_CLOSE, question)
    })
  }
}
