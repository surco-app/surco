import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { processesAudio } from '../../../shared/audioProcessing'
import { effectiveMeta, strayTags } from '../../../shared/customFields'
import { DEFAULT_FIELDS } from '../../../shared/defaults'
import { DJ_PROGRAMS, type DjProgram } from '../../../shared/djProgram'
import { DJ_REACH_SETTINGS } from '../../../shared/djSettings'
import { splitNameLeftMarked } from '../../../shared/errorKeys'
import {
  batchKeepMp3,
  fileNamePart,
  hasFormatEquivalent,
  resolveJobFormat,
} from '../../../shared/format'
import { isLibraryTrack } from '../../../shared/trackOrigin'
import type {
  DeclickConfig,
  FormatSetting,
  MusicOp,
  NormalizeConfig,
  Settings,
  TrackMetadata,
  TrimRange,
} from '../../../shared/types'
import { removeAnalysisQueries } from '../lib/analysisQueries'
import { askToApply } from '../lib/appliesLater'
import { baseName } from '../lib/baseName'
import {
  type BatchOutcome,
  type BatchSummary,
  eligibleForBatch,
  formatChosenFor,
  holdsLooseTrack,
  runDestination,
  summarizeBatch,
} from '../lib/batch'
import { mapWithConcurrency } from '../lib/concurrency'
import { coverSourceOf } from '../lib/coverSource'
import {
  copyOutOfLibrary,
  type Destination,
  fromDestination,
  isLibraryRow,
  looseFacets,
} from '../lib/destination'
import { exportedPatch } from '../lib/export'
import { missingRequiredOf, requiredFieldsOf } from '../lib/fields'
import { folderOf } from '../lib/filename'
import { clearHiddenProvenance, sanitizeMeta } from '../lib/hygiene'
import { cleanIpcError, errorKeyOf, isFileInUseMessage, mainErrorMessage } from '../lib/ipcError'
import { keptFormatOf, type LibraryCopyRef } from '../lib/libraryCopy'
import { diskMeta } from '../lib/listReviewEntries'
import { musicMayBeBack } from '../lib/musicMayBeBack'
import { renderOutputName } from '../lib/outputName'
import { isMacOS } from '../lib/platform'
import { withCachedQualityTag } from '../lib/qualityTag'
import {
  declickApplied,
  declickFor,
  declickForJob,
  jobAudio,
  normalizeApplied,
  normalizeFor,
  normalizeForJob,
} from '../lib/reapply'
import { SOURCE_PROGRAMS, sourceCollectionOptions } from '../lib/sourcePrograms'
import { jobPlaylists } from '../lib/trackPrograms'
import { settleVerification } from '../lib/verificationBuffer'
import type { TrackItem } from '../types'
import { withMusicCover } from './useAppleMusicArtwork'
import type { RememberedPick } from './useEditorPicks'
import { formerCopyIn } from './useProgramCopies'
import { REPLACED_QUERY } from './useReplacedTracks'
import { sameFileKey } from './useRetireSuperseded'
import { cachedSpectrumOf } from './useSpectrogram'
import { useStableCallback } from './useStableCallback'
import { rereadTrackFileQueries } from './useTrackCues'

// How many tracks convert at once in a bulk run. All logical cores but one (min 2): the
// audio encoders ffmpeg uses (lame, flac, alac, pcm) are single-threaded, so each
// conversion occupies about one core, and every ffmpeg child is spawned below-normal
// priority (see niceDecode in main/ffmpeg.ts) so the scheduler hands the UI and the
// surco:// audio stream their cores the moment they compete — the spare core is for
// them when everything is saturated. Chosen automatically rather than exposed as a
// setting — the real ceiling on a bulk run is Apple Music's serialized import, not the
// ffmpeg count, so a knob here would suggest more control than it delivers.
const CONVERT_CONCURRENCY = Math.max(2, (navigator.hardwareConcurrency || 4) - 1)

interface Params {
  tracks: TrackItem[]
  // The caller's live crate, when it keeps one. Deriving the ref below from the tracks
  // prop makes it a render-time snapshot, which is blind to a patch applied earlier in
  // the same tick — the replacement flow stamps the copy to supersede and converts
  // immediately, and the stamp never reached the job.
  tracksRef?: { readonly current: TrackItem[] }
  settings: Settings | null
  updateTrack: (id: string, patch: Partial<TrackItem>) => void
  // The same patch on many rows in one write of the crate: one write per row made cancelling
  // a run of 20,000 tracks freeze the window for seconds.
  patchTracks?: (ids: string[], patch: Partial<TrackItem>) => void
  // Called only after an in-place export, with the file's post-rename path: that is the
  // one case where the bytes the row describes were actually rewritten.
  refreshTrackFromDisk?: (id: string, path: string) => Promise<void>
  // Drops the other rows that loaded a source this export removed from its folder.
  removeTracks?: (ids: string[], everywhere?: boolean) => void
  // The recording of a side is never converted, not even one split after a run had queued it.
  isRecording?: (id: string) => boolean
  // Its files are being rewritten by new cuts of its side.
  isHeld?: (id: string) => boolean
  // The volume of a song raised with its whole side, once that is measured; undefined when it
  // could not be, and the song goes out with no gain (see useSidePeaks).
  settleDial?: (track: TrackItem, run: number) => Promise<NormalizeConfig | undefined>
  // The row follows a file that starts at this cut, no longer staged on it.
  onTrimBaked?: (id: string, trim: TrimRange) => void
  // Surfaced when a track converted without the requested loudness normalization (its
  // measurement failed), so the skip doesn't pass silently. Receives the track's label.
  onNormalizeSkipped?: (name: string) => void
  // Surfaced when the click repair interpolated samples, with the count — the user's
  // confirmation that the pass did real work. Not fired on a clean track (0 repaired).
  onDeclicked?: (name: string, count: number) => void
  // Surfaced when a replacement converted and went into Music but the copy it superseded
  // could not be retired, so the library now holds both.
  onOldMusicCopyKept?: (reason: 'mismatch' | 'error' | 'carry') => void
  onAppleMusicFailed?: (name: string) => void
  // Surfaced when the converted file landed but the original is still where it was
  // (ProcessResult.originalKept): one a format change could not retire, or a source Remove the
  // source file kept, on purpose or because it could not be removed.
  onOriginalKept?: (name: string) => void
  // Main wrote only a copy of a file a library uses, and the rest the job asked for (replacing
  // another file, its playlists, Apple Music) was left undone.
  onLibraryCopied?: (name: string) => void
  onOriginalHeld?: (name: string, programs: DjProgram[], renamed: boolean) => void
  // The file kept its name because these programs could not follow (ProcessResult.nameHeldBy).
  onNameHeld?: (name: string, programs: DjProgram[]) => void
  // The replaced Music entry kept the replacing mark in its name (ProcessResult.musicNameLeftMarked).
  onMusicNameLeftMarked?: (name: string) => void
  // Surfaced when 'source' skipped a track for having no output format equivalent
  // (.opus/.ogg/.oga/.aac/.mp4). A batch run shows this through batchSummary's "N
  // skipped" count, but a single-track convert has no summary to show it in — without
  // this the row just falls back to idle and the convert reads as if it did nothing.
  onFormatSkipped?: (name: string) => void
  onKeptAsIs?: (name: string) => void
  // Re-reads a row whose import-time tag read failed (metaReadFailed), resolving true once
  // the row holds the file's own tags. A flagged row carries a name-parsed title and artist
  // and nothing else, so converting it as it stands would write every other managed field
  // empty over the file; the read has to succeed first. Without this wired up the job
  // still tells main the metadata never came from the file, and main refuses it.
  rereadTrackMeta?: (id: string) => Promise<boolean>
  // A row read under a remembered file date shows the file as it was then; a file changed
  // since is read again before anything is written over it (see fileSignatures in main).
  refreshChangedTrack?: (id: string) => Promise<boolean>
  completeTrackMeta?: (id: string) => Promise<void>
  // Fired once after a convert-all run that produced at least one conversion — the
  // moment of value the donate nudge rides. Fires per run, never per track, so a
  // thirty-track batch triggers one evaluation, not thirty.
  onConversion?: () => void
  // Raised with the (IPC-prefix-free) message when a conversion fails, so the app can
  // toast it — the footer's one-line error row truncates anything long, and it only
  // shows for the track the editor happens to have open. The label rides along because
  // the toast is keyed: a batch raises one card for the whole run, so without a name the
  // user is told a conversion failed and left to guess which of thirty rows it was.
  onProcessError?: (message: string, name: string, detail: string) => void
  onBatchConverted?: (ids: string[]) => void
  // How many conversions overlap in a bulk run. Defaults to CONVERT_CONCURRENCY (all cores
  // but one); only overridden in tests, which pin it to make the concurrency deterministic.
  concurrency?: number
  // Drops the player's stream when it holds the given path, resolving only once the OS
  // descriptor is closed. An in-place export renames over the source file, and on
  // Windows an open handle — the player's own surco:// stream — makes that rename fail,
  // so the file is released, and the release confirmed, before the job starts.
  releaseFile?: (path: string) => Promise<void>
  // Hands the released file back to the player once the job no longer holds it, for every
  // outcome that leaves it at the same path: the release silenced it either way.
  reclaimFile?: (path: string) => void
  // The destination the user picked for a track in the editor, which the row itself does
  // not store; a retry that converts again must not fall back to the Settings default.
  rememberedPick?: (id: string) => RememberedPick | undefined
  onLibraryCopyUpdated?: (name: string) => void
}

interface TrackProcessing {
  forgetTracks: (ids: string[]) => void
  processOne: (
    id: string,
    formatOverride?: FormatSetting,
    normalizeOverride?: NormalizeConfig,
    overwriteOverride?: boolean,
    destinationOverride?: Destination,
    declickOverride?: DeclickConfig,
    keepMp3?: boolean,
    // The DJ said yes to replacing a lossless library track with an MP3 under "Never".
    lossyReplaceConfirmed?: boolean,
  ) => Promise<BatchOutcome>
  updateLibraryCopy: (id: string, copy: LibraryCopyRef) => Promise<BatchOutcome>
  processAll: (
    targets: TrackItem[],
    formatOverride?: FormatSetting,
    normalizeOverride?: NormalizeConfig,
    destinationOverride?: Destination,
    declickOverride?: DeclickConfig,
    // A deliberate re-run over done tracks (the done menu's Convert), which the
    // plain gate would skip as already converted.
    again?: boolean,
    lossyReplaceConfirmed?: boolean,
  ) => Promise<void>
  retryVerification: (id: string) => Promise<void>
  addTrackToAppleMusic: (id: string) => Promise<void>
  addAllToAppleMusic: (ids: string[]) => Promise<void>
  batching: boolean
  // Being converted, or waiting for its turn in the batch that runs.
  isConverting: (id: string) => boolean
  batchProgress: { done: number; total: number }
  batchSummary: BatchSummary | null
  cancelBatch: () => void
  cancelOne: (id: string) => void
}

// A job that adds to, updates or reads a Music entry may open Music with Surco still in front;
// what a closed Music could not answer is asked again once it ends. A job that never touches
// Music says nothing, or every loose file converted would send the list to a closed Music.
// With no destination picked, main adds to Music on the setting alone.
async function convertTouchingMusic(
  job: Parameters<typeof window.api.processTrack>[0],
  addsOnSetting: boolean,
): ReturnType<typeof window.api.processTrack> {
  try {
    return await window.api.processTrack(job)
  } finally {
    if ((job.addToAppleMusic ?? addsOnSetting) || job.musicPersistentId) musicMayBeBack()
  }
}

// The conversion pipeline: convert a single track or a whole selection (with cancel and
// progress), and add converted tracks to Apple Music by hand. Owns the batch state so
// App doesn't carry it; reads the live tracks/settings and writes results back through
// updateTrack, exactly as the inline App functions did.
export function useTrackProcessing({
  tracks,
  tracksRef: liveTracksRef,
  settings,
  updateTrack,
  patchTracks = (ids, patch) => {
    for (const id of ids) updateTrack(id, patch)
  },
  refreshTrackFromDisk,
  removeTracks,
  isRecording,
  isHeld,
  settleDial,
  onTrimBaked,
  onNormalizeSkipped,
  onDeclicked,
  onOldMusicCopyKept,
  onAppleMusicFailed,
  onOriginalKept,
  onLibraryCopied,
  onOriginalHeld,
  onNameHeld,
  onMusicNameLeftMarked,
  onFormatSkipped,
  onKeptAsIs,
  rereadTrackMeta,
  refreshChangedTrack,
  completeTrackMeta,
  onConversion,
  onBatchConverted,
  onProcessError,
  concurrency = CONVERT_CONCURRENCY,
  releaseFile,
  reclaimFile,
  rememberedPick,
  onLibraryCopyUpdated,
}: Params): TrackProcessing {
  const { t: tr } = useTranslation()
  const queryClient = useQueryClient()
  const [batching, setBatching] = useState(false)
  // The guard the batch starters read: the state above only changes on the next render,
  // so two calls in one tick both saw no batch running and both started one.
  const batchingRef = useRef(false)
  const [batchProgress, setBatchProgress] = useState({ done: 0, total: 0 })
  const [batchSummary, setBatchSummary] = useState<BatchSummary | null>(null)
  // Set by cancelBatch to break the convert-all loop between tracks.
  const cancelBatchRef = useRef(false)
  const tagsOnlyRuns = useRef(new Set<string>())
  // The destination each track's last job ran under, the batch's or the editor's, so a retry
  // runs that job again: the pick remembered per track is only the editor's hand pick.
  const ranDestinations = useRef(new Map<string, Destination | undefined>())
  // The ids the current run started with — cancelBatch also asks main to kill any
  // of these whose encode is already in flight, since the flag above only stops
  // ones not yet started (see main/activeConversions.ts).
  const runningIdsRef = useRef<string[]>([])
  // Which conversion or batch is on, so a side that cannot be measured is tried once in each.
  const runRef = useRef(0)
  // How to cancel each track still waiting for its side to be measured: main has no job to
  // kill for it yet.
  const settlingRef = useRef(new Map<string, () => void>())
  // Counted, not flagged: a close nested in an overlapping run writes nothing, so what was
  // marked before it waits for the close that does write. A failed flush still re-reads, as
  // it may have written part of the run.
  const movedRef = useRef(0)
  const movedReadRef = useRef(0)
  // An open playlist read before the flush writes the libraries still lists the old file, and
  // keeps it until the window regains focus.
  const rereadMovedSources = (flushed: Promise<boolean>): void => {
    const upTo = movedRef.current
    if (upTo === movedReadRef.current) return
    void flushed
      .catch(() => true)
      .then((wrote) => {
        if (!wrote || upTo <= movedReadRef.current) return
        movedReadRef.current = upTo
        queryClient.invalidateQueries({ queryKey: ['source-playlist'] })
      })
  }
  const wroteRef = useRef(0)
  const wroteReadRef = useRef(0)
  // An in-place rewrite of the audio keeps every program's path and content id, so only
  // this says the cue editor's reads of that file are stale. Holds the wroteRef count it
  // came with.
  const rewroteAudioRef = useRef(0)
  // Main writes the libraries in the flush the batch's end starts, after the run: read before
  // it lands, Engine DJ's row was still on the old file and stayed so in the editor.
  // The copy a followed program already holds, for To review: every format change is reviewed
  // (26/11). A collection that cannot be read names none rather than holding the conversion.
  // To review keeps one shift for every program the track is pending in, and main measures only
  // the converted file itself: it is named only when every program that matched holds it, or a
  // shift measured on it would be read as true for a program holding another copy.
  const formerCopyOf = async (track: TrackItem): Promise<string | undefined> => {
    let itself: string | undefined
    for (const program of DJ_PROGRAMS) {
      const { sync, add } = DJ_REACH_SETTINGS[program]
      if (!settings?.[sync] && !settings?.[add]) continue
      const tracks = await queryClient
        .ensureQueryData(sourceCollectionOptions(program))
        .catch(() => undefined)
      const path = tracks && formerCopyIn(tracks, track)
      if (!path) continue
      if (path !== track.inputPath) return path
      itself = path
    }
    return itself
  }
  const rereadReachedCollections = (flushed: Promise<boolean>): void => {
    const upTo = wroteRef.current
    if (upTo === wroteReadRef.current) return
    const reached = DJ_PROGRAMS.filter((program) => {
      const { sync, add } = DJ_REACH_SETTINGS[program]
      return settings?.[sync] || settings?.[add]
    })
    void flushed
      .catch(() => true)
      .then((wrote) => {
        if (!wrote || upTo <= wroteReadRef.current) return
        const rewroteAudio = rewroteAudioRef.current > wroteReadRef.current
        wroteReadRef.current = upTo
        // The editor asked the new file's playlists before this flush wrote the library, and
        // that empty answer would stay cached for good and offer to add a listed track.
        for (const program of reached) {
          queryClient.invalidateQueries({ queryKey: ['source-collection', program] })
          queryClient.invalidateQueries({ queryKey: [SOURCE_PROGRAMS[program].membershipKey] })
        }
        if (reached.length > 0 || rewroteAudio) rereadTrackFileQueries(queryClient)
      })
  }
  // The convert-all loop and the Apple Music sweep outlive the render that started
  // them, while the list stays editable — each track must be read at the moment it's
  // processed, not from the closure's snapshot, or mid-batch edits never reach disk.
  // The caller's own crate when it has one: it is written as each patch is applied, so a
  // track stamped moments before the job still reads back stamped. The local ref is the
  // fallback for callers that pass only the array, and refreshes with the render.
  const ownTracksRef = useRef(tracks)
  ownTracksRef.current = tracks
  const tracksRef = liveTracksRef ?? ownTracksRef

  // The batch summary is a transient confirmation, not a persistent banner — it clears
  // itself a few seconds after a run so it never lingers over later work. A run that had
  // failures or skips is the exception: its "N failed" and "N skipped" counts lead to those
  // rows, so it stays until the next run replaces it rather than vanishing on the timer.
  useEffect(() => {
    if (
      !batchSummary ||
      batchSummary.failed > 0 ||
      batchSummary.skipped > 0 ||
      batchSummary.cancelled === true
    )
      return
    const id = setTimeout(() => setBatchSummary(null), 6000)
    return () => clearTimeout(id)
  }, [batchSummary])

  const refuseHeld = (id: string): 'skipped' => {
    updateTrack(id, { skipReason: tr('errors.writtenByAnotherJob') })
    return 'skipped'
  }

  // The checks a track passes before anything is written from its form: the row must still be
  // there and idle, and hold the file's own tags with every required field filled.
  // Gives the track as it stands after any re-read, or the outcome to report instead.
  const readyTrack = async (id: string): Promise<TrackItem | 'skipped' | 'failed'> => {
    let track = tracksRef.current.find((t) => t.id === id)
    // A track removed after being queued was a user decision, not a failure — count
    // it as skipped so the summary never reports an error with no visible row.
    if (!track || isRecording?.(id)) return 'skipped'
    if (isHeld?.(id)) return refuseHeld(id)
    // Already mid-conversion: the user hand-converted (or ⌘⏎'d) a still-idle track a
    // running batch had queued, or vice versa. A second job would write the same
    // output path at the same time — whoever started first owns the conversion.
    if (track.status === 'processing') return 'skipped'
    // A read that failed must never become a write (see Params.rereadTrackMeta). The row
    // is re-resolved after the read because the library patches it in place; a row still
    // flagged afterwards, or with no re-read available, is refused rather than written.
    if (refreshChangedTrack && (await window.api.sourceChanged(track.inputPath))) {
      const ok = await refreshChangedTrack(id)
      const fresh = ok ? tracksRef.current.find((t) => t.id === id) : undefined
      if (!fresh || fresh.metaReadFailed) {
        updateTrack(id, {
          status: 'error',
          error: tr('errors.sourceTagsUnread'),
          skipReason: undefined,
          stage: undefined,
        })
        return 'failed'
      }
      track = fresh
    }
    if (track.metaPartial && completeTrackMeta) {
      await completeTrackMeta(id)
      const fresh = tracksRef.current.find((t) => t.id === id)
      if (!fresh || fresh.metaPartial) {
        updateTrack(id, {
          status: 'error',
          error: tr('errors.sourceTagsUnread'),
          skipReason: undefined,
          stage: undefined,
        })
        return 'failed'
      }
      track = fresh
    }
    if (track.metaReadFailed && rereadTrackMeta) {
      const ok = await rereadTrackMeta(id)
      const fresh = ok ? tracksRef.current.find((t) => t.id === id) : undefined
      if (!fresh || fresh.metaReadFailed) {
        updateTrack(id, {
          status: 'error',
          error: tr('errors.sourceTagsUnread'),
          skipReason: undefined,
          stage: undefined,
        })
        return 'failed'
      }
      track = fresh
    }
    const missing = missingRequiredOf(
      track,
      requiredFieldsOf(settings),
      settings?.customFields ?? [],
    )
    if (missing.length) {
      const names = missing.map((k) => tr(`fields.${k}`)).join(', ')
      updateTrack(id, {
        status: 'error',
        error: tr('editor.missingRequired', { fields: names }),
        skipReason: undefined,
        stage: undefined,
      })
      return 'failed'
    }
    return track
  }

  const jobMetaOf = (track: TrackItem): TrackMetadata =>
    withCachedQualityTag(
      clearHiddenProvenance(
        sanitizeMeta(effectiveMeta(track, settings?.customFields ?? []), {
          trim: settings?.trimWhitespace ?? true,
          zeroPad: settings?.zeroPadTrack ?? true,
        }),
        settings?.visibleFields ?? DEFAULT_FIELDS,
      ),
      track,
      queryClient,
      settings?.importFields,
    )

  // The single point where the Default format setting becomes a real format. It has
  // to happen here, per track: 'source' is meaningless to the main process, and
  // sending `undefined` would make it read the setting itself and see 'source' too.
  // The Editor already seeds the rule into any format it sends, so a format
  // received here is explicit and must travel untouched; only the branch that read
  // the setting applies keep. processAll pins the batch decision via the parameter.
  const jobFormatOf = (
    track: TrackItem,
    formatOverride: FormatSetting | undefined,
    keepMp3: boolean | undefined,
    formatChosen: boolean | undefined,
    keepLibraryFormat: boolean | undefined,
  ) => {
    const pickedFormat = formatOverride ?? settings?.outputFormat ?? 'aiff'
    const keep = keepMp3 ?? (formatOverride === undefined && (settings?.keepMp3Sources ?? false))
    // An imported track keeps its own format unless the user picked one by hand, which
    // is what formatOverride carries (see the comment above) except in a batch: that
    // pins the setting as an override too, so it says whether the pick was by hand.
    const jobFormat = resolveJobFormat(
      pickedFormat,
      track.inputPath,
      'aiff',
      keep,
      isLibraryTrack(track),
      formatChosenFor(track, formatChosen ?? formatOverride !== undefined, !!keepLibraryFormat),
      cachedSpectrumOf(queryClient, track.inputPath)?.codec,
    )
    return { pickedFormat, keep, jobFormat }
  }

  // The conversion itself, with no batch bracketing — processAll's loop calls this
  // directly (never the exported processOne below) so a run of any size still produces
  // exactly one begin/end pair, not one per track.
  const runOne = useStableCallback(
    async (
      id: string,
      formatOverride?: FormatSetting,
      normalizeOverride?: NormalizeConfig,
      overwriteOverride?: boolean,
      destinationOverride?: Destination,
      declickOverride?: DeclickConfig,
      keepMp3?: boolean,
      formatChosen?: boolean,
      lossyReplaceConfirmed?: boolean,
      // A library track beside a loose one in the run keeps its own format: the format picked
      // is the loose tracks' (see keepsLibraryFormat).
      keepLibraryFormat?: boolean,
    ): Promise<BatchOutcome> => {
      const ready = await readyTrack(id)
      if (typeof ready === 'string') return ready
      const track = ready
      const { pickedFormat, keep, jobFormat } = jobFormatOf(
        track,
        formatOverride,
        keepMp3,
        formatChosen,
        keepLibraryFormat,
      )
      // 'source' promises to keep each file in its own format; a file whose format
      // resolveJobFormat can't express (Surco imports .opus/.ogg/.oga/.aac/.mp4,
      // none of which have an OutputFormat) has nothing to keep it as. Converting it
      // anyway would fall back to a fixed format and, under overwrite, delete the
      // original once the fallback landed in its place — the opposite of what 'source'
      // means. Skipping is the only way to honor the promise: if the format can't be
      // kept, the file isn't touched. A concrete format pick is a deliberate override,
      // so it still converts normally.
      if (pickedFormat === 'source' && !hasFormatEquivalent(track.inputPath)) {
        updateTrack(id, {
          status: 'idle',
          stage: undefined,
          skipReason: tr('trackList.skipReason.noEquivalentFormat'),
        })
        onFormatSkipped?.(track.listLabel)
        return 'skipped'
      }
      // A library track converted to another format is copied out of the library unless
      // Replace in library is picked: main writes it as a loose job with that destination.
      const copy = copyOutOfLibrary(track, jobFormat, destinationOverride)
      // Otherwise a library track has no destination: main updates it where it is, or
      // converts it in its own folder, so none of the destination facets travel with it.
      const library = isLibraryRow(track) && !copy
      // A destination override expands to the full facet set: main falls back to
      // Settings per facet, so sending only the changed flag would mix the pick with
      // whatever the settings say for the rest. The explicit overwrite pin still wins
      // (a batch pinned it before the destination existed as an override).
      const destination = copy ? fromDestination(copy) : looseFacets(destinationOverride)
      const overwriteOriginal =
        overwriteOverride ?? destination?.overwriteOriginal ?? settings?.overwriteOriginal
      const keptBesideOriginal =
        !library &&
        keep &&
        jobFormat !== pickedFormat &&
        !overwriteOriginal &&
        (destination?.convertBesideOriginal ?? settings?.convertBesideOriginal ?? false) &&
        !processesAudio(jobAudio(track, normalizeOverride, declickOverride, settings))
      if (keptBesideOriginal) {
        updateTrack(id, {
          status: 'idle',
          stage: undefined,
          skipReason: tr('trackList.skipReason.keptAsIs'),
        })
        onKeptAsIs?.(track.listLabel)
        return 'skipped'
      }
      // Asked again now that the checks above have waited on the disk.
      if (isHeld?.(id)) return refuseHeld(id)
      // Re-processing an edited (stale) track resets the Apple Music state too, since
      // the file it referred to is being rewritten — the user may want to add it again.
      // musicPersistentId deliberately survives the reset: it is what turns that next
      // add (manual or automatic) into a sync of the existing library copy.
      updateTrack(id, {
        status: 'processing',
        error: undefined,
        errorDetail: undefined,
        skipReason: undefined,
        stage: undefined,
        format: jobFormat,
        musicStatus: undefined,
        musicError: undefined,
        keptInPlace: undefined,
      })
      let level = normalizeFor(track, normalizeOverride)
      let sideUnmeasured = false
      if (settleDial && track.normalize?.wholeSide) {
        const cancelled = new Promise<'cancelled'>((resolve) => {
          settlingRef.current.set(id, () => resolve('cancelled'))
        })
        const settled = await Promise.race([settleDial(track, runRef.current), cancelled])
        settlingRef.current.delete(id)
        if (settled === 'cancelled') {
          updateTrack(id, {
            status: 'idle',
            stage: undefined,
            skipReason: tr('trackList.skipReason.cancelled'),
          })
          return 'skipped'
        }
        sideUnmeasured = settled === undefined
        level = settled ?? { ...track.normalize, mode: 'none' }
      }
      const stray = strayTags(track, settings?.customFields ?? [])
      const meta = jobMetaOf(track)
      const loaded = diskMeta(track)
      // Default to the source file's own name: users expect "load and convert" to keep
      // their filename. A metadata-derived name is used when the editor's "Regenerate from
      // metadata" button (or a manual edit) set track.outputName, or — with auto-apply on —
      // derived live from the pattern when no manual name was set. A manual edit still wins.
      const autoName = settings?.autoApplyFilename
        ? renderOutputName(settings.filenameFormat, meta)
        : ''
      const typedName = track.outputName?.trim()
      const outputName = typedName || autoName || track.fileName
      // Before the job, not after: an in-place export renames over this very file, and
      // Windows refuses that while the player's surco:// stream still holds it open —
      // the conversion failed with "another program is using this file", the other
      // program being Surco. Called unconditionally because whether the export lands
      // in place is main's decision (resolveOutputTarget), unknown here until the
      // result comes back — by which point the rename has already had to succeed.
      // Releasing a file no export rewrites costs only a pause until reclaimFile hands
      // it back below, so the safe default is to release whenever it matches.
      // Awaited, not fired and forgotten: tearing down the <audio> element merely asks
      // Chromium to cancel, and the descriptor dies in main some time later. v0.83.4
      // called this without waiting and users still hit the error — just intermittently,
      // "it works on the third or fourth try", which is what a lost race looks like.
      await releaseFile?.(track.inputPath)
      const withCover = await withMusicCover(track, updateTrack)
      const replacesPath = track.replaceDone ? undefined : track.replacesPath
      const reviewAgainst = replacesPath ? undefined : await formerCopyOf(track)
      ranDestinations.current.set(id, destinationOverride)
      let moved = false
      try {
        const result = await convertTouchingMusic(
          {
            id: track.id,
            inputPath: track.inputPath,
            outputName,
            meta,
            ...coverSourceOf(withCover),
            removeCover: track.coverRemoved,
            clearExtras: track.metaCleared,
            foreignRemoved:
              stray.length > 0 ? [...(track.foreignRemoved ?? []), ...stray] : track.foreignRemoved,
            metaUnread: track.metaReadFailed || undefined,
            format: jobFormat,
            normalize: normalizeForJob(track, level),
            declick: declickForJob(track, declickFor(track, declickOverride)),
            trim: track.trim,
            ...(library
              ? {
                  library: true as const,
                  // Never a new Music entry from the library button. One the track already
                  // has keeps being updated through its id, under the Settings word.
                  ...(!track.musicPersistentId && { addToAppleMusic: false }),
                  ...(lossyReplaceConfirmed && { lossyReplaceConfirmed: true as const }),
                }
              : {
                  overwriteOriginal: overwriteOverride ?? destination?.overwriteOriginal,
                  addToAppleMusic: destination?.addToAppleMusic,
                  keepOutputCopy:
                    destination &&
                    (destination.keepOutputCopy ||
                      (destination.addToAppleMusic &&
                        !!settings?.addToAppleMusic &&
                        !!settings.keepOutputCopy)),
                  convertBesideOriginal: destination?.convertBesideOriginal,
                  ...(copy && { copyOutOfLibrary: true as const }),
                }),
            previousOutputPath: track.outputPath,
            previousOutputIdentity: track.outputIdentity,
            ...(loaded && { ratingLoaded: loaded.rating ?? '' }),
            // A copy never touches the Music entry nor the playlists staged on the library
            // row: they stay staged for a later Update or Replace.
            musicPersistentId: copy ? undefined : track.musicPersistentId,
            // Where the copy being replaced lives, so rekordbox repoints from the path it
            // has indexed rather than from a download folder it has never seen.
            replacesPath,
            reviewAgainst,
            replacesLabel: track.replacesLabel,
            ...(!copy && jobPlaylists(track)),
            programs: track.programs,
          },
          !!settings?.addToAppleMusic,
        )
        // The user declined to overwrite a conflicting file: nothing was written, so
        // leave the track convertible (idle) rather than marking it done or failed.
        if (result.skipped) {
          updateTrack(id, {
            status: 'idle',
            stage: undefined,
            skipReason: tr('trackList.skipReason.conflictDeclined'),
          })
          return 'skipped'
        }
        // Converted, but the requested loudness normalization couldn't be measured, so the
        // file went out at its original level — tell the user rather than letting it pass.
        if (result.tagsOnly) tagsOnlyRuns.current.add(id)
        else tagsOnlyRuns.current.delete(id)
        // Main was asked for no gain, so it has none to report missing.
        if (sideUnmeasured) result.normalizeSkipped = true
        if (result.normalizeSkipped) onNormalizeSkipped?.(track.listLabel)
        // Repaired clicks are the feature's visible proof-of-work, so the count is
        // surfaced; a clean track stays quiet (see onDeclicked's contract).
        if (result.declickedSamples) onDeclicked?.(track.listLabel, result.declickedSamples)
        if (result.oldMusicCopyKept) onOldMusicCopyKept?.(result.oldMusicCopyKept)
        if (result.originalKept) onOriginalKept?.(track.listLabel)
        if (result.originalHeldBy?.length)
          onOriginalHeld?.(track.listLabel, result.originalHeldBy, result.tagsOnly === true)
        if (result.nameHeldBy) onNameHeld?.(track.listLabel, result.nameHeldBy)
        if (result.musicNameLeftMarked) onMusicNameLeftMarked?.(track.listLabel)
        // Record the config main actually applied — same fallback processTrack uses
        // when the job carries none — so the stale check compares against reality.
        const patch = exportedPatch(
          track,
          result,
          sideUnmeasured
            ? track.normalize && { ...track.normalize, sideUnmeasured: true }
            : (level ?? normalizeApplied(track, normalizeOverride, settings?.normalize)),
          declickApplied(track, declickOverride, settings?.declick),
          !!copy || !!result.libraryHeld,
        )
        if (result.libraryHeld) {
          // The row is a library one from here on, where a retry with no destination would
          // replace the master this run left alone.
          ranDestinations.current.set(
            id,
            folderOf(result.outputPath) === folderOf(track.inputPath) ? 'beside' : 'folder',
          )
          const wantedMusic =
            isMacOS() &&
            jobFormat !== 'flac' &&
            (destination?.addToAppleMusic ?? settings?.addToAppleMusic)
          const wantedPlaylists = Object.values(track.playlists ?? {}).some((p) => p?.targets)
          if (replacesPath || track.musicPersistentId || wantedMusic || wantedPlaylists)
            onLibraryCopied?.(track.listLabel)
        }
        // Main found a library using a file the job did not mark and kept it in its folder.
        // The row says so in a state of its own, and from now on wears the library button.
        const kept = result.keptInPlace
        // Rows that loaded the same source would point at the file Originals now holds.
        if (result.sourceRetired) {
          const old = sameFileKey(track.inputPath)
          const twins = tracksRef.current
            .filter(
              (t) =>
                t.id !== id &&
                t.status !== 'processing' &&
                [t.inputPath, t.outputPath].some((p) => !!p && sameFileKey(p) === old),
            )
            .map((t) => t.id)
          if (twins.length > 0) removeTracks?.(twins, true)
        }
        updateTrack(id, {
          ...patch,
          nameHeld: result.nameHeldBy ? fileNamePart(outputName) : undefined,
          ...(kept && { keptInPlace: kept, held: kept }),
          // Main copied a file a library lists that the job did not mark: the row wears the
          // library button from the next press on, as the held answer would make it.
          ...(result.libraryHeld && { held: result.libraryHeld }),
          verification: settleVerification(
            id,
            result.verification,
            tracksRef.current.find((t) => t.id === id)?.verification,
          ),
        })
        if (track.trim && 'trim' in patch) onTrimBaked?.(id, track.trim)
        if (result.appleMusicFailed) {
          updateTrack(id, {
            musicStatus: 'error',
            musicError: result.appleMusicErrorKey
              ? tr(`errors.${result.appleMusicErrorKey}`)
              : tr('editor.appleMusicError'),
          })
          onAppleMusicFailed?.(track.listLabel)
        }
        // Every conversion replaces the file at the output path, so probes cached for
        // it (the before/after comparison's waveform/loudness of a previous export)
        // describe bytes that no longer exist — without eviction a re-export keeps
        // showing the old output as "after". An in-place export additionally rewrote
        // the source, so its (possibly different, when renamed) path is evicted too.
        removeAnalysisQueries(queryClient, [result.outputPath])
        wroteRef.current += 1
        if (result.inPlace && !result.tagsOnly) rewroteAudioRef.current = wroteRef.current
        if (result.replaceShift || (result.outputPath && result.outputPath !== track.inputPath))
          queryClient.invalidateQueries({ queryKey: REPLACED_QUERY })
        if (result.outputPath && result.outputPath !== track.inputPath) movedRef.current += 1
        // "Apple Music only" can move the row too: to the copy Music landed (exportedPatch).
        const movedTo =
          result.inPlace || result.sourceRetired ? result.outputPath : result.musicLandedPath
        moved = !!movedTo && movedTo !== track.inputPath
        if (movedTo) {
          removeAnalysisQueries(queryClient, [track.inputPath])
          // The row's frozen label and the file's own artwork describe the bytes this
          // export just overwrote, so re-read them from the file at its final (possibly
          // renamed) path. Awaited so a batch's rows settle in order, but never allowed
          // to fail the conversion: the file is written either way and this only repaints.
          await refreshTrackFromDisk?.(id, movedTo).catch(() => {})
        }
        // The file was written and the row now follows it; only the Engine DJ add failed,
        // which still fails the track so it is never taken for in the library.
        if (result.engineDjError) {
          const message = mainErrorMessage(
            new Error(result.engineDjError),
            tr,
            tr('editor.processError'),
          )
          updateTrack(id, { status: 'error', error: message, errorDetail: result.engineDjError })
          onProcessError?.(message, track.listLabel, result.engineDjError)
          return 'failed'
        }
        return 'converted'
      } catch (e) {
        const marked = splitNameLeftMarked(e instanceof Error ? cleanIpcError(e.message) : '')
        if (marked.left) onMusicNameLeftMarked?.(track.listLabel)
        const raw = marked.message
        if (errorKeyOf(raw) === 'conversionCancelled') {
          updateTrack(id, {
            status: 'idle',
            stage: undefined,
            skipReason: tr('trackList.skipReason.cancelled'),
          })
          return 'skipped'
        }
        // The held-file case keeps its own string: it is matched on a marker embedded
        // mid-message (renameRetry stamps it ahead of the OS error it wraps), not on
        // the leading key mainErrorMessage reads.
        const message = isFileInUseMessage(raw)
          ? tr('editor.fileInUseError')
          : mainErrorMessage(marked.left ? new Error(raw) : e, tr, tr('editor.processError'))
        updateTrack(id, {
          status: 'error',
          error: message,
          errorDetail: raw,
          stage: undefined,
          // Main refuses this only for a file a library uses: pressed before the row's own
          // answer arrived, it now wears the library button and the next press asks first.
          ...(errorKeyOf(raw) === 'lossyReplaceUnconfirmed' && { held: 'listed' as const }),
        })
        onProcessError?.(message, track.listLabel, raw)
        return 'failed'
      } finally {
        if (!moved) reclaimFile?.(track.inputPath)
      }
    },
  )

  const askToCloseReached = useStableCallback(
    async (ids: string[], copies: (track: TrackItem) => boolean): Promise<void> => {
      // A replaced file is read too (its cues are copied to the new one), so the programs that
      // hold IT must close as well: Serato 5 only writes cues into the file when it quits.
      // A copy out of the library writes nothing a program reads, nor is added to one, so
      // "applies when rekordbox closes" would be false for it.
      const reached = ids.flatMap((id) => {
        const track = tracksRef.current.find((t) => t.id === id)
        return track && !copies(track) ? [track] : []
      })
      if (reached.length === 0) return
      const paths = reached.flatMap((track) => [
        track.inputPath,
        ...(track.replacesPath ? [track.replacesPath] : []),
      ])
      const programs = await window.api.conversionPrograms(paths).catch(() => [])
      if (programs.length > 0) await askToApply(programs).catch(() => {})
    },
  )

  // The Editor's convert button and ⌘⏎ call this directly — the only entry point that
  // reaches a conversion without going through processAll's loop. ffmpeg.ts records a
  // Traktor patch for every conversion unconditionally, so a standalone call needs its
  // own begin/end pair to flush exactly what it produced: without one, the patch either
  // gets swept into whatever OTHER batch happens to flush next (misattributing this
  // track to that run) or, if no batch follows, sits until resetNmlPatches silently
  // drops it. The end goes in finally for the same reason processAll's does — a throw
  // out of runOne must still close the batch, or the patch leaks into the next run.
  const processOne = useStableCallback(
    async (
      id: string,
      formatOverride?: FormatSetting,
      normalizeOverride?: NormalizeConfig,
      overwriteOverride?: boolean,
      destinationOverride?: Destination,
      declickOverride?: DeclickConfig,
      keepMp3?: boolean,
      lossyReplaceConfirmed?: boolean,
    ): Promise<BatchOutcome> => {
      await askToCloseReached(
        [id],
        (track) =>
          !!copyOutOfLibrary(
            track,
            jobFormatOf(track, formatOverride, keepMp3, undefined, undefined).jobFormat,
            destinationOverride,
          ),
      )
      window.api.beginConversionBatch()
      runRef.current += 1
      try {
        return await runOne(
          id,
          formatOverride,
          normalizeOverride,
          overwriteOverride,
          destinationOverride,
          declickOverride,
          keepMp3,
          undefined,
          lossyReplaceConfirmed,
        )
      } finally {
        const flushed = window.api.endConversionBatch()
        rereadMovedSources(flushed)
        rereadReachedCollections(flushed)
      }
    },
  )

  // Update rewrites the tags and cover of the copy the library already plays, at its exact path
  // and in its own format, and leaves its audio and the open file alone: the DJ programs and
  // Apple Music hold that copy by its path, with cues set against its samples. The open row
  // only shows the job running and then gets its own state back, since its file is untouched.
  const updateLibraryCopy = useStableCallback(
    async (id: string, copy: LibraryCopyRef): Promise<BatchOutcome> => {
      const format = keptFormatOf(copy.path)
      if (!format) return 'skipped'
      // Asked before the row is read, as processOne does: the dialog can stay open as long as
      // the DJ likes, and a conversion run on the row meanwhile must find it processing, and
      // its result must not be painted over by a state read before it.
      const programs = await window.api.conversionPrograms([copy.path]).catch(() => [])
      if (programs.length > 0) await askToApply(programs).catch(() => {})
      window.api.beginConversionBatch()
      try {
        const ready = await readyTrack(id)
        if (typeof ready === 'string') return ready
        const track = ready
        const { status, stage } = track
        const restore = (): void => updateTrack(id, { status, stage })
        updateTrack(id, { status: 'processing', stage: undefined })
        try {
          await releaseFile?.(copy.path)
          const withCover = await withMusicCover(track, updateTrack)
          const result = await convertTouchingMusic(
            {
              id: track.id,
              inputPath: copy.path,
              outputName: baseName(copy.path).replace(/\.[^.]+$/, ''),
              meta: jobMetaOf(track),
              ...coverSourceOf(withCover),
              removeCover: track.coverRemoved,
              format,
              tagsInPlace: true,
              // The settings' own fallback (main/settings.ts) keeps the shape main expects; only
              // the mode matters, and it never measures or changes the copy's level.
              normalize: {
                ...(settings?.normalize ?? {
                  mode: 'none',
                  targetLufs: -14,
                  truePeakDb: -1,
                  peakDb: -1,
                }),
                mode: 'none',
              },
              declick: { mode: 'off', noise: 'off' },
              overwriteOriginal: false,
              convertBesideOriginal: false,
              keepOutputCopy: true,
              addToAppleMusic: !!copy.musicPersistentId,
              musicPersistentId: copy.musicPersistentId,
            },
            !!settings?.addToAppleMusic,
          )
          restore()
          if (result.skipped) return 'skipped'
          wroteRef.current += 1
          if (result.appleMusicFailed) onAppleMusicFailed?.(track.listLabel)
          if (result.engineDjError) {
            const message = mainErrorMessage(
              new Error(result.engineDjError),
              tr,
              tr('editor.processError'),
            )
            onProcessError?.(message, track.listLabel, result.engineDjError)
            return 'failed'
          }
          onLibraryCopyUpdated?.(track.listLabel)
          return 'converted'
        } catch (e) {
          restore()
          const marked = splitNameLeftMarked(e instanceof Error ? cleanIpcError(e.message) : '')
          if (marked.left) onMusicNameLeftMarked?.(track.listLabel)
          const raw = marked.message
          if (errorKeyOf(raw) === 'conversionCancelled') return 'skipped'
          const message = isFileInUseMessage(raw)
            ? tr('editor.fileInUseError')
            : mainErrorMessage(marked.left ? new Error(raw) : e, tr, tr('editor.processError'))
          onProcessError?.(message, track.listLabel, raw)
          return 'failed'
        } finally {
          reclaimFile?.(copy.path)
        }
      } finally {
        const flushed = window.api.endConversionBatch()
        rereadMovedSources(flushed)
        rereadReachedCollections(flushed)
      }
    },
  )

  // Pushes an already-converted track into Apple Music by hand, the escape hatch
  // for when the automatic add is off. A track whose previous add stored a
  // persistent ID is synced onto that library copy instead of imported again —
  // which also means it needs no output file, so the action works in "Apple Music
  // only" mode where the conversion kept none. The meta is sanitized exactly as
  // the conversion does so the library entry matches the file; musicStatus drives
  // the button's adding/added/error states without disturbing the track's own
  // status.
  const addTrackToAppleMusic = useStableCallback(async (id: string): Promise<void> => {
    const track = tracksRef.current.find((t) => t.id === id)
    if (!track || track.musicStatus === 'adding') return
    const { musicPersistentId, outputPath } = track
    if (!musicPersistentId && !outputPath) return
    updateTrack(id, { musicStatus: 'adding', musicError: undefined })
    const meta = sanitizeMeta(track.meta, {
      trim: settings?.trimWhitespace ?? true,
      zeroPad: settings?.zeroPadTrack ?? true,
    })
    try {
      let persistentId: string | undefined
      let musicOp: MusicOp = 'added'
      if (musicPersistentId) {
        persistentId = await window.api.updateAppleMusic({
          persistentId: musicPersistentId,
          outputPath,
          meta,
          ...coverSourceOf(track),
        })
        // The library copy was deleted in Music (update found nothing): re-add the file so
        // it lands back in the library, instead of falsely reporting "added" on a track
        // that's gone. Mirrors the automatic convert path's update-or-add fallback.
        if (persistentId) musicOp = 'updated'
        if (!persistentId && outputPath) {
          persistentId = await window.api.addToAppleMusic({
            outputPath,
            meta,
            ...coverSourceOf(track),
          })
        }
      } else if (outputPath) {
        persistentId = await window.api.addToAppleMusic({
          outputPath,
          meta,
          ...coverSourceOf(track),
        })
      }
      updateTrack(id, {
        musicStatus: 'added',
        musicOp,
        musicPersistentId: persistentId ?? musicPersistentId,
      })
      // A check that read Music before this add is read again for the entry it made.
      if (persistentId && track.verification?.checks.some((c) => c.place === 'appleMusic'))
        void window.api.verifyMusicAdded(id, persistentId).catch(() => {})
    } catch (e) {
      updateTrack(id, {
        musicStatus: 'error',
        musicError: mainErrorMessage(e, tr, tr('editor.appleMusicError')),
      })
    }
  })

  // Adds every selected track to Apple Music in turn — the multi-select counterpart of
  // the per-track button, reusing the same single-track add (which skips ones not yet
  // converted) so the two paths can never drift. Runs through the shared batch state:
  // the same cancel that stops a convert-all stops
  // it between adds (an in-flight AppleScript add still finishes, like a conversion).
  const addAllToAppleMusic = useStableCallback(async (ids: string[]): Promise<void> => {
    if (batchingRef.current) return
    batchingRef.current = true
    cancelBatchRef.current = false
    setBatching(true)
    // Drop any lingering convert summary so its banner doesn't overlap this sweep.
    setBatchSummary(null)
    setBatchProgress({ done: 0, total: ids.length })
    try {
      let done = 0
      for (const id of ids) {
        if (cancelBatchRef.current) break
        await addTrackToAppleMusic(id)
        done += 1
        setBatchProgress({ done, total: ids.length })
      }
    } finally {
      batchingRef.current = false
      setBatching(false)
      // Back to zero, not left at {N,N}: the done/total pools into the top bar with the
      // other sweeps, and a finished batch must stop contributing to that fraction.
      setBatchProgress({ done: 0, total: 0 })
    }
  })

  const processAll = useStableCallback(
    async (
      targets: TrackItem[],
      formatOverride?: FormatSetting,
      normalizeOverride?: NormalizeConfig,
      destinationOverride?: Destination,
      declickOverride?: DeclickConfig,
      again?: boolean,
      lossyReplaceConfirmed?: boolean,
    ): Promise<void> => {
      if (batchingRef.current) return
      // Same completeness gate as the count/button: incomplete tracks aren't attempted (and
      // so aren't marked failed) — they stay flagged in the list for the user to finish.
      const ids = eligibleForBatch(
        targets,
        requiredFieldsOf(settings),
        settings?.customFields,
        again,
      )
      // Pin the settings that decide what a conversion DOES to the user's files: every
      // queued track converts under the settings the run started with, so a Settings
      // change mid-batch can't fork the run into another format or into unconfirmed
      // in-place rewrites. The rest (covers, destinations) stays live-read.
      const pinnedFormat: FormatSetting | undefined = formatOverride ?? settings?.outputFormat
      const pinnedKeep = batchKeepMp3(
        formatOverride,
        settings?.outputFormat ?? 'aiff',
        settings?.keepMp3Sources ?? false,
      )
      const loose = holdsLooseTrack(targets)
      const destination = runDestination(loose, destinationOverride)
      // A destination override IS the overwrite decision for the whole run (its facet
      // set includes overwriteOriginal), so the setting-derived pin only applies when
      // no destination was picked.
      const pinnedOverwrite = destination ? undefined : settings?.overwriteOriginal
      cancelBatchRef.current = false
      runningIdsRef.current = ids
      const running = new Set(ids)
      const skippedBefore = tracksRef.current.filter(
        (t) => t.skipReason !== undefined && running.has(t.id),
      )
      if (skippedBefore.length > 0)
        patchTracks(
          skippedBefore.map((t) => t.id),
          { skipReason: undefined },
        )
      const notStarted = new Set(ids)
      const markCancelled = (): void => {
        if (notStarted.size === 0) return
        const left = tracksRef.current.filter((t) => notStarted.has(t.id) && t.status === 'idle')
        notStarted.clear()
        if (left.length > 0)
          patchTracks(
            left.map((t) => t.id),
            { skipReason: tr('trackList.skipReason.cancelled') },
          )
      }
      batchingRef.current = true
      await askToCloseReached(
        ids,
        (track) =>
          !!copyOutOfLibrary(
            track,
            jobFormatOf(track, pinnedFormat, pinnedKeep, formatOverride !== undefined, loose)
              .jobFormat,
            destination,
          ),
      )
      // A fresh run: let main forget any "apply to the rest" conflict choice the last batch
      // left, so this one starts asking again rather than reusing a stale decision.
      window.api.beginConversionBatch()
      runRef.current += 1
      setBatching(true)
      setBatchSummary(null)
      setBatchProgress({ done: 0, total: ids.length })
      let done = 0
      let results: BatchOutcome[] = []
      try {
        // Convert several tracks at once instead of one-at-a-time: ffmpeg spawns an
        // independent child per track, so a bulk run overlaps them up to CONVERT_CONCURRENCY.
        // The Apple Music add stays serialized in the main process (Music imports one file at
        // a time anyway), so this speeds up the ffmpeg-bound work without piling osascripts on
        // Music. Cancel is checked per task rather than breaking a loop: an already-running
        // conversion can't be aborted, but every not-yet-started one bails as 'skipped'.
        results = await mapWithConcurrency(ids, concurrency, async (id) => {
          if (cancelBatchRef.current) {
            markCancelled()
            return 'skipped'
          }
          notStarted.delete(id)
          // runOne, not processOne: this loop is already inside processAll's own
          // begin/end pair, and calling the bracketed processOne here would open and
          // close a batch per track, flushing (and rewriting collection.nml) 300 times
          // over a 300-track run instead of the one write batching exists to produce.
          const outcome = await runOne(
            id,
            pinnedFormat,
            normalizeOverride,
            pinnedOverwrite,
            destination,
            declickOverride,
            pinnedKeep,
            formatOverride !== undefined,
            lossyReplaceConfirmed,
            loose,
          )
          done += 1
          setBatchProgress({ done, total: ids.length })
          return outcome
        })
      } finally {
        batchingRef.current = false
        setBatching(false)
        runningIdsRef.current = []
        // Same zeroing as addAllToAppleMusic: a finished batch must leave the pooled
        // top-bar fraction, or the bar sticks at 100% and skews every later sweep.
        setBatchProgress({ done: 0, total: 0 })
        // cancelBatchRef is still true here when the user stopped the run — the next
        // batch resets it — so the summary can say which kind of end this was.
        const written = ids.filter((_, i) => results[i] === 'converted')
        setBatchSummary({
          ...summarizeBatch(results),
          cancelled: cancelBatchRef.current,
          ...(written.length > 0 &&
            written.every((id) => tagsOnlyRuns.current.has(id)) && { updatedOnly: true }),
        })
        // In the finally, not after: a cancelled or failed run must still flush main's
        // recorded Traktor patches, or they linger and get applied to the collection
        // during the NEXT batch instead.
        const flushed = window.api.endConversionBatch()
        rereadMovedSources(flushed)
        rereadReachedCollections(flushed)
      }
      // After the summary, never mid-run: a run that converted nothing (all skipped or
      // failed) is no moment of value, so asking for support then would read as nagware.
      if (results.includes('converted')) onConversion?.()
      const converted = ids.filter((_, i) => results[i] === 'converted')
      if (converted.length > 0) onBatchConverted?.(converted)
    },
  )

  const cancelBatch = useStableCallback((): void => {
    cancelBatchRef.current = true
    // Killing a job that already finished is a documented no-op in main, so this
    // can fire for every id the run started with without checking which are done.
    for (const id of runningIdsRef.current) cancelOne(id)
  })

  // Cancel a single in-flight conversion — the editor's convert button uses this so a
  // long single convert has the escape a batch always had. The job is keyed by track id
  // (processTrack passes id: track.id), and killing a finished job is a main-side no-op,
  // so the caller can fire this without racing the completion.
  const cancelOne = useStableCallback((id: string): void => {
    settlingRef.current.get(id)?.()
    window.api.cancelJob(id)
  })

  const retryVerification = useStableCallback(async (id: string): Promise<void> => {
    const checks = tracksRef.current.find((t) => t.id === id)?.verification?.checks ?? []
    const converts = checks.some(
      (c) => (c.place === 'file' || c.place === 'appleMusic') && c.state === 'mismatch',
    )
    const writes = checks.flatMap((c) =>
      c.place !== 'file' &&
      c.place !== 'appleMusic' &&
      (c.state === 'pending' || c.state === 'mismatch')
        ? [c.place]
        : [],
    )
    if (!converts && writes.length > 0) await askToApply(writes)
    const answer = await window.api.retryVerification(id)
    if (answer !== 'rerun-job') return
    const track = tracksRef.current.find((t) => t.id === id)
    const pick = rememberedPick?.(id)
    // The editor's library button copies next to the original unless another pick was made
    // by hand, and only a hand pick is remembered: a retry with none must not retire the master.
    const destination = ranDestinations.current.has(id)
      ? ranDestinations.current.get(id)
      : (pick?.destination ?? (track && isLibraryRow(track) ? 'beside' : undefined))
    await processOne(id, pick?.format ?? track?.format, undefined, undefined, destination)
  })

  // A row that leaves the list takes its last run with it, as App's other per-track memories do.
  const forgetTracks = useCallback((ids: string[]): void => {
    for (const id of ids) ranDestinations.current.delete(id)
  }, [])

  const isConverting = useStableCallback((id: string): boolean => {
    const track = tracksRef.current.find((t) => t.id === id)
    return (
      runningIdsRef.current.includes(id) ||
      track?.status === 'processing' ||
      track?.musicStatus === 'adding'
    )
  })

  return {
    processOne,
    forgetTracks,
    updateLibraryCopy,
    processAll,
    retryVerification,
    addTrackToAppleMusic,
    addAllToAppleMusic,
    batching,
    isConverting,
    batchProgress,
    batchSummary,
    cancelBatch,
    cancelOne,
  }
}
