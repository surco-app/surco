import type { DraftSnapshot } from '../../../shared/cueDraft'
import { nextStepAt, takeActionUndo, topActionAt } from './actionUndo'
import { autoSavedAt } from './autoSavedGrid'
import { markOfStep } from './cueStepMarks'

// ⌘Z in the cue editor of one track. The editor mounts anew on a save, a refusal or full screen,
// so what outlives it is here.
export interface CueUndo {
  contentId: string
  // Nothing done before this comes back from the editor: it could be a track the DJ removed
  // long ago.
  openedAt: number
  past: DraftSnapshot[]
  // Of the editor on screen, while there is one: a press that had to wait may find another.
  back?: () => void | Promise<void>
  forward?: (at: number) => void | Promise<void>
}

export const openCueUndo = (contentId: string): CueUndo => ({
  contentId,
  openedAt: nextStepAt(),
  past: [],
})

// The draft's steps are newer than the save Auto made, so they are undone first.
export const autoSaveIsLast = (cues: CueUndo): boolean =>
  autoSavedAt(cues.contentId) !== undefined && cues.past.length === 0

// Takes back the DJ's last step by the time they pressed: a cue step, the save Auto made, or
// something else done since the editor opened.
export function undoLastStep(cues: CueUndo, pressedAt: number): void | Promise<void> {
  const saved = autoSavedAt(cues.contentId)
  const steps = [...(saved === undefined ? [] : [saved]), ...cues.past.map(markOfStep)]
  const cueAt = steps.findLast((at) => at < pressedAt)
  const actionAt = topActionAt(cues.openedAt, pressedAt)
  if (actionAt !== undefined && actionAt > (cueAt ?? 0))
    return takeActionUndo(cues.openedAt, pressedAt)?.()
  // The draft only goes back from its newest step, and one taken since the press is not for it.
  if (cueAt !== undefined && cueAt === steps.at(-1)) return cues.back?.()
}
