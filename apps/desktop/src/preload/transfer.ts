import type { IpcRenderer } from 'electron'
import {
  TRANSFER_EVENT,
  TRANSFER_FORGET,
  TRANSFER_PLAN,
  TRANSFER_START,
  TRANSFER_UNDO,
  type TransferApi,
  type TransferEvent,
} from '../shared/transferApi'

export function createTransferApi(
  ipc: Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>,
): TransferApi {
  return {
    plan: (req) => ipc.invoke(TRANSFER_PLAN, req),
    start: (req) => ipc.invoke(TRANSFER_START, req),
    undo: () => ipc.invoke(TRANSFER_UNDO),
    forget: () => ipc.invoke(TRANSFER_FORGET),
    onEvent: (cb) => {
      const listener = (_e: unknown, event: TransferEvent): void => cb(event)
      ipc.on(TRANSFER_EVENT, listener)
      return () => ipc.removeListener(TRANSFER_EVENT, listener)
    },
  }
}
