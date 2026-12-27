import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import log from 'electron-log/main'
import {
  type GridRef,
  type GridReviewEntry,
  type GridReviews,
  gridReviewKey,
  isGridReviewEntry,
} from '../shared/gridReview'

// Each change answers whether it was written: the batch has saved grids in the program by
// then, and one whose entry was not kept has to be told to the DJ.
export interface GridReviewStore {
  list(): GridReviews
  add(entries: GridReviewEntry[]): boolean
  remove(refs: GridRef[]): boolean
  accept(ref: GridRef, gridFingerprint: string): boolean
  reviewAudio(ref: GridRef, audio: string): boolean
  forgetAudio(refs: GridRef[]): boolean
  // Puts next (or nothing) where expected stands, only while it stands there unchanged and its
  // grid is not one the DJ accepted.
  replace(expected: GridReviewEntry, next: GridReviewEntry | null): boolean
}

interface StoreFile extends GridReviews {
  version: 1
}

type Read = GridReviews & { state: 'ok' | 'absent' | 'corrupt' | 'unreadable' }

const isMap = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const namesOf = (v: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(v).filter((pair): pair is [string, string] => typeof pair[1] === 'string'),
  )

// Only a store that holds one says so, as the files written before it never did.
const withAudio = (reviews: GridReviews): GridReviews => {
  const { audioReviewed, ...rest } = reviews
  return audioReviewed && Object.keys(audioReviewed).length > 0 ? reviews : rest
}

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
          ...withAudio({
            entries: data.entries.filter(isGridReviewEntry),
            accepted: namesOf(data.accepted),
            audioReviewed: isMap(data.audioReviewed) ? namesOf(data.audioReviewed) : {},
          }),
          state: 'ok',
        }
    } catch {}
    return { entries: [], accepted: {}, state: 'corrupt' }
  }
  const save = (reviews: GridReviews): void => {
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, ...withAudio(reviews) } satisfies StoreFile))
    renameSync(tmp, file)
  }
  // A write built on a failed read would erase every pending review and every accepted
  // grid: a transient read error refuses the change, and a broken file is moved aside
  // before it is replaced.
  const mutate = (change: (reviews: GridReviews) => GridReviews): boolean => {
    const { state, ...reviews } = read()
    if (state === 'unreadable') {
      log.warn(`grid-reviews store unreadable, change skipped: ${file}`)
      return false
    }
    try {
      if (state === 'corrupt') {
        const aside = `${file}.corrupt-${Date.now()}`
        renameSync(file, aside)
        log.warn(`grid-reviews store was corrupt, kept as ${aside}`)
      }
      save(change(reviews))
      return true
    } catch (error) {
      log.error(`grid-reviews store not written: ${file}`, error)
      return false
    }
  }
  const without = (entries: GridReviewEntry[], refs: GridRef[]): GridReviewEntry[] => {
    const keys = new Set(refs.map(gridReviewKey))
    return entries.filter((e) => !keys.has(gridReviewKey(e)))
  }
  return {
    list: () => {
      const { state: _, ...reviews } = read()
      return reviews
    },
    add: (entries) => {
      // A track measured again starts its review over under the newest entry.
      const newest = [...new Map(entries.map((e) => [gridReviewKey(e), e])).values()]
      const keys = new Set(newest.map(gridReviewKey))
      // Set aside again for its audio, the track is once more a question on that audio; set
      // aside for its grid, what the DJ said of the audio still holds.
      const shifted = new Set(
        newest
          .filter((e) => e.state.kind === 'aside' && e.state.reason.kind === 'shiftedAudio')
          .map(gridReviewKey),
      )
      // Up for review again, its grid is no longer one the DJ took as it is: that is also
      // what lets the Undo of a Reviewed take the acceptance back by adding the entry.
      return mutate((all) => ({
        entries: [...without(all.entries, newest), ...newest],
        accepted: Object.fromEntries(
          Object.entries(all.accepted).filter(([key]) => !keys.has(key)),
        ),
        audioReviewed: Object.fromEntries(
          Object.entries(all.audioReviewed ?? {}).filter(([key]) => !shifted.has(key)),
        ),
      }))
    },
    remove: (refs) => mutate((all) => ({ ...all, entries: without(all.entries, refs) })),
    replace: (expected, next) => {
      const key = gridReviewKey(expected)
      if (next !== null && gridReviewKey(next) !== key) return false
      const { entries, accepted } = read()
      const held = entries.find((e) => gridReviewKey(e) === key)
      if (!held || key in accepted || JSON.stringify(held) !== JSON.stringify(expected))
        return false
      return mutate((all) => ({
        ...all,
        entries:
          next === null
            ? without(all.entries, [expected])
            : all.entries.map((e) => (gridReviewKey(e) === key ? next : e)),
      }))
    },
    accept: (ref, gridFingerprint) =>
      mutate((all) => ({
        ...all,
        entries: without(all.entries, [ref]),
        accepted: { ...all.accepted, [gridReviewKey(ref)]: gridFingerprint },
      })),
    reviewAudio: (ref, audio) =>
      mutate((all) => ({
        ...all,
        entries: without(all.entries, [ref]),
        audioReviewed: { ...all.audioReviewed, [gridReviewKey(ref)]: audio },
      })),
    forgetAudio: (refs) => {
      const keys = new Set(refs.map(gridReviewKey))
      return mutate((all) => ({
        ...all,
        audioReviewed: Object.fromEntries(
          Object.entries(all.audioReviewed ?? {}).filter(([key]) => !keys.has(key)),
        ),
      }))
    },
  }
}
