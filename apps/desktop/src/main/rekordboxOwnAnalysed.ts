import log from 'electron-log/main'
import { withCollection } from './rekordboxPlaylistsIpc'
import type { QueueStore } from './rekordboxQueue'

export interface OwnAnalysedEntry {
  contentId: string
  analysisPath: string
}

export interface OwnAnalysedList {
  add: (entry: OwnAnalysedEntry) => void
  has: (contentId: string) => boolean
  all: () => OwnAnalysedEntry[]
  // Leaves out the tracks rekordbox analysed again (another analysis path) or no longer lists.
  settle: (rows: OwnAnalysedEntry[]) => void
}

const isEntry = (e: unknown): e is OwnAnalysedEntry =>
  typeof (e as OwnAnalysedEntry)?.contentId === 'string' &&
  typeof (e as OwnAnalysedEntry)?.analysisPath === 'string'

export function createOwnAnalysedList(store: QueueStore): OwnAnalysedList {
  let entries: OwnAnalysedEntry[] = []
  try {
    const text = store.read()
    if (text) {
      const saved = JSON.parse(text) as { version?: unknown; entries?: unknown }
      if (saved.version === 1 && Array.isArray(saved.entries) && saved.entries.every(isEntry))
        entries = saved.entries
      else log.warn('rekordbox own analysed list unreadable, starting empty')
    }
  } catch (err) {
    log.warn(`rekordbox own analysed list unreadable, starting empty: ${String(err)}`)
    entries = []
  }
  const save = () => store.write(JSON.stringify({ version: 1, entries }))
  return {
    add(entry) {
      entries = [...entries.filter((e) => e.contentId !== entry.contentId), entry]
      save()
    },
    has: (contentId) => entries.some((e) => e.contentId === contentId),
    all: () => entries,
    settle(rows) {
      const now = new Map(rows.map((r) => [r.contentId, r.analysisPath]))
      const kept = entries.filter((e) => now.get(e.contentId) === e.analysisPath)
      if (kept.length === entries.length) return
      entries = kept
      save()
    },
  }
}

// Reads only the rows of the tracks it remembers: reading every row of a big collection blocks
// the window. A collection that cannot be read leaves the list as it was.
export async function settleOwnAnalysed(deps: {
  list: OwnAnalysedList
  collection: () => string
  key: (collection: string) => Promise<string | undefined>
}): Promise<void> {
  const ids = deps.list.all().map((e) => e.contentId)
  if (ids.length === 0) return
  const at = deps.collection()
  if (!at) return
  try {
    const key = await deps.key(at)
    const rows = withCollection(
      at,
      (db) => {
        const row = db.prepare(
          `SELECT coalesce(AnalysisDataPath, '') AS path FROM djmdContent
            WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0`,
        )
        return ids.flatMap((contentId) => {
          const found = row.get(contentId) as { path: string } | undefined
          return found ? [{ contentId, analysisPath: found.path }] : []
        })
      },
      null,
      key,
    )
    if (rows) deps.list.settle(rows)
  } catch (err) {
    log.warn(`rekordbox own analysed list not settled: ${String(err)}`)
  }
}
