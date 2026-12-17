import type { DjProgram } from './djProgram'
import type { TransferPlan, TransferRequest } from './transferPlan'
import type { RestoreResult } from './types'

export const TRANSFER_PLAN = 'transfer:plan'
export const TRANSFER_START = 'transfer:start'
export const TRANSFER_UNDO = 'transfer:undo'
export const TRANSFER_EVENT = 'transfer:event'

export type TransferEvent =
  | { phase: 'reading' }
  | { phase: 'waiting'; to: DjProgram }
  | { phase: 'writing'; to: DjProgram }
  | {
      phase: 'done'
      to: DjProgram
      tracks: number
      playlists: number
      notFound: string[]
      refused: string[]
      refusedPlaylists: string[]
    }
  | { phase: 'failed'; reason: string }

// cancelled: nothing had been written yet, so the transfer was taken out of the queue instead.
export type TransferUndo = RestoreResult | { ok: true; cancelled: true }

export interface TransferApi {
  plan(req: TransferRequest): Promise<TransferPlan | { error: string }>
  // Plans again in main: a plan the window held may be stale by the time the DJ presses Llevar.
  start(req: TransferRequest): Promise<{ ok: true } | { ok: false; reason: string }>
  undo(): Promise<TransferUndo>
  onEvent(cb: (event: TransferEvent) => void): () => void
}
