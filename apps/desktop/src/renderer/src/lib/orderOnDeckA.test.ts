import { describe, expect, it } from 'vitest'
import { orderOnDeckA } from './orderOnDeckA'

const BPM = { sortBy: 'bpm', sortDir: 'desc' } as const
const BEST = { sortBy: 'bestWithA', sortDir: 'asc' } as const
const IMPORT = { sortBy: 'import', sortDir: 'asc' } as const

describe('orderOnDeckA', () => {
  // The list answers the question the DJ is asking the moment A holds a track.
  it('switches to Best with A when A takes a track, remembering the order it leaves', () => {
    expect(orderOnDeckA(false, true, BPM, null)).toEqual({ apply: BEST, before: BPM })
  })

  // A new track on A is a new question for Best with A, which re-sorts by itself, and none
  // for an order the DJ chose: it is theirs while A stays loaded.
  it('does nothing while A stays loaded, whatever order is on', () => {
    expect(orderOnDeckA(true, true, BPM, IMPORT)).toEqual({ apply: null, before: IMPORT })
    expect(orderOnDeckA(true, true, BEST, BPM)).toEqual({ apply: null, before: BPM })
  })

  it('goes back to the order the DJ had when A is emptied while Best with A is on', () => {
    expect(orderOnDeckA(true, false, BEST, BPM)).toEqual({ apply: BPM, before: null })
  })

  // Without a remembered order (the view was reopened on Best with A) the drop order is the
  // neutral place to land.
  it('falls back to the drop order when there is nothing to go back to', () => {
    expect(orderOnDeckA(true, false, BEST, null)).toEqual({ apply: IMPORT, before: null })
  })

  it('leaves an order the DJ picked alone when A is emptied', () => {
    expect(orderOnDeckA(true, false, BPM, IMPORT)).toEqual({ apply: null, before: null })
  })

  it('does nothing while A stays empty', () => {
    expect(orderOnDeckA(false, false, BPM, null)).toEqual({ apply: null, before: null })
  })

  it('keeps Best with A when A takes a track on a view that reopened on it', () => {
    expect(orderOnDeckA(false, true, BEST, null)).toEqual({ apply: null, before: null })
  })
})
