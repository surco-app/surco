import type { SortDir, TrackSort } from './triage'

export interface Order {
  sortBy: TrackSort
  sortDir: SortDir
}

const BEST_WITH_A: Order = { sortBy: 'bestWithA', sortDir: 'asc' }
const DROP_ORDER: Order = { sortBy: 'import', sortDir: 'asc' }

// What the list's order does as A fills or empties. `apply` is the order to switch to, if any;
// `before` is the order the DJ had when A took the list over, to give back when A empties.
// The switch is made once per load: an order the DJ picks while A stays loaded is theirs, and
// Best with A, if it is on, re-sorts by itself as A's track changes.
export function orderOnDeckA(
  wasLoaded: boolean,
  loaded: boolean,
  current: Order,
  before: Order | null,
): { apply: Order | null; before: Order | null } {
  if (!wasLoaded && loaded) {
    return current.sortBy === 'bestWithA'
      ? { apply: null, before: null }
      : { apply: BEST_WITH_A, before: current }
  }
  if (wasLoaded && !loaded) {
    return { apply: current.sortBy === 'bestWithA' ? (before ?? DROP_ORDER) : null, before: null }
  }
  return { apply: null, before }
}
