import type { TFunction } from 'i18next'
import { type AudioProcessing, processesAudio } from '../../../shared/audioProcessing'
import {
  batchKeepMp3,
  formatMatchesInput,
  hasFormatEquivalent,
  resolveJobFormat,
} from '../../../shared/format'
import { OUTPUT_FORMATS } from '../../../shared/outputFormats'
import { isLibraryTrack } from '../../../shared/trackOrigin'
import type {
  CustomField,
  FormatSetting,
  OutputFormat,
  PlaylistSource,
  TrackMetadata,
} from '../../../shared/types'
import type { TrackItem } from '../types'
import type { AppleMusicIndex } from './appleMusicLibrary'
import {
  type Destination,
  isLibraryRow,
  LIBRARY_DESTINATIONS,
  looseFacets,
  plannedWrite,
} from './destination'
import { isDialStale, isStale, onlyUnmeasured } from './dirty'
import { missingRequired, missingRequiredOf } from './fields'
import { missingSummary } from './missingSummary'
import { selectionReplaceMode } from './replaceSelection'
import { flagsRow, worstOutcome } from './trackOutcomes'

// A track is convertible when it has not been processed yet (idle), a previous attempt
// failed (error), or it was edited after converting (stale — the file no longer matches the
// editor, e.g. a year filled in across the selection after a Discogs apply). A done track
// still in sync, or one mid-process, is skipped so "Convert all" never re-runs duplicate work.
function isConvertible(track: TrackItem): boolean {
  return track.status === 'idle' || track.status === 'error' || isStale(track) || isDialStale(track)
}

// Whether a batch may take the track at all: a convertible state, or any settled state
// when the run is a deliberate "convert again" over done tracks — the done menu's
// re-export ran the plain gate and converted nothing (06/11).
function inScope(track: TrackItem, again: boolean): boolean {
  return again ? track.status !== 'processing' : isConvertible(track)
}

// The tracks a run considers. One left pending by a loudness no try could measure stays out of a
// run over several, but asking for it alone, or to convert again, still tries.
function candidates(tracks: TrackItem[], again: boolean): TrackItem[] {
  return again || tracks.length === 1 ? tracks : tracks.filter((t) => !onlyUnmeasured(t))
}

// Whether a single track can be converted right now: a convertible state plus every required
// field filled. The same gate the convert button enforces, so the keyboard shortcut and
// command palette can't bypass it and trigger a process that only fails on missing tags.
export function canProcessTrack(
  track: TrackItem,
  requiredFields: string[],
  customFields: readonly CustomField[] = [],
  again = false,
): boolean {
  return (
    inScope(track, again) && missingRequiredOf(track, requiredFields, customFields).length === 0
  )
}

// The tracks "Convert all"/"Convert (N)" will actually process: convertible by state and
// with every required field filled. Gating on completeness here (not only status) keeps the
// count and the toolbar button's enabled state honest — it no longer offers a convert that
// would only error per track — matching the single-track button's gate. Incomplete tracks
// are left out (still flagged in the list), never attempted.
export function eligibleForBatch(
  tracks: TrackItem[],
  requiredFields: string[],
  customFields: readonly CustomField[] = [],
  again = false,
): string[] {
  return candidates(tracks, again)
    .filter((t) => canProcessTrack(t, requiredFields, customFields, again))
    .map((t) => t.id)
}

export function leftOutForMissing(
  tracks: TrackItem[],
  requiredFields: string[],
  customFields: readonly CustomField[] = [],
  again = false,
): { count: number; fields: string[]; apart?: boolean } {
  const missing = new Set<string>()
  const perTrack: number[] = []
  for (const track of candidates(tracks, again)) {
    if (!inScope(track, again)) continue
    // Its tags are still on their way: a field nobody has read yet is not a missing one.
    if (track.loadingMeta) continue
    const fields = missingRequiredOf(track, requiredFields, customFields)
    if (fields.length === 0) continue
    perTrack.push(fields.length)
    for (const field of fields) missing.add(field)
  }
  const apart = perTrack.some((n) => n < missing.size)
  return {
    count: perTrack.length,
    fields: requiredFields.filter((f) => missing.has(f)),
    ...(apart && { apart }),
  }
}

// What Convert does with a set of tracks, answered once for every entry point: the header
// button, the editor footer, ⌘⇧↵ / ⌘⏎ and the palette all read this, so no two of them can
// disagree over one selection (the header converted 10 of 12 while the footer refused
// all 12, 06/11). `ready` is what a click converts; the rest says why the others stay out.
// A selection that mixes replacing a library copy with adding has no honest subset, so it
// holds everything back; a single track is never mixed.
export type ConvertGate = {
  ready: TrackItem[]
  missing: { count: number; fields: string[]; apart?: boolean }
  mixed: boolean
}

export function convertGate(
  tracks: TrackItem[],
  requiredFields: string[],
  customFields: readonly CustomField[] = [],
  libraryIndex: AppleMusicIndex | null = null,
  again = false,
): ConvertGate {
  // Only loose tracks replace a library copy or are added: a library track is updated where it
  // is, and matching it by title to another entry (a song Music holds twice) held it back.
  const loose = tracks.filter((t) => !isLibraryRow(t))
  const mixed = loose.length > 1 && selectionReplaceMode(libraryIndex, loose) === 'mixed'
  return {
    ready: mixed
      ? []
      : candidates(tracks, again).filter((t) =>
          canProcessTrack(t, requiredFields, customFields, again),
        ),
    missing: leftOutForMissing(tracks, requiredFields, customFields, again),
    mixed,
  }
}

// The words for what the gate keeps out, shared by the header's note and the editor's
// batch plan so the two never describe one selection differently. The missing fields read
// as a list in the UI language ("Title and Artist"), not as a bare comma run, with the verb
// agreeing with how many fields are missing. When the tracks left out do not all lack every
// field named, the fields read as alternatives ("Title or Artist") with a single field's verb.
export function leftOutNote(
  gate: Omit<ConvertGate, 'ready'>,
  tr: TFunction,
  language: string,
): string | null {
  if (gate.mixed) return tr('editor.mixedReplaceSelection')
  if (gate.missing.count === 0) return null
  return tr(
    gate.missing.fields.length > 1 && !gate.missing.apart
      ? 'header.leftOutMissingSeveral'
      : 'header.leftOutMissing',
    {
      count: gate.missing.count,
      fields: new Intl.ListFormat(language, {
        type: gate.missing.apart ? 'disjunction' : 'conjunction',
      }).format(gate.missing.fields.map((key) => tr(`fields.${key}`))),
    },
  )
}

// The outcome of converting one track: it wrote a file, the user skipped it past a
// file conflict, or it errored. Skips are neither success nor failure, so they're
// counted on their own rather than folded into the failure tally.
export type BatchOutcome = 'converted' | 'skipped' | 'failed'

// The playlist a run began in.
export interface BatchList {
  source: PlaylistSource
  playlist: { id: string; name: string; folders: string[] }
}

// What a count of the run leads to. One with a warning is among the converted, or among the
// skipped when a cancelled job left something to mend.
export type LeftOutcome = 'skipped' | 'warned' | 'failed'

// A track the run could not convert, left as it was or converted with a warning, with the
// reason its row gives.
export interface BatchLeftOut {
  id: string
  outcome: LeftOutcome
  name: string
  reason?: string
  // It was off the list when the run ended, so no row tells of it.
  gone?: true
}

export interface BatchSummary {
  converted: number
  skipped: number
  warned: number
  failed: number
  // The rows behind these counts, which follow them wherever the DJ goes. Named here, as one
  // may leave the list before anybody asks.
  leftOut: BatchLeftOut[]
  // Converted with nothing to warn about, but with a note its row does not show.
  noted?: { name: string; reason: string }[]
  // The rows it converted.
  written: string[]
  // null for a run of Tracks.
  list: BatchList | null
  // True when the user cancelled the run. 'skipped' alone cannot say so: it also covers
  // a track removed mid-run, one already converting, a format with no equivalent output,
  // and a declined file conflict — five causes collapsed into one number, which made a
  // cancelled batch read exactly like a run that finished normally.
  cancelled?: boolean
  // True when every track the run wrote only had its tags rewritten, so the summary can
  // say "updated" where "converted" would claim a re-encode that never happened.
  updatedOnly?: boolean
}

// Reduces a batch run (one outcome per track) to per-bucket counts, so the UI can
// report the result at a glance without lumping skips in with genuine failures.
export function summarizeBatch(
  results: BatchOutcome[],
): Pick<BatchSummary, 'converted' | 'skipped' | 'failed'> {
  return {
    converted: results.filter((r) => r === 'converted').length,
    skipped: results.filter((r) => r === 'skipped').length,
    failed: results.filter((r) => r === 'failed').length,
  }
}

const STILL: Record<LeftOutcome, (track: TrackItem) => boolean> = {
  skipped: (t) => t.skipReason !== undefined,
  warned: (t) => flagsRow(t.outcomes),
  failed: (t) => t.status === 'error' || worstOutcome(t.outcomes)?.tone === 'bad',
}

// How many rows of a count are still as the run left them. One being tried again counts until
// that ends. One taken off Tracks does not, but one that left its playlist does, as its failure
// stands and Activity has it. One that left before the run ended does too, until it is back.
export function stillCounted(
  { leftOut, list }: BatchSummary,
  outcome: LeftOutcome,
  tracks: TrackItem[],
): number {
  const left = leftOut.filter((l) => l.outcome === outcome)
  const ids = new Set(left.map((l) => l.id))
  const rows = new Map(
    tracks.filter((t) => ids.has(t.id) && (list !== null || t.inFiles)).map((t) => [t.id, t]),
  )
  return left.filter(({ id, gone }) => {
    const row = rows.get(id)
    return row ? row.status === 'processing' || STILL[outcome](row) : gone
  }).length
}

// What the editor's batch footer holds: the format shown, whether it was picked by hand or
// is only the Settings default, the destination when one was picked by hand, and the
// Settings the run falls back to. The same inputs processAll gets, so the footer can work
// out what the run will do instead of describing the open track.
export interface BatchPick {
  format: FormatSetting
  formatByHand: boolean
  destination?: Destination
  // The selection holds a loose track, so the menu is the loose one and its format is theirs:
  // a library track travels along in its own (see keepsLibraryFormat).
  looseInSelection?: boolean
  settings: {
    outputFormat: FormatSetting
    keepMp3Sources: boolean
    overwriteOriginal: boolean
    convertBesideOriginal: boolean
    addToAppleMusic: boolean
    outputDir: string
  }
  macOS: boolean
  // The stream an m4a's analysis found, read where the conversion reads it: the tracks a batch
  // is handed carry no analysis of their own.
  codecOf?: (inputPath: string) => string | undefined
}

// Whether a library track of the run ignores the format picked: beside a loose track the
// button is the loose one, and its format menu speaks for the loose tracks alone.
export function keepsLibraryFormat(track: TrackItem, looseInSelection: boolean): boolean {
  return looseInSelection && isLibraryRow(track)
}

// Whether the job counts the format as picked by hand, the one rule the job builder, the
// batch label and the confirmations share: any pick does, except over a library track the
// loose tracks of the run speak for.
export function formatChosenFor(
  track: TrackItem,
  pickedByHand: boolean,
  looseInSelection: boolean,
): boolean {
  return pickedByHand && !keepsLibraryFormat(track, looseInSelection)
}

export const holdsLooseTrack = (tracks: readonly TrackItem[]): boolean =>
  tracks.some((t) => !isLibraryRow(t))

// The destination a run goes under, the one its menu shows checked. A selection of library
// tracks has the library button's picks, Next to the original first, so a pick it does not
// show (a loose one carried over from another track) is that default: carried, a hand-picked
// Output folder made copies with no row saying so. Beside a loose track the menu is the loose
// one, which has no Replace in library, so without a pick of its own the run reads Settings.
export function runDestination(
  looseInSelection: boolean,
  pick: Destination | undefined,
): Destination | undefined {
  if (looseInSelection) return pick === 'library' ? undefined : pick
  return pick !== undefined && LIBRARY_DESTINATIONS.includes(pick) ? pick : 'beside'
}

interface TrackPlan {
  format: OutputFormat
  sameFormat: boolean
  inPlace: boolean
  inSourceFolder: boolean
}

// One track of the batch resolved the way useTrackProcessing.processOne and main's
// processTrack resolve it, or null when the run skips the track. Kept beside the gate so
// the label and the count read one answer; the tests pin each rule against the run's.
function planOf(track: TrackItem, pick: BatchPick, audio: AudioProcessing): TrackPlan | null {
  const { settings } = pick
  if (pick.format === 'source' && !hasFormatEquivalent(track.inputPath)) return null
  const keep = batchKeepMp3(
    pick.formatByHand ? pick.format : undefined,
    settings.outputFormat,
    settings.keepMp3Sources,
  )
  const format = resolveJobFormat(
    pick.format,
    track.inputPath,
    'aiff',
    keep,
    isLibraryTrack(track),
    formatChosenFor(track, pick.formatByHand, !!pick.looseInSelection),
    pick.codecOf?.(track.inputPath),
  )
  // A loose track is itself the loose track of its run.
  const destination = runDestination(
    !isLibraryRow(track) || !!pick.looseInSelection,
    pick.destination,
  )
  const facets = looseFacets(destination) ?? settings
  const write = plannedWrite({
    track,
    format,
    picked: facets,
    settings,
    macOS: pick.macOS,
    destination,
  })
  const beside = !write.library && facets.convertBesideOriginal && !facets.overwriteOriginal
  if (keep && format !== pick.format && beside && !processesAudio(audio)) return null
  return {
    format,
    sameFormat: formatMatchesInput(format, track.inputPath),
    inPlace: write.inPlace,
    inSourceFolder: write.inSourceFolder,
  }
}

// Where the run writes the track: rewritten where it lives, a new file in its own folder, or
// elsewhere. Null for a track the run skips.
export function batchWritePlace(
  track: TrackItem,
  pick: BatchPick,
  audio: AudioProcessing,
): { inPlace: boolean; inSourceFolder: boolean } | null {
  const plan = planOf(track, pick, audio)
  return plan && { inPlace: plan.inPlace, inSourceFolder: plan.inSourceFolder }
}

export function batchSkips(track: TrackItem, pick: BatchPick, audio: AudioProcessing): boolean {
  return planOf(track, pick, audio) === null
}

// Whether every file the run writes stays in its own format where it is, a filter or not: the
// one track's rule for saying Update (exportButtonLabel), so a selection says the same verb.
export function batchUpdatesInPlace(
  ready: TrackItem[],
  pick: BatchPick,
  audioOf: (track: TrackItem) => AudioProcessing,
): boolean {
  let written = 0
  for (const track of ready) {
    const plan = planOf(track, pick, audioOf(track))
    if (plan === null) continue
    written += 1
    if (!plan.inPlace || !plan.sameFormat) return false
  }
  return written > 0
}

export function batchWritesTagsOnly(
  ready: TrackItem[],
  pick: BatchPick,
  audioOf: (track: TrackItem) => AudioProcessing,
): boolean {
  let written = 0
  for (const track of ready) {
    const audio = audioOf(track)
    const plan = planOf(track, pick, audio)
    if (plan === null) continue
    written += 1
    if (!plan.inPlace || !plan.sameFormat || processesAudio(audio)) return false
  }
  return written > 0
}

// The formats the run writes, each once, read off the same plan the run follows: the
// button names a single format only when this holds exactly one.
export function batchFormats(
  ready: TrackItem[],
  pick: BatchPick,
  audioOf: (track: TrackItem) => AudioProcessing,
): OutputFormat[] {
  const formats = new Set<OutputFormat>()
  for (const track of ready) {
    const plan = planOf(track, pick, audioOf(track))
    if (plan) formats.add(plan.format)
  }
  return [...formats]
}

// Whether every track the run writes stays in its own format. Over files of several formats no
// one format names that, so the button shows "Same as source" instead of the setting.
export function batchKeepsFormats(
  ready: TrackItem[],
  pick: BatchPick,
  audioOf: (track: TrackItem) => AudioProcessing,
): boolean {
  let written = 0
  for (const track of ready) {
    const plan = planOf(track, pick, audioOf(track))
    if (plan === null) continue
    written += 1
    if (!plan.sameFormat) return false
  }
  return written > 0
}

// A file's own format, .aif and .aiff alike; one no output format names keeps its extension,
// and a file without one (a dot in a folder name is not one) reads as ''.
function inputFormatOf(path: string): string {
  const known = OUTPUT_FORMATS.find((f) => formatMatchesInput(f, path))
  if (known) return known
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return dot === -1 ? '' : name.slice(dot).toLowerCase()
}

// "Same as source" is offered only where it differs from a real format, over files of more
// than one format, or while it is the format in use, so the pick in effect always shows.
export function offersSourceFormat(tracks: TrackItem[], format: FormatSetting): boolean {
  return format === 'source' || new Set(tracks.map((t) => inputFormatOf(t.inputPath))).size > 1
}

export function leavesListAfterBatch(track: TrackItem): boolean {
  return (
    track.status === 'done' &&
    (track.verification === undefined || track.verification.status === 'ok') &&
    track.musicStatus !== 'error' &&
    !flagsRow(track.outcomes) &&
    !isStale(track) &&
    !isDialStale(track)
  )
}

export type ConvertReadinessContext = {
  isMulti: boolean
  resolvedMeta: TrackMetadata
  requiredFields: string[]
  multiGate: ConvertGate | null
  againLeftOut: string | null
  tr: TFunction
  language: string
}

export type ConvertReadiness = {
  firstMissing: string | undefined
  incomplete: boolean
  incompleteReason: string | undefined
  otherSummary: string | undefined
}

export function convertReadiness({
  isMulti,
  resolvedMeta,
  requiredFields,
  multiGate,
  againLeftOut,
  tr,
  language,
}: ConvertReadinessContext): ConvertReadiness {
  const missing = isMulti ? [] : missingRequired(resolvedMeta, requiredFields)
  const firstMissing = multiGate?.mixed ? undefined : (multiGate?.missing.fields ?? missing)[0]
  const incomplete = isMulti ? againLeftOut !== null : missing.length > 0
  const otherReason = missing.length
    ? tr('editor.missingRequired', {
        fields: new Intl.ListFormat(language, { type: 'conjunction' }).format(
          missing.map((key) => tr(`fields.${key}`)),
        ),
      })
    : undefined
  const incompleteReason = isMulti ? (againLeftOut ?? undefined) : otherReason
  const otherSummary = missing.length
    ? missingSummary(
        missing.map((key) => tr(`fields.${key}`)),
        tr,
      )
    : otherReason
  return { firstMissing, incomplete, incompleteReason, otherSummary }
}
