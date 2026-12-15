import { ipcMain } from 'electron'
import { isGridRef, isGridReviewEntry } from '../shared/gridReview'
import type { GridReviewStore } from './gridReviewStore'

const isName = (v: unknown): v is string => typeof v === 'string' && v !== ''

export function registerGridReviewIpc(store: GridReviewStore, changed: () => void): void {
  ipcMain.handle('gridReviews:list', () => store.list())
  ipcMain.handle('gridReviews:add', (_e, entries: unknown) => {
    if (!Array.isArray(entries)) return
    // One malformed entry must not cost the rest of the batch their review.
    const valid = entries.filter(isGridReviewEntry)
    if (valid.length === 0) return
    store.add(valid)
    changed()
  })
  ipcMain.handle('gridReviews:remove', (_e, refs: unknown) => {
    if (!Array.isArray(refs) || refs.length === 0 || !refs.every(isGridRef)) return
    store.remove(refs)
    changed()
  })
  ipcMain.handle('gridReviews:accept', (_e, ref: unknown, gridFingerprint: unknown) => {
    if (!isGridRef(ref) || !isName(gridFingerprint)) return
    store.accept(ref, gridFingerprint)
    changed()
  })
}
