import type { IpcRenderer } from 'electron'
import {
  QUIT_ANSWER,
  QUIT_ASK,
  QUIT_SEEN,
  QUIT_WITHDRAWN,
  type QuitApi,
  type QuitAsk,
} from '../shared/quitApi'

type QuitIpc = Pick<IpcRenderer, 'on' | 'removeListener' | 'send'>

export function createQuitApi(ipc: QuitIpc): QuitApi {
  return {
    onAsk: (cb) => {
      const listener = (_event: unknown, question: QuitAsk): void => cb(question)
      ipc.on(QUIT_ASK, listener)
      return () => {
        ipc.removeListener(QUIT_ASK, listener)
      }
    },
    onWithdrawn: (cb) => {
      const listener = (_event: unknown, id: number): void => cb(id)
      ipc.on(QUIT_WITHDRAWN, listener)
      return () => {
        ipc.removeListener(QUIT_WITHDRAWN, listener)
      }
    },
    // Sent by the dialog once it is mounted, not on arrival: main then shows its window, and a
    // page that cannot show the dialog leaves main to fall back to the native box.
    seen: (id) => ipc.send(QUIT_SEEN, id),
    answer: (id, quit) => ipc.send(QUIT_ANSWER, id, quit),
  }
}
