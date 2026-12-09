// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { useLayoutEffect, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { PlaylistSource } from '../../../shared/types'
import type { Selection } from '../lib/selection'
import { EMPTY_FILTER, type FilterSelection } from '../lib/triage'
import { usePruneSelection } from './usePruneSelection'

interface Props {
  filterSelection: FilterSelection
  deferredSearch: string
  source: PlaylistSource | null
  playlistIds: readonly string[] | undefined
  visible: string[]
  selection: Selection
  searchSettled?: boolean
}

function setup(initial: Props) {
  const setSelectionState = vi.fn<(next: Selection) => void>()
  const hook = renderHook(
    (p: Props) =>
      usePruneSelection({
        filterSelection: p.filterSelection,
        deferredSearch: p.deferredSearch,
        searchSettled: p.searchSettled ?? true,
        source: p.source,
        playlistIds: p.playlistIds,
        visibleKeys: p.visible,
        selection: p.selection,
        selectedId: p.selection.anchor,
        setSelectionState,
      }),
    { initialProps: initial },
  )
  return { ...hook, setSelectionState }
}

function setupCommitted(initial: Props) {
  const committed: Selection[] = []
  const hook = renderHook(
    (p: Props) => {
      const [selection, setSelectionState] = useState(initial.selection)
      usePruneSelection({
        filterSelection: p.filterSelection,
        deferredSearch: p.deferredSearch,
        searchSettled: p.searchSettled ?? true,
        source: p.source,
        playlistIds: p.playlistIds,
        visibleKeys: p.visible,
        selection,
        selectedId: selection.anchor,
        setSelectionState,
      })
      useLayoutEffect(() => {
        committed.push(selection)
      })
      return selection
    },
    { initialProps: initial },
  )
  committed.length = 0
  return { ...hook, committed }
}

const base: Props = {
  filterSelection: EMPTY_FILTER,
  deferredSearch: '',
  source: null,
  playlistIds: undefined,
  visible: ['a', 'b', 'c'],
  selection: { ids: ['a', 'b'], anchor: 'b' },
}

describe('usePruneSelection', () => {
  // ↑/↓ change the selection on every key, and App's body is the costliest render in Surco:
  // with nothing to prune the hook must not ask for a second pass.
  it('adds no render when the selection moves among shown rows', () => {
    let renders = 0
    const hook = renderHook(
      (p: Props) => {
        renders++
        usePruneSelection({
          filterSelection: p.filterSelection,
          deferredSearch: p.deferredSearch,
          searchSettled: p.searchSettled ?? true,
          source: p.source,
          playlistIds: p.playlistIds,
          visibleKeys: p.visible,
          selection: p.selection,
          selectedId: p.selection.anchor,
          setSelectionState: () => {},
        })
      },
      { initialProps: base },
    )
    renders = 0
    hook.rerender({ ...base, selection: { ids: ['c'], anchor: 'c' } })
    expect(renders).toBe(1)
  })

  // A search that hid the whole selection keeps it; once the DJ ⌘-clicks a shown row into it,
  // the hidden one leaves, so no action on the selection reaches a track out of sight.
  it('drops the hidden tracks once the selection takes in a shown one', () => {
    const hidden = {
      ...base,
      deferredSearch: 'c',
      visible: ['c'],
      selection: { ids: ['a'], anchor: 'a' },
    }
    const { rerender, setSelectionState } = setup(hidden)
    rerender({ ...hidden, selection: { ids: ['a', 'c'], anchor: 'a' } })
    expect(setSelectionState).toHaveBeenCalledWith({ ids: ['c'], anchor: 'c' })
  })

  it('leaves the selection alone while nothing that hides rows changed, so a re-render never moves it', () => {
    const { rerender, setSelectionState } = setup(base)
    rerender({ ...base, visible: ['a'] })
    expect(setSelectionState).not.toHaveBeenCalled()
  })

  it('drops the selected rows a search hides, so trashing the selection never reaches rows out of sight', () => {
    const { rerender, setSelectionState } = setup(base)
    rerender({ ...base, deferredSearch: 'x', visible: ['a', 'c'] })
    expect(setSelectionState).toHaveBeenCalledWith({ ids: ['a'], anchor: 'a' })
  })

  it('keeps the selection when a search hides all of it, so typing does not jump the editor on every keystroke', () => {
    const { rerender, setSelectionState } = setup(base)
    rerender({ ...base, deferredSearch: 'x', visible: ['c'] })
    expect(setSelectionState).not.toHaveBeenCalled()
  })

  it('falls to the first visible track when a filter hides the whole selection, so the editor shows a row on screen', () => {
    const { rerender, setSelectionState } = setup(base)
    rerender({
      ...base,
      filterSelection: { ...EMPTY_FILTER, attention: 'badGrid' },
      visible: ['c'],
    })
    expect(setSelectionState).toHaveBeenCalledWith({ ids: ['c'], anchor: 'c' })
  })

  // Each source brings its own filter, so a switch changes the filter without the user
  // filtering anything. The search is still the one of the source left for a render, and
  // falling to the first row it shows threw away the selection kept for the new source.
  it('keeps the selection kept for a source when the switch brings that source its own filter', () => {
    const selection = { ids: ['b'], anchor: 'b' }
    const { rerender, setSelectionState } = setup({
      ...base,
      filterSelection: { ...EMPTY_FILTER, format: 'MP3' },
      source: 'engine',
      visible: [],
      selection,
    })
    rerender({
      ...base,
      filterSelection: { ...EMPTY_FILTER },
      source: null,
      visible: [],
      selection,
    })
    expect(setSelectionState).not.toHaveBeenCalled()
  })

  // A filter and a search cleared together draw the list once with the old search still
  // applied. Falling to the first row it shows then moved the selection off a track picked
  // on purpose; the search catching up shows it again.
  it('waits for the search to catch up before falling to the first row a new filter shows', () => {
    const selection = { ids: ['b'], anchor: 'b' }
    const stale = { ...base, deferredSearch: 'zzz', visible: [], selection }
    const { rerender, setSelectionState } = setup(stale)
    const cleared = { ...EMPTY_FILTER }
    rerender({ ...stale, filterSelection: cleared, searchSettled: false })
    expect(setSelectionState).not.toHaveBeenCalled()

    rerender({ ...stale, filterSelection: cleared, deferredSearch: '', visible: ['a', 'b'] })
    expect(setSelectionState).not.toHaveBeenCalled()
  })

  // A letter typed and deleted before the search catches up never changes the search the
  // rows were drawn with, so nothing but the search settling is left to pay the move owed.
  it('falls to the first row the new filter shows when the search settles back unchanged', () => {
    const selection = { ids: ['b'], anchor: 'b' }
    const { rerender, setSelectionState } = setup({ ...base, selection })
    const narrowed = { ...EMPTY_FILTER, format: 'MP3' }
    rerender({
      ...base,
      filterSelection: narrowed,
      visible: ['a'],
      selection,
      searchSettled: false,
    })
    rerender({ ...base, filterSelection: narrowed, visible: ['a'], selection })
    expect(setSelectionState).toHaveBeenCalledWith({ ids: ['a'], anchor: 'a' })
  })

  // Waiting is not letting the new filter off: once the search has caught up, a selection
  // the filter hides still falls to the first row it shows.
  it('falls to the first row the new filter shows once the search has caught up', () => {
    const selection = { ids: ['b'], anchor: 'b' }
    const stale = { ...base, deferredSearch: 'zzz', visible: [], selection }
    const { rerender, setSelectionState } = setup(stale)
    const narrowed = { ...EMPTY_FILTER, format: 'MP3' }
    rerender({ ...stale, filterSelection: narrowed, searchSettled: false })
    rerender({ ...stale, filterSelection: narrowed, deferredSearch: '', visible: ['a'] })
    expect(setSelectionState).toHaveBeenCalledWith({ ids: ['a'], anchor: 'a' })
  })

  // A filter picked with a search already settled is the user narrowing the list: a
  // selection it hides falls to the first row left, whatever the search.
  it('falls to the first row a filter picked under a typed search leaves', () => {
    const selection = { ids: ['b'], anchor: 'b' }
    const typed = { ...base, deferredSearch: 'acid', visible: ['a', 'b'], selection }
    const { rerender, setSelectionState } = setup(typed)
    rerender({ ...typed, filterSelection: { ...EMPTY_FILTER, format: 'MP3' }, visible: ['a'] })
    expect(setSelectionState).toHaveBeenCalledWith({ ids: ['a'], anchor: 'a' })
  })

  // The wait is for a search cleared with the filter. One the user typed in the meantime hides
  // the row by their own hand, as typing always may, and the selection stays on it.
  it('keeps the selection a search typed while the filter changed hides', () => {
    const selection = { ids: ['b'], anchor: 'b' }
    const typing = { ...base, deferredSearch: '', visible: ['a', 'b'], selection }
    const { rerender, setSelectionState } = setup(typing)
    const narrowed = { ...EMPTY_FILTER, format: 'MP3' }
    rerender({ ...typing, filterSelection: narrowed, searchSettled: false })
    rerender({ ...typing, filterSelection: narrowed, deferredSearch: 'acid', visible: ['a'] })
    expect(setSelectionState).not.toHaveBeenCalled()
  })

  it('prunes against the new source, so the kept selection cannot reach rows the switch left behind', () => {
    const { rerender, setSelectionState } = setup(base)
    rerender({ ...base, source: 'rekordbox', visible: ['b'] })
    expect(setSelectionState).toHaveBeenCalledWith({ ids: ['b'], anchor: 'b' })
  })

  it('prunes when the playlist rows arrive, since only then are its own rows on screen to prune against', () => {
    const { rerender, setSelectionState } = setup(base)
    rerender({ ...base, playlistIds: ['a'], visible: ['a'] })
    expect(setSelectionState).toHaveBeenCalledWith({ ids: ['a'], anchor: 'a' })
  })

  // A playlist can hold a track twice; the next one may hold it once. The copy picked in the
  // first names a row the second does not have, but the track is there.
  it('moves a held second copy onto the first row of its track when the new list shows the track once', () => {
    const { rerender, setSelectionState } = setup({
      ...base,
      playlistIds: ['a', 'b', 'a'],
      visible: ['a', 'b', 'a~1'],
      selection: { ids: ['a~1'], anchor: 'a~1' },
    })
    rerender({
      ...base,
      playlistIds: ['a', 'b'],
      visible: ['a', 'b'],
      selection: { ids: ['a~1'], anchor: 'a~1' },
    })
    expect(setSelectionState).toHaveBeenCalledWith({ ids: ['a'], anchor: 'a' })
  })

  // Sorting by a column shows each track once without any filter, search or playlist change:
  // the copy that was selected has no row left, and nothing would be highlighted.
  it('moves a selected second copy onto its track when a re-sort alone takes its row away', () => {
    const twice = {
      ...base,
      visible: ['a', 'b', 'a~1'],
      selection: { ids: ['a~1'], anchor: 'a~1' },
    }
    const { rerender, setSelectionState } = setup(twice)
    rerender({ ...twice, visible: ['a', 'b'] })
    expect(setSelectionState).toHaveBeenCalledWith({ ids: ['a'], anchor: 'a' })
  })

  // A search that hides both rows of the track keeps the selection for when it is cleared. A
  // read landing meanwhile rebuilds the rows on screen: the copy picked must not drift to the
  // first one, or clearing the search highlights a row the DJ did not pick.
  it('keeps a second copy the search hid when the rows on screen are rebuilt under it', () => {
    const hidden = {
      ...base,
      deferredSearch: 'b',
      visible: ['b'],
      selection: { ids: ['a~1'], anchor: 'a~1' },
    }
    const { rerender, setSelectionState } = setup(hidden)
    rerender({ ...hidden, visible: ['b'] })
    expect(setSelectionState).not.toHaveBeenCalled()
  })

  it('prunes in the same render the search narrows the list, so a selection reaching hidden rows is never on screen for a frame', () => {
    const { result, rerender, committed } = setupCommitted(base)
    rerender({ ...base, deferredSearch: 'x', visible: ['a', 'c'] })
    expect(result.current).toEqual({ ids: ['a'], anchor: 'a' })
    expect(committed).toEqual([{ ids: ['a'], anchor: 'a' }])
  })
})
