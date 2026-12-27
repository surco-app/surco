import { BrowserWindow, ipcMain } from 'electron'
import type { DjProgram } from '../shared/djProgram'
import {
  TRANSFER_EVENT,
  TRANSFER_FORGET,
  TRANSFER_PLAN,
  TRANSFER_START,
  TRANSFER_UNDO,
  type TransferApi,
  type TransferUndo,
} from '../shared/transferApi'
import type { TransferPlan, TransferRequest } from '../shared/transferPlan'
import type { RestoreResult } from '../shared/types'
import { readTransfer, sessionReads, type TransferReadDeps } from './transferRead'
import { createTransferRunner, type TransferRunDeps, type TransferRunner } from './transferRun'

export interface TransferIpcHost {
  read: TransferReadDeps
  run: Omit<TransferRunDeps, 'emit' | 'restore'>
  // The window that pressed Deshacer, for the close dialog the restore may show.
  restore: (program: DjProgram, copyId: string, win: BrowserWindow | null) => Promise<RestoreResult>
  broadcast: (channel: string, payload: unknown) => void
}

type Session = { from: DjProgram; to: DjProgram } & ReturnType<typeof sessionReads>

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

// Returns the runner, for main to tell it of every queue's applies and discards and to resume
// a transfer a quit left halfway; and forget, for every apply of a program's queue, after which
// what the open modal read of that library is stale.
export function registerTransferIpc(host: TransferIpcHost): {
  runner: TransferRunner
  forget: (program: DjProgram) => void
} {
  let asking: BrowserWindow | null = null
  let starting = false
  // The open modal's reads, and the count of plans asked: a plan whose number is not the last
  // stops reading.
  let session: Session | null = null
  let plans = 0
  const readsFor = (req: TransferRequest): Session => {
    if (!session || session.from !== req.from || session.to !== req.to)
      session = { from: req.from, to: req.to, ...sessionReads(host.read) }
    return session
  }
  const forgetAll = (): void => {
    session = null
    plans += 1
  }
  const runner = createTransferRunner({
    ...host.run,
    restore: (program, copyId) => host.restore(program, copyId, asking),
    emit: (event) => host.broadcast(TRANSFER_EVENT, event),
  })
  ipcMain.handle(TRANSFER_PLAN, (_e, req: TransferRequest): ReturnType<TransferApi['plan']> => {
    plans += 1
    const mine = plans
    return readTransfer(req, readsFor(req).reads, () => plans !== mine).catch((err) => ({
      error: messageOf(err),
    }))
  })
  ipcMain.handle(
    TRANSFER_START,
    async (_e, req: TransferRequest): ReturnType<TransferApi['start']> => {
      // Marked before the read, so a second click while it reads is refused without one.
      if (starting || runner.running()) return { ok: false, reason: 'busy' }
      starting = true
      try {
        let plan: TransferPlan
        const reads = readsFor(req).fresh(req.to)
        forgetAll()
        try {
          plan = await readTransfer(req, reads)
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
  ipcMain.handle(TRANSFER_FORGET, (): void => forgetAll())
  return {
    runner,
    forget: (program) => {
      if (session && (session.from === program || session.to === program)) session = null
    },
  }
}
