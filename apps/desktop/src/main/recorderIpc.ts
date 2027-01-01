import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { BrowserWindow, ipcMain, shell, systemPreferences } from 'electron'
import log from 'electron-log/main'
import type { KeepAwake } from './keepAwake'
import { createRecorder, type Recorder } from './recorder'

const PRIVACY: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  win32: 'ms-settings:privacy-microphone',
}

// The recorder's IPC, macOS and Windows. Elsewhere the state says it is not supported and the
// page does not offer it.
export function registerRecorderIpc(opts: {
  platform: NodeJS.Platform
  // A file and its leading arguments, so that a test can swap in node and a script.
  command: () => { file: string; prefixArgs: string[] } | null
  folder: () => string
  userData: string
  savedInput: () => string | undefined
  saveInput: (id: string) => void
  keepAwake: Pick<KeepAwake, 'hold'>
}): Recorder {
  const privacy = PRIVACY[opts.platform]
  const send = (channel: string, payload: unknown): void => {
    for (const w of BrowserWindow.getAllWindows())
      if (!w.isDestroyed()) w.webContents.send(channel, payload)
  }
  const recorder = createRecorder({
    supported: privacy !== undefined,
    run: (args) => {
      const command = opts.command()
      if (!command) return null
      return spawn(command.file, [...command.prefixArgs, ...args], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      })
    },
    // Windows asks nothing: it has a switch in its settings, and with it off every sample is
    // silence and no error comes.
    askPermission: async () =>
      opts.platform === 'darwin'
        ? systemPreferences.askForMediaAccess('microphone')
        : systemPreferences.getMediaAccessStatus('microphone') !== 'denied',
    savedInput: opts.savedInput,
    saveInput: opts.saveInput,
    folder: opts.folder,
    unsettledFile: join(opts.userData, 'recordings.json'),
    trash: (path) => shell.trashItem(path),
    keepAwake: opts.keepAwake,
    sendState: (state) => send('recorder:state', state),
    sendLevels: (levels) => send('recorder:levels', levels),
    warn: (message) => log.warn(message),
  })
  ipcMain.handle('recorder:state', () => recorder.state())
  ipcMain.handle('recorder:open', () => recorder.open())
  ipcMain.handle('recorder:close', () => recorder.close())
  ipcMain.handle('recorder:choose', (_e, id: string, pair: number) => recorder.choose(id, pair))
  ipcMain.handle('recorder:start', () => recorder.start())
  ipcMain.handle('recorder:pause', () => recorder.pause())
  ipcMain.handle('recorder:resume', () => recorder.resume())
  ipcMain.handle('recorder:stop', () => recorder.finish())
  ipcMain.handle('recorder:clearClip', () => recorder.clearClip())
  ipcMain.handle('recorder:keep', (_e, name: string) => recorder.keep(name))
  ipcMain.handle('recorder:discard', () => recorder.discard())
  ipcMain.handle('recorder:pending', () => recorder.pending())
  ipcMain.handle('recorder:settle', (_e, path: string) => recorder.settle(path))
  ipcMain.handle('recorder:openPrivacy', async () => {
    if (privacy) await shell.openExternal(privacy)
  })
  return recorder
}
