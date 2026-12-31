import { useSyncExternalStore } from 'react'
import type { GridAudit } from '../../../shared/gridAudit'
import {
  type GridProposal,
  type GridReviewEntry,
  mayPropose,
  proposalOf,
} from '../../../shared/gridReview'
import { type GridBefore, onCueSessionReset } from './cueSession'

// Long enough to read «Cuadrada» or «Sin tocar», short enough that the next track is not waited
// for.
export const ADVANCE_MS = 600

export interface ReviewItem {
  contentId: string
  label: string
  path: string
  entry: GridReviewEntry
}

export type ReviewDecision = 'accepted' | 'left'

// at is when the DJ pressed, on the clock of actionUndo, for ⌘Z to go in order. before is the way
// back from the grid an Accept saved.
export interface ReviewStep {
  at: number
  contentId: string
  kind: ReviewDecision
  before?: GridBefore
}

// skipped: the program no longer holds what was saved. stillLeft: a Leave whose acceptance stays.
export type NotBack = 'skipped' | 'failed' | 'stillLeft'

export interface ReviewRun {
  id: number
  queue: ReviewItem[]
  // queue.length is the end of the run, with its summary.
  at: number
  decided: Record<string, ReviewDecision>
  history: ReviewStep[]
  advancing: boolean
  // What became of the last undo, when it gave nothing back. Here and not in the editor it was
  // pressed in: by the time the program answers, the DJ may be on another track.
  notBack?: NotBack
}

export type RunEvent =
  // stay: decided where the DJ goes on working, as a save by hand, which does not move on.
  | { type: 'decided'; step: ReviewStep; stay?: true }
  | { type: 'advance' }
  | { type: 'step'; dir: 1 | -1 }
  | { type: 'undoing' }
  | { type: 'undone'; contentId: string }
  | { type: 'notBack'; why: NotBack }

export function reviewQueueOf(
  entries: readonly GridReviewEntry[],
  order: readonly string[],
): ReviewItem[] {
  const asides = new Map(
    entries.filter((e) => e.state.kind === 'aside').map((e) => [e.contentId, e]),
  )
  return order.flatMap((contentId) => {
    const entry = asides.get(contentId)
    return entry ? [{ contentId, label: entry.label, path: entry.path, entry }] : []
  })
}

const atOf = (run: ReviewRun, at: number): number => Math.min(Math.max(at, 0), run.queue.length)

export function stepRun(run: ReviewRun, e: RunEvent): ReviewRun {
  if (e.type === 'decided') {
    // A second decision on one track would leave two ways back for one save.
    if (e.step.contentId in run.decided) return run
    return {
      ...run,
      decided: { ...run.decided, [e.step.contentId]: e.step.kind },
      history: [...run.history, e.step],
      notBack: undefined,
      // A slow Accept can answer after the DJ moved on: waiting then would skip, unanswered, the
      // track they are looking at.
      advancing: e.stay !== true && run.queue[run.at]?.contentId === e.step.contentId,
    }
  }
  if (e.type === 'advance')
    return run.advancing ? { ...run, at: atOf(run, run.at + 1), advancing: false } : run
  if (e.type === 'step') return { ...run, at: atOf(run, run.at + e.dir), advancing: false }
  if (e.type === 'undoing') return { ...run, notBack: undefined }
  if (e.type === 'notBack') return { ...run, notBack: e.why }
  const { [e.contentId]: _, ...decided } = run.decided
  const last = run.history.findLastIndex((s) => s.contentId === e.contentId)
  const at = run.queue.findIndex((i) => i.contentId === e.contentId)
  return {
    ...run,
    at: at === -1 ? run.at : at,
    decided,
    history: last === -1 ? run.history : run.history.filter((_, i) => i !== last),
    advancing: false,
  }
}

export function runSummary(run: ReviewRun): {
  reviewed: number
  accepted: number
  left: number
  notReviewed: number
} {
  const kinds = Object.values(run.decided)
  const accepted = kinds.filter((k) => k === 'accepted').length
  return {
    reviewed: kinds.length,
    accepted,
    left: kinds.length - accepted,
    notReviewed: run.queue.length - kinds.length,
  }
}

export type RunKey = 'accept' | 'leave' | 'next' | 'prev' | 'undo' | 'advance' | 'swallow' | null

const MODIFIERS = new Set(['Meta', 'Control', 'Shift', 'Alt'])
// Left to the list, each would move the selection, and the editor with it, off the queue.
const LIST_KEYS = new Set(['ArrowUp', 'ArrowDown', 'j', 'k', 'Home', 'End', 'PageUp', 'PageDown'])

export function runKeyOf(
  e: {
    key: string
    metaKey: boolean
    ctrlKey: boolean
    altKey: boolean
    shiftKey: boolean
    repeat?: boolean
  },
  at: { typing: boolean; advancing: boolean },
): RunKey {
  if (at.typing || MODIFIERS.has(e.key)) return null
  const command = e.metaKey || e.ctrlKey
  if (command && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') return 'undo'
  // Esc closes the maximized editor, and that ends the run.
  if (e.key === 'Escape' || command) return null
  // A held key repeats its keydown, and each repeat would decide or skip the next track unseen.
  if (at.advancing) return e.repeat ? 'swallow' : 'advance'
  if (LIST_KEYS.has(e.key)) return 'swallow'
  if (e.altKey) return null
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft')
    return e.shiftKey ? null : e.key === 'ArrowRight' ? 'next' : 'prev'
  const key = e.key.toLowerCase()
  if (key !== 'a' && key !== 'd') return null
  return e.repeat ? 'swallow' : key === 'a' ? 'accept' : 'leave'
}

// What to draw on arrival. The kept proposal holds only on the grid it was fitted on and with no
// draft over it; otherwise it is worked out as Cuadrar would, and judged the same.
export function proposalToJudge(
  item: ReviewItem,
  at: { gridFingerprint: string; onProgramGrid: boolean },
): GridProposal | 'compute' | null {
  const { state } = item.entry
  if (state.kind !== 'aside' || !mayPropose(state.reason)) return null
  const kept = proposalOf(item.entry)
  return kept && kept.on === at.gridFingerprint && at.onProgramGrid ? kept : 'compute'
}

// Where a track under review opens. With a proposal, the bar where it moves the program's grid
// the most: a split moves only some stretches, and one that already sits on the beats shows no
// difference to judge. A bar with kicks heard is taken over it while it moves the grid at least
// half as much, as the ear needs kicks to judge by. Otherwise, or with every bar moved alike,
// the bar of the first kicks the reading heard; kicks before the first bar open on the first
// beat. Nothing heard and no proposal leaves the wave where it was.
export function judgingPointMs(
  windows: GridAudit['windows'],
  beats: readonly { ms: number; beat: number }[],
  proposed: readonly { ms: number }[] = [],
): number | null {
  if (beats.length === 0) return null
  const moved = mostMovedBars(windows, beats, proposed)
  if (moved) return moved
  if (windows.length === 0) return null
  const first = Math.min(...windows.map((w) => w.ms))
  const bar = beats.findLast((b) => b.beat === 1 && b.ms <= first)
  return bar?.ms ?? beats[0].ms
}

function mostMovedBars(
  windows: GridAudit['windows'],
  beats: readonly { ms: number; beat: number }[],
  proposed: readonly { ms: number }[],
): number | null {
  if (proposed.length === 0) return null
  const bars: { ms: number; moved: number; heard: boolean }[] = []
  let near = 0
  for (const b of beats) {
    while (
      near + 1 < proposed.length &&
      Math.abs(proposed[near + 1].ms - b.ms) <= Math.abs(proposed[near].ms - b.ms)
    )
      near++
    const moved = Math.abs(proposed[near].ms - b.ms)
    const last = bars.at(-1)
    if (b.beat === 1 || !last) bars.push({ ms: b.ms, moved, heard: false })
    else last.moved = Math.max(last.moved, moved)
  }
  for (const [i, bar] of bars.entries()) {
    const end = bars[i + 1]?.ms ?? Number.POSITIVE_INFINITY
    bar.heard = windows.some((w) => w.ms >= bar.ms && w.ms < end)
  }
  const most = (of: typeof bars) =>
    of.reduce<(typeof bars)[number] | null>(
      (m, b) => (m === null || b.moved > m.moved ? b : m),
      null,
    )
  const top = most(bars)
  const least = Math.min(...bars.map((b) => b.moved))
  if (!top || top.moved - least < 1) return null
  const heard = most(bars.filter((b) => b.heard))
  return heard && heard.moved >= top.moved / 2 ? heard.ms : top.ms
}

export function runSelectStep(
  contentId: string,
  view: { contentOf: ReadonlyMap<string, string> | undefined; visible: readonly string[] },
): { do: 'select'; id: string } | { do: 'show' } | { do: 'give-up' } {
  for (const [id, of] of view.contentOf ?? []) {
    if (of !== contentId) continue
    return view.visible.includes(id) ? { do: 'select', id } : { do: 'show' }
  }
  return { do: 'give-up' }
}

// A row of To review closed under the run would unmount the editor of the track on screen.
export function openDuringRun(
  selected: ReadonlySet<string>,
  run: ReviewRun | null,
): ReadonlySet<string> {
  return run ? new Set([...selected, ...run.queue.map((i) => i.path.normalize('NFC'))]) : selected
}

// Kept here and not in a component: a save through the program's queue mounts the editor anew
// in the middle of an Accept, and the decision must outlive it.
let current: ReviewRun | null = null
let lastId = 0
const listeners = new Set<() => void>()

function tell(next: ReviewRun | null): void {
  current = next
  for (const listener of listeners) listener()
}

export function startReviewRun(queue: ReviewItem[]): void {
  lastId++
  tell({ id: lastId, queue, at: 0, decided: {}, history: [], advancing: false })
}

export function dispatchRun(e: RunEvent): void {
  if (current) tell(stepRun(current, e))
}

export function endReviewRun(): void {
  if (current) tell(null)
}

export const reviewRunNow = (): ReviewRun | null => current

// The Accepts saving, by run and track: the save mounts the editor anew before it answers, and
// the editor mounted anew still shows it saving, with no state of its own in between.
let saving: ReadonlySet<string> = new Set()

export function keepRunSaving(key: string, on: boolean): void {
  if (saving.has(key) === on) return
  saving = on ? new Set([...saving, key]) : new Set([...saving].filter((k) => k !== key))
  for (const listener of listeners) listener()
}

// The detail opens on the sketch's 4 bars: at the editor's 16 the program's grid and the
// proposal sat under 2 px apart. A zoom the DJ picks holds for the rest of the run, and the
// editor's own is left as it was.
export const RUN_ZOOM_BARS = 4
let runZoom: { run: number; bars: number } | null = null

export const runZoomOf = (run: number): number =>
  runZoom?.run === run ? runZoom.bars : RUN_ZOOM_BARS

export function keepRunZoom(run: number, bars: number): void {
  runZoom = { run, bars }
}

export const runSavingNow = (key: string | null): boolean => key !== null && saving.has(key)

export function useRunSaving(key: string | null): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => runSavingNow(key),
  )
}

export function useReviewRun(): ReviewRun | null {
  return useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, reviewRunNow)
}

// The content ids of the queue name other tracks in the next collection.
onCueSessionReset(endReviewRun)
