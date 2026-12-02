import { describe, expect, it } from 'vitest'
import { SEARCH_PROVIDERS } from '../../../shared/defaults'
import type { SearchProviderId } from '../../../shared/types'
import { catalogsAfter } from './catalogScope'

const on: SearchProviderId[] = ['discogs', 'bandcamp']

describe('catalogsAfter', () => {
  it('turns a catalog on after the ones already on', () => {
    expect(catalogsAfter(on, 'deezer', false)).toEqual(['discogs', 'bandcamp', 'deezer'])
  })

  it('turns a catalog off', () => {
    expect(catalogsAfter(on, 'bandcamp', false)).toEqual(['discogs'])
  })

  // A search with no catalog to ask could only ever come back empty. The same list comes
  // back, so the caller can tell nothing changed.
  it('keeps the last catalog on', () => {
    const last: SearchProviderId[] = ['discogs']
    expect(catalogsAfter(last, 'discogs', false)).toBe(last)
  })

  it('keeps only the catalog picked with Option', () => {
    expect(catalogsAfter(on, 'itunes', true)).toEqual(['itunes'])
  })

  it('turns every catalog on from All', () => {
    expect(catalogsAfter(on, 'all', false)).toEqual([...SEARCH_PROVIDERS])
  })
})
