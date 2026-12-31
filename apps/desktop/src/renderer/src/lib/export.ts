import { DEFAULT_DECLICK } from '../../../shared/declick'
import { fullDateOf } from '../../../shared/tagFields'
import type {
  BakedDial,
  BakedDials,
  DeclickConfig,
  NormalizeConfig,
  ProcessResult,
  TrashEntry,
  TrimRange,
} from '../../../shared/types'
import type { TrackItem } from '../types'
import { sameNormalize, signatureTrim, trackSignature, withoutSignatureTrim } from './dirty'
import { parseFileName } from './filename'
import { declickForJob, normalizeForJob } from './reapply'
import { TRASH_KEPT, withoutOutcomes } from './trackOutcomes'

function bake<T>(
  had: BakedDial<T> | undefined,
  lastCopy: BakedDial<T> | undefined,
  sent: T | undefined,
  same: (a: T, b: T) => boolean = Object.is,
): BakedDial<T> | undefined {
  if (sent === undefined) return had
  return lastCopy && same(lastCopy.value, sent) ? lastCopy : { value: sent, at: Date.now() }
}

// What the file just written carries: what the one it was made from had, plus the filters the
// job ran. One left out changes nothing, since it cannot take back what an earlier pass did.
// A copy written again over the last one keeps the time of the first that had each dial, or a
// backup of that one would pass for a file without them.
function bakedDials(
  track: TrackItem,
  lastCopy: BakedDials | undefined,
  dial: NormalizeConfig | undefined,
  repair: DeclickConfig | undefined,
): BakedDials {
  const had = track.inputBaked
  const normalize = normalizeForJob(track, dial)
  const { mode, noise } = declickForJob(track, repair) ?? DEFAULT_DECLICK
  const level = normalize?.mode === 'none' ? undefined : normalize
  return {
    normalize: bake(had?.normalize, lastCopy?.normalize, level, sameNormalize),
    clicks: bake(had?.clicks, lastCopy?.clicks, mode === 'off' ? undefined : mode),
    noise: bake(had?.noise, lastCopy?.noise, noise === 'off' ? undefined : noise),
  }
}

// The length a cut leaves, shown until the file itself is read.
function lengthOfCut(duration: number | undefined, trim: TrimRange): number | undefined {
  if (duration === undefined) return undefined
  return Math.min(trim.endSec ?? duration, duration) - (trim.startSec ?? 0)
}

// The track-state patch applied when an export finishes. After an in-place export
// the source file was rewritten — and possibly renamed — so the track must point
// at the new path; otherwise a later edit, re-export or playback would read the
// deleted original. A real conversion leaves the source alone, so the track keeps
// its inputPath/fileName and only records where the converted copy landed.
// `normalize` and `declick` are the configs the export applied, recorded so a later
// dial change flips the track stale (isNormalizeStale/isDeclickStale) and earns the
// Update button.
export function exportedPatch(
  track: TrackItem,
  result: ProcessResult,
  normalize?: NormalizeConfig,
  declick?: DeclickConfig,
  // Only a copy of a library's file was written, and the file itself has none of the edits.
  copied = false,
): Partial<TrackItem> {
  // A removed source went to Originals, so the row follows the output as it follows a
  // rewritten file; the old path would read a file that is no longer there. "Apple Music
  // only" moves it to the copy Music landed.
  const followsOutput = result.inPlace || !!result.sourceRetired || !!result.musicLandedPath
  // The export baked the staged trim into the file the row follows: the new inputPath
  // already starts at the cut. Left staged, the trim would re-cut the already-cut file on
  // the next Update — eating the start of the track — so it is dropped. Only when a trim
  // was actually staged — otherwise nothing shifted and the field must stay untouched.
  const settledTrack =
    followsOutput && track.trim
      ? { ...track, trim: undefined, duration: lengthOfCut(track.duration, track.trim) }
      : track
  const lengthLeft = {
    trim: settledTrack.trim,
    duration: settledTrack.duration,
    lengthUnread: true as const,
  }
  const lastCopy =
    !followsOutput && result.outputPath === track.outputPath ? track.outputBaked : undefined
  // A loudness that could not be measured was left out, so the file still owes it.
  const level =
    result.normalizeSkipped && normalize ? { ...normalize, mode: 'none' as const } : normalize
  const outputBaked = bakedDials(track, lastCopy, level, declick)
  const baked = {
    outputBaked,
    ...(followsOutput && { inputBaked: outputBaked }),
  }
  // "Apple Music only": no file was kept in the output folder, so the track records no
  // outputPath and is flagged added — the editor then shows the Apple-Music confirmation
  // instead of a "Show file" that would point at nothing.
  if (result.addedToMusicOnly) {
    return {
      status: 'done',
      outputPath: undefined,
      verification: result.verification,
      musicStatus: 'added',
      musicOp: result.musicOp,
      exportedTagsOnly: false,
      ...(result.musicPersistentId && { musicPersistentId: result.musicPersistentId }),
      oldMusicCopyKept: result.oldMusicCopyKept,
      // The row was the file the replaced entry played, so it follows the entry to the
      // copy Music landed, as an in-place export follows its rewritten file.
      ...(result.musicLandedPath && {
        inputPath: result.musicLandedPath,
        fileName: parseFileName(result.musicLandedPath).fileName,
        movedFrom: [...(track.movedFrom ?? []), track.inputPath],
      }),
      ...(settledTrack !== track && { ...lengthLeft }),
      ...baked,
      ...(result.supersededPath && {
        supersededPath: result.supersededPath,
        supersededTrashed: undefined,
      }),
      supersededKept: undefined,
      ...(track.replacesPath && result.musicPersistentId && { replaceDone: true as const }),
      stage: undefined,
      processedSignature: trackSignature(settledTrack),
      processedNormalize: level,
      normalizeUnmeasured: result.normalizeSkipped ? normalize : undefined,
      processedDeclick: declick,
      // The staged state was just written out (here, into the Apple Music copy), so
      // nothing is at risk anymore: the session store stops persisting this track
      // and the reopen offer may expire freely again.
      diskSignature: trackSignature(settledTrack),
      fileDate: fullDateOf(track.meta.year) || undefined,
      cleaned: undefined,
    }
  }
  return {
    status: 'done',
    outputPath: result.outputPath,
    verification: result.verification,
    outputIdentity: result.outputIdentity,
    ...(followsOutput && {
      inputPath: result.outputPath,
      fileName: parseFileName(result.outputPath).fileName,
    }),
    ...(followsOutput &&
      result.outputPath !== track.inputPath && {
        movedFrom: [...(track.movedFrom ?? []), track.inputPath],
      }),
    ...(settledTrack !== track && { ...lengthLeft }),
    ...baked,
    // The conversion's automatic Apple Music step already put the current metadata
    // in the library (add or sync), so the footer must show the added state rather
    // than offer an add that would duplicate the song. Conditional so a conversion
    // that skipped Apple Music never clobbers the ID a previous add stored.
    ...(result.musicPersistentId && {
      musicPersistentId: result.musicPersistentId,
      musicStatus: 'added' as const,
    }),
    musicOp: result.musicOp,
    exportedTagsOnly: !!result.tagsOnly,
    // The conversion put this track in the Engine DJ library, so the membership badge
    // and filter read it owned without waiting for the library snapshot to refresh.
    ...(result.addedToEngineDj && { engineDjAdded: true }),
    oldMusicCopyKept: result.oldMusicCopyKept,
    // A format change replaced the Music entry, so its old file is now referenced by
    // nothing and is offered for trash like any other superseded copy.
    ...(result.supersededPath && {
      supersededPath: result.supersededPath,
      supersededTrashed: undefined,
    }),
    supersededKept: undefined,
    ...(track.replacesPath && result.musicPersistentId && { replaceDone: true as const }),
    stage: undefined,
    processedSignature: trackSignature(settledTrack),
    processedNormalize: level,
    normalizeUnmeasured: result.normalizeSkipped ? normalize : undefined,
    processedDeclick: declick,
    // The staged state now lives in the converted file, so nothing is at risk
    // anymore: the session store stops persisting this track and the reopen offer
    // may expire freely again. A library's file that was only copied still lacks it.
    ...(!copied && {
      diskSignature: trackSignature(settledTrack),
      fileDate: fullDateOf(track.meta.year) || undefined,
      cleaned: undefined,
    }),
  }
}

// What says the original is still there.
const ORIGINAL_LEFT = [
  'originalKept',
  'originalHeld',
  'originalHeldRenamed',
  ...Object.values(TRASH_KEPT),
]

// The row's source went to the Trash: with a converted copy elsewhere the row follows it, as an
// in-place export follows its rewritten file, so nothing keeps asking for the file that is gone.
// `replaced` is copyReplaced's answer: what Surco wrote is not in a file put there since.
export function sourceTrashedPatch(track: TrackItem, replaced = false): Partial<TrackItem> {
  const output = track.outputPath
  const outcomes = withoutOutcomes(track.outcomes, ORIGINAL_LEFT)
  if (!output || output === track.inputPath) return { originalTrashed: true, outcomes }
  // What was cut into the copy is what it was converted with, not what is staged now: a trim
  // staged since a copy that was not cut still fits it.
  const { processedSignature, diskSignature } = track
  const cut = processedSignature && signatureTrim(processedSignature)
  return {
    originalTrashed: true,
    outcomes,
    inputPath: output,
    fileName: parseFileName(output).fileName,
    movedFrom: [...(track.movedFrom ?? []), track.inputPath],
    lengthUnread: true,
    ...(track.outputBaked && { inputBaked: replaced ? {} : track.outputBaked }),
    ...(cut && {
      trim: undefined,
      duration: lengthOfCut(track.duration, cut),
      processedSignature: withoutSignatureTrim(processedSignature),
      ...(diskSignature && { diskSignature: withoutSignatureTrim(diskSignature) }),
    }),
  }
}

// The cut the row's file starts to have with sourceTrashedPatch.
export function trimOfCopy(track: TrackItem): TrimRange | undefined {
  const { processedSignature } = track
  if (!('inputPath' in sourceTrashedPatch(track)) || !processedSignature) return undefined
  return signatureTrim(processedSignature)
}

// Whether sourceTrashedPatch drops a cut the copy never got: one placed after the copy was made
// with another. A row with no copy to follow keeps it staged.
export function losesLaterTrim(track: TrackItem): boolean {
  const { trim } = track
  const cut = trimOfCopy(track)
  return !!trim && !!cut && (trim.startSec !== cut.startSec || trim.endSec !== cut.endSec)
}

// A probe of the same audio in the same format can differ by a frame or two.
const SAME_LENGTH_SEC = 0.1

// Whether two lengths cannot be of the same audio. One not known says nothing, and up to
// `nowWithTags` the tags at the end of the file explain a longer one (MetaRead.durationWithTags).
export function otherLength(
  before: number | null | undefined,
  now: number | null | undefined,
  nowWithTags?: number,
): boolean {
  if (before == null || now == null) return false
  const longest = Math.max(now, nowWithTags ?? now)
  return before < now - SAME_LENGTH_SEC || before > longest + SAME_LENGTH_SEC
}

// The file under the row holds other audio when its length changed: a cut placed on the old one
// and the filters it carried say nothing about this one.
export function replacedAudioPatch(
  track: TrackItem,
  duration: number | null | undefined,
  durationWithTags?: number,
): Partial<TrackItem> {
  if (track.lengthUnread || !otherLength(track.duration, duration, durationWithTags)) return {}
  const { processedSignature, diskSignature } = track
  return {
    ...(track.inputBaked && { inputBaked: {} }),
    ...(track.normalizeUnmeasured && { normalizeUnmeasured: undefined }),
    ...(track.trim && {
      trim: undefined,
      ...(processedSignature && { processedSignature: withoutSignatureTrim(processedSignature) }),
      ...(diskSignature && { diskSignature: withoutSignatureTrim(diskSignature) }),
    }),
  }
}

// A backup went back over the file the row reads. It says what it carries; one made before they
// did lacks the filters written after it was taken.
export function restoredBackupPatch(
  track: TrackItem,
  duration: number | undefined,
  { trashedAt, baked }: Pick<TrashEntry, 'trashedAt' | 'baked'>,
  durationWithTags?: number,
): Partial<TrackItem> {
  const { normalize, clicks, noise } = track.inputBaked ?? {}
  return {
    ...replacedAudioPatch(track, duration, durationWithTags),
    ...(track.normalizeUnmeasured && { normalizeUnmeasured: undefined }),
    inputBaked: baked ?? {
      ...(normalize && normalize.at <= trashedAt && { normalize }),
      ...(clicks && clicks.at <= trashedAt && { clicks }),
      ...(noise && noise.at <= trashedAt && { noise }),
    },
  }
}
