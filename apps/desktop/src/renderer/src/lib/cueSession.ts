import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { DropProposal } from '../../../shared/autoCue'
import {
  type CueDraft,
  type DraftCue,
  gridRequestOf,
  wantedOfDraft,
} from '../../../shared/cueDraft'
import { SAME_POSITION_MS, type WantedCue } from '../../../shared/cueRules'
import { type EditableGrid, sameGrid } from '../../../shared/gridEdit'
import type { GridLeft, GridProposal, GridReview, GridWas } from '../../../shared/gridReview'
import type { QueuedCues, SaveCuesRequest, TrackCueRow } from '../../../shared/types'
import { sameStep } from './cueStepMarks'
import type { GridAdjustResult } from './gridAdjust'
import type { GridGateKey } from './gridGate'

export type AutoMark =
  // grid is the one the editor found them on, so a grid moved by hand since carries them over.
  | { kind: 'proposed'; proposals: DropProposal[]; grid?: EditableGrid | null }
  | { kind: 'none' }
  | { kind: 'discarded' }
  | { kind: 'marked' }
  | { kind: 'unanalysed' }

// The grid and cues a track had before Surco saved a fitted grid over them with nobody
// pressing Save: what is needed to put them back.
export type GridBefore = { contentId: string; path: string; label: string } & GridWas & {
    // What Surco saved in their place. Undo goes ahead only on a track that still reads like
    // this, so nothing the DJ changed afterwards is written over.
    left: GridLeft
  }

export type GridAdjust =
  | {
      kind: 'adjusted'
      before: CueDraft | null
      after: CueDraft
      was?: GridBefore
      // What its entry in To review says of it: how far off the beats it was and is, in
      // whole milliseconds, and how many stretches of tempo the grid has.
      measured?: { beforeMs: number | null; afterMs: number | null; zones: number }
      // Written to the program by the batch itself, so undo has a save to take back.
      saved?: true
    }
  | { kind: 'fine' }
  | {
      kind: 'review'
      reason:
        | GridReview
        | { kind: 'gate'; key: GridGateKey }
        | { kind: 'unsaved' }
        | { kind: 'locked' }
        | { kind: 'otherAudio' }
        | { kind: 'shiftedAudio' }
      proposed?: GridProposal
    }
  | { kind: 'unmeasured' }

export interface CueSaveTarget {
  path: string
  label: string
  fingerprint: string
  provisional?: true
}

const drafts = new Map<
  string,
  { draftKey: string; value: CueDraft; target: CueSaveTarget; base: QueuedCues | null }
>()
// Tracks whose kept draft the program refused to save. It lasts as long as the draft: saved
// or discarded, there is nothing left that it turned down.
const refusedSaves = new Set<string>()
// Tracks whose save the library queue kept but could not write (the collection read-only, its
// backup failed). The track reads as saved, since its save waits there, and the editor that
// made it is mounted anew while the queue changes, so it is kept here until the next save or
// until the queue writes the file, which the window hears whatever track is open.
const queueRefused = new Map<string, string>()
// A Save all still writing or checking its tracks. It outlasts the editor that started it,
// which mounts anew once the open track reads as saved, and every editor waits for it. Told
// only to the editors: the App listens to the drafts and would repaint for nothing.
let savingAll = false
// Bumped by every reset, so work begun in a session that is gone lands nothing in the new one.
let generation = 0
const savingAllListeners = new Set<() => void>()
let marks: ReadonlyMap<string, AutoMark> = new Map()
const answeredAutoMarks = new Set<string>()
let adjusts: ReadonlyMap<string, GridAdjust> = new Map()
const playheads = new Map<string, number>()
// Align the grid too as the DJ left it on a draft. The editor mounts anew on folding or opening
// full screen, and pressed again there it would fit over a grid they moved by hand. It lives
// as long as the draft: saved or discarded, the hand-moved grid is written or gone.
const autoGridPressed = new Map<string, { draftKey: string; pressed: boolean }>()
// What Cuadrar last said on each track, and of which grid. Its own save mounts the editor anew
// on what the program holds, and what it said is still true while that grid is the one judged.
// `before`: the grid Cuadrar replaced when it put one on screen itself, kept as the beats the
// editor drew and the move it made, which the zoomed wave shows under the new one.
export type GridReplaced = {
  grid: EditableGrid
  beats: { ms: number; beat: number }[]
  moveMs: number | null
}
// placedAt: the draft's undo depth once Auto mark placed its cues after telling this, so the
// undo that takes those cues back takes what it said with them.
// cuesMs: where the cues stood that a cue that would move was judged among. It is said while
// a cue still stands at each: one taken away or moved may have been that cue, and cues placed
// or relettered since leave it where it was.
// tried: the last save of the track went out with the squared grid, so a failure of it is told
// beside Cuadrar. A save without it, once that grid is in the program, is of the cues alone.
type AutoTold = {
  grid: EditableGrid
  result: GridAdjustResult
  before?: GridReplaced
  placedAt?: number
  cuesMs?: number[]
  tried?: boolean
}

const autoTold = new Map<string, AutoTold>()
let focus: { contentId: string; ms: number } | null = null
const listeners = new Set<() => void>()
let unsaved: ReadonlySet<string> = new Set()

function notify(): void {
  for (const listener of listeners) listener()
}

// A moved grid is told once it has rested this long: a drag, a held button or a jump moves it
// on every mouse move or frame, and every notice repaints the App and recounts the bad grid
// filter over the whole list. The draft itself is kept at once, so nothing is lost meanwhile.
const GRID_SETTLE_MS = 250
let gridNotice: ReturnType<typeof setTimeout> | null = null

function tell(): void {
  if (gridNotice) clearTimeout(gridNotice)
  gridNotice = null
  notify()
}

// The same set while the same tracks are unsaved, so the App and main hear nothing new.
function changed(): void {
  const same = unsaved.size === drafts.size && [...drafts.keys()].every((id) => unsaved.has(id))
  if (same) return
  unsaved = new Set(drafts.keys())
  tell()
}

function gridMoved(): void {
  if (gridNotice) clearTimeout(gridNotice)
  gridNotice = setTimeout(tell, GRID_SETTLE_MS)
}

export function subscribeCueDrafts(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function unsavedCueTracks(): ReadonlySet<string> {
  return unsaved
}

export function useUnsavedCueTracks(): ReadonlySet<string> {
  return useSyncExternalStore(subscribeCueDrafts, unsavedCueTracks)
}

export function cueDraftKey(
  contentId: string,
  fingerprint: string,
  queued: QueuedCues | null | undefined,
): string {
  return `${contentId}|${fingerprint}|${JSON.stringify(queued)}`
}

// The key a track's kept draft was kept under, whatever the track holds now.
export const keptDraftKey = (contentId: string): string | undefined =>
  drafts.get(contentId)?.draftKey

export function keptDraft(contentId: string, draftKey: string): CueDraft | undefined {
  const kept = drafts.get(contentId)
  return kept?.draftKey === draftKey ? kept.value : undefined
}

// `base` is the queued save the draft was built on, when it was built on one.
export function keepDraft(
  contentId: string,
  draftKey: string,
  value: CueDraft,
  target: CueSaveTarget,
  base: QueuedCues | null = null,
): void {
  const previous = drafts.get(contentId)
  drafts.set(contentId, { draftKey, value, target, base })
  if (!previous) changed()
  else if (previous.value.grid !== value.grid) gridMoved()
}

export function keepDrafts(
  entries: {
    contentId: string
    draftKey: string
    value: CueDraft
    target: CueSaveTarget
    base: QueuedCues | null
  }[],
): void {
  let added = false
  let moved = false
  for (const { contentId, draftKey, value, target, base } of entries) {
    const previous = drafts.get(contentId)
    drafts.set(contentId, { draftKey, value, target, base })
    if (!previous) added = true
    else if (previous.value.grid !== value.grid) moved = true
  }
  if (added) changed()
  else if (moved) gridMoved()
}

export function keptOnSurcoGrid(contentId: string): boolean {
  return drafts.get(contentId)?.target.provisional === true
}

export function keptRelocated(contentId: string): boolean {
  return drafts.get(contentId)?.value.relocated !== undefined
}

// The id the library gave each cue of a queued save once it wrote it, or null when what the
// library holds is not exactly that save.
function writtenIds(wanted: WantedCue[], rows: TrackCueRow[]): string[] | null {
  if (wanted.length !== rows.length) return null
  const left = [...rows]
  const ids: string[] = []
  for (const w of wanted) {
    const same = (r: TrackCueRow): boolean =>
      r.kind === w.kind && r.color === w.color && Math.abs(r.ms - w.ms) <= SAME_POSITION_MS
    const byId = left.findIndex((r) => r.id === w.id && same(r))
    const at = byId === -1 ? left.findIndex(same) : byId
    if (at === -1) return null
    ids.push(left[at].id)
    left.splice(at, 1)
  }
  return ids
}

function rebased(draft: CueDraft, wanted: WantedCue[], ids: string[]): CueDraft {
  const idOf = (c: DraftCue): string | undefined => {
    const at =
      c.id === undefined
        ? wanted.findIndex((w, i) => w.id === undefined && c.key === `n${i}`)
        : wanted.findIndex((w) => w.id === c.id)
    return at === -1 ? c.id : ids[at]
  }
  const cuesOf = (cues: DraftCue[]): DraftCue[] =>
    cues.map((c) => {
      const id = idOf(c)
      return id === undefined ? c : { ...c, id }
    })
  return {
    ...draft,
    cues: cuesOf(draft.cues),
    past: draft.past.map((s) => sameStep(s, { ...s, cues: cuesOf(s.cues) })),
    future: draft.future.map((s) => sameStep(s, { ...s, cues: cuesOf(s.cues) })),
  }
}

// The kept draft for what the library and the queue hold now. A draft built on a queued save
// still stands once the queue writes exactly that save: the DJ kept editing on top of it
// while the program was open. It moves onto the cues the library wrote, so saving it updates
// them instead of adding them a second time.
export function keptDraftOn(
  contentId: string,
  read: { fingerprint: string; cues: TrackCueRow[] },
  queued: QueuedCues | null | undefined,
): CueDraft | undefined {
  const draftKey = cueDraftKey(contentId, read.fingerprint, queued)
  const kept = drafts.get(contentId)
  if (!kept || kept.draftKey === draftKey) return kept?.value
  if (!kept.base || queued !== null) return undefined
  const ids = writtenIds(kept.base.wanted, read.cues)
  if (!ids) return undefined
  const value = rebased(kept.value, kept.base.wanted, ids)
  const target = { ...kept.target, fingerprint: read.fingerprint }
  drafts.set(contentId, { draftKey, value, target, base: null })
  return value
}

export function draftsToSave(): SaveCuesRequest[] {
  return [...drafts].map(([contentId, { value, target }]) => ({
    contentId,
    ...target,
    wanted: wantedOfDraft(value.cues),
    ...gridRequestOf(value),
  }))
}

export function keptDrafts(): {
  contentId: string
  path: string
  label: string
  draft: CueDraft
  // Built on a save still waiting in the program's queue.
  onQueue: boolean
}[] {
  return [...drafts].map(([contentId, { value, target, base }]) => ({
    contentId,
    path: target.path,
    label: target.label,
    draft: value,
    onQueue: base !== null,
  }))
}

export function keptAutoGridPressed(contentId: string, draftKey: string): boolean | undefined {
  const kept = autoGridPressed.get(contentId)
  return kept?.draftKey === draftKey ? kept.pressed : undefined
}

export function keepAutoGridPressed(contentId: string, draftKey: string, pressed: boolean): void {
  autoGridPressed.set(contentId, { draftKey, pressed })
}

export function autoToldOn(contentId: string): AutoTold | undefined {
  return autoTold.get(contentId)
}

export function keepAutoTold(contentId: string, told: AutoTold): void {
  autoTold.set(contentId, told)
}

// A save goes out from the editor, the list or on quit: «Sin guardar» beside Cuadrar is about
// it only when it carries the grid a press of Cuadrar squared.
export function keepAutoSaveTried(reqs: { contentId: string; grid?: EditableGrid }[]): void {
  for (const r of reqs) {
    const told = autoTold.get(r.contentId)
    if (told?.result.kind !== 'adjusted') continue
    const tried = r.grid !== undefined && sameGrid(told.grid, r.grid)
    autoTold.set(r.contentId, { ...told, tried: tried || undefined })
  }
}

export function keepSavingAll(running: boolean): void {
  if (savingAll === running) return
  savingAll = running
  for (const listener of savingAllListeners) listener()
}

export const savingAllNow = (): boolean => savingAll

export const cueSessionGeneration = (): number => generation

function subscribeSavingAll(listener: () => void): () => void {
  savingAllListeners.add(listener)
  return () => savingAllListeners.delete(listener)
}

export function useSavingAll(): boolean {
  return useSyncExternalStore(subscribeSavingAll, savingAllNow)
}

export function keepCueSaveRefused(contentId: string): void {
  if (refusedSaves.has(contentId)) return
  refusedSaves.add(contentId)
  notify()
}

export function useCueSaveRefused(contentId: string): boolean {
  return useSyncExternalStore(
    subscribeCueDrafts,
    () => refusedSaves.has(contentId) && drafts.has(contentId),
  )
}

export function keepQueueRefused(contentId: string, refused: boolean, path = ''): void {
  if (queueRefused.has(contentId) === refused) return
  if (refused) queueRefused.set(contentId, path)
  else queueRefused.delete(contentId)
  notify()
}

export function keepQueueWritten(paths: string[]): void {
  const written = [...queueRefused].filter(([, path]) => paths.includes(path))
  for (const [contentId] of written) queueRefused.delete(contentId)
  if (written.length > 0) notify()
}

export function useQueueRefused(contentId: string): boolean {
  return useSyncExternalStore(subscribeCueDrafts, () => queueRefused.has(contentId))
}

export function forgetDraft(contentId: string): void {
  autoGridPressed.delete(contentId)
  refusedSaves.delete(contentId)
  if (drafts.delete(contentId)) changed()
}

export function forgetDrafts(contentIds: string[]): void {
  let removed = false
  for (const contentId of contentIds) {
    autoGridPressed.delete(contentId)
    refusedSaves.delete(contentId)
    if (drafts.delete(contentId)) removed = true
  }
  if (removed) changed()
}

export function autoMarks(): ReadonlyMap<string, AutoMark> {
  return marks
}

export function useAutoMarks(): ReadonlyMap<string, AutoMark> {
  return useSyncExternalStore(subscribeCueDrafts, autoMarks)
}

export function autoMarkOf(contentId: string): AutoMark | undefined {
  return marks.get(contentId)
}

export function keepAutoMark(contentId: string, mark: AutoMark): void {
  if (JSON.stringify(marks.get(contentId)) === JSON.stringify(mark)) return
  marks = new Map(marks).set(contentId, mark)
  notify()
}

// What a track's mark becomes once the draft an accept left is saved, by whatever path. Tied to
// that very draft: one the DJ edited since is told by the editor that saves it.
const markOnceSaved = new WeakMap<CueDraft, AutoMark>()

export function keepMarkOnceSaved(draft: CueDraft, mark: AutoMark): void {
  markOnceSaved.set(draft, mark)
}

export function markOnceSavedOf(draft: CueDraft | undefined): AutoMark | undefined {
  return draft && markOnceSaved.get(draft)
}

export function forgetAutoMark(contentId: string): void {
  if (!marks.has(contentId)) return
  const next = new Map(marks)
  next.delete(contentId)
  marks = next
  notify()
}

// Removing or accepting the suggestions forgets them, and saving the track leaves it as the DJ
// wanted it, even empty, so a track opened again would get them on its own without this: the
// DJ already answered, and only a press of Auto mark asks again.
export function autoMarkAnswered(contentId: string): boolean {
  return answeredAutoMarks.has(contentId)
}

export function keepAutoMarkAnswered(contentId: string): void {
  answeredAutoMarks.add(contentId)
}

export function gridAdjusts(): ReadonlyMap<string, GridAdjust> {
  return adjusts
}

export function keepGridAdjust(contentId: string, adjust: GridAdjust): void {
  adjusts = new Map(adjusts).set(contentId, adjust)
  notify()
}

export function forgetGridAdjust(contentId: string): void {
  if (!adjusts.has(contentId)) return
  const next = new Map(adjusts)
  next.delete(contentId)
  adjusts = next
  notify()
}

function undoable(contentId: string) {
  const adjust = adjusts.get(contentId)
  const kept = drafts.get(contentId)
  return adjust?.kind === 'adjusted' && kept && kept.value === adjust.after
    ? { adjust, kept }
    : null
}

// An adjustment still waiting to be saved: its draft is the one the batch left. Saved or
// discarded from anywhere else, it is no longer pending.
export function pendingGridAdjusts(contentIds: string[]): string[] {
  return contentIds.filter((contentId) => undoable(contentId) !== null)
}

// Read as text: a snapshot must be the same value while nothing changed, and a list made
// anew on every read never is.
export function usePendingGridAdjusts(contentIds: string[]): string[] {
  const pending = useSyncExternalStore(subscribeCueDrafts, () =>
    JSON.stringify(pendingGridAdjusts(contentIds)),
  )
  return useMemo<string[]>(() => JSON.parse(pending), [pending])
}

export function undoGridAdjusts(contentIds: string[]): void {
  for (const contentId of contentIds) {
    const found = undoable(contentId)
    if (found) {
      const { adjust, kept } = found
      if (adjust.before) keepDraft(contentId, kept.draftKey, adjust.before, kept.target, kept.base)
      else forgetDraft(contentId)
    }
    forgetGridAdjust(contentId)
  }
}

export function keptPlayhead(contentId: string): number {
  return playheads.get(contentId) ?? 0
}

export function keepPlayhead(contentId: string, ms: number): void {
  playheads.set(contentId, ms)
}

export function focusCue(spot: { contentId: string; ms: number }): void {
  focus = spot
  notify()
}

function cueFocus(): { contentId: string; ms: number } | null {
  return focus
}

export function useCueFocus(): { contentId: string; ms: number } | null {
  return useSyncExternalStore(subscribeCueDrafts, cueFocus)
}

export function settleCueFocus(): void {
  focus = null
  notify()
}

const resets = new Set<() => void>()

// What a module keeps about tracks outside this one goes with the session too: a content id
// names another track in the next collection.
export function onCueSessionReset(reset: () => void): void {
  resets.add(reset)
}

export function resetCueSession(): void {
  for (const reset of resets) reset()
  drafts.clear()
  refusedSaves.clear()
  queueRefused.clear()
  generation++
  keepSavingAll(false)
  autoGridPressed.clear()
  autoTold.clear()
  playheads.clear()
  focus = null
  marks = new Map()
  answeredAutoMarks.clear()
  adjusts = new Map()
  unsaved = new Set()
  tell()
}

export function useCueSessionFor(collection: string | undefined): void {
  const seen = useRef(collection)
  useEffect(() => {
    if (seen.current === collection) return
    if (seen.current !== undefined) resetCueSession()
    seen.current = collection
  }, [collection])
}
