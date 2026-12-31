import type { TrackItem } from '../types'
import { rowKeys, trackIdOfKey } from './playlistView'

// Multi-selection state for the track list. `ids` is every selected row, by row key (a
// track's id, or `id~1` for the second copy a playlist holds of it); `anchor` is the primary
// one — its track is shown in the single-track editor and it is the pivot a
// Shift-click ranges from. The interaction mirrors Finder: a plain click selects one,
// Cmd toggles a track in or out, and Shift extends a contiguous range from the anchor.
export interface Selection {
  ids: string[]
  anchor: string | null
}

export interface ClickMods {
  meta?: boolean
  shift?: boolean
}

function range(order: string[], from: string, to: string): string[] {
  const i = order.indexOf(from)
  const j = order.indexOf(to)
  if (i === -1 || j === -1) return [to]
  const [lo, hi] = i <= j ? [i, j] : [j, i]
  return order.slice(lo, hi + 1)
}

// Computes the new selection after clicking `id`, given the current selection and the
// tracks' display order (needed to resolve a Shift range). Pure so the reducer can be
// tested without a DOM.
export function clickSelect(
  state: Selection,
  order: string[],
  id: string,
  mods: ClickMods = {},
): Selection {
  if (mods.shift && state.anchor) {
    // An anchor a search hid ranges from nowhere: the click starts over from the clicked row.
    if (!order.includes(state.anchor)) return { ids: [id], anchor: id }
    return { ids: range(order, state.anchor, id), anchor: state.anchor }
  }
  if (mods.meta) {
    const has = state.ids.includes(id)
    const ids = has ? state.ids.filter((x) => x !== id) : [...state.ids, id]
    // Adding keeps the current anchor, so building a multi-selection never re-keys the
    // editor — its in-flight Discogs search and loaded results survive instead of being
    // torn down and refetched. Removing only moves the anchor when the anchor itself went.
    const anchor = has
      ? state.anchor === id
        ? (ids[ids.length - 1] ?? null)
        : state.anchor
      : (state.anchor ?? id)
    return { ids, anchor }
  }
  return { ids: [id], anchor: id }
}

// Drops every row of the track `id` from the selection — used when it is no longer certain
// which of its rows each key names — and moves the anchor onto a still-selected track so the
// editor never points at a gone row.
export function deselect(state: Selection, id: string): Selection {
  const ids = state.ids.filter((x) => trackIdOfKey(x) !== id)
  const anchorLeft = state.anchor !== null && trackIdOfKey(state.anchor) === id
  return { ids, anchor: anchorLeft ? (ids[ids.length - 1] ?? null) : state.anchor }
}

// After the view narrows (a quality-filter change hides rows), the anchor may no longer
// be on screen — its editor would linger out of view and the position pill read "‒/N".
// Returns the selection to fall back to: the first still-visible track, or an empty
// selection when the view is empty. Returns null when the anchor is still visible (or
// there is none), meaning keep the current selection untouched. Pure so the effect that
// calls it stays a one-liner and the fall-back rule is testable without a DOM.
export function reanchorToVisible(
  visibleIds: readonly string[],
  anchor: string | null,
): Selection | null {
  if (!anchor || visibleIds.includes(anchor)) return null
  const first = visibleIds[0]
  return first ? { ids: [first], anchor: first } : { ids: [], anchor: null }
}

// The tracks behind the selected rows, each once and in the order picked: two selected
// copies of a track are one track to the editor and to every action on the selection, which
// would otherwise run twice over it.
export function tracksOfKeys(keys: readonly string[]): string[] {
  return [...new Set(keys.map(trackIdOfKey))]
}

// The row a selected key stands for in a list: itself, or the first row of its track when
// the list does not hold that copy (a playlist with the track once, a sort that shows each
// track once), so the track stays selected. Null when the list shows the track nowhere.
export function shownKeyOf(shown: ReadonlySet<string>, key: string): string | null {
  if (shown.has(key)) return key
  const first = trackIdOfKey(key)
  return shown.has(first) ? first : null
}

// After the view narrows (a filter or a search), drops the selected rows it no longer shows,
// so trashing, removing or editing "the selection" never reaches rows the user cannot see.
// A hidden anchor moves onto the last still-visible selected row. Returns null when nothing
// selected was hidden, and also when nothing selected is still visible: that case is the
// caller's call (a filter falls to the first visible track, a search keeps the editor open).
export function pruneToVisible(visibleIds: readonly string[], state: Selection): Selection | null {
  const visible = new Set(visibleIds)
  const ids = [...new Set(state.ids.flatMap((id) => shownKeyOf(visible, id) ?? []))]
  if (ids.length === 0 || state.ids.every((id) => visible.has(id))) return null
  const anchor = (state.anchor && shownKeyOf(visible, state.anchor)) ?? ids[ids.length - 1]
  return { ids, anchor }
}

// A view that shows each track once (Matching sorted by a column, where no block is drawn)
// hides the second copy of a track without hiding the track. The selected copy moves onto the track's
// own key, so the highlight stays on the row that is left; nothing else in the selection is
// touched, since rows a view hides are otherwise the caller's call: a copy whose track the
// view hides whole (a search) stays as picked. Null when nothing moves.
export function rehomeCopies(visibleIds: readonly string[], state: Selection): Selection | null {
  if (state.ids.every((id) => id === trackIdOfKey(id))) return null
  const visible = new Set(visibleIds)
  const home = (id: string): string => shownKeyOf(visible, id) ?? id
  const ids = [...new Set(state.ids.map(home))]
  if (ids.length === state.ids.length && ids.every((id, i) => id === state.ids[i])) return null
  return { ids, anchor: state.anchor && home(state.anchor) }
}

function keysAfter(left: readonly string[]): Map<string, string> {
  const renamed = rowKeys(left.map((key) => ({ id: trackIdOfKey(key) })))
  return new Map(left.map((key, i) => [key, renamed[i]]))
}

// The tracks with a row that takes another key, or leaves, once the list shows the rows
// `left`: the ones whose selected rows followRows renames. If the list then reads back some
// other way, a key of theirs may name another copy.
export function tracksRenamed(keys: readonly string[], left: readonly string[]): string[] {
  const then = keysAfter(left)
  return [...new Set(keys.filter((key) => then.get(key) !== key).map(trackIdOfKey))]
}

// The selection once the list shows the rows `left`: the rows listed now (`keys`) that stay,
// in the order they will have, each named by the key it has now. Row keys count the copies on
// screen, so a row that moves or leaves renames the other copies of its track: each selected
// row takes the key it will have, and one that leaves is dropped, or the copy that inherits
// its key would be selected in its place. A selected row the list does not show (a search hid
// it) is left alone. Null when nothing changes.
export function followRows(
  state: Selection,
  keys: readonly string[],
  left: readonly string[],
): Selection | null {
  const then = keysAfter(left)
  const listed = new Set(keys)
  const follow = (key: string): string | null => then.get(key) ?? (listed.has(key) ? null : key)
  const ids = state.ids.flatMap((key) => follow(key) ?? [])
  if (ids.length === state.ids.length && ids.every((id, i) => id === state.ids[i])) return null
  const anchor = (state.anchor && follow(state.anchor)) ?? ids[ids.length - 1] ?? null
  return { ids, anchor }
}

// The row to select once the `doomed` rows of a list are removed: the first that stays below
// `below`, else the nearest that stays above `above`. Named by the key it will have without
// them, since row keys count the copies on screen and a copy that leaves renames the copies
// of its track after it. Null when no row stays.
export function rowAfterRemoval(
  keys: readonly string[],
  doomed: ReadonlySet<string>,
  above: number,
  below: number,
): string | null {
  const staying = keys.flatMap((key, i) => (doomed.has(key) ? [] : [i]))
  const at = staying.find((i) => i > below) ?? staying.findLast((i) => i < above)
  if (at === undefined) return null
  const left = rowKeys(staying.map((i) => ({ id: trackIdOfKey(keys[i]) })))
  return left[staying.indexOf(at)]
}

// The rows an edit acts on: the multi-selection, or the single selected row, or nothing.
//
// Deliberately not the same rule as the bulk scope (App's `bulkTracks`), which falls back to
// the whole VISIBLE list when nothing is selected — that is what makes "fill all from names"
// with an empty selection still fill everything on screen. An edit has no such fallback: with
// nothing selected there is nothing to edit, and inheriting the bulk rule would let a stray
// erase-tags or ⌘Z land on the entire crate. Five call sites spelled this ternary out by
// hand; naming it is what keeps the two scopes from being confused for each other.
export function editScope(selectedTracks: TrackItem[], selected: TrackItem | null): TrackItem[] {
  if (selectedTracks.length > 1) return selectedTracks
  return selected ? [selected] : []
}
