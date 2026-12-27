import { describe, expect, it } from 'vitest'
import { DEFAULT_IMPORT_FIELDS } from '../../../shared/defaults'
import { emptyMetadata, METADATA_KEYS } from '../../../shared/metadata'
import { cleanMatchTitle } from '../../../shared/searchClean'
import type { Release, ReleaseTrack, SearchResult, TrackMetadata } from '../../../shared/types'
import { IMPORTABLE_FIELDS } from './fields'
import {
  bestMatch,
  boostForCatalogMatch,
  buildReleaseMeta,
  catalogNumberMatches,
  cleanName,
  confidenceTier,
  corroboratedTier,
  coverOf,
  durationProximitySec,
  isTitleWithVersion,
  joinArtists,
  matchSignals,
  preRankResults,
  providerCountsOf,
  RELEASE_WRITTEN_KEYS,
  releaseKey,
  resultFacts,
  resultFromRelease,
  resultIdentity,
  resultPressing,
  scoreTrack,
  stepImageIndex,
  titleSimilarity,
  trackDisplayTitle,
} from './release'

function release(over: Partial<Release> = {}): Release {
  return { provider: 'discogs', id: 1, title: 'Album', artists: [], tracklist: [], ...over }
}

describe('releaseKey', () => {
  // The prefetch and the open-release query must address the identical cache entry; both
  // build the key here, so the same input always yields byte-identical key parts.
  it('keys a release by provider and id together', () => {
    const result = { provider: 'bandcamp', id: 1 } as SearchResult
    expect(releaseKey(result)).toEqual(['release', 'bandcamp', 1])
  })

  // A Discogs and a Bandcamp release can share a numeric id; folding the provider into
  // the key is what stops them from colliding on the same cache entry.
  it('separates two providers that share a numeric id', () => {
    const discogs = { provider: 'discogs', id: 1 } as SearchResult
    const bandcamp = { provider: 'bandcamp', id: 1 } as SearchResult
    expect(releaseKey(discogs)).not.toEqual(releaseKey(bandcamp))
  })

  // With nothing open the query is disabled but still needs a stable key shape.
  it('still returns the [release, …] shape for no open release', () => {
    expect(releaseKey(null)).toEqual(['release', undefined, undefined])
  })
})

describe('stepImageIndex', () => {
  const imgs = [{ uri: 'a' }, { uri: 'b' }, { uri: 'c' }]

  it('moves forward and back from the current image', () => {
    expect(stepImageIndex(imgs, 'a', 1)).toBe(1)
    expect(stepImageIndex(imgs, 'b', -1)).toBe(0)
  })

  it('wraps around at both ends', () => {
    expect(stepImageIndex(imgs, 'c', 1)).toBe(0)
    expect(stepImageIndex(imgs, 'a', -1)).toBe(2)
  })

  // A dropped custom cover isn't in the release list; the first arrow must still
  // land on a defined image rather than getting stuck, and from "0/3" the back arrow
  // reads as going round to the last one, as it does from the first image.
  it('starts at either end when the current cover is not in the list', () => {
    expect(stepImageIndex(imgs, 'dropped.png', 1)).toBe(0)
    expect(stepImageIndex(imgs, undefined, -1)).toBe(2)
  })

  it('returns -1 when there are no images', () => {
    expect(stepImageIndex([], 'a', 1)).toBe(-1)
  })
})

function meta(over: Partial<TrackMetadata> = {}): TrackMetadata {
  return {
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
  }
}

describe('cleanName', () => {
  // Discogs disambiguates same-named artists with a trailing "(2)"; that suffix
  // is noise in a tag, so it gets stripped.
  it('strips a trailing disambiguation number', () => {
    expect(cleanName('Aphex Twin (2)')).toBe('Aphex Twin')
  })

  it('leaves a plain name untouched', () => {
    expect(cleanName('Aphex Twin')).toBe('Aphex Twin')
  })

  it('only strips a trailing numeric suffix, not other parentheses', () => {
    expect(cleanName('Orbital (UK)')).toBe('Orbital (UK)')
  })
})

describe('joinArtists', () => {
  it('cleans and comma-joins every artist', () => {
    expect(joinArtists([{ name: 'A (2)' }, { name: 'B' }])).toBe('A, B')
  })

  it('returns an empty string when there are no artists', () => {
    expect(joinArtists(undefined)).toBe('')
    expect(joinArtists([])).toBe('')
  })
})

describe('coverOf', () => {
  it('prefers the primary image', () => {
    const rel = release({
      images: [
        { uri: 'secondary.jpg', type: 'secondary', resource_url: '' },
        { uri: 'primary.jpg', type: 'primary', resource_url: '' },
      ],
    })
    expect(coverOf(rel)).toBe('primary.jpg')
  })

  it('falls back to the first image when none is primary', () => {
    const rel = release({
      images: [{ uri: 'first.jpg', type: 'secondary', resource_url: '' }],
    })
    expect(coverOf(rel)).toBe('first.jpg')
  })

  it('falls back to the provided fallback when there are no images', () => {
    expect(coverOf(release(), 'thumb.jpg')).toBe('thumb.jpg')
  })

  it('returns undefined with no images and no fallback', () => {
    expect(coverOf(release())).toBeUndefined()
  })
})

describe('resultFromRelease', () => {
  it('prefixes the album artist when present', () => {
    const rel = release({ artists: [{ name: 'Daft Punk' }], title: 'Discovery', year: 2001 })
    const r = resultFromRelease(rel)
    expect(r.title).toBe('Daft Punk - Discovery')
    expect(r.year).toBe('2001')
  })

  it('uses the bare title when there is no album artist', () => {
    expect(resultFromRelease(release({ title: 'Untitled' })).title).toBe('Untitled')
  })

  it('omits the year when the release has none', () => {
    expect(resultFromRelease(release()).year).toBeUndefined()
  })

  it('maps label names', () => {
    const rel = release({ labels: [{ name: 'Warp', catno: 'WARP1' }] })
    expect(resultFromRelease(rel).label).toEqual(['Warp'])
  })

  it('strips the Discogs disambiguation suffix from label names', () => {
    const rel = release({ labels: [{ name: 'Boy Records (2)', catno: 'BOY1' }] })
    expect(resultFromRelease(rel).label).toEqual(['Boy Records'])
  })
})

describe('scoreTrack', () => {
  it('scores a vinyl position verbatim and still meets legacy numeric tags', () => {
    // Files tagged the collector way carry "A1" in the track field; files tagged
    // before the fix carry "1". Both must count as the same position hit.
    const track = { position: 'A1', title: 'Nannou' }
    expect(scoreTrack(track, { title: 'Nannou', trackNumber: 'A1' })).toBe(1)
    expect(scoreTrack(track, { title: 'Nannou', trackNumber: '1' })).toBe(1)
  })

  it('scores an exact title match as fully confident when nothing else is known', () => {
    expect(scoreTrack({ position: 'A1', title: 'Nannou' }, { title: 'Nannou' })).toBe(1)
  })

  it('drops confidence for a partial title match', () => {
    const s = scoreTrack({ position: 'B1', title: 'Nannou' }, { title: 'the nannou theme' })
    expect(s).toBeGreaterThan(0)
    expect(s).toBeLessThan(1)
  })

  it('scores a track that shares no signal as zero', () => {
    expect(scoreTrack({ position: 'A1', title: 'Windowlicker' }, { title: 'unrelated' })).toBe(0)
  })

  // Same words, different order: a reordered title is the same track, so it must score
  // far above a mere partial overlap — otherwise a duration tie picks the wrong mix.
  it('scores a reordered title high, well above a loose partial match', () => {
    const reordered = scoreTrack({ position: 'A1', title: 'All Love' }, { title: 'Love All' })
    const partial = scoreTrack(
      { position: 'A1', title: 'Love Hurts Always' },
      { title: 'Love All' },
    )
    expect(reordered).toBeGreaterThan(0.85)
    expect(reordered).toBeGreaterThan(partial)
  })

  it('rewards a duration within a couple of seconds and rejects a far one', () => {
    // The title is blank so duration alone decides — a release's track length vs
    // the file's probed seconds is the strongest within-release discriminator.
    const close = scoreTrack(
      { position: 'A1', title: '', duration: '3:00' },
      { title: '', durationSec: 178 },
    )
    const far = scoreTrack(
      { position: 'A1', title: '', duration: '3:00' },
      { title: '', durationSec: 240 },
    )
    expect(close).toBe(1)
    expect(far).toBe(0)
  })

  it('lets duration separate two identically titled mixes', () => {
    const target = { title: 'Acid', durationSec: 358 }
    const slow = scoreTrack({ position: 'A1', title: 'Acid', duration: '3:00' }, target)
    const fast = scoreTrack({ position: 'A2', title: 'Acid', duration: '5:58' }, target)
    expect(fast).toBeGreaterThan(slow)
  })

  // Vinyl rips drift proportionally (turntable pitch, trimmed lead-in/out) and Discogs'
  // printed duration is often approximate, so the miss window grows with the track. The
  // real case this encodes: a 6:48 rip of a cut printed as 7:02 — 14s apart, ~3% of a
  // 7-minute side — scored 0 on duration under the flat 8s window and the exact
  // title+position match sank below the review tier, so the user's own track drew no
  // suggestion at all.
  it('still suggests a 7-minute track whose rip drifts 14s from the printed duration', () => {
    const s = scoreTrack(
      { position: 'A1', title: 'To Da Beat', duration: '7:02' },
      { title: 'To Da Beat', trackNumber: 'A1', durationSec: 408 },
    )
    expect(confidenceTier(s)).toBe('review')
  })

  // The same absolute drift on a short edit is version-sized: 14s against a 3:30 cut is
  // how a radio edit differs from the next mix, so the proportional window must not
  // stretch enough to excuse it.
  it('still rejects a 14s drift on a 3:30 track as a different cut', () => {
    const s = scoreTrack(
      { position: 'A1', title: 'Acid', duration: '3:30' },
      { title: 'Acid', trackNumber: 'A1', durationSec: 224 },
    )
    expect(confidenceTier(s)).toBe('low')
  })

  // The window is capped: on an hour-long mix 4% would be minutes, wide enough to accept
  // a neighbouring version — half a minute apart must still read as a different track.
  it('caps the proportional window so a long mix does not accept a 30s drift', () => {
    const s = scoreTrack(
      { position: 'A1', title: '', duration: '60:00' },
      { title: '', durationSec: 3630 },
    )
    expect(s).toBe(0)
  })

  // durationProximitySec is shared with the Apple Music library matcher, which compares
  // two measured second counts — no printed-duration slack applies there, so the bare
  // helper keeps the flat window.
  it('keeps the flat window when comparing two measured durations', () => {
    expect(durationProximitySec(408, 422)).toBe(0)
  })

  it('matches on track position when the file carries a track number', () => {
    const target = { title: 'Acid', trackNumber: '2' }
    const right = scoreTrack({ position: '2', title: 'Acid' }, target)
    const wrong = scoreTrack({ position: '1', title: 'Acid' }, target)
    expect(right).toBeGreaterThan(wrong)
  })

  it('matches a per-track artist on a compilation', () => {
    const target = { title: 'Track', artist: 'Daft Punk' }
    const mine = scoreTrack(
      { position: '1', title: 'Track', artists: [{ name: 'Daft Punk' }] },
      target,
    )
    const other = scoreTrack(
      { position: '2', title: 'Track', artists: [{ name: 'Justice' }] },
      target,
    )
    expect(mine).toBeGreaterThan(other)
  })

  // A file whose title spells out a mix ("Extended Mix") must not be won by a bare
  // tracklist entry that drops those words: the bare cut is missing the version the file
  // asked for, so a track that carries a matching one outranks it even when the wording
  // differs. Without this a near-identical bare title would beat the right mix on the
  // flat substring score, the classic wrong-version pick when Discogs lists no durations.
  it("ranks a matching-version track over a bare title that drops the file's mix", () => {
    const versioned = scoreTrack(
      { position: 'A2', title: 'Acid (Extended Version)' },
      { title: 'Acid (Extended Mix)' },
    )
    const bare = scoreTrack({ position: 'A1', title: 'Acid' }, { title: 'Acid (Extended Mix)' })
    expect(versioned).toBeGreaterThan(bare)
  })

  // The mirror case must keep working: when the file's title is the bare base, a
  // tracklist entry that merely appends a version ("(Original Mix)") still reads as the
  // same track and stays a strong match, not penalised for the extra words.
  it('keeps a strong score when the tracklist entry only adds a version to the file title', () => {
    expect(
      scoreTrack({ position: 'A1', title: 'Acid (Original Mix)' }, { title: 'Acid' }),
    ).toBeGreaterThan(0.6)
  })

  // "Night" hiding inside "Nightmare" used to read as containment (a raw substring check),
  // and with an incidentally-matching duration and position that lifted a different song
  // over the high bar — tags written unattended for the wrong track. Containment must be
  // whole words: no shared word, no title score, so the hit stays below even the review bar.
  it('never reads a title hiding inside another word as a match', () => {
    const wrong = scoreTrack(
      { position: '1', title: 'Nightmare', duration: '3:20' },
      { title: 'Night', durationSec: 200, trackNumber: '1' },
    )
    expect(confidenceTier(wrong)).toBe('low')
  })

  // The artist signal follows the same word-level rule: a lead artist matches the fuller
  // collaboration credit, but a partial name ("Ben") never matches a longer one ("Benny").
  it('scores an artist only on whole words, never on a partial name', () => {
    const lead = scoreTrack(
      { position: '1', title: 'Track', artists: [{ name: 'Sasha & John Digweed' }] },
      { title: 'Track', artist: 'Sasha' },
    )
    const partial = scoreTrack(
      { position: '1', title: 'Track', artists: [{ name: 'Benny Benassi' }] },
      { title: 'Track', artist: 'Ben' },
    )
    expect(lead).toBeGreaterThan(partial)
    expect(partial).toBeCloseTo(0.9)
  })
})

describe('titleSimilarity', () => {
  // Containment semantics at word level: appended words still read as the same track
  // (the release spells out the version the file omits), dropped words still score by
  // coverage — but a word boundary is never crossed.
  it('treats appended words as the same track', () => {
    expect(titleSimilarity('Acid', 'Acid (Extended Mix)')).toBe(0.7)
  })

  it('scores a candidate that drops words by how little it covers', () => {
    expect(titleSimilarity('Acid Extended Mix', 'Acid')).toBeCloseTo(0.5 / 3)
  })

  it('never lets a partial word read as containment', () => {
    expect(titleSimilarity('Night', 'Nightmare')).toBe(0)
    expect(titleSimilarity('Nightmare', 'Night')).toBe(0)
  })
})

describe('trackDisplayTitle', () => {
  it('shows the mix beside the title, or four Beatport versions read as one', () => {
    expect(trackDisplayTitle({ position: '3', title: 'DESPECHÁ', mixName: 'Intro' })).toBe(
      'DESPECHÁ (Intro)',
    )
    expect(trackDisplayTitle({ position: 'A1', title: 'Windowlicker' })).toBe('Windowlicker')
  })
})

describe('bestMatch', () => {
  describe('same-titled versions from Beatport', () => {
    const versions: ReleaseTrack[] = [
      { position: '1', title: 'DESPECHÁ', mixName: 'Clean', duration: '2:37' },
      { position: '2', title: 'DESPECHÁ', mixName: 'Intro - Clean', duration: '2:42' },
      { position: '3', title: 'DESPECHÁ', mixName: 'Intro', duration: '2:42' },
      { position: '4', title: 'DESPECHÁ', mixName: 'Instrumental', duration: '2:37' },
    ]

    it('picks the version whose mix the file names among same-titled tracks', () => {
      expect(
        bestMatch(versions, { title: 'DESPECHÁ (Intro)', durationSec: 162 })?.track.mixName,
      ).toBe('Intro')
      expect(
        bestMatch(versions, { title: 'Despechá (Instrumental)', durationSec: 157 })?.track.mixName,
      ).toBe('Instrumental')
    })

    it('a plain title is not penalised for the Original Mix label Beatport adds', () => {
      const plain = scoreTrack({ position: '1', title: 'W.I.P.' }, { title: 'W.I.P.' })
      const labelled = scoreTrack(
        { position: '1', title: 'W.I.P.', mixName: 'Original Mix' },
        { title: 'W.I.P.' },
      )
      expect(labelled).toBe(plain)
    })
  })

  const tracks: ReleaseTrack[] = [
    { position: 'A1', title: 'Windowlicker' },
    { position: 'A2', title: 'Windowlicker (Acid Edit)' },
    { position: 'B1', title: 'Nannou' },
  ]

  it('returns the exact title match over a partial one', () => {
    expect(bestMatch(tracks, { title: 'Windowlicker' })?.track.position).toBe('A1')
  })

  it('matches a longer parsed title to its containing tracklist entry', () => {
    expect(bestMatch(tracks, { title: 'Windowlicker Acid Edit' })?.track.position).toBe('A2')
  })

  it('falls back to a partial title match when nothing matches exactly', () => {
    expect(bestMatch(tracks, { title: 'the nannou theme' })?.track.position).toBe('B1')
  })

  it('returns undefined when the title is empty and nothing else is known', () => {
    expect(bestMatch(tracks, { title: '' })).toBeUndefined()
  })

  it('returns undefined when no track shares any signal', () => {
    expect(bestMatch(tracks, { title: 'completely unrelated' })).toBeUndefined()
  })

  // Real case (Discogs 459785): the file is tagged "Timewarp (Original Mix)" (6:59) but the
  // release lists the A-side bare as "Timewarp" (6:56). With the "(Original Mix)" marker
  // dropped from the match title, the near-exact duration carries it well over the
  // suggestion bar — before, the title penalty for the extra words sank it below it.
  it('suggests the bare-titled release track for a file tagged "(Original Mix)"', () => {
    const timewarp: ReleaseTrack[] = [
      { position: 'A', title: 'Timewarp', duration: '6:56' },
      { position: 'B2', title: 'Timewarp (Acapella Warp)', duration: '2:17' },
    ]
    const target = { title: cleanMatchTitle('Timewarp (Original Mix)'), durationSec: 419 }
    const match = bestMatch(timewarp, target)
    expect(match?.track.position).toBe('A')
    expect(confidenceTier(match?.confidence ?? 0)).not.toBe('low')
  })

  it('uses duration to pick the right mix when the titles tie', () => {
    const mixes: ReleaseTrack[] = [
      { position: 'A1', title: 'Acid', duration: '3:00' },
      { position: 'A2', title: 'Acid', duration: '5:58' },
    ]
    expect(bestMatch(mixes, { title: 'Acid', durationSec: 358 })?.track.position).toBe('A2')
  })

  it('reports the winner confidence between 0 and 1', () => {
    expect(bestMatch(tracks, { title: 'Windowlicker' })?.confidence).toBe(1)
  })

  // The whole point of version-aware scoring: with no durations to separate them, the
  // file naming a mix must land on the cut that carries one, not the bare original.
  it('prefers the versioned cut over a bare title when the file names a mix', () => {
    const mixes: ReleaseTrack[] = [
      { position: 'A1', title: 'Acid' },
      { position: 'A2', title: 'Acid (Extended Version)' },
    ]
    expect(bestMatch(mixes, { title: 'Acid (Extended Mix)' })?.track.position).toBe('A2')
  })
})

describe('preRankResults', () => {
  const r = (id: number, title: string): SearchResult => ({ provider: 'discogs', id, title })

  // Discogs ranks results by its own relevance, not the file's artist, so the real
  // release can sit past the probe cap behind compilations and other pressings. Floating
  // the rows that name the file's artist to the front gets it probed first and inside the
  // cap, the single biggest lever on whether the right release is reached at all.
  it('floats a release naming the file artist ahead of unrelated rows', () => {
    const ranked = preRankResults(
      [r(1, 'Various - Mega Compilation'), r(2, 'Daft Punk - Discovery')],
      { title: 'One More Time', artist: 'Daft Punk' },
    )
    expect(ranked[0].id).toBe(2)
  })

  // A remix or bootleg by someone else carries the original's whole name in its title
  // ("Glen Horsborough - Kings Of Tomorrow - Finally (Remix)"), so it matched every word the
  // real release did and the tie fell to the source: ten Bandcamp bootlegs above Deezer's
  // "Kings of Tomorrow - Finally". The act credited in front of the " - " is what says whose
  // release it is.
  it('ranks the release credited to the file artist above one that only names them', () => {
    const ranked = preRankResults(
      [
        {
          provider: 'bandcamp',
          id: 1,
          title: 'Glen Horsborough - Kings Of Tomorrow - Finally (Remix)',
        },
        { provider: 'deezer', id: 2, title: 'Kings of Tomorrow - Finally' },
      ],
      { title: 'Finally', artist: 'Kings Of Tomorrow' },
    )
    expect(ranked.map((x) => x.id)).toEqual([2, 1])
  })

  // An album search returns every edition of the artist's catalog, and they all tie on the
  // artist: popularity then buried the edition the file names 40 rows down (artexjay's
  // "Duran Duran (Deluxe Edition)" under the 1981 LPs and other albums' deluxes). The tagged
  // album says which release it is, word for word or once its edition is dropped.
  it('ranks the tagged album first, its other editions next, and other albums last', () => {
    const lp: SearchResult = {
      ...r(1, 'Duran Duran - Duran Duran'),
      community: { have: 5000, want: 1 },
    }
    const otherDeluxe = r(2, 'Duran Duran - Paper Gods (Deluxe Edition)')
    const deluxe = r(3, 'Duran Duran - Duran Duran (Deluxe Edition)')
    const ranked = preRankResults([otherDeluxe, lp, deluxe], {
      title: 'Planet Earth',
      artist: 'Duran Duran',
      album: 'Duran Duran (Deluxe Edition)',
    })
    expect(ranked.map((x) => x.id)).toEqual([3, 1, 2])
  })

  // A catalog that lists the edition apart from the title (MusicBrainz's "Duran Duran") is
  // still the tagged album, and must not sink below another album's same-named edition.
  it('counts a row without the edition as the tagged album', () => {
    const ranked = preRankResults(
      [r(1, 'Duran Duran - Notorious (Deluxe Edition)'), r(2, 'Duran Duran - Duran Duran')],
      { title: 'Planet Earth', artist: 'Duran Duran', album: 'Duran Duran (Deluxe Edition)' },
    )
    expect(ranked.map((x) => x.id)).toEqual([2, 1])
  })

  // A typed search is the user's aim, not the selected track's: artexjay typed "Duran Duran
  // Duran Duran (Deluxe Edition)" and every Duran Duran deluxe tied on the track's artist,
  // so popularity buried the album he named. Each typed word counts as often as he typed
  // it, so the second "Duran Duran" sets that album above Paper Gods' deluxe.
  it('ranks a typed search by how much of the typed text each row covers', () => {
    const popular: SearchResult = {
      ...r(1, 'Duran Duran - Paper Gods (Deluxe Edition)'),
      community: { have: 5000, want: 1 },
    }
    const ranked = preRankResults([popular, r(2, 'Duran Duran - Duran Duran (Deluxe Edition)')], {
      title: 'Planet Earth',
      artist: 'Duran Duran',
      typed: 'Duran Duran Duran Duran (Deluxe Edition)',
    })
    expect(ranked.map((x) => x.id)).toEqual([2, 1])
  })

  it('keeps the original order when no row matches better', () => {
    const ranked = preRankResults([r(1, 'A - X'), r(2, 'B - Y')], { title: 'Z', artist: 'Q' })
    expect(ranked.map((x) => x.id)).toEqual([1, 2])
  })

  // Relevance counts whole words, never substrings: a row whose text merely hides the
  // artist inside another word ("Art" in "Artificial") must not tie with — and by list
  // order get probed before — the row that actually names the act.
  it('does not count an artist hiding inside another word as relevance', () => {
    const ranked = preRankResults(
      [r(1, 'Artificial Intelligence - Selected Works'), r(2, 'Art - Album')],
      { title: 'Track', artist: 'Art' },
    )
    expect(ranked.map((x) => x.id)).toEqual([2, 1])
  })

  // Real case: searching "Save My Love DJ Mofly" — Discogs only has unrelated noise
  // (Zappa, Champs Elysées…) while Bandcamp carries the exact release, which used to sit
  // dead last because every Discogs row outranked every Bandcamp one unconditionally.
  // Relevance must lead the sort; the provider preference only breaks ties.
  it('lets a Bandcamp row naming the file exactly outrank irrelevant Discogs rows', () => {
    const bc = (id: number, title: string): SearchResult => ({ provider: 'bandcamp', id, title })
    const ranked = preRankResults(
      [
        r(1, 'Frank Zappa - Zappa'),
        r(2, 'Bob Sinclar - Champs Elysées'),
        bc(3, 'DJ Mofly - Save My Love'),
      ],
      { title: 'Save My Love', artist: 'DJ Mofly' },
    )
    expect(ranked[0].id).toBe(3)
  })

  // Discogs is still the canonical catalog (it carries the tracklists the suggestion
  // scores against), so when both providers offer an equally-relevant row the Discogs
  // one leads and Bandcamp stays the fallback.
  it('keeps Discogs ahead of an equally-relevant Bandcamp row', () => {
    const bc = (id: number, title: string): SearchResult => ({ provider: 'bandcamp', id, title })
    const ranked = preRankResults([bc(1, 'Daft Punk - Discovery'), r(2, 'Daft Punk - Discovery')], {
      title: 'One More Time',
      artist: 'Daft Punk',
    })
    expect(ranked.map((x) => x.id)).toEqual([2, 1])
  })

  // Between two equally-relevant pressings, the one more of the community owns is the
  // canonical edition, so it leads — a tie-break only, never overriding text relevance.
  it('breaks a relevance tie by community ownership (have)', () => {
    const rc = (id: number, have: number): SearchResult => ({
      provider: 'discogs',
      id,
      title: 'Daft Punk - Discovery',
      community: { have },
    })
    const ranked = preRankResults([rc(1, 12), rc(2, 9000)], {
      title: 'One More Time',
      artist: 'Daft Punk',
    })
    expect(ranked[0].id).toBe(2)
  })

  it('does not mutate the input array', () => {
    const input = [r(1, 'Various - Comp'), r(2, 'Daft Punk - Discovery')]
    preRankResults(input, { title: 'One More Time', artist: 'Daft Punk' })
    expect(input.map((x) => x.id)).toEqual([1, 2])
  })

  // Compilations and various-artist sets are the main noise: their titles often carry the
  // artist/title words, so on pure text overlap they tie (or beat) the artist's own release
  // and bury it. Discogs tags them in `format`, so demote them below an equally-relevant
  // non-compilation — without hiding them, since a track may only exist on a compilation.
  it('demotes a compilation below an equally-relevant non-compilation', () => {
    const rf = (id: number, title: string, format: string[]): SearchResult => ({
      provider: 'discogs',
      id,
      title,
      format,
    })
    const ranked = preRankResults(
      [
        rf(1, 'Daft Punk - Discovery', ['CD', 'Compilation']),
        rf(2, 'Daft Punk - Discovery', ['Vinyl', 'LP', 'Album']),
      ],
      { title: 'One More Time', artist: 'Daft Punk' },
    )
    expect(ranked[0].id).toBe(2)
  })

  // An ISRC lookup names the file's exact recording by identity, not text similarity —
  // but its row is titled by ALBUM, so on text overlap alone a wall of DJ bootlegs that
  // echo "artist + track title" outranks it and pushes it past the probe cap (real case:
  // ten "djcesar90 - Jay Wheeler X Omar Courtz - De Lejitos" mashups buried "Jay Wheeler
  // - La Voz Favorita", the album the file actually came from). Identity must survive
  // the merge: an exact row leads regardless of its text score.
  it('ranks an exact-identity row above textually better-matching noise', () => {
    const bootleg = (id: number): SearchResult => ({
      provider: 'bandcamp',
      id,
      title: 'djcesar90 - Jay Wheeler X Omar Courtz - De Lejitos (Remix)',
    })
    const exactRow: SearchResult = {
      provider: 'deezer',
      id: 50,
      title: 'Jay Wheeler - La Voz Favorita',
      exact: true,
    }
    const ranked = preRankResults([bootleg(1), bootleg(2), exactRow], {
      title: 'De Lejitos (Remix)',
      artist: 'Jay Wheeler',
    })
    expect(ranked[0].id).toBe(50)
  })
})

describe('providerCountsOf', () => {
  const r = (provider: SearchResult['provider'], id: number): SearchResult => ({
    provider,
    id,
    title: 'x',
  })

  it('counts each enabled provider in the given order', () => {
    const counts = providerCountsOf(
      [r('bandcamp', 1), r('discogs', 2), r('bandcamp', 3)],
      ['discogs', 'bandcamp'],
    )
    expect(counts).toEqual([
      { provider: 'discogs', count: 1 },
      { provider: 'bandcamp', count: 2 },
    ])
  })

  // The source filter is stable across searches because a configured catalog keeps its
  // slot — at count 0 — even on a search that returned nothing from it.
  it('keeps an enabled provider at zero when it returned no results', () => {
    const counts = providerCountsOf([r('discogs', 1)], ['discogs', 'bandcamp'])
    expect(counts).toEqual([
      { provider: 'discogs', count: 1 },
      { provider: 'bandcamp', count: 0 },
    ])
  })
})

describe('confidenceTier', () => {
  // The thresholds an auto-match would act on: high enough to apply unattended,
  // a middle band worth flagging for a glance, and below that, leave it manual.
  it('calls a near-certain match high', () => {
    expect(confidenceTier(1)).toBe('high')
    expect(confidenceTier(0.85)).toBe('high')
  })

  it('flags a middling match for review', () => {
    expect(confidenceTier(0.84)).toBe('review')
    expect(confidenceTier(0.6)).toBe('review')
  })

  it('calls a weak match low', () => {
    expect(confidenceTier(0.59)).toBe('low')
    expect(confidenceTier(0)).toBe('low')
  })
})

describe('matchSignals', () => {
  // The activity feed explains *why* a match applied or fell to review, so the guard's
  // three independent signals must be readable one by one, not folded into a tier string.
  it('reports durations only when both sides carry one', () => {
    const rel = release()
    const withDuration = { position: '1', title: 'My Song', duration: '3:20' }
    const noDuration = { position: '1', title: 'My Song' }
    const target = { title: 'My Song', durationSec: 200 }
    expect(matchSignals(target, rel, withDuration, false).durations).toBe(true)
    expect(matchSignals({ title: 'My Song' }, rel, withDuration, false).durations).toBe(false)
    expect(matchSignals(target, rel, noDuration, false).durations).toBe(false)
  })

  it('reports artist agreement from either the track credit or the release act', () => {
    const track = { position: '1', title: 'My Song' }
    const target = { title: 'My Song', artist: 'Aphex Twin' }
    const sameAct = release({ artists: [{ name: 'Aphex Twin' }] })
    const otherAct = release({ artists: [{ name: 'Mike Dred' }] })
    expect(matchSignals(target, sameAct, track, false).artistAgrees).toBe(true)
    expect(matchSignals(target, otherAct, track, false).artistAgrees).toBe(false)
    const credited = { position: '5', title: 'My Song', artists: [{ name: 'Aphex Twin' }] }
    expect(
      matchSignals(target, release({ artists: [{ name: 'Various' }] }), credited, false)
        .artistAgrees,
    ).toBe(true)
  })

  it('carries the catalog verdict through unchanged', () => {
    const rel = release()
    const track = { position: '1', title: 'My Song' }
    expect(matchSignals({ title: 'My Song' }, rel, track, true).catalogMatched).toBe(true)
    expect(matchSignals({ title: 'My Song' }, rel, track, false).catalogMatched).toBe(false)
  })
})

describe('corroboratedTier', () => {
  // The weights renormalise over the signals present, so a release listing no durations
  // scores 1.0 on the title alone — and one-word titles ("Acid") exist on dozens of
  // unrelated releases. A high built on nothing but the title must come back to a human
  // glance instead of writing another act's album/artist/genre into the file unattended.
  it('demotes a title-only high on a release naming another artist to review', () => {
    const rel = release({ artists: [{ name: 'Mike Dred' }] })
    const track = { position: '1', title: 'Digeridoo' }
    const target = { title: 'Digeridoo', artist: 'Aphex Twin' }
    expect(corroboratedTier(1, target, rel, track, false)).toBe('review')
  })

  it('demotes an uncorroborated title-only high even when no artist is known anywhere', () => {
    const rel = release()
    const track = { position: '1', title: 'My Song' }
    expect(corroboratedTier(1, { title: 'My Song' }, rel, track, false)).toBe('review')
  })

  // Durations agreeing on both sides is physical evidence the cut is the same one — the
  // signal that lets a file with a garbage artist tag still canonicalise unattended.
  it('keeps a high corroborated by durations on both sides', () => {
    const rel = release({ artists: [{ name: 'Someone Else' }] })
    const track = { position: '1', title: 'My Song', duration: '3:20' }
    const target = { title: 'My Song', artist: 'Unknown DJ', durationSec: 200 }
    expect(corroboratedTier(1, target, rel, track, false)).toBe('high')
  })

  // The same-act check is whole-word containment either way (the matching philosophy:
  // word-level yes, fuzzy no) — a lead artist matches the release's fuller collaboration
  // credit, and a partial name never matches a longer one.
  it('keeps a high whose release artist contains the file’s lead artist', () => {
    const rel = release({ artists: [{ name: 'Sasha' }, { name: 'John Digweed' }] })
    const track = { position: '1', title: 'My Song' }
    expect(corroboratedTier(1, { title: 'My Song', artist: 'Sasha' }, rel, track, false)).toBe(
      'high',
    )
  })

  it('never lets a partial artist word corroborate', () => {
    const rel = release({ artists: [{ name: 'Matador' }] })
    const track = { position: '1', title: 'My Song' }
    expect(corroboratedTier(1, { title: 'My Song', artist: 'Mat' }, rel, track, false)).toBe(
      'review',
    )
  })

  // A glued spelling ("Djmofly" for "DJ Mofly") is one act whose rip lost the word
  // boundary; comparing with spaces removed still can't fuse two different names.
  it('matches a glued artist spelling against its spaced form', () => {
    const rel = release({ artists: [{ name: 'DJ Mofly' }] })
    const track = { position: '1', title: 'My Song' }
    expect(corroboratedTier(1, { title: 'My Song', artist: 'Djmofly' }, rel, track, false)).toBe(
      'high',
    )
  })

  // On a compilation the release artist is "Various"; the per-track credit is the one
  // that names the act, so it corroborates on its own.
  it('lets a compilation’s per-track artist corroborate', () => {
    const rel = release({ artists: [{ name: 'Various' }] })
    const track = { position: '5', title: 'My Song', artists: [{ name: 'Artist' }] }
    expect(corroboratedTier(1, { title: 'My Song', artist: 'Artist' }, rel, track, false)).toBe(
      'high',
    )
  })

  // The file's catalog number naming the pressing is release-level identity — corroboration
  // enough on its own, exactly why the boost may carry a review over the high bar.
  it('keeps a high corroborated by a catalog-number match', () => {
    const rel = release()
    const track = { position: '1', title: 'My Song' }
    expect(corroboratedTier(0.9, { title: 'My Song' }, rel, track, true)).toBe('high')
  })

  // The guard only gates the unattended tier: review and low pass through untouched, so
  // the suggestion flow and the too-weak cutoff behave exactly as before.
  it('passes review and low tiers through untouched', () => {
    const rel = release()
    const track = { position: '1', title: 'My Song' }
    expect(corroboratedTier(0.7, { title: 'My Song' }, rel, track, false)).toBe('review')
    expect(corroboratedTier(0.3, { title: 'My Song' }, rel, track, false)).toBe('low')
  })
})

describe('corroboratedTier on an uncurated source whose artist contradicts the file', () => {
  const bandcamp = (over: Partial<Release> = {}) => release({ provider: 'bandcamp', ...over })
  const withDuration = { position: '1', title: 'Song', duration: '3:20' }
  const file = { title: 'Song', artist: 'Da Crew', durationSec: 200 }

  // Equal durations only say the cut has the same length; on an uncurated page that is the
  // only thing a wrong release shares with the file, and it would write another act's tags.
  it('holds a durations-only high for review when the release names another artist', () => {
    const rel = bandcamp({ artists: [{ name: 'Someone Else' }] })
    expect(corroboratedTier(1, file, rel, withDuration, false)).toBe('review')
  })

  it('holds it when only the track names another artist', () => {
    const rel = bandcamp()
    const track = { ...withDuration, artists: [{ name: 'Someone Else' }] }
    expect(corroboratedTier(1, file, rel, track, false)).toBe('review')
  })

  // After the label-page reading the file's act is the track artist, so it agrees.
  it('keeps the high once the label page reads as the file’s artist', () => {
    const rel = bandcamp({ artists: [{ name: 'Label Traxx' }] })
    const track = { ...withDuration, artists: [{ name: 'Da Crew' }] }
    expect(corroboratedTier(1, file, rel, track, false)).toBe('high')
  })

  // A track by another act on a mixed label release carries no artist: nothing contradicts.
  it('claims no contradiction when the candidate names no artist at all', () => {
    expect(corroboratedTier(1, file, bandcamp(), withDuration, false)).toBe('high')
  })

  // The pressing number names the release, not the act: held for a human glance, since an
  // uncurated page may carry a recycled catalog number for an unrelated act.
  it('holds a catalog-number match for review when the artist contradicts', () => {
    const rel = bandcamp({ artists: [{ name: 'Someone Else' }] })
    const track = { position: '1', title: 'Song' }
    expect(corroboratedTier(1, { title: 'Song', artist: 'Da Crew' }, rel, track, true)).toBe(
      'review',
    )
  })

  // A label page names the label as release artist; when its titles carry no prefix naming
  // the file's act, applying it unattended would write the label into Artist.
  it('holds a release whose only artist is the label for review', () => {
    const rel = bandcamp({ artists: [{ name: 'Label Traxx' }] })
    expect(corroboratedTier(1, file, rel, withDuration, false)).toBe('review')
  })

  it('leaves a file without an artist as it is today', () => {
    const rel = bandcamp({ artists: [{ name: 'Someone Else' }] })
    const target = { title: 'Song', durationSec: 200 }
    expect(corroboratedTier(1, target, rel, withDuration, false)).toBe('high')
  })

  // Discogs is curated: its garbage-artist-tag canonicalisation by duration stays.
  it('leaves Discogs untouched', () => {
    const rel = release({ artists: [{ name: 'Someone Else' }] })
    expect(corroboratedTier(1, file, rel, withDuration, false)).toBe('high')
  })
  // Folding keeps only Latin letters and digits, so a name in another script folds to nothing
  // on both sides; read that as "no agreement" and every Japanese or Cyrillic act's match on
  // Bandcamp would be vetoed and then dropped by the sweep.
  it('lets a non-Latin artist agree with the same name on the page', () => {
    const rel = bandcamp({ artists: [{ name: '電気' }] })
    const target = { title: '曲', artist: '電気', durationSec: 200 }
    expect(corroboratedTier(1, target, rel, { ...withDuration, title: '曲' }, false)).toBe('high')
  })

  it('still holds a non-Latin artist that differs from the page for review', () => {
    const rel = bandcamp({ artists: [{ name: '別人' }] })
    const target = { title: '曲', artist: '電気', durationSec: 200 }
    expect(corroboratedTier(1, target, rel, { ...withDuration, title: '曲' }, false)).toBe('review')
  })

  // A blank artist tag names no act, so it cannot contradict anyone: same as no tag.
  it('leaves a whitespace-only artist tag as it is today', () => {
    const rel = bandcamp({ artists: [{ name: 'Someone Else' }] })
    const target = { title: 'Song', artist: '   ', durationSec: 200 }
    expect(corroboratedTier(1, target, rel, withDuration, false)).toBe('high')
  })
})

describe('catalogNumberMatches', () => {
  // The catalog number is the strongest signal that a file names the exact pressing, so a
  // match must survive the cosmetic ways the same number is written — spacing, dashes and
  // case differ between a file tag and Discogs but the pressing is the same.
  it('matches the same number written with different spacing, dashes or case', () => {
    const rel = release({ labels: [{ name: 'Label', catno: 'SR-001' }] })
    expect(catalogNumberMatches('sr 001', rel)).toBe(true)
    expect(catalogNumberMatches('SR001', rel)).toBe(true)
    expect(catalogNumberMatches('SR-001', rel)).toBe(true)
  })

  it('does not match a different catalog number', () => {
    const rel = release({ labels: [{ name: 'Label', catno: 'SR-001' }] })
    expect(catalogNumberMatches('SR-002', rel)).toBe(false)
  })

  // A missing or placeholder catno on either side is not a signal — Discogs writes "none"
  // for white labels, and treating that as a match would fire on every unlabelled release.
  it('is not a match when either side is missing or a "none" placeholder', () => {
    expect(
      catalogNumberMatches(undefined, release({ labels: [{ name: 'L', catno: 'SR-001' }] })),
    ).toBe(false)
    expect(
      catalogNumberMatches('SR-001', release({ labels: [{ name: 'L', catno: 'none' }] })),
    ).toBe(false)
    expect(catalogNumberMatches('SR-001', release())).toBe(false)
    expect(catalogNumberMatches('', release({ labels: [{ name: 'L', catno: 'SR-001' }] }))).toBe(
      false,
    )
  })

  // Every small label numbers its first releases "001", so a short bare number matches
  // unrelated pressings constantly — far too weak for the identity claim the boost (and
  // the high-tier corroboration) rides on. A lettered code or a long number keeps it.
  it('rejects a short purely-numeric catalog number as too weak to name a pressing', () => {
    expect(catalogNumberMatches('001', release({ labels: [{ name: 'L', catno: '001' }] }))).toBe(
      false,
    )
    expect(
      catalogNumberMatches('540216', release({ labels: [{ name: 'L', catno: '540216' }] })),
    ).toBe(true)
  })

  // A release can list several labels/pressings; the file's number matching any one of them
  // still identifies the pressing.
  it('matches against any of a release’s labels', () => {
    const rel = release({
      labels: [
        { name: 'A', catno: 'AAA1' },
        { name: 'B', catno: 'BBB2' },
      ],
    })
    expect(catalogNumberMatches('bbb2', rel)).toBe(true)
  })
})

describe('boostForCatalogMatch', () => {
  // A confirmed catalog number is the strongest evidence a file names the exact pressing, so
  // it promotes a plausible (review-tier) match to one safe to apply unattended — turning a
  // manual glance into an automatic tag when the file already carries the number.
  it('lifts a review-tier score to high', () => {
    expect(confidenceTier(boostForCatalogMatch(0.6))).toBe('high')
    expect(confidenceTier(boostForCatalogMatch(0.84))).toBe('high')
  })

  // It must not rescue a match that was too weak to even flag for review: a matching catno on
  // an otherwise wrong track (title and duration both off) is more likely a shared pressing of
  // a different cut than a correct hit, so a low score stays below the review bar.
  it('leaves a low-tier score below the review bar', () => {
    expect(confidenceTier(boostForCatalogMatch(0.59))).not.toBe('high')
    expect(boostForCatalogMatch(0.3)).toBeLessThan(0.6)
  })

  it('never exceeds a perfect score', () => {
    expect(boostForCatalogMatch(0.95)).toBeLessThanOrEqual(1)
  })
})

// The one line under a search result's title. A DJ picking between a dozen pressings of the
// same record reads it to tell them apart, and which country a record was pressed in is one
// of the things that distinguishes them — a UK 12" and its German repress are different
// records to a collector.
describe('resultFacts', () => {
  it('reads year, label, catalogue number, format and country', () => {
    expect(
      resultFacts({
        provider: 'discogs',
        id: 1,
        title: 'X',
        year: '1997',
        label: ['Virgin'],
        catno: 'V2821',
        format: ['Vinyl', '12"'],
        country: 'UK',
      } as SearchResult),
    ).toBe('1997 · Virgin · V2821 · Vinyl, 12" · UK')
  })

  // Bandcamp and Deezer results carry none of this, so the line has to collapse cleanly
  // rather than render a row of stray separators.
  it('drops the fields a provider does not supply', () => {
    expect(resultFacts({ provider: 'bandcamp', id: 2, title: 'X' } as SearchResult)).toBe('')
  })

  // The country belongs after the format, reading medium-then-origin the way Discogs itself
  // prints a pressing; putting it earlier would split the year/label/catalogue run that
  // identifies the release.
  it('places the country last, after the format', () => {
    const facts = resultFacts({
      provider: 'discogs',
      id: 3,
      title: 'X',
      format: ['Vinyl'],
      country: 'Spain',
    } as SearchResult)
    expect(facts).toBe('Vinyl · Spain')
  })

  // Discogs' own long-form descriptions (RPM, "Single", "Stereo") make the line unreadable,
  // so it keeps only the medium and its size — the two that tell pressings apart.
  it('keeps only the first two format descriptions', () => {
    const facts = resultFacts({
      provider: 'discogs',
      id: 4,
      title: 'X',
      format: ['Vinyl', '12"', '33 ⅓ RPM', 'Stereo'],
    } as SearchResult)
    expect(facts).toBe('Vinyl, 12"')
  })
})

// The five facts do not fit on one line. Measured against 816 cached Discogs results at the
// default results width, 19% of them overflowed and the ellipsis ate the country — the very
// field a collector needs to tell a UK 12" from its German repress. So the line splits in
// two where the meaning already splits: which release this is, then how it was pressed.
describe('resultIdentity / resultPressing', () => {
  const full = {
    provider: 'discogs',
    id: 1,
    title: 'X',
    year: '1997',
    label: ['Virgin'],
    catno: 'V2821',
    format: ['Vinyl', '12"'],
    country: 'UK',
  } as SearchResult

  it('names the release on the first line and the pressing on the second', () => {
    expect(resultIdentity(full)).toBe('1997 · Virgin · V2821')
    expect(resultPressing(full)).toBe('Vinyl, 12" · UK')
  })

  // Together they must still carry every field the single line did, or the split has quietly
  // dropped data the user was reading before.
  it('loses nothing that the single line showed', () => {
    expect(`${resultIdentity(full)} · ${resultPressing(full)}`).toBe(resultFacts(full))
  })

  // Both lines are guarded separately in the row, so each has to collapse to '' on its own:
  // a Bandcamp result renders neither, and a result with only a year renders just the first.
  it('collapses each line independently', () => {
    const bandcamp = { provider: 'bandcamp', id: 2, title: 'X' } as SearchResult
    expect(resultIdentity(bandcamp)).toBe('')
    expect(resultPressing(bandcamp)).toBe('')

    const yearOnly = { provider: 'deezer', id: 3, title: 'X', year: '2009' } as SearchResult
    expect(resultIdentity(yearOnly)).toBe('2009')
    expect(resultPressing(yearOnly)).toBe('')
  })

  // A pressing with no format still has an origin worth showing, and it must not arrive with
  // a leading separator.
  it('shows the country alone when the format is missing', () => {
    const noFormat = { provider: 'discogs', id: 4, title: 'X', country: 'Spain' } as SearchResult
    expect(resultPressing(noFormat)).toBe('Spain')
  })

  // The format truncation rule belongs to the pressing line now; it is the same rule, so RPM
  // and "Stereo" stay out of it.
  it('keeps only the first two format descriptions', () => {
    const noisy = {
      provider: 'discogs',
      id: 5,
      title: 'X',
      format: ['Vinyl', '12"', '33 ⅓ RPM', 'Stereo'],
      country: 'UK',
    } as SearchResult
    expect(resultPressing(noisy)).toBe('Vinyl, 12" · UK')
  })
})

describe('buildReleaseMeta', () => {
  const track: ReleaseTrack = { position: 'A1', title: 'Track One' }

  describe('Beatport per-track data', () => {
    const beatport = release({ provider: 'beatport', title: 'DESPECHÁ' })
    const version: ReleaseTrack = {
      position: '3',
      title: 'DESPECHÁ',
      bpm: '130',
      key: '9B',
      mixName: 'Intro',
      isrc: 'USSM12207207',
    }

    it('keeps the mix in the title, since DJ software lists versions by title', () => {
      const out = buildReleaseMeta(meta(), beatport, version).meta
      expect(out.title).toBe('DESPECHÁ (Intro)')
      expect(out.mixName).toBe('Intro')
    })

    it('leaves Original Mix out of the title, where it would only add noise', () => {
      const original = { ...version, mixName: 'Original Mix' }
      expect(buildReleaseMeta(meta(), beatport, original).meta.title).toBe('DESPECHÁ')
    })

    it('does not repeat a mix the title already carries', () => {
      const named = { ...version, title: 'DESPECHÁ (Intro)' }
      expect(buildReleaseMeta(meta(), beatport, named).meta.title).toBe('DESPECHÁ (Intro)')
    })

    it('a Beatport match fills bpm, key, mix and isrc, the data DJs come to Beatport for', () => {
      const out = buildReleaseMeta(meta(), beatport, version).meta
      expect([out.bpm, out.key, out.mixName, out.isrc]).toEqual([
        '130',
        '9B',
        'Intro',
        'USSM12207207',
      ])
    })

    it('a track without those values keeps what the file had', () => {
      const current = { ...meta(), bpm: '128', key: '8A', mixName: 'Extended Mix', isrc: 'X' }
      const out = buildReleaseMeta(current, beatport, { position: '1', title: 'DESPECHÁ' }).meta
      expect([out.bpm, out.key, out.mixName, out.isrc]).toEqual(['128', '8A', 'Extended Mix', 'X'])
    })

    it('the BPM and key the DJ analysed survive a Beatport match, which only fills empty ones', () => {
      const current = { ...meta(), bpm: '128', key: '8A' }
      const out = buildReleaseMeta(current, beatport, version).meta
      expect([out.bpm, out.key]).toEqual(['128', '8A'])
    })

    it('a BPM and key written by the previous release are replaced by the next release', () => {
      const first = buildReleaseMeta(meta(), beatport, version)
      const other: ReleaseTrack = { ...version, bpm: '124', key: '5A' }
      const out = buildReleaseMeta(
        { ...meta(), ...first.meta },
        beatport,
        other,
        {},
        undefined,
        [],
        false,
        first.appliedRelease,
      ).meta
      expect([out.bpm, out.key]).toEqual(['124', '5A'])
    })

    it('the default import list lets Beatport fill bpm, key, mix and isrc, as the app always passes one', () => {
      const out = buildReleaseMeta(meta(), beatport, version, {}, DEFAULT_IMPORT_FIELDS).meta
      expect([out.bpm, out.key, out.mixName, out.isrc]).toEqual([
        '130',
        '9B',
        'Intro',
        'USSM12207207',
      ])
    })

    it('a field left out of the import list is never touched by Beatport', () => {
      const current = { ...meta(), bpm: '128' }
      const fields = IMPORTABLE_FIELDS.filter((f) => f !== 'bpm')
      expect(buildReleaseMeta(current, beatport, version, {}, fields).meta.bpm).toBe('128')
    })
  })

  it('overwrites album-level data and clears the cover path', () => {
    const rel = release({
      title: 'Homework',
      artists: [{ name: 'Daft Punk' }],
      year: 1997,
      images: [{ uri: 'cover.jpg', type: 'primary', resource_url: '' }],
    })
    const patch = buildReleaseMeta(meta(), rel, undefined)
    expect(patch.meta.album).toBe('Homework')
    expect(patch.meta.albumArtist).toBe('Daft Punk')
    expect(patch.meta.year).toBe('1997')
    expect(patch.coverUrl).toBe('cover.jpg')
    expect(patch.coverPath).toBeUndefined()
  })

  // artexjay (25/09/2026): Discogs dates a release to the day, and he wants that date in the
  // Year field rather than the year alone. Opt-in, since most DJ software shows the year.
  describe('with the full release date on', () => {
    it('fills Year with the whole release date', () => {
      const rel = release({ year: 1997, released: '1997-01-20' })
      expect(buildReleaseMeta(meta(), rel, undefined, {}, undefined, [], true).meta.year).toBe(
        '1997-01-20',
      )
    })

    // Discogs zeroes what it does not know ("1997-01-00", "1997-00-00"); a made-up day is
    // worse than no day, so a partial date falls back to the year.
    it('falls back to the year when the release is dated only to the month', () => {
      const rel = release({ year: 1997, released: '1997-01-00' })
      expect(buildReleaseMeta(meta(), rel, undefined, {}, undefined, [], true).meta.year).toBe(
        '1997',
      )
    })
  })

  it('keeps the year alone while the full release date is off', () => {
    const rel = release({ year: 1997, released: '1997-01-20' })
    expect(buildReleaseMeta(meta(), rel, undefined).meta.year).toBe('1997')
  })

  // Applying a release records which one it was, so the id can be written to the
  // file tag and used in the filename pattern.
  it('fills the Discogs release id from the applied release', () => {
    expect(buildReleaseMeta(meta(), release({ id: 249504 }), undefined).meta.discogsReleaseId).toBe(
      '249504',
    )
  })

  // A Bandcamp match is not a Discogs release, so it must not stamp its id into the Discogs
  // provenance field. Nor may it keep the id the file came in with: that one names another
  // release, so the catalog panel would reopen it and the converted file would claim it.
  // The sweep stays off the track through `matched`, not through this id.
  it('clears the Discogs release id when the match is from another provider', () => {
    const patch = buildReleaseMeta(
      meta({ discogsReleaseId: '111' }),
      release({ id: 999, provider: 'bandcamp' }),
      undefined,
    )
    expect(patch.meta.discogsReleaseId).toBe('')
  })

  // The link follows the id: a Discogs address the file carried points at a release other
  // than the one just applied, and written into the tags it would claim that release.
  it('clears a Discogs link the file carried when the match is from another provider', () => {
    const patch = buildReleaseMeta(
      meta({ discogsUrl: 'https://www.discogs.com/release/111' }),
      release({ id: 999, provider: 'beatport' }),
      undefined,
    )
    expect(patch.meta.discogsUrl).toBe('')
  })

  // Clearing the file's own id must stay reversible: the memory of the applied release keeps
  // it, so the next release applied over this one starts from the file's id again.
  it('remembers the Discogs id and link it cleared so a later release can restore them', () => {
    const patch = buildReleaseMeta(
      meta({ discogsReleaseId: '111', discogsUrl: 'https://www.discogs.com/release/111' }),
      release({ id: 999, provider: 'beatport' }),
      undefined,
    )
    expect(patch.appliedRelease.before.discogsReleaseId).toBe('111')
    expect(patch.appliedRelease.before.discogsUrl).toBe('https://www.discogs.com/release/111')
  })

  // Genre and style are separate things on Discogs — "Electronic" is the genre, "House"
  // the style — and they used to be crushed into one field, with the style winning. DJs
  // who normalize their collection want both, so each now lands where it belongs.
  it('keeps the genre and the style in their own fields', () => {
    const patch = buildReleaseMeta(
      meta(),
      release({ genres: ['Electronic'], styles: ['House'] }),
      undefined,
    )
    expect(patch.meta.genre).toBe('Electronic')
    expect(patch.meta.style).toBe('House')
  })

  // A release tagged only by style still has to fill the genre field: leaving it empty
  // would be a regression for every track that carries no genre on Discogs.
  it('falls back to the style when the release carries no genre', () => {
    const patch = buildReleaseMeta(meta(), release({ styles: ['Techno'] }), undefined)
    expect(patch.meta.genre).toBe('Techno')
    expect(patch.meta.style).toBe('Techno')
  })

  // A release with neither genres nor styles has nothing to say about the genre, so it must
  // leave the file's own alone. It used to overwrite unconditionally — the one field that
  // did — so applying an uncatalogued release wiped a genre the DJ had typed by hand, with
  // no sign it had gone. Every neighbouring field already falls back this way.
  it('keeps the current genre when the release carries neither genre nor style', () => {
    const patch = buildReleaseMeta(meta({ genre: 'Hard Trance' }), release(), undefined)
    expect(patch.meta.genre).toBe('Hard Trance')
  })

  // The release still wins when it HAS a genre: this is a fallback for missing data, not a
  // rule that the file's existing value is preferred.
  it('still takes the release genre over the current one', () => {
    const patch = buildReleaseMeta(
      meta({ genre: 'Hard Trance' }),
      release({ genres: ['Electronic'] }),
      undefined,
    )
    expect(patch.meta.genre).toBe('Electronic')
  })

  // The user's genre presets are their house spelling: a provider's "electronic" lands as
  // their "Electronic", or the same genre ends up written two ways across the library.
  it('writes the genre in the casing of the matching preset', () => {
    const patch = buildReleaseMeta(
      meta(),
      release({ genres: ['electronic'] }),
      undefined,
      {},
      undefined,
      ['House', 'Electronic'],
    )
    expect(patch.meta.genre).toBe('Electronic')
  })

  describe('genres the DJ does not want', () => {
    const applied = (
      rel: Parameters<typeof release>[0],
      ignoredGenres: string[],
      current = meta(),
      genrePresets: string[] = [],
    ) =>
      buildReleaseMeta(
        current,
        release(rel),
        undefined,
        {},
        undefined,
        genrePresets,
        false,
        undefined,
        ignoredGenres,
      ).meta

    // The request behind the setting: "Electronic" says nothing in a crate that is all
    // electronic, and the DJ was deleting it by hand on every track they matched.
    it('writes the first style when the broad genre is one the DJ ignores', () => {
      const out = applied({ genres: ['Electronic'], styles: ['House', 'Deep House'] }, [
        'Electronic',
      ])
      expect(out.genre).toBe('House')
    })

    // The list is typed by hand in Settings and every provider cases its genres its own
    // way, so a match that depended on case or a stray space would fail without a sign.
    it('matches the ignored names whatever their case or spacing', () => {
      const out = applied({ genres: ['electronic'], styles: ['House'] }, [' ELECTRONIC '])
      expect(out.genre).toBe('House')
    })

    it('skips an ignored style too and takes the next one', () => {
      const out = applied({ genres: ['Electronic'], styles: ['House', 'Deep House'] }, [
        'Electronic',
        'House',
      ])
      expect(out.genre).toBe('Deep House')
    })

    it('still prefers a second genre over the styles', () => {
      const out = applied({ genres: ['Electronic', 'Pop'], styles: ['House'] }, ['Electronic'])
      expect(out.genre).toBe('Pop')
    })

    // A release that only offers unwanted names knows nothing useful about the genre, so
    // it is treated like one that carries none: the DJ's own value survives, never blank.
    it('keeps the current genre when everything the release offers is ignored', () => {
      const out = applied(
        { genres: ['Electronic'], styles: ['House'] },
        ['Electronic', 'House'],
        meta({ genre: 'Hard Trance' }),
      )
      expect(out.genre).toBe('Hard Trance')
    })

    // The setting is about the Genre field only: the styles are the detail the DJ keeps.
    it('leaves the Style field whole', () => {
      const out = applied({ genres: ['Electronic'], styles: ['House', 'Deep House'] }, [
        'Electronic',
        'House',
      ])
      expect(out.style).toBe('House, Deep House')
    })

    it('still writes the surviving name in the casing of the matching preset', () => {
      const out = applied({ genres: ['Electronic'], styles: ['house'] }, ['Electronic'], meta(), [
        'House',
      ])
      expect(out.genre).toBe('House')
    })

    // Nobody who leaves the list empty may see a different genre than before it existed.
    it('changes nothing while the list is empty', () => {
      expect(applied({ genres: ['Electronic'], styles: ['House'] }, []).genre).toBe('Electronic')
      expect(applied({ styles: ['Techno', 'House'] }, []).genre).toBe('Techno')
      expect(applied({}, [], meta({ genre: 'Hard Trance' })).genre).toBe('Hard Trance')
    })
  })

  // Several styles are the norm on Discogs ("House", "Deep House"); joining them keeps
  // the information the user came for instead of silently dropping all but the first.
  it('joins multiple styles rather than keeping only the first', () => {
    const patch = buildReleaseMeta(
      meta(),
      release({ genres: ['Electronic'], styles: ['House', 'Deep House'] }),
      undefined,
    )
    expect(patch.meta.style).toBe('House, Deep House')
  })

  // The three fields a collector normalizes by and Discogs already returns: where the
  // pressing came from, what it was pressed on, and the page it was matched against —
  // the last one being how you check a doubtful match months later.
  it('carries the country, the media type and the release page', () => {
    const patch = buildReleaseMeta(
      meta(),
      release({
        country: 'Spain',
        formats: [{ name: 'Vinyl', descriptions: ['12"', '33 ⅓ RPM'] }],
        uri: 'https://www.discogs.com/release/6294',
      }),
      undefined,
    )
    expect(patch.meta.country).toBe('Spain')
    expect(patch.meta.mediaType).toBe('Vinyl, 12", 33 ⅓ RPM')
    expect(patch.meta.discogsUrl).toBe('https://www.discogs.com/release/6294')
  })

  // A release missing any of them must leave the field empty rather than writing
  // "undefined" into the user's tag.
  it('leaves the new fields empty when the release carries none', () => {
    const patch = buildReleaseMeta(meta(), release({}), undefined)
    expect(patch.meta.country).toBe('')
    expect(patch.meta.mediaType).toBe('')
    expect(patch.meta.style).toBe('')
  })

  // Same provenance rule the Discogs id already follows: a Bandcamp match must not stamp
  // a discogs.com address onto the track, or the link would point at whatever release
  // happens to share that number — a wrong reference that looks authoritative.
  it('does not write a Discogs link for a match from another provider', () => {
    const patch = buildReleaseMeta(
      meta(),
      { ...release({ id: 6294 }), provider: 'bandcamp' },
      undefined,
    )
    expect(patch.meta.discogsUrl).toBeFalsy()
  })

  // Every Discogs release has a page, so the field is filled even when the response
  // omits `uri` — the id is enough to address it, and an empty link would send the user
  // searching for a release Surco already identified.
  it('falls back to the canonical release page when the response omits the uri', () => {
    const patch = buildReleaseMeta(meta(), release({ id: 6294 }), undefined)
    expect(patch.meta.discogsUrl).toBe('https://www.discogs.com/release/6294')
  })

  it('takes title, track number and disc from the chosen track', () => {
    const patch = buildReleaseMeta(meta(), release(), { position: '2-3', title: 'Mix' })
    expect(patch.meta.title).toBe('Mix')
    expect(patch.meta.discNumber).toBe('2')
    expect(patch.meta.trackNumber).toBe('3')
  })

  it('keeps the current title and numbers when no track is chosen', () => {
    const patch = buildReleaseMeta(
      meta({ title: 'Kept', trackNumber: '7', discNumber: '1' }),
      release(),
      undefined,
    )
    expect(patch.meta.title).toBe('Kept')
    expect(patch.meta.trackNumber).toBe('7')
    expect(patch.meta.discNumber).toBe('1')
  })

  it('prefers the track artist, then the album artist, then the current value', () => {
    const rel = release({ artists: [{ name: 'Album Artist' }] })
    // A track that carries its own artist (compilations) wins.
    expect(
      buildReleaseMeta(meta(), rel, { ...track, artists: [{ name: 'Remixer' }] }).meta.artist,
    ).toBe('Remixer')
    // With no per-track artist, the release artist overwrites a wrong existing value — the
    // artist applies from Discogs like album/year/genre, not kept just because it was set.
    expect(buildReleaseMeta(meta({ artist: 'Existing' }), rel, track).meta.artist).toBe(
      'Album Artist',
    )
    // Only when Discogs carries no artist at all does the current value stand.
    expect(
      buildReleaseMeta(meta({ artist: 'Existing' }), release({ artists: [] }), track).meta.artist,
    ).toBe('Existing')
  })

  it('uses the label catalog number but discards a literal "none"', () => {
    const real = release({ labels: [{ name: 'Warp', catno: 'WARP20' }] })
    expect(buildReleaseMeta(meta(), real, undefined).meta.catalogNumber).toBe('WARP20')
    expect(buildReleaseMeta(meta(), real, undefined).meta.publisher).toBe('Warp')
    const none = release({ labels: [{ name: 'Self-Released', catno: 'none' }] })
    expect(
      buildReleaseMeta(meta({ catalogNumber: 'OLD' }), none, undefined).meta.catalogNumber,
    ).toBe('OLD')
  })

  it('strips the Discogs disambiguation suffix from the publisher', () => {
    const rel = release({ labels: [{ name: 'Boy Records (2)', catno: 'BOY1' }] })
    expect(buildReleaseMeta(meta(), rel, undefined).meta.publisher).toBe('Boy Records')
  })

  it('leaves fields the release does not carry untouched', () => {
    const patch = buildReleaseMeta(
      meta({ bpm: '128', key: '8A', comment: 'note' }),
      release(),
      undefined,
    )
    expect(patch.meta.bpm).toBe('128')
    expect(patch.meta.key).toBe('8A')
    expect(patch.meta.comment).toBe('note')
  })

  it("fills the composer from the track's own writing credits", () => {
    const patch = buildReleaseMeta(meta(), release(), {
      position: 'A1',
      title: 'One',
      extraartists: [
        { name: 'Thomas Bangalter', role: 'Written-By' },
        { name: 'Guy-Manuel de Homem-Christo (2)', role: 'Composed By' },
        { name: 'Someone Else', role: 'Producer' },
      ],
    })
    expect(patch.meta.composer).toBe('Thomas Bangalter, Guy-Manuel de Homem-Christo')
  })

  it('falls back to release-wide writing credits, skipping ones scoped to specific tracks', () => {
    const rel = release({
      extraartists: [
        { name: 'Alex K', role: 'Written-By' },
        // Scoped credits use a range syntax ("A1 to B2") not worth parsing for a
        // fallback — attributing them to every track would be wrong more often.
        { name: 'Guest Writer', role: 'Written-By', tracks: 'B2' },
        { name: 'Mastering Guy', role: 'Mastered By' },
      ],
    })
    const patch = buildReleaseMeta(meta(), rel, { position: 'A1', title: 'One' })
    expect(patch.meta.composer).toBe('Alex K')
  })

  it('keeps the current composer when the release carries no writing credits', () => {
    const patch = buildReleaseMeta(meta({ composer: 'Kept' }), release(), undefined)
    expect(patch.meta.composer).toBe('Kept')
  })

  // The complaint these guard against: applying a release to fill text tags used to
  // overwrite a perfectly good embedded cover with Discogs' (often smaller) image.
  // When told to keep the current cover, the release's art is ignored and the
  // existing url/path stand.
  it('keeps the current cover when asked, over the release image', () => {
    const rel = release({ images: [{ uri: 'discogs.jpg', type: 'primary', resource_url: '' }] })
    const patch = buildReleaseMeta(meta(), rel, undefined, {
      url: 'embedded.jpg',
      path: '/local/art.jpg',
      keep: true,
    })
    expect(patch.coverUrl).toBe('embedded.jpg')
    expect(patch.coverPath).toBe('/local/art.jpg')
  })

  // A missing or low-res cover is the case the caller does not keep: the release's
  // image replaces it so the track ends up with art rather than none.
  it('takes the release image when not keeping the current cover', () => {
    const rel = release({ images: [{ uri: 'discogs.jpg', type: 'primary', resource_url: '' }] })
    const patch = buildReleaseMeta(meta(), rel, undefined, { url: 'old.jpg', keep: false })
    expect(patch.coverUrl).toBe('discogs.jpg')
    expect(patch.coverPath).toBeUndefined()
  })

  // Even when replacing, a release that carries no image leaves the current cover
  // in place rather than blanking it.
  it('falls back to the current cover when the release has no image', () => {
    const patch = buildReleaseMeta(meta(), release(), undefined, { url: 'old.jpg', keep: false })
    expect(patch.coverUrl).toBe('old.jpg')
  })

  // Applying a release used to be all-or-nothing, so the fields added in 0.85 (style,
  // country, media type, the Discogs link) started filling themselves in for users who
  // never asked for them. The import list is what makes that opt-out: a field left out
  // of it keeps whatever the file already had, exactly as if the release never carried it.
  it('leaves an excluded field at its current value', () => {
    const patch = buildReleaseMeta(
      meta({ country: 'Spain' }),
      release({ country: 'Europe' }),
      undefined,
      {},
      ['album'],
    )
    expect(patch.meta.country).toBe('Spain')
  })

  // The other half of the same contract: naming a field in the list must still import it,
  // or the preference would just be a way to turn Discogs off entirely.
  it('imports a field that is on the list', () => {
    const patch = buildReleaseMeta(
      meta({ country: 'Spain' }),
      release({ country: 'Europe' }),
      undefined,
      {},
      ['country'],
    )
    expect(patch.meta.country).toBe('Europe')
  })

  // Excluding a field must not blank it when the file had nothing either: the excluded
  // field is untouched, not emptied. '' rather than undefined because these values reach
  // a tag writer, which must never receive the string "undefined".
  it('leaves an excluded field empty rather than undefined when the file had no value', () => {
    const patch = buildReleaseMeta(meta(), release({ country: 'Europe' }), undefined, {}, ['album'])
    expect(patch.meta.country).toBe('')
  })

  // Every existing install has no preference stored, and an omitted list must mean "import
  // everything" — the behaviour before this feature existed. Anything else would silently
  // stop tagging for every current user on upgrade.
  it('imports every field when no list is given', () => {
    const patch = buildReleaseMeta(
      meta({ country: 'Spain' }),
      release({ country: 'Europe', title: 'Homework' }),
      undefined,
    )
    expect(patch.meta.country).toBe('Europe')
    expect(patch.meta.album).toBe('Homework')
  })

  // The track-level fields come from the picked track rather than the release, so they run
  // through a different branch of the mapping and could easily be missed by a filter that
  // only covered the album-level ones.
  it('leaves an excluded track title at its current value', () => {
    const patch = buildReleaseMeta(meta({ title: 'Mine' }), release(), track, {}, ['album'])
    expect(patch.meta.title).toBe('Mine')
  })

  // The cover is deliberately outside the field list: it already has its own keep/replace
  // policy, and folding it in would give two controls over one behaviour.
  it('still applies the cover when the field list excludes everything', () => {
    const rel = release({ images: [{ uri: 'discogs.jpg', type: 'primary', resource_url: '' }] })
    const patch = buildReleaseMeta(meta(), rel, undefined, {}, [])
    expect(patch.coverUrl).toBe('discogs.jpg')
  })

  // IMPORTABLE_FIELDS is hand-written, so it can drift from what this function actually
  // writes — a field added to the mapping but not the catalog could never be switched off,
  // and one listed but never written would be a dead switch. Rather than trusting the two
  // to stay in step, this drives a release with every field populated and compares what
  // moved against the catalog.
  it('offers exactly the fields a full release actually changes', () => {
    const full = release({
      title: 'Homework',
      artists: [{ name: 'Daft Punk' }],
      year: 1997,
      genres: ['Electronic'],
      styles: ['House'],
      country: 'Europe',
      formats: [{ name: 'Vinyl', descriptions: ['LP'] }],
      labels: [{ name: 'Virgin', catno: 'V2821' }],
      extraartists: [{ name: 'T. Bangalter', role: 'Written-By' }],
      uri: 'https://www.discogs.com/release/249504',
    })
    const before = meta()
    // A multi-disc CD position ("2-3") rather than a vinyl side ("A1"): only that form
    // fills discNumber, and a side-lettered fixture would leave the field untested.
    const after = buildReleaseMeta(before, full, {
      position: '2-3',
      title: 'Track One',
      bpm: '124',
      key: '8A',
      mixName: 'Original Mix',
      isrc: 'FRZ039700010',
    }).meta
    const changed = METADATA_KEYS.filter((k) => (before[k] ?? '') !== (after[k] ?? ''))
    expect([...changed].sort()).toEqual([...IMPORTABLE_FIELDS].sort())
  })

  // A field the user never listed must not be invented on the track: an empty list is a
  // real choice ("tag nothing"), not a missing one, and must not fall back to importing all.
  it('imports nothing when the list is empty', () => {
    const patch = buildReleaseMeta(
      meta({ album: 'Mine', country: 'Spain' }),
      release({ title: 'Homework', country: 'Europe' }),
      undefined,
      {},
      [],
    )
    expect(patch.meta.album).toBe('Mine')
    expect(patch.meta.country).toBe('Spain')
  })
})

// A wrong release applied first (often by the sweep) used to leave its traces behind when
// the DJ then applied the right one from a source that lacks those fields: Bandcamp and
// Deezer bring no label, catalog number or Discogs id, so the track kept the wrong
// release's, and a later sweep even "re-confirmed" it from that stale id. Each apply now
// remembers what it wrote, and the next one takes back what nobody touched since.
describe('buildReleaseMeta over a previously applied release', () => {
  const own = meta({ title: 'mine', publisher: 'Own Label', catalogNumber: '' })
  const wrong = release({
    id: 111,
    title: 'Wrong LP',
    uri: 'https://www.discogs.com/release/111',
    country: 'UK',
    labels: [{ name: 'Wrong Records', catno: 'WR001' }],
    extraartists: [{ name: 'Ghost Writer', role: 'Written-By' }],
    images: [{ uri: 'wrong.jpg', type: 'primary', resource_url: '' }],
  })
  const right = release({ provider: 'bandcamp', id: 222, title: 'Right LP' })
  const track: ReleaseTrack = { position: '1', title: 'Song' }

  function applyAfter(
    first: ReturnType<typeof buildReleaseMeta>,
    rel: Release,
    current: TrackMetadata = first.meta,
    coverUrl: string | undefined = first.coverUrl,
  ): ReturnType<typeof buildReleaseMeta> {
    return buildReleaseMeta(
      current,
      rel,
      track,
      { url: coverUrl, keep: !!coverUrl },
      undefined,
      [],
      false,
      first.appliedRelease,
    )
  }

  it('takes back the label, catalog, country, composer and Discogs link the wrong release wrote', () => {
    const b = applyAfter(buildReleaseMeta(own, wrong, track), right).meta
    expect(b.album).toBe('Right LP')
    expect([b.publisher, b.catalogNumber, b.country, b.composer]).toEqual(['Own Label', '', '', ''])
    expect(b.discogsReleaseId ?? '').toBe('')
    expect(b.discogsUrl ?? '').toBe('')
  })

  // The DJ's own correction is the one thing the memory must never undo.
  it('keeps a field the DJ edited after the first release', () => {
    const a = buildReleaseMeta(own, wrong, track)
    const b = applyAfter(a, right, { ...a.meta, publisher: 'Typed By Hand' }).meta
    expect(b.publisher).toBe('Typed By Hand')
    expect(b.catalogNumber).toBe('')
  })

  it('takes back the cover the wrong release brought when the right one has none', () => {
    const a = buildReleaseMeta(own, wrong, track)
    expect(a.coverUrl).toBe('wrong.jpg')
    expect(applyAfter(a, right).coverUrl).toBeUndefined()
  })

  it('brings back the file cover the wrong release replaced', () => {
    const a = buildReleaseMeta(own, wrong, track, { url: 'file.jpg', keep: false })
    expect(applyAfter(a, right).coverUrl).toBe('file.jpg')
  })

  it('keeps a cover the DJ picked after the first release', () => {
    const a = buildReleaseMeta(own, wrong, track)
    expect(applyAfter(a, right, a.meta, 'picked.jpg').coverUrl).toBe('picked.jpg')
  })

  it('still falls back to the file own values on a first application', () => {
    const b = buildReleaseMeta(own, right, track).meta
    expect(b.publisher).toBe('Own Label')
    expect(b.title).toBe('Song')
  })

  // Re-applying the same release (a second click, the editor's auto-apply after a sweep)
  // must land on the same tags, and still remember the file's own values underneath.
  it('is stable when the same release is applied twice', () => {
    const a = buildReleaseMeta(own, wrong, track)
    const again = applyAfter(a, wrong)
    expect(again.meta).toEqual(a.meta)
    expect(again.coverUrl).toBe(a.coverUrl)
    expect(applyAfter(again, right).meta.publisher).toBe('Own Label')
  })
})

describe('RELEASE_WRITTEN_KEYS', () => {
  // The hand-edit guard keeps the sweep off only the tags a release can overwrite; a field
  // buildReleaseMeta starts writing later must join the list, or a DJ's value in it would
  // be overwritten with nothing marking the track.
  it('lists exactly the tags applying a release changes on a fully tagged track', () => {
    const own = emptyMetadata()
    for (const k of METADATA_KEYS) own[k] = `own ${k}`
    const rel: Release = {
      provider: 'discogs',
      id: 7,
      title: 'Release Album',
      artists: [{ name: 'Release Artist' }],
      year: 1999,
      genres: ['Electronic'],
      styles: ['House'],
      labels: [{ name: 'Release Label', catno: 'REL 001' }],
      country: 'UK',
      formats: [{ name: 'Vinyl' }],
      uri: 'https://www.discogs.com/release/7',
      extraartists: [{ name: 'Release Writer', role: 'Written-By' }],
      tracklist: [],
    }
    const track: ReleaseTrack = {
      position: '2-3',
      title: 'Release Title',
      artists: [{ name: 'Track Artist' }],
      bpm: '128',
      key: '8A',
      mixName: 'Release Mix',
      isrc: 'GBREL9900001',
    }
    const { meta } = buildReleaseMeta(own, rel, track)
    const changed = METADATA_KEYS.filter((k) => (meta[k] ?? '') !== (own[k] ?? ''))
    expect(new Set(changed)).toEqual(new Set(RELEASE_WRITTEN_KEYS))
  })
})

// Album tracks often repeat the release title with only the mix after it, so a narrow column
// shows just the mix. Only that exact shape counts: "Prayer" is not "Pray" with a version,
// and a release with no title would otherwise shorten every track.
describe('isTitleWithVersion', () => {
  it.each([
    ['Pray (W.I.P. In The Church Mix)', 'Pray', true],
    ['pray  [Dub]', 'Pray', true],
    ['Pray', 'Pray', false],
    ['Prayer (Dub)', 'Pray', false],
    ['Pray For Love (Dub)', 'Pray', false],
    ['Anything (Dub)', '', false],
    ['Anything (Dub)', '   ', false],
  ])('%s on the release %s: %s', (title, release, expected) => {
    expect(isTitleWithVersion(title, release)).toBe(expected)
  })
})
