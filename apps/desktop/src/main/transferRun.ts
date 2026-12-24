import { randomUUID } from 'node:crypto'
import { basename, extname } from 'node:path'
import log from 'electron-log/main'
import type { DjReadMain } from '../shared/djApi'
import type { DjProgram, LibraryProgram } from '../shared/djProgram'
import type { TransferEvent, TransferUndo } from '../shared/transferApi'
import type { AddRefusal, CarriedTrack, TransferPlan } from '../shared/transferPlan'
import type {
  CopyReason,
  LibraryCopy,
  RekordboxQueueNotice,
  RestoreResult,
  SourceNode,
} from '../shared/types'
import type { CueReader } from './cueSource'
import type { TracksIn } from './libraryFileUse'
import type { ContentFacts } from './rekordboxContentAdd'
import type { RekordboxMeta } from './rekordboxMetadata'
import {
  type QueueApply,
  type QueueStore,
  keyOf as queueKeyOf,
  type RekordboxQueue,
} from './rekordboxQueue'
import type { CuesOp, EditOp, OpOutcome, QueueOp, TrackOp } from './rekordboxQueueOps'
import { stillWaiting } from './rekordboxQueueWatch'

export interface TransferRunDeps {
  queue: (program: DjProgram) => Pick<
    RekordboxQueue,
    'enqueue' | 'queuedOps' | 'dropMany' | 'settled' | 'busy'
  > & {
    applyQuietly: () => void
    hold: (on: boolean) => void
  }
  moments: {
    begin: (reason: CopyReason, programs?: readonly LibraryProgram[]) => void
    hold: (programs: readonly LibraryProgram[], on: boolean) => void
  }
  isRunning: (program: DjProgram) => Promise<boolean>
  tracksIn: (program: DjProgram, paths: string[]) => Promise<TracksIn>
  cues: Record<DjProgram, Pick<CueReader, 'trackCues'>>
  read: Record<DjProgram, Pick<DjReadMain, 'tree'>>
  // The playlists Surco's own smart lists own in a program: never replaced or filled here.
  smartListIds: (program: DjProgram) => ReadonlySet<string>
  // A playlist about to be deleted for the travelling one to take its place. A smart list may
  // still be linked to it where its program is not synced, and in Serato and VirtualDJ the new
  // playlist takes the old id: the list would fill it by its rules once synced again.
  replacing: (program: DjProgram, playlistId: string) => void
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
  // busy: another transfer has not finished, and starting would lose its pass 2.
  start(plan: TransferPlan, to: DjProgram, from?: DjProgram): Promise<'started' | 'busy'>
  // What start would answer busy to, told without waiting for a turn.
  running(): boolean
  // On app start: carries on with a transfer a quit left halfway.
  resume(): Promise<void>
  // Puts back the copy of the destination taken before the transfer's first write.
  undo(): Promise<TransferUndo>
  // Every apply of every program's queue, as queueSettled hears it.
  settled(program: DjProgram, result: QueueApply | 'threw'): Promise<void>
  // Ops a discard of a program's queue dropped unwritten, as programQueue's discarded hears it.
  discarded(program: DjProgram, ops: QueueOp[]): Promise<void>
  // An op the DJ took out of a program's queue on its own, as programQueue's dropped hears it.
  dropped(program: DjProgram, op: QueueOp): Promise<void>
  // The DJ discarded a program's queue or put back one of its copies, even with none of the
  // transfer's ops waiting at that moment.
  cleared(program: DjProgram): Promise<void>
}

// added: the cues of a track this transfer added, counted once it was found there.
type Role =
  | { kind: 'track'; path: string }
  | { kind: 'cues'; path: string; added?: true }
  | { kind: 'delete' | 'create'; playlist: string[]; folder: boolean; tracks?: string[] }

// What a transfer still has to do, kept in userData so a quit between passes loses nothing.
// step 0 is pass 1; step 1 writes the new tracks' cues and deletes the playlists it replaces;
// step 2 + d creates the folders and playlists d levels deep.
interface Run {
  to: DjProgram
  // Told with every step, so a window reopened after a relaunch shows the real numbers.
  from?: DjProgram
  total?: number
  startedAt: number
  step: number
  ops: Record<string, Role>
  added: CarriedTrack[]
  playlists: TransferPlan['playlists']
  folders: Record<string, string>
  tracks: number
  made: number
  notFound: string[]
  // Tracks whose tags, facts or destination cues could not be read; nothing changed there.
  unreadable?: string[]
  // Refused as changed in the destination since it was read.
  refused: string[]
  refusedPlaylists: string[]
  // New tracks the writer would not take, each for the reason the plan tells it by.
  cannotAdd?: Partial<Record<AddRefusal, string[]>>
  // Refused by the writer for any other reason.
  failed?: string[]
  // Cues not written because another process held the file past every retry.
  busy?: string[]
  // New tracks whose add the DJ took out of the queue: nothing more is asked of them, nor told.
  taken?: string[]
  failedPlaylists?: string[]
  // Made by the destination short of rows the result tells no other reason for.
  incompletePlaylists?: string[]
  // The plan's, for the result to list again.
  warnings?: TransferPlan['warnings']
  // New tracks heard written in pass 1; pass 2 counts them in tracks once it finds them.
  arrived?: number
  // Playlist ops that left the queue with no outcome heard: the tree tells what they did.
  unheard?: Role[]
  // The ops pass 1 queued: while all of them still wait, nothing has been written. One gone
  // may have been written with its outcome not heard yet, so nothing else tells it was not.
  first?: string[]
  // Ops of pass 1 known to have left the queue unwritten: discarded, taken out by the DJ, or
  // answered cancelled by the writer.
  gone?: string[]
  // The DJ's own queued ops the transfer's took the place of, whole, for a cancel to put back.
  replaced?: QueueOp[]
  // Travelling playlists the destination already held with nothing to replace them, so one
  // found there afterwards is not taken as made.
  there?: string[]
  // The id of the entry each new track's add made, where the writer tells it: found by it,
  // never by a path search.
  entries?: Record<string, string>
  // Tracks of playlists the destination made short of rows the result told no reason for,
  // looked up once more before the result.
  short?: string[]
  // The copy undo puts back, noted once the first write settled: Copias keeps only the last
  // few, so looking for it later could find a newer one in its place.
  copyId?: string
  // An op of the transfer was heard written, or left the queue with no outcome heard.
  wrote?: true
}

// sealed: the run ended, so a copy listed after it was taken for some later write.
type Undoable = Pick<Run, 'to' | 'startedAt' | 'copyId'> & { sealed?: true }

const keyOf = (path: string[]): string => path.join('\u0000')

// The writer's refusals for a new track that the plan tells by the same words.
const CANNOT_ADD = {
  'disk-unknown': 'unknownDisk',
  'disk-read-only': 'readOnlyDisk',
  'format-refused': 'formatRefused',
  'disk-not-answering': 'silentDisk',
  'network-path': 'networkPath',
} as const satisfies Partial<Record<RekordboxQueueNotice['code'], AddRefusal>>

const NO_WARNINGS: TransferPlan['warnings'] = {
  missing: [],
  unreadable: [],
  ambiguous: [],
  noGrid: [],
  unanalysed: [],
  unknownDisk: [],
  networkPath: [],
  readOnlyDisk: [],
  formatRefused: [],
  silentDisk: [],
  unmeasuredFrom: [],
  unmeasuredTo: [],
  calls: 0,
  slots: 0,
  callsIn: [],
  slotsIn: [],
  repeats: 0,
  repeatsIn: [],
}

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
// a smart list there, the program's or Surco's, is the DJ's rule and stays.
function playlistAt(
  nodes: SourceNode[],
  path: string[],
  surco: ReadonlySet<string>,
): string | undefined {
  const [name, ...rest] = path
  const named = nodes.filter((n) => n.name === name)
  if (rest.length === 0)
    return named.find((n) => n.kind === 'playlist' && !n.smart && !surco.has(n.id))?.id
  for (const node of named) {
    if (node.kind !== 'folder') continue
    const id = playlistAt(node.children ?? [], rest, surco)
    if (id) return id
  }
  return undefined
}

export function createTransferRunner(deps: TransferRunDeps): TransferRunner {
  const now = deps.now ?? Date.now
  const newId = deps.newId ?? randomUUID
  let run: Run | null = null
  // Counts the runs begun, so a queue event is only taken as news of the run it was heard
  // under: one heard while a start still read its tracks, or before an earlier run ended, is
  // about what the queue held then.
  let runs = 0
  // Between the call to resume and its turn, an event is news of the run it resumes: that turn
  // counts one run whether or not it finds one, so a later start never takes it.
  let resuming = 0
  const heardUnder = (): number | null => (run ? runs : resuming > 0 ? runs + 1 : null)
  let last: Undoable | null = null
  // The DJ discarded pass 1 before any of it was written: undo has nothing to restore.
  let dropped = false
  // The hold keeps every pass under the one moment the transfer opened, until the run ends.
  let held = false
  const holdFor = (to: DjProgram): void => {
    if (held) return
    deps.queue(to).hold(true)
    deps.moments.begin('transfer', [to])
    deps.moments.hold([to], true)
    held = true
  }
  const release = (to: DjProgram): void => {
    if (!held) return
    deps.queue(to).hold(false)
    deps.moments.hold([to], false)
    held = false
  }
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
      carried: true,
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
    // Not added in pass 1, so not there to take cues.
    const notAdded = new Set([
      ...r.refused,
      ...(r.failed ?? []),
      ...(r.unreadable ?? []),
      ...(r.taken ?? []),
      ...Object.values(r.cannotAdd ?? {}).flat(),
      ...r.notFound,
    ])
    for (const track of r.added) {
      if (notAdded.has(track.path)) continue
      const contentId = r.entries?.[track.path] ?? there?.found.get(track.path)
      if (!contentId) {
        r.notFound.push(track.path)
        continue
      }
      r.tracks += 1
      if (track.bare) continue
      const cues = await deps.cues[r.to].trackCues(contentId)
      if (!cues) {
        unread(r, track.path)
        continue
      }
      const op = cuesOp(track, contentId, cues.fingerprint, cues.gridFingerprint)
      r.ops[op.id] = { kind: 'cues', path: track.path, added: true }
      ops.push(op)
    }
    if (r.playlists.length === 0) return ops
    const tree = await deps.read[r.to].tree()
    r.folders = folderIds(tree)
    const surco = deps.smartListIds(r.to)
    r.there = r.playlists
      .filter((p) => !p.replaces && playlistAt(tree, p.path, surco))
      .map((p) => keyOf(p.path))
    for (const p of r.playlists) {
      const id = p.replaces ? playlistAt(tree, p.path, surco) : undefined
      if (!id) continue
      deps.replacing(r.to, id)
      const op = edit({ kind: 'delete', playlistId: id }, p.path[p.path.length - 1])
      r.ops[op.id] = { kind: 'delete', playlist: p.path, folder: false }
      ops.push(op)
    }
    return ops
  }

  const unread = (r: Run, path: string): void => {
    if (!r.unreadable) r.unreadable = []
    r.unreadable.push(path)
  }

  const refuse = (r: Run, name: string): void => {
    if (!r.failedPlaylists) r.failedPlaylists = []
    if (!r.failedPlaylists.includes(name)) r.failedPlaylists.push(name)
  }

  const fails = (r: Run, path: string): void => {
    if (!r.failed) r.failed = []
    r.failed.push(path)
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
      // A folder made at this place leaves no room for a playlist of the same name.
      if (seen.has(key) && !folder) refuse(r, p.path.join('/'))
      if (seen.has(key) || (folder && r.folders[key])) continue
      seen.add(key)
      const parentId = depth === 0 ? 'root' : r.folders[keyOf(path.slice(0, -1))]
      if (!parentId) {
        refuse(r, p.path.join('/'))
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
              // The playlist arrives with the source's rows, repeats included (Vicent, 18/12).
              repeats: true,
            },
        name,
      )
      r.ops[op.id] = folder
        ? { kind: 'create', playlist: path, folder }
        : { kind: 'create', playlist: path, folder, tracks: p.tracks }
      ops.push(op)
    }
    return ops
  }

  // A pending file kept before the count was: the tracks its ops and additions name.
  const planned = (r: Run): number =>
    new Set([
      ...r.added.map((t) => t.path),
      ...Object.values(r.ops).flatMap((role) => ('path' in role ? [role.path] : [])),
    ]).size

  const tell = async (r: Run): Promise<void> =>
    deps.emit({
      phase: (await deps.isRunning(r.to)) ? 'waiting' : 'writing',
      to: r.to,
      ...(r.from ? { from: r.from } : {}),
      tracks: r.total ?? planned(r),
      ...(r.playlists.length > 0 ? { playlists: r.playlists.length } : {}),
      copied: r.copyId !== undefined,
    })

  // Whatever moment took it, as the queue pill or a cue save open their own: the oldest copy
  // since the start predates every write of the transfer.
  // Answers whether the copies were read: a listing that failed tells nothing, so a run it ends
  // is not sealed and Deshacer looks again.
  const pin = async (r: Undoable): Promise<boolean> => {
    if (r.copyId || r.sealed) return true
    const copies = await deps.copies(r.to).catch((err) => {
      log.warn(`transfer could not list the copies of ${r.to}: ${String(err)}`)
      return null
    })
    if (!copies) return false
    const [copy] = copies
      .filter((c) => c.takenAt >= r.startedAt)
      .sort((a, b) => a.takenAt - b.takenAt)
    if (copy) r.copyId = copy.id
    return true
  }

  const ended = (r: Run, listed: boolean): Undoable =>
    listed ? { ...undoable(r), sealed: true } : undoable(r)

  const undoable = (r: Run): Undoable => ({
    to: r.to,
    startedAt: r.startedAt,
    ...(r.copyId ? { copyId: r.copyId } : {}),
  })

  // The tracks the result names with a reason, from the plan on.
  // Only the run's own lists: a playlist carries only tracks that travel, so a plan warning
  // on one of them (no grid, unanalysed…) never says why its row is missing. Built once per
  // run, when the first playlist comes back short: the tracks' lists are settled by then.
  const told = new WeakMap<Run, Set<string>>()
  const toldOf = (r: Run): Set<string> => {
    let set = told.get(r)
    if (!set) {
      set = new Set([
        ...r.notFound,
        ...(r.unreadable ?? []),
        ...r.refused,
        ...(r.failed ?? []),
        ...(r.taken ?? []),
        ...Object.values(r.cannotAdd ?? {}).flat(),
      ])
      told.set(r, set)
    }
    return set
  }

  // A track a playlist was made without that the destination does not hold is told as not
  // found; one it does hold is in the playlist told as not written.
  const tellShort = async (r: Run): Promise<void> => {
    // A track its add placed travelled, even if its path no longer finds it there.
    const short = (r.short ?? []).filter((path) => !r.entries?.[path])
    r.short = []
    if (!short.length) return
    const there = await deps.tracksIn(r.to, short).catch(() => null)
    for (const path of short)
      if (there && !there.found.has(path) && !r.notFound.includes(path)) r.notFound.push(path)
  }

  const finish = async (r: Run): Promise<void> => {
    await tellShort(r)
    const listed = await pin(r)
    run = null
    last = ended(r, listed)
    save(null)
    release(r.to)
    deps.emit({
      phase: 'done',
      to: r.to,
      tracks: r.tracks,
      playlists: r.made,
      notFound: r.notFound,
      unreadable: r.unreadable ?? [],
      refused: r.refused,
      refusedPlaylists: r.refusedPlaylists,
      cannotAdd: r.cannotAdd ?? {},
      failed: r.failed ?? [],
      ...(r.busy?.length ? { busy: r.busy } : {}),
      failedPlaylists: r.failedPlaylists ?? [],
      incompletePlaylists: r.incompletePlaylists ?? [],
      warnings: { ...NO_WARNINGS, ...r.warnings },
    })
  }

  // The pending file goes first, so a quit while the ops are taken out cannot resume a run
  // already ended.
  const end = (r: Run): void => {
    run = null
    last = undoable(r)
    save(null)
    deps.queue(r.to).dropMany(Object.keys(r.ops))
    release(r.to)
  }

  // While every op of pass 1 is either still queued or known gone unwritten, none of it was
  // written.
  const unwritten = (r: Run): boolean => {
    if (r.step !== 0 || !r.first) return false
    const queued = new Set(
      deps
        .queue(r.to)
        .queuedOps()
        .map((op) => op.id),
    )
    const gone = new Set(r.gone)
    return r.first.every((id) => queued.has(id) || gone.has(id))
  }

  const goneFrom = (r: Run, ids: string[]): void => {
    if (r.step !== 0) return
    const first = new Set(r.first)
    const gone = new Set([...(r.gone ?? []), ...ids.filter((id) => first.has(id))])
    if (gone.size > 0) r.gone = [...gone]
  }

  // The DJ's own changes whose place the run's ops still waiting took: without the transfer the
  // queue would have kept them to try again.
  const stillReplaced = (r: Run): QueueOp[] => {
    const waiting = new Set(
      deps
        .queue(r.to)
        .queuedOps()
        .filter((op) => r.ops[op.id])
        .map(queueKeyOf),
    )
    return (r.replaced ?? []).filter((op) => waiting.has(queueKeyOf(op)))
  }

  // A failed run is ended, so it never answers busy to the next transfer. One that may have
  // written stays undoable; one that wrote nothing leaves nothing behind. A discard took the
  // DJ's own changes along with the run's.
  const fail = async (r: Run, reason: string, unknown = false): Promise<void> => {
    const wrote = unknown || r.wrote === true || (r.step === 0 && !unwritten(r))
    const listed = wrote && (await pin(r))
    const back = reason === 'discarded' ? [] : stillReplaced(r)
    end(r)
    if (back.length > 0) deps.queue(r.to).enqueue(back)
    last = wrote ? ended(r, listed) : null
    const landed = r.tracks + (r.step === 0 ? (r.arrived ?? 0) : 0)
    deps.emit({
      phase: 'failed',
      reason,
      ...(wrote ? { wrote: true as const } : {}),
      ...(wrote && landed > 0 ? { landed } : {}),
    })
  }

  const abandon = (r: Run): void => {
    end(r)
    last = null
    dropped = true
    deps.emit({ phase: 'failed', reason: 'discarded' })
  }

  // Read when the ops leave: a batch being written then may have written some of them. An op
  // taken out on its own lets the run go on and its outcomes tell; a discard or a restore ends
  // the run, since what comes next would be built on a library the DJ just put back.
  const left = (program: DjProgram, ops: QueueOp[], discard: boolean): Promise<void> => {
    const writing = deps.queue(program).busy()
    return news(async (under) => {
      const r = run
      if (!r || program !== r.to || under !== runs) return
      const ids = ops.map((op) => op.id).filter((id) => r.ops[id])
      if (ids.length === 0) return
      if (discard) {
        goneFrom(r, ids)
        // A discard takes the whole queue, so what of pass 1 still waits goes with it.
        if (!writing && unwritten(r)) return abandon(r)
        return fail(r, 'discarded', writing)
      }
      if (writing) return
      // Told as the writer tells an op taken out while its batch is written.
      await settle(
        r,
        ids.map((id) => ({ id, applied: false, reason: 'cancelled', notices: [] })),
      )
    })
  }

  // A queue event, taken in its turn as news of the run it was heard under. One heard while a
  // resume waited for its turn may tell what became of the ops the resumed run finds gone, so
  // that run settles them unheard only once every such event was heard.
  let resumeNews = 0
  let settleOnceHeard = false
  const news = (task: (under: number | null) => Promise<void>): Promise<void> => {
    const under = heardUnder()
    const early = resuming > 0
    if (early) resumeNews += 1
    return turn(async () => {
      try {
        await task(under)
      } finally {
        if (early) resumeNews -= 1
        if (early && resumeNews === 0 && settleOnceHeard) {
          settleOnceHeard = false
          const r = run
          if (r && !waitingOps(r)) await settle(r, [])
        }
      }
    })
  }

  const waitingOps = (r: Run): boolean => {
    const queued = new Set(
      deps
        .queue(r.to)
        .queuedOps()
        .map((op) => op.id),
    )
    return Object.keys(r.ops).some((id) => queued.has(id))
  }

  const send = async (r: Run, ops: QueueOp[]): Promise<void> => {
    run = r
    save(r)
    holdFor(r.to)
    const queue = deps.queue(r.to)
    const waiting = new Map(queue.queuedOps().map((op) => [queueKeyOf(op), op]))
    const alike = ops.flatMap((op) => waiting.get(queueKeyOf(op)) ?? [])
    queue.enqueue(ops)
    // Ordered queues keep the earlier op beside the new one: only one gone was replaced.
    const still = new Set(queue.queuedOps().map((op) => op.id))
    const replaced = alike.filter((op) => !still.has(op.id))
    if (replaced.length > 0) {
      r.replaced = [...(r.replaced ?? []), ...replaced]
      save(r)
    }
    await tell(r)
    queue.applyQuietly()
  }

  // Worked on a copy, so a step that stops halfway leaves nothing of itself in the run.
  const advance = async (from: Run): Promise<void> => {
    const r: Run = structuredClone(from)
    try {
      if (r.unheard) await hear(r, r.unheard)
      delete r.unheard
      const depth = Math.max(0, ...r.playlists.map((p) => p.path.length))
      while (r.step < 1 + depth) {
        r.step += 1
        r.ops = {}
        const ops = r.step === 1 ? await cuesStep(r) : createStep(r, r.step - 2)
        if (ops.length > 0) return await send(r, ops)
      }
    } catch (err) {
      log.warn(`transfer into ${r.to} stopped before step ${r.step}: ${String(err)}`)
      await fail(r, 'unreadable')
      return
    }
    await finish(r)
  }

  const hear = async (r: Run, roles: Role[]): Promise<void> => {
    const tree = await deps.read[r.to].tree()
    const folders = folderIds(tree)
    const surco = deps.smartListIds(r.to)
    for (const role of roles) {
      if (role.kind !== 'delete' && role.kind !== 'create') continue
      // Engine reads a folder it made as an empty playlist until something is inside it.
      const id =
        role.kind === 'create' && role.folder
          ? (folders[keyOf(role.playlist)] ??
            (r.to === 'engine' ? playlistAt(tree, role.playlist, surco) : undefined))
          : playlistAt(tree, role.playlist, surco)
      const landed =
        role.kind === 'delete'
          ? id === undefined
          : id !== undefined && (role.folder || !r.there?.includes(keyOf(role.playlist)))
      record(r, role, { id: '', applied: landed, notices: [], ...(id ? { createdId: id } : {}) })
    }
  }

  const record = (r: Run, role: Role, outcome: OpOutcome | undefined): void => {
    const applied = outcome?.applied === true
    if (!outcome || applied) r.wrote = true
    // Whether a new track landed is read again in pass 2, and a playlist op in the tree.
    if (!outcome && (role.kind === 'delete' || role.kind === 'create')) {
      r.unheard = [...(r.unheard ?? []), role]
      return
    }
    // The DJ took it out of the queue on purpose, so it is neither done nor refused.
    if (!applied && outcome?.reason === 'cancelled') {
      if (role.kind === 'track') r.taken = [...(r.taken ?? []), role.path]
      // The old playlist stays: making it again would leave two.
      if (role.kind === 'delete')
        r.playlists = r.playlists.filter((p) => keyOf(p.path) !== keyOf(role.playlist))
      return
    }
    const changed =
      outcome?.reason === 'stale' || outcome?.notices.some((n) => n.code === 'cues-changed')
    if (role.kind === 'track') {
      if (applied) r.arrived = (r.arrived ?? 0) + 1
      if (applied && outcome?.contentId)
        r.entries = { ...r.entries, [role.path]: outcome.contentId }
      if (!outcome || applied) return
      const refusal = outcome.notices
        .map((n) => CANNOT_ADD[n.code as keyof typeof CANNOT_ADD])
        .find((kind) => kind !== undefined)
      if (outcome.notices.some((n) => n.code === 'not-added')) unread(r, role.path)
      else if (refusal) {
        const cannot = r.cannotAdd ?? {}
        r.cannotAdd = { ...cannot, [refusal]: [...(cannot[refusal] ?? []), role.path] }
      } else if (outcome.notices.some((n) => n.code === 'file-missing')) r.notFound.push(role.path)
      else if (changed) r.refused.push(role.path)
      else fails(r, role.path)
      return
    }
    if (role.kind === 'cues') {
      if (applied && !role.added) r.tracks += 1
      else if (!applied && changed) r.refused.push(role.path)
      else if (!applied && outcome?.notices.some((n) => n.code === 'cues-file-busy'))
        r.busy = [...(r.busy ?? []), role.path]
      else if (!applied) fails(r, role.path)
      return
    }
    if (!applied) {
      if (changed) r.refusedPlaylists.push(role.playlist.join('/'))
      else refuse(r, role.playlist.join('/'))
      // Refused, the old one stays: making it again would leave two.
      if (role.kind === 'delete')
        r.playlists = r.playlists.filter((p) => keyOf(p.path) !== keyOf(role.playlist))
      return
    }
    if (role.kind === 'delete') return
    if (role.folder && outcome?.createdId) r.folders[keyOf(role.playlist)] = outcome.createdId
    if (role.folder) return
    // A row the destination left out for a reason the result already tells is the reason
    // that track did not go; any other row left out leaves the playlist incomplete. It was
    // written, so it is never told as not written.
    const report = outcome?.report
    const lost = report ? report.notInCollection + report.ambiguous : 0
    if (lost === 0) {
      r.made += 1
      return
    }
    const told = toldOf(r)
    const unexplained = (role.tracks ?? []).filter((t) => !told.has(t))
    if (lost > (role.tracks ?? []).length - unexplained.length) {
      r.short = [...new Set([...(r.short ?? []), ...unexplained])]
      r.incompletePlaylists = [...(r.incompletePlaylists ?? []), role.playlist.join('/')]
      return
    }
    r.made += 1
  }

  const hearWritten = (r: Run, outcomes: OpOutcome[]): void => {
    for (const outcome of outcomes) {
      const role = r.ops[outcome.id]
      if (!role) continue
      record(r, role, outcome)
      delete r.ops[outcome.id]
    }
    save(r)
  }

  // Ops that left the queue without an outcome were discarded, or written while Surco was
  // not there to hear it; either way nothing tells they landed.
  const settle = async (r: Run, outcomes: OpOutcome[]): Promise<void> => {
    goneFrom(
      r,
      outcomes.filter((o) => !o.applied && o.reason === 'cancelled').map((o) => o.id),
    )
    const queued = new Set(
      deps
        .queue(r.to)
        .queuedOps()
        .map((op) => op.id),
    )
    const byId = new Map(outcomes.map((o) => [o.id, o]))
    if (Object.keys(r.ops).some((id) => queued.has(id) && !byId.has(id))) {
      hearWritten(r, [...byId.values()])
      return
    }
    if (r.step === 0 && r.first?.length && unwritten(r)) return abandon(r)
    for (const [id, role] of Object.entries(r.ops)) record(r, role, byId.get(id))
    r.ops = {}
    save(r)
    await advance(r)
  }

  return {
    running: () => (run ?? load()) !== null,
    start: (plan, to, from) =>
      turn(async () => {
        if (run ?? load()) return 'busy'
        runs += 1
        dropped = false
        holdFor(to)
        // Two playlists at one place can only make one there: the first goes.
        const places = new Set<string>()
        const twice: string[] = []
        const playlists = plan.playlists.filter((p) => {
          const key = keyOf(p.path)
          if (places.has(key)) {
            if (!twice.includes(p.path.join('/'))) twice.push(p.path.join('/'))
            return false
          }
          places.add(key)
          return true
        })
        const r: Run = {
          to,
          ...(from ? { from } : {}),
          total: plan.counts.tracks,
          startedAt: now(),
          step: 0,
          ops: {},
          added: plan.added,
          playlists,
          folders: {},
          tracks: 0,
          made: 0,
          notFound: [],
          refused: [],
          refusedPlaylists: [],
          failedPlaylists: twice,
          warnings: plan.warnings,
        }
        const ops: QueueOp[] = []
        for (const track of plan.added) {
          const op = await trackOp(to, track.path)
          if (!op) {
            unread(r, track.path)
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
        r.first = ops.map((op) => op.id)
        if (ops.length > 0) await send(r, ops)
        else {
          // Kept before pass 2 is built, so a quit while it reads carries on at the next start.
          run = r
          save(r)
          await advance(r)
        }
        return 'started'
      }),
    resume: () => {
      resuming += 1
      return turn(async () => {
        resuming -= 1
        // A second call finds the run the first one resumed, whose events it must not lose.
        if (run) return
        runs += 1
        const r = load()
        if (!r) return
        run = r
        holdFor(r.to)
        // A write while Surco was closed took the copy; it is noted before later ones prune it.
        await pin(r)
        if (waitingOps(r)) {
          await tell(r)
          deps.queue(r.to).applyQuietly()
          return
        }
        if (resumeNews > 0) {
          settleOnceHeard = true
          return
        }
        await settle(r, [])
      })
    },
    undo: () =>
      turn(async (): Promise<TransferUndo> => {
        const pending = run
        if (!pending && dropped) {
          dropped = false
          return { ok: true, cancelled: true }
        }
        // A batch being written still lists its ops as queued: wait for it to land or be
        // refused, so a write under way is never taken for one that has not begun.
        if (pending) await deps.queue(pending.to).settled()
        if (pending && unwritten(pending)) {
          end(pending)
          // The queue is left as it was before Llevar: the DJ's own changes wait again.
          if (pending.replaced?.length) deps.queue(pending.to).enqueue(pending.replaced)
          last = null
          return { ok: true, cancelled: true }
        }
        const of = pending ?? last
        if (!of) return { ok: false, reason: 'not-found' }
        await pin(of)
        const copyId = of.copyId
        if (!copyId || !(await deps.copies(of.to)).some((c) => c.id === copyId))
          return { ok: false, reason: 'not-found' }
        // The restore discards the queue in its own turn. Ended only once the copy is back, a
        // restore the DJ refused leaves the transfer going rather than waiting on nothing.
        const restored = await deps.restore(of.to, copyId)
        if (restored.ok && pending && run === pending) end(pending)
        return restored
      }),
    settled: (program, result) =>
      news(async (under) => {
        const r = run
        if (!r || program !== r.to || under !== runs) return
        if (result === 'threw' || result.status === 'applied' || !stillWaiting(result)) await pin(r)
        if (result === 'threw') return fail(r, 'write-failed', true)
        if (result.status === 'refused') {
          // What earlier writes of a batch split in several put in has left the queue.
          if (result.applied) hearWritten(r, result.applied.outcomes)
          if (!stillWaiting(result)) await fail(r, result.reason, result.reason === 'write-unknown')
          return
        }
        await settle(r, result.status === 'applied' ? result.outcomes : [])
      }),
    discarded: (program, ops) => left(program, ops, true),
    dropped: (program, op) => left(program, [op], false),
    cleared: (program) =>
      news(async (under) => {
        const r = run
        if (r && program === r.to && under === runs) await fail(r, 'discarded')
      }),
  }
}
