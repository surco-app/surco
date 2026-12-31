import type { IpcRenderer } from 'electron'
import {
  LOST_FILES_CHOOSE,
  LOST_FILES_LIST,
  LOST_FILES_LIST_IDLE,
  LOST_FILES_REMOVE,
  LOST_FILES_REPAIR,
  LOST_FILES_SEARCH,
  LOST_FILES_SEARCH_BEFORE,
  type LostFilesApi,
} from '../shared/lostFiles'

export function createLostFilesApi(ipc: Pick<IpcRenderer, 'invoke'>): LostFilesApi {
  return {
    list: (program) => ipc.invoke(LOST_FILES_LIST, program),
    listIdle: (program) => ipc.invoke(LOST_FILES_LIST_IDLE, program),
    searchBefore: (program, ids) => ipc.invoke(LOST_FILES_SEARCH_BEFORE, program, ids),
    search: (program, ids) => ipc.invoke(LOST_FILES_SEARCH, program, ids),
    choose: (program, id) => ipc.invoke(LOST_FILES_CHOOSE, program, id),
    repair: (program, ids) => ipc.invoke(LOST_FILES_REPAIR, program, ids),
    remove: (program, ids) => ipc.invoke(LOST_FILES_REMOVE, program, ids),
  }
}
