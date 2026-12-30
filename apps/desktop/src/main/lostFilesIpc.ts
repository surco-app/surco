import { ipcMain } from 'electron'
import { DJ_PROGRAMS, type DjProgram } from '../shared/djProgram'
import {
  LOST_FILES_LIST,
  LOST_FILES_REPAIR,
  LOST_FILES_SEARCH,
  LOST_FILES_SEARCH_BEFORE,
} from '../shared/lostFiles'
import type { LostFilesFinder } from './lostFiles'

function programOf(value: unknown): DjProgram {
  const program = DJ_PROGRAMS.find((p) => p === value)
  if (!program) throw new Error(`Unknown program: ${String(value)}`)
  return program
}

const idsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []

export function registerLostFilesIpc(
  files: LostFilesFinder,
  pickFolder: (startAt: string | undefined) => Promise<string | null>,
): void {
  ipcMain.handle(LOST_FILES_LIST, (_e, program: unknown) => files.list(programOf(program)))
  ipcMain.handle(LOST_FILES_SEARCH, async (_e, program: unknown, asked: unknown) => {
    const [of, ids] = [programOf(program), idsOf(asked)]
    const folder = await pickFolder(await files.folderNear(of, ids))
    return folder === null ? null : files.search(of, folder, ids)
  })
  ipcMain.handle(LOST_FILES_SEARCH_BEFORE, (_e, program: unknown, ids: unknown) =>
    files.searchBefore(programOf(program), idsOf(ids)),
  )
  ipcMain.handle(LOST_FILES_REPAIR, (_e, program: unknown, ids: unknown) =>
    files.repair(programOf(program), idsOf(ids)),
  )
}
