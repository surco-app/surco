import { type IpcMainInvokeEvent, ipcMain } from 'electron'
import { DJ_PROGRAMS, type DjProgram } from '../shared/djProgram'
import {
  LOST_FILES_CHOOSE,
  LOST_FILES_LIST,
  LOST_FILES_LIST_IDLE,
  LOST_FILES_REMOVE,
  LOST_FILES_REPAIR,
  LOST_FILES_SEARCH,
  LOST_FILES_SEARCH_BEFORE,
} from '../shared/lostFiles'
import type { LostFilesFinder } from './lostFiles'
import type { RemovalStep } from './removeEverywhere'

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
  // Runs in the line of the library writes, with no step where Surco may not write.
  withRemoval: (
    event: IpcMainInvokeEvent,
    program: DjProgram,
    run: (step: RemovalStep | undefined) => Promise<string[]>,
  ) => Promise<string[]>,
  pickFile: (startAt: string | undefined) => Promise<string | null>,
): void {
  ipcMain.handle(LOST_FILES_LIST, (_e, program: unknown) => files.list(programOf(program)))
  ipcMain.handle(LOST_FILES_LIST_IDLE, (_e, program: unknown) => files.listIdle(programOf(program)))
  ipcMain.handle(LOST_FILES_SEARCH, async (_e, program: unknown, asked: unknown) => {
    const [of, ids] = [programOf(program), idsOf(asked)]
    const folder = await pickFolder(await files.folderNear(of, ids))
    return folder === null ? null : files.search(of, folder, ids)
  })
  ipcMain.handle(LOST_FILES_SEARCH_BEFORE, (_e, program: unknown, ids: unknown) =>
    files.searchBefore(programOf(program), idsOf(ids)),
  )
  ipcMain.handle(LOST_FILES_CHOOSE, async (_e, program: unknown, asked: unknown) => {
    const [of, id] = [programOf(program), String(asked)]
    const file = await pickFile(await files.folderNear(of, [id]))
    return file === null ? null : files.choose(of, id, file)
  })
  ipcMain.handle(LOST_FILES_REPAIR, (_e, program: unknown, ids: unknown) =>
    files.repair(programOf(program), idsOf(ids)),
  )
  ipcMain.handle(LOST_FILES_REMOVE, (e, asked: unknown, ids: unknown) => {
    const program = programOf(asked)
    return withRemoval(e, program, async (step) =>
      step ? files.remove(program, idsOf(ids), step) : [],
    )
  })
}
