import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import log from 'electron-log/main'
import { DJ_PROGRAMS, type DjProgram } from '../shared/djProgram'
import {
  isPreparedTrack,
  type PlacedTrack,
  type PreparedLists,
  type PreparedTrack,
  withoutPrepared,
  withPrepared,
  withRestored,
} from '../shared/prepare'

export interface PrepareStore {
  list(): PreparedLists
  // null: the list could not be written
  add(program: DjProgram, tracks: PreparedTrack[]): PreparedTrack[] | null
  remove(program: DjProgram, tracks: PreparedTrack[]): PlacedTrack[] | null
  restore(program: DjProgram, placed: PlacedTrack[]): boolean
  // Answers whether a list named the file and was rewritten.
  movePath(from: string, to: string): boolean
}

interface StoreFile {
  version: 1
  lists: PreparedLists
}

interface Read {
  lists: PreparedLists
  state: 'ok' | 'absent' | 'corrupt' | 'unreadable'
}

const isMap = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const listsOf = (v: Record<string, unknown>): PreparedLists => {
  const lists: PreparedLists = {}
  for (const program of DJ_PROGRAMS) {
    const rows = v[program]
    if (Array.isArray(rows)) lists[program] = rows.filter(isPreparedTrack)
  }
  return lists
}

export function createPrepareStore(file: string): PrepareStore {
  const read = (): Read => {
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch (e) {
      return {
        lists: {},
        state: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : 'unreadable',
      }
    }
    try {
      const data: unknown = JSON.parse(text)
      if (isMap(data) && isMap(data.lists)) return { lists: listsOf(data.lists), state: 'ok' }
    } catch {}
    return { lists: {}, state: 'corrupt' }
  }
  const save = (lists: PreparedLists): void => {
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, lists } satisfies StoreFile))
    renameSync(tmp, file)
  }
  // A write built on a failed read would erase every list: a transient read error refuses
  // the change, and a broken file is moved aside before it is replaced.
  const mutate = <T>(change: (lists: PreparedLists) => T): T | null => {
    const { state, lists } = read()
    if (state === 'unreadable') {
      log.warn(`prepare store unreadable, change skipped: ${file}`)
      return null
    }
    try {
      if (state === 'corrupt') {
        const aside = `${file}.corrupt-${Date.now()}`
        renameSync(file, aside)
        log.warn(`prepare store was corrupt, kept as ${aside}`)
      }
      const answer = change(lists)
      save(lists)
      return answer
    } catch (error) {
      log.error(`prepare store not written: ${file}`, error)
      return null
    }
  }
  return {
    list: () => read().lists,
    add: (program, tracks) =>
      mutate((lists) => {
        const { list, added } = withPrepared(lists[program] ?? [], tracks)
        lists[program] = list
        return added
      }),
    remove: (program, tracks) =>
      mutate((lists) => {
        const { list, removed } = withoutPrepared(lists[program] ?? [], tracks)
        lists[program] = list
        return removed
      }),
    restore: (program, placed) =>
      mutate((lists) => {
        lists[program] = withRestored(lists[program] ?? [], placed)
        return true
      }) ?? false,
    movePath: (from, to) => {
      const gone = from.normalize('NFC')
      const moves = (track: PreparedTrack): boolean => track.path.normalize('NFC') === gone
      if (!Object.values(read().lists).some((list) => list.some(moves))) return false
      return (
        mutate((lists) => {
          for (const program of DJ_PROGRAMS) {
            const list = lists[program]
            if (!list?.some(moves)) continue
            // The new file may be in the list already, when it is the one being replaced.
            lists[program] = withPrepared(
              [],
              list.map((track) => (moves(track) ? { ...track, path: to } : track)),
            ).list
          }
          return true
        }) ?? false
      )
    },
  }
}

export function followPrepared(
  store: PrepareStore,
  job: { inputPath: string; replacesPath?: string },
  result: { outputPath: string; skipped?: boolean },
  exists: (path: string) => boolean,
): boolean {
  if (result.skipped) return false
  let moved = false
  // Called once the file has landed: a store that cannot be written is logged, never a
  // failed job.
  try {
    for (const from of [job.inputPath, job.replacesPath]) {
      if (from && from !== result.outputPath && !exists(from))
        moved = store.movePath(from, result.outputPath) || moved
    }
  } catch (e) {
    log.error('prepare store: could not follow the converted file', e)
  }
  return moved
}
