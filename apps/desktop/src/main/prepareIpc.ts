import { ipcMain } from 'electron'
import { DJ_PROGRAMS, type DjProgram } from '../shared/djProgram'
import { isPreparedTrack, type PlacedTrack, type PreparedTrack } from '../shared/prepare'
import type { PrepareStore } from './prepareStore'

const isProgram = (v: unknown): v is DjProgram => (DJ_PROGRAMS as readonly unknown[]).includes(v)

const isTracks = (v: unknown): v is PreparedTrack[] => Array.isArray(v) && v.every(isPreparedTrack)

const isPlaced = (v: unknown): v is PlacedTrack[] =>
  isTracks(v) &&
  v.every((track) => {
    const { at } = track as PlacedTrack
    return Number.isInteger(at) && at >= 0
  })

export function registerPrepareIpc(store: PrepareStore, changed: () => void): void {
  // Tells the windows only when a list is no longer what they drew.
  const told = <T extends unknown[]>(moved: T | null): T | null => {
    if (moved?.length) changed()
    return moved
  }
  ipcMain.handle('prepare:list', () => store.list())
  ipcMain.handle('prepare:add', (_e, program: unknown, tracks: unknown) =>
    isProgram(program) && isTracks(tracks) ? told(store.add(program, tracks)) : null,
  )
  ipcMain.handle('prepare:remove', (_e, program: unknown, tracks: unknown) =>
    isProgram(program) && isTracks(tracks) ? told(store.remove(program, tracks)) : null,
  )
  ipcMain.handle('prepare:restore', (_e, program: unknown, placed: unknown) => {
    if (!isProgram(program) || !isPlaced(placed)) return false
    // The store answers whether the list could be written, not whether there was anything to put
    // back.
    const before = JSON.stringify(store.list()[program])
    const written = store.restore(program, placed)
    if (written && JSON.stringify(store.list()[program]) !== before) changed()
    return written
  })
}
