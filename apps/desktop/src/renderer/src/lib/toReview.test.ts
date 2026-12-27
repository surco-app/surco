import { describe, expect, it, vi } from 'vitest'
import type { DjProgram } from '../../../shared/djProgram'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { MarkedEntry, ReplacedEntry } from '../../../shared/toReview'
import { traktorContentId } from '../../../shared/traktorContent'
import type { SourcePlaylistEntry } from '../../../shared/types'
import {
  keepOpenRows,
  replacedEntryOf,
  savedReviews,
  shiftLabel,
  shiftShownIn,
  toReviewEntriesFor,
} from './toReview'

function row(path: string | null, extra: Partial<SourcePlaylistEntry> = {}): SourcePlaylistEntry {
  return {
    path,
    separator: false,
    meta: {} as SourcePlaylistEntry['meta'],
    ...extra,
  }
}

function replaced(newPath: string, extra: Partial<ReplacedEntry> = {}): ReplacedEntry {
  return {
    newPath,
    oldPath: `${newPath}.old`,
    replacedAt: 1,
    shift: { moved: 10 },
    pending: ['rekordbox'],
    ...extra,
  }
}

const preview = (cues: number) => ({
  title: 't',
  artist: 'a',
  durationSec: 200,
  cues: Array.from({ length: cues }, () => ({}) as never),
})

describe('toReviewEntriesFor marked tracks', () => {
  const marked = (newPath: string, extra: Partial<MarkedEntry> = {}): MarkedEntry => ({
    newPath,
    marked: true,
    replacedAt: 1,
    pending: ['rekordbox'],
    ...extra,
  })

  it("a marked track shows in its program's To review and not in another's", () => {
    const rows = [row('/m/a.flac')]
    expect(toReviewEntriesFor(rows, [marked('/m/a.flac')], 'rekordbox')).toHaveLength(1)
    expect(toReviewEntriesFor(rows, [marked('/m/a.flac')], 'traktor')).toHaveLength(0)
  })

  it('lists marked tracks with the moved ones, after the unmoved, newest first', () => {
    const rows = [row('/m/u.flac'), row('/m/m1.flac'), row('/m/mv.flac'), row('/m/m2.flac')]
    const list = toReviewEntriesFor(
      rows,
      [
        marked('/m/m1.flac', { replacedAt: 1 }),
        replaced('/m/mv.flac', { replacedAt: 2 }),
        marked('/m/m2.flac', { replacedAt: 5 }),
        replaced('/m/u.flac', { shift: { unmoved: 'drift' }, replacedAt: 1 }),
      ],
      'rekordbox',
    )
    expect(list.map((r) => r.path)).toEqual(['/m/u.flac', '/m/m2.flac', '/m/mv.flac', '/m/m1.flac'])
  })

  it('puts a track whose cues are off by a measured amount with the unmoved, and a lined one with the fine ones', () => {
    const rows = [row('/m/off.flac'), row('/m/ok.flac'), row('/m/line.flac')]
    const list = toReviewEntriesFor(
      rows,
      [
        replaced('/m/line.flac', { shift: { lined: true }, replacedAt: 9 }),
        replaced('/m/ok.flac', { replacedAt: 5 }),
        replaced('/m/off.flac', { shift: { offBy: 30 }, replacedAt: 1 }),
      ],
      'rekordbox',
    )
    expect(list.map((r) => r.path)).toEqual(['/m/off.flac', '/m/line.flac', '/m/ok.flac'])
  })

  it('keeps a moved marked track listed and found where a program whose repoint is queued still shows it', () => {
    const entries = [marked('/m/a.flac', { formerPaths: ['/m/a.mp3'] })]
    expect(toReviewEntriesFor([row('/m/a.mp3')], entries, 'rekordbox').map((r) => r.path)).toEqual([
      '/m/a.mp3',
    ])
    expect(replacedEntryOf(entries, '/m/a.mp3', 'rekordbox')).toBe(entries[0])
  })

  it('shows a replaced track’s shift only in the programs Surco did not mark it in, since there its cues are Surco’s on the new file', () => {
    const both = replaced('/m/a.flac', {
      pending: ['rekordbox', 'engine'],
      markedIn: ['rekordbox'],
    })
    expect(shiftShownIn(both, 'rekordbox')).toBeNull()
    expect(shiftShownIn(both, 'engine')).toEqual({ moved: 10 })
    expect(shiftShownIn(marked('/m/b.flac'), 'rekordbox')).toBeNull()
  })

  // Serato keeps its cues in the file's own tags, so a duplicate's row moved to the kept copy
  // without them: green would tell the DJ there is nothing to check on a bare track.
  it('shows a program whose cues stayed in the removed file as not moved, whatever was measured', () => {
    const entry = replaced('/m/a.flac', {
      shift: { moved: 120 },
      pending: ['rekordbox', 'serato'],
      cuesLeftIn: ['serato'],
    })
    expect(shiftShownIn(entry, 'serato')).toEqual({ unmoved: 'cuesLeftBehind' })
    expect(shiftShownIn(entry, 'rekordbox')).toEqual({ moved: 120 })
    expect(
      toReviewEntriesFor(
        [row('/m/a.flac'), row('/m/b.flac')],
        [
          replaced('/m/b.flac', { replacedAt: 5, pending: ['serato'] }),
          { ...entry, replacedAt: 1 },
        ],
        'serato',
      ).map((r) => r.path),
    ).toEqual(['/m/a.flac', '/m/b.flac'])
  })

  it('lists a replaced track Surco marked in this program with the moved ones, not first as unmoved', () => {
    const rows = [row('/m/u.flac'), row('/m/n.flac')]
    const list = toReviewEntriesFor(
      rows,
      [
        replaced('/m/u.flac', {
          shift: { unmoved: 'drift' },
          replacedAt: 1,
          markedIn: ['rekordbox'],
        }),
        replaced('/m/n.flac', { replacedAt: 5 }),
      ],
      'rekordbox',
    )
    expect(list.map((r) => r.path)).toEqual(['/m/n.flac', '/m/u.flac'])
  })

  it('finds a marked track by its path only', () => {
    const entries = [marked('/m/a.flac')]
    expect(replacedEntryOf(entries, '/m/a.flac', 'rekordbox')).toBe(entries[0])
    expect(replacedEntryOf(entries, '/m/other.flac', 'rekordbox')).toBeUndefined()
  })
})

describe('toReviewEntriesFor', () => {
  it('lists a track by its new path or by the old one a queued repoint still shows', () => {
    const rows = [row('/m/a.flac'), row('/m/b.mp3')]
    const list = toReviewEntriesFor(
      rows,
      [replaced('/m/a.flac'), replaced('/m/b.flac', { oldPath: '/m/b.mp3' })],
      'rekordbox',
    )
    expect(list.map((r) => r.path).sort()).toEqual(['/m/a.flac', '/m/b.mp3'])
  })

  it('matches paths whatever Unicode form the file system gave, so accented titles are not lost', () => {
    const nfd = '/m/Café.flac'
    const nfc = '/m/Café.flac'
    expect(toReviewEntriesFor([row(nfd)], [replaced(nfc)], 'rekordbox')).toHaveLength(1)
  })

  it('leaves out the tracks whose review is already done in this program', () => {
    const rows = [row('/m/a.flac')]
    expect(
      toReviewEntriesFor(rows, [replaced('/m/a.flac', { pending: ['traktor'] })], 'rekordbox'),
    ).toEqual([])
  })

  // Every format change is reviewed (26/11, «siempre es siempre»): a new file with no cues
  // beside the old copy that has them is the one that most needs a look before the booth.
  it('lists a track with no cues here too', () => {
    const rows = [
      row('/m/a.flac', { preview: preview(0) }),
      row('/m/b.flac'),
      row('/m/c.flac', { preview: preview(2) }),
    ]
    const list = toReviewEntriesFor(
      rows,
      [replaced('/m/a.flac'), replaced('/m/b.flac'), replaced('/m/c.flac')],
      'rekordbox',
    )
    expect(list.map((r) => r.path).sort()).toEqual(['/m/a.flac', '/m/b.flac', '/m/c.flac'])
  })

  it('shows each replaced track once even if both paths are in the library', () => {
    const rows = [row('/m/a.mp3'), row('/m/a.flac')]
    const list = toReviewEntriesFor(
      rows,
      [replaced('/m/a.flac', { oldPath: '/m/a.mp3' })],
      'rekordbox',
    )
    expect(list.map((r) => r.path)).toEqual(['/m/a.flac'])
  })

  it('puts the unmoved tracks first, then the most recent replacement', () => {
    const rows = [row('/m/m3'), row('/m/u1'), row('/m/m2')]
    const list = toReviewEntriesFor(
      rows,
      [
        replaced('/m/m3', { replacedAt: 3 }),
        replaced('/m/u1', { replacedAt: 1, shift: { unmoved: 'noMatch' } as never }),
        replaced('/m/m2', { replacedAt: 2 }),
      ],
      'rekordbox',
    )
    expect(list.map((r) => r.path)).toEqual(['/m/u1', '/m/m3', '/m/m2'])
  })

  // Recomputed on every program tab, save and Reviewed: scanning the whole library once per
  // pending track took two seconds on 30,000 tracks and froze the app each time.
  it('reads the library once however many tracks wait, and not again for the same library', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => row(`/m/t${i}.flac`))
    const entries = Array.from({ length: 50 }, (_, i) => replaced(`/m/t${i * 20}.flac`))
    const normalize = vi.spyOn(String.prototype, 'normalize')
    try {
      expect(toReviewEntriesFor(rows, entries, 'rekordbox')).toHaveLength(50)
      expect(normalize.mock.calls.length).toBeLessThanOrEqual(rows.length + 2 * entries.length)
      normalize.mockClear()
      expect(toReviewEntriesFor(rows, entries.slice(1), 'rekordbox')).toHaveLength(49)
      expect(normalize.mock.calls.length).toBeLessThanOrEqual(2 * entries.length)
    } finally {
      normalize.mockRestore()
    }
  })

  it("lists a file once when it is one track's new copy and another's old one", () => {
    const list = toReviewEntriesFor(
      [row('/m/c.flac')],
      [
        replaced('/m/b.flac', { oldPath: '/m/c.flac' }),
        replaced('/m/c.flac', { oldPath: '/m/a.mp3' }),
      ],
      'rekordbox',
    )
    expect(list.map((r) => r.path)).toEqual(['/m/c.flac'])
  })

  // A later conversion moved the file; a program whose repoint is still queued shows the
  // path it had before, and the track must not vanish from the list meanwhile.
  it('lists a moved track under the path it had before while a program still shows that one', () => {
    const moved = replaced('/m/a.aiff', { formerPaths: ['/m/a.flac'] })
    expect(toReviewEntriesFor([row('/m/a.flac')], [moved], 'rekordbox')).toHaveLength(1)
    expect(replacedEntryOf([moved], '/m/a.flac', 'rekordbox')).toBe(moved)
  })

  it('never lists separators', () => {
    const rows = [{ ...row('/m/a.flac'), separator: true }, row(null)]
    expect(toReviewEntriesFor(rows, [replaced('/m/a.flac')], 'rekordbox')).toEqual([])
  })
})

const GRID = { bpm: 120, anchorMs: 0 }

// The row a program gives for a track: it carries the program's own handle.
const track = (path: string, contentId = path) => row(path, { contentId })

function adjusted(path: string, beforeMs: number | null, afterMs: number | null, contentId = path) {
  return {
    collection: '',
    contentId,
    path,
    label: path,
    at: 1,
    state: {
      kind: 'adjusted',
      beforeMs,
      afterMs,
      zones: 1,
      was: { grid: GRID, cues: [], flowId: '' },
      left: { grid: GRID, cues: [] },
    },
  } satisfies GridReviewEntry
}

function aside(path: string, contentId = path): GridReviewEntry {
  return {
    collection: '',
    contentId,
    path,
    label: path,
    at: 1,
    state: { kind: 'aside', reason: { kind: 'noBetter', beforeMs: 30, afterMs: 28 } },
  }
}

describe('toReviewEntriesFor grids', () => {
  // The grids Surco would not touch are the ones the DJ has to judge; among the ones it did
  // touch, the bigger the change the more there is to check.
  it('lists the grids set aside first, then the adjusted ones by how far they moved, then the conversions', () => {
    const rows = [
      track('/m/conv.flac'),
      track('/m/small.flac'),
      track('/m/big.flac'),
      track('/m/aside.flac'),
    ]
    const list = toReviewEntriesFor(rows, [replaced('/m/conv.flac')], 'rekordbox', [
      adjusted('/m/small.flac', 20, 15),
      adjusted('/m/big.flac', 38, 3),
      aside('/m/aside.flac'),
    ])
    expect(list.map((r) => r.path)).toEqual([
      '/m/aside.flac',
      '/m/big.flac',
      '/m/small.flac',
      '/m/conv.flac',
    ])
  })

  // A change nobody measured is not a big one nor a small one: it counts as none.
  it('orders an adjusted grid with a figure missing as one that did not move', () => {
    const rows = [track('/m/worse.flac'), track('/m/unknown.flac'), track('/m/big.flac')]
    const list = toReviewEntriesFor(rows, [], 'rekordbox', [
      adjusted('/m/worse.flac', 3, 5),
      adjusted('/m/unknown.flac', null, 3),
      adjusted('/m/big.flac', 38, 3),
    ])
    expect(list.map((r) => r.path)).toEqual(['/m/big.flac', '/m/unknown.flac', '/m/worse.flac'])
  })

  it('lists once a track that was converted and had its grid adjusted', () => {
    const rows = [track('/m/a.flac'), track('/m/b.flac')]
    const list = toReviewEntriesFor(
      rows,
      [replaced('/m/b.flac'), replaced('/m/a.flac')],
      'rekordbox',
      [adjusted('/m/a.flac', 38, 3)],
    )
    expect(list.map((r) => r.path)).toEqual(['/m/a.flac', '/m/b.flac'])
  })

  // A grid belongs to a track in one program: the same file in Traktor has its own grid.
  it("leaves out the grids of another program's tracks", () => {
    const rows = [track('/m/a.flac', traktorContentId('k'))]
    const inTraktor = adjusted('/m/a.flac', 38, 3, traktorContentId('k'))
    expect(toReviewEntriesFor(rows, [], 'rekordbox', [inTraktor])).toEqual([])
    expect(toReviewEntriesFor(rows, [], 'traktor', [inTraktor])).toHaveLength(1)
  })

  // The entry keeps the path of the file in Surco's list. A converted or renamed track sits
  // in the program under another path, and matched by path it was never listed, though the
  // grid block said it was there.
  it('lists a grid by the track it belongs to, whatever path its row has in the program', () => {
    const rows = [track('/out/a.aiff', '12'), track('/m/a.flac', '99')]
    const list = toReviewEntriesFor(rows, [], 'rekordbox', [adjusted('/m/a.flac', 38, 3, '12')])
    expect(list.map((r) => r.path)).toEqual(['/out/a.aiff'])
  })
})

describe('keepOpenRows', () => {
  // Reviewed or a save is the DJ's last look at a grid: the row going away under them lost
  // their place in the list.
  it('keeps the row of a reviewed grid in its place while the DJ still has it selected', () => {
    const rows = [track('/m/aside.flac'), track('/m/big.flac'), track('/m/small.flac')]
    const grids = [
      aside('/m/aside.flac'),
      adjusted('/m/big.flac', 38, 3),
      adjusted('/m/small.flac', 20, 15),
    ]
    const before = toReviewEntriesFor(rows, [], 'rekordbox', grids)
    const now = toReviewEntriesFor(rows, [], 'rekordbox', [grids[0], grids[2]])
    expect(now.map((r) => r.path)).toEqual(['/m/aside.flac', '/m/small.flac'])
    expect(keepOpenRows(before, now, new Set(['/m/big.flac'])).map((r) => r.path)).toEqual([
      '/m/aside.flac',
      '/m/big.flac',
      '/m/small.flac',
    ])
    expect(keepOpenRows(before, now, new Set(['/m/other.flac']))).toBe(now)
  })
})

describe('replacedEntryOf', () => {
  it('finds the entry for the editor only while this program still has it pending', () => {
    const entry = replaced('/m/a.flac', { pending: ['traktor'] })
    expect(replacedEntryOf([entry], '/m/a.flac', 'traktor')).toBe(entry)
    expect(replacedEntryOf([entry], '/m/a.flac.old', 'traktor')).toBe(entry)
    expect(replacedEntryOf([entry], '/m/a.flac', 'rekordbox' as DjProgram)).toBeUndefined()
  })

  // The editor's pill and Reviewed belong to the track that now lives in the file, not to
  // one whose old copy happened to sit at the same path.
  it('prefers the track whose new copy is at the path over one that only used to be there', () => {
    const before = replaced('/m/b.flac', { oldPath: '/m/c.flac' })
    const now = replaced('/m/c.flac', { oldPath: '/m/a.mp3' })
    expect(replacedEntryOf([before, now], '/m/c.flac', 'rekordbox')).toBe(now)
  })
})

describe('savedReviews', () => {
  it('groups a save by track, so twins in other programs leave the list too', () => {
    expect(
      savedReviews([
        { contentId: '42', path: '/m/a.flac' },
        { contentId: traktorContentId('k'), path: '/m/a.flac' },
        { contentId: '43', path: '/m/b.flac' },
      ]),
    ).toEqual([
      ['/m/a.flac', ['rekordbox', 'traktor']],
      ['/m/b.flac', ['rekordbox']],
    ])
  })
})

describe('shiftLabel', () => {
  it('signs the shift so the DJ sees which way the cues went', () => {
    expect(shiftLabel(120)).toBe('+120 ms')
    expect(shiftLabel(-26)).toBe('−26 ms')
    expect(shiftLabel(0)).toBe('0 ms')
  })
})
