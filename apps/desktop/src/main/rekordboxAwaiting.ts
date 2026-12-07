import log from 'electron-log/main'
import type { AwaitingState } from '../shared/types'
import { rekordboxPathKey, STREAMING_FILE_TYPE, type TrackFinder, trackFinder } from './rekordboxDb'
import { withCollection } from './rekordboxPlaylistsIpc'
import type { QueueApply, QueueStore } from './rekordboxQueue'

export function settledAdditions(program: string, result: QueueApply | 'threw'): string[] {
  if (program !== 'rekordbox' || result === 'threw' || result.status !== 'applied') return []
  return result.added ?? []
}

export function noteSettled(
  program: string,
  result: QueueApply | 'threw',
  awaiting: Pick<AwaitingList, 'add'>,
  watch: { poke: () => void },
): void {
  const added = settledAdditions(program, result)
  if (added.length === 0) return
  awaiting.add(added)
  // The watch stops once nothing is queued, and only its ticks see rekordbox close and settle
  // the list, so without this the pill would not go down until Surco restarts.
  watch.poke()
}

export interface AwaitingList {
  add: (paths: string[]) => void
  state: () => AwaitingState
  // Tells the listener when what it shows moved without the list changing, as the count of
  // tracks with cues does when the provisional list changes.
  tell: () => void
  // Drops the tracks rekordbox has analysed or no longer lists. A collection that cannot be
  // read leaves the list as it was.
  settle: () => void
}

export function createAwaitingList(deps: {
  store: QueueStore
  collection: () => string
  provisional: () => { contentId: string }[]
  onChange: (state: AwaitingState) => void
}): AwaitingList {
  let paths: string[] = []
  let stored = ''
  const ids = new Map<string, string>()
  try {
    const text = deps.store.read()
    if (text) {
      const saved = JSON.parse(text) as {
        version?: unknown
        collection?: unknown
        paths?: unknown
        ids?: unknown
      }
      const savedIds = saved.ids ?? {}
      if (
        saved.version === 1 &&
        typeof saved.collection === 'string' &&
        Array.isArray(saved.paths) &&
        saved.paths.every((p) => typeof p === 'string') &&
        typeof savedIds === 'object' &&
        savedIds !== null &&
        !Array.isArray(savedIds) &&
        Object.values(savedIds).every((id) => typeof id === 'string')
      ) {
        stored = saved.collection
        paths = saved.paths
        for (const [path, id] of Object.entries(savedIds as Record<string, string>))
          if (paths.includes(path)) ids.set(path, id)
      }
    }
  } catch (err) {
    log.warn(`rekordbox awaiting list unreadable, starting empty: ${String(err)}`)
    paths = []
  }
  // An empty path means the collection is not known right now (drive unplugged, setting
  // unreadable), not that it is another one, so it never empties what is waiting.
  const adopt = (current: string) => {
    if (current === '') return
    if (stored !== '' && stored !== current) {
      paths = []
      ids.clear()
    }
    stored = current
  }
  adopt(deps.collection())
  const state = (): AwaitingState => {
    const withCues = new Set(deps.provisional().map((e) => e.contentId))
    return {
      tracks: paths.length,
      withCues: paths.filter((p) => withCues.has(ids.get(p) ?? '')).length,
      paths,
    }
  }
  // Surco has just written the track into rekordbox, so the collection reads now; when it does
  // not, the next settle learns the id.
  const learnIds = (added: string[]) => {
    try {
      const found = withCollection(
        deps.collection(),
        (db) => {
          const find = trackFinder(db)
          return added.flatMap((path) => {
            const match = find(path)
            return match && !('ambiguous' in match) ? [{ path, id: match.id }] : []
          })
        },
        [],
      )
      for (const f of found) ids.set(f.path, f.id)
    } catch (err) {
      log.warn(`rekordbox awaiting ids not read: ${String(err)}`)
    }
  }
  let told = JSON.stringify(state())
  const changed = () => {
    const known = Object.fromEntries(paths.flatMap((p) => (ids.has(p) ? [[p, ids.get(p)]] : [])))
    deps.store.write(JSON.stringify({ version: 1, collection: stored, paths, ids: known }))
    tell()
  }
  const tell = () => {
    const now = state()
    const key = JSON.stringify(now)
    if (key === told) return
    told = key
    deps.onChange(now)
  }
  return {
    add(added) {
      adopt(deps.collection())
      const fresh = [...new Set(added)].filter((p) => !paths.includes(p))
      if (fresh.length === 0) return
      paths = [...paths, ...fresh]
      learnIds(fresh)
      changed()
    },
    state,
    tell,
    settle() {
      const had = paths.length
      adopt(deps.collection())
      if (paths.length === 0) {
        if (had > 0) changed()
        return
      }
      try {
        const waiting = withCollection(
          deps.collection(),
          (db) => {
            let finder: TrackFinder | null = null
            const row = db.prepare(
              `SELECT FolderPath, FileType, coalesce(rb_local_deleted, 0) AS deleted,
                      coalesce(AnalysisDataPath, '') <> '' AS done
                 FROM djmdContent WHERE ID = ?`,
            )
            type Row = {
              FolderPath: string | null
              FileType: number
              deleted: number
              done: number
            }
            const isAnalysed = (id: string) => (row.get(id) as Row | undefined)?.done === 1
            const samePath = rekordboxPathKey()
            const still: { path: string; id: string }[] = []
            for (const path of paths) {
              const id = ids.get(path)
              const known = id === undefined ? undefined : (row.get(id) as Row | undefined)
              // The row is still the file only on the terms trackFinder sets; anything else
              // goes through the full lookup, which can find the file under a new row.
              if (
                id !== undefined &&
                known !== undefined &&
                known.deleted === 0 &&
                known.FolderPath !== null &&
                known.FileType !== STREAMING_FILE_TYPE &&
                samePath(known.FolderPath) === samePath(path)
              ) {
                if (known.done !== 1) still.push({ path, id })
                continue
              }
              ids.delete(path)
              finder ??= trackFinder(db)
              const match = finder(path)
              if (match === null) continue
              if ('ambiguous' in match) {
                // Two rows for one file can stay that way for good, so the track waits only
                // while one of them is unanalysed instead of for a verdict that never comes.
                if (match.ambiguous.some((id) => !isAnalysed(id))) still.push({ path, id: '' })
                continue
              }
              if (!isAnalysed(match.id)) still.push({ path, id: match.id })
            }
            return still
          },
          null,
        )
        if (waiting === null) return
        paths = waiting.map((w) => w.path)
        for (const w of waiting) if (w.id) ids.set(w.path, w.id)
        changed()
      } catch (err) {
        log.warn(`rekordbox awaiting list not settled: ${String(err)}`)
      }
    },
  }
}
