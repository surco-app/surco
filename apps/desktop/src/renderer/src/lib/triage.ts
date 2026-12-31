import { DEFAULT_CUE_GRID_TOLERANCE } from '../../../shared/cueGrid'
import { type GridCheck, needsGridFix } from '../../../shared/gridAudit'
import {
  ENHARMONIC,
  MAJOR_CAMELOT,
  MAJOR_NAMES,
  MINOR_CAMELOT,
  MINOR_NAMES,
} from '../../../shared/keyNames'
import { bpmText } from '../../../shared/metadata'
import type { PlaylistSource } from '../../../shared/types'
import type { RowFit } from '../hooks/useFitScores'
import type { TrackItem } from '../types'
import type { CopyVerdict } from './bestCopy'
import { foldText } from './normalizeText'
import {
  awaitsSignal,
  gradedExt,
  isLowResCover,
  isTranscode,
  qualityVerdict,
  type Verdict,
} from './quality'
import { flagsRow, worstOutcome } from './trackOutcomes'

// The per-track quality verdict surfaced as a row badge, so a whole dropped folder
// can be triaged at a glance instead of opening each track. 'unanalyzed' covers both
// "spectrum not measured yet" and "cutoff pass was inconclusive", and a blank spectrum whose
// loudness is not known — none has a verdict to show, and all leave the row blank. 'transcoded' is a fake-lossless: a
// lossy cut hidden in a lossless container — the editor's headline verdict, promoted
// to the row so the deception is spottable without opening the track.
// 'silent' is a file with no signal, which has nothing to judge and sits in no quality filter.
export type TrackQuality = Verdict | 'unanalyzed' | 'transcoded' | 'damaged' | 'silent'

export function trackQuality(track: Pick<TrackItem, 'inputPath' | 'spectrum'>): TrackQuality {
  const s = track.spectrum
  if (s?.damaged) return 'damaged'
  if (!s || s.cutoffHz === null) return 'unanalyzed'
  if (s.silent) return 'silent'
  if (awaitsSignal(s)) return 'unanalyzed'
  // Transcode outranks the plain 'bad' grade the same way it does in the editor: a codec
  // knee in a .flac/.wav/.aiff means the file lies about its format, which is the headline.
  // Needs the extension, so it reads inputPath — the spectrum alone can't tell the container.
  const ext = gradedExt(track.inputPath ?? '', s.codec)
  if (isTranscode(ext, s.cutoffHz, s.hasKnee, s.processed)) return 'transcoded'
  return qualityVerdict(s.cutoffHz, s.sampleRateHz, s.processed, s.hasKnee, ext)
}

// Whether a sweep still has something to read before this track can have a verdict: its
// spectrum, or the loudness that tells whether a blank one is of silence. A loudness that gave
// no result was read all the same.
export function needsAnalysis(track: Pick<TrackItem, 'spectrum'>): boolean {
  const s = track.spectrum
  return !s || (awaitsSignal(s) && !s.signalUnread)
}

// The list filter, split into independent dimensions so a DJ can stack one choice from
// each at once ("not in Apple Music" + "good" + "WAV" + "unconverted") instead of being
// forced to pick a single bucket. Each axis is nullable — null means "no constraint on
// this dimension" — and the active axes are ANDed together (see matchesFilter).
//
// Quality is the spectrum verdict: the suspect (likely fake-lossless) rips, the ones that
// passed as genuine lossless ('good'), the ones still without a verdict ('unanalyzed'), or
// the files that stop decoding before their stated length ('damaged').
export type QualityFilter = 'suspect' | 'good' | 'unanalyzed' | 'damaged'
// Conversion/provenance: still pending conversion (status !== 'done'), filled by
// auto-match, or matched from a specific catalog — a different dimension from the
// quality verdict, so its own axis. The per-provider buckets let a mixed-crate sweep
// be reviewed source by source: a Bandcamp match carries no Discogs id or catalog
// number, so those rows are the ones worth a separate eyeball. By the same argument
// 'matchReview' and 'failed' get their own buckets: they are the rows the user still has
// to ACT on — the sweep's unapplied suggestions and the conversions that errored — and
// the toolbar already counts both, a count that until now pointed nowhere. 'mismatch' is
// the batch line's "no cuadran": a conversion whose re-read found something wrong.
export type ConversionFilter =
  | 'unsaved'
  | 'mismatch'
  | 'unconverted'
  | 'failed'
  | 'skipped'
  | 'automatched'
  | 'matchReview'
  | 'matchedDiscogs'
  | 'matchedBandcamp'
// The Apple Music library buckets, gated on a known verdict (see matchesLibrary).
// 'betterThanLibrary' is the file in hand the measured comparison prefers over the copy
// the library already holds, asked of App through FilterFacts like 'badGrid'.
export type LibraryFilter = 'inLibrary' | 'notInLibrary' | 'betterThanLibrary'
// The same song loaded as two files (see lib/duplicates); a single-value axis so it
// stacks with the others like any dimension.
export type DuplicatesFilter = 'duplicates'
// The retouch buckets djotas asked for: tracks whose decoded wave shows work left to
// do — lead-in/run-out silence not yet staged for trimming, or true digital clipping.
// Both read the audioIssues facts the view merges from the shared waveform cache, so
// a track with no wave decoded yet belongs to neither (like 'unanalyzed'). 'noCues' is the
// marking left to do: a DJ library row whose cues came back empty. A loose file has no
// library to read cues from, so it never lands there.
// 'unanalysedRekordbox' and 'unanalysedEngine' are the rows that program has not analysed
// yet, read the way the row's own mark reads them (see unanalysedIn).
// 'outcomes' is the bar's "with warnings": the rows whose last conversion left a warning or a
// failure to tell.
// 'lostFiles' are the tracks of the open program whose file is gone. None is a row of the list,
// which only holds files: App shows them in its place (LostFilesList).
export type AttentionFilter =
  | 'silence'
  | 'clipping'
  | 'paddedBits'
  | 'upsampled'
  | 'noCues'
  | 'offGrid'
  | 'badGrid'
  | 'unanalysedRekordbox'
  | 'unanalysedEngine'
  | 'awaitingRekordbox'
  | 'outcomes'
  | 'lostFiles'
  | 'autoMarkProposed'
  | 'autoMarkMarked'
  | 'autoMarkNone'
  | 'autoMarkDiscarded'
  | 'autoMarkUnanalysed'
// The tag work matching a release fixes: no artwork, artwork too small for a CDJ screen
// (the editor's own low-res rule), no tempo, no key. A row still being read has no tags
// yet, so it belongs to none of them.
// 'missingRequired' is the Settings rule that keeps Convert all off a track, asked of App
// through FilterFacts like 'unsaved'.
export type TagsFilter = 'missingRequired' | 'noCover' | 'smallCover' | 'noBpm' | 'noKey'
// The tracks played long enough to count as heard, against the ones still to hear: the
// list worked through over several days, asked of App through FilterFacts like 'unsaved'.
export type ListenFilter = 'unplayed' | 'played'
// The tracks selected in the list, to look at on their own before converting them.
export type SelectionFilter = 'selected'
// The DJ's own rating: the unrated still to judge, or a floor of stars worth a set.
export type StarsFilter = 'noStars' | 'stars3' | 'stars4' | 'stars5'

export type AutoMarkKind = 'proposed' | 'marked' | 'none' | 'discarded' | 'unanalysed'

export const AUTO_MARK_FILTERS = {
  proposed: 'autoMarkProposed',
  marked: 'autoMarkMarked',
  none: 'autoMarkNone',
  discarded: 'autoMarkDiscarded',
  unanalysed: 'autoMarkUnanalysed',
} as const satisfies Record<AutoMarkKind, AttentionFilter>

export type AutoMarkAttention = (typeof AUTO_MARK_FILTERS)[AutoMarkKind]

// What the list knows about a row that the row itself does not carry: which fields
// Settings require, and the cue drafts the cue editor holds. App answers; the filter asks.
export interface FilterFacts {
  incomplete: (track: TrackItem) => boolean
  unsaved: (track: TrackItem) => boolean
  gridTolerance: number
  gridCheck: (track: TrackItem) => GridCheck | null | undefined
  // The DJ reviewed the grid this track holds and took it as it is.
  gridAccepted: (track: TrackItem) => boolean
  // How many ms before its music the track holds a cue, once that has been read.
  cueSilence: (track: TrackItem) => number | undefined
  libraryCopy: (track: TrackItem) => CopyVerdict | null | undefined
  played: (track: TrackItem) => boolean
  selected: (track: TrackItem) => boolean
  autoMark: (track: TrackItem) => AutoMarkKind | undefined
  awaiting: (track: TrackItem) => boolean
}

export const NO_FACTS: FilterFacts = {
  incomplete: () => false,
  unsaved: () => false,
  gridTolerance: DEFAULT_CUE_GRID_TOLERANCE,
  gridCheck: () => undefined,
  gridAccepted: () => false,
  cueSilence: () => undefined,
  libraryCopy: () => undefined,
  played: () => false,
  selected: () => false,
  autoMark: () => undefined,
  awaiting: () => false,
}

// One selection per dimension, all combined with AND. `format` is the source container
// ('WAV', 'FLAC'…, see formatBuckets / sourceFormat); like the rest, null means "any".
export interface FilterSelection {
  quality: QualityFilter | null
  conversion: ConversionFilter | null
  library: LibraryFilter | null
  duplicates: DuplicatesFilter | null
  attention: AttentionFilter | null
  tags: TagsFilter | null
  listen: ListenFilter | null
  selection: SelectionFilter | null
  stars: StarsFilter | null
  format: string | null
}

export const EMPTY_FILTER: FilterSelection = {
  quality: null,
  conversion: null,
  attention: null,
  tags: null,
  library: null,
  duplicates: null,
  listen: null,
  selection: null,
  stars: null,
  format: null,
}

export type FilterTab = PlaylistSource | null

export function attentionOffered(mode: AttentionFilter, tab: FilterTab): boolean {
  if (mode === 'unanalysedRekordbox') return tab === 'rekordbox'
  if (mode === 'unanalysedEngine') return tab === 'engine'
  if (mode === 'awaitingRekordbox') return tab === 'rekordbox'
  if (
    mode === 'noCues' ||
    mode === 'offGrid' ||
    mode === 'badGrid' ||
    mode === 'lostFiles' ||
    mode === 'autoMarkProposed' ||
    mode === 'autoMarkMarked' ||
    mode === 'autoMarkNone' ||
    mode === 'autoMarkDiscarded' ||
    mode === 'autoMarkUnanalysed'
  )
    return tab !== null && tab !== 'appleMusic'
  return true
}

export function libraryOffered(mode: LibraryFilter, tab: FilterTab): boolean {
  if (mode === 'betterThanLibrary') return tab === null
  return tab !== 'appleMusic'
}

// The source container read straight off the input path's extension, uppercased (FLAC,
// MP3, WAV, AIFF). The parsed fileName has already dropped its extension, so the row pill,
// the per-format filter and the format sort all derive it here to stay in lockstep.
export function sourceFormat(track: TrackItem): string | undefined {
  return /\.([^./]+)$/.exec(track.inputPath)?.[1]?.toUpperCase()
}

// 'suspect' is the triage bucket for everything flagged, so it spans the amber (warn) and
// both red verdicts — plain low-bitrate (bad) and enhancer-faked (processed) — so one
// choice isolates all the dubious rips.
function matchesQuality(track: TrackItem, filter: QualityFilter): boolean {
  const q = trackQuality(track)
  if (filter === 'suspect')
    return q === 'warn' || q === 'bad' || q === 'processed' || q === 'transcoded'
  return q === filter
}

// The flagged rips out of a given set, for the one-click "trash the fakes" action. Reuses
// the suspect filter so the deletion targets exactly the rows the suspect bucket shows —
// never a genuine-lossless or still-unmeasured track.
export function suspectTracks(tracks: TrackItem[]): TrackItem[] {
  return tracks.filter((t) => matchesQuality(t, 'suspect'))
}

// Narrower than 'unconverted' on purpose: that one means "not done", which covers every
// track never attempted. This one is only what was tried and broke: a conversion, the update
// of its library copy, the read of its tags, or the quality analysis.
function hasFailed(track: TrackItem): boolean {
  return (
    track.status === 'error' ||
    Boolean(track.metaReadFailed || track.analyzeFailed) ||
    worstOutcome(track.outcomes)?.tone === 'bad'
  )
}

function matchesConversion(
  track: TrackItem,
  filter: ConversionFilter,
  facts: FilterFacts,
): boolean {
  if (filter === 'unsaved') return facts.unsaved(track)
  if (filter === 'mismatch') return track.verification?.status === 'mismatch'
  if (filter === 'unconverted') return track.status !== 'done'
  if (filter === 'failed') return hasFailed(track)
  if (filter === 'skipped') return track.skipReason !== undefined
  if (filter === 'matchReview') return Boolean(track.matchReview)
  if (filter === 'matchedDiscogs') return track.matchProvider === 'discogs'
  if (filter === 'matchedBandcamp') return track.matchProvider === 'bandcamp'
  return Boolean(track.autoMatched)
}

// The library buckets are gated on a known verdict: a track whose library status hasn't
// been resolved yet (undefined) belongs to neither, so it never shows under both "owned"
// and "missing".
function matchesLibrary(track: TrackItem, filter: LibraryFilter, facts: FilterFacts): boolean {
  if (filter === 'betterThanLibrary') return isBetterThanLibrary(track, facts)
  return filter === 'inLibrary' ? track.inLibrary === true : track.inLibrary === false
}

function isBetterThanLibrary(track: TrackItem, facts: FilterFacts): boolean {
  return facts.libraryCopy(track)?.winner === 'a'
}

// True when a track satisfies every active axis. Each null axis is skipped, so an empty
// selection matches everything and adding a constraint only ever narrows the result.
export function matchesFilter(
  track: TrackItem,
  sel: FilterSelection,
  facts: FilterFacts = NO_FACTS,
): boolean {
  if (sel.quality && !matchesQuality(track, sel.quality)) return false
  if (sel.conversion && !matchesConversion(track, sel.conversion, facts)) return false
  if (sel.library && !matchesLibrary(track, sel.library, facts)) return false
  if (sel.duplicates && track.duplicate !== true) return false
  if (sel.attention === 'lostFiles') return false
  if (sel.attention === 'silence' && track.audioIssues?.silence !== true) return false
  if (sel.attention === 'clipping' && track.audioIssues?.clipping !== true) return false
  if (sel.attention === 'paddedBits' && !hasPaddedBits(track)) return false
  if (sel.attention === 'upsampled' && !isUpsampled(track)) return false
  if (sel.attention === 'noCues' && !hasNoCues(track)) return false
  if (sel.attention === 'offGrid' && !isOffGrid(track, facts)) return false
  if (sel.attention === 'badGrid' && !hasBadGrid(track, facts)) return false
  if (sel.attention === 'unanalysedRekordbox' && unanalysedIn(track) !== 'rekordbox') return false
  if (sel.attention === 'unanalysedEngine' && unanalysedIn(track) !== 'engine') return false
  if (sel.attention === 'awaitingRekordbox' && !facts.awaiting(track)) return false
  if (sel.attention === 'outcomes' && !flagsRow(track.outcomes)) return false
  if (sel.attention === 'autoMarkProposed' && facts.autoMark(track) !== 'proposed') return false
  if (sel.attention === 'autoMarkMarked' && facts.autoMark(track) !== 'marked') return false
  if (sel.attention === 'autoMarkNone' && facts.autoMark(track) !== 'none') return false
  if (sel.attention === 'autoMarkDiscarded' && facts.autoMark(track) !== 'discarded') return false
  if (sel.attention === 'autoMarkUnanalysed' && facts.autoMark(track) !== 'unanalysed') return false
  if (sel.tags && !matchesTags(track, sel.tags, facts)) return false
  if (sel.listen && facts.played(track) !== (sel.listen === 'played')) return false
  if (sel.selection && !facts.selected(track)) return false
  if (sel.stars && !matchesStars(track, sel.stars)) return false
  if (sel.format && sourceFormat(track) !== sel.format) return false
  return true
}

// Stars as a number, 0 for none. A row still being read has no rating yet, so it belongs
// to no stars bucket, the unrated one included.
function starsOf(track: TrackItem): number | null {
  if (track.loadingMeta) return null
  const stars = Number.parseInt(track.meta?.rating ?? '', 10)
  return Number.isFinite(stars) ? stars : 0
}

const STARS_FLOOR: Record<Exclude<StarsFilter, 'noStars'>, number> = {
  stars3: 3,
  stars4: 4,
  stars5: 5,
}

function matchesStars(track: TrackItem, filter: StarsFilter): boolean {
  const stars = starsOf(track)
  if (stars === null) return false
  return filter === 'noStars' ? stars === 0 : stars >= STARS_FLOOR[filter]
}

function hasPaddedBits(track: TrackItem): boolean {
  return track.spectrum?.bitsUsage === 'padded16'
}

function isUpsampled(track: TrackItem): boolean {
  return Boolean(track.spectrum?.upsampled || track.spectrum?.resolution === 'upsampled')
}

// Cues mal: a cue off the beat past the tolerance, on a beat that is not the 1 of its bar, or
// before the music starts.
function isOffGrid(track: TrackItem, facts: FilterFacts): boolean {
  const preview = track.sourcePreview
  const drift = preview?.gridDriftMs
  return (
    (drift !== undefined && drift > facts.gridTolerance) ||
    preview?.cueOffBar !== undefined ||
    (facts.cueSilence(track) ?? 0) > 0
  )
}

function hasBadGrid(track: TrackItem, facts: FilterFacts): boolean {
  const check = facts.gridCheck(track)
  // A file replaced in place keeps the fingerprint the DJ accepted, on an analysis of another
  // audio: what he accepted is not what the program holds now.
  const accepted = facts.gridAccepted(track) && check?.kind !== 'otherAudio'
  return Boolean(check && needsGridFix(check, facts.gridTolerance) && !accepted)
}

function hasNoCues(track: TrackItem): boolean {
  return track.sourcePreview?.cues.length === 0
}

function matchesTags(track: TrackItem, filter: TagsFilter, facts: FilterFacts): boolean {
  if (track.loadingMeta) return false
  if (filter === 'missingRequired') return facts.incomplete(track)
  // A light read leaves the file's art unread: until it is, the row is not known to lack one.
  if (filter === 'noCover')
    return !track.metaPartial && !track.coverUrl && !track.sourcePreview?.coverUrl
  if (filter === 'smallCover') {
    const original = Boolean(track.coverUrl) && track.coverUrl === track.embeddedCover
    const dims = track.embeddedCoverDims
    return original && dims !== undefined && isLowResCover(dims.w, dims.h)
  }
  if (filter === 'noBpm') return !track.meta?.bpm?.trim()
  return !track.meta?.key?.trim()
}

// The DJ program still to analyse this row. rekordbox ships no wave file for a track it has
// not analysed; Engine DJ says so in the row it reads. Traktor's rows carry neither.
export function unanalysedIn(track: TrackItem): 'rekordbox' | 'engine' | undefined {
  const { previewOf, sourcePreview } = track
  if (previewOf === 'rekordbox' && sourcePreview && !sourcePreview.analysisPath) return 'rekordbox'
  if (previewOf === 'engine' && sourcePreview?.unanalysed) return 'engine'
  return undefined
}

export function filterNarrows(sel: FilterSelection): boolean {
  return (Object.keys(EMPTY_FILTER) as (keyof FilterSelection)[]).some((axis) => sel[axis] !== null)
}

// Read off EMPTY_FILTER's keys rather than a hand-kept list, so an axis added to the
// selection can never be left out of the key and leave the last filter's rows pinned.
export function filterSessionKey(sel: FilterSelection): string {
  return (Object.keys(EMPTY_FILTER) as (keyof FilterSelection)[])
    .map((axis) => sel[axis] ?? '')
    .join('|')
}

// Filters the list, but keeps every row it has shown in place for the rest of the filter
// session: a row whose verdict flips while the user works the list (an accepted review
// suggestion, a background auto-match that lands it in the library, an analysis that
// finishes under 'unanalyzed', a conversion under 'unconverted') stays put instead of
// vanishing and sliding the next row under the pointer. `sticky` carries the shown IDs
// across renders and is extended in place with the rows matching now, so a row that newly
// qualifies still appears. The caller resets it (a fresh Set) when the filter changes,
// the deliberate "refresh" that recomputes membership from the live verdicts.
export function filterWithSticky(
  tracks: TrackItem[],
  sel: FilterSelection,
  sticky: Set<string>,
  facts: FilterFacts = NO_FACTS,
): TrackItem[] {
  for (const t of tracks) if (matchesFilter(t, sel, facts)) sticky.add(t.id)
  return tracks.filter((t) => sticky.has(t.id))
}

// The rows on screen that the live filter no longer matches: the ones filterWithSticky
// kept in place after their verdict flipped, dimmed so they read as already handled.
const NONE_OUTSIDE: ReadonlySet<string> = new Set()

export function outsideFilter(
  tracks: TrackItem[],
  sel: FilterSelection,
  facts: FilterFacts = NO_FACTS,
): ReadonlySet<string> {
  const outside = tracks.filter((t) => !matchesFilter(t, sel, facts))
  return outside.length ? new Set(outside.map((t) => t.id)) : NONE_OUTSIDE
}

// The fresh rows laid out in the order the list already shows, so a sort that would move
// a row under the user waits. Falls back to the fresh order whenever the set of rows
// changed (an import, a removal, a row the search no longer matches).
export function holdOrder<T extends { id: string | number }>(
  shown: T[],
  fresh: T[],
  keyOf: (t: T) => string = (t) => String(t.id),
): T[] {
  if (shown.length !== fresh.length) return fresh
  // A playlist that holds a track twice lists it in two rows under one key: each shown row
  // takes the next fresh row of its key, so a repeat only one side has still falls back.
  const byKey = new Map<string, T[]>()
  for (const t of fresh) {
    const key = keyOf(t)
    const rows = byKey.get(key)
    if (rows) rows.push(t)
    else byKey.set(key, [t])
  }
  const held: T[] = []
  const taken = new Map<string, number>()
  for (const t of shown) {
    const key = keyOf(t)
    const n = taken.get(key) ?? 0
    const live = byKey.get(key)?.[n]
    if (!live) return fresh
    taken.set(key, n + 1)
    held.push(live)
  }
  return held
}

// Free-text list search, applied on top of the quality filter. Matches what the user
// can actually see or recognise the track by: the frozen list label and the source file
// name (both available before tags are read), plus the core artist/title/album tags, so
// typing a name narrows a big crate. Case-insensitive substring; a blank query keeps all.
export function matchesSearch(track: TrackItem, query: string): boolean {
  return searchMatcher(query)(track)
}

// Each track's folded search fields, kept for as long as the track object is: the list's
// views keep their identity while a track is unchanged, so a keystroke folds the query and
// nothing else.
const foldedFields = new WeakMap<TrackItem, string[]>()

function searchFields(track: TrackItem): string[] {
  let fields = foldedFields.get(track)
  if (!fields) {
    fields = [
      track.listLabel,
      track.fileName,
      track.meta?.title,
      track.meta?.artist,
      track.meta?.album,
      track.meta?.genre,
      track.meta?.publisher,
    ]
      .filter((field): field is string => Boolean(field))
      .map(foldText)
    foldedFields.set(track, fields)
  }
  return fields
}

// The search as a filter predicate, with the query folded once for the whole list.
export function searchMatcher(query: string): (track: TrackItem) => boolean {
  // Fold both sides so an accent-free query ("cancion") finds an accented title
  // ("canción") — the same canonical key the Discogs scorer compares on.
  const q = foldText(query)
  if (!q) return () => true
  return (track) => searchFields(track).some((field) => field.includes(q))
}

// The list sort modes: the drop order ('import'), or by name, artist, length, source
// format (which groups a mixed crate by container), album order (disc, then track), tempo,
// key (around the Camelot wheel), year or quality verdict. 'fit' ranks the rows by their score
// against the reference deck's track; ascending reads best first, as rating does.
export type TrackSort =
  | 'import'
  | 'name'
  | 'artist'
  | 'genre'
  | 'album'
  | 'duration'
  | 'format'
  | 'trackNumber'
  | 'bpm'
  | 'key'
  | 'year'
  | 'quality'
  | 'rating'
  | 'dateAdded'
  | 'plays'
  | 'loudness'
  | 'fit'

// The sort direction. 'import' has none (it's the drop order), so the toggle is hidden
// there; every other mode flips between ascending and descending.
export type SortDir = 'asc' | 'desc'

const DESCENDING_FIRST: ReadonlySet<TrackSort> = new Set(['bpm', 'quality', 'loudness'])

// What you look for in these fields sits at the top of a descending list: the fastest, the
// best and the loudest. Stars, date added and plays keep their values negated in sortTracks,
// so their ascending list already starts with the best rated, the newest and the most played.
export function initialSortDir(sort: TrackSort): SortDir {
  return DESCENDING_FIRST.has(sort) ? 'desc' : 'asc'
}

// One shared collator instead of per-comparison localeCompare: the sort re-runs on
// every list-affecting render (each editor keystroke while a sort is active), and
// localeCompare re-creates the collation tables on every call.
const collator = new Intl.Collator()
// Track and disc numbers compare by value ("9" before "10"), and a "/12" total after the
// number never decides anything once the numbers differ.
const numericCollator = new Intl.Collator(undefined, { numeric: true })

// Compares two text keys, missing values last and direction-independent (see sortTracks).
// Only the present-vs-present comparison takes the sign, so empties never flip to the top.
function compareText(a: string | undefined, b: string | undefined, sign: number): number {
  const aa = a || ''
  const bb = b || ''
  if (!aa || !bb) return (aa ? 0 : 1) - (bb ? 0 : 1)
  return sign * collator.compare(aa, bb)
}

function compareRunningOrder(a: TrackItem, b: TrackItem, sign: number): number {
  if (!a.meta.trackNumber || !b.meta.trackNumber)
    return (a.meta.trackNumber ? 0 : 1) - (b.meta.trackNumber ? 0 : 1)
  return (
    sign *
    (numericCollator.compare(a.meta.discNumber ?? '', b.meta.discNumber ?? '') ||
      numericCollator.compare(a.meta.trackNumber, b.meta.trackNumber))
  )
}

const keyRanks = new Map<string, number>()
function rankKeys(names: string[], camelot: string[]): void {
  names.forEach((name, pitch) => {
    const [, position, ring] = camelot[pitch].match(/^(\d+)([AB])$/) ?? []
    const rank = Number(position) * 2 + (ring === 'B' ? 1 : 0)
    keyRanks.set(name.toLowerCase(), rank)
    keyRanks.set(camelot[pitch].toLowerCase(), rank)
    keyRanks.set(camelot[pitch].padStart(3, '0').toLowerCase(), rank)
    for (const spelling of ENHARMONIC[pitch] ?? []) {
      keyRanks.set((spelling + (name.endsWith('m') ? 'm' : '')).toLowerCase(), rank)
    }
  })
}
rankKeys(MAJOR_NAMES, MAJOR_CAMELOT)
rankKeys(MINOR_NAMES, MINOR_CAMELOT)

const QUALITY_SEVERITY: Partial<Record<TrackQuality, number>> = {
  damaged: 0,
  transcoded: 1,
  bad: 2,
  warn: 3,
  processed: 4,
  good: 5,
}

function numberOrNull(n: number): number | null {
  return Number.isFinite(n) ? n : null
}

export function bpmOf(track: TrackItem): number | null {
  return numberOrNull(Number.parseFloat(bpmText(track.meta?.bpm ?? ''))) || null
}

const NUMERIC_SORTS: Partial<Record<TrackSort, (track: TrackItem) => number | null>> = {
  bpm: bpmOf,
  year: (t) => numberOrNull(Number.parseInt(t.meta.year ?? '', 10)) || null,
  key: (t) => keyRanks.get((t.meta.key ?? '').trim().toLowerCase()) ?? null,
  quality: (t) => QUALITY_SEVERITY[trackQuality(t)] ?? null,
  loudness: (t) => t.lufs ?? null,
  // Negated so the ascending order reads best first, as a rating column does.
  rating: (t) => {
    const stars = starsOf(t)
    return stars ? -stars : null
  },
}

// Orders the (already filtered) list for display. 'import' returns the list untouched so the
// drop order survives verbatim; the rest sort a copy. Array.sort is stable, so equal rows
// keep their import order and toggling sorts never scrambles ties. Untagged artists,
// unprobed durations and extension-less paths sort to the end — and stay there in BOTH
// directions, since that missing data is noise to keep out of the way, not a value to flip
// to the top when the order reverses. So only the present-vs-present comparison takes the
// direction sign; the empty-last rule is applied direction-independently.
export function sortTracks(
  tracks: TrackItem[],
  sort: TrackSort,
  dir: SortDir = 'asc',
  addedOf?: ReadonlyMap<string, number>,
  fit?: ReadonlyMap<string, RowFit> | null,
  playsOf?: ReadonlyMap<string, number>,
): TrackItem[] {
  if (sort === 'import') return tracks
  if (sort === 'fit') {
    if (!fit) return tracks
    const sign = dir === 'desc' ? 1 : -1
    return tracks
      .map((track) => ({ track, value: fit.get(track.id)?.score ?? null }))
      .sort((a, b) => {
        if (a.value === null || b.value === null)
          return (a.value === null ? 1 : 0) - (b.value === null ? 1 : 0)
        return sign * (a.value - b.value)
      })
      .map((entry) => entry.track)
  }
  const sign = dir === 'desc' ? -1 : 1
  const playlistValues = sort === 'dateAdded' ? addedOf : sort === 'plays' ? playsOf : undefined
  const sortValue =
    sort === 'dateAdded' || sort === 'plays'
      ? (t: TrackItem) => {
          const value = playlistValues?.get(t.id)
          return value === undefined ? null : -value
        }
      : NUMERIC_SORTS[sort]
  if (sortValue) {
    return tracks
      .map((track) => ({ track, value: sortValue(track) }))
      .sort((a, b) => {
        if (a.value === null || b.value === null)
          return (a.value === null ? 1 : 0) - (b.value === null ? 1 : 0)
        return sign * (a.value - b.value)
      })
      .map((entry) => entry.track)
  }
  return [...tracks].sort((a, b) => {
    if (sort === 'name') return sign * collator.compare(a.listLabel, b.listLabel)
    if (sort === 'artist') return compareText(a.meta.artist, b.meta.artist, sign)
    if (sort === 'genre') return compareText(a.meta.genre, b.meta.genre, sign)
    if (sort === 'format') return compareText(sourceFormat(a), sourceFormat(b), sign)
    if (sort === 'album')
      return compareText(a.meta.album, b.meta.album, sign) || compareRunningOrder(a, b, 1)
    if (sort === 'trackNumber') return compareRunningOrder(a, b, sign)
    if (a.duration == null || b.duration == null)
      return (a.duration == null ? 1 : 0) - (b.duration == null ? 1 : 0)
    return sign * (a.duration - b.duration)
  })
}

// Tallies for the filter chips, so the bar can show "5 suspect" without the caller
// walking the list per chip. 'unconverted' overlaps the quality buckets (it's a
// different dimension), so it's counted independently rather than as an else-branch.
export function qualityCounts(
  tracks: TrackItem[],
  facts: FilterFacts = NO_FACTS,
): {
  suspect: number
  good: number
  unanalyzed: number
  damaged: number
  unconverted: number
  failed: number
  skipped: number
  automatched: number
  matchReview: number
  matchedDiscogs: number
  matchedBandcamp: number
  inLibrary: number
  notInLibrary: number
  betterThanLibrary: number
  duplicates: number
  silence: number
  clipping: number
  paddedBits: number
  upsampled: number
  noCues: number
  offGrid: number
  badGrid: number
  unanalysedRekordbox: number
  unanalysedEngine: number
  awaitingRekordbox: number
  outcomes: number
  autoMarkProposed: number
  autoMarkMarked: number
  autoMarkNone: number
  autoMarkDiscarded: number
  autoMarkUnanalysed: number
  noCover: number
  smallCover: number
  noBpm: number
  noKey: number
  missingRequired: number
  unsaved: number
  mismatch: number
  unplayed: number
  played: number
  noStars: number
  stars3: number
  stars4: number
  stars5: number
} {
  let suspect = 0
  let good = 0
  let unanalyzed = 0
  let damaged = 0
  let unconverted = 0
  let failed = 0
  let skipped = 0
  let automatched = 0
  let matchReview = 0
  let matchedDiscogs = 0
  let matchedBandcamp = 0
  let inLibrary = 0
  let notInLibrary = 0
  let betterThanLibrary = 0
  let duplicates = 0
  let silence = 0
  let clipping = 0
  let paddedBits = 0
  let upsampled = 0
  let noCues = 0
  let offGrid = 0
  let badGrid = 0
  let unanalysedRekordbox = 0
  let unanalysedEngine = 0
  let awaitingRekordbox = 0
  let outcomes = 0
  let autoMarkProposed = 0
  let autoMarkMarked = 0
  let autoMarkNone = 0
  let autoMarkDiscarded = 0
  let autoMarkUnanalysed = 0
  let noCover = 0
  let smallCover = 0
  let noBpm = 0
  let noKey = 0
  let missingRequired = 0
  let unsaved = 0
  let mismatch = 0
  let played = 0
  let noStars = 0
  let stars3 = 0
  let stars4 = 0
  let stars5 = 0
  for (const t of tracks) {
    if (matchesStars(t, 'noStars')) noStars += 1
    if (matchesStars(t, 'stars3')) stars3 += 1
    if (matchesStars(t, 'stars4')) stars4 += 1
    if (matchesStars(t, 'stars5')) stars5 += 1
    if (facts.played(t)) played += 1
    const q = trackQuality(t)
    if (q === 'warn' || q === 'bad' || q === 'processed' || q === 'transcoded') suspect += 1
    else if (q === 'good') good += 1
    else if (q === 'unanalyzed') unanalyzed += 1
    else if (q === 'damaged') damaged += 1
    if (t.status !== 'done') unconverted += 1
    if (hasFailed(t)) failed += 1
    if (t.skipReason !== undefined) skipped += 1
    if (t.autoMatched) automatched += 1
    if (t.matchReview) matchReview += 1
    if (t.matchProvider === 'discogs') matchedDiscogs += 1
    else if (t.matchProvider === 'bandcamp') matchedBandcamp += 1
    if (t.inLibrary === true) inLibrary += 1
    else if (t.inLibrary === false) notInLibrary += 1
    if (isBetterThanLibrary(t, facts)) betterThanLibrary += 1
    if (t.duplicate) duplicates += 1
    if (t.audioIssues?.silence) silence += 1
    if (t.audioIssues?.clipping) clipping += 1
    if (hasPaddedBits(t)) paddedBits += 1
    if (isUpsampled(t)) upsampled += 1
    if (hasNoCues(t)) noCues += 1
    if (isOffGrid(t, facts)) offGrid += 1
    if (hasBadGrid(t, facts)) badGrid += 1
    const waitingOn = unanalysedIn(t)
    if (waitingOn === 'rekordbox') unanalysedRekordbox += 1
    else if (waitingOn === 'engine') unanalysedEngine += 1
    if (facts.awaiting(t)) awaitingRekordbox += 1
    if (flagsRow(t.outcomes)) outcomes += 1
    const autoMark = facts.autoMark(t)
    if (autoMark === 'proposed') autoMarkProposed += 1
    else if (autoMark === 'marked') autoMarkMarked += 1
    else if (autoMark === 'none') autoMarkNone += 1
    else if (autoMark === 'discarded') autoMarkDiscarded += 1
    else if (autoMark === 'unanalysed') autoMarkUnanalysed += 1
    if (matchesTags(t, 'noCover', facts)) noCover += 1
    if (matchesTags(t, 'smallCover', facts)) smallCover += 1
    if (matchesTags(t, 'noBpm', facts)) noBpm += 1
    if (matchesTags(t, 'noKey', facts)) noKey += 1
    if (matchesTags(t, 'missingRequired', facts)) missingRequired += 1
    if (facts.unsaved(t)) unsaved += 1
    if (t.verification?.status === 'mismatch') mismatch += 1
  }
  return {
    suspect,
    good,
    unanalyzed,
    damaged,
    unconverted,
    failed,
    skipped,
    automatched,
    matchReview,
    matchedDiscogs,
    matchedBandcamp,
    inLibrary,
    notInLibrary,
    betterThanLibrary,
    duplicates,
    silence,
    clipping,
    paddedBits,
    upsampled,
    noCues,
    offGrid,
    badGrid,
    unanalysedRekordbox,
    unanalysedEngine,
    awaitingRekordbox,
    outcomes,
    autoMarkProposed,
    autoMarkMarked,
    autoMarkNone,
    autoMarkDiscarded,
    autoMarkUnanalysed,
    noCover,
    smallCover,
    noBpm,
    noKey,
    missingRequired,
    unsaved,
    mismatch,
    unplayed: tracks.length - played,
    played,
    noStars,
    stars3,
    stars4,
    stars5,
  }
}

type Tally = ReturnType<typeof qualityCounts>

const TALLY_AXIS: Record<keyof Tally, keyof FilterSelection> = {
  suspect: 'quality',
  good: 'quality',
  unanalyzed: 'quality',
  damaged: 'quality',
  unconverted: 'conversion',
  failed: 'conversion',
  skipped: 'conversion',
  automatched: 'conversion',
  matchReview: 'conversion',
  matchedDiscogs: 'conversion',
  matchedBandcamp: 'conversion',
  unsaved: 'conversion',
  mismatch: 'conversion',
  inLibrary: 'library',
  notInLibrary: 'library',
  betterThanLibrary: 'library',
  duplicates: 'duplicates',
  silence: 'attention',
  clipping: 'attention',
  paddedBits: 'attention',
  upsampled: 'attention',
  noCues: 'attention',
  offGrid: 'attention',
  badGrid: 'attention',
  unanalysedRekordbox: 'attention',
  unanalysedEngine: 'attention',
  awaitingRekordbox: 'attention',
  outcomes: 'attention',
  autoMarkProposed: 'attention',
  autoMarkMarked: 'attention',
  autoMarkNone: 'attention',
  autoMarkDiscarded: 'attention',
  autoMarkUnanalysed: 'attention',
  noCover: 'tags',
  smallCover: 'tags',
  noBpm: 'tags',
  noKey: 'tags',
  missingRequired: 'tags',
  unplayed: 'listen',
  played: 'listen',
  noStars: 'stars',
  stars3: 'stars',
  stars4: 'stars',
  stars5: 'stars',
}

// `whole` is qualityCounts(tracks, facts) when the caller already has it: a section no
// other filter narrows is counted over the whole crate, and walking 8,000 rows again for
// it was most of a render while a big list landed.
export function facetCounts(
  tracks: TrackItem[],
  sel: FilterSelection,
  facts: FilterFacts = NO_FACTS,
  whole?: Tally,
): { tally: Tally; formats: Record<string, number> } {
  const subsets = new Map<string, TrackItem[]>([[filterSessionKey(EMPTY_FILTER), tracks]])
  const within = (axis: keyof FilterSelection): TrackItem[] => {
    const others = { ...sel, [axis]: null }
    const key = filterSessionKey(others)
    let subset = subsets.get(key)
    if (!subset) {
      subset = tracks.filter((t) => matchesFilter(t, others, facts))
      subsets.set(key, subset)
    }
    return subset
  }
  const counted = new Map<TrackItem[], Tally>(whole ? [[tracks, whole]] : [])
  const countsOf = (subset: TrackItem[]): Tally => {
    let counts = counted.get(subset)
    if (!counts) {
      counts = qualityCounts(subset, facts)
      counted.set(subset, counts)
    }
    return counts
  }
  const tally = { ...countsOf(within('quality')) }
  for (const key of Object.keys(TALLY_AXIS) as (keyof Tally)[])
    tally[key] = countsOf(within(TALLY_AXIS[key]))[key]
  const formats: Record<string, number> = {}
  for (const t of within('format')) {
    const fmt = sourceFormat(t)
    if (fmt) formats[fmt] = (formats[fmt] ?? 0) + 1
  }
  return { tally, formats }
}

// The distinct source formats present, each with its count, for the per-format filter
// chips. Returns nothing for a single-format crate (or an empty list): one format needs
// no filter, so the menu only grows the extra buckets once the crate is actually mixed.
// Sorted by format so the chips keep a stable order across re-imports.
export function formatBuckets(tracks: TrackItem[]): { format: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const t of tracks) {
    const fmt = sourceFormat(t)
    if (fmt) counts.set(fmt, (counts.get(fmt) ?? 0) + 1)
  }
  if (counts.size < 2) return []
  return [...counts.entries()]
    .map(([format, count]) => ({ format, count }))
    .sort((a, b) => collator.compare(a.format, b.format))
}
