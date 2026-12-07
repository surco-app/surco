import type { SortDir, TrackSort } from './triage'

export interface Order {
  sortBy: TrackSort
  sortDir: SortDir
}

const FIT_ORDER: Order = { sortBy: 'fit', sortDir: 'asc' }
const DROP_ORDER: Order = { sortBy: 'import', sortDir: 'asc' }

// What the list's order does as the decks fill or empty; `loaded` means either deck holds a track.
// `apply` is the order to switch to, if any; `before` is the order the DJ had when the decks took
// the list over, to give back when both empty. The switch is made once per load: an order the DJ
// picks while a deck stays loaded is theirs, and fit, if it is on, re-sorts by itself as the
// reference track changes.
export function orderOnDecks(
  wasLoaded: boolean,
  loaded: boolean,
  current: Order,
  before: Order | null,
): { apply: Order | null; before: Order | null } {
  if (!wasLoaded && loaded) {
    return current.sortBy === 'fit'
      ? { apply: null, before: null }
      : { apply: FIT_ORDER, before: current }
  }
  if (wasLoaded && !loaded) {
    return { apply: current.sortBy === 'fit' ? (before ?? DROP_ORDER) : null, before: null }
  }
  return { apply: null, before }
}
