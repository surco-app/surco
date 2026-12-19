import { describe, expect, it } from 'vitest'
import type { TrackItem } from '../types'
import {
  clickSelect,
  deselect,
  editScope,
  followRows,
  pruneToVisible,
  reanchorToVisible,
  rehomeCopies,
  rowAfterRemoval,
  type Selection,
  shownKeyOf,
  tracksOfKeys,
  tracksRenamed,
} from './selection'

const ORDER = ['a', 'b', 'c', 'd']
const empty: Selection = { ids: [], anchor: null }

describe('clickSelect', () => {
  it('selects a single track on a plain click', () => {
    expect(clickSelect(empty, ORDER, 'b', {})).toEqual({ ids: ['b'], anchor: 'b' })
  })

  it('replaces the whole selection on a plain click', () => {
    // A plain click is "start over with just this one", so an existing multi-selection
    // collapses rather than growing — the common case after a Cmd/Shift selection.
    const state: Selection = { ids: ['a', 'b'], anchor: 'b' }
    expect(clickSelect(state, ORDER, 'd', {})).toEqual({ ids: ['d'], anchor: 'd' })
  })

  it('adds a track with Cmd-click but keeps the anchor so the editor is not re-keyed', () => {
    // Moving the anchor to the newly added track would remount the editor and refetch its
    // Discogs search; keeping it lets an in-progress search survive building the selection.
    const state: Selection = { ids: ['a'], anchor: 'a' }
    expect(clickSelect(state, ORDER, 'c', { meta: true })).toEqual({
      ids: ['a', 'c'],
      anchor: 'a',
    })
  })

  it('keeps the anchor when Cmd-clicking off a track that is not the anchor', () => {
    const state: Selection = { ids: ['a', 'b', 'c'], anchor: 'a' }
    expect(clickSelect(state, ORDER, 'c', { meta: true })).toEqual({ ids: ['a', 'b'], anchor: 'a' })
  })

  it('removes a track with Cmd-click when it is already selected', () => {
    const state: Selection = { ids: ['a', 'c'], anchor: 'c' }
    expect(clickSelect(state, ORDER, 'a', { meta: true })).toEqual({ ids: ['c'], anchor: 'c' })
  })

  it('moves the anchor to the last remaining pick when Cmd-clicking it off', () => {
    // The anchor drives the editor, so toggling it off must hand that role to a track
    // that is still selected, never leave it pointing at a deselected row.
    const state: Selection = { ids: ['a', 'c'], anchor: 'c' }
    expect(clickSelect(state, ORDER, 'c', { meta: true })).toEqual({ ids: ['a'], anchor: 'a' })
  })

  it('clears the anchor when Cmd-clicking the only selected track off', () => {
    const state: Selection = { ids: ['b'], anchor: 'b' }
    expect(clickSelect(state, ORDER, 'b', { meta: true })).toEqual({ ids: [], anchor: null })
  })

  it('extends a contiguous range from the anchor on Shift-click', () => {
    const state: Selection = { ids: ['b'], anchor: 'b' }
    expect(clickSelect(state, ORDER, 'd', { shift: true })).toEqual({
      ids: ['b', 'c', 'd'],
      anchor: 'b',
    })
  })

  it('ranges upward too, keeping the anchor fixed as the pivot', () => {
    const state: Selection = { ids: ['c'], anchor: 'c' }
    expect(clickSelect(state, ORDER, 'a', { shift: true })).toEqual({
      ids: ['a', 'b', 'c'],
      anchor: 'c',
    })
  })

  it('falls back to a single selection when Shift-clicking with no anchor', () => {
    expect(clickSelect(empty, ORDER, 'c', { shift: true })).toEqual({ ids: ['c'], anchor: 'c' })
  })

  // A search can hide the selected track and keep it as the anchor. Shift-clicking a visible
  // row must move the anchor there too: the editor and ⌘⌫ act on the anchor, and would
  // otherwise edit or trash a track the DJ cannot see while the list highlights another.
  it('selects only the clicked row on Shift-click when the anchor is hidden', () => {
    const state: Selection = { ids: ['x'], anchor: 'x' }
    expect(clickSelect(state, ORDER, 'c', { shift: true })).toEqual({ ids: ['c'], anchor: 'c' })
  })
})

// A playlist can hold a track twice. Each copy is its own row, keyed by the track's id and
// `id~1`, so a DJ can pick, range and toggle one copy without the other lighting up.
describe('clickSelect over the rows of a track a playlist holds twice', () => {
  const ROWS = ['a', 'b', 'c', 'a~1', 'd']

  it('selects only the copy clicked, so its twin stays out of the selection', () => {
    expect(clickSelect({ ids: ['a'], anchor: 'a' }, ROWS, 'a~1', {})).toEqual({
      ids: ['a~1'],
      anchor: 'a~1',
    })
  })

  it('ends a Shift range on the second copy, taking the rows between and not past it', () => {
    expect(clickSelect({ ids: ['b'], anchor: 'b' }, ROWS, 'a~1', { shift: true })).toEqual({
      ids: ['b', 'c', 'a~1'],
      anchor: 'b',
    })
  })

  it('ranges from one copy to the other as two rows of the same track', () => {
    expect(clickSelect({ ids: ['a'], anchor: 'a' }, ROWS, 'a~1', { shift: true })).toEqual({
      ids: ['a', 'b', 'c', 'a~1'],
      anchor: 'a',
    })
  })

  it('toggles one copy in and out with Cmd-click while the other stays selected', () => {
    const both = clickSelect({ ids: ['a'], anchor: 'a' }, ROWS, 'a~1', { meta: true })
    expect(both).toEqual({ ids: ['a', 'a~1'], anchor: 'a' })
    expect(clickSelect(both, ROWS, 'a', { meta: true })).toEqual({ ids: ['a~1'], anchor: 'a~1' })
  })
})

describe('tracksOfKeys', () => {
  it('names a track once when both of its copies are selected, so no action runs twice over it', () => {
    expect(tracksOfKeys(['a', 'b', 'a~1'])).toEqual(['a', 'b'])
  })

  it('names the track of a second copy selected on its own', () => {
    expect(tracksOfKeys(['a~1'])).toEqual(['a'])
  })
})

describe('shownKeyOf', () => {
  it('keeps a row key the list shows', () => {
    expect(shownKeyOf(new Set(['a', 'a~1']), 'a~1')).toBe('a~1')
  })

  it('falls back to the first row of the track when the list shows it once', () => {
    // The copy picked in a playlist that holds the track twice is still that track in a list
    // that holds it once: the selection follows the track rather than vanishing.
    expect(shownKeyOf(new Set(['a', 'b']), 'a~1')).toBe('a')
  })

  it('is null when the list shows no row of the track', () => {
    expect(shownKeyOf(new Set(['b']), 'a~1')).toBeNull()
  })
})

describe('deselect', () => {
  it('drops the id and keeps the anchor when another track was primary', () => {
    const state: Selection = { ids: ['a', 'b', 'c'], anchor: 'a' }
    expect(deselect(state, 'b')).toEqual({ ids: ['a', 'c'], anchor: 'a' })
  })

  it('moves the anchor onto a still-selected track when the primary is removed', () => {
    const state: Selection = { ids: ['a', 'b'], anchor: 'a' }
    expect(deselect(state, 'a')).toEqual({ ids: ['b'], anchor: 'b' })
  })

  it('clears the anchor when the last selected track is removed', () => {
    const state: Selection = { ids: ['a'], anchor: 'a' }
    expect(deselect(state, 'a')).toEqual({ ids: [], anchor: null })
  })
})

describe('deselect of a track selected by its second copy', () => {
  it('drops every selected row of the track, since the track itself left the list', () => {
    const state: Selection = { ids: ['b', 'a', 'a~1'], anchor: 'a~1' }
    expect(deselect(state, 'a')).toEqual({ ids: ['b'], anchor: 'b' })
  })
})

describe('reanchorToVisible', () => {
  // The whole point: a filter that hides the selected track used to leave the editor on a
  // row no longer in the list and the position pill reading just the total. Fall to the first
  // visible track so both point at something on screen.
  it('falls to the first visible track when the anchor was filtered out', () => {
    expect(reanchorToVisible(['c', 'd'], 'a')).toEqual({ ids: ['c'], anchor: 'c' })
  })

  it('keeps the current selection when the anchor is still visible', () => {
    expect(reanchorToVisible(['a', 'b', 'c'], 'b')).toBeNull()
  })

  it('clears the selection when the filter leaves nothing visible', () => {
    expect(reanchorToVisible([], 'a')).toEqual({ ids: [], anchor: null })
  })

  it('does nothing when there was no selection to begin with', () => {
    expect(reanchorToVisible(['a', 'b'], null)).toBeNull()
  })
})

describe('pruneToVisible', () => {
  // A selected row the view hides must leave the selection, or the next trash or remove
  // takes it along without the user seeing it.
  it('drops the selected rows the view no longer shows', () => {
    expect(pruneToVisible(['a', 'c'], { ids: ['a', 'b', 'c'], anchor: 'a' })).toEqual({
      ids: ['a', 'c'],
      anchor: 'a',
    })
  })

  it('moves a hidden anchor onto a selected row still on screen', () => {
    expect(pruneToVisible(['b', 'c'], { ids: ['a', 'b', 'c'], anchor: 'a' })).toEqual({
      ids: ['b', 'c'],
      anchor: 'c',
    })
  })

  it('leaves the selection alone when every selected row is still visible', () => {
    expect(pruneToVisible(['a', 'b', 'c'], { ids: ['a', 'b'], anchor: 'a' })).toBeNull()
  })

  // Nothing selected is on screen: whether to clear or keep the editor open is the
  // caller's decision, so this must not pick one silently.
  it('leaves the decision to the caller when no selected row is visible', () => {
    expect(pruneToVisible(['c'], { ids: ['a', 'b'], anchor: 'a' })).toBeNull()
  })
})

describe('pruneToVisible with a copy the view no longer shows', () => {
  it('moves the copy onto the first row of its track, so the track stays selected', () => {
    const state: Selection = { ids: ['b', 'a~1'], anchor: 'a~1' }
    expect(pruneToVisible(['a', 'b'], state)).toEqual({ ids: ['b', 'a'], anchor: 'a' })
  })

  it('selects the track once when both of its copies were selected', () => {
    const state: Selection = { ids: ['a', 'a~1'], anchor: 'a~1' }
    expect(pruneToVisible(['a', 'b'], state)).toEqual({ ids: ['a'], anchor: 'a' })
  })

  it('leaves both copies selected while the view shows both', () => {
    const state: Selection = { ids: ['a', 'a~1'], anchor: 'a~1' }
    expect(pruneToVisible(['a', 'b', 'a~1'], state)).toBeNull()
  })

  it('still leaves the decision to the caller when the track is hidden altogether', () => {
    expect(pruneToVisible(['b'], { ids: ['a~1'], anchor: 'a~1' })).toBeNull()
  })
})

describe('rehomeCopies', () => {
  it('moves a selected second copy onto its track when the view shows each track once', () => {
    // Sorting by title collapses the playlist to one row per track: the copy that was picked
    // is gone but its track is not, and a selection naming no row would highlight nothing.
    expect(rehomeCopies(['a', 'b'], { ids: ['b', 'a~1'], anchor: 'a~1' })).toEqual({
      ids: ['b', 'a'],
      anchor: 'a',
    })
  })

  it('does nothing while the copy is still on screen', () => {
    expect(rehomeCopies(['a', 'b', 'a~1'], { ids: ['a~1'], anchor: 'a~1' })).toBeNull()
  })

  // A search that hides the whole track keeps the selection for when it is cleared: moved
  // onto the first copy meanwhile, clearing the search would highlight the wrong row.
  it('leaves the copy picked alone while the view shows neither of the rows of its track', () => {
    expect(rehomeCopies(['b'], { ids: ['a~1'], anchor: 'a~1' })).toBeNull()
  })

  it('never drops a selected row the view hides, which is for the filter and search rules to decide', () => {
    expect(rehomeCopies(['b'], { ids: ['a', 'b'], anchor: 'a' })).toBeNull()
  })
})

// A removal deselects, so the selection hops to a row that stays: ⌫ ⌫ ⌫ walks down the list.
describe('rowAfterRemoval', () => {
  it('lands on the first row below that stays, skipping the others that go', () => {
    expect(rowAfterRemoval(['a', 'b', 'c', 'd'], new Set(['b', 'c']), 1, 1)).toBe('d')
  })

  it('falls back to the nearest row above when nothing stays below', () => {
    expect(rowAfterRemoval(['a', 'b', 'c', 'd'], new Set(['c', 'd']), 2, 3)).toBe('b')
    expect(rowAfterRemoval(['a', 'b', 'c'], new Set(['a', 'c']), 2, 2)).toBe('b')
  })

  it('is null when every row goes', () => {
    expect(rowAfterRemoval(['a', 'b'], new Set(['a', 'b']), 0, 1)).toBeNull()
  })

  // The first of several doomed rows is where "above" starts and the last where "below"
  // does: a row between two doomed ones is not the nearest to either end.
  it('looks below the last doomed row before looking above the first', () => {
    expect(rowAfterRemoval(['a', 'b', 'c', 'd', 'e'], new Set(['b', 'd']), 1, 3)).toBe('e')
    expect(rowAfterRemoval(['a', 'b', 'c', 'd'], new Set(['b', 'd']), 1, 3)).toBe('a')
  })

  it('lands on the other copy of the track when only the second copy goes', () => {
    expect(rowAfterRemoval(['a', 'b', 'a~1'], new Set(['a~1']), 2, 2)).toBe('b')
    expect(rowAfterRemoval(['a', 'a~1'], new Set(['a~1']), 1, 1)).toBe('a')
  })

  // Row keys count the copies on screen, so the copy that stays is renamed once the other is
  // gone: named as it is now, the selection would point at a row the list no longer has.
  it('names the copy that stays by the key it will have once the copy above it is gone', () => {
    expect(rowAfterRemoval(['a', 'a~1', 'b'], new Set(['a']), 0, 0)).toBe('a')
    expect(rowAfterRemoval(['a', 'a~1', 'a~2', 'b'], new Set(['a~1']), 1, 1)).toBe('a~1')
    expect(rowAfterRemoval(['a', 'b', 'a~1'], new Set(['a', 'b']), 0, 1)).toBe('a')
  })

  it('keeps the key of a later copy whose earlier copies all stay', () => {
    expect(rowAfterRemoval(['a', 'b', 'a~1'], new Set(['b']), 1, 1)).toBe('a~1')
  })
})

// Row keys count the copies on screen, so a row that moves or leaves renames the other copies
// of its track: the selection has to go with the rows picked, not stay on their old names.
describe('followRows', () => {
  it('keeps the highlight on the copy moved above its other copy, which takes its key', () => {
    expect(
      followRows({ ids: ['a~1'], anchor: 'a~1' }, ['y', 'a', 'a~1'], ['y', 'a~1', 'a']),
    ).toEqual({ ids: ['a'], anchor: 'a' })
  })

  it('renames the copy left behind too when both are selected', () => {
    expect(
      followRows({ ids: ['a', 'a~1'], anchor: 'a' }, ['a', 'a~1', 'y'], ['a~1', 'y', 'a']),
    ).toEqual({ ids: ['a~1', 'a'], anchor: 'a~1' })
  })

  it('drops a selected row that leaves, so the copy taking its key is not selected in its place', () => {
    expect(followRows({ ids: ['a'], anchor: 'a' }, ['a', 'a~1', 'y'], ['a~1', 'y'])).toEqual({
      ids: [],
      anchor: null,
    })
    expect(followRows({ ids: ['y', 'a~1'], anchor: 'a~1' }, ['a', 'a~1', 'y'], ['a', 'y'])).toEqual(
      { ids: ['y'], anchor: 'y' },
    )
  })

  it('renames a selected copy when the copy above it leaves', () => {
    expect(followRows({ ids: ['a~1'], anchor: 'a~1' }, ['a', 'a~1', 'y'], ['a~1', 'y'])).toEqual({
      ids: ['a'],
      anchor: 'a',
    })
  })

  // A search keeps a selection it hid: those rows are not listed, so nothing renames them.
  it('leaves alone a selected row the list does not show', () => {
    expect(followRows({ ids: ['z', 'a'], anchor: 'z' }, ['a', 'y'], ['y'])).toEqual({
      ids: ['z'],
      anchor: 'z',
    })
  })

  it('is null when no selected row is renamed or leaves', () => {
    expect(followRows({ ids: ['y'], anchor: 'y' }, ['y', 'a', 'a~1'], ['a~1', 'y', 'a'])).toBeNull()
  })
})

// When the program does not take the move or the removal and the rows cannot be told apart
// any more, these are the tracks whose keys may name another copy.
describe('tracksRenamed', () => {
  it('names the track whose copies swap keys when one moves above the other', () => {
    expect(tracksRenamed(['y', 'a', 'a~1'], ['y', 'a~1', 'a'])).toEqual(['a'])
  })

  it('names no track when a copy moves without passing another copy of its track', () => {
    expect(tracksRenamed(['y', 'a', 'a~1'], ['a', 'y', 'a~1'])).toEqual([])
  })

  it('names the track of a row that leaves, once, even when the copy under it is renamed too', () => {
    expect(tracksRenamed(['a', 'a~1', 'y'], ['a~1', 'y'])).toEqual(['a'])
    expect(tracksRenamed(['a', 'y'], ['a'])).toEqual(['y'])
  })
})

describe('editScope', () => {
  const t = (id: string): TrackItem =>
    ({ id, inputPath: `/m/${id}.wav`, fileName: `${id}.wav` }) as TrackItem

  // The rows an EDIT acts on: a multi-selection, or the single selected row. This is
  // deliberately NOT the same rule as the bulk scope (which falls back to the whole visible
  // list when nothing is selected, so "fill all" with no selection still fills everything).
  // An edit with nothing selected has nothing to edit — falling back to "everything visible"
  // would let a stray ⌘Z or an erase-tags land on the entire crate.
  it('is the multi-selection when several rows are selected', () => {
    const [a, b, c] = [t('a'), t('b'), t('c')]
    expect(editScope([a, b], c)).toEqual([a, b])
  })

  it('is the single selected row when only one is selected', () => {
    const c = t('c')
    expect(editScope([], c)).toEqual([c])
    // A one-length "multi" selection is just the selected row; same answer either way.
    expect(editScope([c], c)).toEqual([c])
  })

  it('is empty when nothing is selected — never the whole visible list', () => {
    expect(editScope([], null)).toEqual([])
  })
})
