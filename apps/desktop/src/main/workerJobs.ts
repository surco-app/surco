import { measureOtherAudio, type OtherAudioShift } from '../shared/analysisShift'
import { autoCue, type TasteTrack, type TunedTaste } from '../shared/autoCue'
import type { ReplaceShift } from '../shared/replaceShift'
import type { BpmResult, KeyResult, TrackCues, TrackMetadata } from '../shared/types'
import type { TrackProfile } from '../shared/vinylCompare'
import { auditGrid, type BeatGridFit, fitBeatGrid, type GridAuditRun } from './beatGrid'
import { type FullScan, killScansFor, runChannelScan } from './channelScan'
import { detectClicks } from './clickDetect'
import { runCueWaveFine } from './cueWaveFine'
import { runCueWaveWords } from './cueWaveWords'
import { type EngineReadName, runEngineRead } from './engineReads'
import { type BandSpec, sliceLevels } from './fftLevels'
import { prependFlacId3 } from './flacFinderCover'
import { readGenreFrame, setGenreFrame } from './genreFrame'
import { bandEnergiesDb } from './hfShelf'
import type { VolumeNames } from './macVolumeName'
import { detectKey } from './musicalKey'
import {
  type OwnAnalysisJob,
  type OwnAnalysisRun,
  runAnalysisWaves,
  runOwnAnalysis,
} from './ownAnalysis'
import { versionMatch } from './pairLag'
import type { QueueOp } from './rekordboxQueueOps'
import { type RekordboxReadName, runRekordboxRead } from './rekordboxReads'
import type { AnalysisWaves } from './rekordboxWaveWrite'
import { masterShiftOf, type ReplaceWindow, replaceShiftOf } from './replaceShiftMeasure'
import { readSeratoTrackCues } from './seratoCues'
import type { SeratoLibraryRoot } from './seratoLibrary'
import { runSeratoRead, type SeratoReadName } from './seratoReads'
import { carrySeratoCues, type SeratoCarryOutcome, setSeratoMarkers } from './seratoTags'
import {
  type FieldWrite,
  groupingHome,
  heldComment,
  setTagFields,
  type TagFieldChange,
  tagFieldsHeld,
} from './tagFieldSet'
import { snapshotTagsOrNull } from './tagSnapshot'
import {
  type CueShift,
  carryUnmanagedTags,
  copyCueFrames,
  copyCuesFromFlac,
  copyCuesToFlac,
  type Id3Values,
  readCoverAndNumbers,
  readId3Values,
  readTagLibFields,
  readUserTextValues,
  setFlacComment,
  shiftFlacCues,
  type TagLibRead,
  type UserTextValues,
  writeTags,
} from './tags'
import { detectBpm } from './tempo'
import { planTraktorBatch, type TraktorBatchPlan } from './traktorBatchPlan'
import { runTraktorRead, type TraktorReadName } from './traktorReads'
import { trackProfile } from './vinylProfile'
import type { VirtualdjRoot } from './virtualdjLibrary'
import { runVirtualdjRead, type VirtualdjReadName } from './virtualdjReads'
import { computePeaks } from './waveform'

// The CPU-bound work that must never run on the main process's event loop: the
// BPM/key DSP crunches hundreds of FFTs per track, and TagLib rewrites a whole
// 100MB+ AIFF synchronously when it grows the ID3 header. Each job is plain
// structured-cloneable data so it can cross a worker_threads boundary.
export type WorkerJob =
  | { type: 'seratoTrackCues'; contentIds: string[] }
  | { type: 'seratoRead'; roots: SeratoLibraryRoot[]; name: SeratoReadName; arg: unknown }
  | { type: 'virtualdjRead'; roots: VirtualdjRoot[]; name: VirtualdjReadName; arg: unknown }
  | { type: 'engineRead'; dir: string; name: EngineReadName; arg: unknown }
  | { type: 'traktorRead'; file: string; bootVolume: string; name: TraktorReadName; arg: unknown }
  | {
      type: 'traktorBatchPlan'
      nml: string
      ops: QueueOp[]
      bootVolume: string
      now: Date
      disks: VolumeNames
    }
  | { type: 'fftBands'; slices: Uint8Array[]; specs: BandSpec[]; sampleRateHz: number }
  | { type: 'rekordboxRead'; path: string; key?: string; name: RekordboxReadName; arg: unknown }
  | { type: 'bpm'; pcm: Float32Array; sampleRate: number }
  // Loads onnxruntime-web lazily (see embedPcm) so only a worker that embeds ever pays for it.
  | { type: 'embedding'; assetsDir: string; pcm: Float32Array }
  | { type: 'beatGrid'; pcm: Float32Array; sampleRate: number }
  | { type: 'vinylProfile'; pcm: Float32Array; sampleRate: number }
  | {
      type: 'gridAudit'
      pcm: Float32Array
      sampleRate: number
      beats: number[]
      leadMs: number
      withFit: boolean
    }
  | { type: 'key'; pcm: Float32Array; sampleRate: number }
  | { type: 'versionMatch'; a: Float32Array; b: Float32Array; reachSec: number }
  | { type: 'shelf'; pcm: Float32Array; sampleRate: number }
  // The click detector's second-difference scan over the whole native-rate side (~21M
  // samples): one O(n) pass, but big enough to jank the surco:// audition it fires during,
  // so it runs here like the other reductions rather than on the main event loop.
  | { type: 'clicks'; pcm: Float32Array; sampleRate: number }
  // The waveform envelope's max-abs reduction to peak buckets. Runs on every play and most
  // section opens (priority 'high'), so keeping its full-length walk off the main event loop
  // matters most of all — it fires right as surco:// starts streaming. buckets defaults to
  // the overview grid; the deep-zoom window passes its own.
  | { type: 'waveformPeaks'; pcm: Float32Array; buckets?: number }
  | {
      type: 'writeTags'
      file: string
      meta: TrackMetadata
      coverPath?: string
      removeCover?: boolean
      // Carries this file's cue frames over in the same TagLib save, sparing
      // the separate copyCueFrames rewrite (see tags.ts). cueShift re-anchors
      // them when a trim moved the audio underneath.
      cueSource?: string
      cueShift?: CueShift
      // The "clear metadata" intent: wipe the rating too (see writeTags).
      clearExtras?: boolean
      // The specific third-party tags the inspector's user marked for deletion.
      foreignRemoved?: string[]
      // The m4a was written from cueSource, whose atoms it should keep.
      carryAtoms?: boolean
    }
  | { type: 'copyCueFrames'; source: string; dest: string; shift?: CueShift }
  // FLAC's armored cue comment survives the re-encode on its own; only a trim
  // needs it re-anchored, and the decode/shift/encode is another TagLib rewrite.
  | { type: 'shiftFlacCues'; file: string; shift?: CueShift }
  // ffmpeg's flac muxer writes the comment as DESCRIPTION; moving it to COMMENT is another
  // TagLib save on the whole file (see setFlacComment).
  | {
      type: 'setFlacComment'
      file: string
      comment: string
      multiFrom?: string
      removed?: string[]
    }
  // The source's tags Surco does not manage, back in an MP3, AIFF, WAV or M4A ffmpeg wrote:
  // another TagLib save on the whole file (see carryUnmanagedTags).
  | { type: 'carryUnmanagedTags'; source: string; dest: string; owned: string[] }
  // An ID3 source encoded to FLAC: the cues have to be re-armored across tag families,
  // which is another TagLib rewrite and so belongs off the main process too.
  | { type: 'copyCuesToFlac'; source: string; dest: string; shift?: CueShift }
  | { type: 'copyCuesFromFlac'; source: string; dest: string; shift?: CueShift }
  // The Finder-covers ID3 prepend rewrites the whole FLAC synchronously, so it runs
  // off the main process's event loop like the other TagLib passes.
  | { type: 'prependFlacId3'; file: string; meta: TrackMetadata; coverPath: string }
  // The native-rate clip/channel scan: spawns ffmpeg and streams ~32M samples through a
  // per-block reducer. ffmpegPath and channels ride the job as data because the worker has
  // no `app`/binaries to resolve them; running it here keeps that reduction off the main
  // process's event loop (the one worker job that is async — it awaits the decode).
  | {
      type: 'channelScan'
      input: string
      ffmpegPath: string
      channels: number
      timeoutMs: number
      singleThread?: boolean
    }
  // Stops the scan above for one file: the shared decode's last consumer went away (the
  // user browsed past the track), so the child must stop burning a core rather than run to
  // completion holding a limiter slot. A job rather than a signal because an AbortSignal
  // does not survive the structured clone into the worker.
  | { type: 'killChannelScan'; input: string }
  | {
      type: 'cueWaveWords'
      input: string
      ffmpegPath: string
      sampleRate: number
      timeoutMs: number
    }
  | {
      type: 'cueWaveFine'
      input: string
      ffmpegPath: string
      sampleRate: number
      channels: number
      timeoutMs: number
    }
  // The whole analysis Surco writes for rekordbox: two decodes (the grid's at 11025 Hz, the
  // waveforms' at the file's rate up to 48 kHz), the grid, key and every waveform. Sweep work,
  // so its ffmpeg runs on one thread at below-normal priority. It runs on a thread of its own
  // (ownAnalysisThread.ts), never in the shared pool, and the caller queues it through
  // analysisLimiter at 'low', so its decodes wait behind those of the track the user looks at.
  | ({ type: 'ownAnalysis' } & OwnAnalysisJob)
  // The waveforms alone of a track relocated onto today's audio, saved by the DJ: one decode at
  // the file's rate up to 48 kHz, and every waveform over it.
  | ({ type: 'analysisWaves' } & OwnAnalysisJob)
  | { type: 'setTagFields'; file: string; changes: TagFieldChange[] }
  | { type: 'setSeratoMarkers'; file: string; payload: Uint8Array }
  | {
      type: 'carrySeratoCues'
      source: string
      dest: string
      trimMs: number
      carry: boolean
      strip: boolean
      shiftMs: number
      fallback?: { source: string; trimMs: number }
    }
  | { type: 'genreFrame'; file: string }
  | { type: 'setGenreFrame'; file: string; changes: TagFieldChange[] }
  | { type: 'tagFieldsHeld'; file: string; changes: TagFieldChange[] }
  | { type: 'heldComment'; file: string }
  | { type: 'groupingHome'; file: string }
  | { type: 'tagLibRead'; file: string }
  // Every value of a source's multi-value ID3 frames, which a save keeps (see keepId3Values).
  | { type: 'id3Values'; file: string }
  // Every value of its multi-value TXXX, which a custom field keeps (see keepCustomValues).
  | { type: 'userTextValues'; file: string }
  // The activity panel's before/after tag snapshot, a full synchronous TagLib parse.
  | { type: 'tagSnapshot'; file: string }
  // The self-check's cover and M4A numbers, read beside that snapshot.
  | { type: 'verifyTagExtras'; file: string }
  | { type: 'tuneDrops'; tracks: TasteTrack[] }
  | { type: 'replaceShift'; head: ReplaceWindow | null; tail: ReplaceWindow | null }
  | { type: 'masterShift'; old: Float32Array; current: Float32Array }
  // Up to 135 ms on a 10 min track under load, over the 100 ms the main process may block.
  | { type: 'analysisShift'; was: Uint16Array; now: Uint16Array }

export type WorkerJobResult =
  | Record<string, TrackCues | null>
  | number
  | Map<string, number>
  | BpmResult
  | BeatGridFit
  | TrackProfile
  | GridAuditRun
  | KeyResult
  | number[]
  | string[]
  | FieldWrite[]
  | boolean[]
  | boolean
  | string
  | { peaks: number[]; rms: number[] }
  | FullScan
  | Uint16Array
  | Uint8Array
  | TagLibRead
  | Id3Values
  | UserTextValues
  | TunedTaste
  | { cover: boolean; track: number; bpm: number }
  | { raw: string; info?: string }
  | SeratoCarryOutcome
  | ReplaceShift
  | Float32Array
  | OwnAnalysisRun
  | AnalysisWaves
  | TraktorBatchPlan
  | OtherAudioShift

export function runWorkerJob(job: WorkerJob): WorkerJobResult | Promise<WorkerJobResult> {
  switch (job.type) {
    case 'seratoTrackCues':
      return readSeratoTrackCues(job.contentIds)
    case 'seratoRead':
      return runSeratoRead(job.roots, job.name, job.arg as never) as unknown as WorkerJobResult
    case 'virtualdjRead':
      return runVirtualdjRead(job.roots, job.name, job.arg as never) as unknown as WorkerJobResult
    case 'engineRead':
      return runEngineRead(job.dir, job.name, job.arg as never) as unknown as WorkerJobResult
    case 'traktorRead':
      return runTraktorRead(
        job.file,
        job.bootVolume,
        job.name,
        job.arg as never,
      ) as unknown as WorkerJobResult
    case 'traktorBatchPlan':
      return planTraktorBatch(job.nml, job.ops, job.bootVolume, job.now, job.disks)
    case 'fftBands':
      return sliceLevels(job.slices, job.specs, job.sampleRateHz)
    case 'rekordboxRead':
      return runRekordboxRead(
        job.path,
        job.key,
        job.name,
        job.arg as never,
      ) as unknown as WorkerJobResult
    case 'channelScan':
      return runChannelScan(
        job.input,
        job.ffmpegPath,
        job.channels,
        job.timeoutMs,
        job.singleThread ?? false,
      )
    case 'cueWaveWords':
      return runCueWaveWords(job.input, job.ffmpegPath, job.sampleRate, job.timeoutMs)
    case 'cueWaveFine':
      return runCueWaveFine(job.input, job.ffmpegPath, job.sampleRate, job.channels, job.timeoutMs)
    case 'ownAnalysis':
      return runOwnAnalysis(job)
    case 'analysisWaves':
      return runAnalysisWaves(job)
    case 'killChannelScan':
      killScansFor(job.input)
      return null
    case 'embedding':
      return import('./embeddingEngine').then((engine) => engine.embedPcm(job.assetsDir, job.pcm))
    case 'beatGrid':
      return fitBeatGrid(job.pcm, job.sampleRate)
    case 'vinylProfile':
      return trackProfile(job.pcm, job.sampleRate)
    case 'gridAudit':
      return {
        ...auditGrid(job.pcm, job.sampleRate, job.beats, job.leadMs),
        minutes: job.pcm.length / job.sampleRate / 60,
        fit: job.withFit ? fitBeatGrid(job.pcm, job.sampleRate) : null,
      }
    case 'bpm':
      return detectBpm(job.pcm, job.sampleRate)
    case 'key':
      return detectKey(job.pcm, job.sampleRate)
    case 'versionMatch':
      return versionMatch(job.a, job.b, job.reachSec)
    case 'shelf':
      return bandEnergiesDb(job.pcm, job.sampleRate)
    case 'replaceShift':
      return replaceShiftOf(job.head, job.tail)
    case 'masterShift':
      return masterShiftOf(job.old, job.current)
    case 'analysisShift':
      return measureOtherAudio(job.was, job.now)
    case 'clicks':
      return detectClicks(job.pcm, job.sampleRate)
    case 'waveformPeaks':
      return computePeaks(job.pcm, job.buckets)
    case 'writeTags':
      writeTags(
        job.file,
        job.meta,
        job.coverPath,
        job.removeCover,
        job.cueSource,
        job.cueShift,
        job.clearExtras,
        job.foreignRemoved,
        job.carryAtoms,
      )
      return null
    case 'copyCueFrames':
      copyCueFrames(job.source, job.dest, job.shift)
      return null
    case 'shiftFlacCues':
      shiftFlacCues(job.file, job.shift)
      return null
    case 'setFlacComment':
      setFlacComment(job.file, job.comment, job.multiFrom, job.removed)
      return null
    case 'carryUnmanagedTags':
      carryUnmanagedTags(job.dest, job.source, job.owned)
      return null
    case 'copyCuesToFlac':
      copyCuesToFlac(job.source, job.dest, job.shift)
      return null
    case 'copyCuesFromFlac':
      copyCuesFromFlac(job.source, job.dest, job.shift)
      return null
    case 'setTagFields':
      return setTagFields(job.file, job.changes)
    case 'setSeratoMarkers':
      setSeratoMarkers(job.file, job.payload)
      return null
    case 'carrySeratoCues':
      return carrySeratoCues(job.source, job.dest, job)
    case 'genreFrame':
      return readGenreFrame(job.file)
    case 'setGenreFrame':
      return setGenreFrame(job.file, job.changes)
    case 'tagFieldsHeld':
      return tagFieldsHeld(job.file, job.changes)
    case 'heldComment':
      return heldComment(job.file)
    case 'groupingHome':
      return groupingHome(job.file)
    case 'tagLibRead':
      return readTagLibFields(job.file)
    case 'id3Values':
      return readId3Values(job.file)
    case 'userTextValues':
      return readUserTextValues(job.file)
    case 'tagSnapshot':
      return snapshotTagsOrNull(job.file)
    case 'verifyTagExtras':
      return readCoverAndNumbers(job.file)
    case 'tuneDrops':
      return autoCue.tuneDropTaste(job.tracks)
    case 'prependFlacId3':
      prependFlacId3(job.file, job.meta, job.coverPath)
      return null
  }
}
