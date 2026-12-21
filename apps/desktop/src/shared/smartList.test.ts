import { describe, expect, it } from 'vitest'
import { matchesSmartList, type SmartListRules, type SmartRule, smartFields } from './smartList'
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

  it('never matches an empty rule value on has, is, contains or startsWith', () => {
    const t = tags({ grouping: 'A / B', artist: 'X' })
    expect(one({ field: 'grouping', op: 'has', value: '' }, t)).toBe(false)
    expect(one({ field: 'artist', op: 'is', value: '' }, t)).toBe(false)
    expect(one({ field: 'artist', op: 'contains', value: '' }, t)).toBe(false)
    expect(one({ field: 'artist', op: 'startsWith', value: '' }, t)).toBe(false)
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
