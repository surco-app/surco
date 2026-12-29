import type { IpcRenderer } from 'electron'
import {
  LOST_FILES_LIST,
  LOST_FILES_REPAIR,
  LOST_FILES_SEARCH,
  type LostFilesApi,
} from '../shared/lostFiles'

export function createLostFilesApi(ipc: Pick<IpcRenderer, 'invoke'>): LostFilesApi {
  return {
    list: (program) => ipc.invoke(LOST_FILES_LIST, program),
    search: (program) => ipc.invoke(LOST_FILES_SEARCH, program),
    repair: (program, ids) => ipc.invoke(LOST_FILES_REPAIR, program, ids),
  }
}
