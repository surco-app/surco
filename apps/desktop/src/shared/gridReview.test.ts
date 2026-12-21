import { describe, expect, it } from 'vitest'
import { gridBeats } from './gridEdit'
import {
  type GridAside,
  type GridLeft,
  type GridReviewEntry,
  gridRefOf,
  gridReviewKey,
  isGridReviewEntry,
  mayPropose,
  proposalOf,
  readsAsLeft,
} from './gridReview'

const adjusted: GridReviewEntry = {
  collection: '/db/master.db',
  contentId: 'rb:1',
  path: '/m/a.flac',
  label: 'Artist - Title',
  at: 5,
  state: {
    kind: 'adjusted',
    beforeMs: 31,
    afterMs: 2,
    zones: 2,
    was: {
      grid: { bpm: 128, anchorMs: 40 },
      cues: [{ ms: 40, kind: 0, color: null }],
      flowId: 'flow-1',
    },
    left: {
      grid: { bpm: 128.02, anchorMs: 12, zones: [{ fromMs: 60000, bpm: 127.9, anchorMs: 60010 }] },
      cues: [{ ms: 12, kind: 0 }],
    },
  },
}

const aside = (reason: unknown, proposed?: unknown): unknown => ({
  collection: '',
  contentId: 'rb:2',
  path: '/m/b.flac',
  label: 'B',
  at: 6,
  state: proposed === undefined ? { kind: 'aside', reason } : { kind: 'aside', reason, proposed },
})

const REASONS: Record<GridAside['kind'], GridAside> = {
  tempo: { kind: 'tempo', heardBpm: 140, programBpm: 70 },
  cueJump: { kind: 'cueJump', ms: 900 },
  noBetter: { kind: 'noBetter', beforeMs: 30, afterMs: 28 },
  split: { kind: 'split' },
  editor: { kind: 'editor', beforeMs: 40 },
  gate: { kind: 'gate', key: 'someGate' },
  unsaved: { kind: 'unsaved' },
  locked: { kind: 'locked' },
  otherAudio: { kind: 'otherAudio' },
  shiftedAudio: { kind: 'shiftedAudio' },
}

describe('gridReviewKey', () => {
  // The same content id in two rekordbox databases is two tracks: one key for both would
  // hand one track the grid accepted for the other.
  it('tells apart the same content id in two collections, and gives both back', () => {
    const a = { collection: '/db/a/master.db', contentId: '12' }
    const b = { collection: '/db/b/master.db', contentId: '12' }
    expect(gridReviewKey(a)).not.toBe(gridReviewKey(b))
    expect(gridRefOf(gridReviewKey(a))).toEqual(a)
    expect(gridRefOf(gridReviewKey({ collection: '', contentId: 'serato:x' }))).toEqual({
      collection: '',
      contentId: 'serato:x',
    })
  })
})

describe('isGridReviewEntry', () => {
  it('takes an adjusted grid with the grid and cues to go back to, since Undo is built from them', () => {
    expect(isGridReviewEntry(adjusted)).toBe(true)
  })

  it('takes every reason a grid is set aside for, so none of them is dropped from the list', () => {
    expect(isGridReviewEntry(aside({ kind: 'tempo', heardBpm: 140, programBpm: 70 }))).toBe(true)
    expect(isGridReviewEntry(aside({ kind: 'cueJump', ms: 900 }))).toBe(true)
    expect(isGridReviewEntry(aside({ kind: 'noBetter', beforeMs: 30, afterMs: 28 }))).toBe(true)
    expect(isGridReviewEntry(aside({ kind: 'gate', key: 'someGate' }))).toBe(true)
    expect(isGridReviewEntry(aside({ kind: 'editor', beforeMs: 60 }))).toBe(true)
    expect(isGridReviewEntry(aside({ kind: 'editor', beforeMs: null }))).toBe(true)
  })

  // An entry read back with a figure nobody measured would show that figure in To review.
  it('refuses a track left for the editor with a distance that is no number', () => {
    expect(isGridReviewEntry(aside({ kind: 'editor', beforeMs: 'far' }))).toBe(false)
    expect(isGridReviewEntry(aside({ kind: 'editor' }))).toBe(false)
  })

  // A save rekordbox refused left the grid as it was, off the beats. Dropped by the store,
  // the track would be nowhere: not adjusted, and not in the list of grids to look at.
  it('takes a grid set aside because the program did not save it', () => {
    expect(isGridReviewEntry(aside({ kind: 'unsaved' }))).toBe(true)
  })

  // Dropped by the store, a grid the batch left because the DJ locked it would be told
  // nowhere, and the DJ would take it for adjusted with the rest.
  it('takes a grid set aside because the DJ locked it in the program', () => {
    expect(isGridReviewEntry(aside({ kind: 'locked' }))).toBe(true)
  })

  // Dropped by the store, a grid the batch left because it would cut it into stretches would
  // be told nowhere, and the DJ would never open it to decide on the split.
  it('takes a grid set aside because the adjustment would split it into stretches', () => {
    expect(isGridReviewEntry(aside({ kind: 'split' }))).toBe(true)
  })

  // Dropped by the store, a track whose program analysed another audio would leave To review
  // and the DJ would never learn it has to be analysed again.
  it('takes a grid set aside because the program analysed another audio', () => {
    expect(isGridReviewEntry(aside({ kind: 'otherAudio' }))).toBe(true)
  })

  // Dropped by the validator, a grid Surco saved would have no entry and no way back.
  it('takes an entry whose figures were not measured', () => {
    const { state } = adjusted
    expect(isGridReviewEntry({ ...adjusted, state: { ...state, beforeMs: null } })).toBe(true)
    expect(isGridReviewEntry(aside({ kind: 'noBetter', beforeMs: null, afterMs: null }))).toBe(true)
    expect(
      isGridReviewEntry({ ...adjusted, state: { ...state, beforeMs: Number.POSITIVE_INFINITY } }),
    ).toBe(false)
  })

  it('refuses an entry that names no track, since nothing could ever open or retire it', () => {
    expect(isGridReviewEntry({ ...adjusted, contentId: '' })).toBe(false)
    expect(isGridReviewEntry({ ...adjusted, collection: undefined })).toBe(false)
    expect(isGridReviewEntry({ ...adjusted, path: '' })).toBe(false)
    expect(isGridReviewEntry({ ...adjusted, label: 7 })).toBe(false)
    expect(isGridReviewEntry({ ...adjusted, at: Number.NaN })).toBe(false)
    expect(isGridReviewEntry(null)).toBe(false)
    expect(isGridReviewEntry('rb:1')).toBe(false)
  })

  it('refuses a way back that would write a broken grid or broken cues into the program', () => {
    const state = adjusted.state as Extract<GridReviewEntry['state'], { kind: 'adjusted' }>
    const withState = (over: object): unknown => ({ ...adjusted, state: { ...state, ...over } })
    expect(isGridReviewEntry(withState({ was: { ...state.was, grid: { bpm: '128' } } }))).toBe(
      false,
    )
    expect(isGridReviewEntry(withState({ was: { ...state.was, cues: [{ ms: 1 }] } }))).toBe(false)
    expect(isGridReviewEntry(withState({ was: { ...state.was, flowId: 3 } }))).toBe(false)
    expect(
      isGridReviewEntry(
        withState({ was: { ...state.was, cues: [{ ms: 1, kind: 0, color: 'red' }] } }),
      ),
    ).toBe(false)
    expect(
      isGridReviewEntry(
        withState({ left: { ...state.left, grid: { bpm: 128, anchorMs: 0, zones: [{}] } } }),
      ),
    ).toBe(false)
    expect(isGridReviewEntry(withState({ left: undefined }))).toBe(false)
    expect(isGridReviewEntry(withState({ zones: null }))).toBe(false)
  })

  it('refuses a state or a reason it does not know, so the list never draws an empty row', () => {
    expect(isGridReviewEntry({ ...adjusted, state: { kind: 'other' } })).toBe(false)
    expect(isGridReviewEntry(aside({ kind: 'bogus' }))).toBe(false)
    expect(isGridReviewEntry(aside({ kind: 'tempo', heardBpm: 140 }))).toBe(false)
    expect(isGridReviewEntry(aside({ kind: 'gate', key: '' }))).toBe(false)
    expect(isGridReviewEntry(aside(null))).toBe(false)
  })
})

// The quick review draws the kept proposal on arrival: one read wrong would draw a grid
// nobody fitted, and one that broke the entry would drop the track out of To review.
describe('proposalOf', () => {
  it('reads a proposal kept on a set-aside entry', () => {
    const e = aside(
      { kind: 'split' },
      { grid: { bpm: 128, anchorMs: 12 }, heardBpm: 128, on: 'fp1' },
    )
    expect(isGridReviewEntry(e)).toBe(true)
    expect(proposalOf(e as GridReviewEntry)).toEqual({
      grid: { bpm: 128, anchorMs: 12 },
      heardBpm: 128,
      on: 'fp1',
    })
  })

  it('keeps an entry whose proposal is malformed, and reads no proposal from it', () => {
    for (const proposed of [
      { grid: { bpm: 'x' } },
      { grid: { bpm: 128, anchorMs: 12 }, heardBpm: 'fast', on: 'fp1' },
      { grid: { bpm: 128, anchorMs: 12 }, heardBpm: 128, on: '' },
      null,
    ]) {
      const e = aside({ kind: 'editor', beforeMs: 40 }, proposed)
      expect(isGridReviewEntry(e)).toBe(true)
      expect(proposalOf(e as GridReviewEntry)).toBeNull()
    }
  })

  it('reads no proposal from an entry written before proposals, nor from an adjusted one', () => {
    expect(proposalOf(aside({ kind: 'split' }) as GridReviewEntry)).toBeNull()
    expect(proposalOf(adjusted)).toBeNull()
  })

  // Every other reason is one Cuadrar refuses, or one the DJ locked: a proposal there would
  // let one key write a grid the editor itself would not.
  it('proposes only for a split, a grid for the editor and a save the program did not take', () => {
    const proposing = Object.values(REASONS)
      .filter(mayPropose)
      .map((r) => r.kind)
    expect(proposing.sort()).toEqual(['editor', 'split', 'unsaved'])
  })
})

// Undo writes the old grid and cues over the track. It may only do so on a track that still
// holds what Surco saved: anything else there is the DJ's later work.
describe('readsAsLeft', () => {
  const left: GridLeft = {
    grid: {
      bpm: 128.02,
      anchorMs: 12.4,
      zones: [{ fromMs: 60000, bpm: 127.9, anchorMs: 60010.3 }],
    },
    cues: [
      { ms: 12.4, kind: 0 },
      { ms: 30012.4, kind: 1 },
    ],
  }
  const DURATION_MS = 120000
  const beats = gridBeats(left.grid, DURATION_MS)

  it('knows the track Surco saved, as the program hands it back with ids of its own', () => {
    expect(readsAsLeft({ grid: beats, cues: [...left.cues].reverse() }, left)).toBe(true)
  })

  // rekordbox keeps each beat and each cue as a whole millisecond. Read back, the grid Surco
  // saved is never the same numbers, and an undo that asked for them would never go ahead.
  it('knows it too once the program rounded every beat and cue to a whole millisecond', () => {
    const rounded = beats.map((b) => ({ ...b, ms: Math.round(b.ms) }))
    const cues = left.cues.map((c) => ({ ...c, ms: Math.round(c.ms) }))
    expect(readsAsLeft({ grid: rounded, cues }, left)).toBe(true)
  })

  // A fit may put a beat a fraction before 0. Surco draws it at 0, and Traktor and Engine DJ,
  // which read only from 0 on, hand the grid back without it: taken for another grid, a save
  // that worked was told as refused.
  it('knows a grid whose beat just before 0 the program does not hand back', () => {
    const early: GridLeft = { grid: { bpm: 128, anchorMs: 60000 / 128 - 0.3 }, cues: [] }
    const drawn = gridBeats(early.grid, DURATION_MS)
    expect(drawn[0].ms).toBe(0)
    expect(readsAsLeft({ grid: drawn.slice(1), cues: [] }, early)).toBe(true)
  })

  it('refuses a grid that lost a first beat it had from 0 on', () => {
    expect(readsAsLeft({ grid: beats.slice(1), cues: left.cues }, left)).toBe(false)
  })

  it('refuses a grid moved since, even by a few milliseconds', () => {
    const moved = beats.map((b) => ({ ...b, ms: b.ms + 3 }))
    expect(readsAsLeft({ grid: moved, cues: left.cues }, left)).toBe(false)
  })

  it('refuses a grid whose bar starts on another beat', () => {
    const turned = beats.map((b) => ({ ...b, beat: (b.beat % 4) + 1 }))
    expect(readsAsLeft({ grid: turned, cues: left.cues }, left)).toBe(false)
  })

  it('refuses a grid with another tempo from some point on', () => {
    const other = gridBeats({ bpm: 128.02, anchorMs: 12.4 }, DURATION_MS)
    expect(readsAsLeft({ grid: other, cues: left.cues }, left)).toBe(false)
  })

  it('refuses a track with no grid', () => {
    expect(readsAsLeft({ grid: [], cues: left.cues }, left)).toBe(false)
  })

  it('refuses a track with a cue added, removed, moved or turned into another kind', () => {
    const reads = (cues: GridLeft['cues']) => readsAsLeft({ grid: beats, cues }, left)
    expect(reads([...left.cues, { ms: 90000, kind: 2 }])).toBe(false)
    expect(reads(left.cues.slice(1))).toBe(false)
    expect(reads([left.cues[0], { ms: 30032.4, kind: 1 }])).toBe(false)
    expect(reads([left.cues[0], { ms: 30012.4, kind: 2 }])).toBe(false)
  })

  it('pairs each cue with one of its own, so two cues on one spot do not stand for two apart', () => {
    const twice = [left.cues[0], { ...left.cues[0] }]
    expect(readsAsLeft({ grid: beats, cues: twice }, { ...left, cues: twice })).toBe(true)
    expect(readsAsLeft({ grid: beats, cues: twice }, left)).toBe(false)
  })
})
