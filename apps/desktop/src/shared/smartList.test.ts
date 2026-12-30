import { describe, expect, it } from 'vitest'
import {
  isSmartPeriod,
  matchesSmartList,
  SMART_PLAYS_FIELD,
  type SmartList,
  type SmartListRules,
  type SmartRule,
  smartFieldClass,
  smartFields,
  smartNumberProblem,
  smartOpsFor,
  smartPlaylistIds,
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

describe('a rule on the plays', () => {
  const often: SmartRule = { field: SMART_PLAYS_FIELD, op: 'gt', value: '4' }
  const house: SmartRule = { field: 'genre', op: 'has', value: 'House' }
  const match = (how: SmartListRules['match'], genre: string, plays?: number): boolean | null =>
    matchesSmartList({ match: how, rules: [often, house] }, tags({ genre }), separators, plays)

  it('compares the plays the program counted, none included', () => {
    expect(match('all', 'House', 5)).toBe(true)
    expect(match('all', 'House', 4)).toBe(false)
    const never: SmartRule = { field: SMART_PLAYS_FIELD, op: 'eq', value: '0' }
    expect(matchesSmartList({ match: 'all', rules: [never] }, tags(), separators, 0)).toBe(true)
  })

  // A false here takes the track out of the playlist, so a program that cannot tell its plays
  // must not read as one that never played it.
  it('answers that nobody knows when the plays decide and the program cannot tell them', () => {
    expect(match('all', 'House')).toBeNull()
    expect(match('any', 'Techno')).toBeNull()
  })

  it('still answers when another rule settles it without the plays', () => {
    expect(match('all', 'Techno')).toBe(false)
    expect(match('any', 'House')).toBe(true)
  })
})

describe('a rule on the plays of a period', () => {
  const byYear = { 2025: 9, 2026: 1 }
  const match = (
    over: Partial<SmartRule>,
    thisYear?: number,
    years: Record<number, number> = byYear,
    total = 10,
  ): boolean | null =>
    matchesSmartList(
      { match: 'all', rules: [{ field: SMART_PLAYS_FIELD, op: 'gt', value: '4', ...over }] },
      tags(),
      separators,
      total,
      thisYear === undefined ? undefined : { byYear: years, thisYear },
    )

  it('compares the plays of its own year', () => {
    expect(match({ period: 2025 }, 2026)).toBe(true)
    expect(match({ period: 2026 }, 2026)).toBe(false)
  })

  it('moves this year and last year with the clock', () => {
    expect(match({ period: 'thisYear' }, 2025)).toBe(true)
    expect(match({ period: 'thisYear' }, 2026)).toBe(false)
    expect(match({ period: 'lastYear' }, 2026)).toBe(true)
    expect(match({ period: 'lastYear' }, 2027)).toBe(false)
  })

  // «Sounded in 2023, 2024 or 2025, and not this year» needs one rule over several years: with a
  // rule for each, all of them would have to hold (Andrea, 30/12/2026).
  it('adds up the plays of every period picked', () => {
    const years = { 2023: 2, 2024: 3, 2026: 9 }
    expect(match({ period: [2024, 2023] }, 2026, years, 14)).toBe(true)
    expect(match({ period: [2025, 2023] }, 2026, years, 14)).toBe(false)
  })

  it('counts once a year picked by its number and by the clock', () => {
    const twice: Partial<SmartRule> = { op: 'eq', value: '1', period: ['thisYear', 2026] }
    expect(match(twice, 2026)).toBe(true)
  })

  it('answers that nobody knows when one of the periods is unknown to it', () => {
    const period = [2025, 'lastMonth'] as SmartRule['period']
    expect(match({ period }, 2026)).toBeNull()
  })

  it('counts a track that did not sound in the period as zero', () => {
    const never: Partial<SmartRule> = { op: 'eq', value: '0', period: 'thisYear' }
    expect(match(never, 2026, {}, 0)).toBe(true)
    expect(match({ op: 'lt', value: '3', period: 2026 }, 2026, {}, 0)).toBe(true)
  })

  it('answers that nobody knows where the plays have no date, though the total is known', () => {
    expect(match({ period: 'thisYear' })).toBeNull()
    expect(match({ period: 2025 })).toBeNull()
  })

  // A later version may store a period this one cannot read, which must not empty a playlist.
  it('answers that nobody knows for a period it does not recognise', () => {
    expect(match({ period: 'lastMonth' as SmartRule['period'] }, 2026)).toBeNull()
  })

  it('reads a rule stored without a period as it always has', () => {
    expect(match({})).toBe(true)
    expect(match({}, 2026, {})).toBe(true)
  })

  // Some of the ten have no date, so any year may hold more than it shows.
  it('answers that nobody knows for a track with plays of no readable date', () => {
    expect(match({ op: 'gt', value: '0', period: 2026 }, 2026, { 2026: 4 })).toBeNull()
    expect(match({ op: 'lt', value: '3', period: 2025 }, 2026, { 2026: 4 })).toBeNull()
  })

  it('judges a track whose plays are all dated, one that never sounded included', () => {
    const judge = (plays: number, years: Record<number, number>): boolean | null =>
      matchesSmartList(
        { match: 'all', rules: [{ field: SMART_PLAYS_FIELD, op: 'lt', value: '5', period: 2026 }] },
        tags(),
        separators,
        plays,
        { byYear: years, thisYear: 2026 },
      )
    expect(judge(4, { 2026: 4 })).toBe(true)
    expect(judge(0, {})).toBe(true)
  })

  it('takes as a period this year, last year or a year of four figures', () => {
    expect(['thisYear', 'lastYear', 2026].every(isSmartPeriod)).toBe(true)
    expect(['always', '2026', 26, 2026.5, 20260, null, undefined].some(isSmartPeriod)).toBe(false)
  })
})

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
    expect([...smartPlaylistIds(lists, 'rekordbox')]).toEqual(['p1'])
    expect([...smartPlaylistIds(lists, 'engine')]).toEqual([])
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
