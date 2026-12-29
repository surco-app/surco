import { PROBED_CEILING_HZ } from '../../../shared/spectrum'
import type {
  LoudnessResult,
  Mp3Quality,
  NormalizeConfig,
  SpectrumResult,
  SpectrumVerdict,
  TrimRange,
} from '../../../shared/types'
import { formatFixed, formatUpTo } from './numberFormat'

// Three-step lossless verdict (green/amber/red), banded on the absolute cutoff
// because codec lowpasses are absolute: ~20.5 kHz is a full 320 kbps / lossless,
// ~18.5–19 kHz is the ~192 kbps class, and ~16 kHz is the classic 128 kbps
// re-encoded as WAV. Grading against Nyquist (the old rule) punished 48 kHz
// files for the same audio. A processed spectrum (regenerated highs) is its own
// verdict — the spectrogram looks full, so a plain red "Bad quality" badge reads
// as a contradiction; "Reprocessed" names the manipulation instead. An unknown
// sample rate means the analysis never ran on real bands, so it stays inconclusive.
export type Verdict = 'good' | 'warn' | 'bad' | 'processed'

export const GOOD_CUTOFF_HZ = 19500
const WARN_CUTOFF_HZ = 18000

// hasKnee defaults true so a caller with only a frequency keeps grading on the
// codec scale; the real analysis passes it explicitly. A knee-free reading means
// no codec lowpass was found — every lossy source trips the knee — so the cutoff
// is just how far a genuine (often dark) master extends, and grading that extent
// as if it were a codec cut is what demoted healthy masters to "review".
//
// ext exempts a lossy container from the scale entirely. The bands measure a codec
// lowpass, which is precisely what an .mp3 is made of: grading one against the
// lossless line put "Review" on healthy 320s and taught users to distrust files that
// were exactly what they claimed to be. The cutoff still gets reported, in the
// caption, where a low-bitrate source is news rather than an accusation. Omitted (or
// an ambiguous .m4a, which may hold AAC or ALAC) keeps the stricter grading, so an
// unknown container is never assumed lossy.
export function qualityVerdict(
  cutoffHz: number,
  sampleRateHz: number,
  processed = false,
  hasKnee = true,
  ext = '',
): Verdict {
  if (processed) return 'processed'
  if (sampleRateHz <= 0) return 'warn'
  if (isLossyContainer(ext)) return 'good'
  if (!hasKnee) return 'good'
  if (cutoffHz >= GOOD_CUTOFF_HZ) return 'good'
  return cutoffHz >= WARN_CUTOFF_HZ ? 'warn' : 'bad'
}

// Containers that are lossless by definition, so any codec lowpass in them betrays a lossy
// source. .m4a is excluded: it can hold either ALAC (lossless) or AAC (lossy), so the
// extension alone can't promise lossless and would risk false positives on AAC files.
const LOSSLESS_CONTAINERS = ['flac', 'wav', 'aif', 'aiff', 'alac']

// The MP3 quality as a warning names it: a CBR rate in kbps, a VBR preset by its name.
export function mp3QualityLabel(quality: Mp3Quality): string {
  return quality.startsWith('v') ? quality.toUpperCase() : `${quality} kbps`
}

export function isLosslessContainer(ext: string): boolean {
  return LOSSLESS_CONTAINERS.includes(ext.toLowerCase())
}

// Containers that are lossy by definition, so their lowpass is the format working as
// designed. Listed explicitly rather than derived as "not lossless": an unrecognised
// extension must fall through to the strict scale, and .m4a belongs to neither list
// because it can hold AAC or ALAC.
const LOSSY_CONTAINERS = ['mp3', 'aac', 'ogg', 'oga', 'opus', 'wma']

export function isLossyContainer(ext: string): boolean {
  return LOSSY_CONTAINERS.includes(ext.toLowerCase())
}

// The container a file is graded as: its extension, except an .m4a or .mp4, which is graded as
// the codec the analysis found in it. Without one (an analysis cached before it was kept)
// the .m4a stays ambiguous and takes the strict scale.
export function gradedExt(inputPath: string, codec: string | undefined): string {
  const ext = inputPath.split('.').pop()?.toLowerCase() ?? ''
  if ((ext === 'm4a' || ext === 'mp4') && (codec === 'aac' || codec === 'alac')) return codec
  return ext
}

// A "fake lossless" / transcode: a lossless-container file whose spectrum carries a real
// codec lowpass (a knee) below the full-quality line — i.e. a lossy file re-encoded as
// lossless. Gated tightly to stay high-precision: only lossless containers, only a detected
// knee (a genuine dark master is knee-free and must not trip), never a processed spectrum
// (regenerated highs are their own verdict), and only below GOOD_CUTOFF_HZ so a near-full
// knee doesn't cry wolf on full-bandwidth lossless. hasKnee defaults true to match
// qualityVerdict — an older cached analysis without the flag is graded on the codec scale.
export function isTranscode(
  ext: string,
  cutoffHz: number,
  hasKnee = true,
  processed = false,
): boolean {
  if (!isLosslessContainer(ext)) return false
  if (processed || !hasKnee) return false
  return cutoffHz < GOOD_CUTOFF_HZ
}

// The integrated loudness ebur128 gives anything under its absolute gate, silence included.
export const GATED_LUFS = -70

// Whether every sample of the file is zero. A very quiet track still has a peak. The disk
// cache is JSON, which turns the -Infinity of silence into null.
export function hasNoSignal(
  loudness: Pick<LoudnessResult, 'truePeakDb'> | null | undefined,
): boolean {
  return !!loudness && !Number.isFinite(loudness.truePeakDb ?? -Infinity)
}

// A picture with nothing in it is 411 bytes of PNG; one second of a lone tone already takes
// 2 KB, and music takes hundreds.
const EMPTY_PICTURE_CHARS = 1000

// The fine bands go from 13 kHz up in steps of 500 Hz (main/cutoff.ts) and a step takes four of
// them, so below this rate fineStepDb is 0 whatever the file holds.
const FINE_STEP_MIN_RATE_HZ = 29_500

// Empty bands are all alike, so silence reads as highs that reach the top. So does a track the
// probed stretches fell between the music of, which is why only the loudness settles it. Where
// the steepest step cannot tell, below that rate or in an analysis from before it was kept, the
// picture does, or what was kept of it.
function looksBlank(spectrum: SpectrumVerdict & { image?: string }): boolean {
  if (spectrum.hasKnee || spectrum.processed) return false
  if (spectrum.blankPicture) return true
  const { fineStepDb, image } = spectrum
  if (fineStepDb !== undefined && !stepIsBlind(spectrum)) return fineStepDb === 0
  return !!image && image.length < EMPTY_PICTURE_CHARS && reachesTop(spectrum)
}

function stepIsBlind({ sampleRateHz }: SpectrumVerdict): boolean {
  return sampleRateHz < FINE_STEP_MIN_RATE_HZ
}

function reachesTop({ cutoffHz, sampleRateHz }: SpectrumVerdict): boolean {
  return cutoffHz !== null && cutoffHz >= Math.min(sampleRateHz / 2, PROBED_CEILING_HZ)
}

// What the list keeps of a spectrum once its picture is let go, with the word of the picture
// where nothing else says it was empty.
export function listVerdict(spectrum: SpectrumResult): SpectrumVerdict {
  const { image: _image, ...verdict } = spectrum
  return looksBlank(spectrum) && !looksBlank(verdict) ? { ...verdict, blankPicture: true } : verdict
}

// Whether the spectrum may be of nothing at all and no loudness has settled it, so there is no
// verdict yet.
export function awaitsSignal(spectrum: SpectrumVerdict): boolean {
  return spectrum.silent === undefined && looksBlank(spectrum)
}

const settled = new WeakMap<SpectrumVerdict, Map<string, SpectrumVerdict>>()

// The spectrum with what the loudness knows of it, from its whole measurement or, in a reopened
// session, from the integrated number alone, which only says there is music when it is above
// the gate. One whose loudness was read and gave nothing is marked as tried. One that never
// looked blank comes back untouched. The same object every time, since the list compares
// verdicts by identity.
export function withSignal<T extends SpectrumVerdict>(
  spectrum: T | undefined,
  loudness: LoudnessResult | null | undefined,
  lufs?: number,
): T | undefined {
  if (!spectrum) return spectrum
  // A reopened session has no picture to ask, but a number at the gate is reason enough to wait.
  const mute =
    !loudness &&
    lufs !== undefined &&
    lufs <= GATED_LUFS &&
    !('image' in spectrum) &&
    stepIsBlind(spectrum) &&
    reachesTop(spectrum)
  const read = mute ? twinOf(spectrum, 'mute', { blankPicture: true }) : spectrum
  const silent = hasNoSignal(loudness)
  if (!silent && !awaitsSignal(read)) return read
  const known = silent || !!loudness || (lufs !== undefined && lufs > GATED_LUFS)
  if (!known && loudness === undefined) return read
  return known
    ? twinOf(read, `${silent}`, { silent })
    : twinOf(read, 'unread', { signalUnread: true })
}

function twinOf<T extends SpectrumVerdict>(
  spectrum: T,
  state: string,
  known: Partial<SpectrumVerdict>,
): T {
  const twins = settled.get(spectrum) ?? new Map<string, SpectrumVerdict>()
  settled.set(spectrum, twins)
  const twin = twins.get(state) ?? { ...spectrum, ...known }
  twins.set(state, twin)
  return twin as T
}

// What can be read off a spectrum once the loudness is known. Every band of an empty file is
// alike, so nothing but its picture is kept while the loudness finds no signal or cannot say.
export function readableSpectrum(
  measured: SpectrumResult,
  loudness: LoudnessResult | null | undefined,
): SpectrumResult {
  if (!hasNoSignal(loudness) && !(awaitsSignal(measured) && !loudness)) return measured
  const { image, imageTopHz, sampleRateHz, codec, damaged } = measured
  return {
    image,
    imageTopHz,
    sampleRateHz,
    codec,
    damaged,
    processed: false,
    cutoffHz: null,
  }
}

// A sample rate as its nominal name, "44,1 kHz" or "96 kHz", rather than a measured
// frequency's one fixed decimal.
export function formatSampleRate(hz: number, language: string): string {
  return `${formatUpTo(hz / 1000, 1, language)} kHz`
}

export function formatKHz(hz: number, language: string): string {
  return `${formatFixed(hz / 1000, 1, language)} kHz`
}

export function cutoffLabel(
  spectrum: {
    cutoffHz: number
    sampleRateHz: number
    hasKnee?: boolean
    processed: boolean
  },
  language: string,
): { key: string; cutoff: string } {
  if (spectrum.hasKnee !== false || spectrum.processed)
    return { key: 'editor.spectrumCutoff', cutoff: formatKHz(spectrum.cutoffHz, language) }
  const ceiling = Math.min(spectrum.sampleRateHz / 2, PROBED_CEILING_HZ)
  if (spectrum.sampleRateHz > 0 && spectrum.cutoffHz >= ceiling)
    return { key: 'editor.spectrumHighsCap', cutoff: `${Math.floor(ceiling / 1000)} kHz` }
  return { key: 'editor.spectrumHighs', cutoff: formatKHz(spectrum.cutoffHz, language) }
}

// DJ artwork should be reasonably sharp; Discogs usually serves 600px but some
// releases only carry a small thumbnail. Below this on the smaller side, the
// embedded cover looks soft on CDJ screens — worth telling the user to find better.
export const MIN_COVER_PX = 500

export function isLowResCover(width: number, height: number): boolean {
  const smaller = Math.min(width, height)
  return smaller > 0 && smaller < MIN_COVER_PX
}

// One-decimal label for a loudness figure (LUFS / dBTP / LU). A silent track
// measures -Infinity, which would print "-Infinity"; show the ∞ glyph instead.
export function formatDb(value: number, language: string): string {
  if (!Number.isFinite(value)) return '-∞'
  return formatFixed(value, 1, language)
}

const TENTHS = new Intl.NumberFormat('en', { maximumFractionDigits: 1, useGrouping: false })

// The tenth formatDb shows, for what is decided or signed by the figure on screen, rounded by
// the same formatter: Math.round takes -44.95 to -44.9, which prints as -45.0. A hair either
// side of zero gives 0, never -0.
export function roundDb(value: number): number {
  return Number.isFinite(value) ? Number(TENTHS.format(value)) || 0 : value
}

// A change of level, always signed: "+4.5", "-2.0", "0.0".
export function formatGain(db: number, language: string): string {
  const rounded = roundDb(db)
  return `${rounded > 0 ? '+' : ''}${formatDb(rounded, language)}`
}

// Stands for any two-digit figure where a text reserves its room before it has one.
export const WIDEST_DB = 88.8

// Three-step quality grade behind the loudness pills' colour (green/amber/red),
// so the verdict is readable without understanding the number. Tuned for a
// DJ/streaming library rather than mastering, and deliberately lenient in the
// middle band. -Infinity (silence) falls out correctly: no peak is good, no
// loudness is bad. Every one judges the tenth on screen, so a figure that reads as its
// limit is judged as the limit the help gives.
export type Grade = 'good' | 'warn' | 'bad'

// Where each figure stops being good, the limits the help quotes.
export const GOOD_LIMITS = {
  lufs: { min: -16, max: -8 },
  truePeak: -1,
  range: 3,
  crest: 8,
  balance: 1,
  dcPercent: 0.2,
  noise: -45,
}

// A true peak over 0 dBFS clips once the file is re-encoded to a lossy codec or
// played through a DAC; the last dB of headroom is where inter-sample peaks bite.
export function gradeTruePeak(dbtp: number): Grade {
  const shown = roundDb(dbtp)
  if (shown > 0) return 'bad'
  if (shown > GOOD_LIMITS.truePeak) return 'warn'
  return 'good'
}

// Integrated loudness: a wide "loud enough but not crushed" band is good, the
// edges are a touch quiet/hot, and the extremes mean a broken-quiet rip or a
// brick-walled master.
export function gradeLufs(lufs: number): Grade {
  const shown = roundDb(lufs)
  if (shown < -20 || shown > -6) return 'bad'
  if (shown < GOOD_LIMITS.lufs.min || shown > GOOD_LIMITS.lufs.max) return 'warn'
  return 'good'
}

// Loudness range is the soft-to-loud spread; a near-zero range is the
// loudness-war signature of heavy compression. No middle band, as with the crest factor:
// 49 % of 10,854 measured tracks sit between 3 and 6 LU.
export function gradeLra(lra: number): Grade {
  return roundDb(lra) < GOOD_LIMITS.range ? 'bad' : 'good'
}

// Left/right level difference in dB: a tightly matched pair is fine, a few dB is
// a noticeable lean, more is a clear imbalance (often a misaligned cartridge).
export function gradeBalance(diffDb: number): Grade {
  const shown = roundDb(diffDb)
  if (shown >= 3) return 'bad'
  if (shown >= GOOD_LIMITS.balance) return 'warn'
  return 'good'
}

// DC offset as a fraction of full scale: digital rips are usually near zero, so
// anything past ~1% points to a biased capture worth fixing.
export function gradeDcOffset(offset: number): Grade {
  const shown = roundDb(offset * 100)
  if (shown >= 1) return 'bad'
  if (shown >= GOOD_LIMITS.dcPercent) return 'warn'
  return 'good'
}

// Crest factor in dB (peak − RMS): the transient punch. A healthy track keeps
// some headroom over its average level; a squashed, brick-walled master collapses
// toward the RMS. There is no middle band: 62 % of 10,853 measured tracks sit under 12 dB,
// and a warning that fires on more than half a library warns of nothing.
export function gradeCrest(crestDb: number): Grade {
  const shown = roundDb(crestDb)
  return shown < GOOD_LIMITS.crest ? 'bad' : 'good'
}

// Noise floor in dB, lower (more negative) is cleaner. Graded leniently — a
// continuously loud track has little quiet to measure, so only a clearly audible
// floor is flagged.
export function gradeNoiseFloor(floorDb: number): Grade {
  const shown = roundDb(floorDb)
  if (shown > -30) return 'bad'
  if (shown > GOOD_LIMITS.noise) return 'warn'
  return 'good'
}

// Renders a 0..1 fraction as a one-decimal percentage for the DC offset pill.
export function formatPercent(fraction: number, language: string): string {
  return `${formatFixed(fraction * 100, 1, language)}%`
}

// The peak the section offers to raise a track to, and the least room under it that is
// worth offering: below a decibel the change is barely audible.
export const SUGGESTED_PEAK_DB = -1
export const MIN_HEADROOM_DB = 1

// What the gain is worked out from. samplePeakDb is null while it is not known yet; only peak
// mode reads it.
export interface ConversionLevels {
  integratedLufs: number
  truePeakDb: number
  samplePeakDb: number | null
}

// A stretch of the track, as 0..1 fractions of it.
export interface TrackPart {
  from: number
  to: number
}

// The part a staged trim keeps; undefined when it keeps everything.
export function keptPart(
  trim: TrimRange | undefined,
  durationSec: number | undefined,
): TrackPart | undefined {
  if (!durationSec || (trim?.startSec === undefined && trim?.endSec === undefined)) return undefined
  return {
    from: (trim.startSec ?? 0) / durationSec,
    to: (trim.endSec ?? durationSec) / durationSec,
  }
}

// The bucket a cut falls in counts: it may hold a peak that stays.
export function bucketsIn<T>(values: T[], part: TrackPart | undefined): T[] {
  if (!part) return values
  return values.slice(
    Math.max(0, Math.floor(part.from * values.length)),
    Math.ceil(part.to * values.length),
  )
}

// The levels of the audio the conversion keeps. It sizes a peak gain from the loudest sample
// (the true peak also counts what the signal reaches between samples), read off the lanes of
// each channel, never off an envelope that averages them. `lanes` is undefined while they are
// on their way and null when the file has no exact reading. The true peak stands in then: it
// is never lower, so the gain it announces falls short instead of overpromising. A lane pinned
// at 1 is no exact reading either, since the scan cuts there whatever a hot lossy decode goes
// over.
export function conversionLevels(
  whole: { integratedLufs: number; truePeakDb: number },
  lanes: number[][] | null | undefined,
  kept?: TrackPart,
): ConversionLevels | null {
  const { integratedLufs, truePeakDb } = whole
  // A cut can change the true peak as well, so nothing is known of a trimmed track.
  if (lanes === undefined) return kept ? null : { integratedLufs, truePeakDb, samplePeakDb: null }
  const loudest = (part?: TrackPart): number => {
    let max = 0
    for (const lane of lanes ?? []) for (const p of bucketsIn(lane, part)) if (p > max) max = p
    return max
  }
  const peak = loudest(kept)
  if (peak <= 0 || peak >= 1) return { integratedLufs, truePeakDb, samplePeakDb: truePeakDb }
  const samplePeakDb = 20 * Math.log10(peak)
  // The kept part has no true peak of its own, so it is taken to stand as far over the
  // samples as in the whole file. With the whole file pinned, that distance is not known.
  const wholePeak = loudest()
  if (wholePeak >= 1) return { integratedLufs, truePeakDb: samplePeakDb, samplePeakDb }
  const cutDb = samplePeakDb - 20 * Math.log10(wholePeak)
  return { integratedLufs, truePeakDb: truePeakDb + cutDb, samplePeakDb }
}

export function headroomDb(samplePeak: number | null): number | null {
  return samplePeak === null || !Number.isFinite(samplePeak) ? null : SUGGESTED_PEAK_DB - samplePeak
}

// The same clamps ffmpeg enforces (loudnorm rejects I outside [-70,-5], TP outside [-9,0]),
// so a target typed out of range shows what the conversion will actually do.
export function clampLoudnessTargets(cfg: NormalizeConfig): {
  targetLufs: number
  ceilingDb: number
} {
  return {
    targetLufs: Math.min(-5, Math.max(-70, cfg.targetLufs)),
    ceilingDb: Math.min(0, Math.max(-9, cfg.truePeakDb)),
  }
}

// Where the track lands after normalization, without converting it. A user was
// re-converting the same FLAC over and over just to read the resulting numbers: both
// modes apply a CONSTANT gain, so the outcome is arithmetic on figures the analysis
// already measured, not something an encode has to reveal.
//
// It mirrors main/normalize.ts on purpose — same clamps, same reachability test — so the
// estimate and the conversion can't disagree. It stays an estimate: loudnorm re-measures
// during the real pass and can land a few tenths off, which is why the UI labels it as one.
export interface NormalizePrediction {
  lufs: number
  truePeakDb: number
  // True when the target needs more gain than the ceiling allows, so the conversion
  // applies the full gain and limits the overs instead of falling short. The peak then
  // sits ON the ceiling rather than above it.
  limited: boolean
  // The constant gain the conversion applies, for the figures that simply ride along
  // with it (the noise floor). Null once the limiter engages: it holds the loud passages
  // back while the quiet ones still take the full gain, so no single figure describes
  // the shift and an estimate built on the nominal gain would overstate it.
  gainDb: number | null
}

export function predictNormalized(
  cfg: NormalizeConfig,
  measured: {
    integratedLufs: number | null
    truePeakDb: number | null
    samplePeakDb: number | null
  } | null,
): NormalizePrediction | null {
  if (cfg.mode === 'none' || !measured) return null
  const { integratedLufs: lufs, truePeakDb: peak } = measured
  // A missing or infinite reading (a silent decode reads -Infinity) would turn every
  // figure below into NaN on screen — no estimate is better than a fabricated one.
  if (lufs === null || peak === null || !Number.isFinite(lufs) || !Number.isFinite(peak))
    return null

  if (cfg.mode === 'peak') {
    // The loudest sample lands exactly on the target, so the true peak can read above it.
    const { samplePeakDb: samplePeak } = measured
    if (samplePeak === null || !Number.isFinite(samplePeak)) return null
    const gain = cfg.peakDb - samplePeak
    return { lufs: lufs + gain, truePeakDb: peak + gain, limited: false, gainDb: gain }
  }

  const { targetLufs: target, ceilingDb: ceiling } = clampLoudnessTargets(cfg)
  const gain = target - lufs
  const linearPeak = peak + gain
  // reachesTargetLinearly, restated: when the gained peak would clear the ceiling, the
  // conversion still applies the full gain and holds the overs at the ceiling.
  const limited = linearPeak > ceiling
  return {
    lufs: target,
    truePeakDb: limited ? ceiling : linearPeak,
    limited,
    gainDb: limited ? null : gain,
  }
}
