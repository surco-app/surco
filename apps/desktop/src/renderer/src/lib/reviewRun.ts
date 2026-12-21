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

// before is the way back from the grid an Accept saved.
export interface ReviewStep {
  contentId: string
  kind: ReviewDecision
  before?: GridBefore
}

export interface ReviewRun {
  id: number
  queue: ReviewItem[]
  // queue.length is the end of the run, with its summary.
  at: number
  decided: Record<string, ReviewDecision>
  history: ReviewStep[]
  advancing: boolean
}

export type RunEvent =
  | { type: 'decided'; step: ReviewStep }
  | { type: 'advance' }
  | { type: 'step'; dir: 1 | -1 }
  | { type: 'undone'; contentId: string }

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
      advancing: true,
    }
  }
  if (e.type === 'advance')
    return run.advancing ? { ...run, at: atOf(run, run.at + 1), advancing: false } : run
  if (e.type === 'step') return { ...run, at: atOf(run, run.at + e.dir), advancing: false }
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
  e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean },
  at: { typing: boolean; draftSteps: number; advancing: boolean },
): RunKey {
  if (at.typing || MODIFIERS.has(e.key)) return null
  const command = e.metaKey || e.ctrlKey
  // While the draft has steps, ⌘Z is the editor's: the DJ is undoing their own edit.
  if (command && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z')
    return at.draftSteps === 0 ? 'undo' : null
  // Esc closes the maximized editor, and that ends the run.
  if (e.key === 'Escape' || command) return null
  if (at.advancing) return 'advance'
  if (LIST_KEYS.has(e.key)) return 'swallow'
  if (e.altKey) return null
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft')
    return e.shiftKey ? null : e.key === 'ArrowRight' ? 'next' : 'prev'
  const key = e.key.toLowerCase()
  return key === 'a' ? 'accept' : key === 'd' ? 'leave' : null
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

// Where a track under review opens: the bar of the first kicks the reading of its grid heard,
// where the program's grid and the proposal can be told apart by ear and by eye. Kicks before
// the first bar open on the first beat. Nothing heard leaves the wave where it was.
export function judgingPointMs(
  windows: GridAudit['windows'],
  beats: readonly { ms: number; beat: number }[],
): number | null {
  if (windows.length === 0 || beats.length === 0) return null
  const first = Math.min(...windows.map((w) => w.ms))
  const bar = beats.findLast((b) => b.beat === 1 && b.ms <= first)
  return bar?.ms ?? beats[0].ms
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
