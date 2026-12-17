import { randomUUID } from 'node:crypto'
import { basename, extname } from 'node:path'
import log from 'electron-log/main'
import type { DjReadMain } from '../shared/djApi'
import type { DjProgram, LibraryProgram } from '../shared/djProgram'
import type { CarriedTrack, TransferPlan } from '../shared/transferPlan'
import type { CopyReason, LibraryCopy, RestoreResult, SourceNode } from '../shared/types'
import type { CueReader } from './cueSource'
import type { TracksIn } from './libraryFileUse'
import type { ContentFacts } from './rekordboxContentAdd'
import type { RekordboxMeta } from './rekordboxMetadata'
import type { QueueApply, QueueStore, RekordboxQueue } from './rekordboxQueue'
import type { CuesOp, EditOp, OpOutcome, QueueOp, TrackOp } from './rekordboxQueueOps'
import { stillWaiting } from './rekordboxQueueWatch'

export type TransferEvent =
  | { phase: 'reading' }
  | { phase: 'waiting'; to: DjProgram }
  | { phase: 'writing'; to: DjProgram }
  | {
      phase: 'done'
      to: DjProgram
      tracks: number
      playlists: number
      notFound: string[]
      refused: string[]
    }
  | { phase: 'failed'; reason: string }

export interface TransferRunDeps {
  queue: (program: DjProgram) => Pick<RekordboxQueue, 'enqueue' | 'queuedOps'> & {
    applyQuietly: () => void
    hold: (on: boolean) => void
  }
  moments: { begin: (reason: CopyReason, programs?: readonly LibraryProgram[]) => void }
  isRunning: (program: DjProgram) => Promise<boolean>
  tracksIn: (program: DjProgram, paths: string[]) => Promise<TracksIn>
  cues: Record<DjProgram, Pick<CueReader, 'trackCues'>>
  read: Record<DjProgram, Pick<DjReadMain, 'tree'>>
  meta: (path: string) => Promise<RekordboxMeta | null>
  facts: (path: string, meta: RekordboxMeta) => Promise<ContentFacts | null>
  copies: (program: DjProgram) => Promise<LibraryCopy[]>
  restore: (program: DjProgram, copyId: string) => Promise<RestoreResult>
  store: Pick<QueueStore, 'read' | 'write'>
  emit: (event: TransferEvent) => void
  now?: () => number
  newId?: () => string
}

export interface TransferRunner {
  start(plan: TransferPlan, to: DjProgram): Promise<void>
  // On app start: carries on with a transfer a quit left halfway.
  resume(): Promise<void>
  // Puts back the copy of the destination taken before the transfer's first write.
  undo(): Promise<RestoreResult>
  // Every apply of every program's queue, as queueSettled hears it.
  settled(program: DjProgram, result: QueueApply | 'threw'): Promise<void>
}

type Role =
  | { kind: 'track'; path: string }
  | { kind: 'cues'; path: string }
  | { kind: 'delete' | 'create'; playlist: string[]; folder: boolean }

// What a transfer still has to do, kept in userData so a quit between passes loses nothing.
// step 0 is pass 1; step 1 writes the new tracks' cues and deletes the playlists it replaces;
// step 2 + d creates the folders and playlists d levels deep.
interface Run {
  to: DjProgram
  startedAt: number
  step: number
  ops: Record<string, Role>
  added: CarriedTrack[]
  playlists: TransferPlan['playlists']
  folders: Record<string, string>
  tracks: number
  made: number
  notFound: string[]
  refused: string[]
}

const keyOf = (path: string[]): string => path.join('\u0000')

const labelOf = (path: string): string => basename(path, extname(path))

function folderIds(nodes: SourceNode[], parents: string[] = []): Record<string, string> {
  const ids: Record<string, string> = {}
  for (const node of nodes) {
    if (node.kind !== 'folder') continue
    const path = [...parents, node.name]
    ids[keyOf(path)] = node.id
    Object.assign(ids, folderIds(node.children ?? [], path))
  }
  return ids
}

// The playlist a travelling one replaces is the one at the same place with the same name;
// a smart list there is the DJ's rule and stays.
function playlistAt(nodes: SourceNode[], path: string[]): string | undefined {
  const [name, ...rest] = path
  const named = nodes.filter((n) => n.name === name)
  if (rest.length === 0) return named.find((n) => n.kind === 'playlist' && !n.smart)?.id
  for (const node of named) {
    if (node.kind !== 'folder') continue
    const id = playlistAt(node.children ?? [], rest)
    if (id) return id
  }
  return undefined
}

export function createTransferRunner(deps: TransferRunDeps): TransferRunner {
  const now = deps.now ?? Date.now
  const newId = deps.newId ?? randomUUID
  let run: Run | null = null
  let last: { to: DjProgram; startedAt: number } | null = null
  let turns: Promise<unknown> = Promise.resolve()
  const turn = <T>(task: () => Promise<T>): Promise<T> => {
    const next = turns.then(task)
    turns = next.catch(() => undefined)
    return next
  }

  const save = (r: Run | null): void => deps.store.write(JSON.stringify({ version: 1, run: r }))

  const load = (): Run | null => {
    try {
      const text = deps.store.read()
      return text ? ((JSON.parse(text) as { run?: Run | null }).run ?? null) : null
    } catch (err) {
      log.warn(`transfer pending file unreadable, nothing resumed: ${String(err)}`)
      return null
    }
  }

  const cuesOp = (
    track: CarriedTrack,
    contentId: string,
    fingerprint: string,
    gridFingerprint: string,
  ): CuesOp => ({
    id: newId(),
    kind: 'cues',
    contentId,
    path: track.path,
    label: labelOf(track.path),
    wanted: track.wanted,
    fingerprint,
    gridFingerprint,
    ...(track.grid ? { grid: track.grid } : {}),
  })

  // A rekordbox row is inserted from the file's facts; the other programs take the tags alone,
  // as a conversion's additions do (libraryTrackOps).
  const trackOp = async (to: DjProgram, path: string): Promise<TrackOp | null> => {
    const meta = await deps.meta(path).catch(() => null)
    if (!meta) return null
    const facts = to === 'rekordbox' ? await deps.facts(path, meta).catch(() => null) : null
    if (to === 'rekordbox' && !facts) return null
    const artist = meta.artist.trim()
    const title = meta.title.trim()
    return {
      id: newId(),
      kind: 'track',
      path,
      label: artist && title ? `${artist} - ${title}` : basename(path),
      facts,
      meta,
      wanted: [],
      known: [],
      stamps: {},
      add: true,
    }
  }

  const edit = (edit: EditOp['edit'], name: string): EditOp => ({
    id: newId(),
    kind: 'edit',
    edit,
    stamps: {},
    label: name,
  })

  const cuesStep = async (r: Run): Promise<QueueOp[]> => {
    const ops: QueueOp[] = []
    const paths = r.added.map((t) => t.path)
    const there = paths.length > 0 ? await deps.tracksIn(r.to, paths) : null
    for (const track of r.added) {
      if (r.refused.includes(track.path)) continue
      const contentId = there?.found.get(track.path)
      const cues = contentId ? await deps.cues[r.to].trackCues(contentId) : null
      if (!contentId || !cues) {
        r.notFound.push(track.path)
        continue
      }
      const op = cuesOp(track, contentId, cues.fingerprint, cues.gridFingerprint)
      r.ops[op.id] = { kind: 'cues', path: track.path }
      ops.push(op)
    }
    if (r.playlists.length === 0) return ops
    const tree = await deps.read[r.to].tree()
    r.folders = folderIds(tree)
    for (const p of r.playlists) {
      const id = p.replaces ? playlistAt(tree, p.path) : undefined
      if (!id) continue
      const op = edit({ kind: 'delete', playlistId: id }, p.path[p.path.length - 1])
      r.ops[op.id] = { kind: 'delete', playlist: p.path, folder: false }
      ops.push(op)
    }
    return ops
  }

  // Creates one level of the tree: a folder's id is only known once the program made it, so
  // what goes inside waits for the next step.
  const createStep = (r: Run, depth: number): QueueOp[] => {
    const ops: QueueOp[] = []
    const seen = new Set<string>()
    for (const p of r.playlists) {
      if (p.path.length <= depth) continue
      const path = p.path.slice(0, depth + 1)
      const folder = p.path.length > depth + 1
      const key = keyOf(path)
      if (seen.has(key) || (folder && r.folders[key])) continue
      seen.add(key)
      const parentId = depth === 0 ? 'root' : r.folders[keyOf(path.slice(0, -1))]
      if (!parentId) {
        const name = p.path.join('/')
        if (!r.refused.includes(name)) r.refused.push(name)
        continue
      }
      const name = path[path.length - 1]
      const op = edit(
        folder
          ? { kind: 'create', parentId, name, folder: true }
          : {
              kind: 'create',
              parentId,
              name,
              folder: false,
              tracks: p.tracks.map((t) => ({ paths: [t] })),
            },
        name,
      )
      r.ops[op.id] = { kind: 'create', playlist: path, folder }
      ops.push(op)
    }
    return ops
  }

  const tell = async (to: DjProgram): Promise<void> =>
    deps.emit({ phase: (await deps.isRunning(to)) ? 'waiting' : 'writing', to })

  const finish = (r: Run): void => {
    run = null
    last = { to: r.to, startedAt: r.startedAt }
    save(null)
    deps.queue(r.to).hold(false)
    deps.emit({
      phase: 'done',
      to: r.to,
      tracks: r.tracks,
      playlists: r.made,
      notFound: r.notFound,
      refused: r.refused,
    })
  }

  const send = async (r: Run, ops: QueueOp[]): Promise<void> => {
    run = r
    save(r)
    const queue = deps.queue(r.to)
    queue.enqueue(ops)
    await tell(r.to)
    queue.applyQuietly()
  }

  // Worked on a copy, so a library that cannot be read leaves the saved step as it was, for
  // the next start to try again.
  const advance = async (from: Run): Promise<void> => {
    const r: Run = structuredClone(from)
    const depth = Math.max(0, ...r.playlists.map((p) => p.path.length))
    try {
      while (r.step < 1 + depth) {
        r.step += 1
        r.ops = {}
        const ops = r.step === 1 ? await cuesStep(r) : createStep(r, r.step - 2)
        if (ops.length > 0) return await send(r, ops)
      }
    } catch (err) {
      log.warn(`transfer into ${r.to} stopped before step ${r.step}: ${String(err)}`)
      deps.emit({ phase: 'failed', reason: 'unreadable' })
      return
    }
    finish(r)
  }

  const record = (r: Run, role: Role, outcome: OpOutcome | undefined): void => {
    const applied = outcome?.applied === true
    // Whether a new track landed is read again in pass 2.
    if (role.kind === 'track') {
      if (outcome && !applied) r.refused.push(role.path)
      return
    }
    if (role.kind === 'cues') {
      if (applied) r.tracks += 1
      else r.refused.push(role.path)
      return
    }
    const name = role.playlist.join('/')
    if (!applied) {
      r.refused.push(name)
      // Refused, the old one stays: making it again would leave two.
      if (role.kind === 'delete')
        r.playlists = r.playlists.filter((p) => keyOf(p.path) !== keyOf(role.playlist))
      return
    }
    if (role.kind === 'delete') return
    if (role.folder && outcome?.createdId) r.folders[keyOf(role.playlist)] = outcome.createdId
    if (!role.folder) r.made += 1
  }

  // Ops that left the queue without an outcome were discarded, or written while Surco was
  // not there to hear it; either way nothing tells they landed.
  const settle = async (r: Run, outcomes: OpOutcome[]): Promise<void> => {
    const queued = new Set(
      deps
        .queue(r.to)
        .queuedOps()
        .map((op) => op.id),
    )
    const byId = new Map(outcomes.map((o) => [o.id, o]))
    if (Object.keys(r.ops).some((id) => queued.has(id) && !byId.has(id))) {
      for (const [id, outcome] of byId) {
        const role = r.ops[id]
        if (!role) continue
        record(r, role, outcome)
        delete r.ops[id]
      }
      save(r)
      return
    }
    for (const [id, role] of Object.entries(r.ops)) record(r, role, byId.get(id))
    r.ops = {}
    save(r)
    await advance(r)
  }

  return {
    start: (plan, to) =>
      turn(async () => {
        deps.queue(to).hold(true)
        deps.moments.begin('transfer', [to])
        const r: Run = {
          to,
          startedAt: now(),
          step: 0,
          ops: {},
          added: plan.added,
          playlists: plan.playlists,
          folders: {},
          tracks: 0,
          made: 0,
          notFound: [],
          refused: [],
        }
        const ops: QueueOp[] = []
        for (const track of plan.added) {
          const op = await trackOp(to, track.path)
          if (!op) {
            r.refused.push(track.path)
            continue
          }
          r.ops[op.id] = { kind: 'track', path: track.path }
          ops.push(op)
        }
        for (const track of plan.existing) {
          const op = cuesOp(track, track.contentId, track.fingerprint, track.gridFingerprint)
          r.ops[op.id] = { kind: 'cues', path: track.path }
          ops.push(op)
        }
        if (ops.length > 0) await send(r, ops)
        else await advance(r)
      }),
    resume: () =>
      turn(async () => {
        const r = load()
        if (!r) return
        run = r
        deps.queue(r.to).hold(true)
        deps.moments.begin('transfer', [r.to])
        const queued = new Set(
          deps
            .queue(r.to)
            .queuedOps()
            .map((op) => op.id),
        )
        if (Object.keys(r.ops).some((id) => queued.has(id))) {
          await tell(r.to)
          deps.queue(r.to).applyQuietly()
          return
        }
        await settle(r, [])
      }),
    undo: () =>
      turn(async (): Promise<RestoreResult> => {
        const of = run ?? last
        if (!of) return { ok: false, reason: 'not-found' }
        const [copy] = (await deps.copies(of.to))
          .filter((c) => c.reason === 'transfer' && c.takenAt >= of.startedAt)
          .sort((a, b) => a.takenAt - b.takenAt)
        if (!copy) return { ok: false, reason: 'not-found' }
        const result = await deps.restore(of.to, copy.id)
        if (result.ok && run) {
          deps.queue(run.to).hold(false)
          run = null
          save(null)
        }
        return result
      }),
    settled: (program, result) =>
      turn(async () => {
        const r = run
        if (!r || program !== r.to) return
        if (result === 'threw') {
          deps.emit({ phase: 'failed', reason: 'write-failed' })
          return
        }
        if (result.status === 'refused') {
          if (!stillWaiting(result)) deps.emit({ phase: 'failed', reason: result.reason })
          return
        }
        await settle(r, result.status === 'applied' ? result.outcomes : [])
      }),
  }
}
