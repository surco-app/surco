import { afterEach, describe, expect, it, vi } from 'vitest'

// The client paces every call through the bucket its token maps to; mock the selector to
// hand back one no-op limiter for any token, so these unit tests don't wait on real timers
// and the acquire count aggregates across both buckets. hoisted so the spy exists when the
// hoisted vi.mock factory runs.
const { acquire } = vi.hoisted(() => ({ acquire: vi.fn() }))
vi.mock('./discogsLimiter', () => ({ discogsLimiterFor: () => ({ acquire }) }))

// The search/release caches now persist through lookupCacheStore, which reads
// app.getPath('userData'); point it at a throwaway temp dir so these unit tests
// never touch a real user profile.
// The dir is computed once via vi.hoisted so a vi.resetModules() (simulating an app
// restart) reuses the same dir instead of minting a fresh one, letting the
// persistence test read back what a "previous session" wrote.
const { discogsCacheDir } = vi.hoisted(() => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  return { discogsCacheDir: mkdtempSync(join(tmpdir(), 'surco-discogs-cache-')) }
})
vi.mock('electron', () => ({ app: { getPath: () => discogsCacheDir, on: () => {} } }))

import type { SearchResult } from '../shared/types'
import {
  dedupeResults,
  getRelease,
  hasCachedRelease,
  hasCachedSearch,
  matchesFormats,
  retryDelayMs,
  search,
} from './discogs'
import { EMPTY_SEARCH_TTL_MS } from './lookupCacheStore'

const result = (over: Partial<SearchResult>): SearchResult =>
  ({ id: 1, title: 'X', ...over }) as SearchResult

// A response double covering the fields api() reads: status/ok, the JSON body, and
// a headers.get used only on the 429 path.
function res(status: number, body: unknown, retryAfter?: string) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (h: string) => (h.toLowerCase() === 'retry-after' ? (retryAfter ?? null) : null),
    },
    json: async () => body,
  }
}

// Returns each queued response in turn, repeating the last so "always 429" needs
// only one entry.
function mockSequence(responses: ReturnType<typeof res>[]): ReturnType<typeof vi.fn> {
  let i = 0
  const fn = vi.fn(async () => responses[Math.min(i++, responses.length - 1)])
  vi.stubGlobal('fetch', fn)
  return fn
}

function mockFetch(results: unknown[]): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async () => ({
    status: 200,
    ok: true,
    json: async () => ({ results }),
  }))
  vi.stubGlobal('fetch', fn)
  return fn
}

function mockRelease(body: unknown): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async () => ({ status: 200, ok: true, json: async () => body }))
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('search', () => {
  // The auto-search fires on every keystroke, so without caching identical
  // queries would each hit Discogs and exhaust its 60 req/min limit (429).
  it('serves a repeated query from cache instead of hitting Discogs again', async () => {
    const fetchMock = mockFetch([{ id: 1 }])
    const first = await search('aphex twin', 'tok')
    const second = await search('aphex twin', 'tok')
    expect(second).toEqual(first)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keys the cache by query so a different search still fetches', async () => {
    const fetchMock = mockFetch([{ id: 2 }])
    await search('boards of canada', 'tok')
    await search('autechre', 'tok')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  // An empty result is the one answer this client cannot tell apart from a failure: a
  // rate limit answered with an empty body, a 200 whose shape drifted, or a genuine miss
  // all arrive as []. Pinning it meant the query never went back to the network — and
  // since the cache is on disk, not even after a relaunch, leaving the track permanently
  // unmatchable with no way for the user to force a retry.
  it('retries the network after a search that came back empty', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    mockFetch([])
    await search('nothing here', 'tok')
    const second = mockFetch([{ id: 9 }])
    vi.advanceTimersByTime(EMPTY_SEARCH_TTL_MS)

    const results = await search('nothing here', 'tok')

    expect(second, 'the empty answer was pinned and never re-fetched').toHaveBeenCalledTimes(1)
    expect(results).toHaveLength(1)
  })

  // The editor re-runs the search ladder the background sweep just ran for the same track.
  // For an artist the catalog lacks, every rung comes back empty, and repeating them all
  // through the paced limiter kept the panel on its skeleton for seconds.
  it('does not repeat a search that came back empty moments ago', async () => {
    mockFetch([])
    const hints = { artist: 'Javier Fig', title: 'Fast Food' }
    await search('Javier Fig Fast Food', 'tok', 'low', hints)
    const again = mockFetch([])

    await search('Javier Fig Fast Food', 'tok', 'high', hints)

    expect(
      again,
      'the editor re-asked every rung the sweep had already asked',
    ).not.toHaveBeenCalled()
  })

  // The rate limiter peeks this to let a cached repeat through without spending a token —
  // a cache hit makes no network call, so it must not be paced. Keyed like the cache itself.
  it('reports a query as cached only once it has been fetched, normalizing the key', async () => {
    mockFetch([{ id: 1 }])
    expect(hasCachedSearch('plaid')).toBe(false)
    await search('plaid', 'tok')
    expect(hasCachedSearch('plaid')).toBe(true)
    expect(hasCachedSearch('  PLAID ')).toBe(true)
  })

  // A user's own token gets its own 60 req/min bucket, so when set it must win.
  it('authenticates with the user token when one is set', async () => {
    const fetchMock = mockFetch([{ id: 3 }])
    await search('user token search', 'usertok')
    const url = fetchMock.mock.calls[0][0] as string
    expect(url).toContain('token=usertok')
    expect(url).not.toContain('key=')
    expect(url).not.toContain('secret=')
  })

  // Without a user token Surco falls back to its own app key/secret so search
  // works out of the box — no token required to use the app.
  it('falls back to the app key and secret when no user token is set', async () => {
    const fetchMock = mockFetch([{ id: 4 }])
    await search('app key search', '')
    const url = fetchMock.mock.calls[0][0] as string
    expect(url).toContain('key=')
    expect(url).toContain('secret=')
    expect(url).not.toContain('token=')
  })

  // Free-text q= drags in noise and misses when the tag text doesn't read like the
  // release ("Tripped Out" vs a real "Tripped Up"): the structured artist/title fields
  // let Discogs match on the catalog's own fields. When artist+title hints are present
  // that precise query goes first, before any free-text candidate.
  it('queries the structured artist/title fields first when both hints are present', async () => {
    const fetchMock = mockFetch([{ id: 11 }])
    await search('supreme tripped out', 'tok', undefined, {
      artist: 'Supreme',
      title: 'Tripped Out',
    })
    const first = fetchMock.mock.calls[0][0] as string
    expect(first).toContain(`artist=${encodeURIComponent('Supreme')}`)
    expect(first).toContain(`release_title=${encodeURIComponent('Tripped Out')}`)
    expect(first).not.toContain('&q=')
  })

  // With the album-first setting on, the seam hands over the tagged album: the release
  // it names is the precise target, so its structured query leads, ahead of the title's.
  it('queries artist and the tagged album as release title first when an album hint is given', async () => {
    const fetchMock = mockFetch([{ id: 71 }])
    const out = await search('moby porcelain', 'tok', undefined, {
      artist: 'Moby',
      title: 'Porcelain',
      album: 'Play',
    })
    expect(out).toEqual([{ id: 71, provider: 'discogs' }])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const url = new URL(fetchMock.mock.calls[0][0] as string)
    expect(url.searchParams.get('artist')).toBe('Moby')
    expect(url.searchParams.get('release_title')).toBe('Play')
  })

  // "Blazer" is filed as "Blazzer": the artist+title, tracklist and free-text queries all
  // miss or land on other acts, while the tagged album finds the release. Tried after
  // the precise track queries and before free text, so it never preempts a track hit and
  // stays pinned to the artist instead of the bare title's homonyms.
  it('tries the fallback album after the track queries miss and before free text', async () => {
    const fetchMock = mockSequence([
      res(200, { results: [] }),
      res(200, { results: [] }),
      res(200, { results: [{ id: 927767, title: 'DJ Charly & Garlic - Pokyky' }] }),
    ])
    const out = await search('dj charly blazer', 'tok', undefined, {
      artist: 'DJ Charly; Garlic',
      title: 'Blazer',
      fallbackAlbum: 'Pokyky',
    })
    expect(out).toEqual([{ id: 927767, title: 'DJ Charly & Garlic - Pokyky', provider: 'discogs' }])
    const third = new URL(fetchMock.mock.calls[2][0] as string)
    expect(third.searchParams.get('artist')).toBe('DJ Charly; Garlic')
    expect(third.searchParams.get('release_title')).toBe('Pokyky')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  // Discogs' artist field matches loosely: "Elastica" with "Elastica Vol. 1" brought only
  // La Banda Elastica's album, where the free text had found Elastica's own. The fallback
  // stands only when a row credits the tagged act itself, or the free text gets its turn.
  it('skips a fallback album credited to another act and lets the free text answer', async () => {
    const fetchMock = mockSequence([
      res(200, { results: [] }),
      res(200, { results: [] }),
      res(200, { results: [] }),
      res(200, {
        results: [
          { id: 5494719, title: 'La Banda Elastica* - La Musica De La Banda Elastica  Vol. 1' },
        ],
      }),
      res(200, { results: [{ id: 533542, title: 'Elastica - Vol. 1' }] }),
    ])
    const out = await search('elastica tashure', 'tok', undefined, {
      artist: 'Elastica',
      title: 'Tashure Remastered',
      fallbackAlbum: 'Elastica Vol. 1',
    })
    expect(out.map((r) => r.id)).toEqual([533542])
    const last = new URL(fetchMock.mock.calls.at(-1)?.[0] as string)
    expect(last.searchParams.get('q')).not.toBeNull()
  })

  it('leaves the fallback album untried when the track queries find the release', async () => {
    const fetchMock = mockFetch([{ id: 5 }])
    await search('moby porcelain', 'tok', undefined, {
      artist: 'Moby',
      title: 'Porcelain',
      fallbackAlbum: 'Play',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const first = new URL(fetchMock.mock.calls[0][0] as string)
    expect(first.searchParams.get('release_title')).toBe('Porcelain')
  })

  // A wrong or junk album tag must never cost the track its search: an empty album
  // answer falls through to the exact ladder the track always had.
  it('falls back to the title ladder when the album query finds nothing', async () => {
    const fetchMock = mockSequence([res(200, { results: [] }), res(200, { results: [{ id: 72 }] })])
    const out = await search('orbital chime', 'tok', undefined, {
      artist: 'Orbital',
      title: 'Chime',
      album: 'Not A Real Album',
    })
    expect(out).toEqual([{ id: 72, provider: 'discogs' }])
    const second = new URL(fetchMock.mock.calls[1][0] as string)
    expect(second.searchParams.get('artist')).toBe('Orbital')
    expect(second.searchParams.get('release_title')).toBe('Chime')
  })

  // The tag spells the edition ("Duran Duran (Deluxe Edition)") and Discogs files the set as
  // plain "Duran Duran": with a format filter on, the exact title found nothing and the
  // search fell to the track, the "it still searches by track" artexjay reported.
  it('retries the album without its edition before falling to the track', async () => {
    const fetchMock = mockSequence([res(200, { results: [] }), res(200, { results: [{ id: 74 }] })])
    const out = await search('duran duran planet earth', 'tok', undefined, {
      artist: 'Duran Duran',
      title: 'Planet Earth',
      album: 'Duran Duran (Deluxe Edition)',
    })
    expect(out).toEqual([{ id: 74, provider: 'discogs' }])
    const second = new URL(fetchMock.mock.calls[1][0] as string)
    expect(second.searchParams.get('release_title')).toBe('Duran Duran')
  })

  // artexjay: the 2010 set is one of 535 Duran Duran editions on Discogs and the first
  // one from 2010 sits 33 rows down, past the page Surco asks for, so no ordering could
  // reach it. The tagged year asks Discogs for that year's editions and they lead.
  it('asks for the tagged year first and leads with those editions', async () => {
    const fetchMock = mockSequence([
      res(200, { results: [{ id: 80, title: 'Duran Duran - Notorious', year: '2010' }] }),
      res(200, {
        results: [
          { id: 81, title: 'Duran Duran - Notorious', year: '1981' },
          { id: 80, title: 'Duran Duran - Notorious', year: '2010' },
        ],
      }),
    ])
    const out = await search('duran duran planet earth', 'tok', undefined, {
      artist: 'Duran Duran',
      title: 'Planet Earth',
      album: 'Notorious',
      year: '2010',
    })
    expect(out.map((r) => r.id)).toEqual([80, 81])
    const first = new URL(fetchMock.mock.calls[0][0] as string)
    expect(first.searchParams.get('year')).toBe('2010')
    expect(first.searchParams.get('release_title')).toBe('Notorious')
    const second = new URL(fetchMock.mock.calls[1][0] as string)
    expect(second.searchParams.get('year')).toBeNull()
  })

  // Without a format filter the tagged "Duran Duran (Deluxe Edition)" finds one digital
  // release with no year, and that ended the search before the bare title's 2010 editions
  // were ever asked for. A title with nothing from the year leaves the next one to try.
  it('asks the bare title for the year when the full title has nothing from it', async () => {
    mockSequence([
      res(200, { results: [] }),
      res(200, { results: [{ id: 90, title: 'Duran Duran - Rio (Deluxe Edition)' }] }),
      res(200, { results: [{ id: 91, title: 'Duran Duran - Rio', year: '2009' }] }),
      res(200, {
        results: [
          { id: 92, title: 'Duran Duran - Rio', year: '1982' },
          { id: 91, title: 'Duran Duran - Rio', year: '2009' },
        ],
      }),
    ])
    const out = await search('duran duran hungry like the wolf', 'tok', undefined, {
      artist: 'Duran Duran',
      title: 'Hungry Like The Wolf',
      album: 'Rio (Deluxe Edition)',
      year: '2009',
    })
    expect(out.map((r) => r.id)).toEqual([91, 90, 92])
  })

  // A year tagged wrong (the rip's year, a typo) must not cost the album: the editions
  // of other years still answer.
  it('keeps the album when no edition carries the tagged year', async () => {
    mockSequence([res(200, { results: [] }), res(200, { results: [{ id: 82 }] })])
    const out = await search('duran duran planet earth', 'tok', undefined, {
      artist: 'Duran Duran',
      title: 'Planet Earth',
      album: 'Big Thing',
      year: '2031',
    })
    expect(out.map((r) => r.id)).toEqual([82])
  })

  // An album name alone ("Greatest Hits") matches anyone's release, and any hit would end
  // the search before the track is tried, so without an artist the album is not searched.
  it('does not search the album without an artist to pin it', async () => {
    const fetchMock = mockFetch([{ id: 73 }])
    await search('lonely title', 'tok', undefined, {
      title: 'Lonely Title',
      album: 'Greatest Hits',
    })
    const url = new URL(fetchMock.mock.calls[0][0] as string)
    expect(url.searchParams.get('release_title')).toBeNull()
    expect(url.searchParams.get('q')).toBe('lonely title')
  })

  // An album track's title is not the release's title, so the release_title query misses
  // it entirely; Discogs' `track` field searches inside tracklists and finds the album
  // that carries the cut — the case the free-text fallback used to fumble through noise.
  it('falls back to the tracklist track= query when the release-title one finds nothing', async () => {
    const fetchMock = mockSequence([res(200, { results: [] }), res(200, { results: [{ id: 21 }] })])
    const out = await search('orbital halcyon', 'tok', undefined, {
      artist: 'Orbital',
      title: 'Halcyon',
    })
    expect(out).toEqual([{ id: 21, provider: 'discogs' }])
    const second = fetchMock.mock.calls[1][0] as string
    expect(second).toContain(`artist=${encodeURIComponent('Orbital')}`)
    expect(second).toContain(`track=${encodeURIComponent('Halcyon')}`)
    expect(second).not.toContain('&q=')
  })

  // The Djotas case: an uploader stamp glued to the END of the title tag ("Dancing
  // Hearts Vicente") sinks every exact query, and the free-text fallbacks then drown
  // the panel in junk. Before falling to free text, retry the artist-pinned tracklist
  // field with trailing words dropped — the stamp goes, the precise hit comes back.
  it('retries the tracklist query dropping trailing title words before free text', async () => {
    const fetchMock = mockSequence([
      res(200, { results: [] }), // artist + release_title (full title)
      res(200, { results: [] }), // artist + track (full title, stamp included)
      res(200, { results: [{ id: 31 }] }), // artist + track, last word dropped
    ])
    const out = await search('chumi dj dancing hearts', 'tok', undefined, {
      artist: 'Chumi Dj',
      title: 'Dancing Hearts Vicente',
    })
    expect(out).toEqual([{ id: 31, provider: 'discogs' }])
    const third = fetchMock.mock.calls[2][0] as string
    expect(third).toContain(`track=${encodeURIComponent('Dancing Hearts')}`)
    expect(third).not.toContain('&q=')
  })

  // The structured queries are precise but brittle — a mistyped artist in the tag returns
  // nothing. When both come up empty the client must still fall through to the free-text
  // candidates so a rough tag can still find the release.
  it('falls back to free-text candidates when the structured queries find nothing', async () => {
    const fetchMock = mockSequence([
      res(200, { results: [] }),
      res(200, { results: [] }),
      res(200, { results: [{ id: 12 }] }),
    ])
    // Distinct artist/title from the other structured tests: the module-level search cache
    // persists across tests, so reusing the same pair would serve the cached hit.
    const out = await search('nifra everglow', 'tok', undefined, {
      artist: 'Nifra',
      title: 'Everglow',
    })
    expect(out).toEqual([{ id: 12, provider: 'discogs' }])
    const first = fetchMock.mock.calls[0][0] as string
    const second = fetchMock.mock.calls[1][0] as string
    const third = fetchMock.mock.calls[2][0] as string
    expect(first).toContain('release_title=')
    expect(second).toContain('track=')
    expect(third).toContain('&q=')
  })

  // Raw tag values sabotage the structured fields: Discogs files a "pres." alias under the
  // lead act, and catalogs omit the "(Original Mix)" marker — an exact-field query carrying
  // either returns empty and burns the precise attempt. Clean both with the same helpers
  // the free-text candidates already use.
  it('cleans a presents-alias and an original-mix marker off the structured hints', async () => {
    const fetchMock = mockFetch([{ id: 51 }])
    await search('brian cross shine', 'tok', undefined, {
      artist: 'Brian Cross pres. Fat Synth',
      title: 'Shine (Original Mix)',
    })
    const url = new URL(fetchMock.mock.calls[0][0] as string)
    expect(url.searchParams.get('artist')).toBe('Brian Cross')
    expect(url.searchParams.get('release_title')).toBe('Shine')
  })

  // The limiter token is spent by the request, not the attempt: a repeat of an
  // already-cached structured query makes no network call, so it must not queue
  // behind the rate limiter either — the free-text candidates already worked this
  // way, and the structured shapes must too.
  it('spends no limiter token on a cached structured query', async () => {
    mockFetch([{ id: 31 }])
    const hints = { artist: 'Autechre', title: 'Amber' }
    await search('autechre amber', 'tok', undefined, hints)
    acquire.mockClear()
    await search('autechre amber', 'tok', undefined, hints)
    expect(acquire).not.toHaveBeenCalled()
  })

  // The catalog-number candidate searched as free text (q=) matches the code anywhere —
  // titles, label names — and returns dozens of unrelated rows; the catno field returns
  // just the pressings actually filed under it, in the candidate's same turn.
  it('searches the catalog-number candidate on the catno field, not as free text', async () => {
    const fetchMock = mockSequence([res(200, { results: [] }), res(200, { results: [{ id: 41 }] })])
    const out = await search('inexistent noise', 'tok', undefined, { catalogNumber: 'ANJ-001' })
    expect(out).toEqual([{ id: 41, provider: 'discogs' }])
    const second = fetchMock.mock.calls[1][0] as string
    expect(second).toContain(`catno=${encodeURIComponent('ANJ-001')}`)
    expect(second).not.toContain('&q=')
  })

  // No hints (a raw filename search) means there's nothing to fill the structured
  // fields, so it must go straight to free-text as before — no wasted extra call.
  it('skips the structured query and uses free-text when hints are missing', async () => {
    const fetchMock = mockFetch([{ id: 13 }])
    await search('some raw filename', 'tok')
    const first = fetchMock.mock.calls[0][0] as string
    expect(first).toContain('&q=')
    expect(first).not.toContain('release_title=')
  })

  // The first candidate keeps the mix name; when it finds nothing the client retries
  // the parenthetical-stripped query, which is what surfaces the release.
  it('searches the bare title first for an "(Original Mix)" tag, then the full one', async () => {
    // "(Original Mix)" is the file's name for the default version; searching it returns
    // noise that blocks the bare fallback, so the bare title now leads and the full one is
    // only tried when it finds nothing.
    const fetchMock = mockSequence([res(200, { results: [] }), res(200, { results: [{ id: 9 }] })])
    const out = await search('Cascade Probe (Original Mix)', 'tok')
    expect(out).toEqual([{ id: 9, provider: 'discogs' }])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const first = fetchMock.mock.calls[0][0] as string
    expect(first).toContain(encodeURIComponent('Cascade Probe'))
    expect(first).not.toContain(encodeURIComponent('(Original Mix)'))
  })
})

describe('getRelease', () => {
  // Hover-prefetch warms the top release so opening a track shows its tracklist
  // (and the suggested-track tick) with no network wait; caching by id means that
  // warm-up, and the click that follows, hit Discogs only once.
  it('serves a repeated release id from cache instead of hitting Discogs again', async () => {
    const fetchMock = mockRelease({ id: 7001, title: 'X', artists: [], tracklist: [] })
    const first = await getRelease(7001, 'tok')
    const second = await getRelease(7001, 'tok')
    expect(second).toEqual(first)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports a release id as cached only once it has been fetched', async () => {
    mockRelease({ id: 7100, title: 'X', artists: [], tracklist: [] })
    expect(hasCachedRelease(7100)).toBe(false)
    await getRelease(7100, 'tok')
    expect(hasCachedRelease(7100)).toBe(true)
  })

  it('keys the cache by id so a different release still fetches', async () => {
    const fetchMock = mockRelease({ id: 0, title: 'X', artists: [], tracklist: [] })
    await getRelease(7002, 'tok')
    await getRelease(7003, 'tok')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('retryDelayMs', () => {
  // Discogs returns Retry-After (in seconds) on a 429; honoring it waits exactly as
  // long as asked instead of guessing.
  it('honors a numeric Retry-After header, converted to ms', () => {
    expect(retryDelayMs(0, '2')).toBe(2000)
  })

  it('retries immediately when the server says Retry-After: 0', () => {
    expect(retryDelayMs(0, '0')).toBe(0)
  })

  // No header → exponential backoff so repeated hammering eases off rather than
  // retrying at a fixed interval.
  it('backs off exponentially when there is no header', () => {
    expect(retryDelayMs(0, null)).toBe(1000)
    expect(retryDelayMs(2, null)).toBe(4000)
  })

  it('caps the backoff so a late attempt never waits absurdly long', () => {
    expect(retryDelayMs(10, null)).toBe(8000)
  })

  // A hostile or buggy Retry-After (e.g. 3600s) would otherwise sleep for an hour
  // while still holding the request's rate-limiter token. The same ceiling applies.
  it('caps an oversized Retry-After header to the same ceiling', () => {
    expect(retryDelayMs(0, '3600')).toBe(8000)
  })
})

describe('search rate-limit retry', () => {
  // A single 429 during a busy session shouldn't surface as a failure: backing off
  // and retrying recovers transparently.
  it('retries after a 429 and returns the eventual results', async () => {
    const fetchMock = mockSequence([res(429, {}, '0'), res(200, { results: [{ id: 9 }] })])
    const out = await search('retry once query', 'tok')
    expect(out).toEqual([{ id: 9, provider: 'discogs' }])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  // The first attempt spends a limiter token; the retry is a separate request, so it
  // must take another token rather than slipping past the limiter during a 429 storm.
  it('takes a fresh limiter token for the retry, not just the first attempt', async () => {
    acquire.mockClear()
    mockSequence([res(429, {}, '0'), res(200, { results: [{ id: 11 }] })])
    await search('retry token query', 'tok')
    expect(acquire).toHaveBeenCalledTimes(2)
  })

  // Persistent 429s must eventually give up — not loop forever — and surface the
  // rate-limit message after a bounded number of attempts.
  it('gives up after the retry limit and surfaces the rate-limit error', async () => {
    const fetchMock = mockSequence([res(429, {}, '0')])
    // The stamped key, not the sentence: the wording is the renderer's now.
    await expect(search('always limited query', 'tok')).rejects.toThrow(
      /SURCO_ERR:discogsRateLimit/,
    )
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  // The editor's panel shows the wait and retries on its own: holding its search for
  // every silent retry left the panel on a skeleton with no word of why.
  it('reports the limit at once when the caller does its own retrying', async () => {
    const fetchMock = mockSequence([res(429, {}, '0')])
    await expect(
      search('panel limited query', 'tok', 'high', undefined, [], 0, false),
    ).rejects.toThrow(/SURCO_ERR:discogsRateLimit/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  // The sweep asking for the same search at the same moment still wants its patient
  // retries; joining the panel's request would hand it the panel's quick failure.
  it('does not hand a quick failure to a caller that waits out the limit', async () => {
    mockSequence([res(429, {}, '0'), res(200, { results: [{ id: 12 }] })])
    const panel = search('shared limited query', 'tok', 'high', undefined, [], 0, false)
    const sweep = search('shared limited query', 'tok', 'high')
    await expect(panel).rejects.toThrow(/SURCO_ERR:discogsRateLimit/)
    await expect(sweep).resolves.toEqual([{ id: 12, provider: 'discogs' }])
  })

  // The focused track's sweep often asks first: joining its patient request would put the
  // panel back on a silent skeleton for every retry.
  it('reports the limit at once even when a patient search for the same query runs', async () => {
    mockSequence([res(429, {}, '0'), res(429, {}, '0'), res(200, { results: [{ id: 13 }] })])
    const sweep = search('sweep first query', 'tok', 'high')
    const panel = search('sweep first query', 'tok', 'high', undefined, [], 0, false)
    await expect(panel).rejects.toThrow(/SURCO_ERR:discogsRateLimit/)
    await expect(sweep).resolves.toEqual([{ id: 13, provider: 'discogs' }])
  })

  // Each patient caller falling back on its own after the panel's 429 made one request per
  // caller for the same search, right when Discogs is asking for fewer.
  it('makes one fallback request for every patient caller the panel let down', async () => {
    const fetchMock = mockSequence([res(429, {}, '0'), res(200, { results: [{ id: 14 }] })])
    const panel = search('panel first query', 'tok', 'high', undefined, [], 0, false)
    const sweeps = [1, 2, 3].map(() => search('panel first query', 'tok', 'high'))
    await expect(panel).rejects.toThrow(/SURCO_ERR:discogsRateLimit/)
    for (const sweep of sweeps)
      await expect(sweep).resolves.toEqual([{ id: 14, provider: 'discogs' }])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  // The panel's own request must not hide the patient one already running: a later patient
  // caller would join the panel's and fall back to a request of its own on the panel's 429.
  it('keeps a later patient caller on the patient request when the panel asks meanwhile', async () => {
    const fetchMock = mockSequence([res(200, { results: [{ id: 15 }] }), res(429, {}, '0')])
    const sweep = search('patient first query', 'tok', 'high')
    const panel = search('patient first query', 'tok', 'high', undefined, [], 0, false)
    const later = search('patient first query', 'tok', 'high')
    await expect(sweep).resolves.toEqual([{ id: 15, provider: 'discogs' }])
    await expect(panel).rejects.toThrow(/SURCO_ERR:discogsRateLimit/)
    await expect(later).resolves.toEqual([{ id: 15, provider: 'discogs' }])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  // Kept off the patient entry, the panel's request was registered nowhere: a second panel
  // asking for the same track while the prefetch ran made a third request of its own.
  it('lets a second panel join the first while a patient request runs', async () => {
    const fetchMock = mockSequence([
      res(200, { results: [{ id: 16 }] }),
      res(200, { results: [{ id: 16 }] }),
      res(200, { results: [{ id: 16 }] }),
    ])
    const prefetch = search('two panels query', 'tok', 'high')
    const first = search('two panels query', 'tok', 'high', undefined, [], 0, false)
    const second = search('two panels query', 'tok', 'high', undefined, [], 0, false)
    await Promise.all([prefetch, first, second])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('request timeout', () => {
  // A hung connection (sleep/wake, captive portal) must not leave the search pending
  // forever with its limiter token spent: every request carries an abort signal so a
  // stalled socket times out instead of hanging the caller.
  it('sends every API request with an abort signal so a stalled socket times out', async () => {
    const fetchMock = mockFetch([{ id: 9 }])
    await search('timeout probe query', '')
    const opts = fetchMock.mock.calls[0][1] as { signal?: unknown }
    expect(opts?.signal).toBeInstanceOf(AbortSignal)
  })
})

describe('matchesFormats', () => {
  // The user filters search to certain release formats (e.g. only Vinyl). An empty
  // filter must accept everything, so the default behaviour is unchanged.
  it('accepts every result when no format is selected', () => {
    expect(matchesFormats(result({ format: ['CD', 'Album'] }), [])).toBe(true)
  })

  it('keeps a result carrying one of the selected formats', () => {
    expect(matchesFormats(result({ format: ['Vinyl', 'LP', 'Album'] }), ['Vinyl'])).toBe(true)
  })

  it('drops a result in none of the selected formats', () => {
    expect(matchesFormats(result({ format: ['CD', 'Album'] }), ['Vinyl'])).toBe(false)
  })

  it('treats a result with no format array as not matching an active filter', () => {
    expect(matchesFormats(result({ format: undefined }), ['Vinyl'])).toBe(false)
  })
})

describe('search format filter', () => {
  // One selected format goes through the API's own filter, so the whole 20-result page
  // comes back as that format instead of a mix we'd thin out afterwards.
  it('filters server-side via the format param when exactly one format is selected', async () => {
    const fetchMock = mockFetch([{ id: 1, format: ['Vinyl', 'LP'] }])
    await search('format one vinyl', 'tok', undefined, undefined, ['Vinyl'])
    const url = fetchMock.mock.calls[0][0] as string
    expect(url).toContain('format=Vinyl')
    expect(url).toContain('per_page=20')
  })

  // The API takes only one format value, so several selected formats fetch a larger page
  // and filter in the client — keeping a result that carries any chosen format.
  it('filters client-side and fetches a larger page when several formats are selected', async () => {
    const fetchMock = mockFetch([
      { id: 1, format: ['Vinyl', 'LP'] },
      { id: 2, format: ['CD', 'Album'] },
      { id: 3, format: ['Cassette'] },
    ])
    const res = await search('format many', 'tok', undefined, undefined, ['Vinyl', 'CD'])
    const url = fetchMock.mock.calls[0][0] as string
    expect(url).not.toContain('&format=')
    expect(url).toContain('per_page=50')
    expect(res.map((r) => r.id)).toEqual([1, 2])
  })

  // No filter is the default: the request must look exactly as before, with no format
  // param and the original page size.
  it('adds no format param and keeps page 20 when no format is selected', async () => {
    const fetchMock = mockFetch([{ id: 1 }])
    await search('format none', 'tok')
    const url = fetchMock.mock.calls[0][0] as string
    expect(url).not.toContain('format=')
    expect(url).toContain('per_page=20')
  })

  // The page has to cover what the panel will show: asking for 20 while Settings is set
  // to 50 means the list can never fill, and the 50 option quietly lies. Discogs caps
  // per_page at 100, so the request is clamped there.
  it('fetches a page that covers the shown-results setting', async () => {
    const fetchMock = mockFetch([{ id: 1 }])
    await search('wants fifty', 'tok', undefined, undefined, [], 50)
    expect(fetchMock.mock.calls[0][0] as string).toContain('per_page=50')
  })

  // Client-side format filtering thins the page, so several formats fetch double the
  // shown count to leave enough survivors — still clamped to the API's own ceiling.
  it('doubles the page for client-side format filtering and clamps at 100', async () => {
    const fetchMock = mockFetch([{ id: 1, format: ['Vinyl'] }])
    await search('many formats', 'tok', undefined, undefined, ['Vinyl', 'CD'], 50)
    expect(fetchMock.mock.calls[0][0] as string).toContain('per_page=100')
  })

  // A small setting must not shrink the page below the old floor: the auto-match probe
  // scans the full set independently of what the panel shows, so a user who displays 5
  // results still gets the same suggestion quality as before.
  it('keeps the floor when the shown-results setting is small', async () => {
    const fetchMock = mockFetch([{ id: 1 }])
    await search('wants five', 'tok', undefined, undefined, [], 5)
    expect(fetchMock.mock.calls[0][0] as string).toContain('per_page=20')
  })
})

describe('dedupeResults', () => {
  // A popular album returns the same row once per repress; collapsing rows that render
  // identically (title, year, label, format) keeps the list readable.
  it('collapses results that would render identically, keeping the first', () => {
    const out = dedupeResults([
      result({
        id: 1,
        title: 'Discovery',
        year: '2001',
        label: ['Virgin'],
        format: ['Vinyl', 'LP'],
      }),
      result({
        id: 2,
        title: 'Discovery',
        year: '2001',
        label: ['Virgin'],
        format: ['Vinyl', 'LP'],
      }),
    ])
    expect(out.map((r) => r.id)).toEqual([1])
  })

  // Editions that differ in any shown field are distinct (their tracklist/catno may be
  // the one the user needs), so they must survive.
  it('keeps editions that differ in year, label or format', () => {
    const out = dedupeResults([
      result({ id: 1, title: 'Discovery', year: '2001', label: ['Virgin'], format: ['Vinyl'] }),
      result({ id: 2, title: 'Discovery', year: '2021', label: ['Virgin'], format: ['Vinyl'] }),
      result({ id: 3, title: 'Discovery', year: '2001', label: ['Virgin'], format: ['CD'] }),
    ])
    expect(out.map((r) => r.id)).toEqual([1, 2, 3])
  })

  // The catalogue number is now shown and is the surest way to tell two pressings apart, so
  // editions that differ only by catno are distinct rows, not duplicates to collapse.
  it('keeps pressings that differ only by catalogue number', () => {
    const out = dedupeResults([
      result({ id: 1, title: 'Discovery', year: '2001', label: ['Virgin'], catno: 'V-1' }),
      result({ id: 2, title: 'Discovery', year: '2001', label: ['Virgin'], catno: 'V-2' }),
    ])
    expect(out.map((r) => r.id)).toEqual([1, 2])
  })

  it('search collapses duplicate editions from the response', async () => {
    mockFetch([
      { id: 1, title: 'Dup', year: '2001', label: ['L'], format: ['Vinyl'] },
      { id: 2, title: 'Dup', year: '2001', label: ['L'], format: ['Vinyl'] },
    ])
    const out = await search('dedupe search query', 'tok')
    expect(out.map((r) => r.id)).toEqual([1])
  })
})

describe('lookup cache persistence across sessions', () => {
  // The whole point of backing the caches with lookupCacheStore: a search/release
  // already fetched in a previous session must come back on the next launch without
  // hitting Discogs again or spending a limiter token — vi.resetModules() plus a
  // fresh import simulates that restart against the same on-disk cache file.
  it('serves a search and a release from a previous session without refetching', async () => {
    vi.useFakeTimers()
    const searchFetch = mockFetch([{ id: 501 }])
    await search('persisted across sessions', 'tok')
    const releaseFetch = mockRelease({
      id: 8001,
      title: 'Persisted Release',
      artists: [],
      tracklist: [],
    })
    await getRelease(8001, 'tok')
    // Flush the debounced disk write before "restarting".
    await vi.runAllTimersAsync()
    vi.useRealTimers()
    // The debounced write is asynchronous: wait for it to land before "restarting".
    const { readFileSync } = require('node:fs')
    const { join } = require('node:path')
    await vi.waitFor(() =>
      expect(readFileSync(join(discogsCacheDir, 'discogs-lookup-cache.json'), 'utf-8')).toContain(
        'persisted across sessions',
      ),
    )

    vi.resetModules()
    const restarted = await import('./discogs')
    const freshFetch = vi.fn()
    vi.stubGlobal('fetch', freshFetch)

    expect(restarted.hasCachedSearch('persisted across sessions')).toBe(true)
    expect(restarted.hasCachedRelease(8001)).toBe(true)
    const searchResult = await restarted.search('persisted across sessions', 'tok')
    const release = await restarted.getRelease(8001, 'tok')
    expect(searchResult).toEqual([{ id: 501, provider: 'discogs' }])
    expect(release).toEqual({
      id: 8001,
      title: 'Persisted Release',
      artists: [],
      tracklist: [],
      provider: 'discogs',
    })
    expect(freshFetch).not.toHaveBeenCalled()
    expect(searchFetch).toHaveBeenCalledTimes(1)
    expect(releaseFetch).toHaveBeenCalledTimes(1)
  })
})

// These reach the search panel through mainErrorMessage, which translates a stamped key and
// shows any other message as it came. Written as Spanish sentences, they reached every
// user in Spanish whatever language Surco was set to.
describe('failures the user reads', () => {
  it('stamps a translatable key when Discogs answers with an HTTP error', async () => {
    mockSequence([res(500, {})])
    await expect(search('discogs down query', 'tok')).rejects.toThrow(
      /^SURCO_ERR:discogsUnavailable/,
    )
  })
})

// The editor's panel, the auto-match sweep and the hover prefetch can all ask for the same
// track at once. The cache only fills when a request finishes, so each of them used to walk
// the whole paced query ladder on its own: the same search two or three times over, each
// one queued behind the others for a request it did not need to make.
describe('identical requests in flight', () => {
  it('shares one search between callers asking for it at the same time', async () => {
    const fetchMock = mockFetch([{ id: 1 }])

    const [a, b] = await Promise.all([
      search('in flight shared', 'tok', 'low'),
      search('in flight shared', 'tok', 'low'),
    ])

    expect(a).toEqual(b)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  // The editor's own search must never wait in the background queue: a low-priority request
  // already in flight is not shared with a high-priority caller.
  it('does not make a high-priority caller wait on a low-priority request', async () => {
    const fetchMock = mockFetch([{ id: 1 }])

    await Promise.all([
      search('in flight priority', 'tok', 'low'),
      search('in flight priority', 'tok', 'high'),
    ])

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('shares one release load between callers asking for it at the same time', async () => {
    const fetchMock = mockRelease({ id: 4242, title: 'Shared', tracklist: [] })

    await Promise.all([getRelease(4242, 'tok', 'low'), getRelease(4242, 'tok', 'low')])

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

// Label and promo downloads tag the label as the artist and put "Act - Track" in the title.
// Every precise search pinned to the label missed, and the free-text ladder behind them
// either found nothing or homonyms. The act and track the title names get the same precise
// searches, after the ones a well-tagged file resolves with, so those resolve as before.
describe('search on a title that carries its own artist', () => {
  it('runs the precise artist and title search on the act and track the title names', async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      status: 200,
      ok: true,
      json: async () => ({
        results: url.includes('artist=Francesco%20Donadoni&release_title=Funky%20Roll')
          ? [{ id: 77, title: 'Francesco Donadoni - Funky Roll' }]
          : [],
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const results = await search(
      'HH Traxx Francesco Donadoni - Funky Roll (Original mix)',
      'tok',
      'low',
      {
        artist: 'HH Traxx',
        title: 'Francesco Donadoni - Funky Roll (Original mix)',
      },
    )

    expect(results.map((r) => r.id)).toEqual([77])
  })
})
