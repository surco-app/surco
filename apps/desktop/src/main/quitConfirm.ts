import type { BrowserWindow, IpcMain, WebContents } from 'electron'
import { QUIT_ANSWER, QUIT_ASK, QUIT_SEEN, QUIT_WITHDRAWN, type QuitAsk } from '../shared/quitApi'

type Native = (
  win: BrowserWindow | null,
  running: number,
  exporting: boolean,
  unsavedCues: number,
  playing: boolean,
  recording: boolean,
) => Promise<boolean>

export type QuitConfirm = Native

// Long enough for a busy page to take the message, short enough that a DJ who pressed
// close is not left staring at a window that never asks.
const SEEN_WITHIN_MS = 1500

interface Waiting {
  asked: WebContents
  answer: (quit: boolean) => void
  seen: () => void
}

// Same shape as createWindowConfirm: the question shows in Surco's own dialog, and the
// native box stays as the last resort for a page that has no dialog to show it in.
export function createQuitConfirm(deps: { ipc: Pick<IpcMain, 'on'>; native: Native }): QuitConfirm {
  const waiting = new Map<number, Waiting>()
  let nextId = 0
  // Only the page the question went to may answer it, as a yes quits the app.
  const askedOf = (sender: WebContents, id: unknown): Waiting | undefined => {
    const question = typeof id === 'number' ? waiting.get(id) : undefined
    return question && sender === question.asked ? question : undefined
  }
  deps.ipc.on(QUIT_ANSWER, (e, id: unknown, quit: unknown) => {
    askedOf(e.sender, id)?.answer(quit === true)
  })
  deps.ipc.on(QUIT_SEEN, (e, id: unknown) => {
    askedOf(e.sender, id)?.seen()
  })

  return (win, running, exporting, unsavedCues, playing, recording) => {
    if (!win || win.isDestroyed())
      return deps.native(null, running, exporting, unsavedCues, playing, recording)
    // A close from the tray or ⌘Q can come while the window is hidden, and a question
    // nobody can see would look like the app ignoring the quit. Only once a dialog is sure to
    // show: the page answers at once, with none, when quitting loses nothing.
    const reveal = (): void => {
      if (win.isMinimized()) win.restore()
      if (!win.isVisible()) win.show()
    }
    const id = nextId++
    // Read now, as Electron throws on any read of the window once it has closed, and that is
    // one of the moments the question must still settle.
    const contents = win.webContents
    return new Promise<boolean>((resolve) => {
      const settle = (quit: boolean | Promise<boolean>): void => {
        waiting.delete(id)
        clearTimeout(unseen)
        if (!win.isDestroyed()) win.removeListener('closed', onClosed)
        contents.removeListener('did-start-navigation', onNavigated)
        contents.removeListener('render-process-gone', onGone)
        resolve(quit)
      }
      const answer = (quit: boolean): void => settle(quit)
      // A page that was only busy still gets the question later, so it is taken back there
      // and the DJ answers it once, in the native box.
      const unseen = setTimeout(() => {
        if (win.isDestroyed())
          return settle(deps.native(null, running, exporting, unsavedCues, playing, recording))
        // A page torn down while its window is still closing throws on send, and the quit
        // behind the question must get its answer all the same.
        if (!contents.isDestroyed()) contents.send(QUIT_WITHDRAWN, id)
        reveal()
        settle(deps.native(win, running, exporting, unsavedCues, playing, recording))
      }, SEEN_WITHIN_MS)
      // A window closed with the question up can never answer it, and closing is not a yes.
      const onClosed = (): void => answer(false)
      // A reload or a crash brings up a page that never got the question.
      const onNavigated = (details: { isMainFrame: boolean; isSameDocument: boolean }): void => {
        if (details.isMainFrame && !details.isSameDocument) answer(false)
      }
      const onGone = (): void => answer(false)
      waiting.set(id, {
        asked: contents,
        answer,
        seen: () => {
          clearTimeout(unseen)
          if (!win.isDestroyed()) reveal()
        },
      })
      win.once('closed', onClosed)
      contents.on('did-start-navigation', onNavigated)
      contents.once('render-process-gone', onGone)
      const question: QuitAsk = { id, running, exporting, playing, recording }
      contents.send(QUIT_ASK, question)
    })
  }
}
