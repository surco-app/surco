import { ipcMain } from 'electron'
import type { SessionData, SessionEdit } from '../shared/types'
import { loadLastSession, loadPreviousSession, saveLastSession } from './session'

export function registerSessionIpc(): void {
  // The reopen-last-session pair: the renderer saves the loaded paths and staged
  // edits as they change and asks for them back at launch to offer restoring the
  // previous crate — edits included, so a crash never loses unapplied metadata.
  ipcMain.handle('session:get', () => loadLastSession())
  ipcMain.handle('session:get-previous', () => loadPreviousSession())
  ipcMain.handle(
    'session:set',
    (
      _e,
      paths: string[],
      edits: Record<string, SessionEdit>,
      view?: unknown,
      baked?: SessionData['baked'],
      sides?: SessionData['sides'],
      recovered?: SessionData['recovered'],
    ) => saveLastSession(paths, edits, view, baked, sides, recovered),
  )
  // The renderer's last write as its page goes away. The reply is set even when the write
  // throws, or the blocked renderer would never be let go.
  ipcMain.on(
    'session:set-sync',
    (
      e,
      paths: string[],
      edits: Record<string, SessionEdit>,
      view?: unknown,
      baked?: SessionData['baked'],
      sides?: SessionData['sides'],
      recovered?: SessionData['recovered'],
    ) => {
      try {
        saveLastSession(paths, edits, view, baked, sides, recovered)
      } finally {
        e.returnValue = null
      }
    },
  )
}
