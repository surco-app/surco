import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  access,
  copyFile,
  constants as fsConstants,
  open,
  readFile,
  stat,
  unlink,
} from 'node:fs/promises'
import { constants as osConstants, setPriority, tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { promisify } from 'node:util'
import log from 'electron-log/main'
import { processesAudio } from '../shared/audioProcessing'
import { composeMeta } from '../shared/composeAccents'
import { beyondVersionReach, SAME_MASTER_CORRELATION, VERSION_GAP_SEC } from '../shared/copyVersion'
import { customTagName } from '../shared/customFields'
import { DEFAULT_DECLICK, declickCacheSuffix, declickFilter } from '../shared/declick'
import { errorKeyOf, errorWithKey } from '../shared/errorKeys'
import { formatMatchesInput, isMp4File } from '../shared/format'
import { forcedInputArgs } from '../shared/inputFormat'
import { bpmText } from '../shared/metadata'
import { formatRatingTag, starsToRating, starsToWmpRating } from '../shared/rating'
import type { ReplaceShift } from '../shared/replaceShift'
import { SIDE_LEVEL_STEP_SEC } from '../shared/sideCuts'
import { MANAGED_ALIASES, TAG_FIELDS } from '../shared/tagFields'
import { trimFilter } from '../shared/trim'
import type {
  BpmResult,
  ConversionQuality,
  CoverRead,
  DeclickConfig,
  DuplicatePair,
  ForeignTag,
  KeyResult,
  LimiterGlimpse,
  LoudnessResult,
  MetaRead,
  MetaTextKey,
  Mp3Quality,
  MusicReviewField,
  NormalizeConfig,
  OutputFormat,
  PairFacts,
  PairProbe,
  ReviewRawFields,
  TrackMetadata,
  TrackProperties,
  TrashEntry,
  TrimRange,
  WaveformResult,
  WaveformScan,
} from '../shared/types'
import { cachedAnalysis, LOUDNESS_NAMESPACE, peekAnalysis } from './analysisCache'
import { isAbortError } from './analysisCancel'
import { currentAnalysisLane } from './analysisLane'
import type { BeatGridFit, GridAuditRun } from './beatGrid'
import { ffmpegPath, ffprobePath } from './binaries'
import type { FullScan } from './channelScan'
import { automaticCueOffsetOfFiles, replacedCueOffsetOfFiles } from './cueCalibration'
import {
  BAND_WIDTH_HZ,
  bandFrequencies,
  type CutoffResult,
  detectCutoff,
  detectResolution,
  detectUpsample,
  FINE_BAND_WIDTH_HZ,
  fineBandFrequencies,
  fineBandsShowWall,
  plateauDb,
  type Resolution,
  steepestFineStep,
  UPSAMPLE_MIN_NYQUIST_HZ,
  UPSAMPLE_PROBE_ABOVE_HZ,
  UPSAMPLE_PROBE_BELOW_HZ,
} from './cutoff'
import { declickRepairedArgs, parseDeclickedSamples, parseProgressSeconds } from './declick'
import { isPcmOverrun, slimDecodeError } from './decodeError'
import type { PairMeasure } from './duplicateReplace'
import { WINDOW_SAMPLES, WINDOWS } from './embeddingEngine'
import { stripPaths } from './errorReport'
import { floatsFrom } from './ffmpegStream'
import { measureBands } from './fftBands'
import { carryFlacBlocks } from './flacCarry'
import {
  detectFftKnee,
  detectFlatShelf,
  BAND_START_HZ as SHELF_BAND_START_HZ,
  BAND_WIDTH_HZ as SHELF_BAND_WIDTH_HZ,
} from './hfShelf'
import { isSameFile } from './inplace'
import { landOverTrashed } from './landOverTrashed'
import { glimpseColumns, pickCeilingWindow } from './limiterGlimpse'
import { isMissingInputError } from './missingInput'
import { absorbMp3HeadJunk, mp3GaplessSeconds } from './mp3Head'
import { recordNmlPatch } from './nmlBatch'
import {
  astatsArgs,
  dcRemovalFilter,
  EBUR128_SUMMARY,
  ebur128MeasureArgs,
  limitedLoudnormFilter,
  limitsPeaks,
  loudnormFilter,
  loudnormMeasuredFrom,
  parseAstatsChannels,
  parseEbur128Measured,
  parsePeakLevel,
  peakChannelFilter,
  peakGainDb,
  peakLevelArgs,
  reachesTargetLinearly,
  resampleTo,
  volumeFilter,
} from './normalize'
import { discardBackup, keepOriginal } from './originalKeeper'
import {
  bestLag,
  correlationAt,
  PAIR_MIN_SECONDS,
  PAIR_RATE,
  PAIR_SILENT_RMS,
  PAIR_WINDOW_SECONDS,
  VERSION_RATE,
} from './pairLag'
import { recordRekordboxRepoint } from './rekordboxBatch'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import { rekordboxRepointFor } from './rekordboxRepointFor'
import { isMp4, rekordboxShiftOfFile } from './rekordboxTimeline'
import { removeTemp, renameWithRetry, rescuePath } from './renameRetry'
import { replacedCueShift, traktorReplaceShift } from './replaceCueShift'
import {
  MASTER_RATE,
  REPLACE_HEAD_AT_SECONDS,
  REPLACE_REACH_SECONDS,
  REPLACE_TAIL_BEFORE_END_SECONDS,
  REPLACE_WINDOW_SECONDS,
  type ReplaceWindow,
  reviewShiftOf,
} from './replaceShiftMeasure'
import { carryRiffChunks } from './riffCarry'
import type { SeratoCarryOutcome } from './seratoTags'
import { getSettings } from './settings'
import { createSharedScan } from './sharedScan'
import { readTagFormats } from './tagFormats'
import {
  type CueShift,
  dropsForeignCues,
  type Id3Values,
  keepCustomValues,
  keepId3Values,
  keepsCuesInId3,
  preservesCuesInPlace,
  readCueTree,
  type ShownList,
  type TagLibRead,
  type UserTextValues,
} from './tags'
import { TEMPO_SAMPLE_RATE } from './tempo'
import { tmpName } from './tmp'
import { audioShare } from './trailingTags'
import type { NmlPatch } from './traktorNml'
import { digestCodec, type PcmDigest, pcmDigest, pcmTimeoutMs } from './verifyPcm'
import { WAVEFORM_BUCKETS, WAVEFORM_SAMPLE_RATE } from './waveform'
import { isMalformedInputError, repairWav } from './wavRepair'
import { runInWorker, signalWorkers } from './worker'

// Re-exported so the existing main-process imports (index.ts, tests) keep their
// path; the canonical definition lives in shared/ so the renderer can use it too.
export { formatMatchesInput } from '../shared/format'

const execFileAsync = promisify(execFile)

// Analysis decodes are CPU background work: a "Analizar calidad" sweep can put a dozen
// ffmpeg processes on the cores at once (each spectrum spawns three), and at normal OS
// priority they time-slice against the renderer and the surco:// audio stream, so the
// UI stutters and playback crackles while the spectrum builds. Spawning each child
// below-normal lets the scheduler preempt it for the UI the moment they compete; with
// no contention (machine otherwise idle) it still runs full speed, so sweep throughput
// is unchanged. Best-effort: setPriority can lose a race with a child that exits
// immediately, and Windows may deny it — a normal-priority decode is a fine fallback.
// Cancel has no way to reach an already-running conversion otherwise: the caller
// hands in this hook to learn the child the moment it spawns and register a way
// to kill it (see activeConversions.ts). Not an execFile option — pulled out of
// opts before the rest reaches execFileAsync, which would reject an unknown key.
interface RunOpts {
  onChild?: (child: { kill: (signal: string) => void }) => void
  [key: string]: unknown
}

const backgroundThreads = (file: string, args: string[]): string[] =>
  file === ffmpegPath && currentAnalysisLane() === 'low' && args.includes('-i')
    ? ['-threads', '1', ...args]
    : args

// execFile rejects the moment an abort kills its child, not when the child has gone: a
// cancel that returned then would leave ffmpeg still holding the file, which on Windows
// blocks the rename of the next one. Callers settle only once the process has exited.
const exited = (child: ChildProcess | undefined): Promise<void> =>
  !child || child.pid === undefined || child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise((resolve) => child.once('close', () => resolve()))

const niceDecode = (file: string, args: string[], opts?: RunOpts) => {
  const { onChild, ...execOpts } = opts ?? {}
  // A bound or an abort must end the child, and SIGTERM does not always: on Linux an ffmpeg
  // blocked opening a source that never answers (a fifo with no writer, a stalled mount)
  // takes SIGTERM as a request, the open restarts, and the promise waits for an exit that
  // never comes. Windows already ends the child outright.
  const started = execFileAsync(file, backgroundThreads(file, args), {
    killSignal: 'SIGKILL',
    ...execOpts,
  } as never)
  const pending = Object.assign(
    started.catch(async (err) => {
      await exited(started.child)
      throw err
    }),
    { child: started.child },
  ) as typeof started
  const pid = pending.child?.pid
  if (pid !== undefined) {
    try {
      setPriority(pid, osConstants.priority.PRIORITY_BELOW_NORMAL)
    } catch {
      // Lowering priority is an optimization, never a requirement: if the child has
      // already exited or the OS denies it, the decode just runs at normal priority.
    }
  }
  // ChildProcess.kill's real signature (NodeJS.Signals | number) is narrower than
  // callers need to know about — activeConversions only ever passes 'SIGTERM',
  // a valid Signals string at runtime, so the plain-string callback type stands.
  if (pending.child) onChild?.(pending.child as unknown as { kill: (signal: string) => void })
  return pending
}

// Spawns ffmpeg/ffprobe, with one recovery: when a call fails because the demuxer
// rejected a malformed input (e.g. a WAV carrying a zero-size LIST chunk), repair a
// temp copy of the offending file and retry once, so a single bad header chunk no
// longer sinks tags, the spectrogram and every other analysis for that track. The
// repair is gated on the error message, so healthy files never reach it (a normal
// non-zero exit just rethrows); repairWav returns null for any arg that isn't a
// fixable WAV, so flags and output paths are skipped and only the source is copied.
// The temp copy is deleted after the retry resolves.
export const run = (async (file: string, args: string[], opts?: RunOpts) => {
  try {
    return await niceDecode(file, args, opts)
  } catch (err) {
    // The file is simply not at that path any more — moved or renamed in Finder, or
    // replaced by a conversion. Stamped so the renderer can say so instead of showing
    // "could not analyse the audio", which blames the music for a stale path. Checked
    // before the repair below because there is nothing to repair: repairWav would open
    // every argument looking for a fixable WAV and find nothing.
    if (isMissingInputError(err)) throw errorWithKey('fileMissing', String(err))
    if (!isMalformedInputError(err)) throw err
    for (let i = 0; i < args.length; i++) {
      const repaired = await repairWav(args[i])
      if (!repaired) continue
      const retry = [...args]
      retry[i] = repaired
      try {
        return await niceDecode(file, retry, opts)
      } finally {
        await unlink(repaired).catch(() => {})
      }
    }
    throw err
  }
}) as typeof execFileAsync &
  ((file: string, args: string[], opts?: RunOpts) => ReturnType<typeof execFileAsync>)

// A stalled network mount (an SMB share that stops responding mid-read) makes an
// ffmpeg/ffprobe decode block forever. Without a bound, the analysisLimiter slot — and
// the renderer's quality-sweep slot awaiting it — never frees, so the whole "Analizar
// calidad" sweep freezes mid-run while CPU falls to idle. execFile's own timeout kills
// the child (SIGKILL) and rejects, so the hung file is dropped and the sweep moves on.
// Generous on purpose: a working decode of a long track over a slow-but-alive drive
// still finishes well under this, while a true stall is effectively infinite. Only the
// analysis reads carry it — conversions can legitimately run for minutes, so they keep
// their unbounded behavior.
export const ANALYSIS_TIMEOUT_MS = 120_000

interface ProbeTags {
  format?: { format_name?: string; tags?: Record<string, unknown> }
  streams?: { codec_type?: string; tags?: Record<string, unknown> }[]
}

// Maps an ffprobe tag dump onto our metadata fields so a freshly loaded track
// arrives pre-filled. Tags live under format.tags for WAV/FLAC/AIFF (and
// stream.tags for some containers); keys vary in case across muxers, so we match
// case-insensitively and accept the common aliases each writer uses. The aliases
// (and the per-field normalization) live in the TAG_FIELDS registry.
// The "N" of an "n/N" number, or '' when the value carries no total.
function totalPart(raw: string): string {
  const [, total] = raw.split('/')
  return total?.trim() ?? ''
}

// "3" and "12" as the "3/12" ID3 and MP4 keep in one tag. A vinyl side position ("A2")
// counts nothing, so it is written alone.
function withTotal(number: string, total: string): string {
  return total && /^\d+$/.test(number) ? `${number}/${total}` : number
}

// The containers whose tags ffprobe reads from ID3, where a TagField's id3Aliases apply.
const ID3_CONTAINER = /^(mp3|aiff|wav)$/
const ID3_ALIASES = new Set(
  TAG_FIELDS.flatMap((f) => f.id3Aliases ?? []).map((a) => a.toLowerCase()),
)
// ffprobe names the iTunes content advisory atom (rtng: 0 none, 1/4 Explicit, 2 Clean)
// `rating`. Surco writes no star rating to MP4, so that value is never stars.
const MP4_CONTAINER = /\bmp4\b/
// ffmpeg reads an MP4's file-type box (ftyp) as these three tags: they name the container,
// not anything a tagger wrote.
const MP4_FILE_TYPE_TAGS = new Set(['major_brand', 'minor_version', 'compatible_brands'])

// Skip the attached-picture stream: FLAC stores the cover's "Cover (front)"
// description as a comment tag on that video stream, which would otherwise be read
// as the track's comment whenever the file carries embedded art.
function probeSources(data: ProbeTags): Record<string, unknown>[] {
  return [
    data.format?.tags,
    ...(data.streams ?? []).filter((s) => s.codec_type !== 'video').map((s) => s.tags),
  ].filter((t): t is Record<string, unknown> => Boolean(t))
}

// First non-empty wins, in `names`' own priority order (see TAG_FIELDS) — not the
// order keys happen to appear in the source object. A file passed between taggers
// can carry a blanked-out higher-priority alias (e.g. an empty DATE) alongside a
// real value in a lower-priority fallback (YEAR); stopping at the first key that
// merely exists, empty or not, would shadow that real data with a blank field.
// Returned as the file spells it; callers trim.
function pickRaw(sources: Record<string, unknown>[], names: string[]): string {
  for (const name of names) {
    for (const tags of sources) {
      for (const [key, value] of Object.entries(tags)) {
        if (key.toLowerCase() !== name) continue
        const raw = String(value ?? '')
        if (raw.trim()) return raw
      }
    }
  }
  return ''
}

const REVIEW_FIELDS: MusicReviewField[] = ['title', 'artist', 'albumArtist', 'album', 'genre']

// The review fields as the probe found them, before the trim tagsFromProbe applies. The
// list review groups "Tides " with "Tides"; every other reader wants them the same.
export function reviewRawFromProbe(data: ProbeTags): ReviewRawFields {
  const sources = probeSources(data)
  const id3 = ID3_CONTAINER.test(data.format?.format_name ?? '')
  const raw: ReviewRawFields = {}
  for (const field of TAG_FIELDS) {
    if (!REVIEW_FIELDS.includes(field.key as MusicReviewField)) continue
    const value = pickRaw(sources, [...field.aliases, ...(id3 ? (field.id3Aliases ?? []) : [])])
    if (value) raw[field.key as MusicReviewField] = value.replaceAll('\0', '')
  }
  return raw
}

// Only the fields whose spelling differs from the trimmed tags, taken from the probe or,
// for a field TagLib filled in, from TagLib.
function reviewRawOf(
  tags: TrackMetadata,
  probed: ReviewRawFields,
  tagLib: () => ReviewRawFields,
): ReviewRawFields | undefined {
  const raw: ReviewRawFields = {}
  for (const field of REVIEW_FIELDS) {
    const value = probed[field] ?? (tags[field] ? tagLib()[field] : undefined)
    if (value !== undefined && value !== tags[field] && value.trim() === tags[field])
      raw[field] = value
  }
  return Object.keys(raw).length > 0 ? raw : undefined
}

export function tagsFromProbe(data: ProbeTags): TrackMetadata {
  const sources = probeSources(data)
  const pick = (...names: string[]): string => pickRaw(sources, names).trim()
  const id3 = ID3_CONTAINER.test(data.format?.format_name ?? '')
  const meta = {} as Record<MetaTextKey, string>
  for (const field of TAG_FIELDS) {
    const raw =
      pick(...field.aliases, ...(id3 ? (field.id3Aliases ?? []) : [])) ||
      totalPart(pick(...(TAG_FIELDS.find((f) => f.withTotal === field.key)?.aliases ?? [])))
    meta[field.key] = field.parse ? field.parse(raw) : raw
  }
  if (MP4_CONTAINER.test(data.format?.format_name ?? '')) meta.rating = ''
  return meta
}

// Parses an `ffmpeg -f ffmetadata` dump into the foreign (unmanaged) tags: every KEY=VALUE
// pair whose name (lowercased) isn't in MANAGED_ALIASES, minus the encoder stamp. The bundled
// ffprobe (4.4.1) doesn't surface a WAV's ID3 TXXX frames, so reading foreign tags from the
// probe JSON missed them; the bundled ffmpeg does expose them, so readMeta reads them this
// way for every format (one code path, no per-container branch).
//
// ffmetadata format: `KEY=VALUE` per line; lines starting with `;` or `#` are comments; a
// value continues onto the next line when it ends with a backslash, and `=`, `;`, `#`, `\`
// and newlines inside a value are backslash-escaped. Only the FFMETADATA1 header line, the
// encoder stamp and the container's own fields are dropped beyond the managed-alias filter.
// `container` is ffprobe's format_name.
export function foreignTagsFromFfmetadata(text: string, container = ''): ForeignTag[] {
  const id3 = ID3_CONTAINER.test(container)
  const mp4 = MP4_CONTAINER.test(container)
  const seen = new Set<string>()
  const foreign: ForeignTag[] = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // The muxer writes the global tags first; a [CHAPTER] or [STREAM] section after them
    // holds its own keys (TIMEBASE, START, END), not the file's. Only the exact header
    // counts: the muxer leaves a "[" in a key unescaped, so a TXXX "[DJ] Notes" is a global.
    if (line === '[CHAPTER]' || line === '[STREAM]') break
    if (line.startsWith(';') || line.startsWith('#') || line.startsWith('FFMETADATA')) continue
    const eq = line.indexOf('=')
    if (eq < 0) continue
    const name = unescapeFfmetadata(line.slice(0, eq))
    let rawValue = line.slice(eq + 1)
    // A trailing unescaped backslash continues the value onto the next line.
    while (rawValue.endsWith('\\') && !rawValue.endsWith('\\\\') && i + 1 < lines.length) {
      rawValue = `${rawValue.slice(0, -1)}\n${lines[++i]}`
    }
    const lower = name.toLowerCase()
    if (lower === 'encoder' || MANAGED_ALIASES.has(lower) || seen.has(lower)) continue
    // On ID3 the dump names the conductor's TPE3 "performer", already read as the field.
    if (id3 && ID3_ALIASES.has(lower)) continue
    if (mp4 && MP4_FILE_TYPE_TAGS.has(lower)) continue
    seen.add(lower)
    foreign.push({ name: detached(name), value: detached(unescapeFfmetadata(rawValue)) })
  }
  return foreign
}

// A copy of text that holds nothing else alive. V8 keeps a slice's whole parent string in
// memory, so a tag name cut from ffmpeg's output kept that output, Traktor's ~450 KB
// TRAKTOR4 blob included, for as long as the row lived.
function detached(text: string): string {
  return Buffer.from(text, 'utf16le').toString('utf16le')
}

// Undoes ffmetadata's backslash-escaping of the reserved characters, so a value or key
// reads back exactly as it was written.
function unescapeFfmetadata(text: string): string {
  return text.replace(/\\([=;#\\\n])/g, '$1')
}

// Reads the foreign tags through ffmpeg's ffmetadata muxer (see foreignTagsFromFfmetadata):
// `-i input -f ffmetadata -` writes the tags to stdout without decoding the audio, so it's
// as cheap as a probe. Best-effort — a failure yields no foreign tags rather than aborting
// the import, matching readMeta's degraded-on-failure contract.
export async function readForeignTags(input: string, container = ''): Promise<ForeignTag[]> {
  try {
    const { stdout } = await run(
      ffmpegPath,
      ['-v', 'error', ...forcedInputArgs(input), '-i', input, '-f', 'ffmetadata', '-'],
      { timeout: ANALYSIS_TIMEOUT_MS },
    )
    return foreignTagsFromFfmetadata(String(stdout), container)
  } catch {
    return []
  }
}

// The container's total duration in seconds, for the track row's time readout.
// Returns null rather than throwing on a missing/unparseable value, so a probe
// failure leaves the row without a time instead of aborting the whole file add
// (which runs this alongside readTags/readCover).
export async function probeDuration(input: string, signal?: AbortSignal): Promise<number | null> {
  try {
    if (extname(input).toLowerCase() === '.mp3') {
      const gapless = await mp3GaplessSeconds(input)
      if (gapless !== null) return gapless
    }
    return (await headerSeconds(input, signal)) ?? (await measureDurationByDecoding(input, signal))
  } catch {
    return null
  }
}

async function headerSeconds(
  input: string,
  signal?: AbortSignal,
  { estimated = true } = {},
): Promise<number | null> {
  const { stdout, stderr } = await run(
    ffprobePath,
    [
      '-v',
      estimated ? 'error' : 'warning',
      '-show_entries',
      'format=duration',
      '-of',
      'json',
      ...forcedInputArgs(input),
      input,
    ],
    { timeout: ANALYSIS_TIMEOUT_MS, signal },
  )
  if (!estimated && String(stderr).includes(BITRATE_ESTIMATE)) return null
  const seconds = Number(JSON.parse(stdout).format?.duration)
  return Number.isFinite(seconds) ? seconds : null
}

// ffprobe's own word that it divided the file size by a bitrate, having no frame or sample
// count: on a VBR MP3 with no Xing frame that is percents off (27.7 s for 30 s, measured).
const BITRATE_ESTIMATE = 'Estimating duration from bitrate'

// The length the header gives, never decoding: null when it gives none or ffprobe could only
// estimate it. For reads made per track of a whole list, where a decode would stall the rest.
// Within ~50 ms of the audio on every format it accepts (an MP3's Xing/VBRI count with LAME's
// delay and padding, an M4A's priming; WAV, AIFF and FLAC exact).
export async function probeHeaderDuration(input: string): Promise<number | null> {
  try {
    if (extname(input).toLowerCase() === '.mp3') {
      const gapless = await mp3GaplessSeconds(input)
      if (gapless !== null) return gapless
    }
    return await headerSeconds(input, undefined, { estimated: false })
  } catch {
    return null
  }
}

// A container with no duration in its header: a FLAC encoded to a pipe (the encoder
// cannot seek back to write the sample count into STREAMINFO), the shape streaming
// rippers and some download services leave. The spectrum probes are placed by duration,
// twelve 3 s windows over the body of the track, and with none they all collapsed onto
// one window at the very start. Measured on a real track (Pray, 7:08): the same audio
// graded 20 kHz clean with its header and 16 kHz "Reprocessed" without it — a verdict
// meant to come from 36 s of music taken from the first three seconds of the intro. A
// user's originals read 10–13 kHz while the copies Surco re-encoded (and so re-headered)
// read a full 22 kHz (17/09/2026). Decoding the whole file once is the price of an
// honest length; it is only paid by files whose header could not say.
async function measureDurationByDecoding(
  input: string,
  signal?: AbortSignal,
): Promise<number | null> {
  try {
    const { stdout } = await run(
      ffmpegPath,
      [
        '-hide_banner',
        '-nostats',
        ...forcedInputArgs(input),
        '-i',
        input,
        '-map',
        '0:a:0',
        '-progress',
        '-',
        '-f',
        'null',
        '-',
      ],
      { timeout: ANALYSIS_TIMEOUT_MS, signal, maxBuffer: 1024 * 1024 * 16 },
    )
    const seconds = decodedDurationSec(String(stdout))
    return seconds !== null && seconds > 0 ? seconds : null
  } catch {
    return null
  }
}

export async function readTags(input: string): Promise<TrackMetadata> {
  const { stdout } = await run(
    ffprobePath,
    [
      '-v',
      'error',
      '-show_entries',
      'format=format_name:format_tags:stream_tags:stream=codec_type',
      '-of',
      'json',
      ...forcedInputArgs(input),
      input,
    ],
    { timeout: ANALYSIS_TIMEOUT_MS },
  )
  const tagLib = await runInWorker<TagLibRead>({ type: 'tagLibRead', file: input })
  return composeMeta(withTagLibRead(input, tagsFromProbe(JSON.parse(stdout)), tagLib))
}

// What the probe can't see, filled from TagLib's view of the same file. readMeta and
// readTags both pass through here: the copy already in the user's library is read with
// readTags, and its Apple Music grouping and stars came back empty while an import of
// the same file showed them.
function withTagLibRead(input: string, tags: TrackMetadata, tagLib: TagLibRead): TrackMetadata {
  // iTunes writes grouping to its own GRP1 frame, which ffprobe/ffmpeg don't surface — so a
  // file re-saved by Apple Music reads back with no grouping. When the probe found none,
  // fall back to reading GRP1 directly through TagLib (ID3 containers only; a no-op elsewhere).
  if (!tags.grouping.trim() && tagLib.grouping) tags.grouping = tagLib.grouping
  withTagLibExtras(input, tags, tagLib.extras)
  if (tagLib.year && ID3_INPUT.test(input)) tags.year = tagLib.year
  withId3Lists(input, tags, tagLib.id3Lists)
  // Same gap for the star rating: ffprobe surfaces FLAC's Vorbis RATING comment but never
  // the ID3 POPM frame, so a track rated in Traktor read back unrated on MP3/AIFF and the
  // editor showed no stars at all. Fall back to reading POPM through TagLib when the probe
  // found no rating (ID3 containers only; a no-op elsewhere).
  if (!tags.rating?.trim() && tagLib.popm) tags.rating = tagLib.popm
  return tags
}

// The containers ffprobe reads only partly (see readTagLibExtras): whatever the probe
// left empty is filled from TagLib's view, and whatever it found stays as found.
const TAGLIB_FILLED_INPUT = /\.(wav|aiff?|m4a|mp4)$/i

function withTagLibExtras(
  input: string,
  tags: TrackMetadata,
  extras: Partial<TrackMetadata>,
): TrackMetadata {
  if (!TAGLIB_FILLED_INPUT.test(input)) return tags
  for (const [field, value] of Object.entries(extras)) {
    const key = field as MetaTextKey
    if (typeof value === 'string' && value && !tags[key]?.trim()) tags[key] = value
  }
  return tags
}

// Every value of a multi-value ID3 frame, over the first one the probe kept (see
// id3ListsOf). Only where the tag the user edits is ID3: a FLAC or M4A reads its own.
const ID3_INPUT = /\.(mp3|aiff?|wav)$/i

function withId3Lists(
  input: string,
  tags: TrackMetadata,
  lists: Partial<TrackMetadata>,
): TrackMetadata {
  return ID3_INPUT.test(input) ? Object.assign(tags, lists) : tags
}

// Pulls the first embedded picture out as a still image (no audio), letting the
// .jpg target drive the encoder so PNG art is transcoded too. ffmpeg exits
// non-zero when the file carries no attached picture. maxPx caps the longer side
// (keeping aspect ratio, never upscaling) for the renderer's display thumbnail.
// `verbatim` copies the picture's own bytes instead of decoding and re-encoding them,
// whatever format they are in; it cannot combine with a cap, which needs the decode.
export function coverArgs(
  input: string,
  output: string,
  maxPx?: number,
  verbatim = false,
): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    ...forcedInputArgs(input),
    '-i',
    input,
    '-an',
    // A music video's first picture is a frame of the video, not its cover.
    ...(isMp4File(input) ? ['-map', '0:v', '-map', '-0:V?'] : ['-map', '0:v:0']),
    '-frames:v',
    '1',
    ...(maxPx
      ? ['-vf', `scale='min(${maxPx},iw)':'min(${maxPx},ih)':force_original_aspect_ratio=decrease`]
      : []),
    ...(verbatim && !maxPx ? ['-c:v', 'copy'] : []),
    output,
  ]
}

const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff])

async function isJpeg(file: string): Promise<boolean> {
  const head = Buffer.alloc(JPEG_MAGIC.length)
  const fh = await open(file, 'r')
  try {
    const { bytesRead } = await fh.read(head, 0, head.length, 0)
    return bytesRead === head.length && head.equals(JPEG_MAGIC)
  } finally {
    await fh.close()
  }
}

// Display-thumbnail cap. The editor's artwork renders at w-40 (160 CSS px → 320 px on a
// 2× retina panel), so 384 keeps it crisp there with margin to spare while cutting the
// per-track base64 the whole crate holds in memory by ~44% vs the old 512 (384²/512²≈0.56)
// — the dominant memory scaler on a big crate. The lightbox loads the full-res original on
// demand, so it never depends on this thumbnail being large.
const COVER_THUMB_PX = 384

// Original size of the attached picture, probed without decoding it.
interface PictureStream {
  width?: number
  height?: number
  disposition?: { attached_pic?: number }
}

// The stream that holds the cover: in an .mp4 the first picture may be the video itself.
function coverStream<T extends PictureStream>(input: string, pictures: T[]): T | undefined {
  return isMp4File(input) ? pictures.find((s) => s.disposition?.attached_pic === 1) : pictures[0]
}

async function probeCoverDims(input: string): Promise<{ width: number; height: number }> {
  try {
    const { stdout } = await run(ffprobePath, [
      '-v',
      'error',
      '-select_streams',
      'v',
      '-show_entries',
      'stream=width,height:stream_disposition=attached_pic',
      '-of',
      'json',
      ...forcedInputArgs(input),
      input,
    ])
    const s = coverStream(input, JSON.parse(stdout).streams ?? [])
    const width = Number(s?.width)
    const height = Number(s?.height)
    return Number.isFinite(width) && Number.isFinite(height)
      ? { width, height }
      : { width: 0, height: 0 }
  } catch {
    return { width: 0, height: 0 }
  }
}

// Full-resolution extract to a temp file, for the WRITE paths (embedding at convert
// time, exporting, dragging out). The renderer's session-long copy is a thumbnail,
// so anything that writes art pulls it fresh from the source. The caller owns the
// returned file's cleanup.
//
// A JPEG is copied out byte for byte. Decoding and re-encoding it, which is what the
// extract did on every pass, cost a user's 85 KB front cover a third of its bytes on an
// update that only meant to refresh the Finder thumbnail (17/09/2026), and each further
// update would have degraded it again. Every consumer is handed a JPEG at a .jpg path,
// so art in any other format still takes the transcode rather than a name that lies.
export async function extractCoverFile(input: string): Promise<string | null> {
  const out = join(tmpdir(), tmpName('cover-full', 'jpg'))
  try {
    await run(ffmpegPath, coverArgs(input, out, undefined, true))
    if (!(await isJpeg(out))) await run(ffmpegPath, coverArgs(input, out))
    return out
  } catch {
    await unlink(out).catch(() => {})
    return null
  }
}

// The full-resolution art as a data URL, for the cover lightbox: the renderer's
// session-long copy is a 512px thumbnail, so viewing the art big pulls the original
// from the source file. A data URL (not the temp path) because the sandboxed
// renderer can't load arbitrary file:// images.
export async function extractCoverDataUrl(input: string): Promise<string | null> {
  const path = await extractCoverFile(input)
  if (!path) return null
  try {
    const buf = await readFile(path)
    return `data:image/jpeg;base64,${buf.toString('base64')}`
  } finally {
    await unlink(path).catch(() => {})
  }
}

export async function extractCover(
  input: string,
  // readMeta already probed the dims from its combined ffprobe, so it passes them in to
  // skip the extra probeCoverDims spawn; the standalone audio:cover handler omits them.
  knownDims?: { width: number; height: number },
): Promise<CoverRead | null> {
  const out = join(tmpdir(), tmpName('cover', 'jpg'))
  try {
    await run(ffmpegPath, coverArgs(input, out, COVER_THUMB_PX))
    const buf = await readFile(out)
    const dims = knownDims ?? (await probeCoverDims(input))
    return { thumbUrl: `data:image/jpeg;base64,${buf.toString('base64')}`, ...dims }
  } catch {
    return null
  } finally {
    await unlink(out).catch(() => {})
  }
}

// A fix that changes how one container reads bumps that container alone: a bump for every
// format sends a whole NAS library back to disk. v7 / light-v2: an MP4's content advisory
// was read as a star rating. v8 / light-v3, .mp4 only: the fields TagLib alone reads were
// missing, and an update would have erased them.
const MP4_FILE = /\.(m4a|m4b|mp4)$/i
const readMetaNamespace = (input: string): string =>
  isMp4File(input) ? 'readmeta-v8' : MP4_FILE.test(input) ? 'readmeta-v7' : 'readmeta-v6'
const readMetaLightNamespace = (input: string): string =>
  isMp4File(input)
    ? 'readmeta-light-v3'
    : MP4_FILE.test(input)
      ? 'readmeta-light-v2'
      : 'readmeta-light-v1'

const FAILED_READ: MetaRead = {
  tags: {} as TrackMetadata,
  duration: null,
  cover: null,
  foreignTags: [],
  failed: true,
}

// A DJ program keeps its own analysis in a foreign tag (Traktor's TRAKTOR4 is ~450 KB per
// file). The renderer only shows the value and only sends the name back, and a list's rows
// cross in one IPC reply: thousands of those blobs killed the main process serializing it.
const FOREIGN_VALUE_MAX = 512

function shownForeignTag(tag: ForeignTag): ForeignTag {
  if (tag.value.length <= FOREIGN_VALUE_MAX) return tag
  return { ...tag, value: `${detached(tag.value.slice(0, FOREIGN_VALUE_MAX))}…` }
}

function composed(result: MetaRead): MetaRead {
  return {
    ...result,
    foreignTags: result.foreignTags.map(shownForeignTag),
    tags: composeMeta(result.tags),
    ...(result.reviewRaw && { reviewRaw: composeMeta(result.reviewRaw) }),
  }
}

// Reads tags, duration and the cover thumbnail in one go for the import path. A single
// ffprobe pulls tags + duration + the art's pixel size, then one ffmpeg extracts the
// thumbnail — two processes instead of the four the separate readTags/probeDuration/
// extractCover calls spawned (each re-probing the same file). Cached on disk keyed by
// path+mtime (see cachedAnalysis): every session reopen re-read this same file uncached,
// so a big library paid 2-4 subprocess spawns per track on every launch. The cover
// thumbnail is a ~384px JPEG data URL (tens of KB), well under the cache's per-entry cap.
export async function readMeta(input: string): Promise<MetaRead> {
  // v4: a WAV's RIFF INFO strings no longer keep their trailing NUL (see tagLibExtrasOf). The
  // namespace is part of the cache key, so without this bump every library already probed
  // would keep serving the value cached before. v5: reads carry reviewRaw, the untrimmed
  // review fields; a v4 entry would leave the list review blind to stray spaces. v6: TagLib
  // reads an ID3v2.3 genre whole instead of splitting it on ';' and '/' (see tags.ts), and a
  // v5 entry would keep serving the genre it read split.
  const result = await cachedAnalysis(readMetaNamespace(input), input, () =>
    readMetaUncached(input),
  )
  if (result) return composed(result)
  // Flagged, not just empty: the caller cannot otherwise tell this fallback from a file
  // that carries no tags, and the row would show a bare file name with no explanation.
  return failedRead(input)
}

async function failedRead(input: string): Promise<MetaRead> {
  const code = await access(input, fsConstants.R_OK).then(
    () => undefined,
    (e: NodeJS.ErrnoException) => e.code,
  )
  if (code === 'ENOENT') return { ...FAILED_READ, missing: true }
  if (code === 'EACCES' || code === 'EPERM') return { ...FAILED_READ, denied: true }
  return FAILED_READ
}

export async function readMetaLight(input: string): Promise<MetaRead & { partial: boolean }> {
  const full = await peekAnalysis<MetaRead>(readMetaNamespace(input), input, { urgent: true })
  if (full) return { ...composed(full), partial: false }
  const light = await cachedAnalysis(readMetaLightNamespace(input), input, () =>
    readMetaUncached(input, false),
  )
  return light
    ? { ...composed(light), partial: true }
    : { ...(await failedRead(input)), partial: false }
}

// What readMeta (or readMetaLight, for a light row) would answer from disk, without ever
// reading the file: null when the read is not cached.
export async function peekMeta(
  input: string,
  light: boolean,
  queue: { urgent?: boolean } = {},
): Promise<(MetaRead & { partial: boolean }) | null> {
  const full = await peekAnalysis<MetaRead>(readMetaNamespace(input), input, queue)
  if (full) return { ...composed(full), partial: false }
  if (!light) return null
  const partial = await peekAnalysis<MetaRead>(readMetaLightNamespace(input), input, queue)
  return partial ? { ...composed(partial), partial: true } : null
}

// The actual probe/decode work behind readMeta, split out so cachedAnalysis can tell a
// successful read (an object, cached) from a failed one (null, never pinned — retried on
// the next call rather than serving the degraded result forever).
async function readMetaUncached(input: string, full = true): Promise<MetaRead | null> {
  try {
    const { stdout, stderr } = await run(
      ffprobePath,
      [
        '-v',
        'warning',
        '-show_entries',
        'format=duration,format_name:format_tags:stream_tags:stream=codec_type,width,height:stream_disposition=attached_pic',
        '-of',
        'json',
        ...forcedInputArgs(input),
        input,
      ],
      { timeout: ANALYSIS_TIMEOUT_MS },
    )
    const data = JSON.parse(stdout)
    const seconds = Number(data.format?.duration)
    const video = coverStream(
      input,
      (data.streams ?? []).filter((s: { codec_type?: string }) => s.codec_type === 'video'),
    )
    const width = Number(video?.width)
    const height = Number(video?.height)
    const dims =
      Number.isFinite(width) && Number.isFinite(height)
        ? { width, height }
        : { width: 0, height: 0 }
    const tags = tagsFromProbe(data)
    const tagLib = await runInWorker<TagLibRead>({ type: 'tagLibRead', file: input })
    withTagLibRead(input, tags, tagLib)
    const reviewRaw = reviewRawOf(tags, reviewRawFromProbe(data), () => tagLib.reviewRaw)
    const estimated = String(stderr).includes(BITRATE_ESTIMATE)
    const measurable = Number.isFinite(seconds)
    const share = measurable && estimated ? await audioShare(input) : 1
    const duration = measurable ? seconds * share : await measureDurationByDecoding(input)
    // Read through ffmpeg, not the ffprobe JSON above: the bundled ffprobe (4.4.1) hides a
    // WAV's ID3 TXXX frames, so foreignTagsFromProbe(data) would miss them. readForeignTags
    // runs its own ffmpeg pass (best-effort) that surfaces them on every container.
    const [cover, foreignTags] = full
      ? await Promise.all([
          extractCover(input, dims),
          readForeignTags(input, data.format?.format_name).then((read) =>
            withForeignLists(read, tagLib.foreignLists),
          ),
        ])
      : [null, []]
    return {
      tags,
      duration,
      ...(share < 1 && { durationWithTags: seconds }),
      cover,
      foreignTags,
      ...(reviewRaw && { reviewRaw }),
    }
  } catch (err) {
    // A probe failure leaves an editable row with no tags/duration/cover — the same
    // degraded state the three granular reads reached when each failed on its own.
    logReadFailure(input, err)
    return null
  }
}

const loggedReadFailures = new Set<string>()
const LOGGED_READ_FAILURES_MAX = 1000

// A user's report carries only error entries, and without this line it showed the refusal to
// write but never which file failed to read nor why. Once per file and reason: a failed read
// is never cached, so each later look at the row reads it again. A moved file is no fault of
// the file, and the row already says it is missing. Only file names leave the reason: ffprobe
// quotes whole paths, the source's or a repaired WAV's temp copy, and a report must not carry
// the DJ's user name and folders. The decoder's address in "[mp3 @ 0x…]" changes on every run
// and would make the same fault look new each time.
function logReadFailure(input: string, err: unknown): void {
  if (errorKeyOf(String((err as Error)?.message)) === 'fileMissing') return
  const stderr = String((err as { stderr?: unknown })?.stderr ?? '').trim()
  const message = String((err as Error)?.message ?? err)
    .split('\n')[0]
    .replace(/^Command failed:.*/, '')
  const timedOut = (err as { killed?: unknown })?.killed === true ? 'timed out' : ''
  const reason = stripPaths(timedOut || firstErrorLine(stderr) || message || 'unknown').replace(
    / @ 0x[0-9a-f]+/g,
    '',
  )
  const key = `${input}\n${reason}`
  if (loggedReadFailures.has(key)) return
  if (loggedReadFailures.size >= LOGGED_READ_FAILURES_MAX) loggedReadFailures.clear()
  loggedReadFailures.add(key)
  log.error(`metadata read failed for ${basename(input)}: ${reason}`)
}

// Every value of the tags ffmpeg listed by one (see foreignListsOf), and the rows it left out.
function withForeignLists(tags: ForeignTag[], lists: ShownList[] = []): ForeignTag[] {
  const byName = new Map(lists.map((list) => [list.name.toLowerCase(), list.value]))
  const listed = new Set(tags.map((tag) => tag.name.toLowerCase()))
  return [
    ...tags.map((tag) => ({ ...tag, value: byName.get(tag.name.toLowerCase()) ?? tag.value })),
    ...lists
      .filter((list) => list.unlisted && !listed.has(list.name.toLowerCase()))
      .map(({ name, value }) => ({ name, value })),
  ]
}

export interface ProbeResult {
  // The stream's codec — what tells a genuine float PCM source (pcm_f32le) apart from
  // a lossy decoder that merely emits float (mp3float/aac), see sourceDepth.
  codecName: string
  sampleFmt: string
  bitsPerRawSample: number
  sampleRate: string
  channels: number
  bitRate?: number
  headerSeconds?: number
}

export async function probeAudio(input: string): Promise<ProbeResult> {
  const { stdout } = await run(
    ffprobePath,
    [
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=codec_name,sample_fmt,bits_per_raw_sample,sample_rate,channels,bit_rate,duration:format=duration',
      '-of',
      'json',
      ...forcedInputArgs(input),
      input,
    ],
    { timeout: ANALYSIS_TIMEOUT_MS },
  )
  const parsed = JSON.parse(stdout)
  const stream = parsed.streams?.[0] ?? {}
  // A stream with no length of its own reports N/A; the container's may still know it.
  const streamSeconds = Number(stream.duration)
  const headerSeconds = streamSeconds > 0 ? streamSeconds : Number(parsed.format?.duration)
  return {
    codecName: String(stream.codec_name ?? ''),
    sampleFmt: stream.sample_fmt ?? 's16',
    bitsPerRawSample: Number(stream.bits_per_raw_sample) || 0,
    sampleRate: String(stream.sample_rate ?? ''),
    channels: Number(stream.channels) || 2,
    bitRate: Number(stream.bit_rate) || undefined,
    headerSeconds: headerSeconds > 0 ? headerSeconds : undefined,
  }
}

// Whether an .mp4 holds a moving picture; its cover, which ffmpeg also lists as video, is not one.
export async function hasMovingPicture(input: string): Promise<boolean> {
  const { stdout } = await run(
    ffprobePath,
    [
      '-v',
      'error',
      '-select_streams',
      'V',
      '-show_entries',
      'stream=index',
      '-of',
      'csv=p=0',
      input,
    ],
    { timeout: ANALYSIS_TIMEOUT_MS },
  )
  return stdout.trim() !== ''
}

interface PropertiesProbe {
  streams?: {
    codec_name?: string
    bits_per_raw_sample?: string
    bits_per_sample?: number
    sample_rate?: string
    channels?: number
    bit_rate?: string
  }[]
  format?: { format_name?: string; bit_rate?: string; size?: string }
}

interface FileStat {
  sizeBytes: number
  createdMs: number | null
  modifiedMs: number | null
}

// Maps an ffprobe stream+format dump and an fs.stat onto the read-only facts shown
// in the Properties panel. Pure so the parsing is unit-tested without spawning
// ffprobe; probeProperties wires the two real sources in.
export function propertiesFromProbe(
  data: PropertiesProbe,
  file: FileStat,
  tagFormats: string[] = [],
): TrackProperties {
  const stream = data.streams?.[0] ?? {}
  const format = data.format ?? {}
  // The container rate counts artwork and tags as audio, so it only stands in for a
  // stream that reports none (FLAC).
  const bitrate = Number(stream.bit_rate) || Number(format.bit_rate)
  return {
    codec: String(stream.codec_name ?? ''),
    container: String(format.format_name ?? '')
      .split(',')[0]
      .trim(),
    sampleRateHz: Number(stream.sample_rate) || 0,
    bitDepth: Number(stream.bits_per_raw_sample) || Number(stream.bits_per_sample) || null,
    channels: Number(stream.channels) || 0,
    bitrateKbps: Number.isFinite(bitrate) && bitrate > 0 ? Math.round(bitrate / 1000) : null,
    sizeBytes: file.sizeBytes,
    createdMs: file.createdMs,
    modifiedMs: file.modifiedMs,
    tagFormats,
  }
}

export async function probeProperties(input: string): Promise<TrackProperties> {
  const { stdout } = await run(
    ffprobePath,
    [
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=codec_name,bits_per_raw_sample,bits_per_sample,sample_rate,channels,bit_rate:format=format_name,bit_rate,size',
      '-of',
      'json',
      ...forcedInputArgs(input),
      input,
    ],
    { timeout: ANALYSIS_TIMEOUT_MS },
  )
  const [s, tagFormats] = await Promise.all([stat(input), readTagFormats(input).catch(() => [])])
  return propertiesFromProbe(
    JSON.parse(stdout),
    {
      sizeBytes: s.size,
      createdMs: s.birthtimeMs || null,
      modifiedMs: s.mtimeMs || null,
    },
    tagFormats,
  )
}

// The source's real sample precision, as the planner reasons about it.
interface SampleDepth {
  float: boolean
  bits: number
  // Whether the samples reach the encoder as float regardless of the depth above. A lossy
  // decode maps to 16-bit integer, but its decoder still emits float, and a reduction from
  // a float chain needs dither — `float` alone stopped saying so once lossy stopped
  // meaning 24-bit, and the flag is read where the dither is decided.
  floatPipeline?: boolean
}

// float=true only for genuine float PCM sources (a field recorder's f32 WAV, a DAW
// bounce): their full precision IS the source's depth and must survive. A lossy
// decoder (mp3float/aac) also hands ffmpeg float samples, but that's an artifact of
// decoding, not source precision: an MP3 stores transform coefficients and has no bit
// depth to preserve at all. Those map to 16-bit — the precision a lossy decode really
// carries. Mapping them to 24 invented precision and tripled the file (a 320k MP3 became
// a 60KB FLAC where 16-bit gives 21KB, measured) for nothing audible, which is how
// "Same as source" came to bloat a converted collection. 16-bit is also integer PCM, so
// the reason float was ruled out (CDJs refuse float WAV) still holds.
function sourceDepth(probe: ProbeResult): SampleDepth {
  if (probe.codecName.startsWith('pcm_f')) return { float: true, bits: 32 }
  if (probe.sampleFmt.startsWith('f')) return { float: false, bits: 16, floatPipeline: true }
  const bits =
    probe.bitsPerRawSample ||
    (probe.sampleFmt.includes('32') ? 32 : probe.sampleFmt.includes('16') ? 16 : 24)
  return { float: false, bits }
}

// Resolves the settings' bit-depth choice against the source: 'source' preserves the
// probed depth exactly, 16 pins it. 24 only ever narrows: padding a 16-bit file to 24
// changes no sound and makes it half again as big, so a source of 24 bits or fewer keeps
// its depth and a float or 32-bit one is written at 24.
// 'corrected' falls through to the source's own depth: the padding case is decided by
// the caller, which has the probe, and reaches here already resolved.
function targetDepth(src: SampleDepth, pin: ConversionQuality['bitDepth']): SampleDepth {
  if (pin === '16') return { float: false, bits: 16 }
  if (pin === '24') return !src.float && src.bits <= 24 ? src : { float: false, bits: 24 }
  return src
}

// Picks a PCM codec for the resolved target depth. Endianness differs by container:
// AIFF stores big-endian samples, WAV (RIFF) little-endian, so the caller passes the
// one its target needs — using the wrong endianness corrupts every sample.
function pcmCodec(depth: SampleDepth, endian: 'be' | 'le'): string {
  if (depth.float) return `pcm_f32${endian}`
  if (depth.bits >= 32) return `pcm_s32${endian}`
  if (depth.bits > 16) return `pcm_s24${endian}`
  return `pcm_s16${endian}`
}

// Builds the ffmpeg -metadata flags for a target, picking each field's muxer name from
// the TAG_FIELDS registry. A FLAC target (vorbis) gets the Vorbis comment names DJ
// software reads; everything else gets the ID3 names. Fields with no id3 name (rating)
// are written by the TagLib pass instead, so they're skipped here, as are empty values.
// Los campos que nombran a quien produjo el fichero de origen (su estudio, su cadena
// de herramientas), no a la obra ni a quien la tiene ahora. ffprobe los reporta en
// minúscula y el muxer de cada formato los traduce a su convención (ENCODED_BY en
// Vorbis, TENC/TSSE en ID3, ITCH/ISFT en RIFF), así que basta nombrarlos una vez.
const SOURCE_PROVENANCE = ['engineer', 'technician', 'software', 'originator', 'product', 'source']

// What other programs measured of the audio itself: Sound Check, ReplayGain, R128 and
// MP3Gain figures, and iTunSMPB, the encoder priming and padding of that very stream.
// Carried onto samples Surco re-encoded, normalized or cut, a player turned the new file up
// or down by the old one's loudness and trimmed its start and end by the old encoder's
// counts, so they ride only an output whose samples are the source's own.
const AUDIO_MEASUREMENTS = [
  'iTunNORM',
  'iTunSMPB',
  'REPLAYGAIN_TRACK_GAIN',
  'REPLAYGAIN_TRACK_PEAK',
  'REPLAYGAIN_ALBUM_GAIN',
  'REPLAYGAIN_ALBUM_PEAK',
  'REPLAYGAIN_REFERENCE_LOUDNESS',
  'R128_TRACK_GAIN',
  'R128_ALBUM_GAIN',
  'MP3GAIN_MINMAX',
  'MP3GAIN_ALBUM_MINMAX',
  'MP3GAIN_UNDO',
]

const argValue = (v: string | undefined): string => (v ?? '').replaceAll('\0', '').trim()

function metadataArgs(meta: TrackMetadata, vorbis: boolean): string[] {
  // ffmpeg copies the source's global metadata into the re-encoded file by default,
  // so every managed field is written even when blank: an empty `-metadata name=`
  // clears the value the user emptied in the editor, which would otherwise resurface
  // from the source. Unmanaged frames (anything outside TAG_FIELDS) are still carried
  // over untouched. rating has no `id3`, so it stays preserve-on-empty (TagLib pass).
  // Each field's read aliases are cleared too (LABEL, ORGANIZATION, ALBUMARTIST2…):
  // the reader falls back to them, so a leftover from a previous tagger would both
  // resurface in the editor after the user emptied the field and show up beside our
  // key as a duplicate in other apps. ffmpeg folds a same-spelling key into the
  // written one at read time regardless of case, so only differing spellings need
  // the explicit clear — and the written name itself must be skipped, or the clear
  // would wipe the value set two arguments earlier.
  const managed = TAG_FIELDS.flatMap((field) => {
    const name = vorbis ? (field.vorbis ?? field.id3) : field.id3
    if (!name) return []
    const own = argValue(field.key === 'bpm' ? bpmText(meta.bpm) : meta[field.key])
    const total = field.withTotal && !vorbis ? argValue(meta[field.withTotal]) : ''
    const value = withTotal(own, total)
    // Extra spellings the same value is written under (Vorbis only): they must be excluded
    // from the clears below, or the alias sweep would erase what was just written.
    const also = vorbis ? (field.vorbisAlso ?? []) : []
    const written = new Set([name.toLowerCase(), ...also.map((n) => n.toLowerCase())])
    const clears = [...field.aliases, ...(vorbis ? [] : (field.id3Aliases ?? []))]
      .filter((alias) => !written.has(alias))
      .flatMap((alias) => ['-metadata', `${alias}=`])
    return [
      '-metadata',
      `${name}=${value}`,
      ...also.flatMap((extra) => ['-metadata', `${extra}=${value}`]),
      ...clears,
    ]
  })
  // The user's own fields, under the upper-case key: TXXX on ID3, a comment on Vorbis. An
  // empty value clears the tag, like an emptied managed field.
  const custom = Object.entries(meta.custom ?? {}).flatMap(([key, value]) => [
    '-metadata',
    `${customTagName(key)}=${argValue(value)}`,
  ])
  return [...managed, ...custom]
}

const AIFF_INPUT = /\.aiff?$/i
const MP3_INPUT = /\.mp3$/i
const WAV_INPUT = /\.wav$/i
const FLAC_INPUT = /\.flac$/i
const M4A_INPUT = /\.(m4a|mp4)$/i
const M4A_OUTPUT = /\.(m4a|mp4)$/i

// The LAME flags each MP3 quality choice maps onto: a fixed CBR bitrate, or a VBR
// preset level for -q:a (V0 ≈ 245 kbps, V2 ≈ 190 kbps).
const MP3_VBR: Partial<Record<Mp3Quality, string>> = { v0: '0', v2: '2' }

// Every quality knob defaults to maximum fidelity: 320 CBR, the source's own bit
// depth and sample rate, ffmpeg's own FLAC effort.
const DEFAULT_QUALITY: ConversionQuality = {
  mp3Quality: '320',
  bitDepth: 'source',
  sampleRate: 'source',
  flacCompression: '5',
}

// The encoder-shaping half of a ConversionPlan — what convertArgs turns into flags.
export interface EncodeArgs {
  codec: string
  bitrate?: string
  // LAME VBR level for -q:a, used instead of a fixed bitrate.
  quality?: string
  // Pins the FLAC/ALAC encoder's input width (-sample_fmt), so a float decode or
  // filter chain can never widen the output past the source/pinned depth.
  sampleFmt?: string
  // Output rate (-ar), present only when the pinned rate differs from the source's.
  sampleRateHz?: number
  // FLAC -compression_level.
  compressionLevel?: string
}

export function convertArgs(
  input: string,
  output: string,
  plan: EncodeArgs,
  meta: TrackMetadata,
  coverPath?: string,
  audioFilter?: string,
  clearExtras?: boolean,
  foreignRemoved?: string[],
  // Whether the user asked for the artwork to go. Without it a re-encode would carry
  // the source's picture across and quietly undo the removal.
  removeCover?: boolean,
): string[] {
  // WAV is a single-stream RIFF container, so ffmpeg refuses to mux an attached
  // picture into it ("WAVE files have exactly one stream"). The cover still
  // reaches Apple Music via AppleScript, so a WAV target simply skips the embed.
  // M4A also skips it: the TagLib pass writes the covr atom (with the rest of the
  // iTunes tags ffmpeg's mp4 muxer can't name), so embedding here would be redundant.
  const embedCover =
    coverPath && !WAV_INPUT.test(output) && !M4A_OUTPUT.test(output) ? coverPath : undefined
  const args = ['-y', ...forcedInputArgs(input), '-i', input]
  if (embedCover) args.push('-i', embedCover)

  args.push('-map', '0:a')
  // A music video updated in its own .mp4 keeps its picture and its subtitles. Capital V leaves
  // the cover out, which the TagLib pass writes.
  if (isMp4File(input) && isMp4File(output))
    args.push('-map', '0:V?', '-c:v', 'copy', '-map', '0:s?', '-c:s', 'copy')
  // The picture's role rides the stream's own "comment" metadata: ffmpeg's flac and id3v2
  // writers look the text up in their picture-type table and write "Other" (type 0) when
  // it is absent, which is how every cover Surco embedded came out. An update meant only
  // to refresh the Finder thumbnail turned a "Front Cover" into "Other" in mp3tag, and
  // the DJ software picks the front cover by that type when a file carries several.
  if (embedCover)
    args.push(
      '-map',
      '1:v',
      '-c:v',
      'copy',
      '-disposition:v:0',
      'attached_pic',
      '-metadata:s:v:0',
      'comment=Cover (front)',
    )
  // No new cover and no removal asked for: carry the source's own picture across, or a
  // conversion whose only job was fixing a title would strip artwork the file already
  // had — "Surco deleted my cover" on an operation that never mentioned covers. The `?`
  // makes it optional, so a source with no picture is not an error. Same container
  // exclusions as embedCover: RIFF refuses a second stream, and M4A's art rides the
  // TagLib pass instead.
  else if (!removeCover && !WAV_INPUT.test(output) && !M4A_OUTPUT.test(output))
    args.push('-map', '0:v?', '-c:v', 'copy', '-disposition:v:0', 'attached_pic')
  // "Empty every metadata field" must reach frames the app never wrote. The default
  // -map_metadata 0 copies the source's global metadata into the re-encode, so a
  // foreign NOTES/COMMENT the app doesn't manage would ride through untouched (only
  // managed fields get an overriding empty tag). -1 copies nothing, leaving just the
  // explicit -metadata flags below. Traktor's cues are re-injected separately, so
  // dropping the carried metadata never costs the beatgrid.
  if (clearExtras) args.push('-map_metadata', '-1')

  // Normalization filter (loudnorm / volume), applied to the audio before encoding.
  if (audioFilter) args.push('-af', audioFilter)
  args.push('-c:a', plan.codec)
  if (plan.bitrate) args.push('-b:a', plan.bitrate)
  if (plan.quality) args.push('-q:a', plan.quality)
  if (plan.sampleFmt) args.push('-sample_fmt', plan.sampleFmt)
  if (plan.sampleRateHz) args.push('-ar', String(plan.sampleRateHz))
  if (plan.compressionLevel) args.push('-compression_level', plan.compressionLevel)
  // ID3 flags are meaningless to the mp4 muxer; the m4a tags are finished by the
  // TagLib pass anyway (ffmpeg still maps the generic names it knows to iTunes atoms).
  if (!M4A_OUTPUT.test(output)) args.push('-write_id3v2', '1', '-id3v2_version', '3')
  // Without bitexact every muxer stamps its own advert into the output — an ENCODER
  // Vorbis comment on FLAC, a TSSE frame on MP3, ISFT on RIFF — which users read as
  // metadata junk they never wrote. The flag only silences those stamps: the MP3
  // Info/LAME gapless header survives (verified against ffmpeg 6.1.1).
  args.push('-fflags', '+bitexact')
  // El usuario marcó estos tags de terceros para borrar en el inspector: un -metadata
  // NOMBRE= vacío los elimina del fichero exportado. Se aplica siempre — es una intención
  // explícita sobre tags concretos, independiente del "borrar todo" (-map_metadata -1, que
  // ya se los lleva por delante cuando está activo, así que estos clears son redundantes
  // pero inofensivos en ese caso). Antes de las escrituras: ffmpeg casa los nombres sin
  // distinguir mayúsculas, y el VinylCondition que se limpia por ser la otra grafía de un
  // campo propio borraba el VINYLCONDITION recién escrito.
  for (const name of foreignRemoved ?? []) args.push('-metadata', `${name}=`)
  // The M4A's content advisory rides -map_metadata 0 as `rating`, which every target
  // format reads back as stars, and its file-type box as three tags naming a container the
  // output is not.
  if (M4A_INPUT.test(input))
    for (const name of ['rating', ...MP4_FILE_TYPE_TAGS]) args.push('-metadata', `${name}=`)
  // -map_metadata 0 carries an ID3 conductor under ffmpeg's name for TPE3, "performer",
  // which a FLAC keeps as a PERFORMER credit beside the CONDUCTOR written below.
  if (ID3_INPUT.test(input) && FLAC_INPUT.test(output))
    for (const name of ID3_ALIASES) args.push('-metadata', `${name}=`)
  args.push(...metadataArgs(meta, FLAC_INPUT.test(output)))
  // FLAC carries the rating as a Vorbis RATING comment (POPM is ID3-only, written
  // by the TagLib pass for the other formats). Steps of 51, matching Traktor.
  // Unlike POPM, this comment round-trips through ffprobe, so an empty field means
  // the file had no (readable) rating or the user erased it — write the empty tag
  // and the leftover is deleted, making "Empty every metadata field" cover the
  // rating too. The other formats stay preserve-on-empty: their POPM is invisible
  // to the probe, so clearing would wipe ratings the user never saw.
  if (output.toLowerCase().endsWith('.flac')) {
    const rating = Number(meta.rating)
    const set = Boolean(meta.rating?.trim()) && rating > 0
    args.push('-metadata', `RATING=${set ? formatRatingTag(rating) : ''}`)
    // The ID3 pass writes the rating under BOTH POPM users (see setRating), and ffmpeg
    // carries the WMP one over to Vorbis as a "RATING WMP" comment. Rewriting only
    // RATING left that copy holding the previous stars, so the two disagreed and the
    // number a program showed depended on which field it happened to read. Same
    // non-linear ramp the ID3 side uses, so both spell the same rating.
    args.push('-metadata', `RATING WMP=${set ? starsToWmpRating(rating) : ''}`)
  }
  // Quién hizo el fichero ANTES de que llegara al usuario. ffmpeg copia la metadata
  // global del origen por defecto (-map_metadata 0) y estos campos quedan fuera de
  // TAG_FIELDS, así que nadie los sobrescribía: djotas (21/09/2026) veía el estudio y
  // la herramienta del dueño anterior en un fichero cuyo título y artista ya eran los
  // suyos, y reaparecían al volver a WAV porque el FLAC intermedio también los llevaba.
  // Medido sobre las 9 rutas wav/mp3/flac: sobreviven los ocho. Se vacían siempre, no
  // solo con clearExtras — una conversión normal produce el fichero del usuario, y la
  // cadena de producción del anterior no forma parte de él. Con clearExtras activo
  // -map_metadata -1 ya se los lleva por delante y estos clears son redundantes.
  for (const name of SOURCE_PROVENANCE) args.push('-metadata', `${name}=`)
  args.push(output)
  return args
}

const LOSSLESS_CODEC = /^(pcm_(?!alaw|mulaw)|flac$|alac$)/

export interface ConversionPlan extends EncodeArgs {
  // A reduction to 16 bits from a wider/float pipeline needs TPDF dither at the
  // requantization (ffmpeg's swresample doesn't dither on its own); convertAudio
  // appends the aresample stage when this is set.
  dither?: boolean
  samplesKept?: true
  // The width the written file stores, when the plan knows it: what the self-check
  // reads back. Absent for lossy targets (no bit depth) and unprobed copies.
  bitDepth?: number
  ext: '.aiff' | '.aif' | '.mp3' | '.wav' | '.flac' | '.m4a' | '.mp4'
}

// Measured with the bundled ffmpeg: FLAC and ALAC store an s32 input at 24 bits whatever
// the source's width, and PCM codecs at their own.
function encodedBits(codec: string, sampleFmt?: string): number | undefined {
  const pcm = /^pcm_[sf](\d+)/.exec(codec)
  if (pcm) return Number(pcm[1])
  return sampleFmt ? (sampleFmt.startsWith('s16') ? 16 : 24) : undefined
}

// A copy stores exactly the source's width, read the way the self-check reads it back.
function copiedBits(probe: ProbeResult): { bitDepth?: number } {
  const bits = probe.bitsPerRawSample || Number(/^pcm_[suf](\d+)/.exec(probe.codecName)?.[1])
  return bits ? { bitDepth: bits } : {}
}

// Decides how to render a source into the chosen output format. A source already in
// the target format is bit-identical, so it stream-copies (instant) and the quality
// knobs deliberately don't apply — re-encoding a file already in the format would
// only degrade (lossy) or destroy (in-place edit) the original. Otherwise it
// encodes, pinning the encoder to the resolved bit depth: PCM codecs for AIFF/WAV
// (big-endian/little-endian respectively), -sample_fmt for FLAC/ALAC — without the
// pin those encoders pick their widest format whenever the decode or a normalize
// filter hands them float, which is how a 44.1/16 rip came out 24-bit.
// `normalize` forces a re-encode: applying a loudness/peak filter changes the
// samples, so a stream copy (which would emit the untouched source) is never
// valid — every matching-format shortcut is gated on it being off.
export async function planConversion(
  input: string,
  format: OutputFormat,
  probe: (input: string) => Promise<ProbeResult>,
  normalize = false,
  quality: Partial<ConversionQuality> = {},
  // Injected so plan-level tests run without a real decode; conversions use the
  // real probe. A probe failure reads as "not padded": the plan then keeps the
  // declared width, which is the pre-probe behaviour.
  bitsProbe: typeof analyzeBitsUsage = analyzeBitsUsage,
): Promise<ConversionPlan> {
  const q = { ...DEFAULT_QUALITY, ...quality }
  const copyOk = !normalize
  // One probe shared by every decision below; only spawned when something needs it,
  // so the fast paths (stream copy, plain MP3 encode) stay probe-free.
  let probed: Promise<ProbeResult> | undefined
  const probeOnce = (): Promise<ProbeResult> => (probed ??= probe(input))

  // Output rate flag, present only when the pinned rate differs from the source's —
  // resampling a file already at the target rate would be pure quality-neutral churn.
  const pinnedRate = async (): Promise<number | undefined> => {
    // 'corrected' is resolved to a concrete rate before planning, by the caller
    // that can afford the measurement (convertAudio). If the raw policy value
    // ever reaches this planner, doing nothing beats Number('corrected') = NaN.
    if (q.sampleRate === 'source' || q.sampleRate === 'corrected') return undefined
    const target = Number(q.sampleRate)
    return Number((await probeOnce()).sampleRate) === target ? undefined : target
  }

  if (format === 'mp3') {
    // A source already in MP3 still stream-copies whatever the quality setting says:
    // re-encoding lossy-to-lossy only degrades it.
    if (MP3_INPUT.test(input) && copyOk) return { codec: 'copy', samplesKept: true, ext: '.mp3' }
    const rate = await pinnedRate()
    const vbr = MP3_VBR[q.mp3Quality]
    return {
      codec: 'libmp3lame',
      ...(vbr ? { quality: vbr } : { bitrate: `${q.mp3Quality}k` }),
      ...(rate ? { sampleRateHz: rate } : {}),
      ext: '.mp3',
    }
  }

  // The lossless targets share the depth/rate resolution: probe the source, resolve
  // the pinned depth against it, and flag the dither a 16-bit requantization needs
  // (any float pipeline — normalize filter, lossy/float decode — or a wider source,
  // or a resample; 16→16 untouched passes through and dither would only add noise).
  const losslessPlan = async (): Promise<
    Pick<ConversionPlan, 'sampleRateHz' | 'dither'> & { depth: SampleDepth }
  > => {
    const src = sourceDepth(await probeOnce())
    // "Corrected" writes the width the audio really has, not the container's
    // claim: a proven 16-in-24 padding is written as true 16-bit. The dropped
    // bits are all zero, so the truncation is lossless and earns no dither on
    // its own; a float pipeline, a normalize pass or a resample still does.
    // "Same as source" keeps the container it was given, padding and all: it
    // promises the file's exact depth, and compacting it there read as a bug to
    // the user who hit it.
    const padded =
      q.bitDepth === 'corrected' &&
      !src.float &&
      src.bits > 16 &&
      (await bitsProbe(input).catch(() => null))?.usage === 'padded16'
    // It also writes no more than the 24 bits DJ players load: the CDJ-3000, CDJ-3000X and
    // XDJ-AZ read WAV and AIFF at 16 or 24 bits, and a 32-bit file, float or integer, is
    // outside that (110 of the user's tracks, 02/11). 24 bits is past what any club system
    // reproduces, so it needs no dither.
    const capped = q.bitDepth === 'corrected' && (src.float || src.bits > 24)
    const depth = padded
      ? { float: false, bits: 16 }
      : capped
        ? { float: false, bits: 24 }
        : targetDepth(src, q.bitDepth)
    const rate = await pinnedRate()
    const dither =
      depth.bits === 16 &&
      !depth.float &&
      (normalize ||
        src.float ||
        src.floatPipeline ||
        (src.bits > 16 && !padded) ||
        rate !== undefined)
    return {
      ...(rate ? { sampleRateHz: rate } : {}),
      ...(dither ? { dither: true } : {}),
      depth,
    }
  }

  // A same-format lossless source copies unless the pins would change its audio: the
  // pins are what every file should end up as, so Surco applies them rather than
  // leaving the user to spot the gap. Unpinned, the copy needs no probe at all.
  const pinned =
    q.bitDepth !== 'source' || (q.sampleRate !== 'source' && q.sampleRate !== 'corrected')
  const keepsSource = async (plan: Awaited<ReturnType<typeof losslessPlan>>): Promise<boolean> => {
    const src = sourceDepth(await probeOnce())
    return (
      plan.sampleRateHz === undefined &&
      !plan.dither &&
      plan.depth.bits === src.bits &&
      plan.depth.float === src.float
    )
  }

  const samplesSurvive = async (
    plan: Awaited<ReturnType<typeof losslessPlan>>,
    encoderHolds: (depth: SampleDepth) => boolean = () => true,
  ): Promise<boolean> =>
    copyOk &&
    LOSSLESS_CODEC.test((await probeOnce()).codecName) &&
    (await keepsSource(plan)) &&
    encoderHolds(plan.depth)

  if (format === 'wav') {
    const same = WAV_INPUT.test(input) && copyOk
    if (same && !pinned) return { codec: 'copy', samplesKept: true, ext: '.wav' }
    const plan = await losslessPlan()
    if (same && (await keepsSource(plan)))
      return { codec: 'copy', samplesKept: true, ...copiedBits(await probeOnce()), ext: '.wav' }
    const { depth, ...rest } = plan
    return {
      codec: pcmCodec(depth, 'le'),
      bitDepth: encodedBits(pcmCodec(depth, 'le')),
      ...rest,
      ...((await samplesSurvive(plan)) ? { samplesKept: true as const } : {}),
      ext: '.wav',
    }
  }
  if (format === 'flac') {
    const same = FLAC_INPUT.test(input) && copyOk
    if (same && !pinned) return { codec: 'copy', samplesKept: true, ext: '.flac' }
    const plan = await losslessPlan()
    if (same && (await keepsSource(plan)))
      return { codec: 'copy', samplesKept: true, ...copiedBits(await probeOnce()), ext: '.flac' }
    const { depth, ...rest } = plan
    // FLAC holds integers only (its s32 input writes 24-bit), so a float source
    // lands on the encoder's widest width rather than keeping float.
    const sampleFmt = !depth.float && depth.bits <= 16 ? 's16' : 's32'
    return {
      codec: 'flac',
      sampleFmt,
      bitDepth: encodedBits('flac', sampleFmt),
      compressionLevel: q.flacCompression,
      ...rest,
      ...((await samplesSurvive(plan, (d) => !d.float && d.bits <= 24))
        ? { samplesKept: true as const }
        : {}),
      ext: '.flac',
    }
  }
  if (format === 'alac') {
    // An .m4a is already in ALAC's container. Holding AAC it copies whatever the pins
    // say, like an MP3: decoding a lossy stream to ALAC only makes the file bigger (an
    // 11 MB AAC came back at 44 MB). Holding ALAC it is lossless like the rest.
    // An .mp4 may hold FLAC, lossless too.
    const same = M4A_INPUT.test(input) && copyOk
    const lossy = M4A_INPUT.test(input) && !LOSSLESS_CODEC.test((await probeOnce()).codecName)
    if (same && lossy) return { codec: 'copy', samplesKept: true, ext: '.m4a' }
    if (lossy) {
      const kbps = Math.round(((await probeOnce()).bitRate ?? 256000) / 1000)
      const rate = await pinnedRate()
      return {
        codec: 'aac',
        bitrate: `${kbps}k`,
        ...(rate ? { sampleRateHz: rate } : {}),
        ext: '.m4a',
      }
    }
    if (same && !pinned) return { codec: 'copy', samplesKept: true, ext: '.m4a' }
    const plan = await losslessPlan()
    if (same && (await keepsSource(plan)))
      return { codec: 'copy', samplesKept: true, ...copiedBits(await probeOnce()), ext: '.m4a' }
    const { depth, ...rest } = plan
    const sampleFmt = !depth.float && depth.bits <= 16 ? 's16p' : 's32p'
    return {
      codec: 'alac',
      sampleFmt,
      bitDepth: encodedBits('alac', sampleFmt),
      ...rest,
      ...((await samplesSurvive(plan, (d) => !d.float)) ? { samplesKept: true as const } : {}),
      ext: '.m4a',
    }
  }
  const same = AIFF_INPUT.test(input) && copyOk
  if (same && !pinned) return { codec: 'copy', samplesKept: true, ext: '.aiff' }
  const plan = await losslessPlan()
  if (same && (await keepsSource(plan)))
    return { codec: 'copy', samplesKept: true, ...copiedBits(await probeOnce()), ext: '.aiff' }
  const { depth, ...rest } = plan
  return {
    codec: pcmCodec(depth, 'be'),
    bitDepth: encodedBits(pcmCodec(depth, 'be')),
    ...rest,
    ...((await samplesSurvive(plan)) ? { samplesKept: true as const } : {}),
    ext: '.aiff',
  }
}

// An Update on a library copy re-encodes only where the depth or rate it ends up with differ
// from the file's, judged on the plan and the probe rather than the setting names: Corrected,
// the default, settles on the file's own depth and rate for most files, and a WAV whose
// decoder hands out float still plans a dithered encode at its own 16 bits. Any other
// re-encode is one no setting asked for.
async function keptAudioPlan(
  input: string,
  format: OutputFormat,
  plan: ConversionPlan,
  probeOnce: (file: string) => Promise<ProbeResult>,
): Promise<ConversionPlan> {
  const probe = await probeOnce(input)
  const src = sourceDepth(probe)
  const changesDepth =
    plan.bitDepth !== undefined &&
    (plan.bitDepth !== src.bits || /^pcm_f/.test(plan.codec) !== src.float)
  if (plan.sampleRateHz !== undefined || changesDepth) return plan
  if (!formatMatchesInput(format, input)) throw errorWithKey('libraryCopyAudioWouldChange', input)
  return { codec: 'copy', samplesKept: true, ...copiedBits(probe), ext: plan.ext }
}

// Resolves the audio filter for the chosen normalization, running the required
// measurement pass first: a two-pass linear loudnorm for the loudness target, or
// a float peak reading + a constant gain for peak. Returns null (no filter) for mode
// 'none' and whenever the measurement can't be parsed, so a measurement failure
// degrades to a plain conversion instead of aborting it.
// The measurement decodes the whole file — as long again as the conversion — so
// it is memoized like the other analyses (path + mtime key, null never pinned):
// re-converting an unchanged track pays for it once. Only the measurement is
// cached, never the filter string, which also depends on the output sample rate.
export async function normalizeFilter(
  input: string,
  cfg: NormalizeConfig,
  sampleRate?: number,
  // The click-repair stage the conversion will run before this filter. Threaded into
  // every measurement so the gain is sized on the repaired audio — a full-scale click
  // would otherwise anchor the peak/true-peak reading and leave the track short of its
  // target. The measurement changes with it, so it also suffixes each cache namespace.
  declick?: DeclickConfig,
  // The silence trim the conversion will run first, threaded in for the same reason:
  // a loud needle-drop in a trimmed-away head would otherwise anchor the reading.
  trim?: TrimRange,
): Promise<string | null> {
  if (cfg.mode === 'none') return null
  const trimAf = trimFilter(trim) ?? undefined
  const declickAf = declickFilter(declick ?? DEFAULT_DECLICK) ?? undefined
  const prefilter = [trimAf, declickAf].filter(Boolean).join(',') || undefined
  // Trimmed or repaired audio is a different measurement input, so each combination
  // gets its own cache entry; the bare namespace stays untouched for plain conversions.
  const ns = (base: string): string => {
    const trimmed = trimAf ? `-trim-${trim?.startSec ?? 0}-${trim?.endSec ?? 'end'}` : ''
    const declicked = declickAf && declick ? declickCacheSuffix(declick) : ''
    return `${base}${trimmed}${declicked}`
  }
  // Centring the signal is a correction, not a property of how the gain is sized, so it
  // applies to whichever mode asked for it — a user fixing a biased vinyl capture and
  // normalizing to a loudness target wants both, and DC removal used to live only inside
  // peak mode, where picking loudness silently dropped it.
  //
  // It has to run BEFORE the level measurement: an offset capture reads a peak (and a
  // loudness) skewed by the bias, so centring afterwards would leave the track off its
  // target. Prepending it to `prefilter` puts it ahead of every measurement below, and
  // returning it as part of this function's filter puts it in the encode chain too.
  //
  // Peak mode's own combined filter already subtracts the mean while sizing each channel,
  // so it opts out here rather than centring twice — but only when peakRemoveDc is what
  // asked for it. peakPerChannel is a different axis (each channel to its own peak vs one
  // shared gain) and peakChannelFilter subtracts nothing for it, so opting out on that
  // left the bias untouched while the editor's readout promised an offset of 0%.
  const peakOwnsDc = cfg.mode === 'peak' && cfg.peakRemoveDc === true
  let dcAf: string | undefined
  if (cfg.removeDcOffset === true && !peakOwnsDc) {
    const channels = await cachedAnalysis(ns('astats-channels-v1'), input, async () => {
      const { stderr } = await run(ffmpegPath, astatsArgs(input, prefilter), {
        maxBuffer: 1024 * 1024 * 16,
      })
      return parseAstatsChannels(stderr)
    })
    dcAf = channels ? (dcRemovalFilter(channels) ?? undefined) : undefined
  }
  // Every measurement below reads through this, so the gains are sized on centred audio.
  const measurePrefilter = [prefilter, dcAf].filter(Boolean).join(',') || undefined
  // Puts the centring at the head of whatever this function returns, so the encode chain
  // carries it as well — null means "no filter", and DC alone is a valid filter.
  const withDc = (filter: string | null): string | null => {
    if (!dcAf) return filter
    return filter ? `${dcAf},${filter}` : dcAf
  }
  if (cfg.mode === 'peak') {
    // The Audacity-style options (per-channel DC removal, independent channel
    // gains) need per-channel figures the overall peak reading can't give, so they measure
    // with astats instead. Same fact-about-the-file-alone caching as below.
    if (cfg.peakRemoveDc || cfg.peakPerChannel) {
      // Through measurePrefilter, not prefilter, for the reason stated at its
      // definition: every measurement has to read the audio the encode will actually
      // gain. Under peakRemoveDc the two are the same string — peakOwnsDc leaves dcAf
      // unset, so nothing is centred here and peakChannelFilter subtracts the mean
      // itself, as it always did. Under peakPerChannel with the DC box ticked they
      // differ, and reading the biased signal there sized each channel's gain against
      // an extent the centred audio no longer has: measured on a 0.2-biased tone,
      // 0.25 against 0.05, a factor of 5 that landed the track 14 dB under its ceiling.
      // The key has to carry the distinction for the same reason the peak reading's does
      // below — one namespace for both would serve the biased figures to the centred
      // conversion and pin the shortfall for as long as the file is unchanged.
      const channels = await cachedAnalysis(
        ns(`astats-channels-v1${dcAf ? '-dc' : ''}`),
        input,
        async () => {
          const { stderr } = await run(ffmpegPath, astatsArgs(input, measurePrefilter), {
            maxBuffer: 1024 * 1024 * 16,
          })
          return parseAstatsChannels(stderr)
        },
      )
      // withDc like every other return here: peakChannelFilter only subtracts the mean
      // under peakRemoveDc, so a per-channel run that asked for centring gets it from
      // the shared stage — and when peak mode owns the removal, dcAf is unset and this
      // passes the filter through untouched rather than centring twice.
      return channels === null ? null : withDc(peakChannelFilter(cfg, channels))
    }
    // Peak mode is a constant-gain `volume` filter, which doesn't resample, so it
    // needs no rate restoration. The measured peak is a fact about the file and the
    // centring — it is measured through measurePrefilter, which carries dcAf — so the
    // key marks it like the loudnorm key below. One namespace for both served a peak
    // measured on the biased signal to a conversion that centres it, sizing the gain
    // against a maximum the audio no longer has. Not 'volumedetect-v1': the entries
    // stored there read the peak through s16, clipped to 0.0 dB on any source with overs.
    const max = await cachedAnalysis(ns(`astats-peak-v1${dcAf ? '-dc' : ''}`), input, async () => {
      const { stderr } = await run(ffmpegPath, peakLevelArgs(input, measurePrefilter), {
        maxBuffer: 1024 * 1024 * 16,
      })
      return parsePeakLevel(stderr)
    })
    return max === null ? null : withDc(volumeFilter(peakGainDb(cfg.peakDb, max)))
  }
  // The figures are a fact about the file alone (see ebur128MeasureArgs), so without a
  // prefilter they are the editor's own loudness reading: whichever side runs first, the
  // other finds it cached, and a bulk normalize warms the section for every track. A
  // prefilter (click repair, DC centring) changes the audio being measured and keeps a key
  // of its own; so does a reading that predates the threshold field.
  const shared = measurePrefilter
    ? null
    : loudnormMeasuredFrom(
        await cachedAnalysis(LOUDNESS_NAMESPACE, input, () => measureLoudness(input)),
      )
  const measured =
    shared ??
    (await cachedAnalysis(ns(`ebur128-measure-v1${dcAf ? '-dc' : ''}`), input, async () => {
      const { stderr } = await run(ffmpegPath, ebur128MeasureArgs(input, measurePrefilter), {
        maxBuffer: 1024 * 1024 * 16,
      })
      return parseEbur128Measured(stderr)
    }))
  if (!measured) return null
  // A reachable target normalizes linearly (dynamics intact); a target too loud for a
  // constant gain (the club preset on most material) would otherwise land short, so
  // push the gain to target and limit the overs to the ceiling instead.
  return withDc(
    reachesTargetLinearly(cfg, measured)
      ? loudnormFilter(cfg, measured, sampleRate)
      : limitedLoudnormFilter(cfg, measured, sampleRate),
  )
}

// How far the decoded audio may fall short of what the container's header promises
// before the file counts as truncated. Measured across six codecs on an 8 s tone
// (mp3 CBR and VBR, flac, wav, alac, aac, aiff): the decode always lands between
// 0.25% and 0.75% under the header, worst case flac at 8.00 vs 7.94 — encoder
// padding and frame rounding, not loss. A file whose tag pass died partway reads
// 76% short on the same measurement, so the two are three orders of magnitude
// apart and this sits far from both.
const MAX_DECODE_SHORTFALL = 0.1
// Below this there is no ratio worth trusting: a two-second jingle's rounding is a
// large fraction of itself, and nothing an encoder does to a file this short is
// distinguishable from a truncation by duration alone.
const MIN_VERIFIABLE_SEC = 3

// ffmpeg reading back its own fresh output, with -xerror so the first packet it cannot
// decode fails the run. A user's build once wrote an MP3 whose every frame the decoder
// rejected ("Header missing"), and it went through the tag pass and the rename as a
// finished conversion: with "replace the original" it took the source's place, and the
// user learned of it only when Surco itself could not open the result. Only the audio
// is read; the attached picture is never what breaks.
//
// The decode also has to reach the END of the file, not merely start cleanly. A tag
// pass that dies partway leaves audio every decoder accepts — it is a valid file, just
// a shorter one — so -xerror exits 0 on it and the container's own header still
// advertises the original length (measured: an MP3 truncated to a quarter reports the
// same 8.045714 as the whole one, because that number comes from the Xing header the
// truncation never touched). Comparing the header against what the decode actually
// delivers is what separates them, and it needs no knowledge of the source or the
// trim: both sides of the comparison come from the file being checked, so a
// deliberately shortened output carries a correspondingly shortened header and
// cancels out.
//
// -v error is deliberately not passed: ffmpeg reports the decoded length on the
// progress line, so one decode answers both questions instead of paying for two. That
// length is handed back (null when the verdict came from another pass), so a caller that
// needs it pays for no third.
export async function assertDecodable(
  file: string,
  copiedFrom?: string,
  opts?: RunOpts,
): Promise<number | null> {
  return (await proveDecodable(file, copiedFrom, opts)).durationSec
}

// assertDecodable, with the same pass also digesting the samples the way pcmDigest does
// when `digestAs` (the file's probe) is given: a whole decode that succeeds hands both
// back, so a check that finds these bytes again needs no decode of its own. A verdict
// that took another pass carries no digest. `countSamples` has the same pass count the
// samples it decoded, exactly: the clock above is a whole sample long from ffmpeg 7 on.
export async function proveDecodable(
  file: string,
  copiedFrom?: string,
  opts?: RunOpts,
  digestAs?: ProbeResult,
  countSamples?: boolean,
): Promise<{ durationSec: number | null; pcm?: PcmDigest; samples?: number }> {
  const whole = await decodeForCheck(
    file,
    undefined,
    opts,
    digestAs && digestCodec(digestAs),
    countSamples,
  )
  if (whole.ok) {
    assertNotTruncated(file, whole.stderr, whole.stdout)
    const md5 = /^MD5=([0-9a-f]{32})/m.exec(whole.stdout)?.[1]
    // A file cut right after its header opens and "decodes" cleanly, delivering nothing:
    // no progress time for the truncation check, and the digest of zero bytes.
    if (md5 === EMPTY_MD5 || decodedDurationSec(whole.stdout) === 0)
      throw errorWithKey('convertedOutputUnreadable', `no audio in ${basename(file)}`)
    const samples = [...whole.stderr.matchAll(/Number of samples: (\d+)/g)].at(-1)?.[1]
    return {
      durationSec: decodedDurationSec(whole.stdout),
      ...(samples ? { samples: Number(samples) } : {}),
      ...(md5 && digestAs
        ? {
            pcm: { md5, sampleRate: Number(digestAs.sampleRate), channels: digestAs.channels },
          }
        : {}),
    }
  }
  if (copiedFrom !== undefined && !(await decodeForCheck(copiedFrom, undefined, opts)).ok)
    return { durationSec: await assertDeliversAsMuchAs(file, copiedFrom, opts) }
  // -xerror fails on the first packet the decoder rejects wherever it sits, and a
  // complete file can carry one after its last frame: three of a user's MP3s (17/09/2026)
  // ended in a Lyrics3v2 block, which ffmpeg's mp3 demuxer does not know and hands to the
  // decoder as audio. Measured: 374.47 s delivered of a 374.54 s header, then "Header
  // missing" on those bytes — one error, after everything. The same-format copy carries
  // the tail verbatim, so every update of those files was refused for good. A second pass
  // bounded by -t stops just short of the header's duration, before any tail: a file that
  // decodes cleanly up to there has delivered its audio, while junk in the middle still
  // trips -xerror, and so does a truncation: the cut sits before the bound, so the decoder
  // meets it (a torn frame, the junk behind it) and fails again. Reaching the bound
  // cleanly is therefore the whole verdict — the audio delivered is at least the bound,
  // which sits above the shortfall the truncation check would tolerate, so that check has
  // nothing left to add here.
  //
  // An estimated header cannot place that bound: a VBR MP3 with no Xing header that opens
  // in silence extrapolates a length far past its audio, so the bound fell in the tail and
  // a healthy file read as damaged. The audio a tolerant decode delivers stands in for it,
  // but only when what follows the last frame is the size of a tag (ID3v1, APE, Lyrics3):
  // a download cut off into a file already sized in full ends in half a file of zeros, and
  // bounded by the delivered half the check stopped before them and called it healthy.
  // Junk in the middle still sits before either bound.
  const bounds = {
    timeout: opts?.timeout as number | undefined,
    signal: opts?.signal as AbortSignal | undefined,
  }
  const header =
    ESTIMATED_DURATION.test(whole.stderr) &&
    ((await bytesAfterLastFrame(file, bounds)) ?? Number.POSITIVE_INFINITY) <= MAX_TAG_TAIL_BYTES
      ? await deliveredDurationSec(file, bounds)
      : headerDurationSec(whole.stderr)
  if (header === null || header < MIN_VERIFIABLE_SEC) throw whole.error
  const bounded = await decodeForCheck(file, header * (1 - MAX_DECODE_SHORTFALL / 2), opts)
  if (!bounded.ok) throw bounded.error
  return { durationSec: null }
}

// The tag bytes the demuxer leaves out of its packets (an APE tag it recognizes, 2 KB of
// text measured, plus the ID3v1 128): a tag with no picture stays well under this.
const MAX_TAG_TAIL_BYTES = 64 * 1024

// No MP3 or ADTS frame comes near this. The demuxer hands what it cannot frame on as one
// packet of its whole size: a Lyrics3 block with what follows it, a few KB, counts as a
// frame here, and a run of zeros to the end of the file does not.
const MAX_FRAME_BYTES = 8192

// How many bytes of the file follow the end of its last frame-sized packet, or null when
// the packets cannot be listed.
async function bytesAfterLastFrame(
  file: string,
  opts: { timeout?: number; signal?: AbortSignal },
): Promise<number | null> {
  try {
    const [{ stdout }, { size }] = await Promise.all([
      run(
        ffprobePath,
        [
          '-v',
          'error',
          '-select_streams',
          'a:0',
          '-show_entries',
          'packet=pos,size',
          '-of',
          'csv=p=0',
          ...forcedInputArgs(file),
          file,
        ],
        { maxBuffer: 1024 * 1024 * 64, ...opts },
      ),
      stat(file),
    ])
    let end = 0
    for (const line of String(stdout).split('\n')) {
      const [bytes, pos] = line.split(',').map(Number)
      if (bytes > 0 && bytes <= MAX_FRAME_BYTES && pos >= 0) end = Math.max(end, pos + bytes)
    }
    return end > 0 ? size - end : null
  } catch (e) {
    if (isAbortError(e) || (e as { killed?: unknown }).killed === true) throw e
    return null
  }
}

export async function sourceDamaged(file: string, signal?: AbortSignal): Promise<boolean> {
  try {
    await assertDecodable(file, undefined, { timeout: ANALYSIS_TIMEOUT_MS, signal })
    return false
  } catch (err) {
    if (isAbortError(err) || (err as { killed?: unknown }).killed === true) throw err
    return true
  }
}

async function assertDeliversAsMuchAs(
  file: string,
  source: string,
  opts?: RunOpts,
): Promise<number> {
  const bounds = {
    timeout: opts?.timeout as number | undefined,
    signal: opts?.signal as AbortSignal | undefined,
  }
  const [delivered, playable] = await Promise.all([
    deliveredDurationSec(file, bounds),
    deliveredDurationSec(source, bounds),
  ])
  if (delivered === null || playable === null)
    throw errorWithKey('convertedOutputUnreadable', basename(file))
  if (delivered >= playable * (1 - MAX_DECODE_SHORTFALL)) return delivered
  throw errorWithKey(
    'convertedOutputTruncated',
    `${delivered.toFixed(2)}s of ${playable.toFixed(2)}s in ${basename(file)}`,
  )
}

export async function deliveredDurationSec(
  file: string,
  opts?: { timeout?: number; signal?: AbortSignal },
): Promise<number | null> {
  return (await deliveredLength(file, opts)).durationSec
}

async function deliveredLength(
  file: string,
  opts?: { timeout?: number; signal?: AbortSignal },
  countSamples?: boolean,
): Promise<{ durationSec: number | null; samples?: number }> {
  try {
    const { stdout, stderr } = await run(
      ffmpegPath,
      [
        '-hide_banner',
        '-nostats',
        ...forcedInputArgs(file),
        '-i',
        file,
        '-map',
        '0:a',
        ...(countSamples ? COUNT_EXACT_SAMPLES : COUNT_DELIVERED_SAMPLES),
        '-progress',
        '-',
        '-f',
        'null',
        '-',
      ],
      { maxBuffer: 1024 * 1024 * 16, ...opts },
    )
    const samples = [...String(stderr).matchAll(/Number of samples: (\d+)/g)].at(-1)?.[1]
    return {
      durationSec: decodedDurationSec(String(stdout)),
      ...(samples ? { samples: Number(samples) } : {}),
    }
  } catch (e) {
    // An abort or a timeout says nothing about the file: read as "no length", proveDecodable
    // fell back on its -xerror failure and the spectrum cached a healthy file as damaged.
    if (isAbortError(e) || (e as { killed?: unknown }).killed === true) throw e
    return { durationSec: null }
  }
}

// -progress reports where the decoder's clock ended, and that clock comes from the
// file's own timestamps, not from the audio delivered. Two of a user's FLACs (29/09/2026)
// ended in a stray frame header numbered out of sequence; a stream copy carried it
// across, every sample still decoded, and the clock jumped back to 191.84 s of a 405 s
// file, so the conversion was thrown away as truncated. Restamping each frame by the
// samples before it makes out_time_us the length of audio actually delivered. That clock
// still stops where the last frame STARTS, short by up to a whole FLAC block (104 ms at
// 44.1 kHz): one padded sample after the end puts the last start on the true length.
const COUNT_DELIVERED_SAMPLES = ['-af', 'asetpts=N/SR/TB,apad=pad_len=1']

// That padded clock ends one sample long on ffmpeg 7 and later (the Linux build in
// ffmpeg-static is 7.0.2), which reports where the last frame ends rather than where it
// starts. astats counts the samples themselves, before the pad, on every version.
const COUNT_EXACT_SAMPLES = [
  '-af',
  'asetpts=N/SR/TB,astats=measure_perchannel=none:measure_overall=Number_of_samples,apad=pad_len=1',
]

type DecodeForCheck =
  | { ok: true; stderr: string; stdout: string }
  | { ok: false; stderr: string; error: Error }

async function decodeForCheck(
  file: string,
  untilSec?: number,
  opts?: RunOpts,
  digestCodec?: string,
  countSamples?: boolean,
): Promise<DecodeForCheck> {
  try {
    const { stderr, stdout } = await run(
      ffmpegPath,
      [
        '-hide_banner',
        '-nostats',
        '-xerror',
        ...forcedInputArgs(file),
        '-i',
        file,
        '-map',
        '0:a',
        ...(countSamples ? COUNT_EXACT_SAMPLES : COUNT_DELIVERED_SAMPLES),
        ...(untilSec === undefined ? [] : ['-t', untilSec.toFixed(3)]),
        '-progress',
        '-',
        '-f',
        'null',
        '-',
        ...(digestCodec ? ['-map', '0:a:0', '-c:a', digestCodec, '-f', 'md5', '-'] : []),
      ],
      { maxBuffer: 1024 * 1024 * 16, ...opts },
    )
    // The two figures arrive on different streams: the input banner (with Duration) on
    // stderr, and -progress's own report on stdout, which is what `-progress -` means.
    return { ok: true, stderr: String(stderr), stdout: String(stdout) }
  } catch (e) {
    if (isAbortError(e) || (e as { killed?: unknown }).killed === true) throw e
    const text = String((e as { stderr?: unknown })?.stderr ?? '').trim()
    return {
      ok: false,
      stderr: text,
      error: errorWithKey('convertedOutputUnreadable', firstErrorLine(text) || String(e)),
    }
  }
}

// The banner rides on stderr now that -v error is gone (the progress figures need it),
// so the first line is no longer the failure. Measured on an MP3 corrupted mid-file:
// line one is "filesize and duration do not match (growing file?)" — a warning, not the
// cause — while the real diagnosis, "[mp3float] Header missing", is second from last,
// under a closing "Conversion failed!" that names nothing. This detail is the whole
// description of WHY a conversion was refused in the user's bug report, so prefer the
// decoder's own tagged line, fall back to the last real line, and only then to line one.
export function firstErrorLine(stderr: string): string {
  const lines = stderr
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^(Input #|Output #|Stream mapping:|Metadata:|Press \[q\]|Duration:)/.test(l))
  // "[mp3float @ 0x...] Header missing" and friends: the component that actually
  // refused the data says so in brackets. The generic tail line never does.
  //
  // ffmpeg 6.1.1 (Linux and Windows; macOS gets 6.0 from the same package) keeps going
  // after the decoder gives up and signs off with its own bracket-tagged summary —
  // "[out#0/null @ 0x...] video:0KiB audio:83KiB ... muxing overhead: unknown" — so
  // taking the last tagged line reported a byte count as the diagnosis on the builds
  // most users run. Those output-stream accounting lines are not diagnoses of anything.
  //
  // But they are skipped for being ACCOUNTING, not for the stream they ride on, which is
  // what the first fix here got wrong: an out#-tagged line is exactly where the muxer
  // reports that it could not write the file at all — "[out#0/aiff ...] Could not open
  // file : Permission denied" — so discarding the whole prefix threw away the entire
  // explanation of a failed encode and left the user the generic "Conversion failed!".
  // The summary is matched by what it carries (the byte tally, "muxing overhead"), which
  // separates the two without guessing.
  const tagged = lines.filter(
    (l) =>
      /^\[[^\]]+]/.test(l) &&
      !/^\[.*] Press /.test(l) &&
      !/muxing overhead/.test(l) &&
      !/^\[(out|in)#\d[^\]]*]\s*(video|audio|subtitle|other streams|global headers):/.test(l),
  )
  return tagged.at(-1) ?? lines.at(-1) ?? stderr.split('\n')[0] ?? ''
}

// Parses `Duration: HH:MM:SS.cc` out of the decode's own banner rather than probing
// again: it is the same number ffprobe would report and it is already in hand.
function headerDurationSec(stderr: string): number | null {
  const m = stderr.match(/Duration:\s*(\d+):(\d\d):(\d\d(?:\.\d+)?)/)
  if (!m) return null
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

// -progress writes `out_time_us=` (microseconds) on its own line, repeated as the
// decode advances; the last one is the decoder's account of how much audio it emitted
// in total. N/A appears on the lines written before any audio has come through.
function decodedDurationSec(stdout: string): number | null {
  const matches = [...stdout.matchAll(/out_time_us=(\d+)/g)]
  const last = matches.at(-1)
  return last ? Number(last[1]) / 1_000_000 : null
}

// ffmpeg says so itself when a container carries no reliable length (a VBR MP3 with
// no Xing header): it extrapolates one from the opening frames' bitrate and warns that
// the result may be inaccurate. Measured over the 837 MP3s on a user's machine, 432
// declare such a duration.
const ESTIMATED_DURATION = /Estimating duration from bitrate/

const EMPTY_MD5 = 'd41d8cd98f00b204e9800998ecf8427e'

function assertNotTruncated(file: string, stderr: string, stdout: string): void {
  const header = headerDurationSec(stderr)
  const decoded = decodedDurationSec(stdout)
  // Either figure missing means the check cannot run, not that the file is bad: an
  // unparseable banner must never turn a good conversion into a failed one. The
  // decode already passed -xerror, which is the guarantee this function had before.
  if (header === null || decoded === null) return
  // A banner can also be parseable and wrong. When ffmpeg flags the duration as
  // estimated, the shortfall measures that estimate's error, not the audio: a user's
  // VBR MP3 (21/09/2026) declared 528.91 s against 471.38 s of cleanly decoded audio
  // and every conversion of it was discarded as "shorter than the original". There is
  // nothing to compare against here, so the -xerror pass stands as the verdict.
  if (ESTIMATED_DURATION.test(stderr)) return
  if (header < MIN_VERIFIABLE_SEC) return
  if (decoded >= header * (1 - MAX_DECODE_SHORTFALL)) return
  throw errorWithKey(
    'convertedOutputTruncated',
    `${decoded.toFixed(2)}s of ${header.toFixed(2)}s in ${basename(file)}`,
  )
}

// Free-text in the UI, so a blank or garbage value has to read as "no adjustment"
// rather than a NaN that would silently drop every cue at shiftTraktorCues.
function traktorCueOffsetMs(): number {
  const configured = Number(getSettings().traktorCueOffsetMs)
  return Number.isFinite(configured) ? configured : 0
}

// The cue re-anchoring a trim demands, in Traktor's millisecond units: positions
// move back by the head cut and clamp to the trimmed length when the tail was
// cut too. The tempo rides along for the grid marker, whose phase can't be
// recomputed without it; a non-numeric or absent bpm tag simply leaves it undefined.
//
// A second source rides on the same shift: the codec calibration in cueCalibration.ts,
// which moves the marker on the crossings into and out of MP3.
//
// A third rides on top of both: the user's own offset. That one answers a question
// measurement can't — whether this DJ's cues feel early when they play in Traktor, which
// depends on their ears and their rig, not the file. It ADDS to the codec correction
// rather than replacing it, so the files that genuinely drifted still get fixed. Zero by
// default; see the Settings copy for what it is and when to touch it.
//
// The DJ's offset is skipped when the output rewrites the source's own audio in the same
// format: written over the source's path, or under a new name the old file gives way to
// (a tag change renaming it on Save, which processTrack reports as rewritesSource). Its
// cues already carry the offset, and the editor saves that way on every Save: applying it
// again walked the cues by the offset each time, in the file and the collection alike.
// Every other output, a format change over the original included, gets it once.
//
// Undefined only when none of the three applies — the carried frames then stay
// byte-exact, as they always did for plain re-encodes and constant gains.
function cueShiftFor(
  trim: TrimRange | undefined,
  active: boolean,
  bpm: string,
  codecCueOffsetMs: number,
  rewritesSource: boolean,
): CueShift | undefined {
  const userOffsetMs = rewritesSource ? 0 : traktorCueOffsetMs()
  const trimmed = active && trim !== undefined
  if (!trimmed && userOffsetMs === 0 && codecCueOffsetMs === 0) return undefined
  const startSec = trimmed ? (trim?.startSec ?? 0) : 0
  const tempo = Number(bpmText(bpm))
  const endSec = trimmed ? trim?.endSec : undefined
  return {
    // Both corrections push the cue later, and shiftTraktorCues subtracts, so both
    // arrive negative: the head trim is the only term that moves a cue earlier.
    shiftMs: Math.round(startSec * 1000) - userOffsetMs - codecCueOffsetMs,
    // A trim is the one correction that relocates the audio: the stored positions stop
    // describing the file, so a cue tree that cannot be re-anchored is worthless and gets
    // dropped. The calibration and the DJ's own slider only nudge markers over audio that
    // never moved, so there they are kept.
    movesAudio: trimmed,
    maxMs: endSec !== undefined ? Math.round((endSec - startSec) * 1000) : undefined,
    bpm: Number.isFinite(tempo) && tempo > 0 ? tempo : undefined,
  }
}

// The temp file a conversion renders into before the rename over the final output.
// Unique per call: bulk runs convert several tracks in parallel, and two tracks whose
// metadata resolves to the same output name would otherwise share one deterministic
// temp path — both ffmpeg processes writing it at once, corruption landing as a
// "successful" conversion. Beside the output (same volume, so the rename stays atomic)
// and with the real extension last (ffmpeg picks its muxer from it). Dot-prefixed so
// nothing watching the folder — Finder, Surco's own new-tracks watcher, another
// app's auto-import — ever sees the half-written file; expand.ts additionally skips
// the ".tmp-xxxxxxxx" pattern for Windows and for temps left by older versions.
export function convertTmpPath(output: string, ext: string): string {
  const dir = dirname(output)
  const name = basename(output).replace(
    new RegExp(`\\${ext}$`, 'i'),
    `.tmp-${randomUUID().slice(0, 8)}${ext}`,
  )
  return join(dir, `.${name}`)
}

// The TPDF-dithered requantization a reduction to 16 bits needs: swresample only
// dithers when asked, and a truncated float chain would otherwise leave harmonic
// quantization distortion where dither leaves benign noise. triangular_hp keeps the
// dither energy up where it's least audible.
const DITHER_FILTER = 'aresample=out_sample_fmt=s16:dither_method=triangular_hp'

// Traktor never stores a filesystem path: an ENTRY's LOCATION splits it into a
// VOLUME name, a DIR in Traktor's own "/:folder/:subfolder/:" syntax, and a bare
// FILE. Ground truth for this shape, checked against real collections:
// split_os_path() (macOS volume/Windows drive letter split) and friendly_to_dir()
// (the "/A/B/" -> "/:A/:B/:" folder encoding) in traktor_nml_cleaner.py. A path
// under neither /Volumes/ nor a Windows drive letter (e.g. the internal boot
// volume) gets an empty VOLUME with the whole path folded into DIR, as
// split_os_path's fallback does. Traktor itself stores the boot volume's name, so
// matching an ENTRY needs bootVolumeName (traktorNmlLibrary.ts) to fill it in.
export function toNmlLocation(path: string): { volume: string; dir: string; file: string } {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '')
  const file = basename(normalized)
  const folderPath = dirname(normalized)
  const windowsDrive = folderPath.match(/^([A-Za-z]):(\/.*)?$/)
  const volumesMatch = folderPath.match(/^\/Volumes\/([^/]+)(\/.*)?$/)
  const [volume, folder] = windowsDrive
    ? [`${windowsDrive[1].toUpperCase()}:`, windowsDrive[2] || '/']
    : volumesMatch
      ? [volumesMatch[1], volumesMatch[2] || '/']
      : ['', folderPath || '/']
  // friendly_to_dir: force leading/trailing "/", then turn every "/" into "/:".
  const withSlashes = `${folder.startsWith('/') ? '' : '/'}${folder}${folder.endsWith('/') ? '' : '/'}`
  const dir = withSlashes.replace(/\//g, '/:')
  return { volume, dir, file }
}

// How many times a normalized file is re-encoded under a lowered ceiling or gain, and the
// extra room each correction leaves on top of the overshoot it measured (ebur128 prints tenths).
const CEILING_PASSES = 3
const CEILING_STEP_DB = 0.1

// How far an encoded file's true peak sits above the loudness ceiling it was normalized
// to; zero when under it, outside loudness mode, or when the file cannot be measured.
async function ceilingOvershootDb(file: string, normalize: NormalizeConfig): Promise<number> {
  if (normalize.mode !== 'loudness') return 0
  const { stderr } = await run(ffmpegPath, ebur128MeasureArgs(file), {
    maxBuffer: 1024 * 1024 * 16,
  })
  const peak = parseEbur128Measured(stderr)?.inputTp
  if (peak === undefined) return 0
  return Math.max(0, peak - Math.min(0, Math.max(-9, normalize.truePeakDb)))
}

export interface CeilingSteps {
  overshootDb: () => Promise<number>
  lowerCeiling: (marginDb: number) => Promise<string | null>
  encode: (normalizeAf: string) => Promise<string>
}

export async function holdUnderCeiling(
  stderr: string,
  normalizeAf: string,
  steps: CeilingSteps,
): Promise<string> {
  let marginDb = 0
  let trimDb = 0
  let ceilingAf = normalizeAf
  let over = 0
  for (let pass = 0; pass <= CEILING_PASSES; pass++) {
    over = await steps.overshootDb()
    if (over <= 0) return stderr
    if (pass === CEILING_PASSES) break
    const correction = over + CEILING_STEP_DB
    const lowered =
      pass < CEILING_PASSES - 1 ? await steps.lowerCeiling(marginDb + correction) : null
    if (lowered && limitsPeaks(lowered)) {
      marginDb += correction
      ceilingAf = lowered
    } else trimDb += correction
    stderr = await steps.encode(
      trimDb > 0 ? `${ceilingAf},${volumeFilter(-Number(trimDb.toFixed(2)))}` : ceilingAf,
    )
  }
  log.warn(`[ffmpeg] true peak still ${over.toFixed(1)} dB over the ceiling after re-encoding`)
  return stderr
}

// Best-effort and gated on a configured collection path so the feature costs
// nothing (no extra disk read, no accumulated patch) when it's off, which is the
// default. Reads the cue tree from the OUTPUT — the file as it now exists on disk
// — never the input, since a trim already re-anchored the cues there. VOLUME/DIR/
// FILE come from the INPUT path instead: that's the path Traktor has on file for
// this ENTRY, and newFile carries the rename separately. A failure here (unreadable
// tree, unparseable path) skips the record silently: the audio and its tags are
// already correct on disk, and this only feeds a later, separate NML write.
//
// newFile only gets set when the output stayed in the SAME directory as the
// input (overwriteOriginal / in-place edits, including a same-format rename):
// that's the one case where the ENTRY genuinely should follow the file, because
// the file it names still exists right there. The default path — output goes to
// the configured outputDir, a DIFFERENT directory (see inplace.ts) — builds
// volume/dir from the input, so a newFile there would repoint LOCATION at a
// FILE that shares the INPUT's folder but was actually written elsewhere: a
// path nothing lives at. Traktor would mark the track missing and the DJ loses
// its playlist membership and play count. Leaving newFile unset keeps the
// ENTRY pointed at the file Traktor still knows, with that file's own cues: the
// output location below is what lets applyPatches send the shifted tree only to
// an ENTRY that describes the converted file.
//
// A replace (replaces) is the other case: the entry Traktor has is the replaced
// copy's, so the patch addresses that path and relocates it whole onto the output.
// It carries no cue tree and no download-to-output shift, since the entry's own
// cues are the ones that count.
const NML_NAMES = ['title', 'artist', 'album', 'genre'] as const

function changedNames(before: TrackMetadata, after: TrackMetadata): NmlPatch['tags'] {
  const changes: NonNullable<NmlPatch['tags']> = {}
  for (const field of NML_NAMES) {
    const from = (before[field] ?? '').trim()
    const to = (after[field] ?? '').trim()
    if (from.normalize('NFC') !== to.normalize('NFC')) changes[field] = { from, to }
  }
  return Object.keys(changes).length > 0 ? changes : undefined
}

function recordConversionPatch(
  input: string,
  output: string,
  meta: TrackMetadata,
  keptArtwork: boolean,
  clearedExtras: boolean,
  cueShift: CueShift | undefined,
  namesBefore: TrackMetadata | undefined,
  replaces?: { path: string; cueShift: CueShift },
): void {
  // Both have to hold: the toggle is the permission and the path is the address. Checking
  // only the path would keep recording patches for a sync the user has switched off, and
  // reading a cue tree per track is not free.
  if (!getSettings().traktorNmlPath) return
  // With Sync Traktor off the collection is only written for a replace under Add to
  // Traktor, where the DJ asked for the swap: the entry moves with the file, and nothing
  // else (stars, names, covers, cues) is synced.
  const syncing = getSettings().syncTraktor
  if (!syncing && !(replaces && getSettings().addToTraktor)) return
  try {
    // A replace is addressed to the file it supersedes: that is the path Traktor has, while
    // the download it was converted from is a file the collection never saw.
    const { volume, dir, file } = toNmlLocation(replaces?.path ?? input)
    // Where Traktor would address the output. Compared against the source below, this is
    // what separates a conversion whose source survives from a substitution.
    const outputLocation = toNmlLocation(output)
    const outputName = basename(output)
    if (!syncing && replaces) {
      recordNmlPatch(
        {
          volume,
          dir,
          file,
          relocates: true,
          outputVolume: outputLocation.volume,
          outputDir: outputLocation.dir,
          outputFile: outputLocation.file,
          cueShift: replacedCueShift(replaces.cueShift),
        },
        { input, output },
      )
      return
    }
    const sameDir = dirname(input) === dirname(output)
    // meta.bpm is user-editable free text; empty or non-numeric must come out as
    // undefined; a NaN would pass around looking like a value and only fail
    // silently at cuesToXml's `> 0` check, dropping the beatgrid without a trace.
    const parsedBpm = Number(bpmText(meta.bpm))
    const bpm = meta.bpm.trim() !== '' && Number.isFinite(parsedBpm) ? parsedBpm : undefined
    recordNmlPatch(
      {
        volume,
        dir,
        file,
        // A replace moves the whole entry (relocates) so newFile stays out of it. Its cues
        // are the entry's own: the tag on the output and the download-to-output shift
        // describe a different pair of files, so neither is sent.
        newFile: !replaces && sameDir && outputName !== file ? outputName : undefined,
        relocates: replaces ? true : undefined,
        cueTree: replaces ? undefined : (readCueTree(output) ?? undefined),
        cueShift: replaces
          ? replacedCueShift(replaces.cueShift)
          : cueShift && { shiftMs: cueShift.shiftMs, maxMs: cueShift.maxMs },
        bpm,
        // Traktor reads a library track's stars from the collection, not the file, so
        // writing the POPM byte alone left the DJ looking at the ENTRY's stale RANKING —
        // the reported AIFF that showed 2 stars where 5 were set. An empty rating normally
        // means "preserve", matching what the file side does; only an explicit clear
        // wipes it, and zero is how Traktor spells unrated.
        ranking:
          (meta.rating ?? '').trim() !== ''
            ? starsToRating(Number.parseInt(meta.rating ?? '', 10))
            : clearedExtras
              ? 0
              : undefined,
        // Traktor draws the library's artwork from its own thumbnail cache, keyed by
        // COVERARTID, and keeps serving it after the file on disk gets a new cover — the
        // same stale-cache mechanism the cue handling above exists to fix. Any output
        // that ends up WITH artwork needs those thumbnails rewritten, not just one the
        // user picked a new cover for: a conversion that carried the source's own cover
        // across (-map 0:v?) still wrote a different file, and the cached thumbnail
        // belongs to the old one. Scoping this to a fresh coverPath is what left the
        // reported case — convert, and Traktor keeps showing the previous artwork —
        // unfixed. Only an explicit removeCover leaves nothing to redraw.
        tags: namesBefore && changedNames(namesBefore, meta),
        refreshCoverArt: keptArtwork || undefined,
        outputPath: keptArtwork ? output : undefined,
        outputVolume: outputLocation.volume,
        outputDir: outputLocation.dir,
        outputFile: outputLocation.file,
      },
      { input, output },
    )
  } catch {
    // Best-effort: see comment above.
  }
}

// How often the source measurement before the rename looks for a cancel: convertAudio
// learns of one only by asking, and a whole-file decode on a share runs for minutes.
const CANCEL_POLL_MS = 50

// The source's decoded length, bounded like its digest: a timeout sized to the file
// and the job's cancel. Anything that keeps it from answering leaves it unknown.
// How Engine DJ's positions move between a cut or resampled file and the original kept for
// it (TrashEntry.engine): back to the original, the cut put back with the source's rate and
// the samples it decoded, over the file of the size this conversion wrote; and the move it made, for
// when that file is put back in turn. Nothing when the conversion moved nothing under them.
async function engineMoveKept(
  moved: { trimmedMs: number; sampleRateHz?: number; sampleCount?: number },
  probeSource: () => Promise<ProbeResult>,
  sourceSamples: number | undefined,
  written: string,
): Promise<{ engine?: TrashEntry['engine'] }> {
  if (!(moved.trimmedMs > 0) && !moved.sampleRateHz && !moved.sampleCount) return {}
  const rate = Number((await probeSource()).sampleRate) || undefined
  return {
    engine: {
      shift: {
        trimmedMs: moved.trimmedMs > 0 ? -moved.trimmedMs : 0,
        ...(moved.sampleRateHz && rate ? { sampleRateHz: rate } : {}),
        ...(sourceSamples ? { sampleCount: sourceSamples } : {}),
      },
      over: (await stat(written)).size,
      undo: {
        trimmedMs: moved.trimmedMs,
        ...(moved.sampleRateHz ? { sampleRateHz: moved.sampleRateHz } : {}),
        ...(moved.sampleCount ? { sampleCount: moved.sampleCount } : {}),
      },
    },
  }
}

async function decodedSource(
  input: string,
  probeOnce: (file: string) => Promise<ProbeResult>,
  signal: AbortSignal | undefined,
  countSamples: boolean,
): Promise<{ durationSec?: number; samples?: number }> {
  try {
    const [{ size }, probe] = await Promise.all([stat(input), probeOnce(input)])
    const timeout = pcmTimeoutMs(size, probe.headerSeconds)
    const { durationSec, samples } = await deliveredLength(input, { timeout, signal }, countSamples)
    return { ...(durationSec !== null ? { durationSec } : {}), ...(samples ? { samples } : {}) }
  } catch {
    return {}
  }
}

// What a finished conversion put on disk, for the self-check that reads it back
// (verifyFile.ts). The source's side is measured before the rename: rewritten in place,
// the source is gone once it lands.
export interface ConversionWritten {
  samplesKept: boolean
  originalKept: boolean
  sourcePcm?: PcmDigest
  plan: Pick<ConversionPlan, 'ext' | 'codec' | 'sampleRateHz' | 'bitDepth'>
  sourceDurationSec?: number
  trimmedSec: number
  // The output as it stood when its decode was proven, and the length that decode
  // delivered: a check that finds the same bytes needs no decode of its own.
  proven?: DecodeProof
  // How far a replacement moved the audio against the file it replaces, present exactly
  // when the conversion replaced one. A conversion beside the copy a program held carries
  // `lined` or `offBy` (or why it could not tell) here instead, for "To review" only.
  replaceShift?: ReplaceShift
  seratoCarryFailed?: true
}

export interface DecodeProof {
  size: number
  mtimeMs: number
  ino: number
  durationSec: number | null
  // The samples' digest, taken by that same decode when they were meant to stay the same.
  pcm?: PcmDigest
}

const SERATO_FLAC_MARKERS = 'SERATO_MARKERS_V2'

// What the programs need of the replaced file next to the measured shift: where rekordbox
// places its first sample (at the rate sourceRate would use), the replacement's real rate,
// the codec offset Traktor adds, and the old size, taken before the new file may land on
// its path.
// A read that fails leaves its neutral value: none of them may cost the conversion.
async function readReplaced(
  old: string,
  tmp: string,
  output: string,
): Promise<{ oldShiftMs: number; newRate?: number; codecMs: number; oldBytes?: number }> {
  const oldRate = [old, output].some((f) => isMp4(extname(f).toLowerCase()))
    ? await probeAudio(old)
        .then((p) => Number(p.sampleRate) || 44100)
        .catch(() => 44100)
    : 44100
  const [oldShiftMs, newRate, codecMs, oldBytes] = await Promise.all([
    rekordboxShiftOfFile(old, oldRate).catch(() => 0),
    probeAudio(tmp)
      .then((p) => Number(p.sampleRate) || undefined)
      .catch(() => undefined),
    replacedCueOffsetOfFiles(old, tmp).catch(() => 0),
    stat(old).then(
      (s) => s.size,
      () => undefined,
    ),
  ])
  return {
    oldShiftMs,
    codecMs,
    ...(newRate ? { newRate } : {}),
    ...(oldBytes !== undefined ? { oldBytes } : {}),
  }
}

// A removed duplicate's row moves to the kept copy the way a Replace moves it, so the pair
// takes the measures a Replace takes before its rename, on the kept file in place of the temp.
// As there, a shift that fails is unreadable and the rest is still read.
// Copies with the same bytes are the same audio at the same spot, which the windows cannot always
// say: a track too short for a tail window, or a loop whose beat-long rival peak sends the measure
// to another master, would leave the cues unmoved or throw the analysis away.
export async function measureDuplicatePair({ from, to }: DuplicatePair): Promise<PairMeasure> {
  const same = await sameBytes(from, to).catch(() => false)
  const shift = same
    ? { moved: 0 }
    : await measureReplaceShift(from, to).catch((err): ReplaceShift => {
        log.warn(`duplicate shift not measured for ${basename(from)}: ${err}`)
        return { unmoved: 'unreadable' }
      })
  log.info(
    `duplicate pair measure: from=${JSON.stringify(from)} to=${JSON.stringify(to)} result=${same ? 'identical' : JSON.stringify(shift)}`,
  )
  const { oldShiftMs, newRate, codecMs } = await readReplaced(from, to, to)
  const newShiftMs = await rekordboxShiftOfFile(to, newRate ?? 44100).catch(() => 0)
  return {
    shift,
    replaceAudio: { oldShiftMs, newShiftMs, ...(newRate ? { sampleRateHz: newRate } : {}) },
    traktorCodecMs: codecMs,
  }
}

// Read a chunk at a time: a duplicate can be a WAV of hundreds of MB on a share.
async function sameBytes(a: string, b: string): Promise<boolean> {
  const [sa, sb] = await Promise.all([stat(a), stat(b)])
  if (sa.size !== sb.size) return false
  const [fa, fb] = await Promise.all([open(a, 'r'), open(b, 'r')])
  try {
    const chunk = 1 << 20
    const ba = Buffer.alloc(chunk)
    const bb = Buffer.alloc(chunk)
    for (let at = 0; at < sa.size; at += chunk) {
      const [ra, rb] = await Promise.all([fa.read(ba, 0, chunk, at), fb.read(bb, 0, chunk, at)])
      if (ra.bytesRead !== rb.bytesRead || ra.bytesRead === 0) return false
      if (!ba.subarray(0, ra.bytesRead).equals(bb.subarray(0, rb.bytesRead))) return false
    }
    return true
  } finally {
    await Promise.all([fa.close(), fb.close()])
  }
}

// The kept file's exact length, counted by a whole decode as a Replace counts its source's:
// Engine DJ and VirtualDJ store it, and the old length moved by the shift is not it. The same
// bound gives up on a share that stalls mid-read, which would otherwise hold every decode
// queued behind this one.
export async function countKeptSamples(path: string): Promise<number | undefined> {
  return (await decodedSource(path, probeAudio, undefined, true)).samples
}

export function settleQuality(
  pins: Partial<ConversionQuality> | undefined,
  resolution: Resolution | undefined,
): { resolvedQuality: Partial<ConversionQuality> | undefined; pinnedRateHz: number | undefined } {
  const resolvedQuality =
    pins?.sampleRate === 'corrected'
      ? {
          ...pins,
          sampleRate: (resolution === 'upsampled'
            ? '44100'
            : 'source') as ConversionQuality['sampleRate'],
        }
      : pins
  const pinnedRateHz =
    resolvedQuality?.sampleRate && resolvedQuality.sampleRate !== 'source'
      ? Number(resolvedQuality.sampleRate)
      : undefined
  return { resolvedQuality, pinnedRateHz }
}

interface ConversionQualityContext {
  input: string
  quality: Partial<ConversionQuality> | undefined
  normalize: NormalizeConfig | undefined
  normalizing: boolean
  declick: DeclickConfig | undefined
  trim: TrimRange | undefined
  probeOnce: (file: string) => Promise<ProbeResult>
}

interface ConversionQualityResult {
  resolvedQuality: Partial<ConversionQuality> | undefined
  sampleRate: number | undefined
  normalizeAf: string | undefined
  normalizeSkipped: boolean
}

async function resolveConversionQuality(
  ctx: ConversionQualityContext,
): Promise<ConversionQualityResult> {
  const { input, quality, normalize, normalizing, declick, trim, probeOnce } = ctx
  // loudnorm emits 192 kHz; pass the rate the filter should resample back to — the
  // pinned output rate when the settings set one, else the source's own rate.
  // Only probed for the loudnorm path — peak mode's volume filter keeps the rate.
  // 'corrected' resolves here, once, where the measurement can be afforded: to
  // 44.1 kHz when this file's own probes prove a 44.1-to-48/96 upsample, and to
  // 'source' (no resample) for anything genuine, unverifiable or already 44.1.
  // Downstream (the normalize filter and the planner) only ever sees concrete
  // values, so the policy string can never reach a Number() as NaN.
  const { resolvedQuality, pinnedRateHz } = settleQuality(
    quality,
    quality?.sampleRate === 'corrected'
      ? await measureResolution(input, Number((await probeOnce(input)).sampleRate) || 0)
      : undefined,
  )
  const sampleRate =
    normalize?.mode === 'loudness'
      ? (pinnedRateHz ?? (Number((await probeOnce(input)).sampleRate) || undefined))
      : undefined
  const normalizeAf =
    normalizing && normalize
      ? ((await normalizeFilter(input, normalize, sampleRate, declick, trim)) ?? undefined)
      : undefined
  // Normalization was asked for but its measurement pass failed (normalizeFilter returned
  // null), so the conversion proceeds un-normalized rather than failing outright — the
  // caller surfaces this so the user knows the loudness target wasn't actually applied.
  const normalizeSkipped = normalizing && normalizeAf === undefined
  return { resolvedQuality, sampleRate, normalizeAf, normalizeSkipped }
}

interface CopyVerbatimContext {
  input: string
  tmp: string
  ext: string
  meta: TrackMetadata
  coverPath: string | undefined
  removeCover: boolean | undefined
  clearExtras: boolean | undefined
  foreignRemoved: string[] | undefined
  isCancelled: (() => boolean) | undefined
  cueShift: () => CueShift | undefined
  absorbedPcm: PcmDigest | null | undefined
  seratoAnalysisKept: boolean
}

interface CopyVerbatimResult {
  absorbedPcm: PcmDigest | null | undefined
  seratoAnalysisKept: boolean
}

async function copyVerbatim(ctx: CopyVerbatimContext): Promise<CopyVerbatimResult> {
  const {
    input,
    tmp,
    ext,
    meta,
    coverPath,
    removeCover,
    clearExtras,
    foreignRemoved,
    isCancelled,
    cueShift,
  } = ctx
  let { absorbedPcm, seratoAnalysisKept } = ctx
  // Source already in the target format: copy the bytes verbatim and edit the
  // tag in place (see tags.ts) instead of re-muxing through ffmpeg, which
  // would drop Traktor's cue/beatgrid GEOB frame even on a stream copy.
  // TagLib's save is synchronous and rewrites the whole file when the tag
  // grows, so every tag pass below runs in the worker thread.
  // COPYFILE_FICLONE clones instead of copying when source and destination
  // share a filesystem that supports it (APFS: instant, copy-on-write, any
  // size) and silently falls back to a byte copy otherwise (other
  // filesystems, or an output folder on a different volume).
  await copyFile(input, tmp, fsConstants.COPYFILE_FICLONE)
  // The bytes absorbed ahead of the first frame decode as a frame of their own, so the
  // source read raw starts 1105 samples early: the copy's own audio, digested before any
  // tag pass (which never touches a frame), is what the check compares against.
  if (ext === '.mp3' && (await absorbMp3HeadJunk(tmp))) {
    const absorbing = new AbortController()
    const watch = setInterval(() => {
      if (isCancelled?.()) absorbing.abort()
    }, CANCEL_POLL_MS)
    absorbedPcm = await pcmDigest(tmp, { signal: absorbing.signal, priority: 'high' })
      .catch((err) => {
        log.warn(`source digest failed, the check cannot compare: ${err}`)
        return null
      })
      .finally(() => clearInterval(watch))
  }
  await runInWorker({
    type: 'writeTags',
    file: tmp,
    meta,
    coverPath,
    removeCover,
    clearExtras,
    foreignRemoved,
  })
  // The copy carries the source's cues verbatim, which is right for a trim (this
  // branch never trims) but wrong for the DJ's cue offset: that has to move them on
  // every route to a new file, and a same-format conversion is still a conversion.
  // Reported as "the MP3 it converts does not have the -51 ms applied" — the offset
  // was wired into the re-encode call sites below and this one was missed.
  // copyCueFrames re-reads the source and writes the shifted frames over the copy's
  // own.
  const copyShift = cueShift()
  if (copyShift && !clearExtras)
    await runInWorker({ type: 'copyCueFrames', source: input, dest: tmp, shift: copyShift })
  else seratoAnalysisKept = true
  return { absorbedPcm, seratoAnalysisKept }
}

interface EncodeConversionContext {
  input: string
  tmp: string
  plan: ConversionPlan
  meta: TrackMetadata
  coverPath: string | undefined
  removeCover: boolean | undefined
  clearExtras: boolean | undefined
  foreignRemoved: string[] | undefined
  staleMeasurements: string[]
  onChild: ((child: { kill: (signal: string) => void }) => void) | undefined
  isCancelled: (() => boolean) | undefined
  audioFilter: string | undefined
  normalize: NormalizeConfig | undefined
  normalizeAf: string | undefined
  sampleRate: number | undefined
  declick: DeclickConfig | undefined
  trim: TrimRange | undefined
  trimAf: string | undefined
  declickAf: string | undefined
  rateAf: string | undefined
  dither: boolean | undefined
  declickedSamples: number | undefined
}

interface EncodeConversionResult {
  declickedSamples: number | undefined
  codecCueOffsetMs: number
}

async function encodeConversion(ctx: EncodeConversionContext): Promise<EncodeConversionResult> {
  const {
    input,
    tmp,
    plan,
    meta,
    coverPath,
    removeCover,
    clearExtras,
    foreignRemoved,
    staleMeasurements,
    onChild,
    isCancelled,
    audioFilter,
    normalize,
    normalizeAf,
    sampleRate,
    declick,
    trim,
    trimAf,
    declickAf,
    rateAf,
    dither,
  } = ctx
  let { declickedSamples } = ctx
  const encode = (filter: string | undefined) =>
    run(
      ffmpegPath,
      convertArgs(
        input,
        tmp,
        plan,
        meta,
        coverPath,
        filter,
        clearExtras,
        [...(foreignRemoved ?? []), ...staleMeasurements],
        removeCover,
      ),
      {
        maxBuffer: 1024 * 1024 * 32,
        onChild,
      },
    )
      .catch((e: unknown) => {
        // execFile prefixes a failed run with "Command failed: " and the ENTIRE command
        // line before any of ffmpeg's own output. That line carries every -metadata flag
        // Surco writes — around forty of them — so the message the user was shown ran to
        // thousands of characters with the one line that says WHY buried at the bottom.
        // Distilled to the decoder's own diagnosis, the same way assertDecodable already
        // treats its failures; the raw text still reaches the log through the throw site.
        // Not stamped with an error key: the cause here is open-ended (permissions, a
        // full disk, a codec refusing a parameter) and ffmpeg's own line names it better
        // than any sentence Surco could pick in advance.
        if (isCancelled?.()) throw errorWithKey('conversionCancelled')
        const text = String((e as { stderr?: unknown })?.stderr ?? '').trim()
        throw text ? new Error(firstErrorLine(text) || text) : e
      })
      .then((result) => {
        if (isCancelled?.()) throw errorWithKey('conversionCancelled')
        return result
      })
  let { stderr } = await encode(audioFilter)
  // The MP3 encoder puts peaks back over the ceiling the filter held them under: on the
  // reference track, 0.3 dB at 320 kbps with a constant gain and up to 1.7 dB at 128
  // kbps. The limiter does it in any format: it holds sample peaks at four times the
  // rate, and the return to the file's own rate rebuilds peaks between the samples, up
  // to 1 dB on sharp bursts (see convertLossyCeiling.test.ts). The overshoot depends on
  // the material, so every encoded file is measured and the ceiling lowered by it, or the
  // gain where only a constant gain was applied, until the written file is under it.
  if (normalize && normalizeAf)
    stderr = await holdUnderCeiling(String(stderr), normalizeAf, {
      overshootDb: () => ceilingOvershootDb(tmp, normalize),
      lowerCeiling: (marginDb) =>
        normalizeFilter(
          input,
          { ...normalize, truePeakDb: Math.min(0, normalize.truePeakDb) - marginDb },
          sampleRate,
          declick,
          trim,
        ),
      encode: async (af) =>
        String(
          (
            await encode(
              [trimAf, declickAf, af, rateAf, dither ? DITHER_FILTER : undefined]
                .filter(Boolean)
                .join(','),
            )
          ).stderr,
        ),
    })
  if (declickAf) declickedSamples = parseDeclickedSamples(String(stderr)) ?? undefined
  const codecCueOffsetMs = await automaticCueOffsetOfFiles(input, tmp)
  return { declickedSamples, codecCueOffsetMs }
}

interface TagEncodedOutputContext {
  input: string
  tmp: string
  ext: ConversionPlan['ext']
  codec: ConversionPlan['codec']
  meta: TrackMetadata
  coverPath: string | undefined
  removeCover: boolean | undefined
  clearExtras: boolean | undefined
  foreignRemoved: string[] | undefined
  staleMeasurements: string[]
  cueShift: () => CueShift | undefined
}

async function tagEncodedOutput(ctx: TagEncodedOutputContext): Promise<void> {
  const {
    input,
    tmp,
    ext,
    codec,
    meta,
    coverPath,
    removeCover,
    clearExtras,
    foreignRemoved,
    staleMeasurements,
    cueShift,
  } = ctx
  // The flac muxer just wrote the comment as DESCRIPTION whatever metadataArgs called
  // it; put it under the name the DJ software reads (see setFlacComment). The source's
  // multi-valued tags, which ffmpeg joined or cut to one, come back in the same save
  // unless cleared or deleted by the DJ.
  if (ext === '.flac')
    await runInWorker({
      type: 'setFlacComment',
      file: tmp,
      comment: meta.comment,
      multiFrom:
        !clearExtras && (FLAC_INPUT.test(input) || keepsCuesInId3(extname(input)))
          ? input
          : undefined,
      removed: foreignRemoved,
    })
  if (ext === '.wav' || ext === '.m4a') {
    // RIFF rejects an attached-picture stream, so convertArgs can't embed the
    // cover and drops tags with no RIFF-INFO field (grouping). TagLib writes a
    // full ID3v2 tag into a WAV "id3 " chunk instead, which carries the artwork
    // and grouping — and which ffmpeg reads back as a video stream on re-import.
    // M4A takes the same pass: TagLib writes the iTunes atoms (bpm, key, cover)
    // that ffmpeg's mp4 muxer has no -metadata names for.
    //
    // cueSource rides this same save for the same reason the MP3/AIFF pass folds it
    // in: a WAV's cues live in the very "id3 " chunk this pass writes, and it is the
    // only pass a WAV target gets — the cue branches below are an else, so without
    // this a cued crate converted to WAV came out with no beatgrid at all. Passing
    // it on M4A is harmless: writeTags returns at the MP4 branch before the ID3
    // merge, since an ID3 tag forced into an MP4 would corrupt it.
    //
    // And the artwork has to be carried the same way. Every other target keeps the
    // source picture through convertArgs' `-map 0:v?`, but these two containers are
    // excluded from it (RIFF genuinely refuses a second stream — "WAVE files have
    // exactly one stream" — and M4A's art belongs in the covr atom), so this pass is
    // their only route. It only ever wrote a NEW cover, which left a conversion that
    // merely fixed a title stripping art the file already had: the same "Surco
    // deleted my cover" the `-map 0:v?` exists to prevent, still live on two formats.
    const carried = coverPath || removeCover ? null : await extractCoverFile(input)
    try {
      await runInWorker({
        type: 'writeTags',
        file: tmp,
        meta,
        coverPath: coverPath ?? carried ?? undefined,
        removeCover,
        clearExtras,
        // The loudness figures go with the rest of the deleted: an M4A encoded again gets
        // its atoms back, but not the ones measured on the old samples.
        foreignRemoved: [...(foreignRemoved ?? []), ...staleMeasurements],
        cueSource: input,
        cueShift: cueShift(),
        carryAtoms: ext === '.m4a' && M4A_INPUT.test(input),
      })
    } finally {
      // Only the extracted copy is ours to delete; a caller-supplied coverPath is
      // owned by whoever passed it in.
      if (carried) await unlink(carried).catch(() => {})
    }
    // A WAV's cues live in an ID3 chunk, so a FLAC source hits the same wall the
    // MP3/AIFF targets did: cueSource clones ID3 frames and a Vorbis comment is not
    // one, leaving the WAV with no beatgrid at all. Re-armor it here, after the tag
    // pass that created the chunk. M4A is excluded on purpose — it has no ID3 to
    // write into, the same reason the ALAC path carries no cues.
    if (!clearExtras && ext === '.wav' && extname(input).toLowerCase() === '.flac')
      await runInWorker({
        type: 'copyCuesFromFlac',
        source: input,
        dest: tmp,
        shift: cueShift(),
      })
    // The markers, loops and headers ffmpeg leaves out of a WAV it rewrites (see
    // riffCarry.ts). Only when the audio is copied through: their positions count
    // samples, which a trim or a rate change moves, and a re-encode keeps a backup
    // under every policy but 'never'. A clear empties them like the rest.
    if (
      codec === 'copy' &&
      !clearExtras &&
      ext === '.wav' &&
      extname(input).toLowerCase() === '.wav'
    )
      await carryRiffChunks(input, tmp)
  } else if (
    (meta.rating?.trim() || meta.comment.trim() || meta.grouping.trim() || clearExtras) &&
    (ext === '.mp3' || ext === '.aiff')
  ) {
    // ffmpeg can't emit a POPM frame, so a re-encoded MP3/AIFF needs a TagLib
    // pass to write the Traktor rating. Only done when there's something only this
    // pass can write (or a clear, which must actively wipe the POPM ffmpeg copied
    // over), to avoid a second tag pass on every conversion. cueSource folds the cue
    // carry-over (below) into this same save, so the rating never costs a second
    // whole-file rewrite on top of it.
    // A comment counts too: ffmpeg writes one as a TXXX described "comment", not the
    // COMM frame the spec defines and Traktor and mp3tag read, so an unrated track
    // reached them with no comment at all. And a grouping: ffmpeg writes that as TXXX
    // "grouping" too, never the TIT1 and GRP1 DJ software and Apple Music read.
    await runInWorker({
      type: 'writeTags',
      file: tmp,
      meta,
      coverPath,
      clearExtras,
      foreignRemoved,
      cueSource: input,
      cueShift: cueShift(),
    })
    // cueSource only knows how to clone ID3 frames, so a FLAC source hands it nothing
    // and the rated file would keep ffmpeg's TXXX — the same loss the unrated path had,
    // reached through the other branch. Re-armor it here, after the rating is written:
    // the carry-over rewrites only the cue frames, leaving that POPM in place.
    if (!clearExtras && extname(input).toLowerCase() === '.flac')
      await runInWorker({
        type: 'copyCuesFromFlac',
        source: input,
        dest: tmp,
        shift: cueShift(),
      })
  }
  // Any re-encode through ffmpeg drops Traktor's cue/beatgrid frames — a
  // plain format change just as much as a normalizing gain pass. Neither moves
  // the cues in time (a constant gain doesn't, and the decoded sample timeline
  // is preserved across formats), so carry the frames over from the source for
  // the ID3 containers they round-trip through, restoring cues on every encode
  // rather than only when normalizing. A trim DOES move the audio under them,
  // so the shift re-anchors each stored position (see tags.ts). A rated
  // MP3/AIFF already carried them in its writeTags pass above.
  // Coming from a FLAC there are no ID3 frames to clone: the tree is armored in a
  // Vorbis comment, which ffmpeg re-emits as a TXXX text frame Traktor does not read.
  // That crossing needs the mirror of copyCuesToFlac — re-armor the comment into the
  // PRIV frame real Traktor files carry (see tags.ts).
  else if (preservesCuesInPlace(ext))
    await runInWorker(
      extname(input).toLowerCase() === '.flac'
        ? {
            type: 'copyCuesFromFlac',
            source: input,
            dest: tmp,
            shift: cueShift(),
          }
        : {
            type: 'copyCueFrames',
            source: input,
            dest: tmp,
            shift: cueShift(),
          },
    )
  // FLAC needs the mirror image: its armored TRAKTOR4 comment rides the
  // re-encode by itself, so nothing is carried over and only a trim matters
  // — the surviving comment is what ends up measuring from the wrong start.
  // Unless the source was ID3 (an AIFF crate moving to FLAC is the common
  // one): then no comment rode along, and the cues have to be re-armored out
  // of the source's PRIV frame instead.
  // A WAV source needs copyCuesToFlac just as much as an MP3/AIFF one: its cues also
  // live in an ID3 tag, which ffmpeg does not translate into a Vorbis comment. It is
  // excluded from preservesCuesInPlace for an unrelated reason (its ID3 rides inside a
  // RIFF chunk, so it takes the ffmpeg path rather than an in-place edit), and reusing
  // that predicate here silently routed it to shiftFlacCues — which had no comment to
  // re-anchor, so the cues were dropped. ID3_SOURCED names the real property this
  // branch needs: "the source keeps its cues in an ID3 tag".
  // A clear wins over both, as over every other carry-over: the cues go with the rest.
  else if (ext === '.flac' && !clearExtras)
    await runInWorker(
      keepsCuesInId3(extname(input))
        ? {
            type: 'copyCuesToFlac',
            source: input,
            dest: tmp,
            shift: cueShift(),
          }
        : {
            type: 'shiftFlacCues',
            file: tmp,
            shift: cueShift(),
          },
    )
  // The cue sheet and application blocks ffmpeg leaves out of a FLAC it rewrites
  // (see flacCarry.ts), on the same terms as a WAV's chunks above.
  if (codec === 'copy' && !clearExtras && ext === '.flac' && FLAC_INPUT.test(input))
    await carryFlacBlocks(input, tmp)
}

interface MeasureConversionContext {
  input: string
  tmp: string
  samplesKept: boolean
  copiedVerbatim: boolean
  absorbedPcm: PcmDigest | null | undefined
  trimAf: string | undefined
  plan: ConversionPlan
  replacesPath: string | undefined
  isCancelled: (() => boolean) | undefined
  probeOnce: (file: string) => Promise<ProbeResult>
}

interface MeasureConversionResult {
  sourcePcm: PcmDigest | undefined
  sourceDurationSec: number | undefined
  sourceSamples: number | undefined
  sampleCount: number | undefined
  proven: DecodeProof
}

async function measureConversion(ctx: MeasureConversionContext): Promise<MeasureConversionResult> {
  const {
    input,
    tmp,
    samplesKept,
    copiedVerbatim,
    absorbedPcm,
    trimAf,
    plan,
    replacesPath,
    isCancelled,
    probeOnce,
  } = ctx
  const measuring = new AbortController()
  const watchCancel = setInterval(() => {
    if (isCancelled?.()) measuring.abort()
  }, CANCEL_POLL_MS)
  const digestAs = samplesKept ? await probeAudio(tmp).catch(() => undefined) : undefined
  // A replacement is counted too: Engine DJ's row still holds the replaced file's length,
  // and only the new file's own count says how long it is (another master can be seconds
  // longer or shorter), or Surco's own scan would later read the row as damaged.
  const countSamples = trimAf !== undefined || !!plan.sampleRateHz || !!replacesPath
  const measures = [
    proveDecodable(
      tmp,
      copiedVerbatim ? input : undefined,
      { signal: measuring.signal },
      digestAs,
      countSamples,
    ),
    samplesKept && absorbedPcm !== undefined
      ? (absorbedPcm ?? undefined)
      : samplesKept
        ? pcmDigest(input, { signal: measuring.signal, priority: 'high' }).catch((err) => {
            log.warn(`source digest failed, the check cannot compare: ${err}`)
            return undefined
          })
        : undefined,
    samplesKept ? undefined : decodedSource(input, probeOnce, measuring.signal, countSamples),
  ] as const
  let sourcePcm: PcmDigest | undefined
  let sourceDurationSec: number | undefined
  let sourceSamples: number | undefined
  let sampleCount: number | undefined
  let proven: DecodeProof
  try {
    let proof: Awaited<ReturnType<typeof proveDecodable>>
    let source: Awaited<ReturnType<typeof decodedSource>> | undefined
    ;[proof, sourcePcm, source] = await Promise.all(measures)
    sourceDurationSec = source?.durationSec
    sourceSamples = source?.samples
    const { size, mtimeMs, ino } = await stat(tmp)
    const { samples, ...decoded } = proof
    sampleCount = samples
    proven = { size, mtimeMs, ino, ...decoded }
  } catch (err) {
    if (isCancelled?.()) throw errorWithKey('conversionCancelled')
    throw err
  } finally {
    clearInterval(watchCancel)
    measuring.abort()
    await Promise.allSettled(measures)
  }
  if (isCancelled?.()) throw errorWithKey('conversionCancelled')
  return { sourcePcm, sourceDurationSec, sourceSamples, sampleCount, proven }
}

interface LandConversionContext {
  input: string
  output: string
  tmp: string
  inPlace: boolean
  codec: ConversionPlan['codec']
  rekordboxAudio: { trimmedMs: number; sampleRateHz?: number; sampleCount?: number } | undefined
  replacesPath: string | undefined
  probeOnce: (file: string) => Promise<ProbeResult>
  sourceSamples: number | undefined
  keepOverwritten: boolean | undefined
  isCancelled: (() => boolean) | undefined
  replaceShift: ReplaceShift | undefined
  replaced: Awaited<ReturnType<typeof readReplaced>> | undefined
  originalKept: boolean
  // Called the moment a backup exists, not on return: the caller's catch discards it if
  // anything below throws before the rename lands.
  onArchived: (entry: TrashEntry | null) => void
}

interface LandConversionResult {
  fromBytes: number | undefined
  replaceTraktorShift: CueShift
  originalKept: boolean
}

async function landConversion(ctx: LandConversionContext): Promise<LandConversionResult> {
  const {
    input,
    output,
    tmp,
    inPlace,
    codec,
    rekordboxAudio,
    replacesPath,
    probeOnce,
    sourceSamples,
    keepOverwritten,
    isCancelled,
    replaceShift,
    replaced,
    onArchived,
  } = ctx
  let { originalKept } = ctx
  const fromBytes = inPlace ? (await stat(input)).size : undefined
  let trashReplaced: ((path: string) => Promise<void>) | undefined
  const trashOnceReplaced = (trash: (path: string) => Promise<void>) => {
    trashReplaced = trash
  }
  if (inPlace) {
    const entry = await keepOriginal(input, 'replaced', output, {
      reencodes:
        codec !== 'copy' || (extname(output).toLowerCase() === '.wav' && dropsForeignCues(input)),
      untilChecked: true,
      trashOnceReplaced,
      ...(rekordboxAudio && !replacesPath
        ? await engineMoveKept(rekordboxAudio, () => probeOnce(input), sourceSamples, tmp)
        : {}),
    })
    onArchived(entry)
    originalKept = entry !== null
  }
  // A different file already at the destination ("Overwrite" in the conflict prompt) is
  // not this source's audio in any form, so nothing re-run could bring it back: kept
  // like a file with no encode to judge, which only 'never' skips. A re-export over the
  // track's own previous output never asks, and keeps nothing.
  else if (keepOverwritten && (await stat(output).catch(() => null)))
    onArchived(await keepOriginal(output, 'replaced', output, { trashOnceReplaced }))
  // The backup above can be a whole copy on a NAS, queued behind the other tracks' ones,
  // so a cancel can land while it runs. The rename is the first step that cannot be
  // taken back: checked once more right before it, the original stays as it was and
  // the caller's catch drops the backup.
  if (isCancelled?.()) throw errorWithKey('conversionCancelled')
  // Logged because this failure only reproduces on Windows machines we cannot
  // attach a debugger to: when a user reports "another program is using the file",
  // these lines are the whole evidence — whether the destination was still held,
  // by how many attempts, and whether it ever freed.
  const replaceTraktorShift: CueShift = replaceShift
    ? traktorReplaceShift(replaceShift, replaced?.codecMs ?? 0)
    : { shiftMs: 0 }
  const land = () =>
    renameWithRetry(tmp, output, {
      onRetry: ({ attempt, code, waitMs, path }) =>
        log.warn(
          `rename blocked: ${code} on ${path} (attempt ${attempt}${waitMs === null ? ', giving up' : `, retrying in ${waitMs}ms`})`,
        ),
      // The temp is a finished conversion by now — audio, tags and cues all written —
      // so a destination that never frees must not cost the user the whole job. When
      // the rescue lands, the error carries `rescuedTo` and the caller's catch leaves the
      // temp alone; when it cannot land (read-only remount, quota, a scanner holding
      // the whole directory), the temp is still where it was and the catch deletes it
      // as it would any half-written output.
      rescue: rescuePath,
    })
  if (trashReplaced)
    await landOverTrashed(inPlace ? input : output, tmp, output, land, trashReplaced)
  else await land()
  return { fromBytes, replaceTraktorShift, originalKept }
}

export async function convertAudio(
  input: string,
  output: string,
  format: OutputFormat,
  sourceMeta: TrackMetadata,
  coverPath?: string,
  normalize?: NormalizeConfig,
  removeCover?: boolean,
  quality?: Partial<ConversionQuality>,
  // Learns the encode's child process the moment it spawns, so a cancel can kill
  // a conversion already in flight instead of only skipping ones not yet started.
  // Never fired for the stream-copy shortcut (copyFile spawns nothing) or the
  // measurement passes (normalizeFilter) — only the real encode below.
  onChild?: (child: { kill: (signal: string) => void }) => void,
  // Learns the temp path the instant it's chosen, before anything writes to it —
  // the caller records it so a crash or force-quit before the rename/cleanup
  // below still leaves a trail the next launch can sweep (see tmpManifest.ts).
  onTmp?: (path: string) => void,
  // macOS-only opt-in (Settings → Artwork): prepend the ID3v2 header that makes
  // Finder show the cover on a FLAC output (see flacFinderCover.ts). The caller
  // resolves the setting and the platform; this only sees the final verdict.
  finderCovers?: boolean,
  // Vinyl click repair, applied ahead of the normalize/dither stages so any gain
  // below is sized on the repaired audio. Forces a re-encode like normalize.
  declick?: DeclickConfig,
  // Leading/trailing silence trim, the first filter stage: the seconds the user
  // confirmed in the editor, cut exactly. Forces a re-encode like normalize.
  trim?: TrimRange,
  // The "clear metadata" intent: wipe the rating along with every other field
  // (see writeTags). The cover already clears through removeCover.
  clearExtras?: boolean,
  // The specific third-party tags the inspector's user marked for deletion
  // (SERATO_MARKERS_V2, TRAKTOR4, …), independent of clearExtras. See writeTags.
  foreignRemoved?: string[],
  // The file this conversion supersedes, when it replaces a copy already in the library.
  // rekordbox indexes that path, not the one being converted.
  replacesPath?: string,
  isCancelled?: () => boolean,
  // The user answered "Overwrite" for a different file already at the destination.
  keepOverwritten?: boolean,
  // The output is the source's own audio rewritten in its format under a new name that
  // replaces it (see cueShiftFor). Only the caller knows: the new path does not exist yet.
  rewritesSource?: boolean,
  // Update on a library copy: the DJ programs' cues, grids and analysis were made on its
  // samples, so nothing but the depth and rate fixed in Settings may re-render them, and any
  // other re-encode fails instead of being written.
  keepAudio?: boolean,
  // The copy a DJ program already held, which this conversion lands beside without replacing:
  // its cues were set on that audio, so "To review" says whether the new file still lines up.
  reviewAgainst?: string,
  // A copy taken out of the library (ProcessJob.copyOutOfLibrary): the source stays the file
  // every program plays, so none is told to follow the output.
  copyOutOfLibrary?: boolean,
): Promise<{
  normalizeSkipped: boolean
  declickedSamples?: number
  written: ConversionWritten
}> {
  // A field still holding only the first value of the source's multi-value ID3 frame is one
  // the DJ never touched (see keepId3Values and keepCustomValues).
  const kept =
    !clearExtras && ID3_INPUT.test(input)
      ? keepId3Values(sourceMeta, await runInWorker<Id3Values>({ type: 'id3Values', file: input }))
      : sourceMeta
  const meta = composeMeta(
    !clearExtras && ID3_INPUT.test(input) && Object.keys(kept.custom ?? {}).length > 0
      ? keepCustomValues(
          kept,
          await runInWorker<UserTextValues>({ type: 'userTextValues', file: input }),
        )
      : kept,
  )
  // What the file was named before, for each DJ program whose sync rewrites the names it
  // holds when the file changes. A replacement's entries were made from the replaced file,
  // so its names are the ones they hold: a download spelled otherwise would read as the DJ's
  // own edit and keep the new names out.
  const settings = getSettings()
  const namesBefore =
    (settings.syncTraktor && settings.traktorNmlPath) ||
    settings.syncEngineDj ||
    settings.syncSerato ||
    settings.syncVirtualdj
      ? await readMeta(replacesPath ?? input)
          .then((read) => (read.failed ? undefined : read.tags))
          .catch(() => undefined)
      : undefined
  // We always write to a temp file and rename it over the target, so
  // re-processing a file that already lives in the output folder (input path ===
  // output path) overwrites it atomically instead of failing with ffmpeg's
  // "Output same as Input" error.
  // Re-encoding through ffmpeg drops Traktor's GEOB cues regardless, so the gain
  // filter only ever rides the encode path — planConversion is told to skip the
  // stream-copy shortcuts when normalizing.
  const normalizing = normalize !== undefined && normalize.mode !== 'none'
  const trimAf = trimFilter(trim) ?? undefined
  const declickAf = declickFilter(declick ?? DEFAULT_DECLICK) ?? undefined
  // The loudnorm sampleRate read and planConversion's PCM-width read probe the same
  // file, so share one probe between them instead of spawning ffprobe twice per
  // normalized AIFF/WAV conversion.
  let probed: Promise<ProbeResult> | undefined
  const probeOnce = (file: string): Promise<ProbeResult> => (probed ??= probeAudio(file))
  const { resolvedQuality, sampleRate, normalizeAf, normalizeSkipped } =
    await resolveConversionQuality({
      input,
      quality,
      normalize,
      normalizing,
      declick,
      trim,
      probeOnce,
    })
  // Trim and declick alter the samples exactly like a normalize filter, so they
  // force the same re-encode: a stream copy would emit the untouched source.
  const rerenders = processesAudio({ normalize, declick, trim })
  // A depth or rate the DJ fixed in Settings rewrites a library copy too, and the programs
  // reanalyse it. A normalize, click repair or trim changes what the copy sounds like under an
  // Update that promises the tags only.
  if (keepAudio && rerenders) throw errorWithKey('libraryCopyAudioWouldChange', input)
  // The trim cuts the audio alone, and the picture an .mp4 keeps would fall out of step with it.
  if (trimAf && isMp4File(input) && isMp4File(output) && (await hasMovingPicture(input)))
    throw errorWithKey('videoTrim', input)
  const planned = await planConversion(input, format, probeOnce, rerenders, resolvedQuality)
  const plan =
    keepAudio && planned.codec !== 'copy'
      ? await keptAudioPlan(input, format, planned, probeOnce)
      : planned
  const { codec, dither, ext } = plan
  const copiedVerbatim = codec === 'copy' && preservesCuesInPlace(ext)
  // The trim runs first (every later stage works on the kept audio only), click
  // repair next — the gains below were measured through both — then a pinned rate
  // change, which -ar alone would leave to ffmpeg's dulling default resampler, and the
  // dither stage last, right where the float chain is quantized back to 16 bits.
  const rateAf = plan.sampleRateHz ? resampleTo(plan.sampleRateHz) : undefined
  const audioFilter =
    [trimAf, declickAf, normalizeAf, rateAf, dither ? DITHER_FILTER : undefined]
      .filter(Boolean)
      .join(',') || undefined
  // From the output's own extension, not the plan's: a library copy retagged in place
  // keeps its .aif, which the plan's '.aiff' would not match.
  const tmp = convertTmpPath(output, extname(output))
  onTmp?.(tmp)
  // adeclick reports its repaired-sample total on the encode's stderr; undefined
  // when declick is off so "not run" and "ran, found 0" stay distinct upstream.
  let declickedSamples: number | undefined
  let archived: TrashEntry | null = null
  const samplesKept = copiedVerbatim || plan.samplesKept === true
  const staleMeasurements = samplesKept ? [] : AUDIO_MEASUREMENTS
  let sourcePcm: PcmDigest | undefined
  let absorbedPcm: PcmDigest | null | undefined
  let sourceDurationSec: number | undefined
  let sourceSamples: number | undefined
  let proven: DecodeProof | undefined
  // The length the decode delivered, as the samples Engine counts it in.
  let sampleCount: number | undefined
  let originalKept = false
  let codecCueOffsetMs = 0
  let seratoAnalysisKept = false
  let replaceShift: ReplaceShift | undefined
  let reviewShift: ReplaceShift | undefined
  let seratoCarryFailed = false
  let seratoCarryErrored = false
  const inPlace = await isSameFile(input, output)
  // Read before any cue is written: the DJ's offset depends on it (see cueShiftFor).
  const sameAudio = inPlace || rewritesSource === true
  // An Update in place moves no audio in time, even when a pinned depth or rate rewrites it,
  // so its cues, in the file and in the libraries, stay where the DJ put them: the DJ's offset
  // applied to the copy's own cues would shift them again on every Update.
  const cueShift = (): CueShift | undefined =>
    keepAudio
      ? undefined
      : cueShiftFor(trim, trimAf !== undefined, meta.bpm, codecCueOffsetMs, sameAudio)

  try {
    // A cancel during the measures and probes above has no child to kill yet.
    if (isCancelled?.()) throw errorWithKey('conversionCancelled')
    if (copiedVerbatim) {
      ;({ absorbedPcm, seratoAnalysisKept } = await copyVerbatim({
        input,
        tmp,
        ext,
        meta,
        coverPath,
        removeCover,
        clearExtras,
        foreignRemoved,
        isCancelled,
        cueShift,
        absorbedPcm,
        seratoAnalysisKept,
      }))
    } else {
      ;({ declickedSamples, codecCueOffsetMs } = await encodeConversion({
        input,
        tmp,
        plan,
        meta,
        coverPath,
        removeCover,
        clearExtras,
        foreignRemoved,
        staleMeasurements,
        onChild,
        isCancelled,
        audioFilter,
        normalize,
        normalizeAf,
        sampleRate,
        declick,
        trim,
        trimAf,
        declickAf,
        rateAf,
        dither,
        declickedSamples,
      }))
      await tagEncodedOutput({
        input,
        tmp,
        ext,
        codec,
        meta,
        coverPath,
        removeCover,
        clearExtras,
        foreignRemoved,
        staleMeasurements,
        cueShift,
      })
    }
    // The tags Surco does not manage, which ffmpeg cut to one value or left out of every
    // target but a FLAC, and an M4A's into any (see carryUnmanagedTags). The custom fields are Surco's to write, and
    // the encoder stamp and the previous owner's chain are cleared on purpose.
    if (
      !clearExtras &&
      ((ext !== '.flac' && (ID3_INPUT.test(input) || FLAC_INPUT.test(input))) ||
        (ext !== '.m4a' && M4A_INPUT.test(input)))
    )
      await runInWorker({
        type: 'carryUnmanagedTags',
        source: input,
        dest: tmp,
        owned: [
          ...SOURCE_PROVENANCE,
          'encoder',
          ...Object.keys(meta.custom ?? {}).map(customTagName),
          ...(foreignRemoved ?? []),
          ...staleMeasurements,
        ],
      })
    const carrySerato =
      !clearExtras && !foreignRemoved?.some((name) => name.toUpperCase() === SERATO_FLAC_MARKERS)
    // Measured once, on the temp's finished audio and before the rename can land on the
    // old file's path. The decodes run in ffmpeg and the correlation in the worker; a cancel
    // kills them, any other failure moves nothing.
    const measureShiftFrom = async (
      old: string,
      kind: 'replace' | 'review',
      trimmed?: TrimRange,
    ): Promise<ReplaceShift> => {
      const measuringShift = new AbortController()
      const watchShiftCancel = setInterval(() => {
        if (isCancelled?.()) measuringShift.abort()
      }, CANCEL_POLL_MS)
      // Under review the old file is the input this conversion just read, so it was readable:
      // whatever failed, Surco could not compare the two.
      const unreadable: ReplaceShift = { unmoved: kind === 'replace' ? 'unreadable' : 'noMatch' }
      try {
        const shift = await measureReplaceShift(old, tmp, measuringShift.signal, trimmed)
        return 'unmoved' in shift && shift.unmoved === 'unreadable' ? unreadable : shift
      } catch (err) {
        if (isCancelled?.()) throw errorWithKey('conversionCancelled')
        log.warn(`${kind} shift not measured for ${basename(output)}: ${err}`)
        return unreadable
      } finally {
        clearInterval(watchShiftCancel)
      }
    }
    const inputTrimMs = trimAf !== undefined ? Math.round((trim?.startSec ?? 0) * 1000) : 0
    // A replacement's shift is handed to every program. The copy to review against only
    // reports, so it is kept apart from the shift the cue writing below reads. Only the
    // program's own copy is measured: its entry follows the file, while another copy found by
    // title keeps its entry and the new file lands beside it, so a measure would say nothing
    // about the cues the DJ sees. A conversion in place has no entry in "To review".
    if (replacesPath) {
      replaceShift = await measureShiftFrom(replacesPath, 'replace')
      if (isCancelled?.()) throw errorWithKey('conversionCancelled')
    } else if (reviewAgainst && !inPlace && (await isSameFile(input, reviewAgainst))) {
      // A stream copy keeps every sample, so nothing can be off and an Update of a whole
      // library decodes nothing.
      if (codec === 'copy' && trimAf === undefined) reviewShift = { lined: true }
      else
        reviewShift = reviewShiftOf(
          await measureShiftFrom(reviewAgainst, 'review', trimAf !== undefined ? (trim ?? {}) : {}),
          inputTrimMs,
        )
      if (isCancelled?.()) throw errorWithKey('conversionCancelled')
    }
    // A replacement's download never was in Serato: the cues the DJ set live in the file it
    // replaces, so they come from there. The trim is not taken off them: the measure of the
    // shift is taken on the finished file, which already includes it.
    const replaceCueShiftMs = replaceShift && 'moved' in replaceShift ? replaceShift.moved : 0
    // It always runs, even with the carry off and nothing to strip: Serato follows the new
    // file and the old one is retired, so the carry has to say whether the old file holds
    // Serato data the copy lacks, which keeps Serato on the old file.
    await runInWorker<SeratoCarryOutcome>({
      type: 'carrySeratoCues',
      source: replacesPath ?? input,
      dest: tmp,
      trimMs: replacesPath ? 0 : inputTrimMs,
      ...(replacesPath ? { fallback: { source: input, trimMs: inputTrimMs } } : {}),
      carry: carrySerato,
      strip: !seratoAnalysisKept,
      shiftMs: replacesPath ? replaceCueShiftMs : 0,
    })
      .then((outcome) => {
        if (!outcome) return
        log.warn(`Serato cues not carried to ${basename(output)}: ${outcome}`)
        // A replacement throws for what the file it replaces loses; an outcome it returns
        // speaks of the download's cues, which Serato never held.
        if (!replacesPath) seratoCarryFailed = true
      })
      .catch((err) => {
        log.warn(`Serato cues not carried to ${basename(output)}: ${err}`)
        seratoCarryFailed = true
        seratoCarryErrored = true
      })
    // Rewritten under its own path the file leaves no original to keep Serato on, so cues and
    // a grid the carry could not bring would be gone for good: it stays as it was, as a
    // replacement does. Asked to drop the Serato data, the DJ is losing it on purpose.
    // A carry that could not run says nothing of Serato data the file may not even hold.
    if (seratoCarryFailed && inPlace && carrySerato)
      throw errorWithKey(seratoCarryErrored ? 'inPlaceReadFailed' : 'seratoCuesInPlaceKept', input)
    // Last touch before the rename so the header rides the same atomic landing.
    // Only when there's a cover to show — the header exists solely for Finder's
    // thumbnail, so a coverless (or cover-removed) FLAC stays fully standard.
    //
    // The art can come from either side: a cover being applied now (coverPath), or one
    // the file already carried. Requiring the former meant that merely fixing tags on a
    // FLAC that already had art left it without the header and blank in Finder — users
    // then ran their own tools to bolt it on, which is the chore this option exists to
    // remove. Extracted from `input`, not from the output: convertArgs maps only `0:a`,
    // so the encode never carries a picture across unless one is being applied. Returns
    // null on a file with no art, the same "nothing to show" case as before, which
    // leaves the FLAC standard.
    if (finderCovers && ext === '.flac' && !removeCover) {
      const headerCover = coverPath ?? (await extractCoverFile(input))
      if (headerCover) {
        await runInWorker({ type: 'prependFlacId3', file: tmp, meta, coverPath: headerCover })
        // Only the extracted copy is ours to delete; a caller-supplied coverPath is
        // owned by whoever passed it in.
        if (!coverPath) await unlink(headerCover).catch(() => {})
      }
    }
    // Here rather than right after the encode, which is where it used to sit: every
    // TagLib pass above rewrites the whole file synchronously when the tag grows, so a
    // check that ran before them verified a file none of them had touched yet. And the
    // stream-copy branch skipped the encode entirely, so it was never verified at all —
    // a copy or a tag pass that died partway was renamed over the destination and
    // reported as a finished conversion. Immediately before the rename is the one point
    // both branches share and nothing further writes to the temp, which is exactly what
    // the rename's own comment below already claims to be true of it.
    //
    // The source is measured alongside, for the self-check after the job: its digest when
    // the samples should come out identical, its decoded length otherwise. Here because an
    // in-place rename replaces it. A failed digest only leaves the check without a
    // comparison (it says so); it never costs a conversion that went fine.
    //
    // Every decode here holds the source open, and on Windows an open source is what blocks
    // the rename: a cancel stops them all, and so does the verdict on the temp arriving
    // first, so none outlives this step.
    ;({ sourcePcm, sourceDurationSec, sourceSamples, sampleCount, proven } =
      await measureConversion({
        input,
        tmp,
        samplesKept,
        copiedVerbatim,
        absorbedPcm,
        trimAf,
        plan,
        replacesPath,
        isCancelled,
        probeOnce,
      }))
    // rekordbox keeps cues in milliseconds of its own timeline, which starts at a different
    // point on each kind of file (see rekordboxTimeline.ts). Read on both files here, the
    // last moment the source is still on disk when the rename below lands on its path.
    const sourceRate = [input, output].some((f) => isMp4(extname(f).toLowerCase()))
      ? Number((await probeOnce(input)).sampleRate) || 44100
      : 44100
    const sourceShiftMs = await rekordboxShiftOfFile(input, sourceRate)
    const outputShiftMs = await rekordboxShiftOfFile(tmp, plan.sampleRateHz ?? sourceRate)
    // The replaced file's side of the shift, read before the rename because the new file can
    // land on its path. Each read that fails leaves its neutral value.
    const replaced = replacesPath ? await readReplaced(replacesPath, tmp, output) : undefined
    // rekordbox's timeline follows the stream it decodes, so kept samples never move in it
    // (ALAC↔WAV measured 31/10), the same rule the self-check holds the analysis to.
    const rekordboxAudio = samplesKept
      ? undefined
      : {
          sourceShiftMs,
          outputShiftMs,
          trimmedMs: trimAf !== undefined ? (trim?.startSec ?? 0) * 1000 : 0,
          ...(plan.sampleRateHz ? { sampleRateHz: plan.sampleRateHz } : {}),
          ...(sampleCount ? { sampleCount } : {}),
        }
    // A rewrite lands on the source's own path, so the rename below would replace the
    // user's file with no way back. A copy of the original goes to Surco's trash first (see
    // surcoTrash.ts); unconfigured — the unit tests — keepOriginal keeps nothing and
    // the rename overwrites as it always did. Whether it is worth keeping is the
    // keeper's call, not this one's: it owns the user's setting, and deciding here left
    // the other two write paths (a format change, a NAS delete) ignoring it. What only
    // this scope knows is what the encode did — `codec` is the planner's own verdict,
    // 'copy' exactly when the audio passes through untouched — so that rides along.
    const landed = await landConversion({
      input,
      output,
      tmp,
      inPlace,
      codec,
      rekordboxAudio,
      replacesPath,
      probeOnce,
      sourceSamples,
      keepOverwritten,
      isCancelled,
      replaceShift,
      replaced,
      originalKept,
      onArchived: (entry) => {
        archived = entry
      },
    })
    archived = null
    originalKept = landed.originalKept
    const { fromBytes, replaceTraktorShift } = landed
    // Comes after the rename, not before: the patch has to describe the file as
    // it now exists at `output`, and the cue-writing branches above (copyCueFrames,
    // copyCuesToFlac, shiftFlacCues) only ever touched `tmp`.
    if (!copyOutOfLibrary)
      recordConversionPatch(
        input,
        output,
        meta,
        !removeCover,
        clearExtras ?? false,
        cueShift(),
        namesBefore,
        replacesPath ? { path: replacesPath, cueShift: replaceTraktorShift } : undefined,
      )
    // rekordbox indexes by path too, and unlike Traktor it stores the whole path in one
    // column, so the entry can follow the file even into another folder. Recorded here
    // for the same reason as the patch above: the file now exists at `output`.
    const repoint = rekordboxRepointFor(input, output, {
      replaces: replacesPath,
      meta: rekordboxMetaFrom(meta),
      audio: rekordboxAudio,
      ...(replaced
        ? {
            replaceShift,
            replaceAudio: {
              oldShiftMs: replaced.oldShiftMs,
              newShiftMs: outputShiftMs,
              ...(replaced.newRate ? { sampleRateHz: replaced.newRate } : {}),
              ...(sampleCount ? { sampleCount } : {}),
            },
          }
        : {}),
      fromBytes: replaced ? replaced.oldBytes : fromBytes,
      names: namesBefore && changedNames(namesBefore, meta),
    })
    if (repoint && !copyOutOfLibrary)
      recordRekordboxRepoint({
        ...repoint,
        ...(seratoCarryFailed ? { seratoCarryFailed: true as const } : {}),
      })
  } catch (e) {
    // The original was copied for a rename that never landed, so it is still on its own
    // path and the copy in Originals is a duplicate of a file nothing replaced.
    if (archived)
      await discardBackup(archived).catch((err) =>
        log.warn(`backup of an unreplaced original stayed in Originals: ${err}`),
      )
    // A rescued temp is no longer at `tmp` — the rescue renamed it away — so the unlink
    // below finds nothing and the finished conversion survives on its own. Returning
    // early anyway makes that explicit rather than load-bearing on an ENOENT, and puts
    // the landing place in the log: without it a rescue leaves no trace anywhere, and
    // the user is told only that another program holds the file, with no hint that the
    // work is sitting right there under a sibling name.
    const rescuedTo = (e as { rescuedTo?: string })?.rescuedTo
    if (rescuedTo) {
      log.warn(`rename never landed; conversion kept at ${rescuedTo}`)
      throw e
    }
    // Whether the half-written temp is still on disk decides who owns it next. The
    // delete usually succeeds and the file is gone for good; when it doesn't — a
    // network volume still holding the handle is the case that bites — the path has to
    // stay in the manifest so the next launch sweeps it. Swallowing that failure left
    // the temp parked in the user's music folder with nothing recording its existence,
    // which reads as "a file that never finished converting".
    // ENOENT means the temp was never created (the encode died before writing) or is
    // already gone, unless the folder still lists it under another spelling (see
    // removeTemp): only then did something survive to record as litter.
    const survived = await removeTemp(tmp)
    if (survived) {
      log.warn(`temp cleanup failed, left behind: ${tmp}`)
      Object.assign(e as object, { tmpSurvived: true })
    }
    throw e
  }
  const cutTail =
    trim?.endSec !== undefined && sourceDurationSec !== undefined
      ? Math.max(0, sourceDurationSec - trim.endSec)
      : 0
  return {
    normalizeSkipped,
    declickedSamples,
    written: {
      samplesKept,
      originalKept,
      ...(sourcePcm ? { sourcePcm } : {}),
      plan: {
        // The self-check looks for the file as it is named: an .aif or .mp4 written in place
        // keeps its extension.
        ext: isMp4File(output) ? '.mp4' : /\.aif$/i.test(output) ? '.aif' : ext,
        codec,
        ...(plan.sampleRateHz ? { sampleRateHz: plan.sampleRateHz } : {}),
        ...(plan.bitDepth ? { bitDepth: plan.bitDepth } : {}),
      },
      ...(sourceDurationSec !== undefined ? { sourceDurationSec } : {}),
      ...(proven ? { proven } : {}),
      ...(replaceShift ? { replaceShift } : reviewShift ? { replaceShift: reviewShift } : {}),
      ...(seratoCarryFailed ? { seratoCarryFailed: true as const } : {}),
      trimmedSec: trimAf !== undefined ? Math.max(0, trim?.startSec ?? 0) + cutTail : 0,
    },
  }
}

// The renderer's <audio> element decodes WAV/FLAC/MP3 but not AIFF, so an AIFF
// source plays nothing. We render it to a WAV the player can decode: keep only
// the audio (a stray attached-picture stream would make ffmpeg reject the
// single-stream RIFF container) and re-encode the PCM little-endian, since AIFF
// stores it big-endian and a stream copy would corrupt every sample.
export function previewWavArgs(input: string, output: string, codec: string): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    ...forcedInputArgs(input),
    '-i',
    input,
    '-map',
    '0:a',
    '-c:a',
    codec,
    output,
  ]
}

// Renders the whole track repaired, for the A/B against the original. null when the
// mode is off (nothing to preview) or the render was cancelled. The caller owns the
// output path (a quit-swept preview temp).
//
// Not timed out like the analysis reads: this is a full-length encode, and on a long
// side at the strong preset it can legitimately outrun ANALYSIS_TIMEOUT_MS — the same
// reason conversions run unbounded. What bounds it instead is the user: `onChild` hands
// the process out so a preset change (or a closed section) can kill it outright, which
// is also what makes the progress bar honest rather than a spinner nobody can escape.
export async function renderDeclickRepaired(
  input: string,
  output: string,
  mode: DeclickConfig,
  onProgress?: (done: number) => void,
  onChild?: (child: { kill: (signal: string) => void }) => void,
): Promise<{ path: string } | null> {
  const args = declickRepairedArgs(input, output, mode)
  if (!args) return null
  const duration = await probeDuration(input)
  return await new Promise((resolve, reject) => {
    // stderr is left unread: the clicks are counted by another pass, and an unread pipe
    // fills with ffmpeg's info-level chatter (decode errors on a damaged rip, a long tag
    // dump) until ffmpeg blocks on the write and the render never ends.
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'ignore'] })
    // A cancel kills the child mid-write: that's the expected end of a cancelled render,
    // not a failure (hence the `killed` flag the close handler reads), and the
    // half-written temp is swept at quit like every other preview render.
    let killed = false
    onChild?.({
      kill: (signal: string) => {
        killed = true
        child.kill(signal as NodeJS.Signals)
      },
    })
    child.on('error', reject)
    let out = ''
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk
      if (!onProgress || !duration) return
      const at = parseProgressSeconds(out)
      if (at !== null) onProgress(Math.min(1, at / duration))
    })
    child.on('close', (code) => {
      if (killed) return resolve(null)
      if (code !== 0) return reject(new Error(`ffmpeg exited ${code}`))
      onProgress?.(1)
      resolve({ path: output })
    })
  })
}

// Transcodes an AIFF into a WAV the player can decode, preserving the source bit
// depth exactly (the player only needs to play it, but losing precision for a
// preview would still misrepresent the rip).
export async function transcodeAiffToWav(input: string, output: string): Promise<void> {
  const codec = pcmCodec(sourceDepth(await probeAudio(input)), 'le')
  await run(ffmpegPath, previewWavArgs(input, output, codec), { maxBuffer: 1024 * 1024 * 32 })
}

// Re-muxes a FLAC keeping only its audio, dropping a malformed embedded picture
// (see flac.ts) that Chromium's <audio> demuxer refuses to open. `-c:a copy` is a
// lossless stream copy — instant and bit-identical — so the served preview is the
// same audio, just without the unreadable art. Global tags ride along by default.
export function stripPictureArgs(input: string, output: string): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    input,
    '-map',
    '0:a',
    '-c:a',
    'copy',
    output,
  ]
}

export async function stripFlacPicture(input: string, output: string): Promise<void> {
  await run(ffmpegPath, stripPictureArgs(input, output), { maxBuffer: 1024 * 1024 * 32 })
}

// The highest frequency the spectrogram image is ever drawn to. showspectrumpic always spans
// 0..Nyquist, so on a hi-res file the scale stretched with the container: at 192 kHz (Nyquist
// 96 kHz) the whole audible band was crushed into the bottom fifth of a fixed-height panel
// while 79% of it showed the empty octaves above 20 kHz. Capping the drawn range keeps the
// music filling the panel at every sample rate. 24 kHz (not 22.05) so a 48 kHz file — already
// drawn to exactly this — needs no resample, and so the ~22 kHz region the cutoff analysis
// cares about stays visible with a little air above it rather than sitting on the top edge.
export const SPECTRUM_TOP_HZ = 24000

// The top of the drawn range for a given file: the cap, or the file's own Nyquist when that
// is lower (44.1 kHz), since the cap must only ever remove empty headroom, never invent it.
// An unreadable sample rate falls back to the cap so the image is still framed like every
// other file's instead of collapsing to a zero-width band.
export function spectrogramTopHz(sampleRateHz: number): number {
  if (sampleRateHz <= 0) return SPECTRUM_TOP_HZ
  return Math.min(sampleRateHz / 2, SPECTRUM_TOP_HZ)
}

// showspectrumpic has no "draw up to N Hz" option — it always spans the input's full
// 0..Nyquist. The only way to stop it at the cap is to hand it audio whose Nyquist already IS
// the cap, so a hi-res file is resampled to twice the cap first. Everything at or below the
// cap is passed through untouched, so those images stay byte-for-byte what they were.
export function spectrogramFilter(sampleRateHz: number): string {
  // Emit a grayscale intensity map (loud = bright) and let the renderer recolor it
  // with theme tokens, so the same image follows both the light and dark Tokyo Night
  // palettes. cividis grays to a monotonic ramp, so its luminance still tracks
  // amplitude cleanly. Bump the cache namespace when this changes so images cached
  // under the old palette regenerate instead of showing stale colors.
  //
  // gain=1 (not 2) with the default 120 dB range, mirroring Spek's own −120…0 dBFS
  // map (spek-fft.cc emits 10·log10(power); spek-spectrogram.cc spans LRANGE=−120 to
  // URANGE=0). gain=2 doubled the intensity, lifting the quantization noise above a
  // codec wall (~16 kHz on a fake 320) from black into the renderer's mid-blue ramp,
  // so a wall the file does not pass read as full band. But narrowing the range to
  // hide that noise (an earlier 60 dB attempt) also clipped the genuine −60…−90 dB HF
  // transients Spek shows reaching ~22 kHz. The honest fix keeps the full range here
  // and fades the bottom of the recolor ramp to the panel instead (see
  // spectrumColors.ts), exactly how Spek's palette sinks its low end to black.
  const draw = 'showspectrumpic=s=1000x320:legend=0:color=cividis:gain=1,format=gray'
  if (sampleRateHz <= SPECTRUM_TOP_HZ * 2) return draw
  // The default (swr) resampler, deliberately: soxr is an optional build flag, and the
  // bundled ffmpeg-static fails outright with "Error reinitializing filters!" when asked for
  // it. That build also differs between macOS and Windows, so a filter that depends on an
  // optional component is a per-platform breakage waiting to happen. swr's quality is
  // irrelevant here anyway — this feeds a 1000x320 picture, not the audio the user keeps.
  return `aresample=${SPECTRUM_TOP_HZ * 2},${draw}`
}

export async function generateSpectrogram(
  input: string,
  sampleRateHz: number,
  signal?: AbortSignal,
): Promise<string> {
  const out = join(tmpdir(), tmpName('spec', 'png'))
  try {
    await run(
      ffmpegPath,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        ...forcedInputArgs(input),
        '-i',
        input,
        '-lavfi',
        spectrogramFilter(sampleRateHz),
        out,
      ],
      { timeout: ANALYSIS_TIMEOUT_MS, signal },
    )
    const buf = await readFile(out)
    return `data:image/png;base64,${buf.toString('base64')}`
  } finally {
    await unlink(out).catch(() => {})
  }
}

export interface CoverProcessOpts {
  maxSize: number
  square: boolean
  upscale: boolean
}

// The -vf chain a cover embed runs through. By default the size cap only shrinks
// (the min() clamp — enlarging would invent pixels nobody asked for); `upscale`
// turns the cap into a target so smaller art is scaled up to it too, which with
// `square` lands every cover on exactly target×target. Upscaling needs a target,
// so it is ignored when maxSize is 0 ("no limit", internally the 4000 sentinel).
// The square crop runs first: cropping after an upscale would cut away pixels the
// scale just paid for and land below target.
export function coverFilter(opts: CoverProcessOpts): string {
  const max = opts.maxSize > 0 ? opts.maxSize : 4000
  const scale =
    opts.upscale && opts.maxSize > 0
      ? `scale=${max}:${max}:force_original_aspect_ratio=decrease:flags=lanczos`
      : `scale='min(${max},iw)':'min(${max},ih)':force_original_aspect_ratio=decrease`
  return opts.square ? `crop='min(iw,ih)':'min(iw,ih)',${scale}` : scale
}

// Art that already satisfies the settings is copied, not re-encoded. Every embed came
// through here, including a file's own cover on a same-format update, and each pass
// decoded and re-encoded it: a user's 85 KB front cover came back 53 KB after an update
// meant only to refresh the thumbnail (17/09/2026), and the next update would have
// degraded it again. A copy rather than the input path itself: the caller unlinks what
// it is handed, and the input may be the user's own dropped file.
export async function processCover(input: string, opts: CoverProcessOpts): Promise<string> {
  const vf = coverFilter(opts)
  const out = join(tmpdir(), tmpName('cover-proc', 'jpg'))
  if (await coverFitsAsIs(input, opts)) {
    await copyFile(input, out)
    return out
  }
  await run(ffmpegPath, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    input,
    '-vf',
    vf,
    '-q:v',
    '2',
    out,
  ])
  return out
}

// Mirrors coverFilter: no shrink needed under the cap, no crop needed when already
// square, no enlargement needed at the target. Anything but a JPEG is transcoded, since
// every consumer expects one at the .jpg path.
async function coverFitsAsIs(input: string, opts: CoverProcessOpts): Promise<boolean> {
  if (!(await isJpeg(input))) return false
  const { width, height } = await probeCoverDims(input)
  if (!width || !height) return false
  const max = opts.maxSize > 0 ? opts.maxSize : 4000
  if (width > max || height > max) return false
  if (opts.square && width !== height) return false
  if (opts.upscale && opts.maxSize > 0 && Math.max(width, height) < max) return false
  return true
}

export interface BandSpec {
  freqHz: number
  widthHz: number
}

// Measures the energy in each high-frequency band by FFT over a sample of the
// track (see fftBands.ts) and hands the per-band levels to detectCutoff, which
// spots the codec's lowpass and the saw-tooth of reconstructed highs.
export async function analyzeCutoff(
  input: string,
  sampleRateHz: number,
  signal?: AbortSignal,
  durationSec?: number,
): Promise<
  CutoffResult & {
    upsampled: boolean
    resolution: Resolution
    fineWall?: boolean
    fineStepDb?: number
  }
> {
  const nyquist = sampleRateHz / 2
  const freqs = bandFrequencies(nyquist)
  if (freqs.length < 2)
    return {
      cutoffHz: nyquist,
      processed: false,
      hasKnee: false,
      upsampled: false,
      // Too few bands to measure anything; a rate this low makes no hi-res claim to check.
      resolution: detectResolution(sampleRateHz, -Infinity, -Infinity),
    }
  const fineFreqs = fineBandFrequencies(nyquist)
  // Only worth probing the 22.05 kHz wall when Nyquist clears the upper band; on a
  // native 44.1 kHz file there is no headroom above it to read.
  const probesUpsample = nyquist >= UPSAMPLE_MIN_NYQUIST_HZ

  const specs: BandSpec[] = [
    ...freqs.map((freqHz) => ({ freqHz, widthHz: BAND_WIDTH_HZ })),
    ...fineFreqs.map((freqHz) => ({ freqHz, widthHz: FINE_BAND_WIDTH_HZ })),
    ...(probesUpsample
      ? [UPSAMPLE_PROBE_BELOW_HZ, UPSAMPLE_PROBE_ABOVE_HZ].map((freqHz) => ({
          freqHz,
          widthHz: FINE_BAND_WIDTH_HZ,
        }))
      : []),
  ]
  // Duration only positions the probes, so the library sweep can hand one in to grade
  // a file as if trimmed; without it they all fall at the start, which still measures
  // the track, just less representatively.
  const spreadSec = durationSec ?? (await probeDuration(input, signal)) ?? 0
  const rms = await measureBands(input, specs, sampleRateHz, spreadSec, signal)
  const bands = freqs.map((freqHz) => ({
    freqHz,
    rmsDb: rms.get(`${freqHz}x${BAND_WIDTH_HZ}`) ?? -Infinity,
  }))
  const fine = fineFreqs.map((freqHz) => ({
    freqHz,
    rmsDb: rms.get(`${freqHz}x${FINE_BAND_WIDTH_HZ}`) ?? -Infinity,
  }))
  const belowDb = rms.get(`${UPSAMPLE_PROBE_BELOW_HZ}x${FINE_BAND_WIDTH_HZ}`) ?? -Infinity
  const aboveDb = rms.get(`${UPSAMPLE_PROBE_ABOVE_HZ}x${FINE_BAND_WIDTH_HZ}`) ?? -Infinity
  const upsampled = probesUpsample && detectUpsample(belowDb, aboveDb)
  // The same two bands read as a full answer rather than one accusation: an upsample, a
  // confirmed hi-res, or an honest "could not tell". Without it a genuine hi-res file got
  // no statement at all, which reads exactly like an analysis that never ran. The 9–11 kHz
  // plateau goes with them so the floor guard can tell real (if quiet) ultrasonics from two
  // bands of dither, which on their own look like a gentle taper and read as genuine hi-res.
  const resolution = detectResolution(sampleRateHz, belowDb, aboveDb, plateauDb(bands))
  // The steepest fine step is the number the wall verdict rests on; measured
  // here once so the caption can cite it instead of the UI re-deriving anything.
  return {
    ...detectCutoff(bands, nyquist, fine),
    upsampled,
    resolution,
    fineWall: fineBandsShowWall(fine),
    fineStepDb: steepestFineStep(fine),
  }
}

// Reads the three figures we surface from ebur128's end-of-run Summary block.
// ebur128 also prints a per-frame log line (each carrying its own "I:" and
// "LRA:") for the whole track, and at t≈0 those read the -70 LUFS gate floor and
// 0.0 LU — so we must parse the final "Summary:" block, not the first match, or a
// perfectly loud track reports as near-silent. The "I:" / "Peak:" anchors are
// unique to the integrated-loudness and true-peak rows; "LRA:" matches the
// range value but not "LRA low/high:" (no colon right after "LRA"). A -inf
// reading (silence) becomes -Infinity so the UI shows "−∞" instead of NaN.
// The convert-time face of the resolution verdict: just the bands the decision
// needs (the 9-11 kHz plateau reference and the two probes around the 22.05 kHz
// wall), one astats pass instead of the full spectrum analysis. Same detectors,
// same thresholds, so the corrected-rate policy can never disagree with the
// verdict the editor shows.
export async function measureResolution(
  input: string,
  sampleRateHz: number,
  signal?: AbortSignal,
): Promise<Resolution> {
  if (sampleRateHz / 2 < UPSAMPLE_MIN_NYQUIST_HZ) return 'native'
  const plateauFreqs = [9000, 10000, 11000]
  const specs: BandSpec[] = [
    ...plateauFreqs.map((freqHz) => ({ freqHz, widthHz: BAND_WIDTH_HZ })),
    ...[UPSAMPLE_PROBE_BELOW_HZ, UPSAMPLE_PROBE_ABOVE_HZ].map((freqHz) => ({
      freqHz,
      widthHz: FINE_BAND_WIDTH_HZ,
    })),
  ]
  const durationSec = (await probeDuration(input, signal)) ?? 0
  const rms = await measureBands(input, specs, sampleRateHz, durationSec, signal)
  const bands = plateauFreqs.map((freqHz) => ({
    freqHz,
    rmsDb: rms.get(`${freqHz}x${BAND_WIDTH_HZ}`) ?? -Infinity,
  }))
  return detectResolution(
    sampleRateHz,
    rms.get(`${UPSAMPLE_PROBE_BELOW_HZ}x${FINE_BAND_WIDTH_HZ}`) ?? -Infinity,
    rms.get(`${UPSAMPLE_PROBE_ABOVE_HZ}x${FINE_BAND_WIDTH_HZ}`) ?? -Infinity,
    plateauDb(bands),
  )
}

// One minute of decoded samples is plenty: the measured separation is total
// (padding reads exactly 0% low-byte use, every real 24-bit source 99.5%+).
const BITS_SCAN_SECONDS = 60
// Below this many non-silent samples the scan saw mostly digital silence and
// makes no claim; silence has zero in EVERY byte and proves nothing.
const BITS_MIN_CONTENT_SAMPLES = 100_000
// The verdict bands, wide apart on purpose: under this share of used low bytes
// the padding is proven, above BITS_FULL_MIN_PCT the depth is real, and the
// middle answers 'unknown' out loud — silence here would be indistinguishable
// from a file the probe never qualified for, the exact ambiguity the resolution
// verdict already learned to avoid. The middle IS reached: a 24-bit WAV holding
// gain-shifted 16-bit audio measured 7.0%, and a track whose fade-out alone was
// computed at a wider depth measured 0.6% over its whole length.
// 0.05, not the 0.01 this read for two releases: the value used to be rounded to
// one decimal before the comparison, which swallowed everything under 0.05 into
// 0.0 and made the stricter figure unreachable. Measuring a library settled which
// of the two to keep — 54 qualifying files split cleanly into 0.0% and 99.5%+,
// with nothing in between, so the looser bound costs no verdict and the rounding
// is gone from the comparison.
const BITS_PADDED_MAX_PCT = 0.05
const BITS_FULL_MIN_PCT = 50

// The exact bit-depth check: 16-bit audio padded into a 24-bit container leaves
// the lowest byte of every sample at zero, while any genuine 24-bit pipeline
// (interpolation, dither, analog noise) fills it. Only integer 24-bit
// declarations qualify: lossy codecs and float PCM have no fixed width to
// verify. Channels are decoded as they are; a downmix would blend low bytes
// into false signal, and a resample would synthesize them.
export async function analyzeBitsUsage(
  input: string,
  signal?: AbortSignal,
): Promise<{ usage: 'full' | 'padded16' | 'unknown'; lowBytePct?: number } | null> {
  const probed = await probeAudio(input)
  if (probed.bitsPerRawSample !== 24 || probed.sampleFmt.includes('flt')) return null
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    ...forcedInputArgs(input),
    '-i',
    input,
    '-t',
    String(BITS_SCAN_SECONDS),
    '-c:a',
    'pcm_s24le',
    '-f',
    's24le',
    '-',
  ]
  const { stdout } = await run(ffmpegPath, args, {
    encoding: 'buffer',
    maxBuffer: 1024 * 1024 * 96,
    timeout: ANALYSIS_TIMEOUT_MS,
    signal,
  })
  const buf = stdout as unknown as Buffer
  const n = Math.floor(buf.length / 3)
  let content = 0
  let lowUsed = 0
  for (let i = 0; i < n; i++) {
    const o = i * 3
    if (buf[o] === 0 && buf[o + 1] === 0 && buf[o + 2] === 0) continue
    content++
    if (buf[o] !== 0) lowUsed++
  }
  // The file qualified but the scan cannot judge it: say so instead of the
  // silence a 16-bit file gets. Null stays reserved for "nothing to verify".
  if (content < BITS_MIN_CONTENT_SAMPLES) return { usage: 'unknown' }
  // Judged at full precision, reported rounded: rounding first made a share of
  // 0.0158% read as 0.0 and clear a 0.01 bound it was actually over.
  const exact = (lowUsed / content) * 100
  const lowBytePct = Number(exact.toFixed(1))
  if (exact <= BITS_PADDED_MAX_PCT) return { usage: 'padded16', lowBytePct }
  if (exact >= BITS_FULL_MIN_PCT) return { usage: 'full', lowBytePct }
  return { usage: 'unknown', lowBytePct }
}

export function parseLoudness(
  stderr: string,
): Pick<LoudnessResult, 'integratedLufs' | 'truePeakDb' | 'lra' | 'threshold'> | null {
  const start = stderr.lastIndexOf('Summary:')
  if (start === -1) return null
  const summary = stderr.slice(start)
  const num = (m: RegExpMatchArray | null): number | null =>
    m ? (m[1] === '-inf' ? -Infinity : Number(m[1])) : null
  const integratedLufs = num(summary.match(/\bI:\s*(-inf|-?[\d.]+)\s*LUFS/))
  const truePeakDb = num(summary.match(/\bPeak:\s*(-inf|-?[\d.]+)\s*dBFS/))
  const lra = num(summary.match(/\bLRA:\s*(-inf|-?[\d.]+)\s*LU\b/))
  // The integrated-loudness gate, which the conversion's loudnorm pass needs as
  // measured_thresh; the one under "Loudness range" is a different gate.
  const threshold = num(
    summary.match(/Integrated loudness:[\s\S]*?Threshold:\s*(-inf|-?[\d.]+)\s*LUFS/),
  )
  if (integratedLufs === null || truePeakDb === null || lra === null) return null
  return { integratedLufs, truePeakDb, lra, ...(threshold === null ? {} : { threshold }) }
}

function silentChannelOf(readings: (number | null)[]): 'left' | 'right' | null {
  if (readings.length !== 2) return null
  const [first, second] = readings
  if (first === null && second !== null) return 'left'
  if (first !== null && second === null) return 'right'
  return null
}

export interface AstatsResult {
  balanceDb: number | null
  silentChannel: 'left' | 'right' | null
  dcOffset: number | null
  crestDb: number | null
  noiseFloorDb: number | null
  peakCount: number | null
}

// Pulls the channel checks out of astats' summary. Every line carries a
// "[Parsed_astats_0 @ …]" prefix; sections are introduced by "Channel: N" and
// "Overall". Per-channel RMS gives the L/R balance; the Overall block gives DC
// offset, crest (peak − RMS) and the noise floor. ffmpeg can print "nan"/"-inf"
// (e.g. a silent channel), so every value is finite-checked and a non-finite one
// is dropped — the caller then hides that pill instead of showing "−∞"/"NaN".
// Returns null only when there is no astats block at all.
export function parseAstats(stderr: string): AstatsResult | null {
  const finite = (s: string): number | null => {
    const n = Number(s)
    return Number.isFinite(n) ? n : null
  }
  const channelRms: number[] = []
  const channelReadings: (number | null)[] = []
  const overall: { peak?: number; rms?: number; dc?: number; noise?: number; count?: number } = {}
  let section: 'channel' | 'overall' | null = null
  let seen = false
  for (const raw of stderr.split('\n')) {
    const line = raw.replace(/^\[Parsed_astats[^\]]*\]\s*/, '').trim()
    if (/^Channel:\s*\d+/.test(line)) {
      section = 'channel'
      seen = true
    } else if (line === 'Overall') {
      section = 'overall'
      seen = true
    } else if (section === 'channel') {
      const m = line.match(/^RMS level dB:\s*(\S+)/)
      if (m) {
        const v = finite(m[1])
        channelReadings.push(v)
        if (v !== null) channelRms.push(v)
      }
    } else if (section === 'overall') {
      const peak = line.match(/^Peak level dB:\s*(\S+)/)
      if (peak) overall.peak = finite(peak[1]) ?? undefined
      const rms = line.match(/^RMS level dB:\s*(\S+)/)
      if (rms) overall.rms = finite(rms[1]) ?? undefined
      const dc = line.match(/^DC offset:\s*(\S+)/)
      if (dc) {
        const v = finite(dc[1])
        if (v !== null) overall.dc = Math.abs(v)
      }
      const noise = line.match(/^Noise floor dB:\s*(\S+)/)
      if (noise) overall.noise = finite(noise[1]) ?? undefined
      const count = line.match(/^Peak count:\s*(\S+)/)
      if (count) overall.count = finite(count[1]) ?? undefined
    }
  }
  if (!seen) return null
  return {
    // Both channels must be finite; a dropped (silent) channel leaves length < 2.
    balanceDb: channelRms.length >= 2 ? Math.abs(channelRms[0] - channelRms[1]) : null,
    silentChannel: silentChannelOf(channelReadings),
    dcOffset: overall.dc ?? null,
    crestDb:
      overall.peak !== undefined && overall.rms !== undefined ? overall.peak - overall.rms : null,
    noiseFloorDb: overall.noise ?? null,
    peakCount: overall.count ?? null,
  }
}

// An MD5 of the decode as 16-bit stereo 44.1 kHz, so two containers of the same samples
// (a 24-bit AIFF whose low byte is empty and its 16-bit WAV) read as the same audio
// whatever their headers declare. Null when the file cannot be decoded.
export async function audioFingerprint(
  input: string,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const { stdout } = await run(
      ffmpegPath,
      [
        '-v',
        'error',
        ...forcedInputArgs(input),
        '-i',
        input,
        '-map',
        '0:a:0',
        '-ac',
        '2',
        '-ar',
        '44100',
        '-c:a',
        'pcm_s16le',
        '-f',
        'md5',
        '-',
      ],
      { maxBuffer: 1024 * 64, timeout: ANALYSIS_TIMEOUT_MS, signal },
    )
    const match = String(stdout).match(/MD5=([0-9a-f]{32})/)
    return match ? match[1] : null
  } catch (err) {
    if (isAbortError(err)) throw err
    return null
  }
}

// Same-master probe, at 44.1 kHz throughout. A lag found at a lower rate cannot settle a
// 44.1 kHz offset that is not a multiple of the decimation, and on tonal or looped
// material the true offset, falling between coarse samples, scores below a repeat a beat
// away: the coarse search then hands the refinement the wrong neighbourhood. The first
// 91 s of each copy (~16 MB) hold the 60 s compared plus the one second of reach.
const PAIR_DECODE_SECONDS = 91

const HEAD_WINDOW_SECONDS = 5
const HEAD_SAME_CORRELATION = 0.9

// Where the current file's audio starts inside the original it was trimmed from, in ms at
// 44.1 kHz sample precision, looked for up to maxSec in. Null when either is silent there,
// when the best fit would start before the original, or when it does not correlate as the
// same master.
export async function headOffsetMs(
  original: string,
  current: string,
  maxSec: number,
  signal?: AbortSignal,
): Promise<number | null> {
  const decode = (input: string): Promise<Float32Array> =>
    decodePcm(input, {
      sampleRate: PAIR_RATE,
      seconds: maxSec + HEAD_WINDOW_SECONDS + 1,
      maxBufferMb: 16,
      signal,
    })
  let orig: Float32Array
  let cur: Float32Array
  try {
    ;[orig, cur] = await Promise.all([decode(original), decode(current)])
  } catch (err) {
    if (isAbortError(err)) throw err
    return null
  }
  const lag = bestLag(cur, orig, 0, Math.round(maxSec * PAIR_RATE))
  if (lag === null || lag < 0) return null
  const end = Math.min(HEAD_WINDOW_SECONDS * PAIR_RATE, cur.length, orig.length - lag)
  const correlation = correlationAt(cur, 0, orig, lag, end)
  if (correlation === null || correlation < HEAD_SAME_CORRELATION) return null
  return (lag / PAIR_RATE) * 1000
}

// The wider search behind PairFacts.versionCorrelation. Lengths that differ by more than
// VERSION_GAP_SEC may be one master with a trimmed or padded head, shifted further than the
// probe's one second; both copies are decoded here and searched again in the analysis worker
// (pairLag.versionMatch) as far as the gap plus a second. A gap past its bounded reach
// (beyondVersionReach) is not searched: the renderer calls those lengths another version from
// the durations alone.
async function versionCorrelation(
  a: string,
  b: string,
  gapSec: number,
  signal?: AbortSignal,
): Promise<number | undefined> {
  const reachSec = gapSec + 1
  if (beyondVersionReach(gapSec)) return undefined
  const decode = (input: string): Promise<Float32Array> =>
    decodePcm(input, {
      sampleRate: VERSION_RATE,
      seconds: PAIR_DECODE_SECONDS + Math.ceil(reachSec),
      maxBufferMb: 16,
      signal,
    })
  let pa: Float32Array
  let pb: Float32Array
  try {
    ;[pa, pb] = await Promise.all([decode(a), decode(b)])
  } catch (err) {
    if (isAbortError(err)) throw err
    return undefined
  }
  // The pool runs a job to its end, with no way to cancel it: the abortable part is the
  // decode above, and the search itself is bounded (an FFT of 2^19 points). A failed search
  // says nothing, so comparePair keeps its ±1 s facts.
  try {
    const match = await runInWorker<number | null>(
      { type: 'versionMatch', a: pa, b: pb, reachSec },
      [pa.buffer as ArrayBuffer, pb.buffer as ArrayBuffer],
    )
    return match ?? undefined
  } catch {
    return undefined
  }
}

const REPLACE_OLD_SLACK_SAMPLES = 441

// Decodes one window of a file at exact-sample precision, zero-padded or cut to `samples`
// where `from` falls before the start or the file ends early. Padding is only for the new
// file: the old window keeps its real length when it is clearly short, so a short one is seen as short.
async function decodeReplaceWindow(
  input: string,
  from: number,
  samples: number,
  pad: boolean,
  signal?: AbortSignal,
): Promise<Float32Array> {
  const lead = Math.max(0, Math.round(-from * PAIR_RATE))
  const decoded = await decodePcm(input, {
    sampleRate: PAIR_RATE,
    startSec: Math.max(0, from),
    seconds: (samples - lead) / PAIR_RATE,
    maxBufferMb: 8,
    exactStart: true,
    signal,
  })
  if (!pad) {
    // ffmpeg's -t can land a few samples short of what it implies, and a length that is off by
    // one would make every window read as "cut short" and the measure silently give up. A gap
    // under REPLACE_OLD_SLACK_SAMPLES is rounding and is zero-padded; a bigger one is a short track.
    const out = new Float32Array(
      decoded.length >= samples - REPLACE_OLD_SLACK_SAMPLES ? samples : decoded.length,
    )
    out.set(decoded.subarray(0, out.length))
    return out
  }
  const out = new Float32Array(samples)
  out.set(decoded.subarray(0, samples - lead), lead)
  return out
}

// How far a replacement moved the audio against the file it replaces: head and tail
// windows of both are decoded in parallel by ffmpeg and the correlation runs in the worker,
// since a 2^21-point FFT on the main process blocks it past 100 ms. A measurement that fails
// never throws, only a cancel does. A cancel kills every ffmpeg of the measurement; a failed
// decode does not stop the others, which all settle before it answers.
// `trimmed` is the stretch of `old` that `current` was cut from, when `current` is a conversion
// of `old` itself: a trim can move the music further than the search reaches and cut the old
// tail window away, so the windows go where the trim says the music is, the shift still comes
// out against `old`, and nothing is left for another master to explain.
export async function measureReplaceShift(
  old: string,
  current: string,
  signal?: AbortSignal,
  trimmed?: TrimRange,
): Promise<ReplaceShift> {
  signal?.throwIfAborted()
  const duration = await probeDuration(old, signal)
  signal?.throwIfAborted()
  if (duration === null) return { unmoved: 'unreadable' }
  const startSec = trimmed?.startSec ?? 0
  const keptEnd = Math.min(duration, trimmed?.endSec ?? duration)
  const width = REPLACE_WINDOW_SECONDS * PAIR_RATE
  const wide = width + 2 * REPLACE_REACH_SECONDS * PAIR_RATE
  let headAt = startSec + REPLACE_HEAD_AT_SECONDS
  let tailAt = keptEnd - REPLACE_TAIL_BEFORE_END_SECONDS - REPLACE_WINDOW_SECONDS
  // A conversion of the copy itself holds the same audio, so the depth that keeps a replacement's
  // windows out of looped intros buys nothing when a trim keeps too little for both: they go a
  // third and two thirds into what was kept instead of giving up.
  if (trimmed && tailAt < headAt + REPLACE_WINDOW_SECONDS) {
    const kept = keptEnd - startSec
    headAt = startSec + kept / 3 - REPLACE_WINDOW_SECONDS / 2
    tailAt = startSec + (2 * kept) / 3 - REPLACE_WINDOW_SECONDS / 2
  }
  const tailWanted = tailAt >= headAt + REPLACE_WINDOW_SECONDS
  const windowAt = (t: number) => ({
    old: decodeReplaceWindow(old, t, width, false, signal),
    new: decodeReplaceWindow(current, t - startSec - REPLACE_REACH_SECONDS, wide, true, signal),
  })
  const head = windowAt(headAt)
  const tail = tailWanted ? windowAt(tailAt) : null
  const settled = await Promise.allSettled([
    head.old,
    head.new,
    ...(tail ? [tail.old, tail.new] : []),
  ])
  signal?.throwIfAborted()
  const [headOld, headNew, tailOld, tailNew] = settled
  if (headOld.status === 'rejected' || (tailOld && tailOld.status === 'rejected')) {
    return { unmoved: 'unreadable' }
  }
  const windowOf = (
    o: PromiseSettledResult<Float32Array> | undefined,
    n: PromiseSettledResult<Float32Array> | undefined,
  ): ReplaceWindow | null =>
    o?.status === 'fulfilled' && n?.status === 'fulfilled' ? { old: o.value, new: n.value } : null
  const headWindow = windowOf(headOld, headNew)
  const tailWindow = windowOf(tailOld, tailNew)
  const transfer = [headWindow, tailWindow].flatMap((w) =>
    w ? [w.old.buffer as ArrayBuffer, w.new.buffer as ArrayBuffer] : [],
  )
  const measured = await runInWorker<ReplaceShift>(
    { type: 'replaceShift', head: headWindow, tail: tailWindow },
    transfer,
  )
  const exact: ReplaceShift =
    'moved' in measured ? { moved: Math.round(measured.moved - startSec * 1000) } : measured
  if (trimmed) return exact
  // The exact measure needs the same master; another one (other lead-in, EQ or clock) never lines
  // up sample by sample, and leaving it unmoved puts the cues hundreds of ms off. Its loudness
  // contour still lines up, so that is measured instead, but never on a drift (a step between
  // head and tail is an edit) nor without both windows read (a short track or an unreadable new
  // file has nothing for six windows either).
  if (!('unmoved' in exact) || exact.unmoved !== 'noMatch' || !headWindow || !tailWindow) {
    return exact
  }
  return (await measureMasterShift(old, current, duration, signal)) ?? exact
}

// Null when the envelope does not line up or the measure fails: only a cancel throws.
async function measureMasterShift(
  old: string,
  current: string,
  duration: number,
  signal?: AbortSignal,
): Promise<ReplaceShift | null> {
  // The new file's length is not probed: a minute over the old one covers another lead-in, and a
  // file longer than that overruns the buffer and stays unmoved, as a different edit should.
  const maxBufferMb = Math.ceil(((duration + 60) * MASTER_RATE * 4) / 1e6) + 1
  try {
    const [pcmOld, pcmNew] = await Promise.all([
      decodePcm(old, { sampleRate: MASTER_RATE, maxBufferMb, signal }),
      decodePcm(current, { sampleRate: MASTER_RATE, maxBufferMb, signal }),
    ])
    const moved = await runInWorker<number | null>(
      { type: 'masterShift', old: pcmOld, current: pcmNew },
      [pcmOld.buffer as ArrayBuffer, pcmNew.buffer as ArrayBuffer],
    )
    return moved === null ? null : { moved, master: 'other' }
  } catch {
    signal?.throwIfAborted()
    return null
  }
}

// Aligns two copies and says how alike they are over a minute of both (from 30 s, or from
// the start when a is under 90 s). Calibrated on 26 real pairs: the same master
// correlates 0.992 to 0.9999, a different source 0.38 to 0.86. Null when either file
// cannot be decoded or is under 10 s, when either side is silent where they meet or they
// share under 10 s there, or when the best fit is inverted or unrelated (gain <= 0):
// none of those supports a same-master claim either way.
export async function comparePair(
  a: string,
  b: string,
  version = false,
  signal?: AbortSignal,
): Promise<PairProbe | null> {
  if (!version) return alignedPair(a, b, signal)
  const [facts, aSec, bSec] = await Promise.all([
    alignedPair(a, b, signal),
    probeDuration(a, signal),
    probeDuration(b, signal),
  ])
  const gapSec = aSec != null && bSec != null ? Math.abs(aSec - bSec) : 0
  const wide = gapSec > VERSION_GAP_SEC ? await versionCorrelation(a, b, gapSec, signal) : undefined
  if (wide === undefined) return facts
  return facts ? { ...facts, versionCorrelation: wide } : { versionCorrelation: wide }
}

// How much of the end is compared, all the way to where the shorter copy stops.
const PAIR_TAIL_SECONDS = 75

// Whether two copies whose titles disagree are one recording: the lengths, the opening and
// the ending all have to say so, because two mixes can share either. Null only when a file
// could not be read, which is no answer to keep; audio that does not line up is a no.
export async function sameAudioThroughout(
  a: string,
  b: string,
  signal?: AbortSignal,
): Promise<boolean | null> {
  const [aSec, bSec] = await Promise.all([probeDuration(a, signal), probeDuration(b, signal)])
  if (aSec == null || bSec == null) return null
  if (Math.abs(aSec - bSec) > VERSION_GAP_SEC) return false
  const tailStart = Math.max(0, Math.min(aSec, bSec) - PAIR_TAIL_SECONDS)
  // A track the tail covers whole has nothing left for the opening to add.
  if (tailStart > 0) {
    const head = await decodePair(a, b, signal)
    if (!head) return null
    if (!sameMaster(comparePcm(...head))) return false
  }
  const tail = await decodePair(a, b, signal, tailStart)
  return tail && sameMaster(comparePcm(...tail, true))
}

const sameMaster = (facts: PairFacts | null): boolean =>
  facts !== null && facts.correlation >= SAME_MASTER_CORRELATION

async function alignedPair(a: string, b: string, signal?: AbortSignal): Promise<PairFacts | null> {
  const pair = await decodePair(a, b, signal)
  return pair && comparePcm(...pair)
}

async function decodePair(
  a: string,
  b: string,
  signal?: AbortSignal,
  startSec?: number,
): Promise<[Float32Array, Float32Array] | null> {
  const decode = (input: string): Promise<Float32Array> =>
    decodePcm(input, {
      sampleRate: PAIR_RATE,
      startSec,
      // A VBR MP3 can seek further off than the second the two are lined up within.
      exactStart: startSec !== undefined && /\.mp3$/i.test(input),
      seconds: PAIR_DECODE_SECONDS,
      maxBufferMb: 16,
      signal,
    })
  try {
    return await Promise.all([decode(a), decode(b)])
  } catch (err) {
    if (isAbortError(err)) throw err
    return null
  }
}

function comparePcm(pa: Float32Array, pb: Float32Array, toEnd = false): PairFacts | null {
  const minSamples = PAIR_MIN_SECONDS * PAIR_RATE
  if (pa.length < minSamples || pb.length < minSamples) return null
  const lag = bestLag(pa, pb, pa.length >= 40 * PAIR_RATE ? 30 * PAIR_RATE : 0)
  if (lag === null) return null
  const from = !toEnd && pa.length >= 90 * PAIR_RATE ? 30 * PAIR_RATE : 0
  const start = Math.max(from, -lag)
  const window = toEnd ? Infinity : PAIR_WINDOW_SECONDS * PAIR_RATE
  const end = Math.min(from + window, pa.length, pb.length - lag)
  const n = end - start
  let sa = 0
  let sb = 0
  let saa = 0
  let sbb = 0
  let sab = 0
  for (let i = start; i < end; i++) {
    const x = pa[i]
    const y = pb[i + lag]
    sa += x
    sb += y
    saa += x * x
    sbb += y * y
    sab += x * y
  }
  const silent = n * PAIR_SILENT_RMS ** 2
  if (n < minSamples || saa < silent || sbb < silent || sab <= 0) return null
  const gain = sab / sbb
  let residual = 0
  for (let i = start; i < end; i++) {
    const d = pa[i] - gain * pb[i + lag]
    residual += d * d
  }
  return {
    correlation: (n * sab - sa * sb) / Math.sqrt((n * saa - sa * sa) * (n * sbb - sb * sb)),
    residualDb: residual === 0 ? -Infinity : 10 * Math.log10(residual / saa),
    gainDb: 20 * Math.log10(gain),
  }
}

// The stretch the glimpse shows, how far either side of it the two copies are searched for
// their offset (comparePair's one second of reach), and how many columns it is drawn in.
const GLIMPSE_SECONDS = 0.4
const GLIMPSE_REACH_SECONDS = 1
const GLIMPSE_COLUMNS = 600

// Finds where the worse copy's limiter works hardest (one astats pass, windows of 16384
// samples on the first channel, ~0.25 s on a 6-minute WAV) and returns that stretch of both
// copies at the worse copy's rate, lined up and at the same loudness. The worse copy's own
// rate keeps its flattened peaks from being reshaped by a resampler. Null when either copy
// cannot be decoded, or the worse one has no ceiling to find.
export async function limiterGlimpse(
  worse: string,
  better: string,
  sampleRate: number,
  signal?: AbortSignal,
): Promise<LimiterGlimpse | null> {
  try {
    const { stdout } = await run(
      ffmpegPath,
      [
        '-v',
        'error',
        ...forcedInputArgs(worse),
        '-i',
        worse,
        '-map',
        '0:a:0',
        '-af',
        'pan=mono|c0=c0,asetnsamples=n=16384,astats=metadata=1:reset=1:measure_perchannel=Peak_count+Min_level+Max_level:measure_overall=none,ametadata=print:file=-',
        '-f',
        'null',
        '-',
      ],
      { maxBuffer: 1024 * 1024 * 16, timeout: ANALYSIS_TIMEOUT_MS, signal },
    )
    const at = pickCeilingWindow(String(stdout))
    if (at === null) return null
    const startSec = Math.max(0, at - GLIMPSE_REACH_SECONDS)
    const decode = (input: string): Promise<Float32Array> =>
      decodePcm(input, {
        sampleRate,
        startSec,
        seconds: at - startSec + GLIMPSE_SECONDS + GLIMPSE_REACH_SECONDS,
        maxBufferMb: 16,
        signal,
      })
    const [a, b] = await Promise.all([decode(worse), decode(better)])
    const lag = bestLag(a, b, 0)
    if (lag === null) return null
    let ab = 0
    let bb = 0
    for (let i = Math.max(0, -lag); i < Math.min(a.length, b.length - lag); i++) {
      ab += a[i] * b[i + lag]
      bb += b[i + lag] * b[i + lag]
    }
    if (ab <= 0 || bb === 0) return null
    const length = Math.round(GLIMPSE_SECONDS * sampleRate)
    // A window at the very start or end of the track can leave the other copy, offset by
    // the lag, short of it; shifting by those few samples keeps the same hits in view.
    const from = Math.min(
      Math.max(Math.round((at - startSec) * sampleRate), -lag),
      Math.min(a.length, b.length - lag) - length,
    )
    return glimpseColumns(a, b, { lag, gain: ab / bb, from, length, columns: GLIMPSE_COLUMNS })
  } catch (err) {
    if (isAbortError(err)) throw err
    return null
  }
}

// Measures EBU R128 loudness and the per-channel checks (balance, DC offset) in a
// single decode by chaining astats and ebur128 — both print their summary to
// stderr at info level, so — unlike the other ffmpeg helpers — we must not pass
// `-loglevel error`, or there would be nothing to parse; we mute only the periodic
// progress lines with `-nostats`.
export async function measureLoudness(
  input: string,
  signal?: AbortSignal,
): Promise<LoudnessResult | null> {
  // Two passes rather than one chained graph. ebur128's true-peak mode costs ~6× the
  // rest of the measurement (1.20s against 0.20s without it), and chaining astats
  // ahead of it makes the two run in sequence: 1.94s for the single graph where the
  // pair overlapping takes 1.28s, for byte-identical figures across the corpus.
  // Feeding both from one decode via asplit does not help (1.89s) — ffmpeg runs the
  // branches on the same thread, and the decode itself is only 0.05s of the total.
  const pass = (filter: string): Promise<{ stderr: string }> =>
    run(
      ffmpegPath,
      [
        '-hide_banner',
        '-nostats',
        ...forcedInputArgs(input),
        '-i',
        input,
        // Only the audio: a cover its tagger labelled with the wrong format fails to decode,
        // and ffmpeg fails the whole run over a stream nobody asked for.
        '-map',
        '0:a:0',
        '-af',
        filter,
        '-f',
        'null',
        '-',
      ],
      {
        maxBuffer: 1024 * 1024 * 16,
        timeout: ANALYSIS_TIMEOUT_MS,
        signal,
      },
    )
  const [peakPass, statsPass] = await Promise.all([pass(EBUR128_SUMMARY), pass('astats')])
  const loud = parseLoudness(peakPass.stderr)
  if (!loud) return null
  const stats = parseAstats(statsPass.stderr)
  return {
    ...loud,
    channelBalanceDb: stats?.balanceDb ?? null,
    silentChannel: stats?.silentChannel ?? null,
    dcOffset: stats?.dcOffset ?? null,
    crestDb: stats?.crestDb ?? null,
    noiseFloorDb: stats?.noiseFloorDb ?? null,
    peakCount: stats?.peakCount ?? null,
  }
}

// Decodes a file to mono f32le PCM at the given rate (optionally just the opening
// `seconds`) and returns it as a Float32Array. ffmpeg emits raw floats so there is
// nothing to parse, but the bytes land in Node's shared Buffer pool, whose offset need
// not be 4-byte aligned — so they are copied out before being viewed as floats. Each
// analysis decoder below differs only in rate, window and buffer ceiling.
async function decodePcm(
  input: string,
  opts: {
    sampleRate: number
    startSec?: number
    seconds?: number
    maxBufferMb: number
    signal?: AbortSignal
    exactStart?: boolean
    timeoutMs?: number
  },
): Promise<Float32Array> {
  const args = ['-hide_banner', '-loglevel', 'error']
  const seekAfterInput = opts.exactStart === true
  // Input seek (-ss before -i): ffmpeg jumps straight to the window instead of
  // decoding its way there — what keeps the zoomed re-decode interactive. With
  // exactStart it goes after -i instead: ffmpeg decodes from the top and discards, which
  // lands on the sample even where a VBR MP3's header seeks to the wrong frame.
  if (!seekAfterInput && opts.startSec !== undefined && opts.startSec > 0)
    args.push('-ss', String(opts.startSec))
  args.push(...forcedInputArgs(input), '-i', input)
  if (seekAfterInput && opts.startSec !== undefined && opts.startSec > 0)
    args.push('-ss', String(opts.startSec))
  if (opts.seconds !== undefined) args.push('-t', String(opts.seconds))
  // Cap the downmix matrix at unity gain. ffmpeg's mono downmix is power-preserving,
  // so two correlated channels come back ×√2 (+3.01 dB) — and every threshold
  // downstream reads this PCM as the file's own level. Most visibly the waveform's
  // clip marks: a track mastered to the -1 dBTP ceiling decoded to +2 dB and lit up
  // red end to end, reported as "Peaks over -1.0 dB". Unlike an explicit `pan`, this
  // leaves channel counts other than stereo to ffmpeg's own matrix.
  args.push('-ac', '1', '-rematrix_maxval', '1.0')
  args.push('-ar', String(opts.sampleRate), '-f', 'f32le', '-')
  let stdout: Buffer
  try {
    // A failed decode rejects with the child's whole stdout attached — tens of MB of
    // PCM. The handlers up the stack log these errors, and serializing that payload
    // froze the main process (see decodeError.ts); rethrow slim before it can spread.
    ;({ stdout } = await run(ffmpegPath, args, {
      encoding: 'buffer',
      maxBuffer: 1024 * 1024 * opts.maxBufferMb,
      timeout: opts.timeoutMs ?? ANALYSIS_TIMEOUT_MS,
      signal: opts.signal,
    }))
  } catch (err) {
    throw slimDecodeError(err)
  }
  return floatsFrom(stdout)
}

// The track at the 16 kHz mono YAMNet expects; 96 MB holds about 25 minutes of floats. A longer
// one, a recorded set, is read only where the model listens: the same spread of windows it
// would cut from the whole track, back to back, which windowsOf then takes as they are.
export async function decodeMono16k(input: string, signal?: AbortSignal): Promise<Float32Array> {
  try {
    return await decodePcm(input, { sampleRate: 16000, maxBufferMb: 96, signal })
  } catch (err) {
    if (!isPcmOverrun(err)) throw err
    const total = await probeDuration(input, signal)
    if (total === null) throw err
    const out = new Float32Array(WINDOWS * WINDOW_SAMPLES)
    const seconds = WINDOW_SAMPLES / 16000
    for (let i = 0; i < WINDOWS; i++) {
      const startSec = (i * (total - seconds)) / (WINDOWS - 1)
      const pcm = await decodePcm(input, {
        sampleRate: 16000,
        startSec,
        seconds,
        maxBufferMb: 1,
        signal,
      })
      out.set(pcm.subarray(0, WINDOW_SAMPLES), i * WINDOW_SAMPLES)
    }
    return out
  }
}

// The opening four minutes at a low rate for the tempo and key detectors. Four minutes
// pins a steady DJ tempo (and the prevailing key) while bounding the buffer (~10 MB)
// regardless of file length; mono because both are properties of the mix, not of either
// channel.
// Selecting a track fires audio:bpm and audio:key together, and both decode the exact
// same 11025/240s PCM — two ffmpeg passes where one will do. Single-flight the decode:
// concurrent callers for the same file share the in-flight promise, and the entry is
// dropped on settle so a later re-decode (e.g. after the file changes) isn't pinned.
// A null means the decode overran its buffer ceiling: a corrupt file whose broken frames
// garble ffmpeg's `-t` accounting (a healthy 240 s window can't reach 16 MB at this rate).
// That failure is deterministic on every retry, so it surfaces as "unmeasurable" — the
// same cacheable null as beatless/atonal material — instead of throwing, which would
// re-decode tens of MB on every selection of the same broken track.
const inFlightAnalysisPcm = new Map<string, Promise<Float32Array | null>>()
function decodeAnalysisPcm(input: string): Promise<Float32Array | null> {
  const pending = inFlightAnalysisPcm.get(input)
  if (pending) return pending
  const decode = decodePcm(input, {
    sampleRate: TEMPO_SAMPLE_RATE,
    seconds: 240,
    maxBufferMb: 16,
  }).catch((err) => {
    if (isPcmOverrun(err)) return null
    throw err
  })
  inFlightAnalysisPcm.set(input, decode)
  const clear = (): void => {
    inFlightAnalysisPcm.delete(input)
  }
  decode.then(clear, clear)
  return decode
}

// The detectors crunch hundreds of FFTs in tight JS loops — run on the main process
// they freeze IPC, the menu and the surco:// audio stream for the whole analysis, so
// both ship their PCM to the worker thread. The buffer is structure-cloned by postMessage
// (not transferred), so the shared single-flight decode stays valid for the other detector.
interface TempoAndKey {
  bpm: Promise<BpmResult | null>
  key: Promise<KeyResult | null>
}

const REMEMBERED_TEMPO_AND_KEY = 64
const rememberedTempoAndKey = new Map<string, TempoAndKey>()

async function tempoAndKey(input: string): Promise<TempoAndKey> {
  const file = await stat(input).catch(() => null)
  const version = file ? `${input}|${file.mtimeMs}|${file.size}` : null
  const remembered = version === null ? undefined : rememberedTempoAndKey.get(version)
  if (remembered) return remembered
  const pcm = decodeAnalysisPcm(input)
  const measured: TempoAndKey = {
    bpm: pcm.then((samples) =>
      samples === null
        ? null
        : runInWorker<BpmResult | null>({
            type: 'bpm',
            pcm: samples,
            sampleRate: TEMPO_SAMPLE_RATE,
          }),
    ),
    key: pcm.then((samples) =>
      samples === null
        ? null
        : runInWorker<KeyResult | null>({
            type: 'key',
            pcm: samples,
            sampleRate: TEMPO_SAMPLE_RATE,
          }),
    ),
  }
  const forget = (): void => {
    if (version !== null) rememberedTempoAndKey.delete(version)
  }
  measured.bpm.catch(forget)
  measured.key.catch(forget)
  if (version !== null) {
    rememberedTempoAndKey.set(version, measured)
    if (rememberedTempoAndKey.size > REMEMBERED_TEMPO_AND_KEY)
      rememberedTempoAndKey.delete(rememberedTempoAndKey.keys().next().value as string)
  }
  return measured
}

export async function measureBpm(input: string): Promise<BpmResult | null> {
  return (await tempoAndKey(input)).bpm
}

export async function measureBeatGrid(input: string): Promise<BeatGridFit | null> {
  const pcm = await decodePcm(input, { sampleRate: TEMPO_SAMPLE_RATE, maxBufferMb: 96 }).catch(
    (err) => {
      if (isPcmOverrun(err)) return null
      throw err
    },
  )
  if (pcm === null) return null
  return runInWorker<BeatGridFit | null>({ type: 'beatGrid', pcm, sampleRate: TEMPO_SAMPLE_RATE })
}

let lastAuditPcm: { key: string; pcm: Float32Array } | null = null

const isGone = (e: NodeJS.ErrnoException): boolean => e.code === 'ENOENT' || e.code === 'ENOTDIR'

async function auditPcm(input: string): Promise<Float32Array | null> {
  // A file deleted since the track was listed, or gone while it decodes (a share that drops),
  // leaves nothing to measure, as an unreadable one does.
  const found = await stat(input).catch((e: NodeJS.ErrnoException) => {
    if (isGone(e)) return null
    throw e
  })
  if (found === null) return null
  const { mtimeMs, size } = found
  const key = `${input}|${mtimeMs}|${size}`
  if (lastAuditPcm?.key === key) return lastAuditPcm.pcm
  const pcm = await decodePcm(input, { sampleRate: TEMPO_SAMPLE_RATE, maxBufferMb: 96 }).catch(
    async (err) => {
      if (isPcmOverrun(err)) return null
      if (await stat(input).then(() => false, isGone)) return null
      throw err
    },
  )
  if (pcm) lastAuditPcm = { key, pcm }
  return pcm
}

export async function measureGridAudit(
  input: string,
  beats: number[],
  leadMs: number,
  withFit: boolean,
): Promise<GridAuditRun | null> {
  const pcm = await auditPcm(input)
  if (pcm === null) return null
  return runInWorker<GridAuditRun>({
    type: 'gridAudit',
    pcm,
    sampleRate: TEMPO_SAMPLE_RATE,
    beats,
    leadMs,
    withFit,
  })
}

export async function measureKey(input: string): Promise<KeyResult | null> {
  return (await tempoAndKey(input)).key
}

// Native 44.1 kHz mono PCM for the HF-shelf probe — unlike the tempo/key decoder's
// downsample, the shelf lives at 17-22 kHz, which a low analysis rate discards.
// Four minutes captures the shelf the whole-file average shows (a short window can
// miss it) while bounding the buffer: 44.1 kHz × 240 s mono ≈ 42 MB, hence 64 MB.
const SHELF_SAMPLE_RATE = 44100
function decodeShelfPcm(input: string, signal?: AbortSignal): Promise<Float32Array> {
  // 44.1 kHz × 240 s mono ≈ 42 MB, hence the 64 MB ceiling.
  return decodePcm(input, { sampleRate: SHELF_SAMPLE_RATE, seconds: 240, maxBufferMb: 64, signal })
}

// How far into a track the click detector reads. Eight minutes covers a typical vinyl
// side, and bounds the native-rate buffer at ~85 MB. Anything past it is unanalysed:
// the count says "estimate", but the marks drawn on the wave must not imply a clean
// tail they never looked at, so the renderer is told where the analysis stopped.
export const CLICK_SCAN_SECONDS = 480

// The editor's repair section: how many audible clicks the track carries and where they
// sit (see clickDetect.ts). Native rate, mono — a stylus click is 1-9 samples wide, so
// any downsample smears it away. Up to ~21M samples over an 8-minute side, so the O(n)
// second-difference scan ships to the worker (buffer transferred) like bpm/key/shelf —
// it fires while the user is auditioning the declick preview through surco://, and running
// it inline stalled that very stream.
export async function detectTrackClicks(
  input: string,
): Promise<{ count: number; marks: number[]; scannedSec: number }> {
  const pcm = await decodePcm(input, {
    sampleRate: SHELF_SAMPLE_RATE,
    seconds: CLICK_SCAN_SECONDS,
    maxBufferMb: 96,
  })
  const scannedSec = pcm.length / SHELF_SAMPLE_RATE
  const marks =
    (await runInWorker<number[]>({ type: 'clicks', pcm, sampleRate: SHELF_SAMPLE_RATE }, [
      pcm.buffer as ArrayBuffer,
    ])) ?? []
  return { count: marks.length, marks, scannedSec }
}

// Two signals the biquad codec-lowpass pass is blind to, both read off the same flat
// FFT bands (see hfShelf.ts): a flat HF shelf held to Nyquist (software-regenerated
// highs), and a codec knee whose sharp wall the biquad's wide skirts smear below its
// threshold. Each is the source's real ceiling in Hz, or null. Scoped to native 44.1 kHz
// — where the thresholds were calibrated and the band layout reaches Nyquist. Higher
// rates are the upsample probe's job, and resampling a lower rate up to 44.1 would forge
// its own 22 kHz wall. The heavy FFT runs in the worker so it never freezes IPC; the
// buffer is transferred, not copied.
export async function analyzeShelf(
  input: string,
  sampleRateHz: number,
  signal?: AbortSignal,
): Promise<{ shelfCutoffHz: number | null; kneeCutoffHz: number | null }> {
  if (sampleRateHz !== SHELF_SAMPLE_RATE) return { shelfCutoffHz: null, kneeCutoffHz: null }
  const pcm = await decodeShelfPcm(input, signal)
  const bands = await runInWorker<number[]>({ type: 'shelf', pcm, sampleRate: SHELF_SAMPLE_RATE }, [
    pcm.buffer as ArrayBuffer,
  ])
  return {
    shelfCutoffHz: detectFlatShelf(
      bands,
      SHELF_BAND_START_HZ,
      SHELF_BAND_WIDTH_HZ,
      sampleRateHz / 2,
    ),
    kneeCutoffHz: detectFftKnee(bands, SHELF_BAND_START_HZ, SHELF_BAND_WIDTH_HZ),
  }
}

interface SpectrumDeps {
  probe: (input: string) => Promise<{ sampleRate: string; codecName?: string }>
  spectrogram: (input: string, sampleRateHz: number) => Promise<string>
  cutoff: (
    input: string,
    sampleRateHz: number,
  ) => Promise<
    CutoffResult & {
      upsampled: boolean
      resolution?: Resolution
      fineWall?: boolean
      fineStepDb?: number
    }
  >
  shelf: (
    input: string,
    sampleRateHz: number,
  ) => Promise<{ shelfCutoffHz: number | null; kneeCutoffHz: number | null }>
  bits: (
    input: string,
  ) => Promise<{ usage: 'full' | 'padded16' | 'unknown'; lowBytePct?: number } | null>
  damaged: (input: string) => Promise<boolean>
}

interface SpectrumBuild {
  image: string
  cutoffHz: number | null
  sampleRateHz: number
  // The stream's codec: an .m4a holds AAC or ALAC, and only this tells which scale to
  // grade its cutoff on.
  codec?: string
  // The frequency at the top edge of the image. Below the cap this is just Nyquist, but a
  // hi-res image is drawn to the cap instead, and every reader of the axis (the kHz marks,
  // the cutoff line, the hover crosshair) has to scale against the range actually drawn.
  imageTopHz: number
  processed: boolean
  hasKnee: boolean
  upsampled: boolean
  // What the sample rate is actually worth: native, genuine hi-res, an upsample, or an
  // honest unknown. The UI states this on every file, so "checked and fine" is never
  // indistinguishable from "never checked".
  resolution: Resolution
  // Evidence for the verdict captions: the numbers the detectors decided on,
  // threaded through so the UI can cite them instead of discarding them.
  fineStepDb?: number
  teethCount?: number
  teethFromHz?: number
  teethToHz?: number
  humpPeakHz?: number
  // True when the shelf probe saw a flat top octave the codec pass did not rule on;
  // shown as an inconclusive observation, never a verdict.
  flatShelf?: boolean
  bitsUsage?: 'full' | 'padded16' | 'unknown'
  bitsLowPct?: number
  damaged?: boolean
  cutoffError?: unknown
  shelfError?: unknown
  interrupted?: boolean
}

// Builds the spectrogram image and measures the lossy cutoff in one go. The image
// is the whole point of the panel, so a failure in the cutoff pass — which spawns
// its own decodes and so has more ways to go wrong than one ffmpeg call — must not
// discard a perfectly good image. We run both, but only a missing image rejects; a
// cutoff failure yields a null cutoff (so the UI hides the quality verdict rather
// than inventing one) and the real ffmpeg error is handed back for the caller to
// log instead of swallowing it.
export async function buildSpectrum(input: string, deps: SpectrumDeps): Promise<SpectrumBuild> {
  const probed = await deps.probe(input)
  const sampleRateHz = Number(probed.sampleRate) || 0
  const [imageR, cutoffR, shelfR, bitsR, damagedR] = await Promise.allSettled([
    deps.spectrogram(input, sampleRateHz),
    deps.cutoff(input, sampleRateHz),
    deps.shelf(input, sampleRateHz),
    deps.bits(input),
    deps.damaged(input),
  ])
  if (imageR.status === 'rejected') throw imageR.reason
  const cutoff = cutoffR.status === 'fulfilled' ? cutoffR.value : null
  // The flat-shelf probe is best-effort and independent of the image, so a failure
  // is logged (below) but neither discards the image nor blocks caching the rest.
  const shelf = shelfR.status === 'fulfilled' ? shelfR.value : null
  const shelfCutoffHz = shelf?.shelfCutoffHz ?? null
  // Only the codec pass passes a processed verdict. The flat shelf fired on limited club
  // masters and confirmed no reprocessed file over the sweeps, so it stays an observation.
  const processed = cutoff?.processed ?? false
  // The FFT knee only adds a signal when nothing else already explains the spectrum: a
  // real codec wall the biquad pass smeared below its knee threshold. A seen shelf rules
  // it out, since both read the same bands and a flat top is not a wall. And only when
  // the codec pass's fine bands back it: the FFT knee reads the same audio on a coarser
  // grid and takes a mastering rolloff for a wall just as readily. A failed codec pass
  // checked nothing, so its knee is dropped with the rest of the verdict.
  const kneeCutoffHz =
    !processed && shelfCutoffHz === null && cutoff?.fineWall === true
      ? (shelf?.kneeCutoffHz ?? null)
      : null
  return {
    image: imageR.value,
    // Prefer the codec pass's own cutoff when it found manipulation; otherwise the FFT
    // knee (the real wall the biquad smeared past). Null only when the codec pass failed
    // and the knee did not fire. The lower of the two only when the codec pass found a
    // knee too: without one its cutoff is how far the highs reach, not a wall, and a dark
    // master's reach graded on the codec scale read as a transcode.
    cutoffHz:
      cutoff?.processed === true
        ? cutoff.cutoffHz
        : kneeCutoffHz !== null
          ? cutoff?.hasKnee
            ? Math.min(kneeCutoffHz, cutoff.cutoffHz)
            : kneeCutoffHz
          : (cutoff?.cutoffHz ?? null),
    sampleRateHz,
    codec: probed.codecName || undefined,
    imageTopHz: spectrogramTopHz(sampleRateHz),
    processed,
    hasKnee: (cutoff?.hasKnee ?? false) || kneeCutoffHz !== null,
    upsampled: cutoff?.upsampled ?? false,
    // A failed cutoff pass measured nothing, so a rate claim the probe could have checked is
    // unverified rather than cleared: say unknown instead of implying the file passed a check
    // that never ran. A rate below the probe's reach makes no claim, and stays native.
    resolution: cutoff?.resolution ?? detectResolution(sampleRateHz, -Infinity, -Infinity),
    fineStepDb: cutoff?.fineStepDb,
    teethCount: cutoff?.teethCount,
    teethFromHz: cutoff?.teethFromHz,
    teethToHz: cutoff?.teethToHz,
    humpPeakHz: cutoff?.humpPeakHz,
    flatShelf: cutoff?.processed !== true && shelfCutoffHz !== null ? true : undefined,
    bitsUsage: bitsR.status === 'fulfilled' ? (bitsR.value?.usage ?? undefined) : undefined,
    bitsLowPct: bitsR.status === 'fulfilled' ? (bitsR.value?.lowBytePct ?? undefined) : undefined,
    damaged: damagedR.status === 'fulfilled' ? damagedR.value : undefined,
    cutoffError: cutoffR.status === 'rejected' ? cutoffR.reason : undefined,
    shelfError: shelfR.status === 'rejected' ? shelfR.reason : undefined,
    // A secondary pass aborted (the user browsed on) or timed out measured nothing, so
    // its missing verdict is not the file's: the build must not be cached as complete.
    interrupted: [shelfR, bitsR, damagedR].some(
      (r) =>
        r.status === 'rejected' &&
        (isAbortError(r.reason) || (r.reason as { killed?: unknown })?.killed === true),
    ),
  }
}

// The persisted form of a spectrum build. The error fields are live-compute
// diagnostics for the caller to log once — never part of the cached result: 0.70.0
// cached a shelfError whose payload was the decode child's entire stdout (a 237 MB
// JSON entry), and every later open re-parsed and re-logged it, freezing the main
// process for seconds. The cutoff failure, or a secondary pass cut short, survives only
// as a flag, so the caller's shouldCache can still refuse to pin the partial verdict for
// the file's life.
export function cacheableSpectrum(
  built: SpectrumBuild,
): Omit<SpectrumBuild, 'cutoffError' | 'shelfError' | 'interrupted'> & { cutoffFailed: boolean } {
  const { cutoffError: _cutoff, shelfError: _shelf, interrupted, ...rest } = built
  return { ...rest, cutoffFailed: built.cutoffError !== undefined || interrupted === true }
}

// A slice of the track re-decoded at full waveform fidelity for the strips' deep
// zoom: past the global envelope's resolution, the visible window is decoded on
// demand (DAW-style) instead of stretching the 8192 overview buckets into blocks.
// Seek + short window keeps it a sub-second ffmpeg call; the renderer caches and
// quantizes windows so scrolling reuses them.
export async function measureWaveformWindow(
  input: string,
  startSec: number,
  durSec: number,
  buckets: number,
): Promise<{ peaks: number[]; rms: number[] } | null> {
  const samples = await decodePcm(input, {
    sampleRate: WAVEFORM_SAMPLE_RATE,
    startSec,
    seconds: durSec,
    maxBufferMb: 32,
  })
  if (samples.length === 0) return null
  const wave = await runInWorker<{ peaks: number[]; rms: number[] }>(
    { type: 'waveformPeaks', pcm: samples, buckets },
    [samples.buffer as ArrayBuffer],
  )
  return wave ?? null
}

// Read in stretches because a whole side at once overruns the decode's buffer.
const SIDE_READ_SEC = 600
const SILENCE_DB = -100

// The level of a recorded side in dB RMS, one value per SIDE_LEVEL_STEP_SEC. Where it
// splits (shared/sideCuts.ts) was tuned on these numbers: mono, at this rate, samples in ±1.
export async function measureSideLevels(
  input: string,
  signal?: AbortSignal,
  readSec = SIDE_READ_SEC,
): Promise<number[] | null> {
  const timeoutMs = pcmTimeoutMs((await stat(input)).size)
  const step = Math.round(WAVEFORM_SAMPLE_RATE * SIDE_LEVEL_STEP_SEC)
  const levels: number[] = []
  let samples: Float32Array
  let startSec = 0
  do {
    samples = await decodePcm(input, {
      sampleRate: WAVEFORM_SAMPLE_RATE,
      startSec,
      seconds: readSec,
      maxBufferMb: 16,
      timeoutMs,
      signal,
    })
    for (let from = 0; from < samples.length; from += step) {
      const window = samples.subarray(from, from + step)
      let sum = 0
      for (const sample of window) sum += sample * sample
      const level = 10 * Math.log10(sum / window.length + 1e-10)
      // A float recording can hold samples that are not numbers.
      levels.push(Number.isFinite(level) ? level : SILENCE_DB)
    }
    startSec += readSec
  } while (samples.length >= readSec * WAVEFORM_SAMPLE_RATE)
  return levels.length > 0 ? levels : null
}

// The one native-rate, native-channel pass both waveform probes now read: true-clipping
// flags and each channel's envelope for the split L/R view, plus the mono envelope and
// frame count the strip draws. A resampled decode can give none of the first three —
// resampling smears the pinned flat tops and the mono downmix averages a one-channel rail
// away — which is how near-ceiling masters used to paint solid red while Audacity showed
// sparse marks. Streamed via spawn because a native stereo decode of a long mix is
// gigabytes of f32, far past any exec buffer, while the scan itself keeps only per-block
// accumulators.
// Probe the channel count and rate on the main process (cheap ffprobe), then hand the heavy
// spawn+stream reduction to the analysis worker so its ~32M-sample loop never blocks the
// event loop (IPC, menu, the surco:// audio stream). ffmpegPath rides along because the
// worker has no `app`/binaries to resolve it.
async function scanChannels(input: string): Promise<FullScan & { sampleRateHz: number }> {
  const { channels, sampleRate } = await probeAudio(input)
  const scan = (await runInWorker<FullScan>({
    type: 'channelScan',
    input,
    ffmpegPath,
    channels: Math.max(1, channels),
    timeoutMs: ANALYSIS_TIMEOUT_MS,
    singleThread: currentAnalysisLane() === 'low',
  })) as FullScan
  // ffprobe reports the rate as a string; 0 when it is missing or unparseable, which
  // measureWaveform reads as "no usable duration" rather than dividing into NaN.
  return { ...scan, sampleRateHz: Number(sampleRate) || 0 }
}

// Selecting a track fires audio:waveform and audio:waveform-scan together, and both used to
// decode the same file — the envelope at 4 kHz, the scan at native rate — so a play paid two
// full decodes of the same audio. They now share one, reference-counted so that the decode
// outlives every consumer but the last (see sharedScan.ts): the two probes abort
// independently, and honouring the first would strand the one still on screen.
const sharedScan = createSharedScan(scanChannels, (input: string) => {
  void signalWorkers(
    { type: 'killChannelScan', input },
    (queued) => queued.type === 'channelScan' && queued.input === input,
  )
})

export async function measureWaveform(
  input: string,
  signal?: AbortSignal,
): Promise<WaveformResult | null> {
  // The envelope now rides the same native-rate pass as the clip/channel scan instead of
  // decoding the file a second time at 4 kHz. That resample was not cheap — it cost more
  // than the native decode it replaced (~120 ms of a 200 ms pass on a 7-minute FLAC) — and
  // it rounded transients off: measured across a track, the native pass reads a HIGHER peak
  // in 8191 of 8192 buckets, which is exactly the detail the max-abs reduction exists to keep.
  const scan = await sharedScan(input, signal)
  // Zero decoded frames means ffmpeg produced nothing (empty or undecodable stream): null
  // tells the UI "no waveform", distinct from a decode error.
  if (scan.frames === 0 || scan.sampleRateHz <= 0) return null
  // Duration from the decoded frame count, not the container's header, which can lie —
  // TrimSection maps its cut handles to seconds through this number.
  return {
    peaks: scan.mono.peaks,
    rms: scan.mono.rms,
    durationSec: scan.frames / scan.sampleRateHz,
  }
}

// The clip flags and split L/R lanes for the compare/player strip, off the shared native
// pass above. Best-effort — a failed scan resolves null and the strip just loses its marks,
// never its wave. Aligned to the fixed WAVEFORM_BUCKETS grid the peaks also use, so the
// renderer can index clip flags straight by peak bucket; a sub-second clip whose scan lands
// off-grid is dropped rather than smeared across the wrong bars.
export async function measureChannelScan(
  input: string,
  signal?: AbortSignal,
): Promise<WaveformScan | null> {
  // A genuine decode failure resolves null — the strip keeps its wave and just loses its
  // marks. An abort must NOT: it has to reach the handler as a throw, or cachedAnalysis
  // would pin "no marks" for the file's life because the user browsed past it mid-decode.
  const scan = await sharedScan(input, signal).catch((err: unknown) => {
    if (isAbortError(err)) throw err
    return null
  })
  if (scan === null || scan.clipped.length !== WAVEFORM_BUCKETS) return null
  return {
    clipped: scan.clipped,
    // Lanes only make sense as an L/R pair: mono has nothing to split and surround
    // would need a different layout than two stacked lanes.
    channels: scan.channels.length === 2 ? scan.channels : undefined,
  }
}

export async function measureCueWaveFine(input: string): Promise<Uint8Array | null> {
  try {
    const { sampleRate, channels } = await probeAudio(input)
    if (!Number(sampleRate)) return null
    const fine = await runInWorker<Uint8Array>({
      type: 'cueWaveFine',
      input,
      ffmpegPath,
      sampleRate: Number(sampleRate),
      channels: Number(channels) || 2,
      timeoutMs: ANALYSIS_TIMEOUT_MS,
    })
    return fine.length > 0 ? fine : null
  } catch (err) {
    log.warn(`cue wave fine failed for ${input}: ${String(err)}`)
    return null
  }
}

export async function measureCueWaveWords(input: string): Promise<Uint16Array | null> {
  try {
    const sampleRate = Number((await probeAudio(input)).sampleRate)
    if (!sampleRate) return null
    const words = await runInWorker<Uint16Array>({
      type: 'cueWaveWords',
      input,
      ffmpegPath,
      sampleRate,
      timeoutMs: ANALYSIS_TIMEOUT_MS,
    })
    return words.length > 0 ? words : null
  } catch (err) {
    log.warn(`cue wave words failed for ${input}: ${String(err)}`)
    return null
  }
}
