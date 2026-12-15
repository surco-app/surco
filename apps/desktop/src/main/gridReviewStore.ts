import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import log from 'electron-log/main'
import { type GridReviewEntry, type GridReviews, isGridReviewEntry } from '../shared/gridReview'

export interface GridReviewStore {
  list(): GridReviews
  add(entries: GridReviewEntry[]): void
  remove(contentIds: string[]): void
  accept(contentId: string, gridFingerprint: string): void
}

interface StoreFile extends GridReviews {
  version: 1
}

type Read = GridReviews & { state: 'ok' | 'absent' | 'corrupt' | 'unreadable' }

const isMap = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export function createGridReviewStore(file: string): GridReviewStore {
  const read = (): Read => {
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch (e) {
      return {
        entries: [],
        accepted: {},
        state: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : 'unreadable',
      }
    }
    try {
      const data: unknown = JSON.parse(text)
      if (isMap(data) && Array.isArray(data.entries) && isMap(data.accepted))
        return {
          entries: data.entries.filter(isGridReviewEntry),
          accepted: Object.fromEntries(
            Object.entries(data.accepted).filter(
              (pair): pair is [string, string] => typeof pair[1] === 'string',
            ),
          ),
          state: 'ok',
        }
    } catch {}
    return { entries: [], accepted: {}, state: 'corrupt' }
  }
  const save = (reviews: GridReviews): void => {
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, ...reviews } satisfies StoreFile))
    renameSync(tmp, file)
  }
  // A write built on a failed read would erase every pending review and every accepted
  // grid: a transient read error refuses the change, and a broken file is moved aside
  // before it is replaced.
  const mutate = (change: (reviews: GridReviews) => GridReviews): void => {
    const { state, ...reviews } = read()
    if (state === 'unreadable') {
      log.warn(`grid-reviews store unreadable, change skipped: ${file}`)
      return
    }
    if (state === 'corrupt') {
      const aside = `${file}.corrupt-${Date.now()}`
      renameSync(file, aside)
      log.warn(`grid-reviews store was corrupt, kept as ${aside}`)
    }
    save(change(reviews))
  }
  const without = (entries: GridReviewEntry[], contentIds: Set<string>): GridReviewEntry[] =>
    entries.filter((e) => !contentIds.has(e.contentId))
  return {
    list: () => {
      const { entries, accepted } = read()
      return { entries, accepted }
    },
    add: (entries) => {
      // A track measured again starts its review over under the newest entry.
      const newest = [...new Map(entries.map((e) => [e.contentId, e])).values()]
      const ids = new Set(newest.map((e) => e.contentId))
      mutate((all) => ({ ...all, entries: [...without(all.entries, ids), ...newest] }))
    },
    remove: (contentIds) => {
      const ids = new Set(contentIds)
      mutate((all) => ({ ...all, entries: without(all.entries, ids) }))
    },
    accept: (contentId, gridFingerprint) => {
      mutate((all) => ({
        entries: without(all.entries, new Set([contentId])),
        accepted: { ...all.accepted, [contentId]: gridFingerprint },
      }))
    },
  }
}
