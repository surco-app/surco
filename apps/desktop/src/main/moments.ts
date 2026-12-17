import { LIBRARY_PROGRAMS, type LibraryProgram } from '../shared/djProgram'
import type { CopyReason } from '../shared/types'
import type { SessionBackup } from './rekordboxSessionBackup'

const PROGRAMS = LIBRARY_PROGRAMS

type Serial = <T>(task: () => Promise<T>) => Promise<T>

export function createMoments(sessions: Record<LibraryProgram, SessionBackup>): {
  begin: (reason: CopyReason, programs?: readonly LibraryProgram[]) => void
  beginLoose: (collectionPath: string) => void
  hold: (programs: readonly LibraryProgram[], on: boolean) => void
  duringRunFlush: <T>(task: () => Promise<T>) => Promise<T>
  runFlush: <T>(
    serial: Serial,
    batchOpen: () => boolean,
    flush: (later: Serial) => Promise<T>,
  ) => Promise<T>
} {
  const duringRunFlush = async <T>(task: () => Promise<T>): Promise<T> => {
    for (const program of PROGRAMS) sessions[program].inRunFlush(true)
    try {
      return await task()
    } finally {
      for (const program of PROGRAMS) sessions[program].inRunFlush(false)
    }
  }
  return {
    begin: (reason, programs = PROGRAMS) => {
      for (const program of programs) sessions[program].begin(reason)
    },
    beginLoose: (collectionPath) => {
      for (const program of PROGRAMS) sessions[program].beginLoose(collectionPath)
    },
    hold: (programs, on) => {
      for (const program of programs) sessions[program].hold(on)
    },
    duringRunFlush,
    runFlush: (serial, batchOpen, flush) =>
      serial(async () => {
        try {
          return await duringRunFlush(() => flush((task) => serial(() => duringRunFlush(task))))
        } finally {
          void serial(async () => {
            if (batchOpen()) return
            for (const program of PROGRAMS) sessions[program].endRun()
          })
        }
      }),
  }
}
