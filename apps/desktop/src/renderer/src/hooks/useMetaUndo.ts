import type React from 'react'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import {
  awaited,
  awaitedByUndo,
  nextStepAt,
  steppedElsewhereSince,
  topActionAt,
} from '../lib/actionUndo'
import { revokeDisplacedCovers } from '../lib/coverUrl'
import type { TrackItem } from '../types'
import { useLatest } from './useLatest'

// Bounded so a long tagging session can't hold the whole crate's history forever —
// twenty steps back covers any realistic "that sweep was a mistake" moment.
export const MAX_META_UNDO = 20

type Fields = Record<string, unknown>

interface MetaSnapshot {
  id: string
  cover: boolean
  before: Fields
  after: Fields
  pending?: Fields
}

function fieldsOf(t: TrackItem, cover: boolean): Fields {
  const { custom, ...meta } = t.meta
  return {
    ...Object.fromEntries(Object.entries(meta).map(([key, value]) => [`meta.${key}`, value])),
    custom: custom !== undefined,
    ...Object.fromEntries(
      Object.entries(custom ?? {}).map(([key, value]) => [`custom.${key}`, value]),
    ),
    // Everything a batch metadata operation can touch: the tags themselves plus the match
    // flags a clear drops (matched/review/confidence, the resolved library verdict, the
    // hand-edit mark) and the stamps a release apply leaves (provider, applied release).
    // Restoring the tags without those flags would hand the track back to the auto-match
    // sweep, which would promptly overwrite the metadata the undo just brought back. The
    // clean-up record rides along too: a clean value back without it stays marked undone,
    // with no arrow left to reach the value as read.
    matched: t.matched,
    autoMatched: t.autoMatched,
    matchReview: t.matchReview,
    reviewMatch: t.reviewMatch,
    matchConfidence: t.matchConfidence,
    inLibraryResolved: t.inLibraryResolved,
    handEdited: t.handEdited,
    matchProvider: t.matchProvider,
    appliedRelease: t.appliedRelease,
    cleaned: t.cleaned,
    // The "clear all" intents ride the same snapshot as the fields they clear alongside:
    // metaCleared/coverRemoved wipe the rating and art on convert, foreignRemoved marks the
    // inspector's foreign tags for deletion. Undoing a clear must revert these too, or ⌘Z
    // leaves the track still flagged for a wipe. Stored (and restored) verbatim, including
    // undefined, so a track that wasn't flagged returns to unflagged rather than to `false`.
    metaCleared: t.metaCleared,
    coverRemoved: t.coverRemoved,
    foreignRemoved: t.foreignRemoved,
    // Present only when the operation also overwrites artwork (paste). Recording it
    // unconditionally would make undoing a plain tag sweep revert a cover the user
    // changed afterwards — the snapshot may only restore what its operation touched. The
    // hand-picked mark rides with the art it describes.
    ...(cover ? { coverUrl: t.coverUrl, coverPath: t.coverPath, coverPicked: t.coverPicked } : {}),
    // One key per program, so taking back the playlists a step staged for one program keeps
    // what the DJ staged for another since.
    ...Object.fromEntries(
      Object.entries(t.playlists ?? {}).map(([program, staged]) => [
        `playlists.${program}`,
        staged,
      ]),
    ),
  }
}

function withFields(t: TrackItem, fields: Fields): TrackItem {
  const meta: Fields & TrackItem['meta'] = { ...t.meta }
  const custom: Record<string, string> = { ...t.meta.custom }
  const playlists: Fields = { ...t.playlists }
  const rest: Fields = {}
  for (const [key, value] of Object.entries(fields)) {
    if (key.startsWith('meta.')) meta[key.slice('meta.'.length)] = value
    else if (key === 'custom') continue
    else if (key.startsWith('playlists.')) playlists[key.slice('playlists.'.length)] = value
    else if (!key.startsWith('custom.')) rest[key] = value
    else if (value === undefined) delete custom[key.slice('custom.'.length)]
    else custom[key.slice('custom.'.length)] = value as string
  }
  if (Object.keys(fields).some((key) => key.startsWith('custom'))) meta.custom = custom
  if (fields.custom === false && Object.keys(custom).length === 0) delete meta.custom
  if (Object.keys(fields).some((key) => key.startsWith('playlists.')))
    rest.playlists = Object.fromEntries(
      Object.entries(playlists).filter(([, staged]) => staged !== undefined),
    )
  return { ...t, ...rest, meta }
}

function settle(s: MetaSnapshot, t: TrackItem | undefined): void {
  const pending = s.pending
  s.pending = undefined
  if (!pending || !t) return
  const now = fieldsOf(t, s.cover)
  for (const key of new Set([...Object.keys(pending), ...Object.keys(now)]))
    if (pending[key] !== now[key]) s.after[key] = now[key]
}

// 'some' leaves files the older steps of the same side no longer know, so those go with it.
// 'none' may fail the same each time, so it leaves the history too, or the DJ could not undo
// anything below it. Only undoFiles can try it again, while the notice of the failure is up.
export type FilesUndone = 'all' | 'some' | 'none'

// A step that moved files as well as tags: the new cuts of a side.
export interface FileStep {
  // The path of the side's recording, which outlives its row. Its steps lean on each other's files, the last one first.
  side: string
  undo: () => Promise<FilesUndone>
  // It left the history without being taken back.
  forget: () => void
}

// 'kept' is a write the DJ called off or the program refused for now, so the step can be tried
// again. 'gone' is a playlist changed since, which would answer the same every time.
export type OrderUndone = 'done' | 'kept' | 'gone'

// A step that changed the order of a playlist, written in the DJ program and not on the rows.
export interface OrderStep {
  // Its steps lean on each other's order, the last one first.
  playlistId: string
  undo: () => Promise<OrderUndone>
  redo: () => Promise<OrderUndone>
}

// One tag step, for the notice that names it.
export interface TagStep {
  // Takes back this step alone, wherever it is in the history. A field written again since
  // stays as it is, and the step that wrote it leads from now on to the value before this one.
  // Returns how many tracks changed, 0 once the step is gone.
  undo: () => number
  // Runs once, when the step leaves the history by whichever way.
  onGone: (run: () => void) => void
}

interface MetaUndo {
  // Snapshots the given tracks' tags before a batch operation overwrites them;
  // cover: true also snapshots the artwork for operations that overwrite it; keepRedo: true
  // is for background writes (the auto-match sweep), which are no step of the user's and so
  // leave their redo in place. Returns the step, or nothing when there was none to record or it
  // moved files, which undoFiles takes back.
  record: (
    targets: TrackItem[],
    opts?: { cover?: boolean; group?: string; keepRedo?: boolean; files?: FileStep },
  ) => TagStep | undefined
  // It counts as taken at `at`, when the DJ pressed.
  recordOrder: (step: OrderStep, at?: number) => void
  // Takes a step out of the history, as when its write was refused.
  dropOrder: (step: OrderStep) => void
  // Whether the DJ did nothing else since, nor pressed a ⌘Z that waits and may be for it.
  isLastOrder: (step: OrderStep) => boolean
  // Leaving the program: an undo must not write in one the DJ is not looking at.
  dropOrders: () => void
  // Restores the most recent snapshot that still changes something; returns how many
  // tracks actually changed (0 once no snapshot left on the stack changes anything),
  // so the caller can word — or skip — its confirmation toast.
  // A step that moved files or changed an order answers 0 and goes on by itself, and nothing
  // else is undone until it ends. With a floor it stops at the steps
  // taken before that mark, even when the ones above changed nothing: another action of the
  // DJ's lies in between, and that one goes first. With a mark in `before` it leaves alone the
  // steps taken since. Undefined when those wrote over all it would have given back: the press
  // is spent, and nothing older goes in its place.
  undo: (floor?: number, before?: number) => number | undefined
  // When the newest step was taken, on the clock it shares with actionUndo.
  topAt: (before?: number) => number | undefined
  undoFiles: (files: FileStep) => void
  // The undo that is moving files or writing an order now, while it lasts.
  filesMoving: () => Promise<void> | undefined
  dropFiles: (side: string) => void
  // The sides with a step that moved files.
  fileSides: () => string[]
  // The step it brings back counts as taken at `at`, when the DJ pressed. With a floor it leaves
  // alone the steps undone before that mark.
  redo: (at?: number, floor?: number) => number
  // When the step the next redo brings back was undone, on the same clock.
  undoneAt: () => number | undefined
  // Takes the newest step back when it belongs to the group, as if it never happened: no
  // redo is left for it, and the redo it dropped comes back. A newer step of another group
  // leaves everything as it is, and the false it returns tells the caller nothing was taken
  // back.
  revert: (group: string) => boolean
  canUndo: () => boolean
  canRedo: () => boolean
  heldCovers: () => (string | undefined)[]
}

function pick(fields: Fields, keys: string[]): Fields {
  return Object.fromEntries(keys.map((key) => [key, fields[key]]))
}

function isMatched(fields: Fields): boolean {
  return !!fields.matched || !!fields.autoMatched
}

function coversOf(entries: MetaSnapshot[][]): (string | undefined)[] {
  return entries.flatMap((entry) =>
    entry.flatMap((s) => [s.before.coverUrl, s.after.coverUrl] as (string | undefined)[]),
  )
}

// The session-scoped undo stack for tag operations (fill-all, find & replace, clear,
// paste, derive, release applies, auto-match, accepted reviews and cover changes).
// Besides metadata, its match flags and, when asked, the artwork, it holds the playlist orders
// the DJ changed, so ⌘Z takes back the newest of either. Conversions are not undoable, so this
// deliberately isn't a general history. Kept in a ref: recording must never re-render the list mid-operation, and
// the command registry reads canUndo lazily at fire time.
export function useMetaUndo(
  tracksRef: { current: TrackItem[] },
  setTracks: React.Dispatch<React.SetStateAction<TrackItem[]>>,
  matchFlips: {
    onMatchUndone?: (ids: string[]) => void
    onMatchRedone?: (ids: string[]) => void
    // Covers held by rows that left the list and can still come back.
    coversElsewhere?: () => (string | undefined)[]
  } = {},
): MetaUndo {
  const flips = useLatest(matchFlips)
  const stack = useRef<MetaSnapshot[][]>([])
  const topGroup = useRef<string | undefined>(undefined)
  const redoStack = useRef<MetaSnapshot[][]>([])
  const unsettled = useRef<MetaSnapshot[]>([])
  // The redo a grouped step dropped, kept while that step is the one revert can take back:
  // the write never happened as far as the DJ is concerned, so its redo comes back with it.
  const displaced = useRef<{ entry: MetaSnapshot[]; redo: MetaSnapshot[][] } | null>(null)
  const fileSteps = useRef(new Map<MetaSnapshot[], FileStep>())
  const orderSteps = useRef(new WeakMap<MetaSnapshot[], OrderStep>())
  const stamps = useRef(new WeakMap<MetaSnapshot[], number>())
  const whenGone = useRef(new Map<MetaSnapshot[], () => void>())
  const moving = useRef<Promise<void> | undefined>(undefined)
  // The order step being undone or redone, until something forgets it.
  const putting = useRef<MetaSnapshot[] | null>(null)
  // The step whose undo moved nothing, out of the history while it can be tried again.
  const failed = useRef<{ entry: MetaSnapshot[]; files: FileStep } | null>(null)
  const stacked = useCallback(
    () => [
      ...coversOf(stack.current),
      ...coversOf(redoStack.current),
      ...coversOf(displaced.current?.redo ?? []),
      ...coversOf(failed.current ? [failed.current.entry] : []),
    ],
    [],
  )
  const held = useCallback(
    () => [
      ...tracksRef.current.map((t) => t.coverUrl),
      ...stacked(),
      ...(flips.current.coversElsewhere?.() ?? []),
    ],
    [tracksRef, stacked, flips],
  )
  const letGo = useCallback(() => {
    const gone = displaced.current
    displaced.current = null
    if (gone) revokeDisplacedCovers(coversOf(gone.redo), held())
  }, [held])

  useEffect(() => {
    if (unsettled.current.length === 0) return
    const byId = new Map(tracksRef.current.map((t) => [t.id, t]))
    for (const s of unsettled.current) settle(s, byId.get(s.id))
    unsettled.current = []
  })

  const forgetFailed = useCallback(() => {
    const gone = failed.current
    failed.current = null
    if (!gone) return
    gone.files.forget()
    revokeDisplacedCovers(coversOf([gone.entry]), held())
  }, [held])
  const dropFiles = useCallback(
    (side: string): void => {
      if (failed.current?.files.side === side) forgetFailed()
      const dropped = stack.current.filter((entry) => fileSteps.current.get(entry)?.side === side)
      if (dropped.length === 0) return
      stack.current = stack.current.filter((entry) => !dropped.includes(entry))
      for (const entry of dropped) {
        fileSteps.current.get(entry)?.forget()
        fileSteps.current.delete(entry)
      }
      revokeDisplacedCovers(coversOf(dropped), held())
    },
    [held, forgetFailed],
  )

  const leave = useCallback((entry: MetaSnapshot[]): void => {
    const told = whenGone.current.get(entry)
    whenGone.current.delete(entry)
    told?.()
  }, [])

  const trim = useCallback((): void => {
    if (stack.current.length <= MAX_META_UNDO) return
    const dropped = stack.current.shift() ?? []
    leave(dropped)
    fileSteps.current.get(dropped)?.forget()
    fileSteps.current.delete(dropped)
    revokeDisplacedCovers(coversOf([dropped]), held())
  }, [held, leave])

  // In its place by time: a step that had to wait may be older than the ones on the pile.
  const insert = useCallback(
    (pile: { current: MetaSnapshot[][] }, entry: MetaSnapshot[], at: number): void => {
      stamps.current.set(entry, at)
      const under = pile.current.findLastIndex((other) => (stamps.current.get(other) ?? 0) < at)
      pile.current.splice(under + 1, 0, entry)
    },
    [],
  )

  const recordOrder = useCallback(
    (order: OrderStep, at = nextStepAt()): void => {
      letGo()
      const undone = redoStack.current
      redoStack.current = []
      revokeDisplacedCovers(coversOf(undone), held())
      const entry: MetaSnapshot[] = []
      orderSteps.current.set(entry, order)
      insert(stack, entry, at)
      if (stack.current.at(-1) === entry) topGroup.current = undefined
      trim()
    },
    [held, letGo, insert, trim],
  )
  const dropOrdersOf = useCallback((gone: (order: OrderStep) => boolean): void => {
    const stays = (entry: MetaSnapshot[]): boolean => {
      const order = orderSteps.current.get(entry)
      return !order || !gone(order)
    }
    stack.current = stack.current.filter(stays)
    redoStack.current = redoStack.current.filter(stays)
    if (displaced.current) displaced.current.redo = displaced.current.redo.filter(stays)
    if (putting.current && !stays(putting.current)) putting.current = null
  }, [])
  const dropOrder = useCallback(
    (step: OrderStep) => dropOrdersOf((order) => order === step),
    [dropOrdersOf],
  )
  const dropOrders = useCallback(() => dropOrdersOf(() => true), [dropOrdersOf])
  const isLastOrder = useCallback((step: OrderStep): boolean => {
    const top = stack.current.at(-1)
    if (!top || redoStack.current.length > 0 || orderSteps.current.get(top) !== step) return false
    const at = stamps.current.get(top) ?? 0
    return !awaitedByUndo(at) && (topActionAt() ?? 0) < at && !steppedElsewhereSince(at)
  }, [])

  const restore = useCallback(
    (
      entry: MetaSnapshot[],
      to: { current: MetaSnapshot[][] },
      flip: { toMatched: boolean; report: (ids: string[]) => void },
    ): number => {
      const live = new Map(tracksRef.current.map((t) => [t.id, t]))
      // Rows removed since the edit stay gone — the snapshot restores fields on the
      // tracks that still exist, it never resurrects a deleted row.
      const kept = entry.filter((s) => live.has(s.id))
      const patches = new Map<string, Fields>()
      const inverse: MetaSnapshot[] = []
      const flipped: string[] = []
      for (const s of kept) {
        const track = live.get(s.id) as TrackItem
        settle(s, track)
        const now = fieldsOf(track, s.cover)
        const keys = Object.keys(s.after).filter((key) => now[key] === s.after[key])
        if (keys.length === 0) continue
        const patch = pick(s.before, keys)
        patches.set(s.id, patch)
        const matchedAfter = isMatched({ ...now, ...patch })
        if (isMatched(now) !== matchedAfter && matchedAfter === flip.toMatched) flipped.push(s.id)
        inverse.push({
          id: s.id,
          cover: s.cover,
          before: pick(s.after, keys),
          after: pick(s.before, keys),
        })
      }
      if (inverse.length > 0) {
        to.current.push(inverse)
        stamps.current.set(inverse, nextStepAt())
      }
      if (flipped.length > 0) flip.report(flipped)
      // Judged against the rows as the patches leave them: revert keeps no inverse step, so
      // the cover it puts back is held only by its row, and the one it takes off is held by
      // nothing unless another row or step still shows it.
      revokeDisplacedCovers(coversOf([entry]), [
        ...tracksRef.current.map((t) => {
          const patch = patches.get(t.id)
          return patch && 'coverUrl' in patch ? (patch.coverUrl as string | undefined) : t.coverUrl
        }),
        ...stacked(),
        ...(flips.current.coversElsewhere?.() ?? []),
      ])
      const patched = (list: TrackItem[]): TrackItem[] =>
        list.map((t) => {
          const patch = patches.get(t.id)
          return patch ? withFields(t, patch) : t
        })
      // At once in the ref too: an undo that waited its turn may run right after this one, with
      // no render in between.
      tracksRef.current = patched(tracksRef.current)
      setTracks(patched)
      return inverse.length
    },
    [tracksRef, setTracks, stacked, flips],
  )

  const moveBack = useCallback(
    async (entry: MetaSnapshot[], files: FileStep): Promise<void> => {
      const undone = await files.undo()
      if (undone === 'none') {
        // Gone already if its side left the list meanwhile.
        if (!fileSteps.current.delete(entry)) return
        stack.current = stack.current.filter((other) => other !== entry)
        dropFiles(files.side)
        forgetFailed()
        failed.current = { entry, files }
        return
      }
      if (failed.current?.entry === entry) failed.current = null
      fileSteps.current.delete(entry)
      stack.current = stack.current.filter((other) => other !== entry)
      // The steps undone before this one were taken over its files, and rows now gone. An order
      // is of the playlist and leans on neither.
      const above = redoStack.current.filter((other) => !orderSteps.current.has(other))
      redoStack.current = redoStack.current.filter((other) => orderSteps.current.has(other))
      restore(entry, { current: [] }, { toMatched: false, report: () => {} })
      revokeDisplacedCovers(coversOf(above), held())
      if (undone === 'some') dropFiles(files.side)
    },
    [restore, held, dropFiles, forgetFailed],
  )
  const takeBack = useCallback(
    (entry: MetaSnapshot[], files: FileStep): void => {
      moving.current ??= moveBack(entry, files).finally(() => {
        moving.current = undefined
      })
    },
    [moveBack],
  )

  // `at` is when it counts as taken from now on: a redo goes by its press.
  const putBack = useCallback(
    (
      entry: MetaSnapshot[],
      order: OrderStep,
      from: { current: MetaSnapshot[][] },
      to: { current: MetaSnapshot[][] },
      at?: number,
    ): void => {
      const write = async (): Promise<void> => {
        const undone = await (from === stack ? order.undo() : order.redo())
        if (undone === 'gone') dropOrdersOf((other) => other.playlistId === order.playlistId)
        // Forgotten if the DJ left the program meanwhile. Not by an edit made since, which empties
        // the redo: the order is written, and ⌘Z has to reach it under that edit.
        if (undone !== 'done' || putting.current !== entry) return
        from.current = from.current.filter((other) => other !== entry)
        insert(to, entry, at ?? nextStepAt())
        if (to === stack) trim()
      }
      if (moving.current) return
      putting.current = entry
      moving.current = write().finally(() => {
        putting.current = null
        moving.current = undefined
      })
    },
    [dropOrdersOf, insert, trim],
  )

  // Takes a step out from under newer ones. A field one of those wrote again is theirs to give
  // back: undone, it goes to the value from before this step, not to the one this step left.
  const takeOut = useCallback(
    (at: number): { entry: MetaSnapshot[]; writtenOver: boolean } => {
      const [entry] = stack.current.splice(at, 1)
      const live = new Map(tracksRef.current.map((t) => [t.id, t]))
      const newer = stack.current.slice(at).flat()
      const displacedCovers: (string | undefined)[] = []
      let writtenOver = false
      for (const s of entry) {
        const later = newer.filter(({ id }) => id === s.id)
        if (later.length === 0) continue
        for (const each of [s, ...later]) settle(each, live.get(s.id))
        for (const key of Object.keys(s.after)) {
          const next = later.find(({ after }) => key in after)
          if (!next) continue
          if (key === 'coverUrl') displacedCovers.push(s.after.coverUrl as string | undefined)
          next.before[key] = s.before[key]
          delete s.after[key]
          writtenOver = true
        }
      }
      revokeDisplacedCovers(displacedCovers, [...held(), ...coversOf([entry])])
      leave(entry)
      return { entry, writtenOver }
    },
    [tracksRef, held, leave],
  )
  const undone = useMemo(
    () => ({
      toMatched: false,
      report: (ids: string[]) => flips.current.onMatchUndone?.(ids),
    }),
    [flips],
  )
  const handleOf = useCallback(
    (entry: MetaSnapshot[]): TagStep => ({
      undo: () => {
        const at = stack.current.indexOf(entry)
        if (at === -1 || moving.current) return 0
        topGroup.current = undefined
        letGo()
        return restore(takeOut(at).entry, redoStack, undone)
      },
      onGone: (run) => whenGone.current.set(entry, run),
    }),
    [letGo, restore, takeOut, undone],
  )

  const record = useCallback(
    (
      targets: TrackItem[],
      opts?: { cover?: boolean; group?: string; keepRedo?: boolean; files?: FileStep },
    ): TagStep | undefined => {
      if (targets.length === 0 && !opts?.files) return undefined
      // Its files are no longer the last ones written for the side.
      if (opts?.files && failed.current?.files.side === opts.files.side) forgetFailed()
      const top = stack.current.at(-1)
      const joining =
        top &&
        opts?.group !== undefined &&
        opts.group === topGroup.current &&
        !awaited(stamps.current.get(top) ?? 0)
      if (!joining) letGo()
      let undone: MetaSnapshot[][] = []
      if (!opts?.keepRedo) {
        undone = redoStack.current
        redoStack.current = []
        if (joining || opts?.group === undefined) revokeDisplacedCovers(coversOf(undone), held())
      }
      const cover = !!opts?.cover
      const fresh: MetaSnapshot[] = []
      for (const t of targets) {
        let s = joining ? top.find((x) => x.id === t.id) : undefined
        if (!s) {
          s = { id: t.id, cover, before: fieldsOf(t, cover), after: {} }
          fresh.push(s)
        } else if (cover && !s.cover) {
          // A step that began without the artwork takes it on from here: nothing in the group
          // touched it before, so the cover the track shows now is the one to bring back.
          const art = pick(fieldsOf(t, true), ['coverUrl', 'coverPath', 'coverPicked'])
          s.cover = true
          s.before = { ...s.before, ...art }
          if (s.pending) s.pending = { ...s.pending, ...art }
        }
        s.pending ??= fieldsOf(t, s.cover)
        unsettled.current.push(s)
      }
      topGroup.current = opts?.group
      // A background write is no step of the DJ's: it takes the place of the step under it, so
      // it never comes before what they did since.
      const entry = joining ? top : fresh
      if (!opts?.keepRedo) stamps.current.set(entry, nextStepAt())
      else if (!joining) stamps.current.set(entry, (top && stamps.current.get(top)) ?? 0)
      if (joining) {
        top.push(...fresh)
        return handleOf(top)
      }
      stack.current.push(fresh)
      if (opts?.files) fileSteps.current.set(fresh, opts.files)
      if (opts?.group !== undefined && !opts.keepRedo)
        displaced.current = { entry: fresh, redo: undone }
      trim()
      return opts?.files ? undefined : handleOf(fresh)
    },
    [held, letGo, forgetFailed, handleOf, trim],
  )

  const lastBefore = useCallback(
    (before: number) =>
      stack.current.findLastIndex((entry) => (stamps.current.get(entry) ?? 0) < before),
    [],
  )
  const undo = useCallback(
    (floor = -1, before = Infinity): number | undefined => {
      if (moving.current) return 0
      topGroup.current = undefined
      letGo()
      for (;;) {
        const at = lastBefore(before)
        const entry = stack.current[at]
        if (!entry || (stamps.current.get(entry) ?? 0) <= floor) return 0
        const files = fileSteps.current.get(entry)
        if (files) {
          takeBack(entry, files)
          return 0
        }
        const order = orderSteps.current.get(entry)
        if (order) {
          putBack(entry, order, stack, redoStack)
          return 0
        }
        const taken = takeOut(at)
        const restored = restore(taken.entry, redoStack, undone)
        if (restored > 0) return restored
        if (taken.writtenOver) return undefined
      }
    },
    [restore, letGo, takeBack, putBack, takeOut, undone, lastBefore],
  )
  const undoFiles = useCallback(
    (files: FileStep): void => {
      if (failed.current?.files === files) {
        takeBack(failed.current.entry, files)
        return
      }
      const entry = stack.current.findLast(
        (other) => fileSteps.current.get(other)?.side === files.side,
      )
      if (entry && fileSteps.current.get(entry) === files) takeBack(entry, files)
    },
    [takeBack],
  )
  const redo = useCallback(
    (at = nextStepAt(), floor = -1): number => {
      if (moving.current) return 0
      topGroup.current = undefined
      letGo()
      for (;;) {
        const entry = redoStack.current.at(-1)
        if (!entry || (stamps.current.get(entry) ?? 0) <= floor) return 0
        const order = orderSteps.current.get(entry)
        if (order) {
          putBack(entry, order, redoStack, stack, at)
          return 0
        }
        redoStack.current.pop()
        const restored = restore(entry, stack, {
          toMatched: true,
          report: (ids) => flips.current.onMatchRedone?.(ids),
        })
        if (restored === 0) continue
        const back = stack.current.at(-1)
        if (back) stamps.current.set(back, at)
        return restored
      }
    },
    [restore, letGo, putBack, flips],
  )
  const revert = useCallback(
    (group: string): boolean => {
      const entry = stack.current.at(-1)
      if (!entry || topGroup.current !== group) return false
      stack.current.pop()
      leave(entry)
      topGroup.current = undefined
      if (displaced.current?.entry === entry) {
        // A move being written when the edit was made has changed piles since: one redone is in the
        // history, and one undone is on this redo, over what was undone before it.
        const before = displaced.current.redo.filter((other) => !stack.current.includes(other))
        redoStack.current = [...before, ...redoStack.current]
        displaced.current = null
      }
      restore(entry, { current: [] }, { toMatched: false, report: () => {} })
      return true
    },
    [restore, leave],
  )
  const fileSides = useCallback(
    () => [
      ...new Set(
        [...fileSteps.current.values(), ...(failed.current ? [failed.current.files] : [])].map(
          ({ side }) => side,
        ),
      ),
    ],
    [],
  )
  const topAt = useCallback(
    (before = Infinity) => {
      const top = stack.current[lastBefore(before)]
      return top && (stamps.current.get(top) ?? 0)
    },
    [lastBefore],
  )
  const undoneAt = useCallback(() => {
    const next = redoStack.current.at(-1)
    return next && (stamps.current.get(next) ?? 0)
  }, [])
  const filesMoving = useCallback(() => moving.current, [])
  const canUndo = useCallback(() => stack.current.length > 0, [])
  const canRedo = useCallback(() => redoStack.current.length > 0, [])

  return {
    record,
    recordOrder,
    dropOrder,
    dropOrders,
    isLastOrder,
    undo,
    topAt,
    undoFiles,
    filesMoving,
    dropFiles,
    fileSides,
    redo,
    undoneAt,
    revert,
    canUndo,
    canRedo,
    heldCovers: stacked,
  }
}
