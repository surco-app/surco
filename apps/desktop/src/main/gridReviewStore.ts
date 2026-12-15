import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import log from 'electron-log/main'
import {
  type GridRef,
  type GridReviewEntry,
  type GridReviews,
  gridReviewKey,
  isGridReviewEntry,
} from '../shared/gridReview'

export interface GridReviewStore {
  list(): GridReviews
  add(entries: GridReviewEntry[]): void
  remove(refs: GridRef[]): void
  accept(ref: GridRef, gridFingerprint: string): void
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
  const without = (entries: GridReviewEntry[], refs: GridRef[]): GridReviewEntry[] => {
    const keys = new Set(refs.map(gridReviewKey))
    return entries.filter((e) => !keys.has(gridReviewKey(e)))
  }
  return {
    list: () => {
      const { entries, accepted } = read()
      return { entries, accepted }
    },
    add: (entries) => {
      // A track measured again starts its review over under the newest entry.
      const newest = [...new Map(entries.map((e) => [gridReviewKey(e), e])).values()]
      const keys = new Set(newest.map(gridReviewKey))
      // Up for review again, its grid is no longer one the DJ took as it is: that is also
      // what lets the Undo of a Reviewed take the acceptance back by adding the entry.
      mutate((all) => ({
        entries: [...without(all.entries, newest), ...newest],
        accepted: Object.fromEntries(
          Object.entries(all.accepted).filter(([key]) => !keys.has(key)),
        ),
      }))
    },
    remove: (refs) => {
      mutate((all) => ({ ...all, entries: without(all.entries, refs) }))
    },
    accept: (ref, gridFingerprint) => {
      mutate((all) => ({
        entries: without(all.entries, [ref]),
        accepted: { ...all.accepted, [gridReviewKey(ref)]: gridFingerprint },
      }))
    },
  }
}
