import { describe, expect, it } from 'vitest'
import type { DjProgram } from './djProgram'
import {
  matchesSmartList,
  type SmartList,
  type SmartListRules,
  type SmartRule,
  smartFieldClass,
  smartFields,
  smartNumberProblem,
  smartOpsFor,
  smartPlaylistIds,
  smartPlaylistIdsLeaving,
} from './smartList'
import type { TrackMetadata } from './types'

const tags = (over: Partial<TrackMetadata> = {}): TrackMetadata =>
  ({
    title: '',
    artist: '',
    album: '',
    albumArtist: '',
    year: '',
    genre: '',
    grouping: '',
    comment: '',
    trackNumber: '',
    discNumber: '',
    bpm: '',
    key: '',
    publisher: '',
    catalogNumber: '',
    remixArtist: '',
    ...over,
  }) as TrackMetadata

const separators = { grouping: ' / ', genre: ', ' }
const one = (rule: SmartRule, t: TrackMetadata, seps = separators) =>
  matchesSmartList({ match: 'all', rules: [rule] }, t, seps)

describe('matchesSmartList', () => {
  it('matches grouping values case-insensitively across spacing', () => {
    const t = tags({ grouping: 'Bases / Makina' })
    expect(one({ field: 'grouping', op: 'has', value: 'bases' }, t)).toBe(true)
    expect(one({ field: 'grouping', op: 'has', value: 'Base' }, t)).toBe(false)
    expect(one({ field: 'grouping', op: 'hasNot', value: 'Makina' }, t)).toBe(false)
  })

  it('does not split a value that only contains the word', () => {
    const t = tags({ grouping: 'Bases Raras' })
    expect(one({ field: 'grouping', op: 'has', value: 'Bases' }, t)).toBe(false)
  })

  it('treats genre as separate values', () => {
    const t = tags({ genre: 'Deep House, Techno' })
    expect(one({ field: 'genre', op: 'has', value: 'House' }, t)).toBe(false)
    expect(one({ field: 'genre', op: 'has', value: 'deep house' }, t)).toBe(true)
    const folk = tags({ genre: 'Folk, World, & Country' })
    expect(one({ field: 'genre', op: 'has', value: 'Folk, World, & Country' }, folk)).toBe(true)
  })

  it('never matches an empty rule value on any op because the rule is incomplete', () => {
    const t = tags({ grouping: 'A / B', artist: 'X', bpm: '120', key: '8A' })
    const ops = [
      ['grouping', 'has'],
      ['grouping', 'hasNot'],
      ['artist', 'is'],
      ['artist', 'isNot'],
      ['artist', 'contains'],
      ['artist', 'notContains'],
      ['artist', 'startsWith'],
      ['bpm', 'eq'],
      ['key', 'keyIs'],
      ['key', 'keyIn'],
    ] as const
    for (const [field, op] of ops) expect(one({ field, op, value: '' }, t)).toBe(false)
  })

  it('never matches keyIs on an empty key', () => {
    expect(one({ field: 'key', op: 'keyIs', value: 'Am' }, tags({ key: '' }))).toBe(false)
  })

  it('compares text without case', () => {
    const t = tags({ artist: "Head Horny's" })
    expect(one({ field: 'artist', op: 'contains', value: 'horny' }, t)).toBe(true)
    expect(one({ field: 'artist', op: 'is', value: "head horny's" }, t)).toBe(true)
    expect(one({ field: 'artist', op: 'startsWith', value: 'Head' }, t)).toBe(true)
    expect(one({ field: 'artist', op: 'isNot', value: 'X' }, t)).toBe(true)
    expect(one({ field: 'artist', op: 'notContains', value: 'horny' }, t)).toBe(false)
  })

  it('reads custom fields from tags.custom', () => {
    const t = tags({ custom: { mood: 'Dark' } })
    expect(one({ field: 'mood', op: 'is', value: 'dark' }, t)).toBe(true)
  })

  it('uses strict greater-than like rekordbox', () => {
    expect(one({ field: 'year', op: 'gt', value: '2025' }, tags({ year: '2025' }))).toBe(false)
    expect(one({ field: 'year', op: 'gt', value: '2024' }, tags({ year: '2025' }))).toBe(true)
    expect(one({ field: 'year', op: 'eq', value: '2001' }, tags({ year: '2001-05-01' }))).toBe(true)
  })

  it('includes both ends of between', () => {
    const rule: SmartRule = { field: 'bpm', op: 'between', value: '135', value2: '145' }
    expect(one(rule, tags({ bpm: '135.00' }))).toBe(true)
    expect(one(rule, tags({ bpm: '145' }))).toBe(true)
    expect(one(rule, tags({ bpm: '145.5' }))).toBe(false)
  })

  it('never matches a number rule on a missing value', () => {
    expect(one({ field: 'bpm', op: 'lt', value: '200' }, tags({ bpm: '' }))).toBe(false)
  })

  it('matches keys across notations', () => {
    const t = tags({ key: '8A' })
    expect(one({ field: 'key', op: 'keyIs', value: 'Am' }, t)).toBe(true)
    expect(one({ field: 'key', op: 'keyIn', value: '8A,9A' }, t)).toBe(true)
    expect(one({ field: 'key', op: 'keyIn', value: '9A,10A' }, t)).toBe(false)
  })

  it('combines with all or any', () => {
    const rules: SmartRule[] = [
      { field: 'artist', op: 'is', value: 'X' },
      { field: 'album', op: 'is', value: 'Y' },
    ]
    const t = tags({ artist: 'X' })
    const list = (match: SmartListRules['match'], r = rules): SmartListRules => ({
      match,
      rules: r,
    })
    expect(matchesSmartList(list('all'), t, separators)).toBe(false)
    expect(matchesSmartList(list('any'), t, separators)).toBe(true)
    expect(matchesSmartList(list('all', []), t, separators)).toBe(true)
    expect(matchesSmartList(list('any', []), t, separators)).toBe(false)
  })
})

describe('smartFields', () => {
  it('drops the excluded fields in form order', () => {
    expect(smartFields(['title', 'comment', 'grouping', 'trackNumber'])).toEqual([
      'title',
      'grouping',
    ])
  })
})

describe('smartFieldClass', () => {
  it('classifies rating, energy, year, originalYear and bpm as numbers', () => {
    for (const f of ['rating', 'energy', 'year', 'originalYear', 'bpm'])
      expect(smartFieldClass(f)).toBe('number')
  })

  it('classifies grouping and genre as multi and key as key', () => {
    expect(smartFieldClass('grouping')).toBe('multi')
    expect(smartFieldClass('genre')).toBe('multi')
    expect(smartFieldClass('key')).toBe('key')
  })

  it('falls back to text for custom field ids', () => {
    expect(smartFieldClass('mood')).toBe('text')
  })
})

describe('contains on multi-value fields', () => {
  it('finds text inside a whole value, which has does not', () => {
    const t = tags({ grouping: 'Bases Raras' })
    expect(one({ field: 'grouping', op: 'has', value: 'Bases' }, t)).toBe(false)
    expect(one({ field: 'grouping', op: 'contains', value: 'bases' }, t)).toBe(true)
    expect(one({ field: 'grouping', op: 'notContains', value: 'Bases' }, t)).toBe(false)
  })

  it('looks across separators and emoji in the raw value', () => {
    expect(
      one(
        { field: 'grouping', op: 'contains', value: 'Bases' },
        tags({ grouping: 'Bases,Tribal' }),
      ),
    ).toBe(true)
    expect(
      one(
        { field: 'grouping', op: 'contains', value: 'Bases' },
        tags({ grouping: 'Bases 🎧 Noche Factory' }),
      ),
    ).toBe(true)
    expect(
      one({ field: 'genre', op: 'notContains', value: 'House' }, tags({ genre: 'Techno' })),
    ).toBe(true)
  })

  it('matches nothing with an empty value', () => {
    expect(one({ field: 'genre', op: 'notContains', value: ' ' }, tags({ genre: 'House' }))).toBe(
      false,
    )
  })
})

describe('smartOpsFor', () => {
  it('returns the ops of each class', () => {
    expect(smartOpsFor('multi')).toEqual(['has', 'hasNot', 'contains', 'notContains'])
    expect(smartOpsFor('text')).toEqual(['is', 'isNot', 'contains', 'notContains', 'startsWith'])
    expect(smartOpsFor('number')).toEqual(['eq', 'gt', 'lt', 'between'])
    expect(smartOpsFor('key')).toEqual(['keyIs', 'keyIn'])
  })
})

describe('smartPlaylistIds', () => {
  // Only a written playlist is a target to keep tracks out of: a queued create or a dropped
  // link has no playlist in that program yet.
  it('names the playlists Surco lists own in one program', () => {
    const lists: SmartList[] = [
      {
        id: 'a',
        name: 'A',
        match: 'all',
        rules: [],
        links: { rekordbox: { playlistId: 'p1' }, traktor: { playlistId: 't1' } },
      },
      { id: 'b', name: 'B', match: 'all', rules: [], links: { rekordbox: { opId: 'op1' } } },
      { id: 'c', name: 'C', match: 'all', rules: [], links: { rekordbox: { dropped: true } } },
    ]
    expect([...smartPlaylistIds(lists, 'rekordbox', ['rekordbox', 'engine'])]).toEqual(['p1'])
    expect([...smartPlaylistIds(lists, 'engine', ['rekordbox', 'engine'])]).toEqual([])
  })

  // With a program's sync off Surco no longer fills the playlist it left there: it is the
  // DJ's, to transfer and to add tracks to like any other.
  it('names no playlist in a program the lists are not synced to', () => {
    const lists: SmartList[] = [
      {
        id: 'a',
        name: 'A',
        match: 'all',
        rules: [],
        links: { rekordbox: { playlistId: 'p1' }, traktor: { playlistId: 't1' } },
      },
    ]
    expect([...smartPlaylistIds(lists, 'rekordbox', ['traktor'])]).toEqual([])
    expect([...smartPlaylistIds(lists, 'traktor', ['traktor'])]).toEqual(['t1'])
  })
})

describe('smartPlaylistIdsLeaving', () => {
  const list = (links: SmartList['links']): SmartList[] => [
    { id: 'a', name: 'A', match: 'all', rules: [], links },
  ]

  // The list is alive in the destination: carried there, the playlist it left in the other
  // program would be made a second time under the same name, fixed beside the one Surco fills.
  it.each<[string, SmartList['links'], DjProgram[], string[]]>([
    [
      'its playlist in the destination',
      { rekordbox: { playlistId: 'p1' }, traktor: { playlistId: 't1' } },
      ['traktor'],
      ['p1'],
    ],
    [
      'its create waiting in the destination',
      { rekordbox: { playlistId: 'p1' }, traktor: { opId: 'q1' } },
      ['traktor'],
      ['p1'],
    ],
    [
      'the source synced, whatever the destination holds',
      { rekordbox: { playlistId: 'p1' } },
      ['rekordbox'],
      ['p1'],
    ],
    ['nothing of it in the destination', { rekordbox: { playlistId: 'p1' } }, ['traktor'], []],
    [
      'its playlist deleted in the destination',
      { rekordbox: { playlistId: 'p1' }, traktor: { dropped: true } },
      ['traktor'],
      [],
    ],
    [
      "neither program synced, both playlists the DJ's own",
      { rekordbox: { playlistId: 'p1' }, traktor: { playlistId: 't1' } },
      [],
      [],
    ],
  ])('%s', (_case, links, synced, stays) => {
    expect([...smartPlaylistIdsLeaving(list(links), 'rekordbox', 'traktor', synced)]).toEqual(stays)
  })
})

describe('smartNumberProblem', () => {
  it('names the value of a number rule that no program could compare', () => {
    expect(smartNumberProblem({ field: 'bpm', op: 'gt', value: 'fast' })).toBe('value')
    expect(smartNumberProblem({ field: 'bpm', op: 'gt', value: '128.5' })).toBeNull()
    expect(smartNumberProblem({ field: 'bpm', op: 'gt', value: '' })).toBeNull()
    expect(smartNumberProblem({ field: 'title', op: 'is', value: 'fast' })).toBeNull()
  })

  it('names the end of a range that ends below its start, which would match nothing', () => {
    const range = (value: string, value2: string): SmartRule => ({
      field: 'year',
      op: 'between',
      value,
      value2,
    })
    expect(smartNumberProblem(range('2000', '1990'))).toBe('reversed')
    expect(smartNumberProblem(range('1990', 'x'))).toBe('value2')
    expect(smartNumberProblem(range('1990', '2000'))).toBeNull()
  })
})
