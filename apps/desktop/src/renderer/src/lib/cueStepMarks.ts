import type { DraftSnapshot } from '../../../shared/cueDraft'
import { stepElsewhereAt } from './actionUndo'

// When each step of a cue draft was taken, or undone for those a redo brings back, on the clock of
// actionUndo, so ⌘Z can tell a cue step from a Reviewed pressed before or after it. Kept by the step
// itself: a save empties the draft and a refusal brings it back with its steps, which are as old
// then as they were before.
const marks = new WeakMap<DraftSnapshot, number>()

export function markNewSteps(steps: DraftSnapshot[]): void {
  for (const step of steps) if (!marks.has(step)) marks.set(step, stepElsewhereAt())
}

export function markStep(step: DraftSnapshot, at: number): void {
  marks.set(step, at)
}

export const markOfStep = (step: DraftSnapshot): number => marks.get(step) ?? 0

// The same step, written anew over what the program holds now.
export function sameStep(from: DraftSnapshot, to: DraftSnapshot): DraftSnapshot {
  const at = marks.get(from)
  if (at !== undefined) marks.set(to, at)
  return to
}
