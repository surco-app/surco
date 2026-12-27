import { ipcMain } from 'electron'
import { isGridRef, isGridReviewEntry } from '../shared/gridReview'
import type { GridReviewStore } from './gridReviewStore'

const isName = (v: unknown): v is string => typeof v === 'string' && v !== ''

export function registerGridReviewIpc(store: GridReviewStore, changed: () => void): void {
  // Tells the windows only of a change that was written, and answers the caller with that.
  const done = (written: boolean): boolean => {
    if (written) changed()
    return written
  }
  ipcMain.handle('gridReviews:list', () => store.list())
  ipcMain.handle('gridReviews:add', (_e, entries: unknown) => {
    if (!Array.isArray(entries)) return false
    // One malformed entry must not cost the rest of the batch their review.
    const valid = entries.filter(isGridReviewEntry)
    return valid.length > 0 && done(store.add(valid))
  })
  ipcMain.handle(
    'gridReviews:remove',
    (_e, refs: unknown) =>
      Array.isArray(refs) && refs.length > 0 && refs.every(isGridRef) && done(store.remove(refs)),
  )
  ipcMain.handle(
    'gridReviews:replace',
    (_e, expected: unknown, next: unknown) =>
      isGridReviewEntry(expected) &&
      (next === null || isGridReviewEntry(next)) &&
      done(store.replace(expected, next)),
  )
  ipcMain.handle(
    'gridReviews:accept',
    (_e, ref: unknown, gridFingerprint: unknown) =>
      isGridRef(ref) && isName(gridFingerprint) && done(store.accept(ref, gridFingerprint)),
  )
  ipcMain.handle(
    'gridReviews:reviewAudio',
    (_e, ref: unknown, audio: unknown) =>
      isGridRef(ref) && isName(audio) && done(store.reviewAudio(ref, audio)),
  )
}
