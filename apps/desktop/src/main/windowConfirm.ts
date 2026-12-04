import type { BrowserWindow, IpcMain, MessageBoxOptions, WebContents } from 'electron'
import {
  DJ_CONFIRM_CLOSE,
  DJ_CONFIRM_CLOSE_REPLY,
  DJ_CONFIRM_CLOSE_SEEN,
  DJ_CONFIRM_CLOSE_WITHDRAWN,
  type DjConfirmClose,
} from '../shared/djApi'

type Ask = (win: BrowserWindow | null, opts: MessageBoxOptions) => Promise<number>

// Long enough for a busy page to take the message, short enough that a DJ who closed the
// program by hand is not left waiting on a write that never asked.
const SEEN_WITHIN_MS = 1500

interface Waiting {
  asked: WebContents
  answer: (confirmed: boolean) => void
  seen: () => void
}

// Keeps the showMessageBox shape (answer = index of the button) so every caller of
// ensureClosed and its sharedPrompt stay as they are; only where the question shows changes.
// The native box is the last resort for writes that have no window to ask in.
export function createWindowConfirm(deps: { ipc: Pick<IpcMain, 'on'>; native: Ask }): Ask {
  const waiting = new Map<number, Waiting>()
  let nextId = 0
  // Only the page the question went to may answer it, as a yes closes the DJ's program.
  const askedOf = (sender: WebContents, id: unknown): Waiting | undefined => {
    const question = typeof id === 'number' ? waiting.get(id) : undefined
    return question && sender === question.asked ? question : undefined
  }
  deps.ipc.on(DJ_CONFIRM_CLOSE_REPLY, (e, id: unknown, confirmed: unknown) => {
    askedOf(e.sender, id)?.answer(confirmed === true)
  })
  deps.ipc.on(DJ_CONFIRM_CLOSE_SEEN, (e, id: unknown) => {
    askedOf(e.sender, id)?.seen()
  })

  return (win, opts) => {
    if (!win || win.isDestroyed()) return deps.native(null, opts)
    const id = nextId++
    const confirmIndex = opts.defaultId ?? 0
    const cancelIndex = opts.cancelId ?? 1
    // Read now, as Electron throws on any read of the window once it has closed, and that is
    // one of the moments the question must still settle.
    const contents = win.webContents
    return new Promise<number>((resolve) => {
      const settle = (answer: number | Promise<number>): void => {
        waiting.delete(id)
        clearTimeout(unseen)
        if (!win.isDestroyed()) win.removeListener('closed', onClosed)
        contents.removeListener('did-start-navigation', onNavigated)
        contents.removeListener('render-process-gone', onGone)
        resolve(answer)
      }
      const answer = (confirmed: boolean): void => settle(confirmed ? confirmIndex : cancelIndex)
      // A page with no dialog to show it in, like the error screen, never says it got the
      // question, and the write would wait until the window closed.
      // A page that was only busy still gets the question later, so it is taken back there
      // and the DJ answers it once, in the native box.
      const unseen = setTimeout(() => {
        if (win.isDestroyed()) return settle(deps.native(null, opts))
        // A page torn down while its window is still closing throws on send, and the write
        // behind the question must get its answer all the same.
        if (!contents.isDestroyed()) contents.send(DJ_CONFIRM_CLOSE_WITHDRAWN, id)
        settle(deps.native(win, opts))
      }, SEEN_WITHIN_MS)
      // A window closed with the question up can never answer it; the write it guards must
      // not hang, and closing is not a yes.
      const onClosed = (): void => answer(false)
      // A reload or a crash brings up a page that never got the question, so it would wait
      // until the window closes.
      const onNavigated = (details: { isMainFrame: boolean; isSameDocument: boolean }): void => {
        if (details.isMainFrame && !details.isSameDocument) answer(false)
      }
      const onGone = (): void => answer(false)
      waiting.set(id, { asked: contents, answer, seen: () => clearTimeout(unseen) })
      win.once('closed', onClosed)
      contents.on('did-start-navigation', onNavigated)
      contents.once('render-process-gone', onGone)
      const question: DjConfirmClose = {
        id,
        title: opts.message,
        message: opts.detail ?? '',
        confirmLabel: opts.buttons?.[confirmIndex] ?? '',
        cancelLabel: opts.buttons?.[cancelIndex] ?? '',
      }
      contents.send(DJ_CONFIRM_CLOSE, question)
    })
  }
}
