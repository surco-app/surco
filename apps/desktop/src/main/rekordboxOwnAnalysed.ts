import { randomUUID } from 'node:crypto'
import { lstat, readdir, rm, unlink } from 'node:fs/promises'
import { basename, dirname, extname, resolve } from 'node:path'
import log from 'electron-log/main'
import {
  IncompleteAnalysis,
  type OwnAnalysis,
  type OwnAnalysisJob,
  type OwnAnalysisRun,
} from './ownAnalysis'
import { withCollection } from './rekordboxPlaylistsIpc'
import type { QueueDeps, QueueStore } from './rekordboxQueue'
import type { AnalysisOp, QueueOp } from './rekordboxQueueOps'

export interface OwnAnalysedEntry {
  contentId: string
  analysisPath: string
}

// Kept per collection, the way the queue is. Unlike the waiting list, which empties when Surco
// is pointed at another collection, this is Surco's only record that an analysis there is its
// own, so a switch to a copy and back must not lose it.
export interface OwnAnalysedList {
  add: (collection: string, entry: OwnAnalysedEntry) => void
  has: (collection: string, contentId: string) => boolean
  all: (collection: string) => OwnAnalysedEntry[]
  // Leaves out the tracks rekordbox analysed again (another analysis path) or no longer lists.
  settle: (collection: string, rows: OwnAnalysedEntry[]) => void
}

const isEntry = (e: unknown): e is OwnAnalysedEntry =>
  typeof (e as OwnAnalysedEntry)?.contentId === 'string' &&
  typeof (e as OwnAnalysedEntry)?.analysisPath === 'string'

const isCollections = (c: unknown): c is Record<string, OwnAnalysedEntry[]> =>
  typeof c === 'object' &&
  c !== null &&
  !Array.isArray(c) &&
  Object.values(c).every((entries) => Array.isArray(entries) && entries.every(isEntry))

export function createOwnAnalysedList(store: QueueStore): OwnAnalysedList {
  let collections: Record<string, OwnAnalysedEntry[]> = {}
  try {
    const text = store.read()
    if (text) {
      const saved = JSON.parse(text) as { version?: unknown; collections?: unknown }
      if (saved.version === 2 && isCollections(saved.collections)) collections = saved.collections
      else log.warn('rekordbox own analysed list unreadable, starting empty')
    }
  } catch (err) {
    log.warn(`rekordbox own analysed list unreadable, starting empty: ${String(err)}`)
    collections = {}
  }
  const save = () => store.write(JSON.stringify({ version: 2, collections }))
  const all = (collection: string): OwnAnalysedEntry[] =>
    Object.hasOwn(collections, collection) ? collections[collection] : []
  return {
    add(collection, entry) {
      collections = {
        ...collections,
        [collection]: [...all(collection).filter((e) => e.contentId !== entry.contentId), entry],
      }
      save()
    },
    has: (collection, contentId) => all(collection).some((e) => e.contentId === contentId),
    all,
    settle(collection, rows) {
      const now = new Map(rows.map((r) => [r.contentId, r.analysisPath]))
      const entries = all(collection)
      const kept = entries.filter((e) => now.get(e.contentId) === e.analysisPath)
      if (kept.length === entries.length) return
      const { [collection]: _, ...others } = collections
      collections = kept.length > 0 ? { ...others, [collection]: kept } : others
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
  const at = deps.collection()
  const ids = deps.list.all(at).map((e) => e.contentId)
  if (!at || ids.length === 0) return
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
    if (rows) deps.list.settle(at, rows)
  } catch (err) {
    log.warn(`rekordbox own analysed list not settled: ${String(err)}`)
  }
}

type Discard = (analysis: Pick<OwnAnalysis, 'dir'>) => Promise<void>

const isAnalysis = (op: QueueOp): op is AnalysisOp => op.kind === 'analysis'

// Two rows of one file share a folder, so a folder goes only once no queued analysis names it.
// discard itself refuses anything but a folder directly inside Surco's own.
async function release(dir: string, needed: QueueOp[], discard: Discard): Promise<void> {
  const target = resolve(dir)
  if (needed.some((op) => isAnalysis(op) && resolve(op.dir) === target)) return
  try {
    await discard({ dir: target })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
      log.warn(`own analysis folder ${target} not discarded: ${String(err)}`)
  }
}

export function analyseAdditions(deps: {
  enabled: () => boolean
  analyse: (path: string) => Promise<OwnAnalysis | null>
  discard: Discard
  enqueue: (op: AnalysisOp) => void
  // Asked once when a run of additions has queued anything.
  apply?: () => void
  collection: () => string
  list: Pick<OwnAnalysedList, 'has'>
  // Every queued operation, of every collection.
  queued: () => QueueOp[]
  // The operations queued for the collection in use.
  waiting: () => QueueOp[]
  newId?: () => string
}): (added: { path: string; contentId: string }[]) => Promise<void> {
  // The run is bound to the collection its additions were written to; its caller checks that
  // collection is still the one in use, so waiting() holds that collection's operations.
  const one = async (
    { path, contentId }: { path: string; contentId: string },
    at: string,
  ): Promise<boolean> => {
    // Read for every track, so turning the setting off stops what is still to come.
    if (!deps.enabled()) return false
    if (
      deps.list.has(at, contentId) ||
      deps.waiting().some((op) => isAnalysis(op) && op.contentId === contentId)
    )
      return false
    let analysis: OwnAnalysis | null
    try {
      analysis = await deps.analyse(path)
    } catch (err) {
      if (err instanceof IncompleteAnalysis) await release(err.dir, deps.queued(), deps.discard)
      log.warn(`own analysis of ${basename(path)} left to rekordbox: ${String(err)}`)
      return false
    }
    if (!analysis) return false
    // The analysis takes seconds: the setting may have been turned off meanwhile, or Surco
    // pointed at another collection, whose queue this track's row does not belong to.
    if (!deps.enabled() || deps.collection() !== at) {
      await release(analysis.dir, deps.queued(), deps.discard)
      return false
    }
    try {
      deps.enqueue({
        id: (deps.newId ?? randomUUID)(),
        kind: 'analysis',
        contentId,
        path: analysis.path,
        label: basename(path, extname(path)),
        size: analysis.size,
        mtimeMs: analysis.mtimeMs,
        bpm: analysis.bpm,
        key: analysis.key && { camelot: analysis.key.camelot, name: analysis.key.name },
        dir: analysis.dir,
      })
      return true
    } catch (err) {
      log.warn(`own analysis of ${basename(path)} not queued: ${String(err)}`)
      await release(analysis.dir, deps.queued(), deps.discard)
      return false
    }
  }
  // One track at a time across every write: each analysis decodes the whole track twice in
  // Surco's own process. One write per run, not per track: each write opens a dated copy of the
  // collection.
  let turn: Promise<void> = Promise.resolve()
  return (added) => {
    const at = deps.collection()
    turn = turn
      .then(async () => {
        let queued = false
        try {
          for (const a of added) {
            if (!at || deps.collection() !== at) break
            if (await one(a, at)) queued = true
          }
        } finally {
          // Also when a later track threw: what was queued must still be written.
          if (queued) deps.apply?.()
        }
      })
      .catch((err) => log.warn(`own analysis stopped: ${String(err)}`))
    return turn
  }
}

// The worker runs the newest job first, so the job waits for a low-priority slot like every
// other sweep decode, or a run of these would jump ahead of the track the DJ is looking at.
export function ownAnalysisRunner(deps: {
  ffmpegPath: string
  properties: (path: string) => Promise<{ sampleRateHz: number }>
  duration: (path: string) => Promise<number | null>
  shift: (path: string, sampleRate: number) => Promise<number>
  limit: (task: () => Promise<OwnAnalysisRun | null>) => Promise<OwnAnalysisRun | null>
  work: (job: OwnAnalysisJob) => Promise<OwnAnalysisRun | null>
}): (path: string) => Promise<OwnAnalysisRun | null> {
  return (path) =>
    deps.limit(async () => {
      // The same two probes the row rekordbox got was made from (readFileFacts).
      const [props, seconds] = await Promise.all([deps.properties(path), deps.duration(path)])
      // The 20-minute cap is measured on the length: without one the track is left to rekordbox.
      if (!seconds || !(seconds > 0) || !props.sampleRateHz) return null
      return deps.work({
        input: path,
        ffmpegPath: deps.ffmpegPath,
        sampleRate: props.sampleRateHz,
        shiftMs: await deps.shift(path, props.sampleRateHz),
        durationMs: Math.round(seconds * 1000),
      })
    })
}

async function writtenPaths(
  collection: string,
  ids: string[],
  key: (collection: string) => Promise<string | undefined>,
): Promise<Map<string, string>> {
  const rows = withCollection(
    collection,
    (db) => {
      const row = db.prepare(
        `SELECT AnalysisDataPath AS path FROM djmdContent
          WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0`,
      )
      return ids.flatMap((id) => {
        const found = row.get(id) as { path: string | null } | undefined
        return found?.path ? [[id, found.path] as const] : []
      })
    },
    [],
    await key(collection),
  )
  return new Map(rows)
}

// The batch takes back its own files when an analysis fails; Surco's copy in userData goes once
// the operation leaves the queue, written or not. A batch that did not go through leaves every
// operation queued, folder and all.
export function withOwnAnalyses(
  apply: QueueDeps['applyBatch'],
  deps: {
    enabled: () => boolean
    list: Pick<OwnAnalysedList, 'add'>
    queued: () => QueueOp[]
    discard: Discard
    key: (collection: string) => Promise<string | undefined>
  },
): QueueDeps['applyBatch'] {
  return async (collectionPath, ops, ensureClosed, stillQueued) => {
    const analyses = ops.filter(isAnalysis)
    if (analyses.length === 0) return apply(collectionPath, ops, ensureClosed, stillQueued)
    const ids = new Set(analyses.map((op) => op.id))
    // Read when the batch writes, not when the analysis was queued: turned off since, nothing
    // more of Surco's analysis reaches rekordbox.
    const result = await apply(
      collectionPath,
      ops,
      ensureClosed,
      (id) => stillQueued(id) && (!ids.has(id) || deps.enabled()),
    )
    if (!result.ok) return result
    const given = new Set(ops.map((op) => op.id))
    const applied = new Set(result.outcomes.filter((o) => o.applied).map((o) => o.id))
    const written = analyses.filter((op) => applied.has(op.id))
    void (async () => {
      if (written.length > 0) {
        try {
          const paths = await writtenPaths(
            collectionPath,
            written.map((op) => op.contentId),
            deps.key,
          )
          for (const op of written) {
            const analysisPath = paths.get(op.contentId)
            if (analysisPath)
              deps.list.add(collectionPath, { contentId: op.contentId, analysisPath })
          }
        } catch (err) {
          log.warn(`rekordbox own analysed list not updated: ${String(err)}`)
        }
      }
      // Read now, not before the paths were: an analysis of the same file queued meanwhile needs
      // the same folder. What the batch was given leaves the queue as soon as this returns.
      const left = deps.queued().filter((op) => !given.has(op.id))
      for (const op of analyses) await release(op.dir, left, deps.discard)
    })()
    return result
  }
}

// What a discarded queue dropped is never written.
export async function discardAnalyses(
  ops: QueueOp[],
  deps: { queued: () => QueueOp[]; discard: Discard },
): Promise<void> {
  for (const op of ops.filter(isAnalysis)) await release(op.dir, deps.queued(), deps.discard)
}

// Left by a run that ended half-way: a .partial folder, or an analysis whose operation is gone.
// Only direct children of root are touched, and a link is removed, never followed.
export async function sweepOwnAnalysis(root: string, queued: QueueOp[]): Promise<void> {
  const base = resolve(root)
  const needed = new Set(queued.flatMap((op) => (isAnalysis(op) ? [resolve(op.dir)] : [])))
  let names: string[]
  try {
    names = await readdir(base)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
      log.warn(`own analysis folder not swept: ${String(err)}`)
    return
  }
  for (const name of names) {
    const target = resolve(base, name)
    if (dirname(target) !== base || target === base || needed.has(target)) continue
    try {
      const st = await lstat(target)
      if (st.isSymbolicLink()) await unlink(target)
      else if (st.isDirectory()) await rm(target, { recursive: true, force: true })
    } catch (err) {
      log.warn(`own analysis ${target} not swept: ${String(err)}`)
    }
  }
}
