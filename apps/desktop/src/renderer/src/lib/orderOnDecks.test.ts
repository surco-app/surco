import { describe, expect, it } from 'vitest'
import { orderOnDecks } from './orderOnDecks'

const BPM = { sortBy: 'bpm', sortDir: 'desc' } as const
const FIT = { sortBy: 'fit', sortDir: 'asc' } as const
const IMPORT = { sortBy: 'import', sortDir: 'asc' } as const

// `loaded` here means Encaje is on and a deck holds a track.
describe('orderOnDecks', () => {
  // With Encaje on, the list answers the question the DJ is asking the moment a deck holds a track.
  it('switches to fit when a deck takes a track, remembering the order it leaves', () => {
    expect(orderOnDecks(false, true, BPM, null)).toEqual({ apply: FIT, before: BPM })
  })

  // A new track on a deck is a new question for fit, which re-sorts by itself, and none
  // for an order the DJ chose: it is theirs while a deck stays loaded.
  it('does nothing while a deck stays loaded, whatever order is on', () => {
    expect(orderOnDecks(true, true, BPM, IMPORT)).toEqual({ apply: null, before: IMPORT })
    expect(orderOnDecks(true, true, FIT, BPM)).toEqual({ apply: null, before: BPM })
  })

  it('goes back to the order the DJ had when both decks are emptied while fit is on', () => {
    expect(orderOnDecks(true, false, FIT, BPM)).toEqual({ apply: BPM, before: null })
  })

  it('leaves an order the DJ picked when the decks empty', () => {
    expect(orderOnDecks(true, false, BPM, IMPORT)).toEqual({ apply: null, before: null })
  })

  it('falls back to the drop order when there is nothing to go back to', () => {
    expect(orderOnDecks(true, false, FIT, null)).toEqual({ apply: IMPORT, before: null })
  })

  it('keeps fit when it was already on as a deck takes a track', () => {
    expect(orderOnDecks(false, true, FIT, null)).toEqual({ apply: null, before: null })
  })

  it('does nothing while both decks stay empty', () => {
    expect(orderOnDecks(false, false, BPM, null)).toEqual({ apply: null, before: null })
  })
})
