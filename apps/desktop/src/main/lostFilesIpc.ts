import { ipcMain } from 'electron'
import { DJ_PROGRAMS, type DjProgram } from '../shared/djProgram'
import { LOST_FILES_LIST, LOST_FILES_REPAIR, LOST_FILES_SEARCH } from '../shared/lostFiles'
import type { LostFilesFinder } from './lostFiles'

function programOf(value: unknown): DjProgram {
  const program = DJ_PROGRAMS.find((p) => p === value)
  if (!program) throw new Error(`Unknown program: ${String(value)}`)
  return program
}

export function registerLostFilesIpc(
  files: LostFilesFinder,
  pickFolder: () => Promise<string | null>,
): void {
  ipcMain.handle(LOST_FILES_LIST, (_e, program: unknown) => files.list(programOf(program)))
  ipcMain.handle(LOST_FILES_SEARCH, async (_e, program: unknown) => {
    const of = programOf(program)
    const folder = await pickFolder()
    return folder === null ? null : files.search(of, folder)
  })
  ipcMain.handle(LOST_FILES_REPAIR, (_e, program: unknown, ids: unknown) =>
    files.repair(
      programOf(program),
      Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [],
    ),
  )
}
