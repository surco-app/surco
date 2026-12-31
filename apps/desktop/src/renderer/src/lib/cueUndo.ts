import type { DraftSnapshot } from '../../../shared/cueDraft'
import { nextStepAt, takeActionUndo, topActionAt } from './actionUndo'
import { withinAnswerLimit } from './answerLimit'
import { autoSavedAt, autoSaveUndoneAt } from './autoSavedGrid'
import { markOfStep } from './cueStepMarks'
import { reviewRunNow } from './reviewRun'
import { unansweredSave } from './unansweredSaves'

// ⌘Z in the cue editor of one track. The editor mounts anew on a save, a refusal or full screen,
// so what outlives it is here.
export interface CueUndo {
  contentId: string
  // Nothing done before this comes back from the editor: it could be a track the DJ removed
  // long ago.
  openedAt: number
  past: DraftSnapshot[]
  future: DraftSnapshot[]
  // Steps that a save or a discard took out of the draft, by when they were taken, and when they
  // went: a ⌘Z pressed in between may still be waiting its turn for one.
  gone: Map<number, number>
  // Of the editor on screen, while there is one: a press that had to wait may find another.
  back?: () => void
  unsave?: () => Promise<void>
  forward?: (at: number) => void | Promise<void>
}

// The steps over tags, which App keeps. Each call says whether it took the press: with nothing to
// change above the floor the press goes on to the step under them.
export interface TagUndo {
  undo: (floor: number, pressedAt: number) => boolean | Promise<void>
  redo: (at: number, floor: number) => boolean | Promise<void>
  // A press was spent waiting for the answer to a save, and nothing went back.
  unanswered: () => void
}

export const openCueUndo = (contentId: string): CueUndo => ({
  contentId,
  openedAt: nextStepAt(),
  past: [],
  future: [],
  gone: new Map(),
})

// The draft the editor holds now. An undo leaves its step to be redone, and the rest just go.
export function showDraftSteps(
  cues: CueUndo,
  past: DraftSnapshot[],
  future: DraftSnapshot[],
): void {
  if (future.length <= cues.future.length) {
    const held = new Set(past.map(markOfStep))
    const left = nextStepAt()
    for (const at of cues.past.map(markOfStep)) if (!held.has(at)) cues.gone.set(at, left)
  }
  cues.past = past
  cues.future = future
}

// The draft's steps are newer than the save Auto made, so they are undone first.
export const autoSaveIsLast = (cues: CueUndo): boolean =>
  autoSavedAt(cues.contentId) !== undefined && cues.past.length === 0

// The save is made again only over a draft with no step since.
export const autoSaveIsNext = (cues: CueUndo): boolean =>
  autoSaveUndoneAt(cues.contentId) !== undefined && cues.past.length === 0

const newest = (steps: number[]): number => Math.max(0, ...steps)

// Takes back the DJ's last step by the time they pressed: a cue step, the save Auto made, a tag
// edit or something else done since the editor opened, or a decision of the quick review, which
// undoDecision takes back. With no cues the next track of the review has yet to arrive.
// only: the step a press waited to know about, and the one it is for.
export function undoLastStep(
  cues: CueUndo | null,
  pressedAt: number,
  tags?: TagUndo,
  undoDecision?: () => Promise<void>,
  only?: number,
): void | Promise<void> {
  const by = (steps: number[]) => newest(steps.filter((at) => at < pressedAt))
  const run = undoDecision ? reviewRunNow() : null
  const saved = cues ? autoSavedAt(cues.contentId) : undefined
  const cueSteps = [...(saved === undefined ? [] : [saved]), ...(cues?.past.map(markOfStep) ?? [])]
  const gone = [...(cues?.gone ?? [])].flatMap(([at, left]) => (pressedAt < left ? [at] : []))
  const cueAt = by([...cueSteps, ...gone])
  const decisions = run?.history.map(({ at }) => at) ?? []
  const decidedAt = by(decisions)
  const sent = [cues?.contentId ?? [], run?.queue.map((item) => item.contentId) ?? []]
    .flat()
    .flatMap((contentId) => unansweredSave(contentId) ?? [])
    .filter(({ at }) => at < pressedAt)
    .toSorted((a, b) => a.at - b.at)
    .at(-1)
  const last = Math.max(cueAt, decidedAt, sent?.at ?? 0)
  if (only !== undefined && last !== only) return
  // A decision made on the track before is reached from this one, and so is what was done since.
  const openedAt = cues?.openedAt ?? pressedAt
  const lastOfRun = run ? Math.max(decidedAt, sent?.at ?? 0) : 0
  const reach = lastOfRun > 0 ? Math.min(openedAt, lastOfRun) : openedAt
  const actionAt = topActionAt(reach, pressedAt) ?? 0
  const spent = tags?.undo(Math.max(reach, last, actionAt), pressedAt)
  if (spent) return spent === true ? undefined : spent
  if (actionAt > last) return takeActionUndo(reach, pressedAt)?.()
  // Whether there is a save to take back or a step on screen is not known until the program
  // answers. Any undo after this one waits too, so the wait has a limit, and the press is spent when
  // it runs out: acting later would take back a step while the DJ is on to something else.
  if (sent && last === sent.at) {
    if (sent.ranOut) return tags?.unanswered()
    const again = () => undoLastStep(cues, pressedAt, tags, undoDecision, last)
    return withinAnswerLimit(sent.answered.catch(() => {})).then(again, () => {
      sent.ranOut = true
      tags?.unanswered()
    })
  }
  cues?.gone.delete(last)
  // Each kind goes back from its newest step only, and one taken since the press is not for it.
  // A press for a step that is gone does nothing: what is under it is not what the DJ asked for.
  // The editor may still draw the step it saved, which has the mark of the save.
  if (last === 0) return
  if (last === decidedAt) return decidedAt === newest(decisions) ? undoDecision?.() : undefined
  if (last !== newest(cueSteps)) return
  if (last === saved) return cues?.unsave?.()
  cues?.back?.()
}

// Brings back what was undone last, a cue step, Auto's save or a tag edit, as taken when the DJ
// pressed. A tag edit undone before the editor opened stays as it is.
export function redoLastStep(cues: CueUndo, at: number, tags?: TagUndo): void | Promise<void> {
  const next = cues.future.at(-1)
  const cueAt = autoSaveIsNext(cues) ? autoSaveUndoneAt(cues.contentId) : next && markOfStep(next)
  const redone = tags?.redo(at, Math.max(cues.openedAt, cueAt ?? 0))
  if (redone) return redone === true ? undefined : redone
  return cues.forward?.(at)
}
