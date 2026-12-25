import { describe, expect, it, vi } from 'vitest'
import type { Release, SearchProviderId, SearchResult } from '../../../shared/types'
import type { TrackItem } from '../types'
import {
  acceptReviewOf,
  acceptReviewPatch,
  autoMatchRelease,
  clearedTrackPatch,
  holdsAutoMatch,
  isHandEdit,
  MAX_AUTO_PROBE,
  matchActivityReport,
  matchTargetOf,
  type ProbedCandidate,
  type ProbeMatch,
  searchHintsFor,
  shouldAutoApplyMatch,
  suggestionOf,
  tracksToAutoMatch,
} from './autoMatch'
import { coverSourceOf } from './coverSource'
import { bestMatch, confidenceTier } from './release'

function release(id: number, over: Partial<Release> = {}): Release {
  return { provider: 'discogs', id, title: 'Album', artists: [], tracklist: [], ...over }
}

function searchResult(id: number): SearchResult {
  return { provider: 'discogs', id, title: `Result ${id}` }
}

// Title + duration both agreeing scores 1.0 → 'high', the only tier auto-match applies.
const HIGH = { position: '1', title: 'My Song', duration: '3:20' }
// Title alone, a substring hit (0.7) with no duration → 'review', not auto-applied.
const REVIEW = { title: 'My Song (Club Mix)', position: '1' }
// One shared word (0.3) and no duration → 'low', too weak even to flag for review.
const LOW = { title: 'My Different Tune', position: '1' }

const target = { title: 'My Song', durationSec: 200 }

// The editor auto-applies a high-tier match on open so the manual flow doesn't cost the
// one click the sweep would have spared — but only in the exact conditions the sweep uses,
// so it never writes over a deliberate pick or an edit in flight.
describe('shouldAutoApplyMatch', () => {
  const base = {
    autoMatchOn: true,
    tier: 'high' as const,
    hasMatchedTrack: true,
    alreadyMatched: false,
    editing: false,
    multi: false,
  }

  it('applies a high-tier match on an untouched, unedited single track', () => {
    expect(shouldAutoApplyMatch(base)).toBe(true)
  })

  it('stays out of the way entirely when the user turned auto-match off', () => {
    // Off means "don't write metadata without a deliberate click" — browsing tracks with
    // j/k must not start applying matches just because the editor opened on each.
    expect(shouldAutoApplyMatch({ ...base, autoMatchOn: false })).toBe(false)
  })

  it('never applies a review or low tier — those stay a click', () => {
    expect(shouldAutoApplyMatch({ ...base, tier: 'review' })).toBe(false)
    expect(shouldAutoApplyMatch({ ...base, tier: 'low' })).toBe(false)
    expect(shouldAutoApplyMatch({ ...base, tier: undefined })).toBe(false)
  })

  it('does nothing when there is no confidently matched track', () => {
    expect(shouldAutoApplyMatch({ ...base, hasMatchedTrack: false })).toBe(false)
  })

  it('leaves an already-matched track alone so it never overwrites a pick or the sweep', () => {
    expect(shouldAutoApplyMatch({ ...base, alreadyMatched: true })).toBe(false)
  })

  it('holds off while the user is editing a field, so a landing match cannot revert their words', () => {
    expect(shouldAutoApplyMatch({ ...base, editing: true })).toBe(false)
  })

  it('never auto-applies in multi-select, where one release cannot speak for the whole selection', () => {
    expect(shouldAutoApplyMatch({ ...base, multi: true })).toBe(false)
  })
})

describe('autoMatchRelease', () => {
  it('returns the first release whose best track is high confidence', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(1), searchResult(2)]),
      getRelease: vi
        .fn()
        .mockResolvedValueOnce(release(1, { tracklist: [REVIEW] }))
        .mockResolvedValueOnce(release(2, { tracklist: [HIGH] })),
    }
    const m = await autoMatchRelease('my song', target, api)
    expect(m?.release.id).toBe(2)
    expect(m?.track).toEqual(HIGH)
  })

  // When two candidates in the same concurrency batch both clear the bar, rank order — not
  // whichever request happened to resolve first — decides the winner, exactly as the serial
  // walk returned the earliest accepted one. Both here score high; the higher-ranked must win.
  it('returns the highest-ranked accepted match when a batch has several', async () => {
    const results = [
      { provider: 'discogs' as const, id: 1, title: 'My Song — the wanted one' },
      { provider: 'discogs' as const, id: 2, title: 'Various — a compilation' },
    ]
    const api = {
      search: vi.fn().mockResolvedValue(results),
      // Both releases carry a high-scoring track; id 2 resolves first to prove the winner is
      // decided by rank, not resolution order.
      getRelease: vi.fn((r: { id: number }) =>
        r.id === 2
          ? Promise.resolve(release(2, { tracklist: [HIGH] }))
          : Promise.resolve(release(1, { tracklist: [HIGH] })),
      ),
    }
    const m = await autoMatchRelease('my song', { title: 'My Song', durationSec: 200 }, api)
    // preRankResults ranks the title naming the file's track ahead of the compilation, so id 1
    // wins even though id 2's load resolved first.
    expect(m?.release.id).toBe(1)
  })

  it('stops probing the next batch once a high match is found', async () => {
    const results = Array.from({ length: 8 }, (_, i) => searchResult(i + 1))
    const api = {
      search: vi.fn().mockResolvedValue(results),
      getRelease: vi.fn().mockResolvedValue(release(1, { tracklist: [HIGH] })),
    }
    await autoMatchRelease('my song', target, api)
    // The first release already matches. Releases load in a bounded-concurrency window, so the
    // first batch of up to LOAD_CONCURRENCY loads together — but once it yields a high match no
    // further batch is started, so the whole cap of 8 is never crawled. The extra loads in the
    // first batch are the price of overlapping the ~1.2 s Bandcamp page loads that made the
    // serial worst case ~10 s a track.
    expect(api.getRelease.mock.calls.length).toBeLessThanOrEqual(4)
    expect(api.getRelease.mock.calls.length).toBeGreaterThanOrEqual(1)
  })

  // No release clears the 'high' bar, but a plausible Discogs title hit ('review' tier) is
  // surfaced as a suggestion for the user to confirm, not dropped: the sweep flags it
  // instead of applying it unattended.
  it('returns a Discogs review-tier match when no high is found', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(1)]),
      getRelease: vi.fn().mockResolvedValue(release(1, { tracklist: [REVIEW] })),
    }
    const m = await autoMatchRelease('my song', target, api)
    expect(m?.release.id).toBe(1)
    expect(confidenceTier(m?.confidence ?? 0)).toBe('review')
  })

  // Below the review bar there's nothing worth a human glance, so the sweep stays silent
  // and leaves the row open for a later re-probe.
  it('returns undefined when nothing even reaches the review bar', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(1)]),
      getRelease: vi.fn().mockResolvedValue(release(1, { tracklist: [LOW] })),
    }
    expect(await autoMatchRelease('my song', target, api)).toBeUndefined()
  })

  // A matching catalog number is the strongest evidence a file names this exact pressing, so
  // a review-tier title hit on a release whose catno the file carries is promoted to high and
  // applied unattended — the whole point of scoring the catno: fewer manual reviews.
  it('applies a review-tier match unattended when the file’s catalog number matches the release', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(1)]),
      getRelease: vi
        .fn()
        .mockResolvedValue(
          release(1, { tracklist: [REVIEW], labels: [{ name: 'L', catno: 'SR-001' }] }),
        ),
    }
    const withCatno = { ...target, durationSec: undefined, catalogNumber: 'sr 001' }
    const m = await autoMatchRelease('my song', withCatno, api)
    expect(m?.release.id).toBe(1)
    expect(confidenceTier(m?.confidence ?? 0)).toBe('high')
  })

  // The boost lifts, it does not rescue: a matching catno on an otherwise-wrong track (a shared
  // pressing of a different cut) must stay below the bar, so a low-tier hit is never applied.
  it('does not let a matching catalog number rescue a low-tier match', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(1)]),
      getRelease: vi
        .fn()
        .mockResolvedValue(
          release(1, { tracklist: [LOW], labels: [{ name: 'L', catno: 'SR-001' }] }),
        ),
    }
    const withCatno = { title: 'My Song', catalogNumber: 'SR-001' }
    expect(await autoMatchRelease('my song', withCatno, api)).toBeUndefined()
  })

  // A release with no durations scores 1.0 on the title alone (weights renormalise over
  // the signals present), so an exact one-word title on another act's release would be
  // applied unattended. The probe must hand that to a human instead: flag it review.
  it('flags an exact-title hit with nothing to corroborate it for review, never applying it', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(1)]),
      getRelease: vi.fn().mockResolvedValue(
        release(1, {
          artists: [{ name: 'Another Act' }],
          tracklist: [{ position: '1', title: 'My Song' }],
        }),
      ),
    }
    const m = await autoMatchRelease('my song', { title: 'My Song', artist: 'Artist' }, api)
    expect(m?.release.id).toBe(1)
    expect(m?.tier).toBe('review')
  })

  // The tier callers act on is the probe's guarded verdict, not something re-derived from
  // the raw confidence — a demoted match still carries confidence above the high bar.
  it('reports the guarded tier alongside the raw confidence', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(1)]),
      getRelease: vi.fn().mockResolvedValue(release(1, { tracklist: [HIGH] })),
    }
    const m = await autoMatchRelease('my song', target, api)
    expect(m?.tier).toBe('high')
  })

  // A high match anywhere outranks a Discogs review suggestion: when Discogs only musters
  // a review-tier hit, a confident Bandcamp match still wins and is applied outright.
  it('prefers a high match from any source over a Discogs review suggestion', async () => {
    const api = {
      search: vi.fn(async (_q: string, provider: SearchProviderId) => [
        searchResult(provider === 'discogs' ? 1 : 2),
      ]),
      getRelease: vi.fn(async (r: { id: number }) =>
        r.id === 1 ? release(1, { tracklist: [REVIEW] }) : release(2, { tracklist: [HIGH] }),
      ),
      providers: ['discogs', 'bandcamp'] as SearchProviderId[],
    }
    const m = await autoMatchRelease('my song', target, api)
    expect(m?.release.id).toBe(2)
    expect(confidenceTier(m?.confidence ?? 0)).toBe('high')
  })

  // Bandcamp's uncurated catalog is full of re-uploads and DJ sets carrying a track's name, so
  // a borderline title hit there is noise unless the act agrees too (see below).
  it('never surfaces a Bandcamp suggestion whose artist does not agree', async () => {
    const api = {
      search: vi.fn(async (_q: string, provider: SearchProviderId) =>
        provider === 'bandcamp' ? [searchResult(2)] : [],
      ),
      getRelease: vi.fn().mockResolvedValue(release(2, { tracklist: [REVIEW] })),
      providers: ['discogs', 'bandcamp'] as SearchProviderId[],
    }
    expect(await autoMatchRelease('my song', target, api)).toBeUndefined()
  })

  // The API can return a structurally broken release (no tracklist). It must be
  // skipped exactly like one that failed to load — not thrown out of the probe, where
  // it would sink a whole sweep as an unhandled rejection.
  it('skips a malformed release and probes the next', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(1), searchResult(2)]),
      getRelease: vi
        .fn()
        .mockResolvedValueOnce({ id: 1, title: 'Album' } as Release)
        .mockResolvedValueOnce(release(2, { tracklist: [HIGH] })),
    }
    const m = await autoMatchRelease('my song', target, api)
    expect(m?.release.id).toBe(2)
  })

  it('skips a release that fails to load and probes the next', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(1), searchResult(2)]),
      getRelease: vi
        .fn()
        .mockRejectedValueOnce(new Error('429'))
        .mockResolvedValueOnce(release(2, { tracklist: [HIGH] })),
    }
    const m = await autoMatchRelease('my song', target, api)
    expect(m?.release.id).toBe(2)
  })

  it('returns undefined when the search itself fails rather than throwing', async () => {
    const api = {
      search: vi.fn().mockRejectedValue(new Error('network')),
      getRelease: vi.fn(),
    }
    expect(await autoMatchRelease('my song', target, api)).toBeUndefined()
  })

  it('does not call the network without a query or a title to match on', async () => {
    const api = { search: vi.fn(), getRelease: vi.fn() }
    expect(await autoMatchRelease('', target, api)).toBeUndefined()
    expect(await autoMatchRelease('my song', { title: '' }, api)).toBeUndefined()
    expect(api.search).not.toHaveBeenCalled()
  })

  it('probes the release naming the file artist first, even when Discogs ranks it lower', async () => {
    const artistTarget = { title: 'One More Time', artist: 'Daft Punk', durationSec: 320 }
    const api = {
      search: vi.fn().mockResolvedValue([
        { provider: 'discogs', id: 1, title: 'Various - Mega Compilation' },
        { provider: 'discogs', id: 2, title: 'Daft Punk - Discovery' },
      ]),
      getRelease: vi.fn().mockImplementation((result: { id: number }) =>
        Promise.resolve(
          release(result.id, {
            tracklist: [{ position: '1', title: 'One More Time', duration: '5:20' }],
          }),
        ),
      ),
    }
    const m = await autoMatchRelease('one more time daft punk', artistTarget, api)
    // Re-ranking moved Discovery ahead of the compilation, so when both load in the same
    // batch the lowest-ranked accepted match wins — Discovery, not the compilation. The
    // ranking is what still decides the answer; concurrency only changes how many load.
    expect(m?.release.id).toBe(2)
    expect(api.getRelease).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }))
  })

  it('probes at most the cap, even when no match is found', async () => {
    const results = Array.from({ length: 20 }, (_, i) => searchResult(i + 1))
    const api = {
      search: vi.fn().mockResolvedValue(results),
      getRelease: vi.fn().mockResolvedValue(release(0, { tracklist: [REVIEW] })),
    }
    await autoMatchRelease('my song', target, api, 8)
    expect(api.getRelease).toHaveBeenCalledTimes(8)
  })

  // The no-match worst case used to load all 8 releases strictly one after another — on
  // Bandcamp, where each page load is ~1.2 s, that alone was ~10 s a track. The releases in
  // a probe are independent reads, so they load in a bounded-concurrency window: several are
  // in flight at once, which is what turns a serial crawl into a few overlapping batches.
  it('loads releases with overlapping requests, not strictly one after another', async () => {
    const results = Array.from({ length: 8 }, (_, i) => searchResult(i + 1))
    let inFlight = 0
    let peak = 0
    const api = {
      search: vi.fn().mockResolvedValue(results),
      // Every release is a review-tier miss, so the probe can't short-circuit and must load
      // the whole cap — the worst case. Each load holds for a tick so overlap is observable.
      getRelease: vi.fn(async () => {
        inFlight++
        peak = Math.max(peak, inFlight)
        await Promise.resolve()
        await Promise.resolve()
        inFlight--
        return release(0, { tracklist: [REVIEW] })
      }),
    }
    await autoMatchRelease('my song', target, api, 8)
    // More than one release was decoding at the same moment — the serial version pinned this
    // at exactly 1.
    expect(peak).toBeGreaterThan(1)
  })
})

describe('autoMatchRelease stored release id', () => {
  // A file already carrying a Discogs release id gets that exact release loaded first, with
  // no text search at all — the whole point of re-tagging an already-matched crate.
  it('loads the stored release directly and never calls search', async () => {
    const api = {
      search: vi.fn(),
      getRelease: vi.fn().mockResolvedValue(release(1, { tracklist: [HIGH] })),
    }
    const m = await autoMatchRelease('my song', { ...target, discogsReleaseId: '1' }, api)
    expect(m?.release.id).toBe(1)
    expect(api.getRelease).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'discogs', id: 1 }),
    )
    expect(api.search).not.toHaveBeenCalled()
  })

  // The stored release may no longer exist (deleted, network error) — the shortcut fails
  // silently and the normal text search runs exactly as if there had been no stored id.
  it('falls back to a text search when the stored release fails to load', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(2)]),
      getRelease: vi
        .fn()
        .mockImplementation((r: { id: number }) =>
          r.id === 1
            ? Promise.reject(new Error('404'))
            : Promise.resolve(release(2, { tracklist: [HIGH] })),
        ),
    }
    const m = await autoMatchRelease('my song', { ...target, discogsReleaseId: '1' }, api)
    expect(m?.release.id).toBe(2)
    expect(api.search).toHaveBeenCalledWith('my song', 'discogs')
  })

  // The file may have drifted since it was tagged (edited by hand, wrong id) — a stored
  // release whose tracklist no longer scores above 'low' isn't trusted either; the normal
  // search still runs and can find the right release.
  it('falls back to a text search when the stored release no longer matches', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(2)]),
      getRelease: vi
        .fn()
        .mockImplementation((r: { id: number }) =>
          Promise.resolve(
            r.id === 1 ? release(1, { tracklist: [LOW] }) : release(2, { tracklist: [HIGH] }),
          ),
        ),
    }
    const m = await autoMatchRelease('my song', { ...target, discogsReleaseId: '1' }, api)
    expect(m?.release.id).toBe(2)
    expect(api.search).toHaveBeenCalled()
  })

  // The id names the disc — when it resolves to a plausible track (even one only worth a
  // human glance), that IS the answer. Searching by title anyway would surface other
  // pressings and Bandcamp noise next to a release we already know, exactly the clutter
  // the stored id exists to avoid, so the search must not run at all.
  it('returns the stored release as a review suggestion without ever searching', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(2)]),
      getRelease: vi
        .fn()
        .mockImplementation((r: { id: number }) =>
          Promise.resolve(
            r.id === 1 ? release(1, { tracklist: [REVIEW] }) : release(2, { tracklist: [HIGH] }),
          ),
        ),
    }
    const m = await autoMatchRelease('my song', { ...target, discogsReleaseId: '1' }, api)
    expect(m?.release.id).toBe(1)
    expect(m?.tier).toBe('review')
    expect(api.search).not.toHaveBeenCalled()
  })

  // The corroboration guard exists to keep a title-only hit from a TEXT SEARCH from
  // writing another act's tags. A stored id carries no such risk: the id itself names
  // the disc (a previous match or the user's own hand), so an exact-title hit on it —
  // the everyday vinyl release that lists no durations — applies unattended instead of
  // stalling as a review suggestion the sweep then never revisits.
  it('applies an exact stored-release hit on confidence alone, without corroboration', async () => {
    const api = {
      search: vi.fn(),
      // Exact title, but the release lists no durations, the file has no artist or
      // catalog number — nothing beyond the title corroborates.
      getRelease: vi
        .fn()
        .mockResolvedValue(release(1, { tracklist: [{ title: 'My Song', position: '1' }] })),
    }
    const m = await autoMatchRelease('my song', { ...target, discogsReleaseId: '1' }, api)
    expect(m?.release.id).toBe(1)
    expect(m?.tier).toBe('high')
    expect(api.search).not.toHaveBeenCalled()
  })
})

describe('autoMatchRelease Bandcamp suggestions', () => {
  const byArtist = { title: 'My Song', durationSec: 200, artist: 'Javier Fig' }
  const bandcampOnly = (tracklist: object[]) => ({
    search: vi.fn(async (_q: string, provider: SearchProviderId) =>
      provider === 'bandcamp' ? [searchResult(2)] : [],
    ),
    getRelease: vi.fn().mockResolvedValue(
      release(2, {
        provider: 'bandcamp',
        artists: [{ name: 'Javier Fig' }],
        tracklist,
      } as Partial<Release>),
    ),
    providers: ['discogs', 'bandcamp'] as SearchProviderId[],
  })

  // "Javier Fig - U Got The Muv (Original Mix)" came back from Bandcamp at 84 %, the right
  // release by the right act, and was dropped without a word: Bandcamp could neither apply
  // it (it needs 92 %) nor suggest it. With the act agreeing it is flagged for a glance,
  // never written unattended.
  it('suggests a borderline Bandcamp match for review when the artist agrees', async () => {
    const m = await autoMatchRelease('my song', byArtist, bandcampOnly([REVIEW]))

    expect(m?.release.id).toBe(2)
    expect(m?.tier).toBe('review')
  })

  // A 'high' score under the stricter Bandcamp floor is not applied either, and it is the
  // likeliest to be right: it is suggested, as a review, never as a high to apply.
  it('suggests, never applies, a Bandcamp match under its stricter floor', async () => {
    const m = await autoMatchRelease(
      'my song',
      { ...byArtist, durationSec: 203.53 },
      bandcampOnly([HIGH]),
    )

    expect(m?.release.id).toBe(2)
    expect(m?.tier).toBe('review')
  })

  // A label's page names the label as artist and keeps the act inside the title. Read
  // against the file's artist before scoring, the sweep scores and hands back the bare
  // title with the file's act and the label in its place, so what it applies is right.
  it('scores and returns a label page track read against the file artist', async () => {
    const api = {
      ...bandcampOnly([]),
      getRelease: vi.fn().mockResolvedValue(
        release(2, {
          provider: 'bandcamp',
          title: 'Da Crew - Song (Original mix)',
          artists: [{ name: 'Label Traxx' }],
          tracklist: [{ position: '1', title: 'Da Crew - Song (Original mix)', duration: '3:20' }],
        }),
      ),
    }
    const m = await autoMatchRelease(
      'da crew song',
      { title: 'Song (Original mix)', durationSec: 200, artist: 'Da Crew' },
      api,
    )

    expect(m?.track).toMatchObject({ title: 'Song (Original mix)', artists: [{ name: 'Da Crew' }] })
    expect(m?.release.labels).toEqual([{ name: 'Label Traxx', catno: '' }])
    expect(m?.confidence).toBe(1)
  })

  // The sweep scores the file's title as matchTargetOf cleans it, which drops "(Original
  // mix)". A label page keeps that marker in its track title, so the scorer must read the
  // release side the same way or the real case stalls at 85 % and never applies itself.
  it('applies a label page track scored from the file through matchTargetOf', async () => {
    const api = {
      ...bandcampOnly([]),
      getRelease: vi.fn().mockResolvedValue(
        release(2, {
          provider: 'bandcamp',
          title: 'Label Traxx Sampler',
          artists: [{ name: 'Label Traxx' }],
          tracklist: [{ position: '1', title: 'Da Crew - Song (Original mix)', duration: '0:30' }],
        }),
      ),
    }
    const file = {
      query: 'da crew song',
      duration: 30,
      meta: { title: 'Song (Original mix)', artist: 'Da Crew' },
    } as TrackItem
    const m = await autoMatchRelease(file.query, matchTargetOf(file), api)

    expect(m?.confidence).toBeGreaterThanOrEqual(0.92)
    expect(m?.tier).toBe('high')
  })

  // Same length is all a wrong release shares with the file; with the act contradicting,
  // the sweep must not write that release unattended. It is not suggested either: an
  // uncurated review is only collected when the artist agrees, so the hit is dropped.
  it('never applies a Bandcamp match whose artist contradicts the file', async () => {
    const m = await autoMatchRelease(
      'my song',
      { ...byArtist, artist: 'Da Crew' },
      bandcampOnly([{ position: '1', title: 'My Song', duration: '3:20' }]),
    )

    expect(m).toBeUndefined()
  })

  // The curated source keeps precedence: its suggestion stands over Bandcamp's.
  it('keeps a Discogs suggestion over a Bandcamp one', async () => {
    const api = {
      search: vi.fn(async (_q: string, provider: SearchProviderId) => [
        searchResult(provider === 'discogs' ? 1 : 2),
      ]),
      getRelease: vi.fn(async (r: { id: number }) =>
        release(r.id, { artists: [{ name: 'Javier Fig' }], tracklist: [REVIEW] }),
      ),
      providers: ['discogs', 'bandcamp'] as SearchProviderId[],
    }
    const m = await autoMatchRelease('my song', byArtist, api)

    expect(m?.release.id).toBe(1)
  })
})

describe('autoMatchRelease Bandcamp fallback', () => {
  // Bandcamp-only releases (self-released, netlabels) aren't on Discogs, so when Discogs
  // comes up empty the sweep tries the fallback source and applies a confident match.
  it('falls back to Bandcamp when Discogs finds nothing', async () => {
    const api = {
      search: vi.fn(async (_q: string, provider: SearchProviderId) =>
        provider === 'bandcamp' ? [searchResult(2)] : [],
      ),
      getRelease: vi.fn().mockResolvedValue(release(2, { tracklist: [HIGH] })),
      providers: ['discogs', 'bandcamp'] as SearchProviderId[],
    }
    const m = await autoMatchRelease('my song', target, api)
    expect(m?.release.id).toBe(2)
    expect(api.search).toHaveBeenCalledWith('my song', 'discogs')
    expect(api.search).toHaveBeenCalledWith('my song', 'bandcamp')
  })

  // The uncurated catalog must clear a stricter bar: a borderline-'high' (~0.88) match that
  // Discogs would apply unattended is rejected when it comes from Bandcamp.
  it('holds the Bandcamp fallback to a stricter confidence floor than Discogs', async () => {
    const borderline = { title: 'My Song', durationSec: 203.53 }
    const mk = (provider: SearchProviderId) => ({
      search: vi.fn(async () => [searchResult(2)]),
      getRelease: vi.fn().mockResolvedValue(release(2, { tracklist: [HIGH] })),
      providers: [provider] as SearchProviderId[],
    })
    expect((await autoMatchRelease('my song', borderline, mk('discogs')))?.release.id).toBe(2)
    expect(await autoMatchRelease('my song', borderline, mk('bandcamp'))).toBeUndefined()
  })

  // Without a duration there's nothing to corroborate a title hit against, so an uncurated
  // source is too risky to probe at all.
  it('does not probe a fallback source for a file with no duration', async () => {
    const api = {
      search: vi.fn(async () => [searchResult(2)]),
      getRelease: vi.fn().mockResolvedValue(release(2, { tracklist: [HIGH] })),
      providers: ['bandcamp'] as SearchProviderId[],
    }
    expect(await autoMatchRelease('my song', { title: 'My Song' }, api)).toBeUndefined()
    expect(api.search).not.toHaveBeenCalled()
  })

  // Discogs is the authoritative source, so a confident Discogs match ends the search —
  // the fallback is never even queried, which also keeps Bandcamp page loads off the sweep.
  it('does not query Bandcamp once Discogs has matched', async () => {
    const api = {
      search: vi.fn(async (_q: string, provider: SearchProviderId) =>
        provider === 'discogs' ? [searchResult(1)] : [searchResult(2)],
      ),
      getRelease: vi.fn().mockResolvedValue(release(1, { tracklist: [HIGH] })),
      providers: ['discogs', 'bandcamp'] as SearchProviderId[],
    }
    const m = await autoMatchRelease('my song', target, api)
    expect(m?.release.id).toBe(1)
    expect(api.search).not.toHaveBeenCalledWith('my song', 'bandcamp')
  })
})

describe('tracksToAutoMatch', () => {
  const track = (over: Partial<TrackItem> = {}): TrackItem =>
    ({
      query: 'artist title',
      autoMatched: false,
      meta: { title: 'Title', discogsReleaseId: undefined },
      ...over,
    }) as TrackItem

  it('keeps tracks that have a query and title but no match yet', () => {
    expect(tracksToAutoMatch([track()])).toHaveLength(1)
  })

  it('skips tracks already auto-matched so a re-run only fills the gaps', () => {
    expect(tracksToAutoMatch([track({ autoMatched: true })])).toHaveLength(0)
  })

  // A track carrying a Discogs id but no matched/autoMatched flag hasn't actually been
  // resolved this session (e.g. a re-imported crate) — the sweep still attempts it, and
  // autoMatchRelease's stored-release shortcut re-confirms it directly instead of a text
  // search finding it again.
  it('still attempts a track that carries a Discogs id but isn’t flagged matched', () => {
    expect(
      tracksToAutoMatch([
        track({ meta: { title: 'Title', discogsReleaseId: '99' } as TrackItem['meta'] }),
      ]),
    ).toHaveLength(1)
  })

  // A manual pick from a provider that writes no Discogs id (Bandcamp) is still a
  // deliberate match: the neutral `matched` flag keeps the sweep from overwriting it.
  it('skips a track already matched even when it carries no Discogs id', () => {
    expect(tracksToAutoMatch([track({ matched: true })])).toHaveLength(0)
  })

  // A track the sweep flagged for review (a plausible but unconfirmed suggestion) waits for
  // the user to confirm it in the editor; re-running the sweep must not re-probe it.
  it('skips a track flagged for review so a re-run never re-probes it', () => {
    expect(tracksToAutoMatch([track({ matchReview: true })])).toHaveLength(0)
  })

  // A DJ who typed the artist of a white label they know better than any catalog must not
  // see it swapped for the release's a few seconds later by a sweep nobody asked to touch it.
  it('skips a track whose tags the user edited by hand', () => {
    expect(tracksToAutoMatch([track({ handEdited: true })])).toHaveLength(0)
  })

  it('skips tracks with nothing to search or score on', () => {
    expect(tracksToAutoMatch([track({ query: '   ' })])).toHaveLength(0)
    expect(tracksToAutoMatch([track({ meta: { title: '  ' } as TrackItem['meta'] })])).toHaveLength(
      0,
    )
  })
})

describe('searchHintsFor', () => {
  const jewel = {
    query: 'Jewel Blacque Moon',
    meta: { artist: 'Jewel', title: 'Blacque Moon', album: 'La Morta!', isrc: 'NLA010600001' },
  } as TrackItem

  it('carries the tags when the search is the one the tags built', () => {
    expect(searchHintsFor(jewel)).toMatchObject({ artist: 'Jewel', title: 'Blacque Moon' })
  })

  // A hand-typed search for another song must search that song: the providers search the
  // tags' fields first and keep only rows naming the tags' artist, so with a Jewel track
  // selected, typing "Kings Of Tomorrow - Finally" brought back Jewel's La Morta! (28/09).
  it('carries no tags when the typed search names another song', () => {
    expect(searchHintsFor(jewel, {}, 'Kings Of Tomorrow - Finally')).toEqual({})
  })

  // artexjay typed "Duran Duran Duran Duran (Deluxe Edition)": the artist and album of the
  // selected track, not its song. As free text MusicBrainz answered with other artists'
  // songs called "Duran Duran"; the typed artist and album are a precise album search.
  it('carries the artist and album the typed search names, as an album search', () => {
    const track = {
      query: 'Duran Duran Planet Earth',
      meta: {
        artist: 'Duran Duran',
        title: 'Planet Earth',
        album: 'Duran Duran (Deluxe Edition)',
        year: '2010',
      },
    } as TrackItem
    expect(searchHintsFor(track, {}, 'Duran Duran Duran Duran (Deluxe Edition)')).toEqual({
      artist: 'Duran Duran',
      album: 'Duran Duran (Deluxe Edition)',
      year: '2010',
      albumTyped: true,
    })
  })

  // artexjay typed "Duran Duran - Duran Duran Deluxe 2010": the edition in his own words
  // and the year of the 2010 set, while his tags carry the 1981 date. Leaving out
  // "Edition" kept it from being the album, and as free text Discogs answered with Rio
  // and Kelly Clarkson; the typed year is the edition he is after.
  it('takes a typed album without its edition and the typed year over the tag', () => {
    const track = {
      query: 'Duran Duran Planet Earth',
      meta: {
        artist: 'Duran Duran',
        title: 'Planet Earth',
        album: 'Duran Duran (Deluxe Edition)',
        year: '1981',
      },
    } as TrackItem
    expect(searchHintsFor(track, {}, 'Duran Duran - Duran Duran Deluxe 2010')).toEqual({
      artist: 'Duran Duran',
      album: 'Duran Duran (Deluxe Edition)',
      year: '2010',
      albumTyped: true,
    })
  })

  it('takes the typed year over the tag when the typed search names the song', () => {
    const track = {
      query: 'Duran Duran Planet Earth',
      meta: { artist: 'Duran Duran', title: 'Planet Earth', year: '1981' },
    } as TrackItem
    expect(searchHintsFor(track, {}, 'Duran Duran Planet Earth 2010').year).toBe('2010')
  })

  // A year that is the song's own name is not a year asked for: "Prince 1999" keeps the
  // tagged 1982.
  it('does not read a year out of the tags it names', () => {
    const track = {
      query: 'Prince 1999',
      meta: { artist: 'Prince', title: '1999', year: '1982' },
    } as TrackItem
    expect(searchHintsFor(track, {}, 'Prince 1999').year).toBe('1982')
  })

  // An untagged artist leaves only the title to recognise the track's own search by.
  it('keeps the tags of a track without an artist when the typed search names its title', () => {
    const untagged = { query: 'Blacque Moon', meta: { title: 'Blacque Moon' } } as TrackItem
    expect(searchHintsFor(untagged, {}, 'blacque moon')).toMatchObject({ title: 'Blacque Moon' })
  })

  // The album alone pins nothing: "La Morta!" by anyone else is not this record.
  it('carries no tags when the typed search names the album but not the artist', () => {
    expect(searchHintsFor(jewel, {}, 'La Morta!')).toEqual({})
  })

  // Refining the tags' own search (a mix name, punctuation, case) is still that song.
  it('keeps the tags for a refinement of their own search', () => {
    expect(searchHintsFor(jewel, {}, 'jewel - blacque moon (original mix)')).toMatchObject({
      artist: 'Jewel',
      title: 'Blacque Moon',
    })
  })

  // The query the app built can lag behind tags the user just corrected (it is set when
  // the file is read); those corrected tags are what the search needs, so only a typed
  // term can drop them.
  it('keeps the tags when no typed term is given, even if the stored query is stale', () => {
    expect(searchHintsFor({ ...jewel, query: 'Old Artist Blacque Moon' })).toMatchObject({
      artist: 'Jewel',
    })
  })
})

describe('matchTargetOf', () => {
  // A search result carries only its year, so the tie-break compares years.
  it('compares the year of a track dated to the day', () => {
    const t = { duration: 1, meta: { title: 'Song', year: '2001-03-12' } } as TrackItem
    expect(matchTargetOf(t).year).toBe('2001')
  })

  it('reads the title, duration, track number, artist, catalog number and year a probe scores against', () => {
    const t = {
      duration: 211,
      meta: {
        title: 'Song',
        trackNumber: '3',
        artist: 'Artist',
        catalogNumber: 'SR-001',
        year: '2001',
      },
    } as TrackItem
    expect(matchTargetOf(t)).toEqual({
      title: 'Song',
      durationSec: 211,
      trackNumber: '3',
      artist: 'Artist',
      catalogNumber: 'SR-001',
      year: '2001',
    })
  })

  // A file whose title tag is the whole duplicated file name must be cleaned before
  // scoring, or it never reaches the confidence bar against the real track title.
  it('cleans a duplicated, track-numbered file-name title before scoring', () => {
    const t = {
      duration: 398,
      meta: {
        title:
          'Francesco Donadoni - Rock that sound (Original mix) - 02 Francesco Donadoni - Rock that sound (Original mix)',
        trackNumber: '',
        artist: 'HH Traxx',
      },
    } as TrackItem
    expect(matchTargetOf(t).title).toBe('Francesco Donadoni - Rock that sound')
  })

  // The Naming pattern writes "(A2) Title (1998)" into the title tag; scoring against
  // that dressed title buried the real one below the suggestion bar (the pattern's own
  // words counted as title words). With the configured pattern the target undresses it
  // — and recovers the track number it wrapped, for the position signal.
  it('undresses a title the configured Naming pattern formatted', () => {
    const t = {
      duration: 211,
      meta: { title: '(A2) Sueño Latino (1998)', trackNumber: '', artist: 'Artist' },
    } as TrackItem
    const target = matchTargetOf(t, { titleFormat: '({trackNumber}) {title} ({year})' })
    expect(target.title).toBe('Sueño Latino')
    expect(target.trackNumber).toBe('A2')
  })

  it("keeps the file's own track number over one recovered from the title", () => {
    const t = {
      duration: 211,
      meta: { title: '(A2) Sueño Latino', trackNumber: 'B1', artist: 'Artist' },
    } as TrackItem
    const target = matchTargetOf(t, { titleFormat: '({trackNumber}) {title} ({year})' })
    expect(target.trackNumber).toBe('B1')
  })

  // The rip stamp sits INSIDE the pattern's dressing ("(A2) Song rip crew (1998)"), so
  // the phrases must go first — with them in place the pattern's suffix never lines up
  // and the undressing would fail.
  it('strips the ignore phrases before undressing the pattern', () => {
    const t = {
      duration: 211,
      meta: { title: '(A2) Sueño Latino rip djotas good (1998)', trackNumber: '' },
    } as TrackItem
    const target = matchTargetOf(t, {
      titleFormat: '({trackNumber}) {title} ({year})',
      ignoreWords: ['rip djotas good'],
    })
    expect(target.title).toBe('Sueño Latino')
    expect(target.trackNumber).toBe('A2')
  })

  it('strips the ignore phrases even with no pattern configured', () => {
    const t = {
      duration: 211,
      meta: { title: 'Sueño Latino rip djotas good', trackNumber: '' },
    } as TrackItem
    expect(matchTargetOf(t, { ignoreWords: ['rip djotas good'] }).title).toBe('Sueño Latino')
  })

  it('still cleans the undressed title like any other', () => {
    const t = {
      duration: 211,
      meta: { title: '(A2) Sueño Latino (Original Mix)', trackNumber: '' },
    } as TrackItem
    const target = matchTargetOf(t, { titleFormat: '({trackNumber}) {title}' })
    expect(target.title).toBe('Sueño Latino')
  })
})

describe('acceptReviewPatch', () => {
  const track = (over: Partial<TrackItem> = {}): TrackItem =>
    ({ id: 't1', meta: { title: 'old', artist: 'old' }, ...over }) as TrackItem

  // Accepting a review suggestion applies the stored release just like clicking it in the
  // editor — the whole point of persisting reviewMatch is to skip the editor detour and the
  // re-probe — and it clears the pending flags so the row leaves the review bucket for good.
  it('builds the release patch and clears the pending review state', () => {
    const rel = release(1, { title: 'Discovery', artists: [{ name: 'Daft Punk' }] })
    const t = track({
      reviewMatch: {
        release: rel,
        track: { position: 'A1', title: 'One More Time' },
        result: searchResult(1),
      },
      matchReview: true,
      matchConfidence: 0.7,
    })
    const patch = acceptReviewPatch(t)
    expect(patch?.meta?.title).toBe('One More Time')
    expect(patch?.meta?.album).toBe('Discovery')
    // Leaves the review bucket and is guarded from re-probing, exactly like a hand-picked match.
    expect(patch?.matched).toBe(true)
    expect(patch?.matchReview).toBe(false)
    expect(patch?.reviewMatch).toBeUndefined()
    // Which catalog filled the row, for the list's per-provider match filter.
    expect(patch?.matchProvider).toBe('discogs')
  })

  // Accepting from the list is the same apply as a click in the editor, so the genres the
  // DJ listed as unwanted must stay out here too, or the setting would hold on one path only.
  it('leaves out the genres the DJ ignores, like the editor does', () => {
    const rel = release(1, { genres: ['Electronic'], styles: ['House'] })
    const t = track({
      reviewMatch: {
        release: rel,
        track: { position: '1', title: 'One' },
        result: searchResult(1),
      },
    })
    expect(acceptReviewPatch(t)?.meta?.genre).toBe('Electronic')
    expect(
      acceptReviewPatch(t, undefined, undefined, false, false, ['electronic'])?.meta?.genre,
    ).toBe('House')
  })

  it('replaces a small embedded cover only when the setting asks for it, since accepting from the list is a batch apply like the editor', () => {
    const rel = release(1, {
      images: [{ type: 'primary', uri: 'https://d/c.jpg', resource_url: '' }],
    })
    const t = track({
      coverUrl: 'thumb',
      embeddedCover: 'thumb',
      embeddedCoverDims: { w: 300, h: 300 },
      reviewMatch: {
        release: rel,
        track: { position: '1', title: 'One' },
        result: searchResult(1),
      },
    })
    expect(acceptReviewPatch(t)?.coverUrl).toBe('thumb')
    expect(acceptReviewPatch(t, undefined, undefined, false, true)?.coverUrl).toBe(
      'https://d/c.jpg',
    )
  })

  // Accepting a suggestion is the DJ's pick, like clicking the release in the editor: its
  // cover is theirs, and a library copy found later must not put its own picture over it.
  it('marks the cover an accepted suggestion brings as picked by hand, and only when it changes', () => {
    const rel = release(1, {
      images: [{ type: 'primary', uri: 'https://d/c.jpg', resource_url: '' }],
    })
    const t = track({
      coverUrl: 'thumb',
      embeddedCover: 'thumb',
      embeddedCoverDims: { w: 300, h: 300 },
      reviewMatch: {
        release: rel,
        track: { position: '1', title: 'One' },
        result: searchResult(1),
      },
    })
    expect(acceptReviewPatch(t, undefined, undefined, false, true)?.coverPicked).toBe(true)
    expect(acceptReviewPatch(t)).not.toHaveProperty('coverPicked')
  })

  // Accepting from the list must date the track exactly as picking it in the editor would.
  it('fills the whole release date when the full release date is on', () => {
    const rel = release(1, { year: 2001, released: '2001-03-12' })
    const t = track({
      reviewMatch: {
        release: rel,
        track: { position: '1', title: 'One' },
        result: searchResult(1),
      },
    })
    expect(acceptReviewPatch(t, undefined, undefined, true)?.meta?.year).toBe('2001-03-12')
  })

  // The sweep may have applied a wrong release before the user accepts the right one; the
  // label and Discogs id that wrong release wrote must not survive the accept.
  it('takes back what the previously applied release wrote', () => {
    const t = track({
      meta: { title: 'One', artist: 'A', publisher: 'Wrong Records', discogsReleaseId: '111' },
      appliedRelease: {
        before: { publisher: 'Own Label', discogsReleaseId: '' },
        wrote: { publisher: 'Wrong Records', discogsReleaseId: '111' },
      },
      reviewMatch: {
        release: release(2, { provider: 'bandcamp' }),
        track: { position: '1', title: 'One' },
        result: searchResult(2),
      },
    } as Partial<TrackItem>)
    const patch = acceptReviewPatch(t)
    expect(patch?.meta?.publisher).toBe('Own Label')
    expect(patch?.meta?.discogsReleaseId).toBe('')
    expect(patch?.appliedRelease?.before.publisher).toBeUndefined()
  })

  // No pending suggestion → nothing to accept, so the command that calls this stays a no-op
  // (and its shortcut/enabled gate reads the same undefined).
  it('returns undefined when the track has no review suggestion', () => {
    expect(acceptReviewPatch(track())).toBeUndefined()
  })
})

describe('acceptReviewOf', () => {
  const reviewMatch = {
    release: release(1, { images: [{ uri: 'discogs.jpg', type: 'primary', resource_url: '' }] }),
    track: { position: 'A1', title: 'One More Time' },
    result: searchResult(1),
  }
  const partial = {
    id: 't1',
    inputPath: '/m/t1.flac',
    meta: { title: 'old', artist: 'old' },
    metaPartial: true,
    reviewMatch,
  } as TrackItem

  it('accepts on the fully read row, so a file listed before its art was read keeps that art', async () => {
    const readFullTrack = vi.fn(
      async (): Promise<TrackItem> => ({
        ...partial,
        metaPartial: false,
        embeddedCover: 'file-thumb',
        coverUrl: 'file-thumb',
      }),
    )
    const accepted = await acceptReviewOf('t1', readFullTrack)
    expect(readFullTrack).toHaveBeenCalledWith('t1')
    expect(accepted?.patch.meta?.title).toBe('One More Time')
    const staged = { ...partial, embeddedCover: 'file-thumb', ...accepted?.patch }
    expect(coverSourceOf(staged)).toEqual({ coverFromFile: '/m/t1.flac' })
  })

  it('accepts nothing while the row is still partly read, rather than guess the file has no art', async () => {
    const accepted = await acceptReviewOf('t1', async () => partial)
    expect(accepted).toBeUndefined()
  })
})

describe('probe reporting', () => {
  // The activity panel's verdict rows show what the sweep considered, not just what won:
  // every scored candidate flows out through onProbe with the confidence/tier it earned.
  it('reports each scored candidate with its confidence and tier', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(1), searchResult(2)]),
      getRelease: vi
        .fn()
        .mockResolvedValueOnce(release(1, { tracklist: [REVIEW] }))
        .mockResolvedValueOnce(release(2, { tracklist: [HIGH] })),
    }
    const probes: ProbedCandidate[] = []
    await autoMatchRelease('my song', target, api, MAX_AUTO_PROBE, (c) => probes.push(c))
    expect(probes).toHaveLength(2)
    expect(probes[0].result.id).toBe(1)
    expect(probes[0].tier).toBe('review')
    expect(probes[1].result.id).toBe(2)
    expect(probes[1].tier).toBe('high')
    expect(probes[1].confidence).toBeGreaterThan(probes[0].confidence)
  })

  // The verdict row explains *why* the tier landed where it did, so the winning match
  // carries the corroboration signals the guard saw, per signal.
  it('returns the corroboration signals with the match', async () => {
    const api = {
      search: vi.fn().mockResolvedValue([searchResult(1)]),
      getRelease: vi.fn().mockResolvedValue(release(1, { tracklist: [HIGH] })),
    }
    const m = await autoMatchRelease('my song', target, api)
    expect(m?.signals).toEqual({ durations: true, artistAgrees: false, catalogMatched: false })
  })
})

describe('matchActivityReport', () => {
  const probe = (id: number, confidence: number): ProbedCandidate => ({
    result: searchResult(id),
    confidence,
    tier: confidenceTier(confidence),
  })
  const match = (over: Partial<ProbeMatch> = {}): ProbeMatch => ({
    release: release(9),
    track: { position: 'A1', title: 'My Song' },
    confidence: 0.92,
    tier: 'high',
    result: searchResult(9),
    signals: { durations: true, artistAgrees: false, catalogMatched: false },
    ...over,
  })

  it('describes an applied match: release, marks per signal and the probed candidates', () => {
    const r = matchActivityReport('My Song', match(), [probe(9, 0.92), probe(3, 0.4)], 120)
    expect(r.kind).toBe('match')
    expect(r.labelKey).toBe('activity.autoMatchApplied')
    expect(r.labelParams).toEqual({ track: 'My Song' })
    expect(r.detailKey).toBe('activity.autoMatchAppliedDetail')
    expect(r.detailParams).toMatchObject({
      release: 'Result 9',
      track: 'A1. My Song',
      confidence: 92,
      duration: '✓',
      artist: '✗',
      catno: '✗',
    })
    expect(r.detailParams?.candidates).toBe('Discogs · Result 9 — 92 %\nDiscogs · Result 3 — 40 %')
    expect(r.ms).toBe(120)
    expect(r.url).toBe('https://www.discogs.com/release/9')
  })

  // The two ways a suggestion lands in review read differently: a demoted title-only high
  // says "nothing corroborates it", a middling score says "below the auto-apply bar".
  it('distinguishes an uncorroborated high from a middling confidence', () => {
    const demoted = matchActivityReport(
      'My Song',
      match({
        tier: 'review',
        signals: { durations: false, artistAgrees: false, catalogMatched: false },
      }),
      [],
      50,
    )
    expect(demoted.labelKey).toBe('activity.autoMatchReview')
    expect(demoted.detailKey).toBe('activity.autoMatchReviewUncorroboratedDetail')
    const middling = matchActivityReport(
      'My Song',
      match({ tier: 'review', confidence: 0.7 }),
      [],
      50,
    )
    expect(middling.detailKey).toBe('activity.autoMatchReviewLowDetail')
  })

  // A suggestion from an uncurated source is held back by that source's own, stricter bar,
  // whatever its score. Saying "only the title matches" or "below 85 %" of an 88 % Bandcamp
  // hit whose artist agrees would name a reason that is not the one.
  it('names the stricter bar of an uncurated source as the reason to confirm', () => {
    for (const confidence of [0.88, 0.84]) {
      const r = matchActivityReport(
        'My Song',
        match({
          release: release(9, { provider: 'bandcamp' as const }),
          tier: 'review',
          confidence,
          signals: { durations: true, artistAgrees: true, catalogMatched: false },
        }),
        [],
        50,
      )
      expect(r.detailKey).toBe('activity.autoMatchReviewUncuratedDetail')
    }
  })

  it('links a Bandcamp match to its release page', () => {
    const m = match({
      release: release(9, { provider: 'bandcamp' as const }),
      result: {
        provider: 'bandcamp',
        id: 9,
        title: 'BC',
        releaseUrl: 'https://x.bandcamp.com/album/y',
      },
    })
    expect(matchActivityReport('My Song', m, [], 10).url).toBe('https://x.bandcamp.com/album/y')
  })

  it('describes a no-match verdict, with or without candidates to show', () => {
    const none = matchActivityReport('My Song', undefined, [probe(3, 0.4)], 80)
    expect(none.labelKey).toBe('activity.autoMatchNone')
    expect(none.detailKey).toBe('activity.autoMatchNoneDetail')
    expect(none.detailParams?.candidates).toBe('Discogs · Result 3 — 40 %')
    const empty = matchActivityReport('My Song', undefined, [], 80)
    expect(empty.detailKey).toBe('activity.autoMatchNoCandidates')
    expect(empty.detailParams).toBeUndefined()
  })
})

describe('holdsAutoMatch', () => {
  const preview = { title: 'Song', artist: 'Artist', durationSec: 200, cues: [] }
  const row = (over: Partial<TrackItem>): TrackItem => ({ id: 'r', ...over }) as TrackItem

  it('does not hold for a folder drop, which matches its visible rows as they read', () => {
    expect(holdsAutoMatch([row({ loadingMeta: true }), row({ loadingMeta: false })])).toBe(false)
  })

  it('holds while a row opened from a rekordbox playlist is still being read', () => {
    expect(holdsAutoMatch([row({ loadingMeta: true, sourcePreview: preview })])).toBe(true)
  })

  it('releases once every rekordbox row is read, even while a drop is still reading', () => {
    expect(
      holdsAutoMatch([
        row({ loadingMeta: false, sourcePreview: preview }),
        row({ loadingMeta: true }),
      ]),
    ).toBe(false)
  })
})

describe('clearedTrackPatch', () => {
  const matchedTrack: TrackItem = {
    id: 'a',
    inputPath: '/m/a.wav',
    fileName: 'a.wav',
    listLabel: 'a',
    query: 'artist song',
    status: 'idle',
    meta: { title: 'Song', artist: 'Artist' } as TrackItem['meta'],
    matched: true,
    autoMatched: true,
    foreignTags: [
      { name: 'SERATO_MARKERS_V2', value: 'x' },
      { name: 'TRAKTOR4', value: 'y' },
    ],
  }

  // "Clear all" empties the tags the match flags were about, so the flags go with them: a
  // flag left behind would claim a release (or the sweep's own write) the track no longer
  // carries, and the sweep's flag kept the track out of every later match for good.
  it('drops the match flags the sweep and a manual pick left', () => {
    expect(clearedTrackPatch(matchedTrack)).toMatchObject({ matched: false, autoMatched: false })
  })

  // The hand-edit mark protects tags the clear just emptied, so it goes too. What the user
  // types afterwards marks the track again like any other edit.
  it('drops the hand-edit mark along with the tags it protected', () => {
    const patch = clearedTrackPatch({ ...matchedTrack, handEdited: true })
    expect(patch).toHaveProperty('handEdited', undefined)
  })

  // The ⌘K palette and the editor's eraser are the same action, so both must strip the
  // third-party tags too: the palette's clear left the Serato and Traktor cues in the file.
  it('marks every third-party tag of the file for removal', () => {
    expect(clearedTrackPatch(matchedTrack).foreignRemoved).toEqual([
      'SERATO_MARKERS_V2',
      'TRAKTOR4',
    ])
  })
})

describe('isHandEdit', () => {
  const track = (over: Partial<TrackItem> = {}): TrackItem =>
    ({ meta: { title: 'Song', artist: 'Artist', rating: '' }, ...over }) as TrackItem

  it('counts a changed tag a release would write as the user’s own edit', () => {
    expect(isHandEdit(track(), { artist: 'Typed By Hand' })).toBe(true)
  })

  // Rating a track or filling a field of the DJ's own is not retagging it: no release
  // writes either, and keeping the sweep away over a star would leave the crate unmatched.
  it('does not count a rating or a custom field', () => {
    expect(isHandEdit(track(), { rating: '4' })).toBe(false)
    expect(isHandEdit(track(), { custom: { vinylCondition: 'VG+' } })).toBe(false)
  })

  // A field committed with the value it already held (a blur, a whole-meta patch from the
  // form) changes nothing the sweep could overwrite.
  it('does not count a field written with the value it already had', () => {
    expect(isHandEdit(track(), { title: 'Song', artist: 'Artist', album: '' })).toBe(false)
  })

  // What the DJ types after a clear is still theirs: the stale search the track kept
  // would otherwise bring the old release back over the retyped title and artist.
  it('counts typing into a cleared track', () => {
    expect(isHandEdit(track({ metaCleared: true }), { title: 'Other' })).toBe(true)
  })

  // A release keeps the track's own BPM and key and never writes the comment, grouping,
  // mood or energy: an edit to those leaves nothing for the sweep to overwrite.
  it('does not count a tag no release overwrites', () => {
    expect(isHandEdit(track(), { bpm: '128', key: '8A' })).toBe(false)
    expect(isHandEdit(track(), { comment: 'warm up', grouping: 'Peak', mood: 'dark' })).toBe(false)
  })
})

describe('suggestionOf', () => {
  const rel = (tracklist: Release['tracklist']) =>
    release(1, { artists: [{ name: 'Release Act' }], tracklist })
  const open = (title: string, artist = 'Release Act'): TrackItem =>
    ({ id: 't1', duration: 200, meta: { title, artist, trackNumber: '1' } }) as TrackItem
  const suggest = (r: Release | null, item: TrackItem) =>
    suggestionOf({
      match: r ? bestMatch(r.tracklist, matchTargetOf(item)) : undefined,
      release: r,
      item,
    })

  // The library is keyed by the canonical spelling, so a trusted match lends its own
  // artist and title to the lookup; the file's messier tag is never the one sent.
  it('suggests the matched track with its own title and the artist of the release', () => {
    const r = rel([{ ...HIGH, title: 'My Song' }])
    const s = suggest(r, open('My Song'))
    expect(s.matchTier).toBe('high')
    expect(s.matchedTrack).toBe(r.tracklist[0])
    expect(s.suggestedMeta).toEqual({ title: 'My Song', artist: 'Release Act' })
  })

  it('prefers the artists of the track over those of the release', () => {
    const r = rel([{ ...HIGH, artists: [{ name: 'Track Act' }, { name: 'Guest' }] }])
    expect(suggest(r, open('My Song')).suggestedMeta?.artist).toBe('Track Act, Guest')
  })

  it('keeps the tier of a plausible match but trusts it for nothing below it', () => {
    const r = rel([LOW])
    const s = suggest(r, open('My Different Tune Again'))
    expect(s.matchTier).toBe('low')
    expect(s.matchedTrack).toBeUndefined()
    expect(s.suggestedMeta).toBeUndefined()
  })

  it('suggests nothing without a release or a match', () => {
    expect(suggest(null, open('My Song'))).toEqual({
      matchTier: undefined,
      matchedTrack: undefined,
      suggestedMeta: undefined,
    })
    expect(suggest(rel([]), open('My Song')).matchedTrack).toBeUndefined()
  })

  // suggestedMeta feeds effects keyed on its identity, which only change when the
  // suggestion is rebuilt with the render: it must not be a cached object.
  it('builds a new suggestedMeta on every call', () => {
    const r = rel([HIGH])
    const item = open('My Song')
    const match = bestMatch(r.tracklist, matchTargetOf(item))
    const a = suggestionOf({ match, release: r, item }).suggestedMeta
    const b = suggestionOf({ match, release: r, item }).suggestedMeta
    expect(a).toEqual(b)
    expect(a).not.toBe(b)
  })
})
