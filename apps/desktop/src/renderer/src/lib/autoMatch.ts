import { emptyMetadata, searchHintsOf } from '../../../shared/metadata'
import { bareAlbumTitle, cleanMatchTitle, stripIgnoredWords } from '../../../shared/searchClean'
import { yearFromDate } from '../../../shared/tagFields'
import type {
  MetaTextKey,
  Release,
  ReleaseTrack,
  SearchHints,
  SearchProviderId,
  SearchResult,
  TrackMetadata,
} from '../../../shared/types'
import type { TrackItem } from '../types'
import type { LocalActivityReport } from './activityLog'
import { keepCoverArg } from './coverSource'
import { readLabelPage } from './labelPage'
import { foldText } from './normalizeText'
import { unformatTitle } from './outputName'
import {
  bestMatch,
  boostForCatalogMatch,
  buildReleaseMeta,
  catalogNumberMatches,
  confidenceTier,
  corroboratedTier,
  joinArtists,
  type MatchSignals,
  matchSignals,
  preRankResults,
  RELEASE_WRITTEN_KEYS,
  type TrackMatchTarget,
} from './release'

export function holdsAutoMatch(tracks: readonly TrackItem[]): boolean {
  return tracks.some((t) => t.sourcePreview && t.loadingMeta)
}

// The tracks an auto-match sweep should attempt: those not already carrying a Discogs
// match and holding the title plus search query a probe needs. Skipping tracks already
// matched or under review means a re-run only fills the gaps instead of re-tagging — and
// never clobbers the user's own pick. A track carrying a discogsReleaseId is still
// attempted: autoMatchRelease tries that exact release first, so a re-run over an
// already-tagged crate re-confirms it directly instead of skipping it outright.
export function tracksToAutoMatch(tracks: TrackItem[]): TrackItem[] {
  return tracks.filter(
    (t) =>
      !t.autoMatched &&
      !t.matched &&
      // A review-flagged track already has a pending suggestion waiting for the user's
      // glance; re-probing it on every sweep would churn the same call and overwrite that
      // pending state, so leave it until the user confirms or clears it.
      !t.matchReview &&
      !t.handEdited &&
      t.query.trim() !== '' &&
      t.meta.title.trim() !== '',
  )
}

// Whether a metadata change the user made counts as retagging the track, the edit no
// auto-match may overwrite: it changes one of the tags a release writes. The rating, the
// custom fields, the comment and the rest no release touches stay out, so editing them
// leaves the sweep free to fill the track.
export function isHandEdit(track: TrackItem, patch: Partial<TrackMetadata>): boolean {
  return RELEASE_WRITTEN_KEYS.some(
    (key) => key in patch && (patch[key] ?? '') !== (track.meta[key] ?? ''),
  )
}

// The user's search-hygiene settings the matcher cleans a title with before scoring —
// threaded from Settings by the sweep and the editor alike so the two score identically.
export interface MatchCleanup {
  titleFormat?: string
  ignoreWords?: string[]
}

// The artist and title hints every Discogs search for a track carries: the sweep, the
// editor's panel and the hover prefetch all build them here, so they ask for the very same
// search and share its cache and its request in flight. The title is the undressed one the
// scorer uses, so the precise artist+title searches see the bare track name, not the
// Naming pattern's "(A2) …" dressing.
//
// A search the user typed is theirs to aim: when it leaves out a word of the tags' artist
// or title it names another song ("Kings Of Tomorrow - Finally" with a Jewel track
// selected), and searching the file's fields first, or keeping only rows naming its artist,
// would answer with the file's own album. So a typed term that does not name the tags
// carries none. A typed term that names the artist and the album but not the song asks for
// that album, so it carries just those two; the album's edition may be left out or worded
// another way ("Deluxe" for "(Deluxe Edition)"). A year typed beside them asks for that
// year's edition over the tagged date, unless the tags themselves spell it ("Prince 1999"). Only a typed term: the query the app built can
// lag behind tags the user just corrected, and those corrected tags are exactly what the
// search needs.
export function searchHintsFor(
  track: TrackItem,
  cleanup: MatchCleanup = {},
  typedTerm?: string,
): SearchHints {
  const hints = {
    ...searchHintsOf(track.meta),
    title: matchTargetOf(track, cleanup).title || track.meta.title,
  }
  if (typedTerm === undefined) return hints
  const words = new Set(foldText(typedTerm).split(' '))
  const names = (field: string | undefined): boolean =>
    foldText(field ?? '')
      .split(' ')
      .every((w) => w === '' || words.has(w))
  const tagWords = new Set(
    foldText(`${hints.artist ?? ''} ${hints.title ?? ''} ${hints.album ?? ''}`).split(' '),
  )
  const typedYear = [...words].find((w) => /^(19|20)\d{2}$/.test(w) && !tagWords.has(w))
  const year = typedYear ?? hints.year
  if (names(hints.artist) && names(hints.title)) return { ...hints, year }
  const pinned = hints.artist?.trim() && hints.album?.trim()
  if (pinned && names(hints.artist) && names(bareAlbumTitle(hints.album ?? ''))) {
    return { artist: hints.artist, album: hints.album, year, albumTyped: true }
  }
  return typedYear ? { year: typedYear } : {}
}

// What the sweep reads off a track to score release candidates against it.
export function matchTargetOf(track: TrackItem, cleanup: MatchCleanup = {}): TrackMatchTarget {
  // The user's junk phrases go first: a rip stamp can sit inside the Naming pattern's
  // dressing ("(A2) Song rip crew (1998)"), where it would keep the pattern's suffix
  // from lining up and sink the undressing below.
  const stripped = stripIgnoredWords(track.meta.title, cleanup.ignoreWords ?? [])
  // Undress the configured Naming pattern next: the app's own "(A2) Title (1998)"
  // format must never bury its re-match — and the track number the pattern wrapped is
  // recovered for the position signal when the file carries none of its own.
  const un = cleanup.titleFormat ? unformatTitle(cleanup.titleFormat, stripped) : undefined
  return {
    // Score against a cleaned title: a file whose title tag is really the whole (often
    // duplicated) file name would otherwise never reach the confidence bar.
    title: cleanMatchTitle(un?.title ?? stripped),
    durationSec: track.duration,
    trackNumber: track.meta.trackNumber || un?.fields.trackNumber,
    artist: track.meta.artist,
    catalogNumber: track.meta.catalogNumber,
    year: track.meta.year && yearFromDate(track.meta.year),
    discogsReleaseId: track.meta.discogsReleaseId,
  }
}

// The track patch that accepts a persisted 'review' suggestion: applies its stored release
// exactly like clicking the match in the editor (same buildReleaseMeta + keep-the-file's-cover
// policy the sweep uses), then clears the pending review state and guards the row from a
// re-probe. Returns undefined when there's nothing to accept, so the caller stays a no-op.
export function acceptReviewPatch(
  track: TrackItem,
  importFields?: readonly MetaTextKey[],
  genrePresets?: readonly string[],
  fullReleaseDate = false,
  replaceLowResCover = false,
  ignoredGenres?: readonly string[],
): Partial<TrackItem> | undefined {
  const rm = track.reviewMatch
  if (!rm) return undefined
  const patch = buildReleaseMeta(
    track.meta,
    rm.release,
    rm.track,
    keepCoverArg(track, replaceLowResCover),
    importFields,
    genrePresets,
    fullReleaseDate,
    track.appliedRelease,
    ignoredGenres,
  )
  return {
    meta: patch.meta,
    coverUrl: patch.coverUrl,
    coverPath: patch.coverPath,
    // Accepting is the DJ's pick, so a cover it brings is theirs: a library copy found later
    // leaves it alone, as it does a release clicked in the editor.
    ...(patch.coverUrl !== track.coverUrl ? { coverPicked: true } : {}),
    appliedRelease: patch.appliedRelease,
    matched: true,
    autoMatched: true,
    matchProvider: rm.release.provider,
    matchReview: false,
    reviewMatch: undefined,
  }
}

// "Clear all" on one track, the editor's eraser and the ⌘K palette alike. Every field
// empty, the artwork off the preview and the next export, the rating and the file's own
// third-party tags wiped (metaCleared, foreignRemoved). It also drops every flag about the
// tags it empties: the match flags (the sweep's own included), a pending review, the
// hand-edit mark and the Discogs-proven owned verdict. Tags typed afterwards mark the
// track again (isHandEdit), so the sweep only refills it if the user types nothing.
export function clearedTrackPatch(track: TrackItem): Partial<TrackItem> {
  return {
    meta: emptyMetadata(),
    matched: false,
    autoMatched: false,
    matchReview: false,
    reviewMatch: undefined,
    matchProvider: undefined,
    inLibraryResolved: false,
    handEdited: undefined,
    coverRemoved: true,
    coverUrl: undefined,
    metaCleared: true,
    foreignRemoved: (track.foreignTags ?? []).map((t) => t.name),
  }
}

export async function acceptReviewOf(
  id: string,
  readFullTrack: (id: string) => Promise<TrackItem | undefined>,
  importFields?: readonly MetaTextKey[],
  genrePresets?: readonly string[],
  fullReleaseDate = false,
  replaceLowResCover = false,
  ignoredGenres?: readonly string[],
): Promise<{ patch: Partial<TrackItem>; provider: Release['provider'] } | undefined> {
  const track = await readFullTrack(id)
  if (!track?.reviewMatch || track.metaPartial) return undefined
  const patch = acceptReviewPatch(
    track,
    importFields,
    genrePresets,
    fullReleaseDate,
    replaceLowResCover,
    ignoredGenres,
  )
  return patch && { patch, provider: track.reviewMatch.release.provider }
}

// Whether opening a track's editor should write its confident match without waiting for
// the user to click the suggested tracklist row. The sweep already spares that click on
// visible rows (it applies 'high' straight off), so this only fires where the sweep didn't
// reach — a filter-hidden row, or a manual search that just surfaced a 'high' release.
// Gated on the auto-match setting: off means "no metadata without a deliberate click", so
// browsing with j/k never starts writing. Then held to the sweep's own terms: only 'high',
// only a track that isn't already matched (never overwrite a deliberate pick or the sweep's
// own write), never while a field is being edited (a landing match must not revert typed
// words), and never in multi-select where one release can't speak for the whole selection.
export function shouldAutoApplyMatch(o: {
  autoMatchOn: boolean
  tier: 'high' | 'review' | 'low' | undefined
  hasMatchedTrack: boolean
  alreadyMatched: boolean
  editing: boolean
  multi: boolean
}): boolean {
  return (
    o.autoMatchOn &&
    o.tier === 'high' &&
    o.hasMatchedTrack &&
    !o.alreadyMatched &&
    !o.editing &&
    !o.multi
  )
}

// How many search results to probe before giving up. Each probe loads a full
// release (one Discogs call), so this caps the calls one file can make — the editor
// browser's auto-probe and the sweep share it so manual and automatic matching agree.
export const MAX_AUTO_PROBE = 8

// How many releases in a probe load at once. The releases are independent reads, so loading
// them one after another wasted the whole round-trip per release — worst on Bandcamp, whose
// page loads run ~1.2 s each, so a no-match crawling all 8 took ~10 s a track. A batch of 4
// overlaps those round-trips (a no-match now costs ceil(8/4)=2 batches, not 8 serial loads)
// while staying narrow enough that a match near the front rarely loads more than one batch,
// and the shared rate-limiter bucket isn't flooded harder than the old two-tracks-at-once
// sweep already did.
const LOAD_CONCURRENCY = 4

export interface ProbeMatch {
  release: Release
  track: ReleaseTrack
  confidence: number
  // The probe's guarded verdict: confidenceTier demoted to 'review' when nothing beyond
  // the title corroborates the hit (corroboratedTier). Callers must act on this, never
  // re-derive a tier from the raw confidence — a demoted match still carries a confidence
  // above the high bar, and re-deriving would apply exactly what the guard flagged.
  tier: 'high' | 'review' | 'low'
  // The search-result row that produced this match. Carried back because a release is
  // identified by its provider+result row, not by Release.id alone (Bandcamp's parsed
  // release id can differ from the autocomplete id, and the row holds the page URL).
  result: SearchResult
  // Which title-independent evidence the guard saw, per signal — the "why" behind the
  // tier, carried out so the activity feed can explain the verdict.
  signals: MatchSignals
}

// One scored candidate the probe walked. Streamed out through `onProbe` so the activity
// feed can show what was considered and rejected, not just the winner.
export interface ProbedCandidate {
  result: SearchResult
  confidence: number
  tier: 'high' | 'review' | 'low'
}

// Walks search results in order, loading each release and scoring its tracklist
// against the target until one reaches the acceptance bar. The single probe loop
// behind both the sweep (accepts only 'high', safe to apply unattended) and the
// editor's auto-open (accepts 'review' too — it only highlights, never writes). A
// release that fails to load — or arrives structurally broken — is skipped, never
// thrown; `cancelled` lets a superseding search stop the walk between loads.
export async function probeReleases(
  results: SearchResult[],
  target: TrackMatchTarget,
  opts: {
    loadRelease: (result: SearchResult) => Promise<Release>
    accepts: (tier: 'high' | 'review' | 'low') => boolean
    // A floor on the raw confidence, on top of the tier check. Used to hold an uncurated
    // source (Bandcamp) to a stricter bar than the curated one before applying unattended.
    minConfidence?: number
    // When set, the best 'review'-tier match seen while hunting for an accepted one is
    // returned as a fallback if nothing clears `accepts` — so the sweep can flag a
    // plausible-but-uncertain suggestion for the user without a second pass of release loads.
    // A predicate narrows which candidates may be suggested; a 'high' one held back by
    // `minConfidence` is then suggestable too, returned as 'review' so it is never applied.
    collectReview?: boolean | ((candidate: ProbeMatch) => boolean)
    maxProbe?: number
    cancelled?: () => boolean
    // Called once per scored candidate, accepted or not — the raw trail behind the
    // verdict, surfaced in the activity feed.
    onProbe?: (candidate: ProbedCandidate) => void
  },
): Promise<ProbeMatch | undefined> {
  // Loads and scores one candidate against the target. Returns null for a load failure or a
  // structurally broken release (skipped, never thrown) so one bad row never sinks the probe.
  const scoreCandidate = async (result: SearchResult): Promise<ProbeMatch | null> => {
    let rel: Release
    let m: ReturnType<typeof bestMatch>
    try {
      rel = readLabelPage(await opts.loadRelease(result), target.artist)
      m = bestMatch(rel.tracklist, target)
    } catch {
      return null
    }
    if (!m) return null
    // A file's catalog number matching one of the release's pressings is the strongest
    // evidence it names this exact release, so it lifts the confidence — enough to carry a
    // review-tier hit over the high bar and apply it unattended. The boosted score drives
    // every downstream decision (the accept bar, the fallback floor, the review fallback).
    const catalogMatched = catalogNumberMatches(target.catalogNumber, rel)
    const confidence = catalogMatched ? boostForCatalogMatch(m.confidence) : m.confidence
    const tier = corroboratedTier(confidence, target, rel, m.track, catalogMatched)
    const signals = matchSignals(target, rel, m.track, catalogMatched)
    return { release: rel, track: m.track, confidence, tier, result, signals }
  }

  const ranked = preRankResults(results, target).slice(0, opts.maxProbe ?? MAX_AUTO_PROBE)
  let review: ProbeMatch | undefined
  // Walk the ranked candidates a batch at a time, loading the batch's releases at once. The
  // ranking still decides the answer — batches run front to back and each batch's results are
  // read in rank order — so this returns exactly the match the old serial walk did; the only
  // change is that a batch's loads overlap. Once a batch yields an accepted match no further
  // batch starts, so a hit near the front still costs only the batch it's in.
  for (let start = 0; start < ranked.length; start += LOAD_CONCURRENCY) {
    if (opts.cancelled?.()) return undefined
    const batch = ranked.slice(start, start + LOAD_CONCURRENCY)
    const scored = await Promise.all(batch.map(scoreCandidate))
    if (opts.cancelled?.()) return undefined
    for (let i = 0; i < scored.length; i++) {
      const candidate = scored[i]
      if (!candidate) continue
      opts.onProbe?.({ result: batch[i], confidence: candidate.confidence, tier: candidate.tier })
      // The first accepted candidate in rank order wins — same as the serial walk returning on
      // its first accept. Later candidates in this batch already loaded, but none can outrank
      // an earlier accepted one, so they are only mined for a review fallback below.
      if (candidate.confidence >= (opts.minConfidence ?? 0) && opts.accepts(candidate.tier)) {
        return candidate
      }
      // Remember the strongest review-tier hit in case nothing clears the bar — rank order
      // isn't confidence order, so the best review can sit behind a weaker one.
      const suggestable =
        typeof opts.collectReview === 'function'
          ? candidate.tier !== 'low' && opts.collectReview(candidate)
          : opts.collectReview && candidate.tier === 'review'
      if (suggestable && (!review || candidate.confidence > review.confidence)) {
        review = { ...candidate, tier: 'review' }
      }
    }
  }
  return opts.collectReview ? review : undefined
}

// A remembered 'high' verdict from an uncurated source holds the release as it was read when
// it was saved, possibly before the label-page reading and the artist-contradiction rule
// existed. Reading it again the way a fresh probe would keeps the stored verdicts without a
// new cache namespace: still 'high' returns the re-read release and track, so what's written
// is the corrected reading; anything else returns undefined and the file is probed again.
export function rereadRemembered(m: ProbeMatch, target: TrackMatchTarget): ProbeMatch | undefined {
  if (m.release.provider === 'discogs' || m.tier !== 'high') return m
  const release = readLabelPage(m.release, target.artist)
  const track =
    release.tracklist.find((t) => t.position === m.track.position) ??
    release.tracklist.find((t) => t.title === m.track.title)
  if (!track) return undefined
  const catalogMatched = catalogNumberMatches(target.catalogNumber, release)
  if (corroboratedTier(m.confidence, target, release, track, catalogMatched) !== 'high') {
    return undefined
  }
  const signals = matchSignals(target, release, track, catalogMatched)
  return { ...m, release, track, signals }
}

// The slice of the IPC surface auto-matching needs, narrowed so the sweep is
// testable with a stub instead of the whole window.api.
export interface SearchApi {
  search: (query: string, provider: SearchProviderId) => Promise<SearchResult[]>
  getRelease: (result: SearchResult) => Promise<Release>
  // Sources to try, in order; omitted means Discogs only. Discogs is always tried first
  // (autoMatchRelease enforces it) as the curated source; the rest are a fallback.
  providers?: SearchProviderId[]
}

type AutoMatch = ProbeMatch

// Tries the file's own stored release before any text search: loads it directly by id,
// scores its tracklist the same way a probed search result would, and accepts anything
// 'high' or 'review'. The tier comes from the raw confidence, NOT the corroboration
// guard: that guard keeps a title-only TEXT-SEARCH hit from writing another act's tags,
// but a stored id carries no such risk — the id itself names the disc (a previous match
// or the user's own hand), so the only question left is which track on it is this file.
// Demoting here stalled every no-durations vinyl as a review suggestion the sweep never
// revisits. Returns undefined on any failure (release deleted, load error, no acceptable
// track), letting the caller fall back to a text search exactly as if there were no id.
async function matchStoredRelease(
  discogsReleaseId: string,
  target: TrackMatchTarget,
  api: SearchApi,
  onProbe?: (candidate: ProbedCandidate) => void,
): Promise<AutoMatch | undefined> {
  const result: SearchResult = { provider: 'discogs', id: Number(discogsReleaseId), title: '' }
  let rel: Release
  let m: ReturnType<typeof bestMatch>
  try {
    rel = await api.getRelease(result)
    m = bestMatch(rel.tracklist, target)
  } catch {
    return undefined
  }
  if (!m) return undefined
  const catalogMatched = catalogNumberMatches(target.catalogNumber, rel)
  const confidence = catalogMatched ? boostForCatalogMatch(m.confidence) : m.confidence
  const tier = confidenceTier(confidence)
  const signals = matchSignals(target, rel, m.track, catalogMatched)
  onProbe?.({ result, confidence, tier })
  if (tier === 'low') return undefined
  return { release: rel, track: m.track, confidence, tier, result, signals }
}

// A non-Discogs source must clear a higher confidence floor than Discogs' 'high' before
// auto-applying: Bandcamp's catalog is uncurated (bootlegs, re-uploads, DJ sets that carry
// the track's name), so a borderline-'high' title hit there is far likelier to be wrong.
const FALLBACK_MIN_CONFIDENCE = 0.92

// Discogs is the curated source, so it leads regardless of the stored order; the rest
// follow as fallbacks.
function discogsFirst(providers: SearchProviderId[]): SearchProviderId[] {
  return providers.includes('discogs')
    ? ['discogs', ...providers.filter((p) => p !== 'discogs')]
    : providers
}

// Headless counterpart to the editor's auto-probe: searches each configured source for the
// file and returns the first release whose best tracklist entry clears the bar — the point
// at which a match is safe to apply unattended. Discogs goes first at its 'high' bar; if it
// finds nothing, a fallback source (Bandcamp) is tried, but only for files that carry a
// duration (the signal that corroborates an uncurated hit) and at a stricter floor. A
// failing search skips to the next source rather than aborting, so one bad row never sinks
// the crate.
export async function autoMatchRelease(
  query: string,
  target: TrackMatchTarget,
  api: SearchApi,
  maxProbe = MAX_AUTO_PROBE,
  onProbe?: (candidate: ProbedCandidate) => void,
): Promise<AutoMatch | undefined> {
  if (!query.trim() || !target.title.trim()) return undefined
  // A review-tier suggestion held while other options are still tried: a high match
  // anywhere outranks it, so it's only returned once nothing scores high.
  let review: AutoMatch | undefined
  // A file already carrying a Discogs release id gets that exact release re-loaded, and if
  // it holds a plausible track for this file, that's the answer — the id names the disc, so
  // no title search or fallback source runs at all (searching anyway would surface other
  // pressings next to a release we already know). A 'high' applies unattended and a 'review'
  // comes back for a glance, same tiers as ever; only a dead end (release gone, no acceptable
  // track on it) falls through to the normal search below.
  if (target.discogsReleaseId) {
    const stored = await matchStoredRelease(target.discogsReleaseId, target, api, onProbe)
    if (stored) return stored
  }
  for (const provider of discogsFirst(api.providers ?? ['discogs'])) {
    // No duration to cross-check against → don't trust an uncurated catalog unattended.
    if (provider !== 'discogs' && target.durationSec === undefined) continue
    let results: SearchResult[]
    try {
      results = await api.search(query, provider)
    } catch {
      continue
    }
    const match = await probeReleases(results, target, {
      loadRelease: api.getRelease,
      accepts: (tier) => tier === 'high',
      minConfidence: provider === 'discogs' ? undefined : FALLBACK_MIN_CONFIDENCE,
      // An uncurated catalog's borderline title hit is noise unless the act agrees too:
      // "Javier Fig - U Got The Muv (Original Mix)" came back from Bandcamp at 84 %, the
      // right release, and was dropped because Bandcamp could neither apply nor suggest it.
      collectReview: provider === 'discogs' || ((m) => m.signals.artistAgrees),
      maxProbe,
      onProbe,
    })
    if (match) {
      if (match.tier === 'high') return match
      // A Discogs review suggestion: hold it, but keep trying the other sources for a high
      // match that would win outright.
      review ??= match
    }
  }
  return review
}

// The provider names are brand names, shown verbatim in every language.
const PROVIDER_NAME: Record<SearchProviderId, string> = {
  discogs: 'Discogs',
  bandcamp: 'Bandcamp',
  deezer: 'Deezer',
  beatport: 'Beatport',
  musicbrainz: 'MusicBrainz',
  itunes: 'Apple Music',
}

function pct(confidence: number): number {
  return Math.round(confidence * 100)
}

function mark(fired: boolean): string {
  return fired ? '✓' : '✗'
}

// Where the chosen release lives on the web, for the row's open-in-browser affordance —
// the same link the release-load activity entry carries (Discogs builds it from the id,
// Bandcamp's search row already holds its page URL).
function releasePageUrl(m: ProbeMatch): string | undefined {
  return m.release.provider === 'discogs'
    ? `https://www.discogs.com/release/${m.release.id}`
    : m.result.releaseUrl
}

// Turns one probe verdict into an activity-feed entry that explains itself: which release
// won (or was only suggested), the confidence, a ✓/✗ per corroboration signal, and every
// candidate the walk scored — the debug trail the user asked the panel to show. Scaffold
// words live in the i18n strings; the params are pure data (titles, numbers, marks), so a
// language switch retranslates the row like any main-process entry.
export function matchActivityReport(
  trackTitle: string,
  m: ProbeMatch | undefined,
  probes: ProbedCandidate[],
  ms: number,
): LocalActivityReport {
  const candidates = probes
    .map((p) => `${PROVIDER_NAME[p.result.provider]} · ${p.result.title} — ${pct(p.confidence)} %`)
    .join('\n')
  if (!m) {
    return {
      kind: 'match',
      labelKey: 'activity.autoMatchNone',
      labelParams: { track: trackTitle },
      ...(probes.length
        ? { detailKey: 'activity.autoMatchNoneDetail', detailParams: { candidates } }
        : { detailKey: 'activity.autoMatchNoCandidates' }),
      ms,
    }
  }
  const applied = m.tier === 'high'
  // A review verdict reads differently by cause: a raw-high score demoted by the guard
  // ("nothing beyond the title corroborates it") vs a score under the auto-apply bar.
  const demoted = !applied && confidenceTier(m.confidence) === 'high'
  return {
    kind: 'match',
    labelKey: applied ? 'activity.autoMatchApplied' : 'activity.autoMatchReview',
    labelParams: { track: trackTitle },
    // A suggestion from an uncurated source is held back by that source's own stricter bar,
    // whatever its score or its signals.
    detailKey: applied
      ? 'activity.autoMatchAppliedDetail'
      : m.release.provider !== 'discogs'
        ? 'activity.autoMatchReviewUncuratedDetail'
        : demoted
          ? 'activity.autoMatchReviewUncorroboratedDetail'
          : 'activity.autoMatchReviewLowDetail',
    detailParams: {
      release: m.result.title,
      track: [m.track.position, m.track.title].filter(Boolean).join('. '),
      confidence: pct(m.confidence),
      duration: mark(m.signals.durations),
      artist: mark(m.signals.artistAgrees),
      catno: mark(m.signals.catalogMatched),
      source: PROVIDER_NAME[m.release.provider],
      bar: pct(FALLBACK_MIN_CONFIDENCE),
      candidates,
    },
    ms,
    url: releasePageUrl(m),
  }
}

export type SuggestionContext = {
  match: ReturnType<typeof bestMatch>
  release: Release | null
  item: TrackItem
}

export type Suggestion = {
  matchTier: ReturnType<typeof corroboratedTier> | undefined
  matchedTrack: ReleaseTrack | undefined
  suggestedMeta: { title: string; artist: string } | undefined
}

export function suggestionOf({ match, release, item }: SuggestionContext): Suggestion {
  // The same guarded tier the sweep acts on (corroboratedTier), so the badge never reads
  // 'high' on a title-only hit the sweep would have flagged for review.
  const matchTier =
    match && release
      ? corroboratedTier(
          match.confidence,
          matchTargetOf(item),
          release,
          match.track,
          catalogNumberMatches(item.meta.catalogNumber, release),
        )
      : undefined
  // 'low' is too weak to trust, so it points at nothing — otherwise loading an
  // unrelated release still badges whichever mix shares an incidental word.
  const matchedTrack = matchTier && matchTier !== 'low' ? match?.track : undefined
  // The canonical artist/title of the confidently-suggested release. The file's own tag is
  // often messier than the spelling the user searched for, and the library is keyed by the
  // canonical name — so this bridges a tag the library can't recognise on its own. Only a
  // trusted match (matchedTrack already excludes 'low') feeds it, so an unrelated open
  // release can't manufacture a false "owned".
  const suggestedMeta =
    matchedTrack && release
      ? {
          title: matchedTrack.title,
          artist: joinArtists(matchedTrack.artists) || joinArtists(release.artists),
        }
      : undefined
  return { matchTier, matchedTrack, suggestedMeta }
}
