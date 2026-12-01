import { describe, expect, it } from 'vitest'
import type { SearchProviderId } from '../../../shared/types'
import { activeCatalogs, catalogsOffAfter, catalogsOffWithin } from './catalogScope'

const enabled: SearchProviderId[] = ['discogs', 'bandcamp', 'beatport']

describe('activeCatalogs', () => {
  it('searches every enabled catalog until one is turned off', () => {
    expect(activeCatalogs(enabled, [])).toEqual(enabled)
    expect(activeCatalogs(enabled, ['bandcamp'])).toEqual(['discogs', 'beatport'])
  })

  // The off list outlives Settings: with Discogs alone turned on there and Discogs still
  // listed as off from before, the column would search nothing and say why nowhere.
  it('falls back to every enabled catalog when the off list would leave none', () => {
    expect(activeCatalogs(['discogs'], ['discogs'])).toEqual(['discogs'])
  })

  // The search hook keys its queries and memos on this array.
  it('hands back the enabled list itself when nothing is off', () => {
    expect(activeCatalogs(enabled, [])).toBe(enabled)
  })
})

describe('catalogsOffAfter', () => {
  it('turns one catalog off and on again', () => {
    expect(catalogsOffAfter(enabled, [], 'bandcamp', false)).toEqual(['bandcamp'])
    expect(catalogsOffAfter(enabled, ['bandcamp'], 'bandcamp', false)).toEqual([])
  })

  // A column that searches nowhere is a dead end with no message to explain it.
  it('keeps the last catalog on', () => {
    expect(catalogsOffAfter(enabled, ['bandcamp', 'beatport'], 'discogs', false)).toEqual([
      'bandcamp',
      'beatport',
    ])
  })

  // The old source filter showed one catalog at a time; the solo click is what replaces it.
  it('leaves only the catalog picked with the solo click', () => {
    expect(catalogsOffAfter(enabled, ['discogs'], 'beatport', true)).toEqual([
      'discogs',
      'bandcamp',
    ])
  })

  it('turns every catalog back on with All', () => {
    expect(catalogsOffAfter(enabled, ['discogs', 'bandcamp'], 'all', false)).toEqual([])
  })
})

describe('catalogsOffWithin', () => {
  // Turned off in the menu, then off and on again in Settings: turning it on in Settings is
  // the newer choice, and the catalog would otherwise come back silently left out.
  it('forgets a catalog Settings no longer turns on', () => {
    expect(catalogsOffWithin(['discogs'], ['bandcamp', 'discogs'])).toEqual(['discogs'])
  })

  it('reports nothing to change while every catalog left out is still turned on', () => {
    expect(catalogsOffWithin(enabled, ['bandcamp'])).toBeNull()
  })
})
