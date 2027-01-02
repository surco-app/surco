import type { IpcRenderer } from 'electron'
import type { RecorderApi } from '../shared/recorder'

type RecorderIpc = Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>

export function createRecorderApi(ipc: RecorderIpc): RecorderApi {
  const subscribe =
    <T>(channel: string) =>
    (cb: (value: T) => void): (() => void) => {
      const listener = (_event: unknown, value: T): void => cb(value)
      ipc.on(channel, listener)
      return () => {
        ipc.removeListener(channel, listener)
      }
    }
  return {
    state: () => ipc.invoke('recorder:state'),
    open: () => ipc.invoke('recorder:open'),
    close: () => ipc.invoke('recorder:close'),
    choose: (id, pair) => ipc.invoke('recorder:choose', id, pair),
    start: () => ipc.invoke('recorder:start'),
    pause: () => ipc.invoke('recorder:pause'),
    resume: () => ipc.invoke('recorder:resume'),
    stop: () => ipc.invoke('recorder:stop'),
    clearClip: () => ipc.invoke('recorder:clearClip'),
    setOptions: (patch) => ipc.invoke('recorder:setOptions', patch),
    pickFolder: () => ipc.invoke('recorder:pickFolder'),
    keep: (name) => ipc.invoke('recorder:keep', name),
    discard: () => ipc.invoke('recorder:discard'),
    pending: () => ipc.invoke('recorder:pending'),
    settle: (path, movedTo) => ipc.invoke('recorder:settle', path, movedTo),
    openPrivacy: () => ipc.invoke('recorder:openPrivacy'),
    onState: subscribe('recorder:state'),
    onLevels: subscribe('recorder:levels'),
    onNews: subscribe('recorder:news'),
  }
}
