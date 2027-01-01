import { stat } from 'node:fs/promises'
import log from 'electron-log/main'
import { beyondVersionReach, SAME_MASTER_CORRELATION, VERSION_GAP_SEC } from '../shared/copyVersion'
import { forcedInputArgs } from '../shared/inputFormat'
import type { ReplaceShift } from '../shared/replaceShift'
import { SIDE_LEVEL_STEP_SEC } from '../shared/sideCuts'
import type {
  BpmResult,
  KeyResult,
  LimiterGlimpse,
  LoudnessResult,
  PairFacts,
  PairProbe,
  TrimRange,
  WaveformResult,
  WaveformScan,
} from '../shared/types'
import type { TrackProfile } from '../shared/vinylCompare'
import { isAbortError } from './analysisCancel'
import { currentAnalysisLane } from './analysisLane'
import { probeAudio, probeDuration } from './audioProbe'
import type { BeatGridFit, GridAuditRun } from './beatGrid'
import { ffmpegPath } from './binaries'
import type { FullScan } from './channelScan'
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
import { isPcmOverrun, slimDecodeError } from './decodeError'
import { WINDOW_SAMPLES, WINDOWS } from './embeddingEngine'
import { ANALYSIS_TIMEOUT_MS, run } from './ffmpegRun'
import { floatsFrom } from './ffmpegStream'
import { measureBands } from './fftBands'
import {
  detectFftKnee,
  detectFlatShelf,
  BAND_START_HZ as SHELF_BAND_START_HZ,
  BAND_WIDTH_HZ as SHELF_BAND_WIDTH_HZ,
} from './hfShelf'
import { glimpseColumns, pickCeilingWindow } from './limiterGlimpse'
import { EBUR128_SUMMARY } from './normalize'
import {
  bestLag,
  correlationAt,
  PAIR_MIN_SECONDS,
  PAIR_RATE,
  PAIR_SILENT_RMS,
  PAIR_WINDOW_SECONDS,
  VERSION_RATE,
} from './pairLag'
import {
  MASTER_RATE,
  REPLACE_HEAD_AT_SECONDS,
  REPLACE_REACH_SECONDS,
  REPLACE_TAIL_BEFORE_END_SECONDS,
  REPLACE_WINDOW_SECONDS,
  type ReplaceWindow,
} from './replaceShiftMeasure'
import { createSharedScan } from './sharedScan'
import { TEMPO_SAMPLE_RATE } from './tempo'
import { pcmTimeoutMs } from './verifyPcm'
import { WAVEFORM_BUCKETS, WAVEFORM_SAMPLE_RATE } from './waveform'
import { runInWorker, signalWorkers } from './worker'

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

export async function measureVinylProfile(input: string): Promise<TrackProfile | null> {
  const pcm = await decodePcm(input, { sampleRate: TEMPO_SAMPLE_RATE, maxBufferMb: 96 }).catch(
    (err) => {
      if (isPcmOverrun(err)) return null
      throw err
    },
  )
  if (pcm === null) return null
  return runInWorker<TrackProfile | null>({
    type: 'vinylProfile',
    pcm,
    sampleRate: TEMPO_SAMPLE_RATE,
  })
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
