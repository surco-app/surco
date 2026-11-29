import { execFileSync } from 'node:child_process'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it } from 'vitest'
import type { NormalizeConfig } from '../shared/types'
import type { ChannelStats } from './normalize'
import {
  astatsArgs,
  dcRemovalFilter,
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
  volumeFilter,
} from './normalize'

const loudness: NormalizeConfig = { mode: 'loudness', targetLufs: -14, truePeakDb: -1, peakDb: -1 }

describe('parseEbur128Measured', () => {
  // ebur128's end-of-run Summary block, as the bundled ffmpeg prints it. The gate loudnorm
  // wants is the Threshold under "Integrated loudness", not the one under "Loudness range".
  const out = `[Parsed_ebur128_0 @ 0x1] Summary:

  Integrated loudness:
    I:          -5.8 LUFS
    Threshold: -15.9 LUFS

  Loudness range:
    LRA:         7.8 LU
    Threshold:  -25.9 LUFS
    LRA low:   -10.6 LUFS
    LRA high:   -2.8 LUFS

  True peak:
    Peak:        2.2 dBFS`

  it('reads the four figures the linear pass needs, with no target offset', () => {
    expect(parseEbur128Measured(out)).toEqual({
      inputI: -5.8,
      inputTp: 2.2,
      inputLra: 7.8,
      inputThresh: -15.9,
      targetOffset: 0,
    })
  })

  it('returns null when no summary is present (the measurement pass failed)', () => {
    expect(parseEbur128Measured('ffmpeg error, no summary here')).toBeNull()
  })

  it('returns null when a figure is non-finite (e.g. -inf on silence) so we skip rather than feed garbage', () => {
    expect(
      parseEbur128Measured(out.replace('I:          -5.8 LUFS', 'I:          -inf LUFS')),
    ).toBeNull()
  })
})

describe('loudnormMeasuredFrom', () => {
  it("turns the editor's loudness reading into the measurement the second pass needs", () => {
    expect(
      loudnormMeasuredFrom({ integratedLufs: -9.3, truePeakDb: -0.8, lra: 7.8, threshold: -19.5 }),
    ).toEqual({ inputI: -9.3, inputTp: -0.8, inputLra: 7.8, inputThresh: -19.5, targetOffset: 0 })
  })

  // A reading cached before the threshold existed cannot feed the pass; the caller
  // measures for itself rather than guessing a gate.
  it('declines a reading without a threshold, or without a reading at all', () => {
    expect(loudnormMeasuredFrom({ integratedLufs: -9.3, truePeakDb: -0.8, lra: 7.8 })).toBeNull()
    expect(loudnormMeasuredFrom(null)).toBeNull()
  })
})

describe('loudnormFilter', () => {
  it('builds the accurate second pass from the target plus the measured values', () => {
    const f = loudnormFilter(loudness, {
      inputI: -14.58,
      inputTp: -0.16,
      inputLra: 6.6,
      inputThresh: -24.79,
      targetOffset: -0.07,
    })
    expect(f).toContain('loudnorm=I=-14:TP=-1:LRA=11')
    expect(f).toContain('measured_I=-14.58')
    expect(f).toContain('measured_TP=-0.16')
    expect(f).toContain('measured_thresh=-24.79')
    expect(f).toContain('offset=-0.07')
    // linear=true keeps the dynamics intact instead of pumping per-frame.
    expect(f).toContain('linear=true')
  })

  // Verified empirically: with measured_LRA above the LRA target, af_loudnorm ignores
  // linear=true and normalizes dynamically (pumping) — and even lands off the
  // integrated target (a −14 request came out at −11 on a 14-LU source). Raising the
  // LRA parameter to the measured value keeps linear mode; in linear mode the LRA
  // target compresses nothing (a constant gain can't change range), it's only the
  // linear/dynamic gate.
  it('raises the LRA target to the measured range so linear mode survives dynamic material', () => {
    const f = loudnormFilter(loudness, {
      inputI: -24.07,
      inputTp: -20.06,
      inputLra: 14,
      inputThresh: -36.71,
      targetOffset: -0.04,
    })
    expect(f).toContain('loudnorm=I=-14:TP=-1:LRA=14')
    expect(f).toContain('linear=true')
  })

  // loudnorm oversamples to 192 kHz internally and emits its output at that rate;
  // without restoring the source rate every normalized file would balloon to
  // 192 kHz and silently change sample rate — wrong for a 44.1 kHz rip.
  it('restores the source sample rate after loudnorm', () => {
    const m = {
      inputI: -14.58,
      inputTp: -0.16,
      inputLra: 6.6,
      inputThresh: -24.79,
      targetOffset: -0.07,
    }
    expect(loudnormFilter(loudness, m, 44100)).toMatch(
      /loudnorm=.*linear=true,aresample=44100:[^,]*$/,
    )
    // No rate known → no resampler appended, rather than guessing.
    expect(loudnormFilter(loudness, m)).not.toContain('aresample')
  })
})

// ffmpeg hard-rejects loudnorm targets outside its documented ranges (I ∈ [-70, -5],
// TP ∈ [-9, 0]) with "Value ... out of range", killing the whole conversion. The
// settings fields are free-form numbers — a user who typed the ceiling as +2.6
// (thinking headroom) crashed every normalization — so the targets must be clamped
// where the filter strings are built.
describe('loudnorm target clamping', () => {
  const outOfRange: NormalizeConfig = {
    mode: 'loudness',
    targetLufs: -10.5,
    truePeakDb: 2.6,
    peakDb: -1,
  }
  const m = {
    inputI: -14.58,
    inputTp: -0.16,
    inputLra: 6.6,
    inputThresh: -24.79,
    targetOffset: -0.07,
  }

  it('clamps a positive true-peak ceiling to 0 in the second pass', () => {
    expect(loudnormFilter(outOfRange, m)).toContain('TP=0')
  })

  it('clamps the integrated target into loudnorm range', () => {
    const hot: NormalizeConfig = { mode: 'loudness', targetLufs: -3, truePeakDb: -12, peakDb: -1 }
    const filter = loudnormFilter(hot, m)
    expect(filter).toContain('I=-5')
    expect(filter).toContain('TP=-9')
  })

  // alimiter's limit tops out at 1.0 (full scale); an unclamped +2.6 dBTP would feed
  // it 1.35 and fail the same way.
  it('caps the limiter at full scale when the ceiling was typed positive', () => {
    expect(limitedLoudnormFilter(outOfRange, m)).toContain('alimiter=limit=1.000000')
  })

  // The reachability check must judge against the ceiling that will actually be
  // enforced, or it would pick linear mode for a ceiling the filter won't honor.
  it('judges reachability against the clamped ceiling', () => {
    const cfg: NormalizeConfig = { mode: 'loudness', targetLufs: -13, truePeakDb: 2.6, peakDb: -1 }
    // needs +1.58 dB; peak -0.16 + 1.58 = +1.42 — under the typed 2.6, over the real 0.
    expect(reachesTargetLinearly(cfg, m)).toBe(false)
  })
})

describe('reachesTargetLinearly', () => {
  // A constant gain hits the target only when the boost it needs keeps true peak under
  // the ceiling. A dynamic source with headroom to spare can be lifted linearly.
  it('is reachable when the needed boost stays under the true-peak ceiling', () => {
    const cfg: NormalizeConfig = { mode: 'loudness', targetLufs: -14, truePeakDb: -1, peakDb: -1 }
    // needs +6 dB (-20 → -14); peak -8 + 6 = -2, still under -1.
    const m = { inputI: -20, inputTp: -8, inputLra: 6, inputThresh: -30, targetOffset: 0 }
    expect(reachesTargetLinearly(cfg, m)).toBe(true)
  })

  // The club target (-9) on normal material is the case the user hit: the boost it
  // needs would push peaks well past the ceiling, so linear loudnorm clamps the gain
  // and the track lands several dB short of target.
  it('is unreachable when a loud target would push peaks past the ceiling', () => {
    const cfg: NormalizeConfig = { mode: 'loudness', targetLufs: -9, truePeakDb: -1, peakDb: -1 }
    // needs +5 dB (-14 → -9); peak -1.7 + 5 = +3.3, far over -1.
    const m = { inputI: -14, inputTp: -1.7, inputLra: 6, inputThresh: -24, targetOffset: 0 }
    expect(reachesTargetLinearly(cfg, m)).toBe(false)
  })

  // Quieter target than the source: a cut never raises peaks, so it is always reachable.
  it('is reachable when the target is quieter than the source', () => {
    const cfg: NormalizeConfig = { mode: 'loudness', targetLufs: -16, truePeakDb: -1, peakDb: -1 }
    const m = { inputI: -8, inputTp: -0.2, inputLra: 6, inputThresh: -18, targetOffset: 0 }
    expect(reachesTargetLinearly(cfg, m)).toBe(true)
  })
})

describe('limitedLoudnormFilter', () => {
  // When linear can't reach the target, push the constant gain all the way to it and
  // catch the overs with a limiter at the ceiling, so the track lands at the chosen
  // loudness instead of short.
  it('applies the full gain to target then limits to the true-peak ceiling', () => {
    const cfg: NormalizeConfig = { mode: 'loudness', targetLufs: -9, truePeakDb: -1, peakDb: -1 }
    const m = { inputI: -14, inputTp: -1.7, inputLra: 6, inputThresh: -24, targetOffset: 0 }
    const f = limitedLoudnormFilter(cfg, m, 44100)
    // gain to target: -9 − (−14) = +5 dB
    expect(f).toContain('volume=5.00dB')
    // -1 dBTP ceiling in linear amplitude: 10^(-1/20) ≈ 0.891251
    expect(f).toContain('alimiter=limit=0.891251')
    // level=disabled so the limiter doesn't re-normalize away the gain we just applied.
    expect(f).toContain('level=disabled')
    // Oversamples 4× around the limiter (176.4k) and back, so inter-sample peaks are
    // caught and true peak doesn't creep above the ceiling.
    expect(f).toMatch(/aresample=176400:[^,]*,alimiter=.*,aresample=44100:[^,]*$/)
  })

  // With no known source rate the resampler can't be built, so it falls back to a plain
  // sample-peak limit rather than guessing an oversample rate.
  it('limits without oversampling when the source rate is unknown', () => {
    const cfg: NormalizeConfig = { mode: 'loudness', targetLufs: -9, truePeakDb: -1, peakDb: -1 }
    const m = { inputI: -14, inputTp: -1.7, inputLra: 6, inputThresh: -24, targetOffset: 0 }
    expect(limitedLoudnormFilter(cfg, m)).not.toContain('aresample')
  })
})

// Runs a 2 s mono signal with one click at exactly 1 s through a filter chain and returns
// the sample the click comes out on.
function clickSampleAfter(filter: string): number {
  const raw = execFileSync(
    ffmpegStatic as unknown as string,
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=if(eq(n\\,44100)\\,0.5\\,0):s=44100:d=2',
      '-af',
      filter,
      '-f',
      'f32le',
      '-',
    ],
    { maxBuffer: 1024 * 1024 * 16 },
  )
  const samples = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
  let loudest = 0
  for (let i = 1; i < samples.length; i++)
    if (Math.abs(samples[i]) > Math.abs(samples[loudest])) loudest = i
  return loudest
}

describe('limitedLoudnormFilter timing', () => {
  // alimiter looks ahead by its attack (5 ms) and, uncompensated, delays the whole track
  // by that much. Nothing moves the cues and the grid copied onto the normalized file, so
  // every one of them landed about 5 ms ahead of the beat it marks.
  it('keeps every sample where it was in the source', () => {
    const cfg: NormalizeConfig = { mode: 'loudness', targetLufs: -9, truePeakDb: -1, peakDb: -1 }
    const m = { inputI: -14, inputTp: -1.7, inputLra: 6, inputThresh: -24, targetOffset: 0 }
    for (const filter of [limitedLoudnormFilter(cfg, m, 44100), limitedLoudnormFilter(cfg, m)])
      expect(Math.abs(clickSampleAfter(filter) - 44100)).toBeLessThanOrEqual(2)
  })
})

describe('limitsPeaks', () => {
  const m = { inputI: -14, inputTp: -1.7, inputLra: 6, inputThresh: -24, targetOffset: 0 }

  it('tells a limited filter, whose lowered ceiling moves the peaks, from a constant gain, whose TP moves nothing', () => {
    expect(limitsPeaks(limitedLoudnormFilter(loudness, m, 44100))).toBe(true)
    expect(limitsPeaks(loudnormFilter(loudness, m, 44100))).toBe(false)
  })
})

describe('ebur128MeasureArgs', () => {
  it('runs a measurement-only pass with true peak, to a null sink', () => {
    const args = ebur128MeasureArgs('/in.aiff')
    expect(args).toContain('/in.aiff')
    expect(args.join(' ')).toContain('-af ebur128=peak=true')
    expect(args.slice(-3)).toEqual(['-f', 'null', '-'])
  })

  it('measures through the prefilter, so the gain is sized on the repaired audio', () => {
    const args = ebur128MeasureArgs('/in.aiff', 'adeclick')
    expect(args.join(' ')).toContain('-af adeclick,ebur128=peak=true')
  })
})

describe('peakLevelArgs', () => {
  it('measures through the prefilter, so the peak is the repaired audio, not a click', () => {
    const args = peakLevelArgs('/in.aiff', 'adeclick')
    expect(args.join(' ')).toContain('-af adeclick,aformat=sample_fmts=flt,astats')
    expect(args.slice(-3)).toEqual(['-f', 'null', '-'])
  })
})

describe('parsePeakLevel', () => {
  it('reads the overall peak level astats reports, overs above 0 dBFS included', () => {
    const stderr = `[Parsed_astats_1 @ 0x1] Overall
[Parsed_astats_1 @ 0x1] Peak level dB: 2.936080`
    expect(parsePeakLevel(stderr)).toBe(2.93608)
  })

  it('returns null when astats printed nothing usable', () => {
    expect(parsePeakLevel('no peak here')).toBeNull()
  })
})

describe('peakGainDb', () => {
  it('computes the gain that lifts the loudest sample to the target ceiling', () => {
    // a track peaking at -6 dB, target -1 dB → boost +5 dB
    expect(peakGainDb(-1, -6)).toBe(5)
  })

  it('attenuates when the track already peaks above the target', () => {
    // peaking at +2 dB (clipping), target -1 → cut 3 dB
    expect(peakGainDb(-1, 2)).toBe(-3)
  })
})

describe('volumeFilter', () => {
  it('renders the gain as an ffmpeg volume filter in dB', () => {
    expect(volumeFilter(5)).toBe('volume=5dB')
    expect(volumeFilter(-3.2)).toBe('volume=-3.2dB')
  })
})

// Real astats stderr shape: per-channel blocks first, then an Overall block whose
// lines carry no "Channel:" header and must not leak into the last channel.
const ASTATS_STEREO = `
[Parsed_astats_0 @ 0x1] Channel: 1
[Parsed_astats_0 @ 0x1] DC offset: 0.100000
[Parsed_astats_0 @ 0x1] Min level: 0.037515
[Parsed_astats_0 @ 0x1] Max level: 0.162485
[Parsed_astats_0 @ 0x1] Peak level dB: -15.783565
[Parsed_astats_0 @ 0x1] Channel: 2
[Parsed_astats_0 @ 0x1] DC offset: 0.000000
[Parsed_astats_0 @ 0x1] Min level: -0.031242
[Parsed_astats_0 @ 0x1] Max level: 0.031242
[Parsed_astats_0 @ 0x1] Peak level dB: -30.103000
[Parsed_astats_0 @ 0x1] Overall
[Parsed_astats_0 @ 0x1] DC offset: 0.050000
[Parsed_astats_0 @ 0x1] Min level: -0.031242
[Parsed_astats_0 @ 0x1] Max level: 0.162485
`

describe('astatsArgs', () => {
  it('decodes to float before astats so levels come out linear, into a null muxer', () => {
    const args = astatsArgs('/m/a.wav')
    expect(args.join(' ')).toContain('aformat=sample_fmts=flt,astats')
    expect(args.slice(-3)).toEqual(['-f', 'null', '-'])
  })

  it('measures through the prefilter, so channel extremes exclude repaired clicks', () => {
    const args = astatsArgs('/m/a.wav', 'adeclick')
    expect(args.join(' ')).toContain('adeclick,aformat=sample_fmts=flt,astats')
  })
})

describe('parseAstatsChannels', () => {
  it('reads DC offset and min/max level per channel, ignoring the Overall block', () => {
    expect(parseAstatsChannels(ASTATS_STEREO)).toEqual([
      { dc: 0.1, min: 0.037515, max: 0.162485 },
      { dc: 0, min: -0.031242, max: 0.031242 },
    ])
  })

  it('returns null when astats printed nothing usable', () => {
    expect(parseAstatsChannels('no stats here')).toBeNull()
  })
})

const peak = (over: Partial<NormalizeConfig> = {}): NormalizeConfig => ({
  mode: 'peak',
  targetLufs: -14,
  truePeakDb: -1,
  peakDb: -1,
  ...over,
})

describe('dcRemovalFilter', () => {
  const ch = (dc: number): ChannelStats => ({ dc, min: -0.5, max: 0.5 })

  // A user asked to fix a biased capture AND normalize to a loudness target: both are
  // reasonable on the same vinyl rip (a misaligned phono stage offsets the signal), but
  // DC removal only ever ran inside peak mode, so picking loudness silently dropped it.
  // Subtracting the mean is independent of how the gain is then sized, so it builds a
  // filter of its own that either mode can prepend.
  it('subtracts each channel own mean', () => {
    expect(dcRemovalFilter([ch(0.02), ch(-0.01)])).toBe(
      'aeval=exprs=val(0)-(0.020000)|val(1)-(-0.010000):c=same,aformat=channel_layouts=mono|stereo',
    )
  })

  // Nothing to correct is not an error: a centred file must convert as a plain copy
  // rather than paying for a no-op filter (which would also force a re-encode).
  it('returns null when every channel is already centred', () => {
    expect(dcRemovalFilter([ch(0), ch(0)])).toBeNull()
  })

  // A small bias is still a bias: this filter only ever runs inside a normalization
  // that re-encodes anyway, and the editor's readout promises 0% when the box is
  // ticked. The old 0.2% floor here left sub-threshold offsets in on the loudness
  // path — where the gain then scaled them — while peak mode subtracted its mean
  // unconditionally: the same file came out centred or not depending on the mode.
  it('subtracts a bias below the quality grade threshold too', () => {
    expect(dcRemovalFilter([ch(0.0001), ch(0.0001)])).toBe(
      'aeval=exprs=val(0)-(0.000100)|val(1)-(0.000100):c=same,aformat=channel_layouts=mono|stereo',
    )
  })

  // ...but a mean the six-decimal expression would print as zero subtracts nothing,
  // so it stays null rather than paying for a filter that cannot change a sample.
  it('still returns null when the bias is too small to express', () => {
    expect(dcRemovalFilter([ch(0.0000004), ch(-0.0000004)])).toBeNull()
  })

  // One offset channel is enough: the filter must still name every channel, or aeval
  // would drop the ones it does not list.
  it('keeps the untouched channels in the expression list', () => {
    expect(dcRemovalFilter([ch(0.03), ch(0)])).toBe(
      'aeval=exprs=val(0)-(0.030000)|val(1)-(0.000000):c=same,aformat=channel_layouts=mono|stereo',
    )
  })

  // Not decoration: aeval emits a channel count but no layout, and loudnorm's linear mode
  // reinitializes the filter graph mid-stream, after which the aresample stages cannot
  // resolve a layout nobody declared — ffmpeg aborts the whole conversion with "Cannot
  // select channel layout". Dropping this suffix silently breaks DC removal combined with
  // loudness normalization, which reads to the user as "the correction does nothing".
  it('restates the channel layout aeval drops, so loudnorm can reinit the graph', () => {
    expect(dcRemovalFilter([ch(0.02)])).toContain('aformat=channel_layouts=')
  })
})

describe('peakChannelFilter', () => {
  // Audacity's "Normalize stereo channels independently": each channel gets the
  // gain that puts ITS OWN peak on the target, instead of one shared gain.
  it('gives each channel its own gain when normalizing channels independently', () => {
    const f = peakChannelFilter(peak({ peakDb: 0, peakPerChannel: true }), [
      { dc: 0, min: -0.5, max: 0.5 },
      { dc: 0, min: -0.25, max: 0.25 },
    ])
    expect(f).toBe('aeval=exprs=val(0)*2.000000|val(1)*4.000000:c=same')
  })

  it('shares one gain from the loudest channel when channels stay linked', () => {
    const f = peakChannelFilter(peak({ peakDb: 0 }), [
      { dc: 0, min: -0.5, max: 0.5 },
      { dc: 0, min: -0.25, max: 0.25 },
    ])
    expect(f).toBe('aeval=exprs=val(0)*2.000000|val(1)*2.000000:c=same')
  })

  // Audacity's "Remove DC offset": the mean is subtracted per channel BEFORE the
  // gain is sized, so the headroom the offset was wasting becomes usable level.
  it('subtracts each channel mean and sizes the gain on the centered extent', () => {
    const f = peakChannelFilter(peak({ peakDb: 0, peakRemoveDc: true, peakPerChannel: true }), [
      { dc: 0.1, min: 0.037515, max: 0.162485 },
      { dc: 0, min: -0.25, max: 0.25 },
    ])
    // channel 1: extent max(|0.162485-0.1|, |0.037515-0.1|) = 0.062485 → gain 1/0.062485
    expect(f).toBe('aeval=exprs=(val(0)-(0.100000))*16.003841|(val(1)-(0.000000))*4.000000:c=same')
  })

  it('respects the dB target', () => {
    const f = peakChannelFilter(peak({ peakDb: -6.0206, peakPerChannel: true }), [
      { dc: 0, min: -0.5, max: 0.5 },
    ])
    // -6.0206 dB ≈ 0.5 linear; peak already at 0.5 → unity gain
    expect(f).toBe('aeval=exprs=val(0)*1.000000:c=same')
  })

  it('returns null when a channel is silent, so the caller skips normalization', () => {
    expect(
      peakChannelFilter(peak({ peakPerChannel: true }), [{ dc: 0, min: 0, max: 0 }]),
    ).toBeNull()
  })
})
