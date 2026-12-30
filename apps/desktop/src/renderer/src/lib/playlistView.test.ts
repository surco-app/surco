import { describe, expect, it, vi } from 'vitest'
import { ALL_TRACKS_ID } from '../../../shared/allTracks'
import type { DjProgram } from '../../../shared/djProgram'
import { MATCHING_ID } from '../../../shared/matching'
import { RECENTLY_ADDED_ID } from '../../../shared/recentlyAdded'
import { TO_REVIEW_ID } from '../../../shared/toReview'
import type { Settings, SourcePlaylistEntry } from '../../../shared/types'
import type { TrackItem } from '../types'
import {
  blockGroupsOf,
  blocksWith,
  distinctById,
  hasUnshownTracks,
  type ListScopeContext,
  listScopeFlags,
  type OpenPlaylistEditsContext,
  openPlaylistEditsOf,
  orderKeysOf,
  ownPositions,
  playlistMembership,
  playlistPositions,
  playlistView,
  renumberReason,
  rowKeys,
  rowsRepeat,
  seratoCrateSpansDisks,
  type ToolbarScopeContext,
  toolbarScopeFlags,
  trackIdOfKey,
} from './playlistView'
import { SOURCE_PROGRAMS } from './sourcePrograms'
import { EMPTY_FILTER } from './triage'

function track(id: string, inputPath: string): TrackItem {
  return { id, inputPath } as TrackItem
}

function entry(path: string | null, separator = false, linkId?: string): SourcePlaylistEntry {
  return { path, separator, meta: {}, linkId, contentId: linkId && `c-${linkId}` }
}

const A = track('a', '/m/A.wav')
const B = track('b', '/m/B.wav')
const C = track('c', '/m/C.wav')
const SEP = '/m/Blank Audio/_.mp3'

describe('playlistView', () => {
  it('finds a track a conversion moved under the path the playlist still lists', () => {
    const moved = { ...A, inputPath: '/m/A.aiff', movedFrom: ['/m/A.wav'] }
    expect(playlistView([moved], [entry('/m/A.wav')]).tracks).toEqual([moved])
    expect(playlistMembership([entry('/m/A.wav')])(moved)).toBe(true)
  })

  it('shows only the playlist tracks, in the playlist order, not the order they were loaded', () => {
    const view = playlistView([A, B, C], [entry('/m/C.wav'), entry('/m/A.wav')])
    expect(view.tracks.map((t) => t.id)).toEqual(['c', 'a'])
  })

  it('marks the track after each separator, so the list can draw the break', () => {
    const view = playlistView(
      [A, B],
      [entry('/m/A.wav', false, 'l1'), entry(SEP, true, 's1'), entry('/m/B.wav', false, 'l2')],
    )
    expect([...view.separatorBefore]).toEqual([['b', ['s1']]])
  })

  // A separator with no playlist row of its own is keyed by where it sits, not by its index
  // in the whole playlist: a row added higher up shifted every index below it and React
  // redrew each separator line as new.
  it('keys a separator without a row id the same after a row is added above it', () => {
    const before = playlistView([A, B, C], [entry('/m/A.wav'), entry(SEP, true), entry('/m/B.wav')])
    const after = playlistView(
      [A, B, C],
      [entry('/m/C.wav'), entry('/m/A.wav'), entry(SEP, true), entry('/m/B.wav')],
    )
    expect(after.separatorBefore.get('b')).toEqual(before.separatorBefore.get('b'))
  })

  // Separators can be moved and removed now; one hidden in a collapsed run, or one after the
  // last row, could never be reached. Each stays its own line.
  it('keeps every separator as its own line, side by side and after the last row', () => {
    const view = playlistView(
      [A, B],
      [
        entry(SEP, true, 's0'),
        entry('/m/A.wav', false, 'l1'),
        entry(SEP, true, 's1'),
        entry(SEP, true, 's2'),
        entry('/m/B.wav', false, 'l2'),
        entry(SEP, true, 's3'),
      ],
    )
    expect(Object.fromEntries(view.separatorBefore)).toEqual({ a: ['s0'], b: ['s1', 's2'] })
    expect(view.trailingSeparators).toEqual(['s3'])
  })

  // A track shown once stands for its first row in the playlist: that is the row a drag
  // moves, and the entry another playlist links to when it is copied.
  it('gives each shown track the moment its program added it, whichever way the program says it', () => {
    const view = playlistView(
      [A, B, C],
      [
        { ...entry('/m/A.wav'), meta: { dateAdded: '2026-05-02' } },
        { ...entry('/m/B.wav'), meta: { addedAt: 1_700_000_000_000 } },
        entry('/m/C.wav'),
      ],
    )
    expect(view.addedOf).toEqual(
      new Map([
        ['a', new Date(2026, 4, 2).getTime()],
        ['b', 1_700_000_000_000],
      ]),
    )
  })

  // rekordbox stores the day it added a track with no time. Read as UTC midnight, the column,
  // which shows local days, would say the day before anywhere west of UTC, and the sort by date
  // would disagree with what the cells say.
  it('reads a date with no time as that day where the DJ is', () => {
    const view = playlistView([A], [{ ...entry('/m/A.wav'), meta: { dateAdded: '2024-03-05' } }])
    const added = new Date(view.addedOf.get('a') ?? Number.NaN)
    expect([added.getFullYear(), added.getMonth(), added.getDate(), added.getHours()]).toEqual([
      2024, 2, 5, 0,
    ])
  })

  it('still reads a date with its time as the moment it names', () => {
    const view = playlistView(
      [A],
      [{ ...entry('/m/A.wav'), meta: { dateAdded: '2024-03-05T10:20:30Z' } }],
    )
    expect(view.addedOf.get('a')).toBe(Date.parse('2024-03-05T10:20:30Z'))
  })

  // A track never played, or whose program keeps no count, has no entry: a 0 would claim
  // something the program never said and would sort it among the played ones.
  it('gives each shown track the plays its program counts, and none where it has no count', () => {
    const view = playlistView(
      [A, B],
      [{ ...entry('/m/A.wav'), meta: { playCount: 41 } }, entry('/m/B.wav')],
    )
    expect(view.playsOf).toEqual(new Map([['a', 41]]))
  })

  it('takes the plays of a repeated track from its first row, as every other value of it', () => {
    const view = playlistView(
      [A],
      [
        { ...entry('/m/A.wav', false, 'l1'), meta: { playCount: 41 } },
        { ...entry('/m/A.wav', false, 'l2'), meta: { playCount: 7 } },
      ],
      null,
      { repeats: true },
    )
    expect(view.playsOf).toEqual(new Map([['a', 41]]))
  })

  // The layout is kept when no row moved, and a count that went up moves none: carried over
  // with the layout, the list would go on showing the old number.
  it('refreshes the plays when only the counts change', () => {
    const entries = [{ ...entry('/m/A.wav'), meta: { playCount: 41 } }]
    const before = playlistView([A], entries)
    entries[0] = { ...entries[0], meta: { playCount: 42 } }
    const after = playlistView([A], entries, before)
    expect(after.ids).toBe(before.ids)
    expect(after.playsOf).toEqual(new Map([['a', 42]]))
  })

  it('gathers the plays by year of each track', () => {
    const view = playlistView(
      [A, B],
      [{ ...entry('/m/A.wav'), meta: { playsByYear: { 2025: 2, 2026: 3 } } }, entry('/m/B.wav')],
    )
    expect(view.playsByYearOf).toEqual(new Map([['a', { 2025: 2, 2026: 3 }]]))
  })

  it('follows a new night without laying the playlist out again', () => {
    const entries: SourcePlaylistEntry[] = [
      { ...entry('/m/A.wav'), meta: { playsByYear: { 2025: 2, 2026: 3 } } },
    ]
    const before = playlistView([A], entries)
    entries[0] = { ...entries[0], meta: { playsByYear: { 2025: 2, 2026: 3, 2027: 1 } } }
    const after = playlistView([A], entries, before)
    expect(after.ids).toBe(before.ids)
    expect(after.playsByYearOf).toEqual(new Map([['a', { 2025: 2, 2026: 3, 2027: 1 }]]))
  })

  it('gives each shown track the collection entry of its first row', () => {
    const view = playlistView(
      [A, B],
      [
        entry('/m/A.wav', false, 'l1'),
        entry('/m/B.wav', false, 'l2'),
        entry('/m/A.wav', false, 'l3'),
      ],
    )
    expect(Object.fromEntries(view.contentOf)).toEqual({ a: 'c-l1', b: 'c-l2' })
  })

  // A separator before a row Surco does not show (a missing file) still breaks the set; it
  // is drawn above the next row that is shown.
  it('carries a separator over a row the list does not show', () => {
    const view = playlistView(
      [A, B],
      [
        entry('/m/A.wav', false, 'l1'),
        entry(SEP, true, 's1'),
        entry('/m/gone.wav', false, 'l2'),
        entry('/m/B.wav', false, 'l3'),
      ],
    )
    expect(Object.fromEntries(view.separatorBefore)).toEqual({ b: ['s1'] })
  })

  it('shows a track the playlist holds twice at both places, as the DJ program lists it', () => {
    const view = playlistView(
      [A, B],
      [entry('/m/A.wav'), entry('/m/B.wav'), entry('/m/A.wav')],
      null,
      { repeats: true },
    )
    expect(view.tracks.map((t) => t.id)).toEqual(['a', 'b', 'a'])
  })

  // All tracks, a smart list, a Music playlist: there a row is its track, and a second row
  // would be the same track selected, counted and edited twice.
  it('shows a track once, at its first place, in a list where a row is its track', () => {
    const view = playlistView(
      [A, B, C],
      [
        entry('/m/A.wav', false, 'l1'),
        entry('/m/B.wav', false, 'l2'),
        entry(SEP, true, 's1'),
        entry('/m/A.wav', false, 'l3'),
        entry('/m/C.wav', false, 'l4'),
      ],
    )
    expect(view.tracks.map((t) => t.id)).toEqual(['a', 'b', 'c'])
    expect(view.ids).toEqual(['a', 'b', 'c'])
    expect(Object.fromEntries(view.rowLinkOf)).toEqual({ a: 'l1', b: 'l2', c: 'l4' })
    expect(Object.fromEntries(view.separatorBefore)).toEqual({ c: ['s1'] })
  })

  // The tree that says a list is smart can land after its rows: the same entries are then
  // laid out the other way, and the keys kept from before would name rows no longer shown.
  it('lays the playlist out again when its repeats stop being rows', () => {
    const entries = [entry('/m/A.wav', false, 'l1'), entry('/m/A.wav', false, 'l2')]
    const before = playlistView([A], entries, null, { repeats: true })
    const after = playlistView([A], entries, before)
    expect(after.ids).toEqual(['a'])
    expect(Object.fromEntries(after.rowLinkOf)).toEqual({ a: 'l1' })
  })

  it('knows the playlist row behind each repeat, so a drag moves the copy grabbed and not all of them', () => {
    const view = playlistView(
      [A, B],
      [
        entry('/m/A.wav', false, 'l1'),
        entry('/m/B.wav', false, 'l2'),
        entry('/m/A.wav', false, 'l3'),
      ],
      null,
      { repeats: true },
    )
    expect(Object.fromEntries(view.rowLinkOf)).toEqual({ a: 'l1', b: 'l2', 'a~1': 'l3' })
  })

  it('finds a track whose path the NAS spells decomposed, whichever side holds the decomposed form', () => {
    const view = playlistView(
      [track('n', '/m/Niña.wav'), track('m', '/m/Cañon.wav')],
      [entry('/m/Niña.wav'), entry('/m/Cañon.wav')],
    )
    expect(view.tracks.map((t) => t.id)).toEqual(['n', 'm'])
  })

  // No row to draw a break above, but the separators are still the playlist's: they stay as
  // trailing lines so they can be dragged or removed.
  it('shows no rows for a playlist of only separators, keeping them as trailing lines', () => {
    const view = playlistView([A], [entry(SEP, true, 's1'), entry(SEP, true, 's2')])
    expect(view.tracks).toEqual([])
    expect(view.separatorBefore.size).toBe(0)
    expect(view.trailingSeparators).toEqual(['s1', 's2'])
  })

  it('skips rows not loaded yet instead of holding a gap', () => {
    const view = playlistView([B], [entry('/m/A.wav'), entry('/m/B.wav'), entry(null)])
    expect(view.tracks.map((t) => t.id)).toEqual(['b'])
  })

  // A conversion that is not in place leaves the input where it was and repoints the
  // rekordbox row at the output, so the re-read playlist names the converted file.
  it('shows a converted track where the playlist now names its output', () => {
    const converted = { ...track('a', '/m/A.wav'), outputPath: '/out/A.aiff' } as TrackItem
    const view = playlistView([converted, B], [entry('/out/A.aiff'), entry('/m/B.wav')])
    expect(view.tracks.map((t) => t.id)).toEqual(['a', 'b'])
  })

  it('prefers the track loaded from a file over one that converted into it', () => {
    const converted = { ...track('a', '/m/A.wav'), outputPath: '/m/B.wav' } as TrackItem
    const view = playlistView([converted, B], [entry('/m/B.wav')])
    expect(view.tracks.map((t) => t.id)).toEqual(['b'])
  })

  // Every metadata flush hands a new track list; with 8000 tracks the list, its filters and
  // the cue lookups all key on the playlist's layout, and a new one rebuilt them on each edit.
  it('keeps the layout of the previous view across a flush that moves no track', () => {
    const entries = [
      entry('/m/A.wav', false, 'l1'),
      entry(SEP, true, 's1'),
      entry('/m/B.wav', false, 'l2'),
    ]
    const before = playlistView([A, B], entries)
    const edited = { ...A, listLabel: 'edited' } as TrackItem
    const after = playlistView([edited, B], entries, before)
    expect(after.tracks).toEqual([edited, B])
    expect(after.ids).toBe(before.ids)
    expect(after.contentOf).toBe(before.contentOf)
    expect(after.separatorBefore).toBe(before.separatorBefore)
    expect(after.rowLinkOf).toBe(before.rowLinkOf)
    expect(after.pathOf).toBe(before.pathOf)
  })

  it('lays the playlist out again when a flush renames a track it shows', () => {
    const entries = [entry('/m/A.wav', false, 'l1'), entry('/m/B.wav', false, 'l2')]
    const before = playlistView([A, B], entries)
    const renamed = { ...A, inputPath: '/m/A.aiff', movedFrom: ['/m/A.wav'] }
    const after = playlistView([renamed, B], entries, before)
    expect(after.pathOf.get('a')).toBe('/m/A.aiff')
    expect(after.contentOf).not.toBe(before.contentOf)
  })

  it('shows a track again in every Matching block it belongs to, so each block reads whole', () => {
    const D = track('d', '/m/D.wav')
    const entries = [
      entry('/m/A.wav'),
      entry('/m/B.wav'),
      entry('/m/C.wav'),
      entry(SEP, true, 's1'),
      entry('/m/C.wav'),
      entry('/m/D.wav'),
    ]
    const view = playlistView([A, B, C, D], entries, null, { repeats: true })
    expect(view.tracks.map((t) => t.id)).toEqual(['a', 'b', 'c', 'c', 'd'])
    expect(view.separatorBefore.has('c~1')).toBe(true)
    expect(view.separatorBefore.has('c')).toBe(false)
  })

  it('lays the playlist out again when its rows change', () => {
    const before = playlistView([A, B], [entry('/m/A.wav', false, 'l1')])
    const after = playlistView([A, B], [entry('/m/A.wav', false, 'l1')], before)
    expect(after.contentOf).not.toBe(before.contentOf)
  })
})

describe('playlistMembership', () => {
  // The background sweeps keep the open playlist's work and set the rest aside: a track the
  // playlist reaches through its converted file, or under the NAS's decomposed spelling, is
  // still that playlist's work and must not be set aside.
  it('finds a track by its input or its output, whatever the spelling', () => {
    const inPlaylist = playlistMembership([entry('/m/Niña.wav'), entry('/out/A.aiff')])
    expect(inPlaylist(track('n', '/m/Niña.wav'))).toBe(true)
    expect(inPlaylist({ ...track('a', '/m/A.wav'), outputPath: '/out/A.aiff' })).toBe(true)
    expect(inPlaylist(B)).toBe(false)
  })

  // A separator is rekordbox's blank-audio file, not a track of the set.
  it('leaves the separator file out', () => {
    expect(playlistMembership([entry(SEP, true)])(track('s', SEP))).toBe(false)
  })
  // The sweeps ask about every loaded track on every flush; a track that did not change
  // must not have its paths spelled again each time.
  it('spells the paths of a track it already asked about only once', () => {
    const inPlaylist = playlistMembership([entry('/m/A.wav')])
    const moved = { ...B, movedFrom: ['/m/old.wav'], outputPath: '/out/B.aiff' }
    inPlaylist(moved)
    const normalize = vi.spyOn(String.prototype, 'normalize')
    try {
      expect(inPlaylist(moved)).toBe(false)
      expect(normalize).not.toHaveBeenCalled()
    } finally {
      normalize.mockRestore()
    }
  })
})

describe('blockGroupsOf', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }))
  const breaks = new Map([['c', ['s1']]])
  const ids = (groups: { id: string }[][]) => groups.map((g) => g.map((r) => r.id))

  it('keeps every block a chosen track belongs to, whole and apart', () => {
    expect(ids(blockGroupsOf(rows, breaks, new Set(['b']), true))).toEqual([['a', 'b']])
    expect(ids(blockGroupsOf(rows, breaks, new Set(['b', 'd']), true))).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ])
  })

  it('keeps every block while none is chosen in the list, so the playlist is never empty', () => {
    expect(ids(blockGroupsOf(rows, breaks, new Set(['elsewhere']), true))).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ])
  })

  describe('with a track in two blocks', () => {
    const repeated = ['a', 'c', 'c', 'd'].map((id) => ({ id }))
    const repeatedBreaks = new Map([['c~1', ['s1']]])

    it('keeps it in every block that holds it where the program takes repeats, so each of its pairs stays whole', () => {
      expect(ids(blockGroupsOf(repeated, repeatedBreaks, new Set(['c']), true))).toEqual([
        ['a', 'c'],
        ['c', 'd'],
      ])
    })

    it('joins the blocks it links where the program holds a track once, so no pair is left with a lone track', () => {
      expect(ids(blockGroupsOf(repeated, repeatedBreaks, new Set(['c']), false))).toEqual([
        ['a', 'c', 'd'],
      ])
    })
  })

  it('puts a track once in its block, since two rows of one pair are one track to mix', () => {
    const doubled = ['a', 'a', 'b'].map((id) => ({ id }))
    expect(ids(blockGroupsOf(doubled, new Map(), new Set(), true))).toEqual([['a', 'b']])
  })
})

describe('rowKeys', () => {
  it('keys each repeat of a track apart, so React and the separators can tell the rows apart', () => {
    expect(rowKeys(['a', 'c', 'c', 'c'].map((id) => ({ id })))).toEqual(['a', 'c', 'c~1', 'c~2'])
  })
})

describe('trackIdOfKey', () => {
  it('names the track behind any copy of it, so a row can be dragged or focused apart and still act on its track', () => {
    expect(rowKeys(['a', 'c', 'c', 'c'].map((id) => ({ id }))).map(trackIdOfKey)).toEqual([
      'a',
      'c',
      'c',
      'c',
    ])
  })
})

// The playlist's lines as a drop and ⌥⌘↑/↓ count them, separators included.
describe('orderKeysOf', () => {
  it('puts each separator before its row and the trailing ones last', () =>
    expect(orderKeysOf(['a', 'b'], new Map([['b', ['s1']]]), ['s2'])).toEqual([
      'a',
      's1',
      'b',
      's2',
    ]))
})

// The number on a row is where the track sits in the playlist, the one a DJ reads off
// rekordbox, so a search or a filter must not renumber what is left on screen.
describe('playlistPositions', () => {
  const ids = (list: string[]) => list.map((id) => ({ id }))

  it('numbers every row of the playlist from one', () => {
    expect(playlistPositions(ids(['a', 'b', 'c']), ids(['a', 'b', 'c']))).toEqual([1, 2, 3])
  })

  it('keeps the playlist number of the rows a search leaves on screen', () => {
    expect(playlistPositions(ids(['a', 'b', 'c', 'd']), ids(['b', 'd']))).toEqual([2, 4])
  })

  it('numbers each repeat of a track by its own place', () => {
    expect(playlistPositions(ids(['a', 'c', 'b', 'c']), ids(['c', 'b', 'c']))).toEqual([2, 3, 4])
  })

  it('leaves a row the playlist does not hold without a number', () => {
    expect(playlistPositions(ids(['a', 'b']), ids(['x', 'b']))).toEqual([undefined, 2])
  })
})

describe('ownPositions', () => {
  const ids = (list: string[]) => list.map((id) => ({ id }))

  it('gives each copy of a repeated track its own place, in the order the playlist holds them, however the list is sorted', () => {
    expect(ownPositions(ids(['a', 'b', 'a']), ids(['b', 'a', 'a']))).toEqual([2, 1, 3])
  })
})

describe('distinctById', () => {
  it('keeps the first row of each track, so counts and bulk actions see a track once', () => {
    expect(distinctById(['a', 'c', 'c', 'd'].map((id) => ({ id }))).map((r) => r.id)).toEqual([
      'a',
      'c',
      'd',
    ])
  })

  it('hands back the same list when nothing repeats, so the memoized rows keep their input', () => {
    const rows = ['a', 'b'].map((id) => ({ id }))
    expect(distinctById(rows)).toBe(rows)
  })
})

describe('blocksWith with a track in two blocks', () => {
  it('reads the break before the second row of a repeated track', () => {
    const rows = ['a', 'c', 'c', 'd'].map((id) => ({ id }))
    const breaks = new Map([['c~1', ['s1']]])
    expect(blocksWith(rows, breaks, (r) => r.id === 'd').rows.map((r) => r.id)).toEqual(['c', 'd'])
  })

  it('keys the kept breaks by the rows left, so a search never splits a block', () => {
    const rows = ['a', 'c', 'c', 'd', 'e', 'c'].map((id) => ({ id }))
    const breaks = new Map([
      ['c~1', ['s1']],
      ['e', ['s2']],
    ])
    const found = blocksWith(rows, breaks, (r) => r.id === 'd' || r.id === 'e')
    expect(found.rows.map((r) => r.id)).toEqual(['c', 'd', 'e', 'c'])
    expect([...found.separatorBefore]).toEqual([['e', ['s2']]])
  })
})

describe('blocksWith', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }))
  const breaks = new Map([['c', ['s1']]])

  it('shows a searched track with every partner in its block, since the block is the match', () => {
    expect(blocksWith(rows, breaks, (r) => r.id === 'd').rows.map((r) => r.id)).toEqual(['c', 'd'])
  })

  it('shows nothing when no track is found, so an empty search result stays empty', () => {
    expect(blocksWith(rows, breaks, () => false).rows).toEqual([])
  })
})

describe('blocksWith with rows a filter hides', () => {
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id }))
  const breaks = new Map([
    ['c', ['s1']],
    ['e', ['s2']],
  ])
  const shown = (r: { id: string }) => r.id !== 'c'

  it('moves the break of a hidden head onto the first row its block still shows, so two blocks never read as one', () => {
    const found = blocksWith(rows, breaks, () => true, shown)
    expect(found.rows.map((r) => r.id)).toEqual(['a', 'b', 'd', 'e', 'f'])
    expect([...found.separatorBefore]).toEqual([
      ['d', ['s1']],
      ['e', ['s2']],
    ])
  })

  it('drops a block whose rows the filter hides all, with its break', () => {
    const found = blocksWith(
      rows,
      breaks,
      () => true,
      (r) => r.id !== 'c' && r.id !== 'd',
    )
    expect(found.rows.map((r) => r.id)).toEqual(['a', 'b', 'e', 'f'])
    expect([...found.separatorBefore]).toEqual([['e', ['s2']]])
  })

  it('searches only the rows the filter shows, and draws no break before the first block found', () => {
    const found = blocksWith(rows, breaks, (r) => r.id === 'd' || r.id === 'e', shown)
    expect(found.rows.map((r) => r.id)).toEqual(['d', 'e', 'f'])
    expect([...found.separatorBefore]).toEqual([['e', ['s2']]])
    expect(blocksWith(rows, breaks, (r) => r.id === 'c', shown).rows).toEqual([])
  })

  it('keys the moved break by the rows left when a repeated track is hidden', () => {
    const repeated = ['a', 'c', 'c', 'd', 'e', 'c'].map((id) => ({ id }))
    const found = blocksWith(
      repeated,
      new Map([
        ['c~1', ['s1']],
        ['e', ['s2']],
      ]),
      () => true,
      (r) => r.id !== 'c',
    )
    expect(found.rows.map((r) => r.id)).toEqual(['a', 'd', 'e'])
    expect([...found.separatorBefore]).toEqual([
      ['d', ['s1']],
      ['e', ['s2']],
    ])
  })
})

describe('listScopeFlags', () => {
  const files = [A, B]
  const scope = (over: Partial<ReturnType<typeof playlistView>> = {}) => ({
    ...playlistView([A, B, C], [entry('/m/C.wav'), entry('/m/A.wav')]),
    ...over,
  })
  const playlist = { id: 'p1', name: 'Set', folders: [] }
  const ctx = (over: Partial<ListScopeContext> = {}): ListScopeContext => ({
    playlistScope: null,
    pickedSort: 'import',
    pickedPlaysYears: [],
    playYears: [],
    browser: { source: null, playlist: null, entries: undefined },
    checkedPlaylist: null,
    scopeRows: files,
    filesView: files,
    tracks: [A, B, C],
    showListPositions: true,
    autoAnalyze: false,
    filterSelection: EMPTY_FILTER,
    librarySource: null,
    sourceProgram: null,
    selectedTracks: [],
    decksLoaded: false,
    inPlayer: false,
    ...over,
  })

  // Sorting by date added needs dates to sort by: a list without them (Files, or a
  // playlist whose program keeps none) would sort into noise, so it falls back to import.
  // A view reopened on fit has no deck to rank against until a track is loaded on one.
  it('sorts by fit only while a deck holds a track', () => {
    expect(listScopeFlags(ctx({ pickedSort: 'fit' })).sortBy).toBe('import')
    expect(listScopeFlags(ctx({ pickedSort: 'fit', decksLoaded: true })).sortBy).toBe('fit')
  })

  // A view saved sorted by plays can reopen on a playlist nobody has played: it reads in its
  // own order there instead of claiming an order by a value no row has.
  it('sorts by plays only where the playlist has a track with plays', () => {
    const unplayed = listScopeFlags(ctx({ pickedSort: 'plays', playlistScope: scope() }))
    expect(unplayed.sortBy).toBe('import')
    expect(unplayed.hasPlays).toBe(false)
    const played = scope({ playsOf: new Map([['a', 3]]) })
    const flags = listScopeFlags(ctx({ pickedSort: 'plays', playlistScope: played }))
    expect(flags.sortBy).toBe('plays')
    expect(flags.hasPlays).toBe(true)
  })

  describe('the year of the plays', () => {
    const played = scope({
      playsOf: new Map([['a', 4]]),
      playsByYearOf: new Map([['a', { 2023: 4 }]]),
    })
    const flags = (over: Partial<ListScopeContext> = {}) =>
      listScopeFlags(
        ctx({
          playlistScope: played,
          pickedSort: 'plays',
          pickedPlaysYears: [2026],
          playYears: [2026, 2023],
          ...over,
        }),
      )

    it('holds the year only while the order is the plays', () => {
      expect(flags({ pickedPlaysYears: [2023] }).playsYears).toEqual([2023])
      expect(flags({ pickedSort: 'bpm', pickedPlaysYears: [2023] }).playsYears).toEqual([])
    })

    it('keeps the year in a playlist where nothing sounded that year, which is the one to look for', () => {
      expect(flags()).toMatchObject({ sortBy: 'plays', playsYears: [2026] })
    })

    it('reads a remembered year as all time once the library has no plays in it', () => {
      for (const playYears of [[2023], []])
        expect(flags({ playYears })).toMatchObject({ sortBy: 'plays', playsYears: [] })
    })

    it('reads all time in the player, which has no menu to name a year', () => {
      expect(flags({ inPlayer: true })).toMatchObject({ sortBy: 'plays', playsYears: [] })
    })

    it('holds a remembered year while the years of the library are read', () => {
      expect(flags({ playYears: undefined }).playsYears).toEqual([2026])
    })

    it('keeps the years that still have plays when one of those picked no longer does', () => {
      expect(flags({ pickedPlaysYears: [2026, 2024, 2023] }).playsYears).toEqual([2026, 2023])
    })
  })

  it('sorts by date added only where the playlist carries the dates', () => {
    expect(listScopeFlags(ctx({ pickedSort: 'dateAdded' })).sortBy).toBe('import')
    const dated = scope({ addedOf: new Map([['a', 1]]) })
    const flags = listScopeFlags(ctx({ pickedSort: 'dateAdded', playlistScope: dated }))
    expect(flags.sortBy).toBe('dateAdded')
    expect(flags.hasAddedDates).toBe(true)
    expect(listScopeFlags(ctx({ pickedSort: 'name' })).sortBy).toBe('name')
  })

  // The sidebar counts what the open place holds: the whole collection of a library, the
  // working list in Files.
  it('counts the library collection in a library and the working list in Files', () => {
    expect(listScopeFlags(ctx()).listedCount).toBe(2)
    expect(
      listScopeFlags(ctx({ browser: { source: 'rekordbox', playlist: null, entries: undefined } }))
        .listedCount,
    ).toBe(3)
  })

  // "The files are away" is only said once the playlist was checked and it lists real rows
  // none of which loaded; while it loads, or for a playlist of separators only, it is empty
  // for another reason.
  it('reports the files away only for a checked playlist with real rows and none shown', () => {
    const open = { source: 'rekordbox' as const, playlist, entries: [entry('/m/X.wav')] }
    const away = ctx({ browser: open, checkedPlaylist: 'rekordbox:p1', scopeRows: [] })
    expect(listScopeFlags(away).filesAway).toBe(true)
    expect(listScopeFlags({ ...away, checkedPlaylist: null }).filesAway).toBe(false)
    expect(listScopeFlags({ ...away, scopeRows: [A] }).filesAway).toBe(false)
    expect(
      listScopeFlags({ ...away, browser: { ...open, entries: [entry(null, true)] } }).filesAway,
    ).toBe(false)
  })

  // The view key follows the playlist once its rows are applied, so the order held for the
  // selected row does not carry over while the next playlist's entries load.
  it('keys the open playlist only once its rows are applied', () => {
    const open = { source: 'rekordbox' as const, playlist, entries: [] }
    expect(listScopeFlags(ctx({ browser: open })).openPlaylistId).toBe('')
    expect(listScopeFlags(ctx({ browser: open, playlistScope: scope() })).openPlaylistId).toBe('p1')
  })

  // listPositions is memoized on numberedTracks: handing back the playlist's or the
  // working list's own array keeps it from recounting on every render.
  it('numbers the import order with the very array the list is drawn from', () => {
    const applied = scope()
    expect(listScopeFlags(ctx({ playlistScope: applied })).numberedTracks).toBe(applied.tracks)
    expect(listScopeFlags(ctx()).numberedTracks).toBe(files)
    const library = { source: 'rekordbox' as const, playlist: null, entries: undefined }
    expect(listScopeFlags(ctx({ browser: library })).numberedTracks).toBeUndefined()
  })

  // Numbers mean the place in the import order: hidden when turned off, when another sort
  // is on, and in Matching and To review, whose rows are pairs and leftovers, not an order.
  it('drops the numbers when they would not be the import order', () => {
    expect(listScopeFlags(ctx({ showListPositions: false })).numberedTracks).toBeUndefined()
    expect(listScopeFlags(ctx({ pickedSort: 'name' })).numberedTracks).toBeUndefined()
    for (const id of [MATCHING_ID, TO_REVIEW_ID]) {
      const open = { source: 'rekordbox' as const, playlist: { ...playlist, id }, entries: [] }
      expect(
        listScopeFlags(ctx({ browser: open, playlistScope: scope() })).numberedTracks,
      ).toBeUndefined()
    }
  })

  // Grids and the library comparison run with the analysis: by themselves with auto-analyze,
  // once Analyze is pressed, or while their own filter asks for them.
  it('measures grids and the library copy with the analysis or their own filter', () => {
    const idle = listScopeFlags(ctx())
    expect([idle.measuringGrid, idle.measuringLibrary]).toEqual([false, false])
    const all = listScopeFlags(ctx({ autoAnalyze: true }))
    expect([all.measuringGrid, all.measuringLibrary]).toEqual([true, true])
    const grid = listScopeFlags(ctx({ filterSelection: { ...EMPTY_FILTER, attention: 'badGrid' } }))
    expect([grid.measuringGrid, grid.measuringLibrary]).toEqual([true, false])
    const library = listScopeFlags(
      ctx({ filterSelection: { ...EMPTY_FILTER, library: 'betterThanLibrary' } }),
    )
    expect([library.measuringGrid, library.measuringLibrary]).toEqual([false, true])
  })

  // The comparison is against the Apple Music copy of a file Surco converts, so it exists
  // only in Files with Apple Music as the destination library.
  it('compares with the library copy only in Files sending to Apple Music', () => {
    expect(listScopeFlags(ctx({ librarySource: 'appleMusic' })).comparesLibraryCopy).toBe(true)
    expect(listScopeFlags(ctx({ librarySource: 'engineDj' })).comparesLibraryCopy).toBe(false)
    const library = { source: 'rekordbox' as const, playlist: null, entries: undefined }
    expect(
      listScopeFlags(ctx({ librarySource: 'appleMusic', browser: library })).comparesLibraryCopy,
    ).toBe(false)
  })

  // Cues belong to a DJ program's playlist once its rows are on screen; the batch cue
  // strip needs more than one picked row on top of that.
  it('opens cues on an applied DJ playlist and the batch strip for several rows', () => {
    const open = { source: 'rekordbox' as const, playlist, entries: [] }
    const applied = ctx({ browser: open, playlistScope: scope(), sourceProgram: 'rekordbox' })
    expect(listScopeFlags(applied).cuesOpen).toBe(true)
    expect(listScopeFlags(applied).batchCuesShown).toBe(false)
    expect(listScopeFlags({ ...applied, selectedTracks: [A, C] }).batchCuesShown).toBe(true)
    expect(listScopeFlags({ ...applied, sourceProgram: null }).cuesOpen).toBe(false)
    expect(listScopeFlags({ ...applied, playlistScope: null }).cuesOpen).toBe(false)
    expect(
      listScopeFlags({ ...applied, browser: { ...open, playlist: null }, selectedTracks: [A, C] })
        .batchCuesShown,
    ).toBe(false)
  })
})

describe('toolbarScopeFlags', () => {
  const settings = (over: Partial<Settings>): Settings =>
    ({ autoMatch: true, searchProviders: ['discogs'], discogsToken: '', ...over }) as Settings
  const ctx = (over: Partial<ToolbarScopeContext> = {}): ToolbarScopeContext => ({
    wholeCollection: false,
    bulkTracks: [A, B],
    selectedTracks: [B],
    scopeTracks: [A, B],
    settings: settings({}),
    eligibleCount: 2,
    batching: false,
    ...over,
  })

  // autoMatchable is memoized on these tracks: the toolbar must get the list's own array,
  // the rows on screen in any list, and only the picked ones in a whole collection, where one
  // press would send thousands of searches.
  it('matches over the rows on screen, and only the picked ones in a whole collection', () => {
    const list = ctx()
    expect(toolbarScopeFlags(list).autoMatchButtonTracks).toBe(list.bulkTracks)
    const all = ctx({ wholeCollection: true })
    expect(toolbarScopeFlags(all).autoMatchButtonTracks).toBe(all.selectedTracks)
  })

  // With auto-match on and no way to run it, the button becomes the "add a token" fix, but
  // only when there are tracks to match.
  it('asks for a token only when auto-match is on, cannot run and has tracks', () => {
    expect(toolbarScopeFlags(ctx()).needsToken).toBe(true)
    expect(toolbarScopeFlags(ctx({ scopeTracks: [] })).needsToken).toBe(false)
    expect(toolbarScopeFlags(ctx({ settings: settings({ autoMatch: false }) })).needsToken).toBe(
      false,
    )
    expect(toolbarScopeFlags(ctx({ settings: settings({ discogsToken: 'tok' }) })).needsToken).toBe(
      false,
    )
    expect(toolbarScopeFlags(ctx({ settings: null })).needsToken).toBe(false)
  })

  // The missing token is Discogs's: Beatport without an account can't run either, but no
  // token would fix that, so nothing is missing while Discogs is not a source.
  it('reports the token missing only while Discogs is a source and has no token', () => {
    expect(toolbarScopeFlags(ctx({ settings: settings({ autoMatch: false }) })).tokenMissing).toBe(
      true,
    )
    expect(
      toolbarScopeFlags(ctx({ settings: settings({ searchProviders: ['beatport'] }) }))
        .tokenMissing,
    ).toBe(false)
    expect(toolbarScopeFlags(ctx({ settings: null })).tokenMissing).toBe(false)
  })

  // Convert all needs something ready and no conversion already writing the files.
  it('converts all only with ready tracks and no batch running', () => {
    expect(toolbarScopeFlags(ctx()).canProcessAll).toBe(true)
    expect(toolbarScopeFlags(ctx({ eligibleCount: 0 })).canProcessAll).toBe(false)
    expect(toolbarScopeFlags(ctx({ batching: true })).canProcessAll).toBe(false)
  })
})

describe('openPlaylistEditsOf', () => {
  const crate = { id: 'p1', name: 'Friday', folders: [] }
  const applied = playlistView([A], [entry('/m/A.wav', false, 'l1')])
  const ctx = (
    program: DjProgram | null,
    over: Partial<OpenPlaylistEditsContext> = {},
  ): OpenPlaylistEditsContext => ({
    editableSource: program,
    sourceProgram: program,
    sourceEdit: program && SOURCE_PROGRAMS[program].edit,
    browser: { playlist: crate },
    playlistScope: applied,
    cuesOpen: false,
    openSmart: false,
    surcoSmart: false,
    folderRows: false,
    selectedContentId: undefined,
    sortBy: 'import',
    search: '',
    filterActive: false,
    ...over,
  })

  // An open playlist of rekordbox, Traktor (once saveable), Serato or VirtualDJ is the DJ's
  // own crate: its rows may be taken out and dragged into another order, and those edits
  // land in the program.
  it.each(['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj'] as const)(
    'lets the DJ take rows out of a %s crate and reorder it',
    (program) => {
      const edits = openPlaylistEditsOf(ctx(program))
      expect(edits.editableOpen).toBe(true)
      expect(edits.crateOpen).toBe(true)
      expect(edits.removablePlaylist).toBe(crate)
      expect(edits.reorderEnabled).toBe(true)
    },
  )

  // Traktor before its collection is confirmed, Apple Music and the files: nothing open is
  // a crate Surco writes, so a remove there only drops rows from Surco's list.
  it('edits no crate in a program Surco cannot write to', () => {
    for (const edits of [
      openPlaylistEditsOf({ ...ctx('traktor'), editableSource: null }),
      openPlaylistEditsOf(ctx(null)),
    ]) {
      expect(edits.editableOpen).toBe(false)
      expect(edits.crateOpen).toBe(false)
      expect(edits.removablePlaylist).toBeNull()
      expect(edits.reorderEnabled).toBe(false)
    }
  })

  // Until the playlist's rows are applied the list shows none of them: an edit then would
  // name rows the DJ has not seen.
  it('edits nothing in a playlist whose rows have not arrived', () => {
    const edits = openPlaylistEditsOf(ctx('rekordbox', { playlistScope: null }))
    expect(edits.editableOpen).toBe(false)
    expect(edits.otherOpen).toBe(false)
    expect(openPlaylistEditsOf(ctx('rekordbox', { browser: { playlist: null } })).crateOpen).toBe(
      false,
    )
  })

  // Smart playlists are rebuilt by the program from their rules; Recently added, All tracks,
  // Matching and To review are views Surco draws. Taking a row out or reordering one would
  // edit no playlist the DJ made.
  it.each([RECENTLY_ADDED_ID, ALL_TRACKS_ID, MATCHING_ID, TO_REVIEW_ID])(
    'treats %s as no crate',
    (id) => {
      const edits = openPlaylistEditsOf(
        ctx('rekordbox', { browser: { playlist: { ...crate, id } } }),
      )
      expect(edits.editableOpen).toBe(true)
      expect(edits.crateOpen).toBe(false)
      expect(edits.removablePlaylist).toBeNull()
      expect(edits.reorderEnabled).toBe(false)
    },
  )

  // An Engine list whose rows count tracks of hidden lists inside it: main refuses to take
  // them out or reorder them, so the list offers neither.
  it('takes no row out of a playlist whose rows are a folder’s, and reorders none', () => {
    const edits = openPlaylistEditsOf(ctx('engine', { folderRows: true }))
    expect(edits.playlistOpen).toBe(true)
    expect(edits.crateOpen).toBe(false)
    expect(edits.removablePlaylist).toBeNull()
    expect(edits.reorderEnabled).toBe(false)
  })

  // Surco's sync puts back any track its rules pick, so a row taken out by hand would return;
  // the order is the DJ's, since the sync only adds and removes.
  it('takes no row out of a Surco smart list, and keeps it numbered and reorderable', () => {
    const edits = openPlaylistEditsOf(ctx('rekordbox', { surcoSmart: true }))
    expect(edits.removablePlaylist).toBeNull()
    expect(edits.playlistOpen).toBe(true)
    expect(edits.reorderEnabled).toBe(true)
  })

  it('treats a smart playlist as no crate', () => {
    const edits = openPlaylistEditsOf(ctx('rekordbox', { openSmart: true }))
    expect(edits.crateOpen).toBe(false)
    expect(edits.removablePlaylist).toBeNull()
  })

  // Under another sort, a search or a filter, a drop would land among rows the DJ cannot
  // see; the crate can still lose rows.
  it('reorders only in the playlist’s own order with nothing hidden', () => {
    for (const over of [{ sortBy: 'name' as const }, { search: 'a' }, { filterActive: true }]) {
      const edits = openPlaylistEditsOf(ctx('rekordbox', over))
      expect(edits.reorderEnabled).toBe(false)
      expect(edits.removablePlaylist).toBe(crate)
    }
  })

  // rekordbox's Matching partners are read from its database; every other program's are
  // looked up by path in its whole collection, read only while one of its playlists is open.
  it('reads partners from rekordbox and by path from the other DJ programs', () => {
    expect(openPlaylistEditsOf(ctx('rekordbox')).inRekordbox).toBe(true)
    expect(openPlaylistEditsOf(ctx('rekordbox')).otherOpen).toBe(false)
    for (const program of ['traktor', 'engine', 'serato', 'virtualdj'] as const) {
      expect(openPlaylistEditsOf(ctx(program)).inRekordbox).toBe(false)
      expect(openPlaylistEditsOf(ctx(program)).otherOpen).toBe(true)
    }
    expect(openPlaylistEditsOf(ctx(null)).otherOpen).toBe(false)
    expect(openPlaylistEditsOf(ctx('serato', { browser: { playlist: null } })).otherOpen).toBe(
      false,
    )
  })

  // rekordbox's collection names the tracks Matching pairs: it is read for another program's
  // open playlist, for a picked rekordbox row and in rekordbox's Matching, and not otherwise.
  it('reads rekordbox’s collection only where a Matching pair has to be named', () => {
    expect(openPlaylistEditsOf(ctx('serato')).readsRekordboxCollection).toBe(true)
    expect(openPlaylistEditsOf(ctx('rekordbox')).readsRekordboxCollection).toBe(false)
    expect(
      openPlaylistEditsOf(ctx('rekordbox', { selectedContentId: 'c-l1' })).readsRekordboxCollection,
    ).toBe(true)
    const matching = { playlist: { ...crate, id: MATCHING_ID } }
    expect(
      openPlaylistEditsOf(ctx('rekordbox', { browser: matching })).readsRekordboxCollection,
    ).toBe(true)
    expect(openPlaylistEditsOf(ctx(null)).readsRekordboxCollection).toBe(false)
  })

  // Automatic cues are written to a DJ program; Apple Music and the files have none.
  it('marks cues automatically only with the cues open in a DJ program', () => {
    expect(openPlaylistEditsOf(ctx('engine', { cuesOpen: true })).cuesMarkable).toBe(true)
    expect(openPlaylistEditsOf(ctx('engine')).cuesMarkable).toBe(false)
    expect(openPlaylistEditsOf(ctx(null, { cuesOpen: true })).cuesMarkable).toBe(false)
  })
})

describe('rowsRepeat', () => {
  const PROGRAMS = ['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj'] as const

  // A DJ program lists a track as many times as the playlist holds it, and a Matching block
  // reads whole only with the track both blocks share.
  it.each(PROGRAMS)('shows each copy as a row in a playlist and in Matching of %s', (program) => {
    expect(rowsRepeat(program, 'p1', false)).toBe(true)
    expect(rowsRepeat(program, MATCHING_ID, false)).toBe(true)
  })

  // The whole collection, the latest arrivals and what is left to review list tracks, not the
  // rows of a playlist; a smart list and a ranking are computed, a row there is its track.
  it.each([
    ['All tracks', ALL_TRACKS_ID, false],
    ['Recently added', RECENTLY_ADDED_ID, false],
    ['To review', TO_REVIEW_ID, false],
    ['a smart list or a ranking', 'p1', true],
    ['a ranking opened in Matching', MATCHING_ID, true],
  ])('shows a track once in %s', (_name, id, computed) => {
    expect(rowsRepeat('rekordbox', id, computed)).toBe(false)
  })

  // Music lists each file once and the Files list has no playlist rows at all.
  it('shows a track once outside a DJ program', () => {
    expect(rowsRepeat(null, 'p1', false)).toBe(false)
    expect(rowsRepeat('rekordbox', undefined, false)).toBe(false)
  })

  // A removal by row names the row behind the key on screen: wherever a playlist loses rows,
  // each of its copies has to be one.
  it('shows each copy as a row wherever rows can be taken out of the playlist', () => {
    const applied = playlistView([A], [entry('/m/A.wav', false, 'l1')])
    const ids = ['p1', ALL_TRACKS_ID, RECENTLY_ADDED_ID, MATCHING_ID, TO_REVIEW_ID]
    let removable = 0
    for (const program of [...PROGRAMS, null])
      for (const id of ids)
        for (const openSmart of [false, true]) {
          const edits = openPlaylistEditsOf({
            editableSource: program,
            sourceProgram: program,
            sourceEdit: program && SOURCE_PROGRAMS[program].edit,
            browser: { playlist: { id, name: 'Friday', folders: [] } },
            playlistScope: applied,
            cuesOpen: false,
            openSmart,
            surcoSmart: false,
            folderRows: false,
            selectedContentId: undefined,
            sortBy: 'import',
            search: '',
            filterActive: false,
          })
          if (edits.removablePlaylist === null) continue
          removable++
          expect(rowsRepeat(program, id, openSmart)).toBe(true)
        }
    expect(removable).toBeGreaterThan(0)
  })
})

describe('renumberReason', () => {
  const base = {
    canReorder: true,
    search: '',
    deferredSearch: '',
    sortBy: 'name' as const,
    unshown: false,
  }

  it('is free to run on a sorted playlist', () => {
    expect(renumberReason(base)).toBeNull()
  })

  it('says the list cannot be reordered before anything else', () => {
    expect(renumberReason({ ...base, canReorder: false, search: 'a' })).toBe('locked')
  })

  // The rows sent come from the deferred search, which lags the box while the DJ types.
  it.each([
    ['the box', 'fu', ''],
    ['the deferred value alone', '', 'fu'],
  ])('waits for a search in %s', (_name, search, deferredSearch) => {
    expect(renumberReason({ ...base, search, deferredSearch })).toBe('search')
  })

  it('says the list is in order when it is', () => {
    expect(renumberReason({ ...base, sortBy: 'import' })).toBe('inOrder')
  })

  it('says tracks of the playlist are not shown, also in the playlist order', () => {
    expect(renumberReason({ ...base, unshown: true })).toBe('unshown')
    expect(renumberReason({ ...base, sortBy: 'import', unshown: true })).toBe('unshown')
  })
})

describe('numberedPlaylistOpen', () => {
  const crate = { id: 'p1', name: 'Friday', folders: [] }
  const applied = playlistView([A], [entry('/m/A.wav', false, 'l1')])
  const ctx = (over: Partial<OpenPlaylistEditsContext> = {}): OpenPlaylistEditsContext => ({
    editableSource: null,
    sourceProgram: 'traktor',
    sourceEdit: SOURCE_PROGRAMS.traktor.edit,
    browser: { playlist: crate },
    playlistScope: applied,
    cuesOpen: false,
    openSmart: false,
    surcoSmart: false,
    folderRows: false,
    selectedContentId: undefined,
    sortBy: 'import',
    search: '',
    filterActive: false,
    ...over,
  })

  // Numbers read the playlist, whether or not Surco may write it: a Traktor collection not yet
  // confirmed in Settings is read-only but its playlists are as real.
  it('numbers a real playlist of a program Surco may not write', () => {
    const edits = openPlaylistEditsOf(ctx())
    expect(edits.crateOpen).toBe(false)
    expect(edits.playlistOpen).toBe(true)
  })

  it.each([
    ['a smart list', { openSmart: true }],
    ['All tracks', { browser: { playlist: { id: ALL_TRACKS_ID, name: 'All', folders: [] } } }],
    ['Matching', { browser: { playlist: { id: MATCHING_ID, name: 'M', folders: [] } } }],
    ['no playlist scope', { playlistScope: null }],
  ])('does not number %s', (_name, over) => {
    expect(openPlaylistEditsOf(ctx(over)).playlistOpen).toBe(false)
  })
})

describe('hasUnshownTracks', () => {
  const links = (...ids: string[]) => new Set(ids)

  it('is true when a track entry has no row on show', () => {
    expect(
      hasUnshownTracks(
        [entry('/m/A.wav', false, 'l1'), entry('/m/gone.wav', false, 'l2')],
        links('l1'),
      ),
    ).toBe(true)
  })

  // Surco's separators are meant to end at the end of the playlist.
  it('does not count separators', () => {
    expect(
      hasUnshownTracks([entry('/m/A.wav', false, 'l1'), entry(SEP, true, 's1')], links('l1')),
    ).toBe(false)
  })
})

describe('seratoCrateSpansDisks', () => {
  const at = (index: number, crateFile: string) =>
    entry(`/m/${index}.wav`, false, `${index}:${encodeURIComponent(crateFile)}:${index}.wav`)

  // The writer refuses a move or reorder that touches more than one crate file as stale, so the
  // DJ would be offered an action that can only fail.
  it('is true when the rows of one crate live in two crate files', () => {
    expect(seratoCrateSpansDisks([at(0, 'Set.crate'), at(1, 'Disk2/Set.crate')])).toBe(true)
  })

  it('is false for a crate in one file', () => {
    expect(seratoCrateSpansDisks([at(0, 'Set.crate'), at(1, 'Set.crate')])).toBe(false)
  })
})
