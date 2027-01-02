import type { DjProgram } from './djProgram'
import type { AddRefusal, TransferPlan, TransferRequest } from './transferPlan'
import type { RestoreResult } from './types'

export const TRANSFER_PLAN = 'transfer:plan'
export const TRANSFER_START = 'transfer:start'
export const TRANSFER_UNDO = 'transfer:undo'
export const TRANSFER_EVENT = 'transfer:event'
export const TRANSFER_FORGET = 'transfer:forget'

export type TransferEvent =
  // copied: the backup undo puts back exists, known once the first write settled.
  | {
      phase: 'waiting' | 'writing'
      to: DjProgram
      from?: DjProgram
      tracks: number
      // Sent only when there are some: with no track to write the window leads with them.
      playlists?: number
      copied: boolean
    }
  | {
      phase: 'done'
      to: DjProgram
      tracks: number
      playlists: number
      notFound: string[]
      // The file's tags, or its cues in the destination, could not be read.
      unreadable: string[]
      // Changed in the destination since it was read, so left as the DJ has it there.
      refused: string[]
      refusedPlaylists: string[]
      // New tracks the destination's writer would not take, by the plan's reason.
      cannotAdd: Partial<Record<AddRefusal, string[]>>
      // Refused by the destination's writer for any other reason.
      failed: string[]
      // Cues not written because another process held the file past every retry.
      busy?: string[]
      failedPlaylists: string[]
      // Written by the destination short of rows the result tells no other reason for.
      incompletePlaylists: string[]
      // The plan's, so the result lists again what did not fit.
      warnings: TransferPlan['warnings']
    }
  // wrote: something may have reached the destination, so Deshacer is offered.
  // landed: the tracks earlier writes of a batch put in before a later one failed.
  | { phase: 'failed'; reason: string; wrote?: true; landed?: number }

// cancelled: nothing had been written yet, so the transfer was taken out of the queue instead.
export type TransferUndo =
  | RestoreResult
  | { ok: true; cancelled: true }
  // The library is on hold, and what puts it back is its own copy.
  | { ok: false; reason: 'write-unknown' }

export interface TransferApi {
  plan(req: TransferRequest): Promise<TransferPlan | { error: string }>
  // Plans again in main: a plan the window held may be stale by the time the DJ presses Llevar.
  start(req: TransferRequest): Promise<{ ok: true } | { ok: false; reason: string }>
  undo(): Promise<TransferUndo>
  // The modal closed: what its plans read is let go, and a plan still reading stops.
  forget(): Promise<void>
  onEvent(cb: (event: TransferEvent) => void): () => void
}
