import type { IpcRenderer } from 'electron'
import {
  DJ_CONFIRM_CLOSE,
  DJ_CONFIRM_CLOSE_REPLY,
  DJ_CONFIRM_CLOSE_SEEN,
  DJ_CONFIRM_CLOSE_WITHDRAWN,
  DJ_CUE_QUEUE_APPLIED,
  DJ_CUE_QUEUE_CHANGED,
  DJ_REKORDBOX_AWAITING_CHANGED,
  DJ_SYNC_ISSUE,
  type DjApi,
  type DjConfirmClose,
  type DjEvent,
} from '../shared/djApi'
import type { DjProgram } from '../shared/djProgram'
import type { AwaitingState } from '../shared/types'

type DjIpc = Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener' | 'send'>

function subscribe<T>(ipc: DjIpc, channel: string, program: DjProgram, cb: (value: T) => void) {
  const listener = (_event: unknown, payload: DjEvent<T>): void => {
    if (payload.program === program) cb(payload.value)
  }
  ipc.on(channel, listener)
  return () => {
    ipc.removeListener(channel, listener)
  }
}

export function createDjApi(ipc: DjIpc): DjApi {
  return {
    available: (p) => ipc.invoke('dj:available', p),
    tree: (p) => ipc.invoke('dj:tree', p),
    recentCount: (p) => ipc.invoke('dj:recentCount', p),
    trackCount: (p) => ipc.invoke('dj:trackCount', p),
    playlist: (p, id) => ipc.invoke('dj:playlist', p, id),
    membership: (p, paths) => ipc.invoke('dj:membership', p, paths),
    collection: (p) => ipc.invoke('dj:collection', p),
    matching: (p) => ipc.invoke('dj:matching', p),
    playYears: (p) => ipc.invoke('dj:playYears', p),
    playedTogether: (p, ids) => ipc.invoke('dj:playedTogether', p, ids),
    editPlaylist: (p, ...args) => ipc.invoke('dj:editPlaylist', p, ...args),
    hasSeparator: (p) => ipc.invoke('dj:hasSeparator', p),
    match: (p, ...args) => ipc.invoke('dj:match', p, ...args),
    matchAll: (p, ...args) => ipc.invoke('dj:matchAll', p, ...args),
    cueQueue: (p) => ipc.invoke('dj:cueQueue', p),
    applyCueQueue: (p) => ipc.invoke('dj:applyCueQueue', p),
    discardCueQueue: (p) => ipc.invoke('dj:discardCueQueue', p),
    withdrawEdits: (p, opIds) => ipc.invoke('dj:withdrawEdits', p, opIds),
    cueQueueReady: (p) => ipc.invoke('dj:cueQueueReady', p),
    onCueQueueChanged: (p, cb) => subscribe(ipc, DJ_CUE_QUEUE_CHANGED, p, cb),
    onCueQueueApplied: (p, cb) => subscribe(ipc, DJ_CUE_QUEUE_APPLIED, p, cb),
    exportCollection: (p, payload) => ipc.invoke('dj:exportCollection', p, payload),
    pickLibraryPath: (p) => ipc.invoke('dj:pickLibraryPath', p),
    running: (p) => ipc.invoke('dj:running', p),
    askToApply: (programs) => ipc.invoke('dj:ask-to-apply', programs),
    quitProgram: (program) => ipc.invoke('dj:quit-program', program),
    openRekordbox: () => ipc.invoke('dj:open-rekordbox'),
    onConfirmClose: (cb) => {
      const listener = (_event: unknown, question: DjConfirmClose): void => {
        ipc.send(DJ_CONFIRM_CLOSE_SEEN, question.id)
        cb(question)
      }
      ipc.on(DJ_CONFIRM_CLOSE, listener)
      return () => {
        ipc.removeListener(DJ_CONFIRM_CLOSE, listener)
      }
    },
    onConfirmCloseWithdrawn: (cb) => {
      const listener = (_event: unknown, id: number): void => cb(id)
      ipc.on(DJ_CONFIRM_CLOSE_WITHDRAWN, listener)
      return () => {
        ipc.removeListener(DJ_CONFIRM_CLOSE_WITHDRAWN, listener)
      }
    },
    answerConfirmClose: (id, confirmed) => ipc.send(DJ_CONFIRM_CLOSE_REPLY, id, confirmed),
    onSyncIssue: (p, cb) => subscribe(ipc, DJ_SYNC_ISSUE, p, cb),
    rekordboxAwaiting: () => ipc.invoke('dj:rekordboxAwaiting'),
    onRekordboxAwaitingChanged: (cb) => {
      const listener = (_event: unknown, state: AwaitingState): void => cb(state)
      ipc.on(DJ_REKORDBOX_AWAITING_CHANGED, listener)
      return () => {
        ipc.removeListener(DJ_REKORDBOX_AWAITING_CHANGED, listener)
      }
    },
  }
}
