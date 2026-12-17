import type path from 'node:path'
import log from 'electron-log/main'
import type { AwaitingState } from '../shared/types'
import { STREAMING_FILE_TYPE, type TrackFinder, trackFinder } from './rekordboxDb'
import { entryPath } from './rekordboxPlaylists'
import { withCollection } from './rekordboxPlaylistsIpc'
import type { QueueApply, QueueStore } from './rekordboxQueue'

type Added = NonNullable<Extract<QueueApply, { status: 'applied' }>['added']>

// carried: a track that came with its grid (a transfer), which an analysis must not replace.
export function settledAdditions(
  program: string,
  result: QueueApply | 'threw',
  carried: (path: string) => boolean = () => false,
): Added {
  if (program !== 'rekordbox' || result === 'threw' || result.status !== 'applied') return []
  return (result.added ?? []).filter((a) => !carried(a.path))
}

export function noteSettled(
  program: string,
  result: QueueApply | 'threw',
  awaiting: Pick<AwaitingList, 'add' | 'settle' | 'state'>,
  watch: { poke: () => void },
): void {
  // A write Surco applies may repoint a waiting track to its moved, renamed or converted file.
  // The result does not say which tracks were repointed, so any change is read again now,
  // with rekordbox closed, instead of at its next close.
  if (
    program === 'rekordbox' &&
    result !== 'threw' &&
    result.status === 'applied' &&
    (result.tracks > 0 || result.changes > 0) &&
    awaiting.state().tracks > 0
  )
    void awaiting.settle({ byIdOnly: true })
  const added = settledAdditions(program, result)
  if (added.length === 0) return
  awaiting.add(added)
  // The watch stops once nothing is queued, and only its ticks see rekordbox close and settle
  // the list, so without this the pill would not go down until Surco restarts.
  watch.poke()
}

export interface AwaitingList {
  add: (added: Added) => void
  state: () => AwaitingState
  // Tells the listener when what it shows moved without the list changing, as the count of
  // tracks with cues does when the provisional list changes.
  tell: () => void
  // Drops the tracks rekordbox has analysed or no longer lists. A collection that cannot be
  // read leaves the list as it was. By id only, it follows just the entries whose row it knows
  // and keeps the others as they are, without reading every row of the collection.
  settle: (options?: { byIdOnly?: boolean }) => Promise<void>
  // Settles again only when the last settle could not read the collection.
  retry: () => Promise<void>
}

export function createAwaitingList(deps: {
  store: QueueStore
  collection: () => string
  provisional: () => { contentId: string }[]
  // The SQLCipher key of the collection, derived once: opening with the passphrase derives it
  // again on every read, and that blocks the main process.
  key: (collection: string) => Promise<string | undefined>
  onChange: (state: AwaitingState) => void
  platform?: typeof path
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
  let unread = false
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
  const list: AwaitingList = {
    add(added) {
      adopt(deps.collection())
      const fresh = added.filter(
        (a, i) => !paths.includes(a.path) && added.findIndex((b) => b.path === a.path) === i,
      )
      if (fresh.length === 0) return
      paths = [...paths, ...fresh.map((a) => a.path)]
      for (const a of fresh) ids.set(a.path, a.contentId)
      changed()
    },
    state,
    tell,
    async settle(options) {
      const had = paths.length
      adopt(deps.collection())
      if (paths.length === 0) {
        unread = false
        if (had > 0) changed()
        return
      }
      const at = deps.collection()
      const key = await deps.key(at)
      try {
        const waiting = withCollection(
          at,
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
            const still: { path: string; id: string }[] = []
            for (const path of paths) {
              const id = ids.get(path)
              const known = id === undefined ? undefined : (row.get(id) as Row | undefined)
              // Surco moves, renames and converts a file by repointing its row, so a live row
              // of a local file is still the track under whatever path it has now, and the
              // window finds the track by that path. Anything else goes through the full
              // lookup, which can find the file under a new row.
              if (
                id !== undefined &&
                known !== undefined &&
                known.deleted === 0 &&
                known.FolderPath !== null &&
                known.FileType !== STREAMING_FILE_TYPE
              ) {
                if (known.done !== 1)
                  still.push({ path: entryPath(known.FolderPath, deps.platform), id })
                continue
              }
              if (options?.byIdOnly) {
                still.push({ path, id: id ?? '' })
                continue
              }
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
          key,
        )
        if (waiting === null) {
          unread = true
          return
        }
        paths = [...new Set(waiting.map((w) => w.path))]
        ids.clear()
        for (const w of waiting) if (w.id && !ids.has(w.path)) ids.set(w.path, w.id)
        unread = false
        changed()
      } catch (err) {
        // The watch tries again every few seconds while the collection does not read.
        if (!unread) log.warn(`rekordbox awaiting list not settled: ${String(err)}`)
        unread = true
      }
    },
    async retry() {
      if (unread) await list.settle()
    },
  }
  return list
}
