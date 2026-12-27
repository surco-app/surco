import { useSyncExternalStore } from 'react'
import type { DjProgram } from '../../../shared/djProgram'
import type { TransferEvent } from '../../../shared/transferApi'

export type TransferDone = Extract<TransferEvent, { phase: 'done' }>

// Kept outside the modal: En segundo plano closes it while main goes on reporting, and
// opening it again shows where the transfer got to.
export interface TransferState {
  phase: 'idle' | 'reading' | 'waiting' | 'writing' | 'done' | 'failed'
  from: DjProgram | null
  to: DjProgram | null
  tracks: number
  playlists: number
  done: TransferDone | null
  reason: string | null
  // The failure came after something reached the destination, so Deshacer is offered.
  wrote: boolean
  // The tracks that reached it, when some did.
  landed: number
  // The backup undo puts back exists.
  copied: boolean
  // Here rather than in the modal, so App's Escape refuses to close it as the modal does.
  undoing: boolean
}

// main sends no reading event: the modal marks it while start plans again.
export type TransferAction =
  | TransferEvent
  | { phase: 'reading'; from: DjProgram; to: DjProgram; tracks: number; playlists?: number }
  | { phase: 'idle' }
  | { phase: 'undoing'; on: boolean }

const IDLE_TRANSFER: TransferState = {
  phase: 'idle',
  from: null,
  to: null,
  tracks: 0,
  playlists: 0,
  done: null,
  reason: null,
  wrote: false,
  landed: 0,
  copied: false,
  undoing: false,
}

function transferReducer(s: TransferState, a: TransferAction): TransferState {
  switch (a.phase) {
    case 'idle':
      return IDLE_TRANSFER
    case 'reading':
      return {
        ...IDLE_TRANSFER,
        phase: 'reading',
        from: a.from,
        to: a.to,
        tracks: a.tracks,
        playlists: a.playlists ?? 0,
      }
    case 'waiting':
    case 'writing':
      return {
        ...s,
        phase: a.phase,
        to: a.to,
        from: a.from ?? s.from,
        tracks: a.tracks,
        playlists: a.playlists ?? 0,
        copied: a.copied,
      }
    case 'done':
      return { ...s, phase: 'done', to: a.to, done: a }
    case 'failed':
      return {
        ...s,
        phase: 'failed',
        reason: a.reason,
        wrote: a.wrote === true,
        landed: a.landed ?? 0,
      }
    case 'undoing':
      return { ...s, undoing: a.on }
  }
}

export interface TransferStore {
  getState: () => TransferState
  subscribe: (listener: () => void) => () => void
  dispatch: (a: TransferAction) => void
}

export function createTransferStore(): TransferStore {
  let state = IDLE_TRANSFER
  const listeners = new Set<() => void>()
  return {
    getState: () => state,
    subscribe: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    dispatch: (a) => {
      state = transferReducer(state, a)
      for (const l of listeners) l()
    },
  }
}

export const transferStore = createTransferStore()

export function useTransferState<T>(
  selector: (s: TransferState) => T,
  store: TransferStore = transferStore,
): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()))
}

// The one way the modal closes, from its buttons, its backdrop or App's Escape. Closing
// mid-restore would hide whether the way back worked; a finished transfer was already shown,
// so the next opening starts at the choice.
export function closeTransfer(store: TransferStore = transferStore): boolean {
  const s = store.getState()
  if (s.undoing) return false
  if (s.phase === 'done' || s.phase === 'failed') store.dispatch({ phase: 'idle' })
  return true
}

export function connectTransferFeed(store: TransferStore = transferStore): () => void {
  return window.api.transfer.onEvent((e) => store.dispatch(e))
}
