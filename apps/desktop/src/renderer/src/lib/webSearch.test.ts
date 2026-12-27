import { describe, expect, it } from 'vitest'
import { discogsReleasePage, webSearchTargets, webSearchUrl } from './webSearch'

describe('webSearchTargets', () => {
  // Google always leads, then the sources the user turned on, in the same order the
  // results filter lists them, so both menus read alike.
  it('puts Google first and the enabled sources in catalog order', () => {
    expect(webSearchTargets(['itunes', 'discogs', 'bandcamp'], false)).toEqual([
      'google',
      'discogs',
      'bandcamp',
      'itunes',
    ])
  })

  // The results filter only offers Beatport once an account is connected; the search
  // menu must not offer a source the rest of the app treats as absent.
  it('leaves Beatport out until an account is connected', () => {
    expect(webSearchTargets(['discogs', 'beatport'], false)).toEqual(['google', 'discogs'])
    expect(webSearchTargets(['discogs', 'beatport'], true)).toEqual([
      'google',
      'discogs',
      'beatport',
    ])
  })
})

describe('webSearchUrl', () => {
  // Each site's own search page, with the query escaped so "&" or "/" in a title cannot
  // cut the query short or change the path.
  it.each([
    ['google', 'https://www.google.com/search?q=AC%2FDC%20%26%20Co'],
    ['discogs', 'https://www.discogs.com/search/?q=AC%2FDC%20%26%20Co&type=all'],
    ['bandcamp', 'https://bandcamp.com/search?q=AC%2FDC%20%26%20Co'],
    ['deezer', 'https://www.deezer.com/search/AC%2FDC%20%26%20Co'],
    ['beatport', 'https://www.beatport.com/search?q=AC%2FDC%20%26%20Co'],
    ['musicbrainz', 'https://musicbrainz.org/search?query=AC%2FDC%20%26%20Co&type=release'],
    ['itunes', 'https://music.apple.com/search?term=AC%2FDC%20%26%20Co'],
  ] as const)('%s', (target, url) => {
    expect(webSearchUrl(target, 'AC/DC & Co')).toBe(url)
  })
})

describe('discogsReleasePage', () => {
  it('opens the stored release page', () => {
    expect(
      discogsReleasePage({ discogsUrl: 'https://www.discogs.com/release/123-Circle-99' }),
    ).toBe('https://www.discogs.com/release/123-Circle-99')
  })

  it('builds the page from the release id when no address was stored', () => {
    expect(discogsReleasePage({ discogsReleaseId: ' 2406512 ' })).toBe(
      'https://www.discogs.com/release/2406512',
    )
  })

  // The address comes from a file tag anyone could have written. Opening it hands it to
  // the system, so only a discogs.com page is trusted; anything else falls back to the id.
  it('ignores a stored address that is not a Discogs page', () => {
    expect(discogsReleasePage({ discogsUrl: 'file:///etc/passwd', discogsReleaseId: '7' })).toBe(
      'https://www.discogs.com/release/7',
    )
    expect(discogsReleasePage({ discogsUrl: 'https://discogs.com.evil.example/x' })).toBeNull()
    expect(discogsReleasePage({ discogsReleaseId: 'abc' })).toBeNull()
  })

  it('has nothing to open for a track never matched on Discogs', () => {
    expect(discogsReleasePage({})).toBeNull()
    expect(discogsReleasePage({ discogsUrl: '', discogsReleaseId: '' })).toBeNull()
  })
})
