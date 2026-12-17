import { BrowserWindow, ipcMain } from 'electron'
import type { DjProgram } from '../shared/djProgram'
import {
  TRANSFER_EVENT,
  TRANSFER_PLAN,
  TRANSFER_START,
  TRANSFER_UNDO,
  type TransferApi,
  type TransferUndo,
} from '../shared/transferApi'
import type { TransferPlan, TransferRequest } from '../shared/transferPlan'
import type { RestoreResult } from '../shared/types'
import { readTransfer, type TransferReadDeps } from './transferRead'
import { createTransferRunner, type TransferRunDeps, type TransferRunner } from './transferRun'

export interface TransferIpcHost {
  read: TransferReadDeps
  run: Omit<TransferRunDeps, 'emit' | 'restore'>
  // The window that pressed Deshacer, for the close dialog the restore may show.
  restore: (program: DjProgram, copyId: string, win: BrowserWindow | null) => Promise<RestoreResult>
  broadcast: (channel: string, payload: unknown) => void
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

// Returns the runner, for main to tell it of every queue's applies and discards and to resume
// a transfer a quit left halfway.
export function registerTransferIpc(host: TransferIpcHost): TransferRunner {
  let asking: BrowserWindow | null = null
  let starting = false
  const runner = createTransferRunner({
    ...host.run,
    restore: (program, copyId) => host.restore(program, copyId, asking),
    emit: (event) => host.broadcast(TRANSFER_EVENT, event),
  })
  ipcMain.handle(
    TRANSFER_PLAN,
    (_e, req: TransferRequest): ReturnType<TransferApi['plan']> =>
      readTransfer(req, host.read).catch((err) => ({ error: messageOf(err) })),
  )
  ipcMain.handle(
    TRANSFER_START,
    async (_e, req: TransferRequest): ReturnType<TransferApi['start']> => {
      // Marked before the read, so a second click while it reads is refused without one.
      if (starting || runner.running()) return { ok: false, reason: 'busy' }
      starting = true
      try {
        let plan: TransferPlan
        try {
          plan = await readTransfer(req, host.read)
        } catch (err) {
          return { ok: false, reason: messageOf(err) }
        }
        return (await runner.start(plan, req.to, req.from)) === 'busy'
          ? { ok: false, reason: 'busy' }
          : { ok: true }
      } finally {
        starting = false
      }
    },
  )
  ipcMain.handle(TRANSFER_UNDO, (e): Promise<TransferUndo> => {
    asking = BrowserWindow.fromWebContents(e.sender)
    return runner.undo()
  })
  return runner
}
