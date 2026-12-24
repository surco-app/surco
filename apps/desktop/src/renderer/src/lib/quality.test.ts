import { describe, expect, it } from 'vitest'
import type { NormalizeConfig } from '../../../shared/types'
import {
  conversionLevels,
  cutoffLabel,
  formatDb,
  formatKHz,
  formatPercent,
  formatSampleRate,
  gradeBalance,
  gradeCrest,
  gradeDcOffset,
  gradeLra,
  gradeLufs,
  gradeNoiseFloor,
  gradeTruePeak,
  hasNoSignal,
  headroomDb,
  isLosslessContainer,
  isLowResCover,
  isTranscode,
  keptPart,
  MIN_COVER_PX,
  predictNormalized,
  qualityVerdict,
  roundDb,
} from './quality'

describe('qualityVerdict', () => {
  it('passes energy reaching the ~20 kHz full-320 line as good', () => {
    // DJs read quality on an absolute scale: a full-quality 320 kbps encode
    // keeps content to ~20.5 kHz, genuine lossless to Nyquist. Both are good.
    expect(qualityVerdict(19961, 44100)).toBe('good')
    expect(qualityVerdict(22050, 44100)).toBe('good')
  })

  it('grades the ~192 kbps band (18–19.5 kHz) as warn, not bad', () => {
    // A frequency in this band only earns "review" when it is a real codec
    // lowpass — a detected knee. Without the hasKnee argument the verdict assumes
    // one, so a measured 18 kHz cut still grades warn.
    expect(qualityVerdict(18000, 44100)).toBe('warn')
    expect(qualityVerdict(19000, 44100)).toBe('warn')
  })

  it('passes a knee-free taper as good even when its energy extent lands in the warn band', () => {
    // The user-reported false positive: a genuine dark master tapers smoothly to
    // ~18 kHz with no codec knee. Every lossy source trips the knee, so a knee-free
    // reading is genuine — grading its extent on the codec scale wrongly demoted it
    // to "review". With hasKnee=false it is good, whatever the extent.
    expect(qualityVerdict(18000, 44100, false, false)).toBe('good')
    expect(qualityVerdict(16000, 44100, false, false)).toBe('good')
  })

  it('still grades a real detected knee by where it sits', () => {
    // A knee IS a codec lowpass, so its frequency is the honest quality signal:
    // an 18 kHz wall is a ~192 kbps source (warn), a 16 kHz wall is low-bitrate (bad).
    expect(qualityVerdict(18000, 44100, false, true)).toBe('warn')
    expect(qualityVerdict(16000, 44100, false, true)).toBe('bad')
    expect(qualityVerdict(20000, 44100, false, true)).toBe('good')
  })

  it('grades a ceiling under 18 kHz (low-bitrate source) as bad', () => {
    expect(qualityVerdict(17000, 44100)).toBe('bad')
    expect(qualityVerdict(16000, 44100)).toBe('bad')
  })

  it('grades in absolute kHz, so the sample rate cannot shift the verdict', () => {
    // A 20 kHz mastering lowpass is the same audio in a 44.1 or a 48 kHz
    // container; grading against Nyquist used to demote 48 kHz files for it.
    expect(qualityVerdict(20000, 44100)).toBe('good')
    expect(qualityVerdict(20000, 48000)).toBe('good')
    expect(qualityVerdict(18500, 48000)).toBe('warn')
    expect(qualityVerdict(17000, 48000)).toBe('bad')
  })

  it('marks regenerated highs as processed regardless of how far the hump reaches', () => {
    // An "enhancer" hump can push synthetic energy past 20 kHz; the verdict
    // must call out the manipulation, not just rate the gloss as low. A full
    // spectrogram under a red "Bad quality" badge reads as a contradiction, so
    // the processed case gets its own verdict for a distinct "Reprocessed" badge.
    expect(qualityVerdict(20000, 44100, true)).toBe('processed')
    expect(qualityVerdict(13000, 44100, true)).toBe('processed')
  })

  it('treats an unknown sample rate as warn rather than inventing a verdict', () => {
    expect(qualityVerdict(20000, 0)).toBe('warn')
  })
})

// A lossy container carries a codec lowpass by definition: that is what the format IS,
// not a defect in the file. Grading one on the lossless scale is what put "Review" on a
// healthy 320 and made users doubt files that were exactly what they claimed to be.
describe('qualityVerdict on a lossy container', () => {
  it('never demotes a lossy file for the lowpass its own format guarantees', () => {
    // The reported case: a 320 kbps MP3 cutting at 19 kHz was graded "Review" purely
    // because 19000 sits in the warn band. In an .mp3 that cut is the encoder doing
    // its job, so the badge must stay good.
    expect(qualityVerdict(19000, 44100, false, true, 'mp3')).toBe('good')
  })

  it('keeps a low-bitrate lossy file good too, since the badge judges the wrong thing', () => {
    // A 128 kbps MP3 walls off at 16 kHz. It is a worse file than a 320, but it is not
    // a fraud and the user usually cannot fix it, so the pill stays green and the
    // caption carries the bitrate news instead.
    expect(qualityVerdict(16000, 44100, false, true, 'mp3')).toBe('good')
  })

  it('still reports regenerated highs in a lossy container', () => {
    // Reprocessing is manipulation someone applied on top, not a property of the
    // format, so it survives the lossy exemption.
    expect(qualityVerdict(16000, 44100, true, false, 'mp3')).toBe('processed')
  })

  it('grades a lossless container by the codec scale exactly as before', () => {
    // The exemption must not leak: a knee inside .flac is still the damning signal.
    expect(qualityVerdict(19000, 44100, false, true, 'flac')).toBe('warn')
    expect(qualityVerdict(16000, 44100, false, true, 'flac')).toBe('bad')
  })

  it('grades on the codec scale when the container is unknown', () => {
    // .m4a can hold AAC or ALAC, so the extension promises nothing: an omitted or
    // ambiguous container keeps the stricter grading rather than assuming lossy.
    expect(qualityVerdict(16000, 44100, false, true)).toBe('bad')
    expect(qualityVerdict(16000, 44100, false, true, 'm4a')).toBe('bad')
  })
})

describe('isLosslessContainer', () => {
  it('recognises the lossless containers a DJ rips to', () => {
    for (const ext of ['flac', 'wav', 'aif', 'aiff', 'alac', 'FLAC']) {
      expect(isLosslessContainer(ext)).toBe(true)
    }
  })
  it('treats lossy containers as not lossless', () => {
    for (const ext of ['mp3', 'm4a', 'aac', 'ogg', '']) expect(isLosslessContainer(ext)).toBe(false)
  })
})

describe('isTranscode', () => {
  // The damning case for a DJ: a .flac/.wav that is really a lossy file re-encoded as
  // lossless. A real codec knee can't occur in a genuine lossless master, so a knee below
  // the full-quality line inside a lossless container is a fake.
  it('flags a lossless container with a codec knee below the full-quality line', () => {
    expect(isTranscode('flac', 16000, true)).toBe(true)
    expect(isTranscode('wav', 18000, true)).toBe(true)
    expect(isTranscode('aiff', 19000, true)).toBe(true)
  })

  // A lossy file with a knee is just itself, not a fraudulent lossless — never flagged.
  it('does not flag a lossy container that simply has a codec knee', () => {
    expect(isTranscode('mp3', 16000, true)).toBe(false)
  })

  // The corpus's hard false-positive class: a genuine, gently rolled-off dark master in a
  // lossless file has no codec knee, so it must not be called a transcode.
  it('does not flag a knee-free taper in a lossless container', () => {
    expect(isTranscode('flac', 16000, false)).toBe(false)
  })

  // Regenerated highs are their own verdict (Reprocessed); don't double-flag them.
  it('does not flag a processed (regenerated-highs) spectrum', () => {
    expect(isTranscode('flac', 16000, true, true)).toBe(false)
  })

  // Conservative bar: a near-full knee (the borderline 320-repack) stays a clean "good" so
  // the flag keeps a high precision and never cries wolf on full-bandwidth lossless.
  it('does not flag a knee at or above the full-quality line', () => {
    expect(isTranscode('flac', 20000, true)).toBe(false)
  })
})

describe('cutoffLabel', () => {
  it('states a reach at the probed ceiling as a lower bound', () => {
    expect(
      cutoffLabel({ cutoffHz: 22050, sampleRateHz: 44100, hasKnee: false, processed: false }, 'en'),
    ).toEqual({ key: 'editor.spectrumHighsCap', cutoff: '22 kHz' })
    expect(
      cutoffLabel({ cutoffHz: 16000, sampleRateHz: 32000, hasKnee: false, processed: false }, 'en'),
    ).toEqual({ key: 'editor.spectrumHighsCap', cutoff: '16 kHz' })
  })

  it('keeps the measured reach below the ceiling, and a knee as a cutoff', () => {
    expect(
      cutoffLabel({ cutoffHz: 21000, sampleRateHz: 44100, hasKnee: false, processed: false }, 'en'),
    ).toEqual({ key: 'editor.spectrumHighs', cutoff: '21.0 kHz' })
    expect(
      cutoffLabel({ cutoffHz: 16000, sampleRateHz: 44100, hasKnee: true, processed: false }, 'en'),
    ).toEqual({ key: 'editor.spectrumCutoff', cutoff: '16.0 kHz' })
  })
})

describe('formatKHz', () => {
  it('renders hertz as a one-decimal kHz label for the UI', () => {
    expect(formatKHz(19961, 'en')).toBe('20.0 kHz')
    expect(formatKHz(16000, 'en')).toBe('16.0 kHz')
  })
})

describe('isLowResCover', () => {
  // Discogs usually serves 600px art, but some releases only have a small thumb;
  // the smaller side is what limits how sharp the embedded cover can look.
  it('flags artwork whose smaller side is below the minimum', () => {
    expect(isLowResCover(255, 255)).toBe(true)
    expect(isLowResCover(600, 300)).toBe(true)
  })

  it('passes artwork at or above the minimum on both sides', () => {
    expect(isLowResCover(MIN_COVER_PX, MIN_COVER_PX)).toBe(false)
    expect(isLowResCover(600, 600)).toBe(false)
  })

  // Dimensions aren't known until the image loads; treat 0 as "unknown", not low.
  it('does not flag unknown (zero) dimensions', () => {
    expect(isLowResCover(0, 0)).toBe(false)
  })
})

describe('formatDb', () => {
  it('renders a loudness figure to one decimal for the readout', () => {
    expect(formatDb(-14.73, 'en')).toBe('-14.7')
    expect(formatDb(7.6, 'en')).toBe('7.6')
  })

  it('shows digital silence (-Infinity) as the minus-infinity glyph instead of "-Infinity"', () => {
    expect(formatDb(-Infinity, 'en')).toBe('-∞')
  })
})

// These colour-grade the loudness pills so a non-technical user reads the verdict
// (green/amber/red) without having to understand the numbers — the whole point of
// the readout. The thresholds target a DJ/streaming library, not mastering.
describe('gradeTruePeak', () => {
  it('flags a true peak above 0 dBFS as bad: it clips when re-encoded to a lossy codec or hits the DAC', () => {
    expect(gradeTruePeak(2.5)).toBe('bad')
    expect(gradeTruePeak(0.1)).toBe('bad')
  })

  it('warns inside the last dB of headroom, where inter-sample peaks get risky', () => {
    expect(gradeTruePeak(0)).toBe('warn')
    expect(gradeTruePeak(-0.5)).toBe('warn')
  })

  it('passes a peak with at least 1 dB of headroom as good', () => {
    expect(gradeTruePeak(-1)).toBe('good')
    expect(gradeTruePeak(-6)).toBe('good')
    expect(gradeTruePeak(-Infinity)).toBe('good')
  })
})

describe('gradeLufs', () => {
  it('passes a track sitting in the loud-but-not-crushed band as good', () => {
    expect(gradeLufs(-12)).toBe('good')
    expect(gradeLufs(-16)).toBe('good')
    expect(gradeLufs(-8)).toBe('good')
  })

  it('warns a track that is a touch quiet or a touch hot for a modern library', () => {
    expect(gradeLufs(-18)).toBe('warn')
    expect(gradeLufs(-7)).toBe('warn')
  })

  it('flags the extremes as bad: near-silence (a bad rip) or a crushed master', () => {
    expect(gradeLufs(-70)).toBe('bad')
    expect(gradeLufs(-Infinity)).toBe('bad')
    expect(gradeLufs(-5)).toBe('bad')
  })
})

describe('gradeBalance', () => {
  it('passes a tightly matched pair of channels as good', () => {
    expect(gradeBalance(0.8)).toBe('good')
    expect(gradeBalance(0)).toBe('good')
  })

  it('warns a noticeable left/right imbalance', () => {
    expect(gradeBalance(2)).toBe('warn')
  })

  it('flags a heavy imbalance as bad: one channel clearly weaker than the other', () => {
    expect(gradeBalance(3)).toBe('bad')
    expect(gradeBalance(9)).toBe('bad')
  })
})

describe('gradeDcOffset', () => {
  it('passes a clean, centred signal as good', () => {
    expect(gradeDcOffset(0.00004)).toBe('good')
  })

  it('warns a small but present DC bias', () => {
    expect(gradeDcOffset(0.005)).toBe('warn')
  })

  it('flags a large DC offset as bad: it wastes headroom and adds clicks', () => {
    expect(gradeDcOffset(0.03)).toBe('bad')
  })
})

describe('gradeCrest', () => {
  it('passes a punchy peak-to-RMS spread as good', () => {
    expect(gradeCrest(16)).toBe('good')
    expect(gradeCrest(12)).toBe('good')
  })

  // 62 % of 10,853 real tracks sit under 12 dB: a mark on more than half a library is how
  // club music is mastered, not a warning.
  it('says nothing about the 8 to 12 dB most club masters have', () => {
    expect(gradeCrest(11.6)).toBe('good')
    expect(gradeCrest(8)).toBe('good')
  })

  it('flags a brick-walled, lifeless crest as bad', () => {
    expect(gradeCrest(7.9)).toBe('bad')
    expect(gradeCrest(6)).toBe('bad')
  })
})

describe('gradeNoiseFloor', () => {
  it('passes a clean, quiet noise floor as good', () => {
    expect(gradeNoiseFloor(-60)).toBe('good')
    expect(gradeNoiseFloor(-45)).toBe('good')
  })

  it('warns an audible noise floor', () => {
    expect(gradeNoiseFloor(-40)).toBe('warn')
  })

  it('flags a loud noise floor as bad: a noisy capture', () => {
    expect(gradeNoiseFloor(-25)).toBe('bad')
  })
})

// The quality and loudness readouts sat in a Spanish UI as "-23.4 LUFS" and "44.1 kHz":
// every figure has to carry the decimal mark of the app language, like the rest of the copy.
describe('figures in the app language', () => {
  it('writes the Spanish decimal comma in kHz, dB and percent', () => {
    expect(formatKHz(44100, 'es')).toBe('44,1 kHz')
    expect(formatDb(-23.44, 'es')).toBe('-23,4')
    expect(formatPercent(0.032, 'es')).toBe('3,2%')
  })

  it('names the cutoff with the same mark', () => {
    expect(
      cutoffLabel({ cutoffHz: 16000, sampleRateHz: 44100, hasKnee: true, processed: false }, 'de'),
    ).toEqual({ key: 'editor.spectrumCutoff', cutoff: '16,0 kHz' })
  })

  it('names a sample rate without a trailing zero, in the app language', () => {
    expect(formatSampleRate(44100, 'es')).toBe('44,1 kHz')
    expect(formatSampleRate(96000, 'es')).toBe('96 kHz')
    expect(formatSampleRate(88200, 'en')).toBe('88.2 kHz')
  })

  it('keeps the minus-infinity glyph for silence in every language', () => {
    expect(formatDb(-Infinity, 'es')).toBe('-∞')
  })
})

describe('formatPercent', () => {
  it('renders a 0..1 fraction as a one-decimal percentage for the DC offset pill', () => {
    expect(formatPercent(0.00004, 'en')).toBe('0.0%')
    expect(formatPercent(0.032, 'en')).toBe('3.2%')
  })
})

describe('gradeLra', () => {
  it('passes a track that keeps real dynamics as good', () => {
    expect(gradeLra(7)).toBe('good')
    expect(gradeLra(6)).toBe('good')
  })

  // 49 % of 10,854 real tracks sit between 3 and 6 LU, which is how club music is mastered.
  it('says nothing about the 3 to 6 LU half a library has', () => {
    expect(gradeLra(5.9)).toBe('good')
    expect(gradeLra(4)).toBe('good')
    expect(gradeLra(3)).toBe('good')
  })

  it('flags a flat, brick-walled range as bad (the loudness-war signature)', () => {
    expect(gradeLra(0)).toBe('bad')
    expect(gradeLra(2)).toBe('bad')
  })
})

describe('predictNormalized', () => {
  const cfg = (over: Partial<NormalizeConfig> = {}): NormalizeConfig => ({
    mode: 'loudness',
    targetLufs: -14,
    truePeakDb: -1,
    peakDb: -1,
    ...over,
  })

  // A user asked to see where a track would land BEFORE converting: he was re-converting
  // the same FLAC over and over just to read the resulting numbers. Loudness normalization
  // is a constant gain, so the outcome is arithmetic on figures already measured.
  it('shifts loudness to the target and moves the peak by the same gain', () => {
    const out = predictNormalized(cfg(), {
      integratedLufs: -9.2,
      truePeakDb: -0.3,
      samplePeakDb: -0.3,
    })
    expect(out?.lufs).toBeCloseTo(-14, 5)
    // -14 - (-9.2) = -4.8 dB of gain, applied to the peak as well.
    expect(out?.truePeakDb).toBeCloseTo(-5.1, 5)
  })

  it('raises a quiet track and its peak together', () => {
    const out = predictNormalized(cfg(), {
      integratedLufs: -20,
      truePeakDb: -12,
      samplePeakDb: -12,
    })
    expect(out?.lufs).toBeCloseTo(-14, 5)
    expect(out?.truePeakDb).toBeCloseTo(-6, 5)
  })

  // When the full gain would push the peak past the ceiling, the conversion applies the
  // gain anyway and limits the overs (limitedLoudnormFilter). The estimate must say the
  // peak lands ON the ceiling, not above it, or it would promise a clip that never happens.
  it('holds the peak at the ceiling when the target is not reachable linearly', () => {
    const out = predictNormalized(cfg({ targetLufs: -9 }), {
      integratedLufs: -20,
      truePeakDb: -2,
      samplePeakDb: -2,
    })
    expect(out?.lufs).toBeCloseTo(-9, 5)
    expect(out?.truePeakDb).toBeCloseTo(-1, 5)
    expect(out?.limited).toBe(true)
  })

  it('reports the linear case as unlimited', () => {
    expect(
      predictNormalized(cfg(), { integratedLufs: -9.2, truePeakDb: -0.3, samplePeakDb: -0.3 })
        ?.limited,
    ).toBe(false)
  })

  // The conversion takes the loudest SAMPLE to the target, and what the signal reaches between
  // samples rides along above it. A track at -4.5 dBTP was announced +3.5 dB and came out
  // +4.3: the true peak is what lands past the target, never what sizes the gain.
  it('predicts peak mode from the sample peak, with the true peak riding above it', () => {
    const out = predictNormalized(cfg({ mode: 'peak', peakDb: -1 }), {
      integratedLufs: -18,
      truePeakDb: -6,
      samplePeakDb: -6.8,
    })
    expect(out?.truePeakDb).toBeCloseTo(-0.2, 5)
    expect(out?.lufs).toBeCloseTo(-12.2, 5)
  })

  // The gain the conversion applies, which the noise floor rides along with. Exposed
  // because the quality table estimates the floor from it, and it is NOT the nominal
  // target - source difference once the limiter is in play.
  it('reports the applied gain for the linear case', () => {
    expect(
      predictNormalized(cfg(), { integratedLufs: -20, truePeakDb: -12, samplePeakDb: -12 })?.gainDb,
    ).toBeCloseTo(6, 5)
  })

  // Peak mode sizes its gain from the peak, so the gain is the peak's own shift.
  it('reports the applied gain in peak mode', () => {
    const out = predictNormalized(cfg({ mode: 'peak', peakDb: -1 }), {
      integratedLufs: -18,
      truePeakDb: -6,
      samplePeakDb: -6.8,
    })
    expect(out?.gainDb).toBeCloseTo(5.8, 5)
  })

  it('waits for the sample peak in peak mode, which loudness mode does not read', () => {
    const measured = { integratedLufs: -20, truePeakDb: -12, samplePeakDb: null }
    expect(predictNormalized(cfg({ mode: 'peak' }), measured)).toBeNull()
    expect(predictNormalized(cfg(), measured)?.gainDb).toBeCloseTo(6, 5)
  })

  // Once the limiter engages, the loudest passages are held back while quiet ones still
  // take the full gain, so no single figure describes what happened to the signal. The
  // floor estimate has to drop out rather than claim a shift the conversion never made.
  it('reports no usable gain when the limiter engages', () => {
    const out = predictNormalized(cfg({ targetLufs: -9 }), {
      integratedLufs: -20,
      truePeakDb: -2,
      samplePeakDb: -2,
    })
    expect(out?.limited).toBe(true)
    expect(out?.gainDb).toBeNull()
  })

  // Nothing to predict when normalization is off, or when a figure never landed — an
  // estimate built on a missing measurement would be a fabricated number.
  it('returns null with no normalization or no measurement', () => {
    expect(
      predictNormalized(cfg({ mode: 'none' }), {
        integratedLufs: -9,
        truePeakDb: -1,
        samplePeakDb: -1,
      }),
    ).toBeNull()
    expect(
      predictNormalized(cfg(), { integratedLufs: null, truePeakDb: -1, samplePeakDb: -1 }),
    ).toBeNull()
    expect(
      predictNormalized(cfg(), { integratedLufs: -9, truePeakDb: null, samplePeakDb: null }),
    ).toBeNull()
  })

  // -Infinity is what a silent decode reads as; it must not reach the screen as NaN.
  it('returns null for a non-finite measurement', () => {
    expect(
      predictNormalized(cfg(), {
        integratedLufs: Number.NEGATIVE_INFINITY,
        truePeakDb: -1,
        samplePeakDb: -1,
      }),
    ).toBeNull()
  })
})

// What the section offers to raise a track by: the room left under the suggested peak,
// which is the most it can gain without the limiter touching it.
describe('headroomDb', () => {
  it('is the room between the sample peak and the suggested peak', () => {
    expect(headroomDb(-5.5)).toBeCloseTo(4.5)
  })

  it('goes negative for a track already over the suggested peak', () => {
    expect(headroomDb(0.3)).toBeCloseTo(-1.3)
  })

  it('has nothing to say without a finite peak', () => {
    expect(headroomDb(Number.NEGATIVE_INFINITY)).toBeNull()
    expect(headroomDb(null)).toBeNull()
  })
})

// What the conversion will measure on the audio it keeps, read off the scan. The mono envelope
// of a stereo file averages the channels, so it would miss a one-sided peak: the lanes count.
describe('conversionLevels', () => {
  const file = { integratedLufs: -12, truePeakDb: -4 }

  it('takes the loudest sample of the louder channel', () => {
    const levels = conversionLevels(file, [
      [0.1, 0.2],
      [0.5, 0.3],
    ])
    expect(levels?.samplePeakDb).toBeCloseTo(-6.0206, 3)
    expect(levels?.truePeakDb).toBe(-4)
    expect(levels?.integratedLufs).toBe(-12)
  })

  // A loudness target needs no samples, so it is announced without waiting for them.
  it('knows everything but the sample peak while the scan is on its way', () => {
    expect(conversionLevels(file, undefined)).toEqual({ ...file, samplePeakDb: null })
  })

  // The true peak is never under the sample peak, so standing in for it announces a smaller
  // gain than the file will get, never a bigger one. The lanes are cut at full scale, so one
  // pinned there is no reading: a hot MP3 decodes over it.
  it.each([
    ['a failed scan', null],
    ['a digitally silent file', [[0], [0]]],
    [
      'a lane pinned at full scale',
      [
        [0.4, 1],
        [0.4, 0.9],
      ],
    ],
  ])('falls back to the true peak for %s', (_, lanes) => {
    expect(conversionLevels(file, lanes)).toEqual({ ...file, samplePeakDb: -4 })
  })

  // A needle drop cut from the head no longer holds the track down.
  it('measures only the part a trim keeps, with the true peak as far above it as before', () => {
    const levels = conversionLevels(file, [[0.9, 0.5, 0.25, 0.25]], { from: 0.25, to: 1 })
    expect(levels?.samplePeakDb).toBeCloseTo(20 * Math.log10(0.5), 5)
    expect(levels?.truePeakDb).toBeCloseTo(20 * Math.log10(0.5) + (-4 - 20 * Math.log10(0.9)), 5)
  })

  it('counts a bucket the cut keeps only part of', () => {
    const levels = conversionLevels(file, [[0.9, 0.5, 0.25, 0.25]], { from: 0.2, to: 0.3 })
    expect(levels?.samplePeakDb).toBeCloseTo(20 * Math.log10(0.9), 5)
    expect(levels?.truePeakDb).toBe(-4)
  })

  // The scan cuts the head at 0 dB while its true peak is +1.8, so the distance between the
  // two says nothing of the part kept.
  it('reads the kept part of a file whose only pinned peak is cut off', () => {
    const hot = { ...file, truePeakDb: 1.8 }
    const levels = conversionLevels(hot, [[1, 0.5]], { from: 0.5, to: 1 })
    expect(levels?.samplePeakDb).toBeCloseTo(-6.0206, 3)
    expect(levels?.truePeakDb).toBe(levels?.samplePeakDb)
  })

  // Announced first from the whole file, every figure would change once the scan lands.
  it('knows nothing of a trimmed track until the scan is in', () => {
    expect(conversionLevels(file, undefined, { from: 0.5, to: 1 })).toBeNull()
  })
})

describe('keptPart', () => {
  it('is the span between the cuts as fractions of the track', () => {
    expect(keptPart({ startSec: 2, endSec: 9 }, 10)).toEqual({ from: 0.2, to: 0.9 })
    expect(keptPart({ startSec: 2 }, 10)).toEqual({ from: 0.2, to: 1 })
  })

  it('is nothing to narrow without a cut', () => {
    expect(keptPart(undefined, 10)).toBeUndefined()
    expect(keptPart({}, 10)).toBeUndefined()
  })
})

// The help gives each limit with the decimal the figure shows, so a figure that reads as the
// limit has to be judged as the limit: 7.96 prints «8.0 dB», which the help calls good.
describe('grades follow the figure on screen', () => {
  it('judges a figure that prints as its limit like the limit', () => {
    expect(gradeCrest(7.96)).toBe('good')
    expect(gradeCrest(7.94)).toBe('bad')
    expect(gradeTruePeak(0.04)).toBe('warn')
    expect(gradeTruePeak(-0.96)).toBe('good')
    expect(gradeLufs(-16.04)).toBe('good')
    expect(gradeLufs(-7.96)).toBe('good')
    expect(gradeLra(2.96)).toBe('good')
    expect(gradeBalance(0.96)).toBe('warn')
    expect(gradeNoiseFloor(-44.96)).toBe('good')
  })

  it('judges the half just before a limit by the tenth it prints as', () => {
    expect(gradeNoiseFloor(-44.95)).toBe('good')
    expect(gradeNoiseFloor(-44.94)).toBe('warn')
    expect(gradeNoiseFloor(-29.95)).toBe('warn')
    expect(gradeNoiseFloor(-29.94)).toBe('bad')
    expect(gradeLufs(-16.05)).toBe('warn')
    expect(gradeLufs(-16.04)).toBe('good')
    expect(gradeLufs(-7.95)).toBe('good')
    expect(gradeLufs(-7.94)).toBe('warn')
    expect(gradeLufs(-20.05)).toBe('bad')
    expect(gradeLufs(-20.04)).toBe('warn')
    expect(gradeLufs(-5.95)).toBe('warn')
    expect(gradeLufs(-5.94)).toBe('bad')
    expect(gradeTruePeak(-0.95)).toBe('good')
    expect(gradeTruePeak(-0.94)).toBe('warn')
    expect(gradeTruePeak(0.05)).toBe('bad')
    expect(gradeLra(2.95)).toBe('good')
    expect(gradeLra(2.94)).toBe('bad')
    expect(gradeCrest(7.95)).toBe('good')
    expect(gradeBalance(0.95)).toBe('warn')
    expect(gradeBalance(0.94)).toBe('good')
    expect(gradeBalance(2.95)).toBe('bad')
    expect(gradeBalance(2.94)).toBe('warn')
  })

  it('rounds every hundredth to the tenth on screen', () => {
    for (let n = -9000; n <= 9000; n++) {
      const value = n / 100
      const shown = Number(formatDb(value, 'en'))
      if (roundDb(value) !== (shown || 0)) expect(roundDb(value), String(value)).toBe(shown || 0)
    }
    expect(roundDb(-Infinity)).toBe(-Infinity)
    expect(Object.is(roundDb(-0.04), 0)).toBe(true)
  })

  // The help says good is under 0.2 %, so what reads 0.2 % is not.
  it('judges a DC offset by the percentage it shows', () => {
    const shown = (offset: number) => formatPercent(offset, 'en')
    expect([shown(0.0015), gradeDcOffset(0.0015)]).toEqual(['0.2%', 'warn'])
    expect([shown(0.0014), gradeDcOffset(0.0014)]).toEqual(['0.1%', 'good'])
    expect([shown(0.0095), gradeDcOffset(0.0095)]).toEqual(['1.0%', 'bad'])
    expect([shown(0.0094), gradeDcOffset(0.0094)]).toEqual(['0.9%', 'warn'])
  })
})

describe('hasNoSignal', () => {
  it('is true only for a peak that was measured and is nothing', () => {
    expect(hasNoSignal({ truePeakDb: -Infinity })).toBe(true)
    // The disk cache is JSON, which writes -Infinity as null.
    expect(hasNoSignal({ truePeakDb: null as unknown as number })).toBe(true)
    expect(hasNoSignal({ truePeakDb: -83.4 })).toBe(false)
    expect(hasNoSignal(null)).toBe(false)
    expect(hasNoSignal(undefined)).toBe(false)
  })
})
