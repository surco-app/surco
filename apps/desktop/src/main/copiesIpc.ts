import { BrowserWindow, type IpcMainInvokeEvent, ipcMain } from 'electron'
import log from 'electron-log/main'
import { DJ_SYNC_ISSUE } from '../shared/djApi'
import { LIBRARY_PROGRAMS, type LibraryProgram } from '../shared/djProgram'
import type { BrokenStore, Hold } from '../shared/recovery'
import type { LibraryCopy, ProgramCopies, RekordboxSyncIssue, RestoreResult } from '../shared/types'
import { listCopies, recoverRestoreSlot, restoreSlot } from './libraryHistory'
import { type RestoreDeps, restoreCopy } from './libraryRestore'
import { serialLibraryFlush } from './libraryTagSync'
import type { SessionBackup } from './rekordboxSessionBackup'

export interface CopiesProgram {
  collectionPath: () => string | null
  untouched: () => boolean
  session: SessionBackup
  queue: {
    state: () => { tracks: number; changes: number; halted?: true; broke?: BrokenStore[] }
    discardCurrent: () => void
  }
  ensureClosed: (win: BrowserWindow | null) => Promise<boolean>
  isRunning: () => Promise<boolean>
  pendingLog: (collectionPath: string) => boolean
  foldLog?: (collectionPath: string) => Promise<void>
  exclusive: <T>(collectionPath: string, task: () => Promise<T>) => Promise<T>
  // What a restore runs in instead, when replacing the collection asks for more than the queue.
  replacing?: <T>(collectionPath: string, task: () => Promise<T>) => Promise<T>
  // The waiting queue a restore discarded, for the tracks held pending on it.
  onDiscarded?: () => void
  // The collection is the copy now: what Surco keeps about it is read again.
  onRestored?: () => void
  history?: {
    list: () => { copies: LibraryCopy[]; restore: LibraryCopy | null }
    restore: (
      copyId: string,
      deps: Pick<RestoreDeps, 'ensureClosed' | 'isRunning' | 'discardQueue' | 'busy'>,
    ) => Promise<RestoreResult>
    recover: () => void
  }
}

const ORDER = LIBRARY_PROGRAMS

export function registerCopiesIpc(
  programs: Record<LibraryProgram, CopiesProgram>,
  broadcast: (channel: string, payload: unknown) => void,
  converting: () => boolean,
): void {
  const recover = (program: LibraryProgram, collectionPath: string) =>
    serialLibraryFlush(() =>
      programs[program].exclusive(collectionPath, () => recoverRestoreSlot(collectionPath)),
    ).catch((err) =>
      log.warn(`undo copy of ${collectionPath} could not be recovered: ${String(err)}`),
    )
  for (const program of ORDER) {
    const collectionPath = programs[program].collectionPath()
    const history = programs[program].history
    if (history)
      void serialLibraryFlush(async () => history.recover()).catch((err) =>
        log.warn(`${program} copies could not be recovered: ${String(err)}`),
      )
    else if (collectionPath) void recover(program, collectionPath)
  }
  ipcMain.handle('copies:status', async (): Promise<ProgramCopies[]> => {
    const found: ProgramCopies[] = []
    for (const program of ORDER) {
      const deps = programs[program]
      const collectionPath = deps.collectionPath()
      if (!collectionPath) continue
      if (deps.history) {
        const history = deps.history
        await serialLibraryFlush(async () => history.recover()).catch((err) =>
          log.warn(`${program} copies could not be recovered: ${String(err)}`),
        )
      } else await recover(program, collectionPath)
      const own = deps.history?.list()
      const queue = deps.queue.state()
      found.push({
        program,
        collectionPath,
        copies: own ? own.copies : await listCopies(collectionPath),
        restore: own ? own.restore : await restoreSlot(collectionPath),
        pending: queue.tracks + queue.changes,
        halted: queue.halted === true,
        copyFailed: deps.session.failed().has(collectionPath),
        untouched: deps.untouched(),
      })
    }
    return found
  })

  ipcMain.handle(
    'copies:restore',
    (e: IpcMainInvokeEvent, program: LibraryProgram, copyId: string): Promise<RestoreResult> =>
      serialLibraryFlush(() =>
        restoreProgramCopy(
          programs[program],
          copyId,
          BrowserWindow.fromWebContents(e.sender),
          converting,
          broadcast,
        ),
      ),
  )
}

// The transfer's Deshacer puts a copy back as Copias does, but never over a library on hold, whose
// steps name others. Asked once it is its turn: the write it waited for may be the one that broke.
export function transferRestore(
  programs: Record<LibraryProgram, CopiesProgram>,
  converting: () => boolean,
  broadcast: (channel: string, payload: unknown) => void,
) {
  return (program: LibraryProgram, copyId: string, win: BrowserWindow | null) =>
    serialLibraryFlush(async () => {
      const { broke, tracks, changes } = programs[program].queue.state()
      if (!broke) return restoreProgramCopy(programs[program], copyId, win, converting, broadcast)
      const hold: Hold = { broke, waits: tracks + changes > 0 }
      const value: RekordboxSyncIssue = { blocked: 'write-unknown', ambiguous: [], hold }
      broadcast(DJ_SYNC_ISSUE, { program, value })
      return { ok: false, reason: 'write-unknown' } as const
    })
}

async function restoreProgramCopy(
  deps: CopiesProgram,
  copyId: string,
  win: BrowserWindow | null,
  converting: () => boolean,
  broadcast: (channel: string, payload: unknown) => void,
): Promise<RestoreResult> {
  const collectionPath = deps.collectionPath()
  if (!collectionPath) return { ok: false, reason: 'not-found' }
  if (converting()) return { ok: false, reason: 'busy' }
  const discardQueue = () => {
    deps.queue.discardCurrent()
    deps.onDiscarded?.()
  }
  const history = deps.history
  try {
    const result = history
      ? await deps.exclusive(collectionPath, () =>
          history.restore(copyId, {
            ensureClosed: () => deps.ensureClosed(win),
            isRunning: deps.isRunning,
            discardQueue,
            busy: converting,
          }),
        )
      : await restoreCopy(
          { collectionPath, copyId },
          {
            ensureClosed: () => deps.ensureClosed(win),
            isRunning: deps.isRunning,
            pendingLog: deps.pendingLog,
            foldLog: deps.foldLog,
            discardQueue,
            busy: converting,
            exclusive: (task) => (deps.replacing ?? deps.exclusive)(collectionPath, task),
          },
        )
    if (result.ok) deps.onRestored?.()
    return result
  } finally {
    broadcast('copies:changed', null)
  }
}
