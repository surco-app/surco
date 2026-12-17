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
  done: TransferDone | null
  reason: string | null
}

// main sends no reading event: the modal marks it while start plans again.
export type TransferAction =
  | TransferEvent
  | { phase: 'reading'; from: DjProgram; to: DjProgram; tracks: number }
  | { phase: 'idle' }

const IDLE_TRANSFER: TransferState = {
  phase: 'idle',
  from: null,
  to: null,
  tracks: 0,
  done: null,
  reason: null,
}

function transferReducer(s: TransferState, a: TransferAction): TransferState {
  switch (a.phase) {
    case 'idle':
      return IDLE_TRANSFER
    case 'reading':
      return { ...IDLE_TRANSFER, phase: 'reading', from: a.from, to: a.to, tracks: a.tracks }
    case 'waiting':
    case 'writing':
      return { ...s, phase: a.phase, to: a.to }
    case 'done':
      return { ...s, phase: 'done', to: a.to, done: a }
    case 'failed':
      return { ...s, phase: 'failed', reason: a.reason }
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

export function connectTransferFeed(store: TransferStore = transferStore): () => void {
  return window.api.transfer.onEvent((e) => store.dispatch(e))
}
