import { describe, expect, it } from 'vitest'
import { type GridReviewEntry, isGridReviewEntry } from './gridReview'

const adjusted: GridReviewEntry = {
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

const aside = (reason: unknown): unknown => ({
  contentId: 'rb:2',
  path: '/m/b.flac',
  label: 'B',
  at: 6,
  state: { kind: 'aside', reason },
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
  })

  it('refuses an entry that names no track, since nothing could ever open or retire it', () => {
    expect(isGridReviewEntry({ ...adjusted, contentId: '' })).toBe(false)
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
