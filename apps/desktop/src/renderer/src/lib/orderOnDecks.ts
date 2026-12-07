import type { SortDir, TrackSort } from './triage'

export interface Order {
  sortBy: TrackSort
  sortDir: SortDir
}

const FIT_ORDER: Order = { sortBy: 'fit', sortDir: 'asc' }
const DROP_ORDER: Order = { sortBy: 'import', sortDir: 'asc' }

// What the list's order does as Encaje becomes active or stops; `active` means the switch is on
// and either deck holds a track, so turning it on with empty decks changes nothing until one
// loads. `apply` is the order to switch to, if any; `before` is the order the DJ had when Encaje
// took the list over, to give back when it stops (switched off, or both decks emptied). The
// switch is made once per activation: an order the DJ picks while it stays active is theirs, and
// fit, if it is on, re-sorts by itself as the reference track changes.
export function orderOnDecks(
  wasActive: boolean,
  active: boolean,
  current: Order,
  before: Order | null,
): { apply: Order | null; before: Order | null } {
  if (!wasActive && active) {
    return current.sortBy === 'fit'
      ? { apply: null, before: null }
      : { apply: FIT_ORDER, before: current }
  }
  if (wasActive && !active) {
    return { apply: current.sortBy === 'fit' ? (before ?? DROP_ORDER) : null, before: null }
  }
  return { apply: null, before }
}
