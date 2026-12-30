import type { DraftSnapshot } from '../../../shared/cueDraft'
import { nextStepAt, takeActionUndo, topActionAt } from './actionUndo'
import { autoSavedAt, autoSaveUndoneAt, unansweredAutoSave } from './autoSavedGrid'
import { markOfStep } from './cueStepMarks'

// ⌘Z in the cue editor of one track. The editor mounts anew on a save, a refusal or full screen,
// so what outlives it is here.
export interface CueUndo {
  contentId: string
  // Nothing done before this comes back from the editor: it could be a track the DJ removed
  // long ago.
  openedAt: number
  past: DraftSnapshot[]
  future: DraftSnapshot[]
  // Of the editor on screen, while there is one: a press that had to wait may find another.
  back?: () => void
  unsave?: () => Promise<void>
  forward?: (at: number) => void | Promise<void>
}

// The steps over tags, which App keeps. Each call says whether it took the press: with nothing to
// change above the floor the press goes on to the step under them.
export interface TagUndo {
  undo: (floor: number, pressedAt: number) => boolean | Promise<void>
  redo: (at: number, floor: number) => boolean
}

export const openCueUndo = (contentId: string): CueUndo => ({
  contentId,
  openedAt: nextStepAt(),
  past: [],
  future: [],
})

// The draft's steps are newer than the save Auto made, so they are undone first.
export const autoSaveIsLast = (cues: CueUndo): boolean =>
  autoSavedAt(cues.contentId) !== undefined && cues.past.length === 0

// The save is made again only over a draft with no step since.
export const autoSaveIsNext = (cues: CueUndo): boolean =>
  autoSaveUndoneAt(cues.contentId) !== undefined && cues.past.length === 0

// Takes back the DJ's last step by the time they pressed: a cue step, the save Auto made, or
// a tag edit or something else done since the editor opened.
export function undoLastStep(
  cues: CueUndo,
  pressedAt: number,
  tags?: TagUndo,
): void | Promise<void> {
  const saved = autoSavedAt(cues.contentId)
  const sent = unansweredAutoSave(cues.contentId)
  const steps = [saved, ...cues.past.map(markOfStep), sent?.at]
    .filter((at) => at !== undefined)
    .sort((a, b) => a - b)
  const cueAt = steps.findLast((at) => at < pressedAt)
  const actionAt = topActionAt(cues.openedAt, pressedAt)
  const floor = Math.max(cues.openedAt, cueAt ?? 0, actionAt ?? 0)
  const spent = tags?.undo(floor, pressedAt)
  if (spent) return spent === true ? undefined : spent
  if (actionAt !== undefined && actionAt > (cueAt ?? 0))
    return takeActionUndo(cues.openedAt, pressedAt)?.()
  // The draft only goes back from its newest step, and one taken since the press is not for it.
  if (cueAt === undefined || cueAt !== steps.at(-1)) return
  // Whether there is a save to take back or a step on screen is not known until the program
  // answers. Any undo after this one waits too, no longer than it would for the save it takes back.
  if (cueAt === sent?.at) {
    const again = () => undoLastStep(cues, pressedAt, tags)
    return sent.answered.then(again, again)
  }
  // The editor may still draw the step it saved, which has the mark of the save.
  if (cueAt === saved) return cues.unsave?.()
  cues.back?.()
}

// Brings back what was undone last, a cue step, Auto's save or a tag edit, as taken when the DJ
// pressed. A tag edit undone before the editor opened stays as it is.
export function redoLastStep(cues: CueUndo, at: number, tags?: TagUndo): void | Promise<void> {
  const next = cues.future.at(-1)
  const cueAt = autoSaveIsNext(cues) ? autoSaveUndoneAt(cues.contentId) : next && markOfStep(next)
  if (tags?.redo(at, Math.max(cues.openedAt, cueAt ?? 0))) return
  return cues.forward?.(at)
}
