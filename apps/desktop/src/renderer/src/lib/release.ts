import { METADATA_KEYS } from '../../../shared/metadata'
import { bareAlbumTitle, dropOriginalMarker } from '../../../shared/searchClean'
import { fullDateOf } from '../../../shared/tagFields'
import type {
  AppliedRelease,
  MetaTextKey,
  Release,
  ReleaseTrack,
  SearchProviderId,
  SearchResult,
  TrackMetadata,
} from '../../../shared/types'
import { parseDuration } from './duration'
import { ignoredGenreTest } from './genre'
import { foldText } from './normalizeText'
import { splitPosition } from './position'

export function cleanName(name: string): string {
  return name.replace(/\s*\(\d+\)$/, '')
}

export function joinArtists(artists?: { name: string }[]): string {
  return (artists ?? []).map((a) => cleanName(a.name)).join(', ')
}

export function coverOf(release: Release, fallback?: string): string | undefined {
  return (
    release.images?.find((i) => i.type === 'primary')?.uri ?? release.images?.[0]?.uri ?? fallback
  )
}

// Steps through a release's images with wraparound, given the URL currently shown.
// Returns -1 when there are no images. When the current cover isn't one of them
// (e.g. the user dropped their own), the first step lands on either end so the arrows
// always have a defined starting point: forward on the first image, back on the last.
export function stepImageIndex(
  images: { uri: string }[],
  currentUrl: string | undefined,
  delta: number,
): number {
  if (images.length === 0) return -1
  const current = images.findIndex((i) => i.uri === currentUrl)
  if (current === -1) return delta < 0 ? images.length - 1 : 0
  return (current + delta + images.length) % images.length
}

// A release fetched by id has no search-result row to show, so synthesise one
// from the release itself — the list and tracklist UI then work unchanged.
export function resultFromRelease(rel: Release): SearchResult {
  const albumArtist = joinArtists(rel.artists)
  return {
    provider: rel.provider,
    id: rel.id,
    title: albumArtist ? `${albumArtist} - ${rel.title}` : rel.title,
    year: rel.year ? String(rel.year) : undefined,
    thumb: coverOf(rel),
    label: rel.labels?.map((l) => cleanName(l.name)),
  }
}

// The query-cache key for a loaded release. Keyed by provider and id together so a Discogs
// and a Bandcamp release that happen to share a numeric id never collide in the cache. The
// prefetch and the open-release query both build it here, so they address the exact same
// entry — a drift between the two keys would re-fetch instead of reading the warmed cache.
// Accepts null (no release open) so the disabled query still has a stable key shape.
export function releaseKey(result: Pick<SearchResult, 'provider' | 'id'> | null) {
  return ['release', result?.provider, result?.id] as const
}

export function normalize(s: string): string {
  return foldText(s)
}

// What we know about the file, used to score each tracklist entry. Every field
// past the title is optional: a release may carry no track durations, and a file
// may have no track number or artist tag — a missing signal is simply not scored.
export interface TrackMatchTarget {
  title: string
  durationSec?: number
  trackNumber?: string
  artist?: string
  // The file's catalog number, if tagged. Not a per-track score (it's a release-level fact);
  // it boosts the whole release's confidence when it matches one of the release's pressings.
  catalogNumber?: string
  // The file's release year, if tagged. Only a ranking tie-break — reissues are legitimate, so
  // a differing year must never penalise a match — it just floats the pressing that shares the
  // file's year ahead of an equally-relevant reissue so the right one is probed first.
  year?: string
  // The file's album, passed only while "Search by album first" is on. Ranks the release it
  // names ahead of the artist's other albums, which all tie on the artist otherwise.
  album?: string
  // A search the user typed into the panel. It aims the ranking instead of the file's tags,
  // which may belong to another song than the one typed.
  typed?: string
  // A Discogs release the file was tagged from before (an earlier match, or hand-entered).
  // When present, autoMatchRelease tries loading this exact release before falling back to
  // a text search — a re-tagged file finds its release again on the first try instead of
  // re-running the fuzzy title/artist search that found it the first time.
  discogsReleaseId?: string
}

interface ScoredTrack {
  track: ReleaseTrack
  confidence: number
}

// Each signal's share of the confidence. Title leads, but duration is nearly as
// telling: within one release the titles can be near-identical ("Mix", "Edit")
// while the lengths are unique, so a close duration is what pins the right track.
export interface ScoreWeights {
  title: number
  duration: number
  position: number
  artist: number
}

const DEFAULT_WEIGHTS: ScoreWeights = {
  title: 0.45,
  duration: 0.4,
  position: 0.1,
  artist: 0.05,
}

// A file's probed length and Discogs' rounded "m:ss" rarely agree to the second,
// so treat anything within DURATION_EXACT_SEC as a perfect hit and fade linearly
// to nothing by the miss window, past which it's a different track.
const DURATION_EXACT_SEC = 2
const DURATION_MISS_SEC = 8
// Against Discogs' printed duration the miss window grows with the track: vinyl rips
// drift proportionally (turntable pitch, trimmed lead-in/out) and the printed figure is
// often approximate — a real 6:48 rip of a cut listed as 7:02 (~3% on a 7-minute side)
// scored 0 under the flat window and its exact title+position match sank below the
// review tier. 4% keeps a 14s drift on a short edit rejected (version-sized there) and
// the cap keeps an hour-long mix from accepting a neighbouring version minutes apart.
const DURATION_MISS_FRACTION = 0.04
const DURATION_MISS_MAX_SEC = 20

// Whether `needle`'s words appear as a contiguous run inside `haystack`'s — containment
// at word level. A raw substring check would let a title hide inside another word
// ("Night" in "Nightmare") and, with an incidentally-close duration, carry a different
// song over the high bar; whole words can never cross a boundary like that.
function containsWordRun(haystack: string[], needle: string[]): boolean {
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    if (needle.every((w, j) => haystack[i + j] === w)) return true
  }
  return false
}

export function titleSimilarity(target: string, candidate: string): number {
  const a = normalize(target)
  const b = normalize(candidate)
  if (!a || !b) return 0
  if (a === b) return 1
  const targetWords = a.split(' ')
  const bWords = b.split(' ')
  // A candidate that merely appends words to the file's title — the common case where
  // Discogs spells out "(Original Mix)" the file omits — is still the same track, so it
  // stays a strong match. But the reverse, a candidate that drops words the file's title
  // carries (a bare "Acid" against the file's "Acid (Extended Mix)"), is missing the very
  // version asked for: score it by how little of the title it covers so it can't outrank
  // a track that keeps a matching mix. This is what pins the right version when Discogs
  // lists no durations to separate the cuts.
  if (containsWordRun(bWords, targetWords)) return 0.7
  if (containsWordRun(targetWords, bWords)) return 0.5 * (bWords.length / targetWords.length)
  const candidateWords = new Set(bWords)
  // Same words in a different order ("Love All" vs "All Love", "X vs Y" vs "Y vs X") are
  // almost certainly the same title — score them high so a duration tie doesn't bury the
  // right track under a reordering the containment check above can't see.
  const targetSet = new Set(targetWords)
  if (targetSet.size === candidateWords.size && [...targetSet].every((w) => candidateWords.has(w)))
    return 0.9
  const shared = targetWords.filter((w) => candidateWords.has(w)).length
  return shared ? 0.6 * (shared / targetWords.length) : 0
}

// How close two lengths are, 1 (within DURATION_EXACT_SEC) fading linearly to 0 (past
// missSec). Shared by the Discogs scorer (which parses an "m:ss" string first and
// passes its proportional window) and the Apple Music library matcher, which compares
// two probed second counts — both measured, so no printed-duration slack applies and
// it keeps the flat default.
export function durationProximitySec(
  aSec: number,
  bSec: number,
  missSec: number = DURATION_MISS_SEC,
): number {
  const delta = Math.abs(aSec - bSec)
  if (delta <= DURATION_EXACT_SEC) return 1
  if (delta >= missSec) return 0
  return (missSec - delta) / (missSec - DURATION_EXACT_SEC)
}

function durationProximity(
  localSec: number,
  trackDuration: string | undefined,
): number | undefined {
  const trackSec = parseDuration(trackDuration)
  if (trackSec === undefined) return undefined
  const missSec = Math.min(
    Math.max(DURATION_MISS_SEC, trackSec * DURATION_MISS_FRACTION),
    DURATION_MISS_MAX_SEC,
  )
  return durationProximitySec(localSec, trackSec, missSec)
}

export function durationDiffers(localSec: number, trackDuration: string | undefined): boolean {
  return durationProximity(localSec, trackDuration) === 0
}

function positionMatch(trackNumber: string, position: string): number | undefined {
  const candidate = splitPosition(position).track
  if (!candidate) return undefined
  // Verbatim first: a collector-tagged "A1" meets the release position exactly.
  if (candidate.toUpperCase() === trackNumber.trim().toUpperCase()) return 1
  // Digits fallback: files tagged before vinyl positions were preserved carry the
  // bare number ("1"), which is what splitPosition used to reduce "A1" to.
  const digits = (s: string): string => s.replace(/\D/g, '')
  const numeric = digits(candidate)
  return numeric !== '' && numeric === digits(trackNumber) ? 1 : 0
}

// The partial credit rides the same whole-word same-act rule the high-tier guard uses
// (sameAct): a lead artist meets the fuller collaboration credit, a partial name
// ("Ben") never meets a longer one ("Benny") the way a raw substring check allowed.
function artistMatch(target: string, artists: { name: string }[] | undefined): number | undefined {
  if (!artists?.length) return undefined
  const a = normalize(target)
  const b = normalize(joinArtists(artists))
  if (!b) return undefined
  if (a === b) return 1
  if (sameAct(target, artists)) return 0.7
  return 0
}

export function trackDisplayTitle(track: ReleaseTrack): string {
  return track.mixName ? `${track.title} (${track.mixName})` : track.title
}

// "A1 So Right (Original Mix) (7:17)" — position + title, with the listed duration so two
// mixes of the same name stay tellable apart in the picker.
export function trackLabel(track: ReleaseTrack): string {
  const head = [track.position, trackDisplayTitle(track)].filter(Boolean).join(' ')
  return track.duration ? `${head} (${track.duration})` : head
}

// A track title that is the release title followed by a parenthesised version, as on an
// album of mixes of one song: "Pray (Dub)" on "Pray". An empty release title never matches.
export function isTitleWithVersion(title: string, releaseTitle: string): boolean {
  const fold = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase()
  const release = fold(releaseTitle)
  if (!release) return false
  const track = fold(title)
  return track.startsWith(`${release} (`) || track.startsWith(`${release} [`)
}

export function titleWithMix(track: ReleaseTrack): string {
  const mix = track.mixName?.trim()
  if (!mix || /^original mix$/i.test(mix)) return track.title
  if (normalize(track.title).includes(normalize(mix))) return track.title
  return `${track.title} (${mix})`
}

// The file's side reaches the scorer through cleanMatchTitle, which drops a trailing
// "(Original Mix)"; the release title loses the same marker here so both sides are read
// alike. A label page keeps it in the title, and against the bare file title it only
// scored as containment and held a right match below Bandcamp's bar.
function versionTitleSimilarity(target: string, track: ReleaseTrack): number {
  const plain = Math.max(
    titleSimilarity(target, track.title),
    titleSimilarity(target, dropOriginalMarker(track.title)),
  )
  if (!track.mixName) return plain
  return Math.max(plain, titleSimilarity(target, trackDisplayTitle(track)))
}

// Scores how strongly a tracklist entry matches the file, 0–1. Each signal
// contributes its weight only when both sides carry it, and the weights are
// renormalised over the signals actually present — so a release with no track
// durations is judged on title alone rather than dragged down by the gap.
export function scoreTrack(
  track: ReleaseTrack,
  target: TrackMatchTarget,
  weights: ScoreWeights = DEFAULT_WEIGHTS,
): number {
  let weighted = 0
  let total = 0
  const add = (weight: number, score: number | undefined): void => {
    if (score === undefined) return
    weighted += weight * score
    total += weight
  }
  if (normalize(target.title)) add(weights.title, versionTitleSimilarity(target.title, track))
  if (target.durationSec !== undefined)
    add(weights.duration, durationProximity(target.durationSec, track.duration))
  if (target.trackNumber) add(weights.position, positionMatch(target.trackNumber, track.position))
  if (target.artist) add(weights.artist, artistMatch(target.artist, track.artists))
  return total === 0 ? 0 : weighted / total
}

// Mirrors Meta's "Match Tracks: Automatically": picks the tracklist entry that
// best matches the file (title, then duration, position and artist), so the
// right mix is preselected instead of the user hunting for it. Returns the
// winner with its confidence, or undefined when nothing scores above zero.
export function bestMatch(
  tracks: ReleaseTrack[],
  target: TrackMatchTarget,
): ScoredTrack | undefined {
  let best: ScoredTrack | undefined
  for (const track of tracks) {
    const confidence = scoreTrack(track, target)
    if (confidence > 0 && (!best || confidence > best.confidence)) best = { track, confidence }
  }
  return best
}

// Above HIGH the signals agree closely enough to apply the match unattended; the
// band down to REVIEW is plausible but worth a human glance; below that it is too
// weak to trust. The UI labels the preselected track by tier, and a batch
// auto-match (planned) will apply 'high' outright and queue 'review' for a look.
const HIGH_CONFIDENCE = 0.85
const REVIEW_CONFIDENCE = 0.6

export function confidenceTier(confidence: number): 'high' | 'review' | 'low' {
  if (confidence >= HIGH_CONFIDENCE) return 'high'
  if (confidence >= REVIEW_CONFIDENCE) return 'review'
  return 'low'
}

// Whether the file's artist and the matched track's act read as the same one. Whole-word
// containment either way (the matching philosophy: word-level yes, fuzzy no): the file's
// lead artist matches the release's fuller collaboration credit and vice versa, while a
// partial name ("Mat") never matches a longer one ("Matador"). The glued-spelling fallback
// compares with spaces removed — that only erases word boundaries, never letters, so
// "Djmofly" meets "DJ Mofly" but two different names still can't fuse. Folding drops every
// non-Latin letter, so a name that folds to nothing falls back to its plain case-and-spacing
// reading (as labelPage's sameName does) instead of never agreeing with itself.
function sameAct(target: string, artists: { name: string }[] | undefined): boolean {
  const releaseWords = normalize(joinArtists(artists)).split(' ').filter(Boolean)
  const targetWords = normalize(target).split(' ').filter(Boolean)
  if (releaseWords.length === 0 || targetWords.length === 0) {
    const plain = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase()
    return plain(target) !== '' && plain(target) === plain(joinArtists(artists))
  }
  const releaseSet = new Set(releaseWords)
  const targetSet = new Set(targetWords)
  return (
    targetWords.every((w) => releaseSet.has(w)) ||
    releaseWords.every((w) => targetSet.has(w)) ||
    targetWords.join('') === releaseWords.join('')
  )
}

// Whether a 'high' score is corroborated by a signal independent of the title. The weights
// renormalise over the signals present, so a release listing no durations scores 1.0 on the
// title alone — and one-word titles exist on dozens of unrelated releases. Corroboration is
// durations on both sides (physical evidence the cut is the same, which lets a file with a
// garbage artist tag still canonicalise unattended), the artist reading as the same act
// (the per-track credit — compilations name the real act there — counts as much as the
// release's own), or the file's catalog number naming the pressing. Without one, the match
// drops to 'review' — flagged for a human glance instead of writing another act's tags into
// the file. Lower tiers pass through untouched: the guard only gates the unattended tier.
export function corroboratedTier(
  confidence: number,
  target: TrackMatchTarget,
  rel: Release,
  track: ReleaseTrack,
  catalogMatched: boolean,
): 'high' | 'review' | 'low' {
  const tier = confidenceTier(confidence)
  if (tier !== 'high') return tier
  const s = matchSignals(target, rel, track, catalogMatched)
  if (contradictsFileArtist(target, rel, track, s)) return 'review'
  return s.durations || s.artistAgrees || s.catalogMatched ? 'high' : 'review'
}

// An uncurated source (anything but Discogs) naming an artist, with none of them the file's
// act, is another release that merely shares a title and a length: durations or a catalog
// number alone must not write it unattended. A candidate naming no artist (a track by
// another act on a mixed label page) claims nothing, so it never contradicts.
function contradictsFileArtist(
  target: TrackMatchTarget,
  rel: Release,
  track: ReleaseTrack,
  signals: MatchSignals,
): boolean {
  if (rel.provider === 'discogs' || !target.artist?.trim() || signals.artistAgrees) return false
  return [...(track.artists ?? []), ...(rel.artists ?? [])].some((a) => a.name.trim() !== '')
}

// The guard's three title-independent signals, one flag each. Kept readable per signal
// (not folded into the tier) so the activity feed can show *which* evidence fired —
// the "why" behind an applied match or a review demotion.
export interface MatchSignals {
  durations: boolean
  artistAgrees: boolean
  catalogMatched: boolean
}

export function matchSignals(
  target: TrackMatchTarget,
  rel: Release,
  track: ReleaseTrack,
  catalogMatched: boolean,
): MatchSignals {
  return {
    durations: target.durationSec !== undefined && parseDuration(track.duration) !== undefined,
    artistAgrees:
      !!target.artist &&
      (sameAct(target.artist, track.artists) || sameAct(target.artist, rel.artists)),
    catalogMatched,
  }
}

// Folds a catalog number to its bare identity so the same pressing matches across the
// cosmetic ways it's written: "SR-001", "SR 001" and "sr001" are one number. Discogs' "none"
// placeholder for white labels is dropped to empty so it never matches another blank.
function foldCatalogNumber(catno: string | undefined): string {
  const bare = (catno ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
  return bare === 'none' ? '' : bare
}

// Whether the file's catalog number names one of the release's pressings. The catno is the
// strongest evidence a file names the exact release (Discogs' own note calls it the key that
// distinguishes pressings), so a match is worth boosting the confidence — but only a real
// number on both sides counts, never two blanks. A short purely-numeric code ("001") is how
// every small label numbers its first releases, so unrelated pressings share it constantly:
// too weak for the identity claim the boost and the high-tier corroboration ride on.
export function catalogNumberMatches(fileCatno: string | undefined, rel: Release): boolean {
  const file = foldCatalogNumber(fileCatno)
  if (!file) return false
  if (/^\d+$/.test(file) && file.length < 5) return false
  return (rel.labels ?? []).some((l) => foldCatalogNumber(l.catno) === file)
}

// The lift a confirmed catalog-number match adds to a track's confidence. Sized to carry a
// review-tier match (≥0.60) over the high bar (0.85) so it applies unattended, while leaving
// a low-tier score (<0.60) below the review bar — a matching catno on an otherwise-wrong track
// is more likely a shared pressing of a different cut than a correct hit, so it can't rescue
// noise. Clamped so it never exceeds a perfect score.
const CATALOG_MATCH_BOOST = 0.25
export function boostForCatalogMatch(base: number): number {
  return Math.min(1, base + CATALOG_MATCH_BOOST)
}

// Discogs leads, Bandcamp is the fallback — the same precedence the headless sweep uses
// (discogsFirst): Discogs is the canonical catalog for this music and carries the
// tracklists/durations the suggestion scores against, so between two equally-relevant rows
// the Discogs one leads and Bandcamp stays the fallback. A tie-break only, never the primary
// key: with Discogs holding nothing but noise for a query, an unconditional provider sort
// pinned unrelated Discogs rows above Bandcamp's exact release (real case: "Save My Love
// DJ Mofly" listed Zappa and Champs Elysées first and the right release dead last). The sort
// is stable, so Discogs' order stands as the final tie-break and equally-relevant rows keep
// their place.
const PROVIDER_RANK: Record<SearchProviderId, number> = {
  discogs: 0,
  bandcamp: 1,
  deezer: 2,
  beatport: 3,
  musicbrainz: 4,
  itunes: 5,
}

const COMPILATION_PENALTY = 1

// A various-artist set / compilation, tagged by Discogs in the result's `format`. These are
// the dominant noise: their titles often carry the searched artist/title words, so on pure
// text overlap they tie or beat the artist's own release and bury it.
function isCompilation(result: SearchResult): boolean {
  return (result.format ?? []).some((f) => f.toLowerCase() === 'compilation')
}

// The share of the typed words a row's title and label carry, each word counted as often
// as it was typed: "Duran Duran Duran Duran" asks for two "Duran Duran"s, so the self-titled
// album covers it and another album by the same act covers half.
function typedCoverage(result: SearchResult, typed: string): number {
  const words = normalize(typed).split(' ').filter(Boolean)
  if (!words.length) return 0
  const left = new Map<string, number>()
  for (const w of normalize(`${result.title} ${(result.label ?? []).join(' ')}`).split(' ')) {
    if (w) left.set(w, (left.get(w) ?? 0) + 1)
  }
  let covered = 0
  for (const w of words) {
    const n = left.get(w) ?? 0
    if (n > 0) {
      covered++
      left.set(w, n - 1)
    }
  }
  return covered / words.length
}

export function preRankResults(results: SearchResult[], target: TrackMatchTarget): SearchResult[] {
  const relevance = (result: SearchResult): number => {
    // Whole words, never substrings: "Art" hiding inside "Artificial" must not count as
    // naming the act, or the noise row ties the real one and gets probed first.
    const hay = new Set(
      normalize(`${result.title} ${(result.label ?? []).join(' ')}`)
        .split(' ')
        .filter(Boolean),
    )
    const fraction = (field: string | undefined): number => {
      const words = field ? normalize(field).split(' ').filter(Boolean) : []
      if (!words.length) return 0
      return words.filter((w) => hay.has(w)).length / words.length
    }
    // Artist is the reliable signal — a full artist match all but names the release — so
    // it outweighs the title, which often isn't in the "Artist - Album" row at all. A
    // compilation is then docked so an equally-relevant proper release outranks it, without
    // dropping it (a track may only exist on a compilation, and the probe still scores it).
    // The act credited in front of the " - " says whose release it is. A remix or bootleg by
    // someone else carries the original's whole name after it ("Glen Horsborough - Kings Of
    // Tomorrow - Finally (Remix)") and matched every word the real release did.
    const credited = result.title.includes(' - ')
      ? sameAct(target.artist ?? '', [{ name: result.title.slice(0, result.title.indexOf(' - ')) }])
      : false
    const score = target.typed
      ? typedCoverage(result, target.typed)
      : 2 * fraction(target.artist) + fraction(target.title) + (credited ? 1 : 0)
    return score - (isCompilation(result) ? COMPILATION_PENALTY : 0)
  }
  // A pressing whose year matches the file's tag is the edition the file came from, so it
  // breaks a relevance tie ahead of an equally-relevant reissue and gets probed first. Ranked
  // above `have` because the file's own year is more specific than raw popularity. A tie-break
  // only: reissues are legitimate, so a differing year never penalises — it just doesn't lift.
  const yearMatch = (result: SearchResult): number =>
    target.year && result.year && result.year === target.year ? 1 : 0
  // Community ownership ("have") breaks remaining ties between equally-relevant rows so the
  // canonical pressing — the one most people own — floats above the obscure repress. Only a
  // tie-break: it never overrides relevance, and Bandcamp/sparse rows (no stats) just score 0.
  const have = (result: SearchResult): number => result.community?.have ?? 0
  // An exact row was resolved by identity (an ISRC lookup), not text search, and its
  // album-formed title loses any text-overlap contest against bootlegs echoing the
  // track's own name — so it leads before any score. Never a risk: if the ISRC was
  // mis-tagged, the probe still scores the tracklist and rejects it like any other row.
  const exactRank = (result: SearchResult): number => (result.exact ? 1 : 0)
  // The tagged album word for word leads, then any edition whose bare title is the album's:
  // catalogs keep "(Deluxe Edition)" out of the title as often as tags put it in.
  const album = target.album ? normalize(target.album) : ''
  const bareAlbum = target.album ? normalize(bareAlbumTitle(target.album)) : ''
  const albumRank = (result: SearchResult): number => {
    if (!album) return 0
    const dash = result.title.indexOf(' - ')
    const release = dash < 0 ? result.title : result.title.slice(dash + 3)
    if (normalize(release) === album) return 2
    return normalize(bareAlbumTitle(release)) === bareAlbum ? 1 : 0
  }
  return results
    .map((result, index) => ({ result, index, score: relevance(result) }))
    .sort(
      (a, b) =>
        exactRank(b.result) - exactRank(a.result) ||
        b.score - a.score ||
        albumRank(b.result) - albumRank(a.result) ||
        PROVIDER_RANK[a.result.provider] - PROVIDER_RANK[b.result.provider] ||
        yearMatch(b.result) - yearMatch(a.result) ||
        have(b.result) - have(a.result) ||
        a.index - b.index,
    )
    .map((x) => x.result)
}

// Counts each enabled catalog's hits in a result set, one entry per provider (in the
// given order) even when its count is 0. Keying the source filter to the enabled
// providers rather than to what a search returned is what lets it stay put across
// searches instead of appearing only when a query happens to span two catalogs.
export function providerCountsOf(
  results: SearchResult[],
  providers: SearchProviderId[],
): { provider: SearchProviderId; count: number }[] {
  return providers.map((provider) => ({
    provider,
    count: results.filter((r) => r.provider === provider).length,
  }))
}

// All five facts on one line: year · label · catalogue no · format · country. The row itself
// renders them as two lines (see resultIdentity/resultPressing below); this joins the pair
// back up for anywhere a single string is wanted. Every field is optional and absent ones are
// dropped, so a Bandcamp result (which carries none of them) collapses to an empty string
// instead of a line of stray separators.
export function resultFacts(r: SearchResult): string {
  return [resultIdentity(r), resultPressing(r)].filter(Boolean).join(' · ')
}

// The same five facts as two lines, because they do not fit on one: measured over 816 cached
// Discogs results at the default results width, 19% overflowed and the ellipsis ate the
// country — the last field, and the one that separates a UK 12" from its German repress. The
// split follows the meaning rather than the pixel that ran out: which release this is, then
// how it was pressed.
export function resultIdentity(r: SearchResult): string {
  return [r.year, r.label?.[0], r.catno].filter(Boolean).join(' · ')
}

// Only the first two format descriptions are kept — Discogs also lists RPM, "Single",
// "Stereo" and the like, which crowd out the two that actually tell pressings apart (the
// medium and its size).
export function resultPressing(r: SearchResult): string {
  return [r.format?.slice(0, 2).join(', '), r.country].filter(Boolean).join(' · ')
}

export interface ReleaseMetaPatch {
  coverUrl: string | undefined
  coverPath: string | undefined
  meta: TrackMetadata
  appliedRelease: AppliedRelease
}

// The writing credits for a track: its own first, then the release-wide ones.
// Release-level credits scoped to specific tracks ("tracks": "A1 to B2") are
// skipped rather than range-parsed — attributing them to every track would be
// wrong more often than dropping them.
const WRITING_ROLE = /written|composed/i
function composerOf(rel: Release, track: ReleaseTrack | undefined): string {
  const own = (track?.extraartists ?? []).filter((a) => WRITING_ROLE.test(a.role))
  if (own.length) return joinArtists(own)
  return joinArtists(
    (rel.extraartists ?? []).filter((a) => WRITING_ROLE.test(a.role) && !a.tracks?.trim()),
  )
}

// The tags applying a release can overwrite on a track that already carries them, which
// makes them the ones a hand edit has to protect. BPM and key are absent on purpose: a
// release only fills them when the track has none. Pinned to buildReleaseMeta by a test.
export const RELEASE_WRITTEN_KEYS: readonly MetaTextKey[] = [
  'title',
  'trackNumber',
  'discNumber',
  'album',
  'albumArtist',
  'artist',
  'year',
  'genre',
  'style',
  'country',
  'mediaType',
  'publisher',
  'catalogNumber',
  'composer',
  'mixName',
  'isrc',
  'discogsReleaseId',
  'discogsUrl',
]

// Applying a release overwrites the album-level data and the chosen track's
// title/number/artist, so the song ends up fully tagged from Discogs in one
// action. The cover is the exception: a file that already carries a cover keeps
// it (cover.keep) so the user's good art isn't replaced by Discogs' often-smaller
// image; only a missing or low-res cover is filled from the release. Either way
// the release's images stay reachable through the cover picker. Fields the release
// doesn't carry keep their current value — except what the previous release wrote and
// nobody touched since, which goes back to the value it had before that release.
export function buildReleaseMeta(
  current: TrackMetadata,
  rel: Release,
  track: ReleaseTrack | undefined,
  cover: { url?: string; path?: string; keep?: boolean } = {},
  importFields?: readonly MetaTextKey[],
  genrePresets: readonly string[] = [],
  fullReleaseDate = false,
  previous?: AppliedRelease,
  ignoredGenres: readonly string[] = [],
): ReleaseMetaPatch {
  const base = withoutPrevious(current, previous)
  const shown =
    previous?.cover &&
    cover.url === previous.cover.wrote.url &&
    cover.path === previous.cover.wrote.path
      ? { ...previous.cover.before, keep: false }
      : cover
  const albumArtist = joinArtists(rel.artists)
  // Discogs classifies twice: a broad genre ("Electronic") and finer styles ("House",
  // "Deep House"). Both used to be crushed into `genre` with the style winning, which
  // left collectors normalizing by hand. They now land in their own fields — except
  // when a release carries only styles, where the genre still takes one rather than
  // leaving the field a DJ already relies on empty. The same walk, genres then styles,
  // steps over the names the DJ listed as unwanted ("Electronic" in an all-electronic
  // crate), so the first style takes the place of a genre they would delete by hand.
  const isIgnored = ignoredGenreTest(ignoredGenres)
  const found = [...(rel.genres ?? []), ...(rel.styles ?? [])].find((g) => !isIgnored(g)) ?? ''
  const genre = genrePresets.find((p) => p.toLowerCase() === found.toLowerCase()) ?? found
  const style = (rel.styles ?? []).join(', ')
  const country = rel.country?.trim() ?? ''
  // Flattened the way Discogs itself prints it: the medium first, then its qualifiers.
  const mediaType = (rel.formats ?? [])
    .flatMap((f) => [f.name, ...(f.descriptions ?? [])])
    .filter(Boolean)
    .join(', ')
  const trackArtist = joinArtists(track?.artists)
  const label = rel.labels?.[0]
  const publisher = cleanName(label?.name?.trim() ?? '')
  const catno = label?.catno?.trim() ?? ''
  const catalogNumber = catno && catno.toLowerCase() !== 'none' ? catno : ''
  const pos = track ? splitPosition(track.position) : undefined
  const keepCover = shown.keep && !!shown.url
  const imported: TrackMetadata = {
    ...base,
    title: track ? titleWithMix(track) : base.title,
    trackNumber: pos ? pos.track : base.trackNumber,
    discNumber: pos ? pos.disc : base.discNumber,
    album: rel.title,
    albumArtist: albumArtist || base.albumArtist || '',
    // Like every other field, the artist applies from the release: the track's own
    // artist (compilations) first, then the album artist — overwriting a wrong existing
    // value rather than keeping it. The current value stands only if Discogs has none.
    artist: trackArtist || albumArtist || base.artist,
    year:
      (fullReleaseDate && fullDateOf(rel.released ?? '')) ||
      (rel.year ? String(rel.year) : base.year),
    // Falls back like every other field below: a release with neither genres nor styles
    // (or only ones the DJ ignores) knows nothing about the genre, so it must not blank one
    // the DJ typed by hand. This was the one field that overwrote unconditionally, wiping
    // it with nothing to show.
    genre: genre || base.genre || '',
    // Defaulted to '' rather than left undefined: these fields reach a tag writer, and
    // an absent value has to mean "empty tag", never the string "undefined".
    style: style || base.style || '',
    country: country || base.country || '',
    mediaType: mediaType || base.mediaType || '',
    publisher: publisher || base.publisher,
    catalogNumber: catalogNumber || base.catalogNumber,
    composer: composerOf(rel, track) || base.composer,
    bpm: base.bpm || track?.bpm || '',
    key: base.key || track?.key || '',
    mixName: track?.mixName || base.mixName || '',
    isrc: track?.isrc || base.isrc || '',
    // Provenance is Discogs-specific: a Bandcamp match must not stamp its id into the
    // Discogs field, nor keep the one the file came in with, which names another release
    // (the panel would reopen it and the tags would claim it). The sweep skips the track
    // through `matched`, not through this id.
    discogsReleaseId: rel.provider === 'discogs' ? String(rel.id) : '',
    // Same provenance rule as the id above: a Bandcamp match must not stamp a
    // discogs.com address onto the track. The API returns `uri`; falling back to the
    // canonical /release/<id> form covers releases whose response omits it.
    discogsUrl:
      rel.provider === 'discogs'
        ? rel.uri?.trim() || `https://www.discogs.com/release/${rel.id}`
        : '',
  }
  const meta = importFields ? onlyImported(current, imported, importFields) : imported
  const coverUrl = keepCover ? shown.url : coverOf(rel, shown.url)
  const coverPath = keepCover ? shown.path : undefined
  const releaseDate = fullDateOf(rel.released ?? '')
  return {
    coverUrl,
    coverPath,
    meta,
    appliedRelease: {
      ...appliedOver(base, meta, shown, { url: coverUrl, path: coverPath }),
      ...(releaseDate && { releaseDate }),
    },
  }
}

// The track as it stood before the previous release: every field that release wrote and
// that still holds exactly what it wrote goes back to its earlier value. A field the DJ
// changed since keeps the DJ's value.
function withoutPrevious(current: TrackMetadata, previous?: AppliedRelease): TrackMetadata {
  const base = { ...current }
  for (const key of METADATA_KEYS) {
    if (previous && key in previous.wrote && (current[key] ?? '') === previous.wrote[key])
      base[key] = previous.before[key] ?? ''
  }
  return base
}

function appliedOver(
  base: TrackMetadata,
  meta: TrackMetadata,
  coverBefore: { url?: string; path?: string },
  coverAfter: { url?: string; path?: string },
): AppliedRelease {
  const applied: AppliedRelease = { before: {}, wrote: {} }
  for (const key of METADATA_KEYS) {
    if ((base[key] ?? '') === (meta[key] ?? '')) continue
    applied.before[key] = base[key] ?? ''
    applied.wrote[key] = meta[key] ?? ''
  }
  if (coverBefore.url !== coverAfter.url || coverBefore.path !== coverAfter.path)
    applied.cover = {
      before: { url: coverBefore.url, path: coverBefore.path },
      wrote: coverAfter,
    }
  return applied
}

// Restores every field the user left out of the import list to the value the file already
// carried, so opting a field out means "Discogs never touches this" rather than "Discogs
// blanks this". Applied to the finished patch rather than woven into each field above: the
// precedence rules (release wins, current is the fallback) stay in one readable place, and
// a field added later is filtered without anyone remembering to wire it up. The cover is
// deliberately not subject to this — it has its own keep/replace policy.
function onlyImported(
  current: TrackMetadata,
  imported: TrackMetadata,
  fields: readonly MetaTextKey[],
): TrackMetadata {
  const allowed = new Set<MetaTextKey>(fields)
  const result = { ...imported }
  for (const key of METADATA_KEYS) {
    if (!allowed.has(key)) result[key] = current[key] ?? ''
  }
  return result
}
