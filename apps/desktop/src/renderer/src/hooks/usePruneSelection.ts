import { useRef, useState } from 'react'
import type { PlaylistSource } from '../../../shared/types'
import { pruneToVisible, reanchorToVisible, rehomeCopies, type Selection } from '../lib/selection'
import type { FilterSelection } from '../lib/triage'

interface PruneSelectionInputs {
  filterSelection: FilterSelection
  deferredSearch: string
  // The search typed has reached the rows drawn: false for the one render a search cleared
  // with the filter still shows the old one applied.
  searchSettled: boolean
  source: PlaylistSource | null
  playlistIds: readonly string[] | undefined
  // The row keys on screen, in order: what the selection holds.
  visibleKeys: readonly string[]
  selection: Selection
  selectedId: string | null
  setSelectionState: (next: Selection) => void
}

// A filter change (quality bucket or format axis) can hide the selected track; left alone
// its editor lingers out of view and the position pill reads "‒/N". Drop to the first
// track the new filter shows (or clear when it shows none) so the editor and count always
// reflect what's on screen. Must react to BOTH filter axes — the format filter hiding the
// selection used to leave the list with no visible row selected. Scoped to the filters —
// not search, which changes per keystroke and would thrash the editor's per-track fetches;
// sort only reorders, never hides.
// Selected rows the new filter hides leave the selection too, so the next trash or remove
// acts only on rows the user can see.
// A search hides rows too, and an action on the selection must not reach them. Only the
// hidden extras of a selection go: when no selected row is left on screen the selection
// stays, so typing does not jump the editor from track to track on every keystroke.
// A selection the search hid whole can then take in a shown row (⌘-click, ⇧-click): the
// hidden ones leave right then, so every action on the selection sees only shown rows.
// The search stays across sources, so a switch narrows the selection kept for the new
// source the same way. Keyed on its rows too: a playlist still loading shows none (nothing
// is pruned then) and its arrival is when its own rows are on screen to prune against.
// A selected copy of a repeated track that the rows shown no longer hold (a list with the
// track once, Matching sorted by a column) moves onto the track's first row.
// A switch of source brings that source's own filter with it: nobody filtered anything, so
// the selection kept for the source is not moved to the first row. A filter cleared with the
// search draws the rows once under the old search, so the move waits for the search.
export function usePruneSelection({
  filterSelection,
  deferredSearch,
  searchSettled,
  source,
  playlistIds,
  visibleKeys,
  selection,
  selectedId,
  setSelectionState,
}: PruneSelectionInputs): void {
  const [prunedFor, setPrunedFor] = useState({
    filterSelection,
    deferredSearch,
    source,
    playlistIds,
    reanchorOwed: false,
  })
  // The selection changes on every ↑/↓, so it is tracked in a ref: a state key would cost
  // App a second render per key even when nothing is pruned.
  const seenSelection = useRef(selection)
  const selectionMoved = seenSelection.current !== selection
  seenSelection.current = selection
  const seenKeys = useRef(visibleKeys)
  const keysMoved = seenKeys.current !== visibleKeys
  seenKeys.current = visibleKeys
  if (
    prunedFor.filterSelection !== filterSelection ||
    prunedFor.deferredSearch !== deferredSearch ||
    prunedFor.source !== source ||
    prunedFor.playlistIds !== playlistIds ||
    (prunedFor.reanchorOwed && searchSettled)
  ) {
    const owed =
      prunedFor.source === source &&
      (prunedFor.reanchorOwed || prunedFor.filterSelection !== filterSelection)
    // Carried over a render, the move is owed to a search cleared with the filter; one the
    // user typed meanwhile hides the row by their own hand and the selection stays.
    const reanchor =
      owed &&
      searchSettled &&
      (prunedFor.filterSelection !== filterSelection || deferredSearch === '')
    setPrunedFor({
      filterSelection,
      deferredSearch,
      source,
      playlistIds,
      reanchorOwed: owed && !searchSettled,
    })
    const next =
      pruneToVisible(visibleKeys, selection) ??
      (reanchor ? reanchorToVisible(visibleKeys, selectedId) : null)
    if (next) setSelectionState(next)
  } else if (selectionMoved) {
    const next = pruneToVisible(visibleKeys, selection)
    if (next) setSelectionState(next)
  } else if (keysMoved) {
    const next = rehomeCopies(visibleKeys, selection)
    if (next) setSelectionState(next)
  }
}
