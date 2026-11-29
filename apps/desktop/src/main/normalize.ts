import { forcedInputArgs } from '../shared/inputFormat'
import type { LoudnessResult, NormalizeConfig } from '../shared/types'

// loudnorm's loudness range target. Kept fixed (the EBU R128 default) rather than
// exposed as a knob — the user-facing choices are the integrated target and the
// true-peak ceiling, which is plenty of control without inviting a bad LRA.
const LOUDNORM_LRA = 11

// ffmpeg hard-rejects loudnorm targets outside its documented ranges — I ∈ [-70, -5],
// TP ∈ [-9, 0] — with "Value ... out of range", which kills the whole conversion.
// The settings fields are free-form numbers (a user typed the ceiling as +2.6
// thinking headroom and every normalization failed), so the targets are clamped
// here, where the filters are built — which also sanitizes values already saved
// in settings.json.
function clampTargets(cfg: NormalizeConfig): { targetLufs: number; truePeakDb: number } {
  return {
    targetLufs: Math.min(-5, Math.max(-70, cfg.targetLufs)),
    truePeakDb: Math.min(0, Math.max(-9, cfg.truePeakDb)),
  }
}

export interface LoudnormMeasured {
  inputI: number
  inputTp: number
  inputLra: number
  inputThresh: number
  targetOffset: number
}

// Prepends the click-repair stage (when active) to a measurement's own filter, so
// every gain below is sized on the audio the conversion will actually encode — a
// near-full-scale click would otherwise anchor a peak measurement and leave the
// whole track several dB short of its target.
function measured(filter: string, prefilter?: string): string {
  return prefilter ? `${prefilter},${filter}` : filter
}

// First pass: measure the source so the second pass can normalize accurately
// (linear) instead of the default dynamic mode that pumps frame-by-frame.
//
// Measured with ebur128, not loudnorm's own print_format=json pass. Both implement
// EBU R128 and report the same four figures (integrated loudness, true peak, loudness
// range, gating threshold), but loudnorm's measurement pass costs 5.9 s on a 6:23 FLAC
// where ebur128 costs 1.3 s — measured on three real tracks, with the figures agreeing
// to the 0.1 ebur128 prints and the normalized output landing within 0.1 LU of the
// target either way. loudnorm's target_offset is not needed in linear mode: offset 0
// reached −14.0 for a −14 target on all three. The same pass is what the editor's
// loudness section runs, so without a prefilter the two share one cache entry.
//
// framelog=verbose moves the per-frame lines (one per 100 ms, 104 KB of stderr a minute)
// below the info level the run prints, leaving only the Summary that is read: with them
// a mix past ~160 minutes overflowed the 16 MB stderr buffer and could not be measured.
export const EBUR128_SUMMARY = 'ebur128=peak=true:framelog=verbose'

export function ebur128MeasureArgs(input: string, prefilter?: string): string[] {
  return [
    '-hide_banner',
    '-nostats',
    ...forcedInputArgs(input),
    '-i',
    input,
    '-af',
    measured(EBUR128_SUMMARY, prefilter),
    '-f',
    'null',
    '-',
  ]
}

// Pulls the measured figures out of ebur128's end-of-run Summary block (the last one:
// the per-frame log lines above it carry their own "I:" and "LRA:"). Any non-finite
// reading (e.g. "-inf" on near-silence) means we cannot build an accurate pass, so we
// bail and skip normalization rather than feed garbage.
export function parseEbur128Measured(output: string): LoudnormMeasured | null {
  const start = output.lastIndexOf('Summary:')
  if (start === -1) return null
  const summary = output.slice(start)
  const num = (m: RegExpMatchArray | null): number =>
    m ? (m[1] === '-inf' ? Number.NEGATIVE_INFINITY : Number(m[1])) : Number.NaN
  const m = {
    inputI: num(summary.match(/\bI:\s*(-inf|-?[\d.]+)\s*LUFS/)),
    inputTp: num(summary.match(/\bPeak:\s*(-inf|-?[\d.]+)\s*dBFS/)),
    inputLra: num(summary.match(/\bLRA:\s*(-inf|-?[\d.]+)\s*LU\b/)),
    // The first Threshold under "Integrated loudness" is the gate loudnorm wants; the
    // one under "Loudness range" is a different gate.
    inputThresh: num(
      summary.match(/Integrated loudness:[\s\S]*?Threshold:\s*(-inf|-?[\d.]+)\s*LUFS/),
    ),
    targetOffset: 0,
  }
  if (Object.values(m).some((v) => !Number.isFinite(v))) return null
  return m
}

// The editor's own loudness reading as the measurement the second pass needs. Null when
// the reading is missing or predates the threshold field (an older cache entry), in
// which case the caller measures for itself.
export function loudnormMeasuredFrom(
  loudness:
    | (Pick<LoudnessResult, 'integratedLufs' | 'truePeakDb' | 'lra'> & {
        threshold?: number
      })
    | null,
): LoudnormMeasured | null {
  if (!loudness || typeof loudness.threshold !== 'number') return null
  const m = {
    inputI: loudness.integratedLufs,
    inputTp: loudness.truePeakDb,
    inputLra: loudness.lra,
    inputThresh: loudness.threshold,
    targetOffset: 0,
  }
  if (Object.values(m).some((v) => !Number.isFinite(v))) return null
  return m
}

// Every rate change Surco makes goes through this: both loudness paths leave the source
// rate and come back to it (loudnorm only takes 192 kHz, and ffmpeg inserts its own
// resampler in front of it), and a pinned output rate converts once. ffmpeg's default
// resampler filter (32 taps, cutoff at 97% of Nyquist) rolls the top octave off on the
// way: 1.8 dB gone at 20 kHz, 3.5 at 20.5, 6 at 21, from every normalized file. 128
// taps with the cutoff at 99.5% keep the round trip flat to 21 kHz.
const FLAT_RESAMPLE = 'filter_size=128:cutoff=0.995'

const LOUDNORM_RATE = 192000

export function resampleTo(rate: number): string {
  return `aresample=${rate}:${FLAT_RESAMPLE}`
}

// Second pass: the chosen target plus the first pass's measurements, in linear
// mode so the whole track is shifted by a constant gain (dynamics preserved).
// loudnorm oversamples to 192 kHz for true-peak limiting and emits its output at
// that rate, so we resample back to the source rate — otherwise every normalized
// file would be written at 192 kHz, a sample-rate change the user never asked for.
export function loudnormFilter(
  cfg: NormalizeConfig,
  m: LoudnormMeasured,
  sampleRate?: number,
): string {
  // af_loudnorm honors linear=true only while measured_LRA ≤ the LRA target; past it,
  // the filter silently falls back to dynamic (pumping) mode AND misses the integrated
  // target (verified with ffmpeg: a −14 request on a 14-LU source came out at −11).
  // Raise the target to the measured range — in linear mode LRA compresses nothing (a
  // constant gain can't change range), it is purely the linear/dynamic gate. Ceiled
  // for a margin against float equality; 50 is the parameter's documented maximum.
  const lra = Math.min(50, Math.max(LOUDNORM_LRA, Math.ceil(m.inputLra)))
  const { targetLufs, truePeakDb } = clampTargets(cfg)
  const filter = [
    `loudnorm=I=${targetLufs}`,
    `TP=${truePeakDb}`,
    `LRA=${lra}`,
    `measured_I=${m.inputI}`,
    `measured_TP=${m.inputTp}`,
    `measured_LRA=${m.inputLra}`,
    `measured_thresh=${m.inputThresh}`,
    `offset=${m.targetOffset}`,
    'linear=true',
  ].join(':')
  return sampleRate && sampleRate > 0
    ? `${resampleTo(LOUDNORM_RATE)},${filter},${resampleTo(sampleRate)}`
    : filter
}

// Whether a constant (linear) gain can reach the target without the louder peaks
// breaking the true-peak ceiling. The boost needed is target − measured loudness; add
// it to the measured true peak and, if that still fits under the ceiling, linear
// normalization lands exactly on target with the dynamics untouched. When it doesn't —
// the loud club target on most material — loudnorm would clamp the gain to protect the
// ceiling and the track would come out several dB short, so we limit instead.
export function reachesTargetLinearly(cfg: NormalizeConfig, m: LoudnormMeasured): boolean {
  const { targetLufs, truePeakDb } = clampTargets(cfg)
  return m.inputTp + (targetLufs - m.inputI) <= truePeakDb
}

// The unreachable case: apply the full gain that lands on the target, then hold the
// peaks at the ceiling with a limiter. Only the overs that would have clipped get
// touched, so the body of the track keeps its dynamics while the integrated loudness
// reaches the chosen value — instead of stalling where a clamped linear gain leaves it.
// alimiter caps sample peaks, so we oversample around it (4×, the ITU-R BS.1770
// true-peak factor) to catch the inter-sample peaks a sample-peak limiter would miss,
// then restore the source rate — otherwise true peak would creep above the ceiling.
export function limitedLoudnormFilter(
  cfg: NormalizeConfig,
  m: LoudnormMeasured,
  sampleRate?: number,
): string {
  const { targetLufs, truePeakDb } = clampTargets(cfg)
  const gain = `volume=${(targetLufs - m.inputI).toFixed(2)}dB`
  const limit = 10 ** (truePeakDb / 20)
  // latency=1 takes back the lookahead delay (the 5 ms attack), so the cues and grid
  // copied from the source still sit on their beats.
  const limiter = `alimiter=limit=${limit.toFixed(6)}:level=disabled:latency=1`
  return sampleRate && sampleRate > 0
    ? `${gain},${resampleTo(sampleRate * 4)},${limiter},${resampleTo(sampleRate)}`
    : `${gain},${limiter}`
}

export function limitsPeaks(filter: string): boolean {
  return filter.includes('alimiter=')
}

// Peak mode: a single decode to find the loudest sample. Measured in float with astats,
// not volumedetect: volumedetect only takes s16, so ffmpeg converts to 16-bit integers
// ahead of it and clips everything above 0 dBFS. A loud MP3 (whose decode routinely
// runs past 0) or a float WAV/AIFF with overs then read 0.0 dB, and the gain sized
// against that left the track above its ceiling, clipped on an integer output.
export function peakLevelArgs(input: string, prefilter?: string): string[] {
  return [
    '-hide_banner',
    '-nostats',
    ...forcedInputArgs(input),
    '-i',
    input,
    '-af',
    measured(
      'aformat=sample_fmts=flt,astats=measure_perchannel=none:measure_overall=Peak_level',
      prefilter,
    ),
    '-f',
    'null',
    '-',
  ]
}

export function parsePeakLevel(stderr: string): number | null {
  const m = stderr.match(/Peak level dB:\s*(-?[\d.]+)/)
  return m ? Number(m[1]) : null
}

// The constant gain that moves the loudest sample to the target ceiling.
export function peakGainDb(targetDb: number, maxVolumeDb: number): number {
  return targetDb - maxVolumeDb
}

export function volumeFilter(gainDb: number): string {
  return `volume=${gainDb}dB`
}

// The per-channel measurement behind the Audacity-style peak options: astats
// reports each channel's mean (DC offset) and sample extremes. Decoded to float
// first — on integer formats astats prints raw code values (±32767-style), not
// the normalized levels the gain math needs.
export function astatsArgs(input: string, prefilter?: string): string[] {
  return [
    '-hide_banner',
    '-nostats',
    ...forcedInputArgs(input),
    '-i',
    input,
    '-af',
    measured('aformat=sample_fmts=flt,astats', prefilter),
    '-f',
    'null',
    '-',
  ]
}

export interface ChannelStats {
  dc: number
  min: number
  max: number
}

// Reads the per-channel blocks astats prints to stderr. The trailing Overall
// block repeats the same field names with no "Channel:" header, so collection
// stops there — its figures must not overwrite the last channel's.
export function parseAstatsChannels(stderr: string): ChannelStats[] | null {
  const channels: ChannelStats[] = []
  let current: Partial<ChannelStats> | null = null
  for (const line of stderr.split('\n')) {
    if (/\bChannel:\s*\d+/.test(line)) {
      current = {}
      channels.push(current as ChannelStats)
      continue
    }
    if (/\bOverall\b/.test(line)) break
    if (!current) continue
    const dc = line.match(/DC offset:\s*(-?[\d.]+)/)
    if (dc) current.dc = Number(dc[1])
    const min = line.match(/Min level:\s*(-?[\d.]+)/)
    if (min) current.min = Number(min[1])
    const max = line.match(/Max level:\s*(-?[\d.]+)/)
    if (max) current.max = Number(max[1])
  }
  const complete = channels.every(
    (c) => Number.isFinite(c.dc) && Number.isFinite(c.min) && Number.isFinite(c.max),
  )
  return channels.length > 0 && complete ? channels : null
}

// The smallest mean the six-decimal aeval expression can subtract at all: below it
// the term prints as 0.000000 and the filter cannot change a sample. This used to be
// the quality grade's 0.2% "worth fixing" line, borrowed from a decision this code
// never makes — whether to start an encode. By the time it runs, the normalization
// is re-encoding regardless, the editor's readout promises 0% when the box is
// ticked, and the loudness gain then scaled whatever the floor left in — while peak
// mode subtracted its mean unconditionally. A user measured exactly that: DC intact
// under Loudness, gone under Peak, same file, same checkbox.
const DC_MIN_EXPRESSIBLE = 0.0000005

// Centring on its own, independent of how the gain is sized afterwards. DC removal used
// to exist only inside peakChannelFilter, so a user who picked loudness normalization
// silently lost it — yet the two are orthogonal: subtracting each channel's mean is a
// correction of the signal, sizing a gain is a decision about level. Returning a filter
// the caller can prepend lets loudness mode measure ALREADY-CENTRED audio, which is what
// makes the resulting target accurate rather than skewed by the bias.
// Null when there is nothing the expression could subtract — a genuinely centred file.
export function dcRemovalFilter(channels: ChannelStats[]): string | null {
  if (!channels.some((c) => Math.abs(c.dc) >= DC_MIN_EXPRESSIBLE)) return null
  // Every channel has to be listed even when its own bias is nil: aeval emits only the
  // expressions it is given, so naming a subset would drop the rest of the audio.
  const exprs = channels.map((c, i) => `val(${i})-(${c.dc.toFixed(6)})`)
  // aeval outputs a channel COUNT but no layout, and loudnorm's linear mode reinitializes
  // the graph mid-stream — at which point the aresample stages after it cannot resolve a
  // layout that was never declared, and the whole conversion dies with "Cannot select
  // channel layout". Restating the layout right here keeps DC removal usable together
  // with loudness normalization, which is the combination it was extended to serve.
  return `aeval=exprs=${exprs.join('|')}:c=same,aformat=channel_layouts=mono|stereo`
}

// Audacity's Normalize, as one -af-compatible filter: aeval rewrites every channel
// as (sample − mean) × gain, which a linear chain like channelsplit+amerge can't
// express per channel. With peakRemoveDc the mean is subtracted BEFORE the gain is
// sized, so the headroom a biased capture wastes becomes usable level; with
// peakPerChannel each channel takes the gain to put ITS OWN peak on the target,
// otherwise one shared gain (from the loudest channel) preserves the stereo image.
// A silent channel has no extent to scale, so the whole filter bails (null) and the
// caller skips normalization — the same contract as a failed measurement.
export function peakChannelFilter(cfg: NormalizeConfig, channels: ChannelStats[]): string | null {
  const removeDc = cfg.peakRemoveDc === true
  const extents = channels.map((c) =>
    removeDc
      ? Math.max(Math.abs(c.max - c.dc), Math.abs(c.min - c.dc))
      : Math.max(Math.abs(c.max), Math.abs(c.min)),
  )
  if (extents.some((e) => e <= 0)) return null
  const target = 10 ** (cfg.peakDb / 20)
  const shared = target / Math.max(...extents)
  const exprs = channels.map((c, i) => {
    const gain = (cfg.peakPerChannel === true ? target / extents[i] : shared).toFixed(6)
    return removeDc ? `(val(${i})-(${c.dc.toFixed(6)}))*${gain}` : `val(${i})*${gain}`
  })
  return `aeval=exprs=${exprs.join('|')}:c=same`
}
