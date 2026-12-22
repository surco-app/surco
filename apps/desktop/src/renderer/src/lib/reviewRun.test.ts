// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { GridAside, GridProposal, GridReviewEntry } from '../../../shared/gridReview'
import { resetCueSession } from './cueSession'
import {
  ADVANCE_MS,
  dispatchRun,
  endReviewRun,
  judgingPointMs,
  openDuringRun,
  proposalToJudge,
  type ReviewDecision,
  type ReviewItem,
  type ReviewRun,
  reviewQueueOf,
  reviewRunNow,
  runKeyOf,
  runSelectStep,
  runSummary,
  startReviewRun,
  stepRun,
  useReviewRun,
} from './reviewRun'

const G = { bpm: 128, anchorMs: 12 }

const entryOf = (contentId: string, state: GridReviewEntry['state']): GridReviewEntry => ({
  collection: '/db/master.db',
  contentId,
  path: `/m/${contentId}.mp3`,
  label: `Track ${contentId}`,
  at: 1,
  state,
})

const aside = (contentId: string, reason: GridAside = { kind: 'split' }) =>
  entryOf(contentId, { kind: 'aside', reason })

const adjusted = (contentId: string) =>
  entryOf(contentId, {
    kind: 'adjusted',
    beforeMs: 30,
    afterMs: 2,
    zones: 1,
    was: { grid: G, cues: [], flowId: 'f' },
    left: { grid: G, cues: [] },
  })

const itemWith = (reason: GridAside, proposed?: GridProposal): ReviewItem => {
  const entry = entryOf(
    '1',
    proposed ? { kind: 'aside', reason, proposed } : { kind: 'aside', reason },
  )
  return { contentId: '1', label: entry.label, path: entry.path, entry }
}

const run = (ids: string[], { paths }: { paths?: string[] } = {}): ReviewRun => ({
  id: 1,
  queue: ids.map((id, i) => {
    const entry = aside(id)
    return { contentId: id, label: entry.label, path: paths?.[i] ?? entry.path, entry }
  }),
  at: 0,
  decided: {},
  history: [],
  advancing: false,
})

const decide = (r: ReviewRun, contentId: string, kind: ReviewDecision): ReviewRun =>
  stepRun(stepRun(r, { type: 'decided', step: { contentId, kind } }), { type: 'advance' })

const k = (
  key: string,
  mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {},
) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods })

afterEach(endReviewRun)

// The detail wave opened at 0:00, half of it empty and the proposal over the intro, where no
// kick tells whether a grid is right.
describe('judgingPointMs', () => {
  const beats = Array.from({ length: 64 }, (_, i) => ({ ms: 1000 + i * 500, beat: (i % 4) + 1 }))

  it('opens on the bar of the first kicks heard', () => {
    expect(
      judgingPointMs(
        [
          { ms: 9200, offsetMs: 30 },
          { ms: 5700, offsetMs: 40 },
        ],
        beats,
      ),
    ).toBe(5000)
  })

  it('opens on the first beat when the kicks come before the first bar', () => {
    expect(judgingPointMs([{ ms: 1200, offsetMs: 30 }], beats.slice(1))).toBe(1500)
  })

  // A «split» track: the first stretch already sits on the program's grid and only the second
  // one moves. Opened on the first kicks, the difference was out of sight.
  const twoStretches = beats.map((b, i) => (i < 32 ? b : { ...b, ms: b.ms + 40 }))
  const everywhere = beats.map((b) => ({ ms: b.ms + 10, offsetMs: 0 }))

  it('opens on the bar where the proposal moves the program’s grid the most', () => {
    expect(judgingPointMs(everywhere, beats, twoStretches)).toBe(beats[32].ms)
  })

  it('prefers a bar with kicks heard where the proposal moves it as clearly', () => {
    const heardLate = [{ ms: beats[40].ms + 10, offsetMs: 0 }]
    expect(judgingPointMs(heardLate, beats, twoStretches)).toBe(beats[40].ms)
  })

  it('opens where the proposal moves it most even with no kicks heard there', () => {
    const heardEarly = [{ ms: beats[4].ms + 10, offsetMs: 0 }]
    expect(judgingPointMs(heardEarly, beats, twoStretches)).toBe(beats[32].ms)
  })

  it('opens on the first kicks when the proposal moves every bar alike', () => {
    const shifted = beats.map((b) => ({ ...b, ms: b.ms + 20 }))
    expect(judgingPointMs([{ ms: 5700, offsetMs: 40 }], beats, shifted)).toBe(5000)
  })

  it('leaves the wave where it was with no kicks heard or no grid', () => {
    expect(judgingPointMs([], beats)).toBeNull()
    expect(judgingPointMs([{ ms: 1200, offsetMs: 30 }], [])).toBeNull()
  })
})

describe('reviewQueueOf', () => {
  // An adjusted track has nothing to decide: in the queue it would cost the DJ a key for nothing.
  it('queues only the tracks set aside, in the order of the list', () => {
    const q = reviewQueueOf([aside('3'), adjusted('1'), aside('2')], ['1', '2', '3'])
    expect(q.map((i) => i.contentId)).toEqual(['2', '3'])
    expect(q[0]).toEqual({ contentId: '2', label: 'Track 2', path: '/m/2.mp3', entry: aside('2') })
  })

  it('leaves out a track set aside that is not in the list the review starts from', () => {
    expect(reviewQueueOf([aside('1'), aside('9')], ['1']).map((i) => i.contentId)).toEqual(['1'])
  })
})

describe('stepRun', () => {
  // The DJ sees «Cuadrada» or «Sin tocar» for a moment before the next track replaces it.
  it('moves on by itself only after a decision, and a key cuts the wait', () => {
    let r = run(['1', '2'])
    expect(stepRun(r, { type: 'advance' })).toBe(r)
    r = stepRun(r, { type: 'decided', step: { contentId: '1', kind: 'left' } })
    expect(r).toMatchObject({ at: 0, advancing: true, decided: { '1': 'left' } })
    expect(stepRun(r, { type: 'advance' })).toMatchObject({ at: 1, advancing: false })
  })

  // ⌘S is the DJ saving what they did by hand: the track counts as decided, and they stay on it
  // to go on looking, as the editor's ⌘S stays.
  it('counts a decision that stays on the track without moving on', () => {
    const r = stepRun(run(['1', '2']), {
      type: 'decided',
      step: { contentId: '1', kind: 'left' },
      stay: true,
    })
    expect(r).toMatchObject({ at: 0, advancing: false, decided: { '1': 'left' } })
    expect(r.history).toHaveLength(1)
  })

  // A second A on a track already accepted would put two ways back for one save in the history.
  it('takes no second decision on a track already decided', () => {
    const r = stepRun(run(['1', '2']), { type: 'decided', step: { contentId: '1', kind: 'left' } })
    expect(stepRun(r, { type: 'decided', step: { contentId: '1', kind: 'accepted' } })).toBe(r)
  })

  it('goes back to the track a decision is undone on, and forgets it', () => {
    let r = decide(decide(run(['1', '2', '3']), '1', 'accepted'), '2', 'left')
    expect(r.at).toBe(2)
    r = stepRun(r, { type: 'undone', contentId: '2' })
    expect(r).toMatchObject({ at: 1, decided: { '1': 'accepted' }, advancing: false })
    expect(r.decided).not.toHaveProperty('2')
    expect(r.history.map((s) => s.contentId)).toEqual(['1'])
  })

  it('ends past the last track and comes back to it with ←', () => {
    const end = stepRun(run(['1']), { type: 'step', dir: 1 })
    expect(end.at).toBe(1)
    expect(stepRun(end, { type: 'step', dir: 1 }).at).toBe(1)
    expect(stepRun(end, { type: 'step', dir: -1 }).at).toBe(0)
    expect(stepRun(run(['1']), { type: 'step', dir: -1 }).at).toBe(0)
  })

  // A slow Accept answered after the DJ moved on with →: waiting there would skip, unanswered,
  // the track they are looking at.
  it('counts a decision told once the DJ moved off its track, and stays where they are', () => {
    const r = stepRun(run(['1', '2', '3']), { type: 'step', dir: 1 })
    const told = stepRun(r, { type: 'decided', step: { contentId: '1', kind: 'accepted' } })
    expect(told).toMatchObject({ at: 1, advancing: false, decided: { '1': 'accepted' } })
    expect(stepRun(told, { type: 'advance' }).at).toBe(1)
  })

  it('stops the wait when the DJ moves by hand', () => {
    const r = stepRun(run(['1', '2', '3']), {
      type: 'decided',
      step: { contentId: '1', kind: 'left' },
    })
    expect(stepRun(r, { type: 'step', dir: 1 })).toMatchObject({ at: 1, advancing: false })
  })
})

describe('runSummary', () => {
  it('counts reviewed, squared, untouched and not reviewed', () => {
    expect(runSummary(decide(decide(run(['1', '2', '3']), '1', 'accepted'), '2', 'left'))).toEqual({
      reviewed: 2,
      accepted: 1,
      left: 1,
      notReviewed: 1,
    })
  })
})

describe('runKeyOf', () => {
  const at = { typing: false, draftSteps: 0, advancing: false }

  // An A typed into the BPM field would accept and save a grid the DJ was busy changing.
  it('takes A and D but never while typing, and swallows the list keys', () => {
    expect(runKeyOf(k('a'), at)).toBe('accept')
    expect(runKeyOf(k('D'), at)).toBe('leave')
    expect(runKeyOf(k('a'), { ...at, typing: true })).toBeNull()
    expect(runKeyOf(k('z', { metaKey: true }), { ...at, typing: true })).toBeNull()
    for (const key of ['ArrowUp', 'ArrowDown', 'j', 'k', 'Home', 'End', 'PageUp', 'PageDown'])
      expect(runKeyOf(k(key), at)).toBe('swallow')
    expect(runKeyOf(k('ArrowDown', { shiftKey: true }), at)).toBe('swallow')
  })

  // ⇧←/→ and ⌥←/→ still move along the track: the playhead has to move somehow.
  it('moves between tracks with bare ← and →, and leaves them to the editor with ⇧ or ⌥', () => {
    expect(runKeyOf(k('ArrowRight'), at)).toBe('next')
    expect(runKeyOf(k('ArrowLeft'), at)).toBe('prev')
    expect(runKeyOf(k('ArrowRight', { shiftKey: true }), at)).toBeNull()
    expect(runKeyOf(k('ArrowLeft', { altKey: true }), at)).toBeNull()
  })

  it('leaves ⌘ and ⌥ with a letter to the app and the menus', () => {
    expect(runKeyOf(k('a', { metaKey: true }), at)).toBeNull()
    expect(runKeyOf(k('d', { altKey: true }), at)).toBeNull()
    expect(runKeyOf(k('s', { metaKey: true }), at)).toBeNull()
  })

  it('undoes the editor first while the draft has steps, then the last decision', () => {
    expect(runKeyOf(k('z', { metaKey: true }), { ...at, draftSteps: 1 })).toBeNull()
    expect(runKeyOf(k('z', { metaKey: true }), at)).toBe('undo')
    expect(runKeyOf(k('z', { ctrlKey: true }), at)).toBe('undo')
    expect(runKeyOf(k('z', { metaKey: true, shiftKey: true }), at)).toBeNull()
  })

  it('moves on at once on any key while advancing, but ⌘Z and Esc keep their own', () => {
    const waiting = { ...at, advancing: true }
    expect(runKeyOf(k('x'), waiting)).toBe('advance')
    expect(runKeyOf(k('a'), waiting)).toBe('advance')
    expect(runKeyOf(k('z', { metaKey: true }), waiting)).toBe('undo')
    expect(runKeyOf(k('Escape'), waiting)).toBeNull()
    expect(runKeyOf(k('Escape'), at)).toBeNull()
  })

  // A held key repeats its keydown: each repeat would decide the next track, unseen.
  it('swallows the repeats of a held A or D, and of any key while moving on', () => {
    const held = (key: string) => ({ ...k(key), repeat: true })
    expect(runKeyOf(held('a'), at)).toBe('swallow')
    expect(runKeyOf(held('D'), at)).toBe('swallow')
    expect(runKeyOf(held('a'), { ...at, advancing: true })).toBe('swallow')
    expect(runKeyOf(held('x'), { ...at, advancing: true })).toBe('swallow')
    expect(runKeyOf({ ...k('a'), repeat: false }, at)).toBe('accept')
  })

  // ⌘ goes down before the Z: taken as a key, it would move on before the undo arrived.
  it('waits on a modifier pressed alone while advancing', () => {
    for (const key of ['Meta', 'Control', 'Shift', 'Alt'])
      expect(runKeyOf(k(key), { ...at, advancing: true })).toBeNull()
  })
})

describe('proposalToJudge', () => {
  // The proposal was fitted on one grid of the program: on another, or over a draft, it is no
  // longer what Cuadrar would lay, and drawn it would lie.
  it('judges the kept proposal only on the grid it was fitted on, with no draft', () => {
    const P = { grid: G, heardBpm: 128, on: 'fp1' }
    const item = itemWith({ kind: 'split' }, P)
    expect(proposalToJudge(item, { gridFingerprint: 'fp1', onProgramGrid: true })).toEqual(P)
    expect(proposalToJudge(item, { gridFingerprint: 'fp2', onProgramGrid: true })).toBe('compute')
    expect(proposalToJudge(item, { gridFingerprint: 'fp1', onProgramGrid: false })).toBe('compute')
    const here = { gridFingerprint: 'fp1', onProgramGrid: true }
    expect(proposalToJudge(itemWith({ kind: 'cueJump', ms: 40 }), here)).toBeNull()
    expect(proposalToJudge(itemWith({ kind: 'unsaved' }), here)).toBe('compute')
    expect(proposalToJudge(itemWith({ kind: 'editor', beforeMs: 40 }), here)).toBe('compute')
  })

  // One key in a fast review would write over the lock the DJ put on the grid.
  it('proposes nothing for a locked grid, even with a proposal kept', () => {
    const item = itemWith({ kind: 'locked' }, { grid: G, heardBpm: 128, on: 'fp1' })
    expect(proposalToJudge(item, { gridFingerprint: 'fp1', onProgramGrid: true })).toBeNull()
  })
})

describe('openDuringRun', () => {
  it('keeps every row of the queue open in To review while the run lasts', () => {
    expect(
      [...openDuringRun(new Set(['/a']), run(['1', '2'], { paths: ['/b', '/c'] }))].sort(),
    ).toEqual(['/a', '/b', '/c'])
    expect(openDuringRun(new Set(['/a']), null)).toEqual(new Set(['/a']))
  })

  // To review keeps a row open by its path in NFC: an entry written in NFD would leave the list
  // under the run, and the editor of the track on screen with it.
  it('keeps open a queued row whose path was kept decomposed', () => {
    const decomposed = '/m/Café.wav'
    expect(openDuringRun(new Set(), run(['1'], { paths: [decomposed] }))).toEqual(
      new Set([decomposed.normalize('NFC')]),
    )
  })
})

describe('the run kept for the app', () => {
  it('starts each run anew, steps it, and ends it', () => {
    const { result } = renderHook(() => useReviewRun())
    expect(result.current).toBeNull()
    act(() => startReviewRun(run(['1', '2']).queue))
    const first = result.current?.id
    expect(result.current).toMatchObject({ at: 0, decided: {}, history: [], advancing: false })
    act(() => dispatchRun({ type: 'step', dir: 1 }))
    expect(reviewRunNow()?.at).toBe(1)
    expect(result.current?.at).toBe(1)
    act(() => startReviewRun(run(['3']).queue))
    expect(result.current?.id).not.toBe(first)
    expect(result.current?.at).toBe(0)
    act(() => endReviewRun())
    expect(result.current).toBeNull()
    act(() => dispatchRun({ type: 'step', dir: 1 }))
    expect(reviewRunNow()).toBeNull()
  })

  // The content ids of the queue name other tracks in the next collection.
  it('ends with the session of the collection', () => {
    startReviewRun(run(['1']).queue)
    resetCueSession()
    expect(reviewRunNow()).toBeNull()
  })

  it('waits the time the decision is shown for', () => {
    expect(ADVANCE_MS).toBe(600)
  })
})

describe('runSelectStep', () => {
  // The run moves the list's selection, and the editor follows it: a row hidden by the search
  // or the filter has to be shown first, and a track no longer listed ends the walk there.
  it('selects the row of the track, shows a hidden one first, and gives up on one not listed', () => {
    const contentOf = new Map([
      ['t1', '101'],
      ['t2', '102'],
    ])
    expect(runSelectStep('102', { contentOf, visible: ['t1', 't2'] })).toEqual({
      do: 'select',
      id: 't2',
    })
    expect(runSelectStep('102', { contentOf, visible: ['t1'] })).toEqual({ do: 'show' })
    expect(runSelectStep('109', { contentOf, visible: ['t1', 't2'] })).toEqual({ do: 'give-up' })
    expect(runSelectStep('101', { contentOf: undefined, visible: [] })).toEqual({ do: 'give-up' })
  })
})
