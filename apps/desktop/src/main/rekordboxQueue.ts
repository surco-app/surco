import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import log from 'electron-log/main'
import { type EditableGrid, sameGrid } from '../shared/gridEdit'
import type { GridRef } from '../shared/gridReview'
import type { BrokenStore, LibraryStore, MovedTrack } from '../shared/recovery'
import type {
  RekordboxEditRefusal,
  RekordboxQueueItem,
  RekordboxQueueNotice,
  RekordboxQueueState,
  RekordboxQueueUnfiled,
  RekordboxQueueWritten,
} from '../shared/types'
import { keepHeldCopies } from './libraryHistory'
import type { LibraryRepointResult } from './libraryRepointFlush'
import { joinBroken, keepCopiesOf, type LeftStore, leftUnwritten, stampOf } from './recoveryFiles'
import type { RekordboxRepoint } from './rekordboxBatch'
import {
  type BatchResult,
  type CuesOp,
  type EditMade,
  type OpOutcome,
  type OwnStamp,
  opRank,
  type QueueOp,
  type TrackMade,
} from './rekordboxQueueOps'
import { stillWaiting } from './rekordboxQueueWatch'

// What waits for one collection. Each collection keeps its own, so pointing Surco at
// another one never throws away what waits for the first, and a queue is only ever applied
// to the collection it was made for.
interface CollectionQueue<R extends QueuedRepoint = RekordboxRepoint> {
  repoints: R[]
  ops: QueueOp[]
  halted?: true
  // What left it on hold. Surco 1.62 and before did not keep it.
  broke?: BrokenStore[]
  // Since it is on hold. Earlier ones went in before the apply running now.
  moved?: (MovedTrack & { earlier?: true })[]
  collection?: string
  // The ops are in the order they were queued, which is the order they are written. A queue
  // saved without the mark was applied by rank, so it is sorted once when loaded.
  ordered?: true
}

// Version 1 held a single collection's queue at the top level: it is read as that
// collection's queue.
interface QueueFile<R extends QueuedRepoint = RekordboxRepoint> {
  version: 2
  queues: CollectionQueue<R>[]
}

export interface QueueStore {
  read: () => string | null
  write: (text: string) => void
  setAside: () => void
}

export function fileStore(path: string): QueueStore {
  return {
    read: () => (existsSync(path) ? readFileSync(path, 'utf8') : null),
    write: (text) => {
      writeFileSync(`${path}.tmp`, text, 'utf8')
      renameSync(`${path}.tmp`, path)
    },
    setAside: () => renameSync(path, `${path}.unreadable`),
  }
}

// What the queue keeps of a conversion it could not write yet: the file the library names
// now and the one it should name. rekordbox keeps its repoints, Traktor its collection
// patches (traktorPatchQueue.ts).
export interface QueuedRepoint {
  from: string
  to: string
}

export interface QueueDeps<R extends QueuedRepoint = RekordboxRepoint> {
  store: QueueStore
  collection: () => string
  // The collection the settings name, read when it is not there now: what waits for an
  // unplugged drive belongs to the collection on it, and to no other mounted meanwhile.
  configured?: () => string
  applyBatch: (
    collectionPath: string,
    ops: QueueOp[],
    ensureClosed: () => Promise<boolean>,
    stillQueued: (id: string) => boolean,
  ) => Promise<BatchResult>
  repoint: (collectionPath: string, repoints: R[]) => Promise<LibraryRepointResult[]>
  nodeStamps: (collectionPath: string) => Promise<Record<string, number>>
  onChange: (state: RekordboxQueueState) => void
  addsTracks?: boolean
  // The parts of its library with copies of their own; one alone when it does not say.
  stores?: LibraryStore[]
  // Keeps every track op in the order queued, instead of one per file; only rekordbox's
  // writer applies a batch in queue order.
  ordered?: true
  // How a repoint for a file already waiting joins the one there; the later replaces it
  // otherwise.
  stack?: (earlier: R, later: R) => R
  // The repoints and ops a discard or a restore dropped: those are never written.
  onDiscard?: (repoints: R[], ops: QueueOp[]) => void
  // At the end of a hold, the tracks a copy put back may have left at their old file, or their
  // cues where they were.
  onLeftOut?: (paths: string[]) => void
  onDrop?: (op: QueueOp) => void
  // The ops a batch takes out of the queue, written or not, with what it told of them, called
  // as they leave: whatever hangs on an op waiting goes with it then, not once the batch's
  // later steps are done.
  onSettled?: (ops: QueueOp[], outcomes: OpOutcome[]) => void
}

export type QueueApply =
  | { status: 'empty' }
  // quiet: the batch held only Surco's own analyses, a write the DJ did not ask for.
  // applied: what earlier writes of a batch split in several put in before it was refused,
  // told as a batch of only those would be.
  | {
      status: 'refused'
      reason: RekordboxEditRefusal
      quiet?: true
      // Of a 'write-unknown', every part of the library its hold is for.
      broke?: BrokenStore[]
      applied?: Extract<QueueApply, { status: 'applied' }>
    }
  | {
      status: 'applied'
      tracks: number
      changes: number
      notices: RekordboxQueueNotice[]
      written: RekordboxQueueWritten[]
      cues?: string[]
      added?: { path: string; contentId: string }[]
      unfiled?: RekordboxQueueUnfiled[]
      // Of tracks, those only Surco's own analysis wrote; there whenever the batch held one.
      analysed?: number
      outcomes: OpOutcome[]
      // The grids the DJ moved and saved himself that this write took (handGridIn).
      handGrids?: HandGrid[]
    }

export interface HandGrid {
  ref: GridRef
  grid: EditableGrid
}

export interface RekordboxQueue<R extends QueuedRepoint = RekordboxRepoint> {
  enqueue: (ops: QueueOp[], repoints?: R[]) => void
  state: () => RekordboxQueueState
  // Tells the window the state again: the collection in use changed, not the queue.
  announce: () => void
  isEmpty: () => boolean
  discard: () => void
  discardCurrent: () => void
  drop: (id: string) => void
  // One save and one broadcast for the lot.
  dropMany: (ids: string[]) => void
  cuesOp: (contentId: string) => CuesOp | undefined
  // A repoint by this source waits for the collection in use.
  holdsRepoint: (from: string) => boolean
  queuedRepoints: () => R[]
  queuedOps: () => QueueOp[]
  // What waits for every collection, the one in use or not.
  everyQueuedOp: () => QueueOp[]
  outcomeOf: (id: string) => OpOutcome | undefined
  // The same answer without taking it: a reader that asks again must not find it gone.
  peekOutcome: (id: string) => OpOutcome | undefined
  busy: () => boolean
  settled: () => Promise<void>
  apply: (ensureClosed: () => Promise<boolean>, opts?: { manual?: boolean }) => Promise<QueueApply>
  // A write that did not go through the queue left the library neither saved nor undone.
  hold: (broke: LeftStore[]) => Promise<void>
  applyNew: (ops: QueueOp[], ensureClosed: () => Promise<boolean>) => Promise<QueueApply>
  // Even at rest, odd from the moment a flush may write until it settled.
  flushGeneration: () => number
  // Moves whenever the ops of the collection in use change.
  revision: () => number
  // Records the ids a queued op will make, so what is written is what was shown.
  assign: (made: ReadonlyMap<string, EditMade | TrackMade>) => void
}

export const COLLECTION_WIDE: ReadonlySet<string> = new Set([
  'rekordbox-running',
  'backup-failed',
  'read-only',
  'unreadable',
  'write-failed',
  'write-unknown',
])

// A later save of the same track replaces the earlier one whole. A save of his cues alone
// over his queued grid carries that grid with no mark of its own, and he never took it back.
function keptHandGrid(earlier: QueueOp, later: QueueOp): QueueOp {
  return earlier.kind === 'cues' &&
    later.kind === 'cues' &&
    earlier.handGridIn !== undefined &&
    later.handGridIn === undefined &&
    later.grid !== undefined &&
    earlier.grid !== undefined &&
    sameGrid(earlier.grid, later.grid)
    ? { ...later, handGridIn: earlier.handGridIn }
    : later
}

export function keyOf(op: QueueOp): string {
  if (op.kind === 'track') return `track:${op.path}`
  if (op.kind === 'cues') return `cues:${op.contentId}`
  if (op.kind === 'tags') return `tags:${op.id}`
  if (op.kind === 'match') return `match:${op.id}`
  if (op.kind === 'comment') return `comment:${op.contentId}`
  if (op.kind === 'analysis') return `analysis:${op.contentId}`
  return `edit:${op.id}`
}

const isQueue = (q: CollectionQueue<QueuedRepoint> | undefined): boolean =>
  Array.isArray(q?.ops) && Array.isArray(q?.repoints)

const isEmptyQueue = (q: CollectionQueue<QueuedRepoint>): boolean =>
  q.repoints.length === 0 && q.ops.length === 0

// An earlier build of the queue could save an empty id when the collection gave none: the writer
// would make the playlist under it. Without ids the op is shown once a read draws real ones.
const emptyMadeId = (op: QueueOp): boolean =>
  (op.kind === 'edit' && op.made?.playlistId === '') ||
  (op.kind === 'track' && (op.made?.playlistIds ?? []).includes(''))

function load<R extends QueuedRepoint>(store: QueueStore, ordered: boolean): QueueFile<R> {
  const file = read<R>(store)
  for (const q of file.queues)
    for (const op of q.ops)
      if (emptyMadeId(op) && (op.kind === 'edit' || op.kind === 'track')) delete op.made
  if (ordered)
    for (const q of file.queues)
      if (!q.ordered) {
        q.ops = q.ops
          .map((op, at) => ({ op, at }))
          .sort((a, b) => opRank(a.op) - opRank(b.op) || a.at - b.at)
          .map((x) => x.op)
        q.ordered = true
      }
  return file
}

function read<R extends QueuedRepoint>(store: QueueStore): QueueFile<R> {
  const empty: QueueFile<R> = { version: 2, queues: [] }
  const text = store.read()
  if (text === null) return empty
  let parsed: (CollectionQueue<R> & { version: 1 }) | QueueFile<R> | null
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  if (parsed?.version === 1 && isQueue(parsed)) {
    const { version: _, ...queue } = parsed
    return { version: 2, queues: [queue] }
  }
  if (parsed?.version === 2 && Array.isArray(parsed.queues) && parsed.queues.every(isQueue))
    return parsed
  log.warn('rekordbox queue file unreadable, set aside as .unreadable')
  store.setAside()
  return empty
}

function stateOf(
  q: CollectionQueue<QueuedRepoint> | undefined,
  elsewhere: number,
  addsTracks: boolean,
  ordered: boolean,
  brokeOf: (q: CollectionQueue<QueuedRepoint>) => BrokenStore[],
): RekordboxQueueState {
  const items = new Map<string, RekordboxQueueItem>()
  const item = (key: string, label: string): RekordboxQueueItem => {
    const found = items.get(key)
    if (found) return found
    const made: RekordboxQueueItem = { key, label, parts: [] }
    items.set(key, made)
    return made
  }
  const filed = new Map<string, RekordboxQueueWritten['wanted']>()
  for (const r of q?.repoints ?? [])
    item(`track:${r.to}`, basename(r.to)).parts.push({ kind: 'repoint' })
  for (const op of q?.ops ?? []) {
    if (op.kind === 'edit') {
      item(keyOf(op), op.label ?? '').parts.push({ kind: 'tree', edit: op.edit.kind })
      continue
    }
    if (op.kind === 'match') {
      item(keyOf(op), op.label).parts.push({ kind: 'matching', action: op.action, pair: op.pair })
      continue
    }
    // How a pending analysis reads in the pill is an open design decision; until it is decided
    // it adds no line and no text.
    if (op.kind === 'analysis') continue
    const it = item(`track:${op.path}`, op.label)
    if (op.kind === 'cues' || op.kind === 'tags' || op.kind === 'comment') {
      it.parts.push({ kind: op.kind })
      continue
    }
    it.label = op.label
    if ((op.add || (!op.contentId && addsTracks)) && !it.parts.some((p) => p.kind === 'collection'))
      it.parts.push({ kind: 'collection' })
    if (!op.add || op.wanted.length > 0) {
      const names = op.wanted.map((t) => t.name)
      const same = it.parts.find((p) => p.kind === 'playlists')
      if (same?.kind === 'playlists')
        same.names = [...same.names, ...names.filter((n) => !same.names.includes(n))]
      else it.parts.push({ kind: 'playlists', names })
    }
    if (ordered && (!op.add || op.wanted.length > 0)) filed.set(op.path, op.wanted)
  }
  const all = [...items.values()]
  const tracks = all.filter((i) => i.key.startsWith('track:')).length
  return {
    tracks,
    changes: all.length - tracks,
    items: all,
    ...(filed.size > 0 && { filed: [...filed].map(([path, wanted]) => ({ path, wanted })) }),
    ...(q?.halted ? { halted: true, broke: brokeOf(q) } : {}),
    ...(q?.moved && { moved: q.moved.map(({ earlier: _, ...track }) => track) }),
    ...(elsewhere > 0 ? { elsewhere } : {}),
  }
}

type Applied = Extract<QueueApply, { status: 'applied' }>

// What a batch put in, for what hears the queue's applies: a refusal after earlier writes of a
// batch split in several went in counts those as a batch of their own.
export function appliedPart(result: QueueApply | 'threw'): QueueApply | 'threw' {
  return result !== 'threw' && result.status === 'refused' && result.applied
    ? result.applied
    : result
}

export function withoutOp(result: Applied, id: string): Applied {
  const own = result.outcomes.find((o) => o.id === id)
  if (!own) return result
  return {
    ...result,
    changes: result.changes - (own.applied ? 1 : 0),
    notices: result.notices.filter((n) => !own.notices.includes(n)),
    outcomes: result.outcomes.filter((o) => o !== own),
  }
}

export const DISCARDS_KEPT = 1000

export function createRekordboxQueue<R extends QueuedRepoint = RekordboxRepoint>(
  deps: QueueDeps<R>,
): RekordboxQueue<R> {
  const ordered = deps.ordered === true
  const file = load<R>(deps.store, ordered)
  let generation = 0
  let revision = 0
  let chain: Promise<unknown> = Promise.resolve()
  let pending = 0
  // The repoints an apply has read and is writing: a later one for the same file waits on
  // its own, measured from what that write leaves, instead of stacking onto it.
  const writing = new Set<R>()
  const beingWritten = new Set<string>()
  let writingNow = false
  // Every writer asks per op whether it is still queued: a set per ops array keeps a batch of
  // thousands linear. Each change of the ops assigns a new array.
  const idsOf = new WeakMap<QueueOp[], Set<string>>()
  const queuedIds = (q: CollectionQueue<R>): Set<string> => {
    let ids = idsOf.get(q.ops)
    if (!ids) {
      ids = new Set(q.ops.map((o) => o.id))
      idsOf.set(q.ops, ids)
    }
    return ids
  }
  let editOutcomes = new Map<string, OpOutcome>()
  let olderEditOutcomes = new Map<string, OpOutcome>()
  // A discarded edit is known never to be written: without this, whoever peeks for it (a smart
  // list's queued create) could not tell it from one written before a restart. Kept apart from
  // the outcomes so what outcomeOf answers is unchanged. A smart list forgets a discarded create
  // as the discard is heard (forgetDiscarded), so only the latest need remembering.
  const discardedEdits = new Set<string>()
  const discarded = (id: string): void => {
    discardedEdits.add(id)
    if (discardedEdits.size <= DISCARDS_KEPT) return
    const oldest = discardedEdits.values().next().value
    if (oldest !== undefined) discardedEdits.delete(oldest)
  }

  // The collection in use, or the one the settings name while its drive is unplugged. A
  // queue made while no collection was known belongs to whichever is found.
  const here = (): string => deps.collection() || deps.configured?.() || ''
  const queueFor = (collection: string): CollectionQueue<R> | undefined =>
    file.queues.find((q) => (q.collection ?? '') === collection) ??
    file.queues.find((q) => !q.collection)
  // With no collection at all there is no other one either: what waits is shown as is.
  const shown = (): CollectionQueue<R> | undefined =>
    queueFor(here()) ?? (here() ? undefined : file.queues[0])

  const state = (): RekordboxQueueState => {
    const own = shown()
    const elsewhere = file.queues
      .filter((q) => q !== own)
      .reduce((sum, q) => {
        const s = stateOf(q, 0, deps.addsTracks ?? true, ordered, brokeOf)
        return sum + s.tracks + s.changes
      }, 0)
    const told = own && { ...own, ops: own.ops.filter((o) => !beingWritten.has(o.id)) }
    const waiting = stateOf(told, elsewhere, deps.addsTracks ?? true, ordered, brokeOf)
    const unplugged =
      !deps.collection() && !!deps.configured?.() && waiting.tracks + waiting.changes > 0
    if (unplugged) return { ...waiting, unplugged: true }
    return writingNow && waiting.tracks + waiting.changes > 0
      ? { ...waiting, writing: true }
      : waiting
  }

  const opsChanged = (q: CollectionQueue<R> | undefined): void => {
    if (q && q === queueFor(here())) revision += 1
  }

  const save = (): void => {
    file.queues = file.queues.filter((q) => !isEmptyQueue(q) || q.halted)
    deps.store.write(JSON.stringify(file))
    deps.onChange(state())
  }

  const clear = (gone: CollectionQueue<R>[]): void => {
    const dropped = gone.flatMap((q) => q.repoints)
    const droppedOps = gone.flatMap((q) => q.ops)
    for (const op of droppedOps) if (op.kind === 'edit') discarded(op.id)
    for (const q of gone) {
      if (q.ops.length > 0) opsChanged(q)
      q.repoints = []
      q.ops = []
      release(q)
    }
    save()
    if (dropped.length > 0 || droppedOps.length > 0) deps.onDiscard?.(dropped, droppedOps)
  }

  const refused = (reason: RekordboxEditRefusal): QueueApply => ({ status: 'refused', reason })

  const stores = deps.stores ?? ['library']
  const unsure = (): (BrokenStore & LeftStore)[] =>
    stores.map((store) => ({ store, files: [], unknown: true }))

  // Also of a hold kept by a version that did not say what it was for.
  const brokeOf = (q: CollectionQueue<QueuedRepoint>): BrokenStore[] => q.broke ?? unsure()

  // Nobody knows whether the DJ put a copy back in between, and one told for nothing does no harm.
  const release = (q: CollectionQueue<R>, moved = q.moved ?? []): void => {
    delete q.halted
    delete q.broke
    delete q.moved
    if (moved.length > 0) deps.onLeftOut?.(moved.map(({ path }) => path))
  }

  const addMoved = (q: CollectionQueue<R>, repoints: R[]): void => {
    for (const { from, to } of repoints) {
      const was = q.moved?.find(({ path }) => path === from)
      const inPlace = from === to && (!was || was.inPlace)
      q.moved = [
        ...(q.moved ?? []).filter(({ path }) => path !== from && path !== to),
        { path: to, ...(inPlace && { inPlace }), ...(was?.earlier && { earlier: true }) },
      ]
    }
  }

  // What an apply wrote whole is let go: going back to its copy would undo that write. Of a part
  // that does not say its files, all of it. The hold ends with the last one.
  const letGo = (
    q: CollectionQueue<R>,
    sound: LibraryStore[],
    before: Map<string, string>,
  ): void => {
    if (!q.halted) return
    const broke = brokeOf(q).flatMap((b) => {
      if (!sound.includes(b.store)) return [b]
      const files = leftUnwritten(b.files, before)
      return files.length > 0 ? [{ ...b, files }] : []
    })
    if (broke.length > 0) q.broke = broke
    else
      release(
        q,
        q.moved?.filter(({ earlier }) => earlier),
      )
  }

  const nameCopies = async (q: CollectionQueue<R>): Promise<void> => {
    const broke = brokeOf(q)
    q.broke = broke
    const named = await keepHeldCopies(q.collection ?? here(), broke)
    // Let go or joined by another while they were copied, this is no longer what it holds.
    if (q.broke !== broke) return
    q.broke = named
    save()
  }

  const holdFor = async (q: CollectionQueue<R>, now: LeftStore[] = unsure()): Promise<void> => {
    q.broke = joinBroken(q.halted ? brokeOf(q) : [], now, Date.now())
    q.halted = true
    save()
    await nameCopies(q).catch((err) =>
      log.warn(`the copies of a library on hold keep their name: ${String(err)}`),
    )
  }

  keepCopiesOf(() => file.queues.flatMap((q) => q.broke ?? []))

  const logResult = (result: QueueApply): void => {
    const at = deps.collection() || 'no collection'
    if (result.status === 'refused') {
      if (stillWaiting(result)) log.info(`library queue for ${at} waits: ${result.reason}`)
      else log.warn(`library queue for ${at} refused: ${result.reason}`)
    }
    if (result.status === 'applied' && result.notices.length > 0)
      log.warn(`library queue for ${at} notices: ${JSON.stringify(result.notices)}`)
  }

  // A batch of Surco's own analyses alone was refused without touching the collection: the
  // refusal stays in the log (logResult), the queue is not halted and the analyses go, folders
  // and all, since nothing was written. A write left unknown is not one of these: it halts and
  // is told like any other batch's.
  const refusedAnalyses = (
    q: CollectionQueue<R>,
    ops: QueueOp[],
    reason: RekordboxEditRefusal,
  ): Extract<QueueApply, { status: 'refused' }> => {
    const given = new Set(ops.map((o) => o.id))
    const dropped = q.ops.filter((o) => given.has(o.id))
    q.ops = q.ops.filter((o) => !given.has(o.id))
    save()
    if (dropped.length > 0) deps.onDiscard?.([], dropped)
    return { status: 'refused', reason, quiet: true }
  }

  // Once the program is found closed what waits for it to close is being written, and the
  // pill says so until the write ends.
  const run = async (
    ensureClosed: () => Promise<boolean>,
    manual: boolean,
  ): Promise<QueueApply> => {
    try {
      return await runOrdered(async () => {
        const closed = await ensureClosed()
        if (closed && !writingNow) {
          writingNow = true
          deps.onChange(state())
        }
        return closed
      }, manual)
    } finally {
      if (writingNow) {
        writingNow = false
        deps.onChange(state())
      }
    }
  }

  const runOrdered = async (
    ensureClosed: () => Promise<boolean>,
    manual: boolean,
  ): Promise<QueueApply> => {
    if (!ordered) return runBatch(ensureClosed, manual)
    let opened = false
    try {
      return await runBatch(async () => {
        const closed = await ensureClosed()
        if (closed && !opened) {
          opened = true
          generation += 1
        }
        return closed
      }, manual)
    } finally {
      if (opened) generation += 1
    }
  }

  const runBatch = async (
    askClosed: () => Promise<boolean>,
    manual: boolean,
  ): Promise<QueueApply> => {
    olderEditOutcomes = editOutcomes
    editOutcomes = new Map()
    if (file.queues.every(isEmptyQueue)) return { status: 'empty' }
    const collectionPath = deps.collection()
    if (!collectionPath) return refused('unreadable')
    const q = queueFor(collectionPath)
    if (!q || isEmptyQueue(q)) return { status: 'empty' }
    if (q.halted && !manual)
      return { status: 'refused', reason: 'write-unknown', broke: brokeOf(q) }
    if (q.halted) {
      try {
        await nameCopies(q)
      } catch (err) {
        log.warn(`the copies of a library on hold could not be kept: ${String(err)}`)
        return refused('backup-failed')
      }
    }
    for (const track of q.moved ?? []) track.earlier = true
    // Of what broke, taken with the program closed: until then the DJ may be putting it back.
    const found = new Map<string, string>()
    const ensureClosed = async (): Promise<boolean> => {
      const isClosed = await askClosed()
      if (isClosed && q.halted && found.size === 0)
        for (const { path } of brokeOf(q).flatMap((b) => b.files)) found.set(path, stampOf(path))
      return isClosed
    }
    const repoints = [...q.repoints]
    let askBatch = ensureClosed
    const repointedTo = new Set<string>()
    const repointNotices: RekordboxQueueNotice[] = []
    if (repoints.length > 0) {
      if (!(await ensureClosed())) return refused('cancelled')
      askBatch = async () => true
      // What arrived for a file while its repoint was written waited on its own; a write that
      // did not happen leaves both queued, and the later one goes back onto the earlier.
      const restack = () => {
        for (const r of repoints) {
          const at = q.repoints.indexOf(r)
          if (at === -1) continue
          const later = q.repoints.filter((x, i) => i > at && x.from === r.from)
          q.repoints[at] = later.reduce((a, b) => (deps.stack ? deps.stack(a, b) : b), r)
          q.repoints = q.repoints.filter((x) => !later.includes(x))
        }
        save()
      }
      for (const r of repoints) writing.add(r)
      let results: LibraryRepointResult[]
      try {
        results = await deps.repoint(collectionPath, repoints)
      } catch (err) {
        restack()
        throw err
      } finally {
        for (const r of repoints) writing.delete(r)
      }
      const wide = results.find((r) => !r.written && COLLECTION_WIDE.has(r.reason))
      if (wide && !wide.written) {
        if (wide.reason === 'write-unknown') {
          // Asked again, the cues of a file rewritten in place could move twice.
          const inPlace = repoints.filter((r) => r.from === r.to)
          addMoved(q, inPlace)
          q.repoints = q.repoints.filter((r) => !inPlace.includes(r))
          await holdFor(q, wide.broke)
          restack()
          return { status: 'refused', reason: wide.reason, broke: brokeOf(q) }
        }
        restack()
        return refused(wide.reason as RekordboxEditRefusal)
      }
      for (const [i, r] of results.entries()) {
        if (r.written) repointedTo.add(repoints[i].to)
        else if (r.reason === 'ambiguous')
          repointNotices.push({ code: 'ambiguous', track: basename(repoints[i].to) })
        else if (r.reason === 'output-missing')
          repointNotices.push({ code: 'file-missing', track: basename(repoints[i].to) })
        else if (r.reason === 'other-volume')
          repointNotices.push({ code: 'repoint-other-volume', track: basename(repoints[i].to) })
        else if (r.reason === 'song-taken')
          repointNotices.push({ code: 'repoint-song-taken', track: basename(repoints[i].to) })
        else if (r.reason === 'song-taken-gone')
          repointNotices.push({ code: 'repoint-song-taken-gone', track: basename(repoints[i].to) })
        else if (r.reason === 'unwritable')
          repointNotices.push({ code: 'repoint-unwritable', track: basename(repoints[i].to) })
        else if (r.reason === 'occupied')
          repointNotices.push({ code: 'repoint-occupied', track: basename(repoints[i].to) })
        else if (r.reason === 'turned-down')
          repointNotices.push({ code: 'repoint-turned-down', track: basename(repoints[i].to) })
        else if (r.reason === 'no-match')
          log.info(`rekordbox repoint found no match for ${basename(repoints[i].to)}`)
      }
      if (q.halted)
        addMoved(
          q,
          repoints.filter((_, i) => results[i].written),
        )
      q.repoints = q.repoints.filter((r) => !repoints.includes(r))
      save()
    }
    // A move is written in the first part of the library. Whether in the lists of VirtualDJ too, only
    // their files tell.
    const moved = (): LibraryStore[] =>
      repointedTo.size === 0
        ? []
        : stores.filter(
            (store, i) => i === 0 || q.broke?.some((b) => b.store === store && b.files.length > 0),
          )
    const ops = [...q.ops]
    if (ops.length === 0) {
      if (q.halted) {
        letGo(q, moved(), found)
        save()
      }
      return {
        status: 'applied',
        tracks: repointedTo.size,
        changes: 0,
        notices: repointNotices,
        written: [],
        outcomes: [],
      }
    }
    let before: Record<string, number> | null = null
    const askAndSnapshot = async (): Promise<boolean> => {
      if (!(await askBatch())) return false
      try {
        before = await deps.nodeStamps(collectionPath)
      } catch (err) {
        log.warn(`rekordbox node stamps unreadable before the batch: ${String(err)}`)
      }
      return true
    }
    const queued = (id: string): boolean => queuedIds(q).has(id)
    const settleWritten = async (
      done: OpOutcome[],
      wrote: boolean,
      whole: boolean,
      stamped: Record<string, OwnStamp> | undefined,
      sound: LibraryStore[] = [],
    ): Promise<Applied> => {
      const kept = done.filter((o) => queued(o.id))
      const given = new Set((whole ? ops : done).map((o) => o.id))
      const mine = ops.filter((op) => given.has(op.id))
      // Only those still queued leave now: one undone while the batch wrote left then and was
      // told then, and telling it again would take a later save's answer for its track.
      const still = queuedIds(q)
      const leaving = mine.filter((op) => still.has(op.id))
      q.ops = q.ops.filter((o) => !given.has(o.id))
      deps.onSettled?.(leaving, done)
      opsChanged(q)
      letGo(q, sound, found)
      save()
      if (wrote && (stamped || before)) {
        try {
          // A batch in several writes says which stamps it put on itself: a change the DJ made
          // in rekordbox between two of them is his, and only what the writes did moves.
          let moveTo: (id: string, stamp: number) => number | undefined
          if (stamped)
            moveTo = (id, stamp) => (stamped[id]?.from.includes(stamp) ? stamped[id].to : undefined)
          else {
            const was = before ?? {}
            const after = await deps.nodeStamps(collectionPath)
            moveTo = (id, stamp) =>
              stamp === was[id] && after[id] !== undefined ? after[id] : undefined
          }
          let moved = false
          for (const op of q.ops) {
            if (
              op.kind === 'cues' ||
              op.kind === 'tags' ||
              op.kind === 'match' ||
              op.kind === 'comment' ||
              op.kind === 'analysis'
            )
              continue
            for (const [id, stamp] of Object.entries(op.stamps)) {
              const to = moveTo(id, stamp)
              if (to === undefined || to === stamp) continue
              op.stamps[id] = to
              moved = true
            }
          }
          // The replay reads the stamps, and a view is kept per revision.
          if (moved) opsChanged(q)
          save()
        } catch (err) {
          log.warn(`rekordbox node stamps unreadable after the batch: ${String(err)}`)
        }
      }
      const byId = new Map(ops.map((o) => [o.id, o]))
      const outcomes = kept.map((o): OpOutcome => {
        const op = byId.get(o.id)
        if (
          op?.kind === 'edit' &&
          !o.applied &&
          o.notices.length === 0 &&
          o.reason !== 'nothing-to-add'
        )
          return {
            ...o,
            notices: [
              {
                code: o.reason === 'stale' ? 'edit-changed' : 'edit-refused',
                playlist: op.label ?? '',
              },
            ],
          }
        if (op?.kind === 'cues' && !o.applied)
          return {
            ...o,
            notices: o.notices.map((n) => ('track' in n ? { ...n, path: op.path } : n)),
          }
        return o
      })
      for (const o of outcomes) {
        const kind = byId.get(o.id)?.kind
        if (kind === 'edit' || kind === 'match') editOutcomes.set(o.id, o)
      }
      const notices = [...repointNotices, ...outcomes.flatMap((o) => o.notices)]
      const appliedOps = outcomes.filter((o) => o.applied).map((o) => byId.get(o.id))
      const counted = outcomes
        .filter((o) => o.applied && !o.uncounted)
        .map((o) => byId.get(o.id))
        .flatMap((op) => (op && op.kind !== 'edit' && op.kind !== 'match' ? [op] : []))
      const tracks = new Set([...repointedTo, ...counted.map((op) => op.path)]).size
      const others = new Set([
        ...repointedTo,
        ...counted.flatMap((op) => (op.kind === 'analysis' ? [] : [op.path])),
      ])
      const analysed = new Set(
        counted.flatMap((op) => (op.kind === 'analysis' && !others.has(op.path) ? [op.path] : [])),
      ).size
      const changes = appliedOps.filter((op) => op?.kind === 'edit' || op?.kind === 'match').length
      const written = appliedOps.flatMap((op) =>
        op?.kind === 'track' ? [{ path: op.path, wanted: op.wanted }] : [],
      )
      const keptById = new Map(kept.map((o) => [o.id, o]))
      // Only the last pick of a file is what the DJ wants now: an older one refused before it was
      // written must not come back over it.
      const lastOfPath = new Map(
        mine.flatMap((op) => (op.kind === 'track' ? [[op.path, op.id] as const] : [])),
      )
      const unfiled = ordered
        ? mine.flatMap((op): RekordboxQueueUnfiled[] => {
            const outcome = keptById.get(op.id)
            return op.kind === 'track' &&
              lastOfPath.get(op.path) === op.id &&
              outcome &&
              !outcome.applied &&
              (!op.add || op.wanted.length > 0)
              ? [{ path: op.path, wanted: op.wanted, base: op.known }]
              : []
          })
        : []
      const cues = appliedOps.flatMap((op) => (op?.kind === 'cues' ? [op.path] : []))
      const handGrids = appliedOps.flatMap((op) =>
        op?.kind === 'cues' && op.handGridIn !== undefined && op.grid
          ? [{ ref: { collection: op.handGridIn, contentId: op.contentId }, grid: op.grid }]
          : [],
      )
      // From every outcome of the batch, not only the kept ones: an op discarded while the write
      // was in flight may already have had its row inserted.
      const added = done.flatMap((o) => {
        const op = byId.get(o.id)
        return o.applied && o.added && o.contentId !== undefined && op?.kind === 'track'
          ? [{ path: op.path, contentId: o.contentId }]
          : []
      })
      return {
        status: 'applied',
        tracks,
        changes,
        notices,
        written,
        ...(cues.length > 0 && { cues }),
        ...(added.length > 0 && { added }),
        ...(unfiled.length > 0 && { unfiled }),
        ...(mine.some((op) => op.kind === 'analysis') && { analysed }),
        outcomes,
        ...(handGrids.length > 0 && { handGrids }),
      }
    }
    const result = await deps.applyBatch(collectionPath, ops, askAndSnapshot, queued)
    if (!result.ok) {
      const waits = stillWaiting(refused(result.reason))
      const unknown = result.reason === 'write-unknown'
      if (!waits && !unknown && ops.every((op) => op.kind === 'analysis')) {
        if (!result.written?.length) return refusedAnalyses(q, ops, result.reason)
        // What earlier writes put in is in the collection: told as written, not discarded.
        const applied = await settleWritten(result.written, true, false, result.stamped)
        const written = new Set(result.written.map((o) => o.id))
        const rest = ops.filter((op) => !written.has(op.id))
        return { ...refusedAnalyses(q, rest, result.reason), applied }
      }
      const held = q.halted
      letGo(q, result.sound ?? [], found)
      if (unknown) await holdFor(q, result.broke)
      else if (held) save()
      const broke = unknown && { broke: brokeOf(q) }
      if (!result.written?.length) return { status: 'refused', reason: result.reason, ...broke }
      const applied = await settleWritten(
        result.written,
        result.written.some((o) => o.applied),
        false,
        result.stamped,
      )
      return { status: 'refused', reason: result.reason, ...broke, applied }
    }
    return settleWritten(result.outcomes, result.wrote, true, result.stamped, [
      ...moved(),
      ...(result.sound ?? (result.wrote ? stores : [])),
    ])
  }

  return {
    announce() {
      revision += 1
      deps.onChange(state())
    },
    enqueue(ops, repoints = []) {
      const at = here()
      let q = queueFor(at)
      if (!q) {
        q = { repoints: [], ops: [] }
        file.queues.push(q)
      }
      if (isEmptyQueue(q)) {
        q.collection = at || undefined
        if (ordered) q.ordered = true
      }
      for (const r of repoints) {
        const at = q.repoints.findIndex((x) => x.from === r.from && !writing.has(x))
        if (at === -1) q.repoints.push(r)
        else q.repoints[at] = deps.stack ? deps.stack(q.repoints[at], r) : r
      }
      // A new array, so the queued-id lookup the writers ask (queuedIds) sees the change.
      const next = [...q.ops]
      const placeOf = new Map<string, number>()
      const tracksAt = new Map<string, number[]>()
      next.forEach((x, at) => {
        if (!placeOf.has(keyOf(x))) placeOf.set(keyOf(x), at)
        if (x.kind === 'track') tracksAt.set(x.path, [...(tracksAt.get(x.path) ?? []), at])
      })
      for (const op of ops) {
        if (ordered && op.kind === 'track') {
          const places = tracksAt.get(op.path) ?? []
          for (const i of places) {
            const earlier = next[i]
            if (earlier.kind !== 'track') continue
            next[i] = {
              ...earlier,
              facts: op.facts ?? earlier.facts,
              meta: op.meta ?? earlier.meta,
              label: op.label,
              ...(op.contentId !== undefined && { contentId: op.contentId }),
            }
          }
          tracksAt.set(op.path, [...places, next.length])
          next.push(op)
          continue
        }
        const at = placeOf.get(keyOf(op))
        if (at === undefined) {
          placeOf.set(keyOf(op), next.length)
          next.push(op)
        } else next[at] = keptHandGrid(next[at], op)
      }
      q.ops = next
      if (ops.length > 0) opsChanged(q)
      save()
    },
    state,
    flushGeneration: () => generation,
    revision: () => revision,
    assign(made) {
      let assigned = false
      for (const q of file.queues)
        for (const op of q.ops) {
          const ids = made.get(op.id)
          if (!ids) continue
          const ofTrack = 'playlistIds' in ids
          if (op.kind === 'edit' && !ofTrack) op.made = ids
          else if (op.kind === 'track' && ofTrack) op.made = ids
          else continue
          assigned = true
          opsChanged(q)
        }
      if (assigned) save()
    },
    isEmpty: () => file.queues.every(isEmptyQueue),
    discard() {
      const own = shown()
      clear(own && (!isEmptyQueue(own) || own.halted) ? [own] : file.queues)
    },
    discardCurrent() {
      const own = shown()
      clear(own ? [own] : [])
    },
    drop(id) {
      const q = shown()
      const op = q?.ops.find((o) => o.id === id)
      if (q && op) {
        q.ops = q.ops.filter((o) => o.id !== id)
        opsChanged(q)
      }
      save()
      if (op) deps.onDrop?.(op)
    },
    dropMany(ids) {
      const q = shown()
      const gone = new Set(ids)
      const dropped = q?.ops.filter((o) => gone.has(o.id)) ?? []
      if (q && dropped.length > 0) {
        q.ops = q.ops.filter((o) => !gone.has(o.id))
        opsChanged(q)
      }
      save()
      for (const op of dropped) deps.onDrop?.(op)
    },
    cuesOp: (contentId) =>
      shown()?.ops.find((o): o is CuesOp => o.kind === 'cues' && o.contentId === contentId),
    holdsRepoint: (from) => queueFor(here())?.repoints.some((r) => r.from === from) ?? false,
    queuedRepoints: () => [...(queueFor(here())?.repoints ?? [])],
    queuedOps: () => [...(queueFor(here())?.ops ?? [])],
    everyQueuedOp: () => file.queues.flatMap((q) => q.ops),
    outcomeOf: (id) => {
      const outcome = editOutcomes.get(id) ?? olderEditOutcomes.get(id)
      editOutcomes.delete(id)
      olderEditOutcomes.delete(id)
      return outcome
    },
    peekOutcome: (id) =>
      editOutcomes.get(id) ??
      olderEditOutcomes.get(id) ??
      (discardedEdits.has(id)
        ? { id, applied: false, reason: 'cancelled', notices: [] }
        : undefined),
    busy: () => pending > 0,
    settled: () => chain.then(() => undefined),
    apply(ensureClosed, opts) {
      pending += 1
      const next = chain
        .then(() => run(ensureClosed, opts?.manual ?? false))
        .then((result) => {
          logResult(result)
          return result
        })
        .finally(() => {
          pending -= 1
        })
      chain = next.catch(() => undefined)
      return next
    },
    async hold(broke) {
      const at = here()
      let q = queueFor(at)
      if (!q) {
        q = { repoints: [], ops: [], collection: at || undefined }
        file.queues.push(q)
      }
      await holdFor(q, broke)
    },
    async applyNew(ops, ensureClosed) {
      for (const op of ops) beingWritten.add(op.id)
      try {
        this.enqueue(ops)
        const result = await this.apply(ensureClosed)
        for (const op of ops) beingWritten.delete(op.id)
        if (stillWaiting(result)) deps.onChange(state())
        return result
      } finally {
        for (const op of ops) beingWritten.delete(op.id)
      }
    },
  }
}
