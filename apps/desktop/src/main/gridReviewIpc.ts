import { ipcMain } from 'electron'
import { isGridReviewEntry } from '../shared/gridReview'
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
  ipcMain.handle('gridReviews:remove', (_e, contentIds: unknown) => {
    if (!Array.isArray(contentIds) || contentIds.length === 0 || !contentIds.every(isName)) return
    store.remove(contentIds)
    changed()
  })
  ipcMain.handle('gridReviews:accept', (_e, contentId: unknown, gridFingerprint: unknown) => {
    if (!isName(contentId) || !isName(gridFingerprint)) return
    store.accept(contentId, gridFingerprint)
    changed()
  })
}
