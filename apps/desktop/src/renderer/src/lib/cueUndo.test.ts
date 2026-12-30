import { afterEach, describe, expect, it, vi } from 'vitest'
import { type DraftSnapshot, startDraft } from '../../../shared/cueDraft'
import { clearActionUndo, nextStepAt, pushActionUndo, queueUndo } from './actionUndo'
import { forgetAutoSavedGrid, keepAutoSavedGrid } from './autoSavedGrid'
import { markNewSteps, markOfStep } from './cueStepMarks'
import { openCueUndo, redoLastStep, showDraftSteps, type TagUndo, undoLastStep } from './cueUndo'
import { dispatchRun, endReviewRun, startReviewRun } from './reviewRun'

afterEach(clearActionUndo)
afterEach(endReviewRun)
afterEach(() => forgetAutoSavedGrid())

const cueStep = (): DraftSnapshot => {
  const step = { ...startDraft([], 'mine'), grid: null }
  markNewSteps([step])
  return step
}
const opened = () =>
  Object.assign(openCueUndo('103'), { back: vi.fn(), forward: vi.fn(), unsave: vi.fn() })
const tagsThat = (undo: TagUndo['undo'] = () => false) => ({
  undo: vi.fn(undo),
  redo: vi.fn<TagUndo['redo']>(() => false),
})

describe('⌘Z in the cue editor over the tags', () => {
  // The step was there when the DJ pressed, and what they typed since took its place: the cue
  // under it is not what they asked for.
  it('takes nothing older in place of a tag edit written over since the press', () => {
    const cues = opened()
    cues.past = [cueStep()]
    undoLastStep(
      cues,
      nextStepAt(),
      tagsThat(() => true),
    )
    expect(cues.back).not.toHaveBeenCalled()
  })

  it('goes on to the cue under it when no tag edit changes anything', () => {
    const cues = opened()
    cues.past = [cueStep()]
    const tags = tagsThat()
    const pressedAt = nextStepAt()
    undoLastStep(cues, pressedAt, tags)
    expect(cues.back).toHaveBeenCalledOnce()
  })

  it('asks for no tag edit older than the last cue, the last action or the opening', () => {
    const cues = opened()
    const tags = tagsThat()
    const floors = () => tags.undo.mock.calls.map(([floor]) => floor)
    undoLastStep(cues, nextStepAt(), tags)
    const step = cueStep()
    cues.past = [step]
    const afterCue = nextStepAt()
    undoLastStep(cues, afterCue, tags)
    const { at } = pushActionUndo({ undo: vi.fn() })
    undoLastStep(cues, nextStepAt(), tags)
    expect(floors()).toEqual([cues.openedAt, afterCue - 1, at])
  })

  // The files of a side are still moving: the next press waits for them.
  it('hands over an undo that goes on by itself, for the next press to wait for it', () => {
    const moving = Promise.resolve()
    expect(
      undoLastStep(
        opened(),
        nextStepAt(),
        tagsThat(() => moving),
      ),
    ).toBe(moving)
  })

  it('goes on with ⇧⌘Z to the cue under it when no tag edit changes anything', () => {
    const cues = opened()
    cues.future = [cueStep()]
    redoLastStep(cues, nextStepAt(), tagsThat())
    expect(cues.forward).toHaveBeenCalledOnce()
  })
})

describe('⌘Z in the cue editor over the grid Auto saved', () => {
  const SAVED = {
    contentId: '103',
    path: '/m/g.wav',
    label: 'Gowan',
    flowId: 'mine',
    grid: { bpm: 120, anchorMs: 0 },
    cues: [],
    left: { grid: { bpm: 120, anchorMs: 0 }, cues: [] },
  }
  // A Reviewed, then the grid Auto laid, and two ⌘Z waiting while it leaves the draft for the
  // program: one is for the grid and the other for the Reviewed, whatever the program answers.
  const twoWaiting = () => {
    const reviewed = vi.fn()
    const cues = opened()
    pushActionUndo({ undo: reviewed })
    const laid = cueStep()
    showDraftSteps(cues, [laid], [])
    queueUndo(() => new Promise(() => {}))
    const presses = [nextStepAt(), nextStepAt()]
    showDraftSteps(cues, [], [])
    return { cues, laid, reviewed, presses }
  }

  it('counts it once when the program takes it, so the second of two presses goes on', () => {
    const { cues, laid, reviewed, presses } = twoWaiting()
    keepAutoSavedGrid(SAVED, markOfStep(laid))
    undoLastStep(cues, presses[0])
    expect(cues.unsave).toHaveBeenCalledOnce()
    expect(reviewed).not.toHaveBeenCalled()
    forgetAutoSavedGrid()
    undoLastStep(cues, presses[1])
    expect(reviewed).toHaveBeenCalledOnce()
  })

  it('takes the step back when the program turns it down and it returns to the draft', () => {
    const { cues, laid, reviewed, presses } = twoWaiting()
    showDraftSteps(cues, [laid], [])
    undoLastStep(cues, presses[0])
    expect(cues.back).toHaveBeenCalledOnce()
    showDraftSteps(cues, [], [cueStep()])
    undoLastStep(cues, presses[1])
    expect(reviewed).toHaveBeenCalledOnce()
  })

  // The program took the grid before the editor was drawn on it: going back in the draft alone
  // would leave the grid in the program.
  it('takes back the save while the editor still draws the step it saved', () => {
    const cues = opened()
    const laid = cueStep()
    cues.past = [laid]
    keepAutoSavedGrid(SAVED, markOfStep(laid))
    undoLastStep(cues, nextStepAt())
    expect(cues.unsave).toHaveBeenCalledOnce()
    expect(cues.back).not.toHaveBeenCalled()
  })
})

describe('⌘Z in the cue editor over the decisions of a quick review', () => {
  const decide = (contentId: string, at: number) =>
    dispatchRun({ type: 'decided', step: { at, contentId, kind: 'left' }, stay: true })

  // A slow Accept is told after a decision made later on the next track.
  it('leaves everything as it is when a newer decision was made since the press', () => {
    startReviewRun([])
    const undoDecision = vi.fn(async () => {})
    decide('101', nextStepAt())
    const pressedAt = nextStepAt()
    decide('102', nextStepAt())
    undoLastStep(opened(), pressedAt, undefined, undoDecision)
    expect(undoDecision).not.toHaveBeenCalled()
    undoLastStep(opened(), nextStepAt(), undefined, undoDecision)
    expect(undoDecision).toHaveBeenCalledOnce()
  })

  it('leaves the decisions alone out of the review, with the editor back in its place', () => {
    startReviewRun([])
    decide('101', nextStepAt())
    const cues = opened()
    cues.past = [cueStep()]
    undoLastStep(cues, nextStepAt())
    expect(cues.back).toHaveBeenCalledOnce()
  })

  it('goes back no further than the opening for what was done before any decision', () => {
    startReviewRun([])
    const before = vi.fn()
    pushActionUndo({ undo: before })
    const undoDecision = vi.fn(async () => {})
    undoLastStep(opened(), nextStepAt(), undefined, undoDecision)
    undoLastStep(null, nextStepAt(), undefined, undoDecision)
    decide('101', nextStepAt())
    undoLastStep(opened(), nextStepAt(), undefined, undoDecision)
    expect(undoDecision).toHaveBeenCalledOnce()
    expect(before).not.toHaveBeenCalled()
  })
})
