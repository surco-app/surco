import log from 'electron-log/main'
import { trackFinder } from './rekordboxDb'
import { withCollection } from './rekordboxPlaylistsIpc'
import type { QueueStore } from './rekordboxQueue'

export interface AwaitingState {
  tracks: number
  withCues: number
  paths: string[]
}

export interface AwaitingList {
  add: (paths: string[]) => void
  state: () => AwaitingState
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
  let stored = deps.collection()
  const ids = new Map<string, string>()
  try {
    const text = deps.store.read()
    if (text) {
      const saved = JSON.parse(text) as { collection: string; paths: string[] }
      if (saved.collection === stored) paths = saved.paths
    }
  } catch (err) {
    log.warn(`rekordbox awaiting list unreadable, starting empty: ${String(err)}`)
    paths = []
  }
  const state = (): AwaitingState => {
    const withCues = new Set(deps.provisional().map((e) => e.contentId))
    return {
      tracks: paths.length,
      withCues: paths.filter((p) => withCues.has(ids.get(p) ?? '')).length,
      paths,
    }
  }
  let told = JSON.stringify(state())
  const changed = () => {
    deps.store.write(JSON.stringify({ version: 1, collection: stored, paths }))
    const now = state()
    const key = JSON.stringify(now)
    if (key === told) return
    told = key
    deps.onChange(now)
  }
  return {
    add(added) {
      const current = deps.collection()
      if (current !== stored) {
        stored = current
        paths = []
        ids.clear()
      }
      const fresh = [...new Set(added)].filter((p) => !paths.includes(p))
      if (fresh.length === 0) return
      paths = [...paths, ...fresh]
      changed()
    },
    state,
    settle() {
      if (paths.length === 0) return
      try {
        const waiting = withCollection(
          deps.collection(),
          (db) => {
            const find = trackFinder(db)
            const analysed = db.prepare(
              "SELECT coalesce(AnalysisDataPath, '') <> '' AS done FROM djmdContent WHERE ID = ?",
            )
            const still: { path: string; id: string }[] = []
            for (const path of paths) {
              const match = find(path)
              if (match === null) continue
              if ('ambiguous' in match) {
                still.push({ path, id: ids.get(path) ?? '' })
                continue
              }
              const row = analysed.get(match.id) as { done: number } | undefined
              if (!row?.done) still.push({ path, id: match.id })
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
