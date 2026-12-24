import { describe, expect, it } from 'vitest'
import { colorWaveWords } from './anlz'
import { anlzFile } from './anlzFixture'
import { colourWaves, monoWaves } from './anlzWaves'
import { encodePpth } from './anlzWrite'
import {
  addBass,
  addKick,
  anlzFixture,
  correlation,
  SPIKE_BPM,
  SPIKE_FIRST_S,
  sectionOf,
  spikeAudio,
} from './spikeAudioFixture'

// PWV3 reaches 0.99995, and a plain-peak curve 0.91, so 0.99 tells the right curve from a close one.
const PWV3_MIN_CORRELATION = 0.99
// rekordbox's preview filter is unknown (docs/anlz-secciones.md): no reasonable curve brought PWAV
// past 0.87, so the bar sits just under it and still catches a drawing that stops following the audio.
const PWAV_MIN_CORRELATION = 0.85
// PWV2 is 15 almost everywhere, so correlation says little; the mean height gap measures 0.72.
const PWV2_MAX_MEAN_GAP = 0.8
// Whiteness approximates an unknown rule: 91 % of PWV3 entries and 90 % of PWAV columns land within
// one step of rekordbox's, so these bars sit just under that.
const PWV3_MIN_WHITENESS_NEAR = 0.9
const PWAV_MIN_WHITENESS_NEAR = 0.88
// The MP3 and M4A analyses are the same audio after lossy coding, shifted by the codec's delay
// (2257 and 1024 samples, 7.7 and 3.5 entries), so only a whole-entry lag can be aligned: 0.937
// and 0.900 at their best lag. Correlation ignores scale, so the mean height checks the gain.
const LOSSY_MIN_CORRELATION = { mp3: 0.92, m4a: 0.88 }
const MAX_GAIN_DRIFT = 0.05
// The same signal rendered at 48 and 96 kHz reaches 0.9997 and 0.9996 against 44.1 kHz.
const RATE_MIN_CORRELATION = 0.99

const body = (section: Buffer) => section.subarray(section.readUInt32BE(4))
const heights = (b: Buffer) => Array.from(body(b), (v) => v & 0x1f)
const header = (section: Buffer) => section.subarray(0, section.readUInt32BE(4))
const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length

function nearWhiteness(mine: Buffer, theirs: Buffer): number {
  const a = body(mine)
  const b = body(theirs)
  let near = 0
  for (let i = 0; i < a.length; i++) if (Math.abs((a[i] >> 5) - (b[i] >> 5)) <= 1) near++
  return near / a.length
}

const ditherAt = (peak: number) =>
  Float32Array.from({ length: 44100 * 5 }, (_, i) => (((i * 7919) % 5) - 2) * (peak / 2))

function bestLag(
  mine: number[],
  theirs: number[],
): { r: number; mine: number[]; theirs: number[] } {
  let best = { r: -1, mine: [] as number[], theirs: [] as number[] }
  for (let lag = 0; lag <= 15; lag++) {
    const n = Math.min(mine.length, theirs.length - lag)
    const a = mine.slice(0, n)
    const b = theirs.slice(lag, lag + n)
    const r = correlation(a, b)
    if (r > best.r) best = { r, mine: a, theirs: b }
  }
  return best
}

describe('monoWaves', () => {
  it('writes as many entries as rekordbox for the same audio', () => {
    const w = monoWaves(spikeAudio(44100), 44100)
    expect(w.pwav.length).toBe(420)
    expect(w.pwv2.length).toBe(120)
    expect(w.pwv3.length).toBe(15939)
  })

  it('carries the headers rekordbox writes', () => {
    const w = monoWaves(spikeAudio(44100), 44100)
    const dat = anlzFixture('wav', 'DAT')
    const ext = anlzFixture('wav', 'EXT')
    expect(header(w.pwav)).toEqual(header(sectionOf(dat, 'PWAV')))
    expect(header(w.pwv2)).toEqual(header(sectionOf(dat, 'PWV2')))
    expect(header(w.pwv3)).toEqual(header(sectionOf(ext, 'PWV3')))
  })

  it('draws the envelope rekordbox draws', () => {
    const w = monoWaves(spikeAudio(44100), 44100)
    const theirs = (file: Buffer, tag: string) => heights(sectionOf(file, tag))
    expect(correlation(heights(w.pwv3), theirs(anlzFixture('wav', 'EXT'), 'PWV3'))).toBeGreaterThan(
      PWV3_MIN_CORRELATION,
    )
    expect(correlation(heights(w.pwav), theirs(anlzFixture('wav', 'DAT'), 'PWAV'))).toBeGreaterThan(
      PWAV_MIN_CORRELATION,
    )
  })

  it('colours the detail and the preview close to rekordbox', () => {
    const w = monoWaves(spikeAudio(44100), 44100)
    expect(nearWhiteness(w.pwv3, sectionOf(anlzFixture('wav', 'EXT'), 'PWV3'))).toBeGreaterThan(
      PWV3_MIN_WHITENESS_NEAR,
    )
    expect(nearWhiteness(w.pwav, sectionOf(anlzFixture('wav', 'DAT'), 'PWAV'))).toBeGreaterThan(
      PWAV_MIN_WHITENESS_NEAR,
    )
  })

  it.each(['mp3', 'm4a'] as const)(
    'draws the envelope and the height scale rekordbox drew from the %s of the same audio',
    (kind) => {
      const mine = heights(monoWaves(spikeAudio(44100), 44100).pwv3)
      const aligned = bestLag(mine, heights(sectionOf(anlzFixture(kind, 'EXT'), 'PWV3')))
      expect(aligned.r).toBeGreaterThan(LOSSY_MIN_CORRELATION[kind])
      expect(Math.abs(mean(aligned.theirs) / mean(aligned.mine) - 1)).toBeLessThan(MAX_GAIN_DRIFT)
    },
  )

  it.each([48000, 96000])(
    'draws the same wave at %i Hz as at 44.1 kHz, so the sample rate never changes the drawing',
    (rate) => {
      const pcm = spikeAudio(rate)
      const mine = heights(monoWaves(pcm, rate).pwv3)
      const reference = heights(monoWaves(spikeAudio(44100), 44100).pwv3)
      expect(mine.length).toBe(Math.ceil((pcm.length * 150) / rate))
      const n = Math.min(mine.length, reference.length)
      expect(correlation(mine.slice(0, n), reference.slice(0, n))).toBeGreaterThan(
        RATE_MIN_CORRELATION,
      )
    },
  )

  it('draws the tiny preview within its four bits and close to rekordbox', () => {
    const mine = Array.from(body(monoWaves(spikeAudio(44100), 44100).pwv2))
    const theirs = Array.from(body(sectionOf(anlzFixture('wav', 'DAT'), 'PWV2')))
    expect(mine.every((v) => v <= 0x0f)).toBe(true)
    const gap = mine.reduce((sum, v, i) => sum + Math.abs(v - theirs[i]), 0) / mine.length
    expect(gap).toBeLessThan(PWV2_MAX_MEAN_GAP)
  })

  // rekordbox takes every track to the top: in 2447 real analyses the tallest entry is 31.
  it('draws the detail of a quiet track as tall as the same track at full level', () => {
    const full = spikeAudio(44100)
    const quiet = monoWaves(
      full.map((x) => x / 4),
      44100,
    )
    expect(quiet.pwv3).toEqual(monoWaves(full, 44100).pwv3)
    expect(Math.max(...heights(quiet.pwv3))).toBe(31)
  })

  // Its previews keep the level: of a track 5 dB down rekordbox draws no column past 5 of 31.
  it('leaves the previews of a quiet track lower, as rekordbox does', () => {
    const full = monoWaves(spikeAudio(44100), 44100)
    const quiet = monoWaves(
      spikeAudio(44100).map((x) => x / 4),
      44100,
    )
    expect(mean(heights(quiet.pwav))).toBeLessThan(mean(heights(full.pwav)) / 3)
    expect(mean(heights(quiet.pwv2))).toBeLessThan(mean(heights(full.pwv2)) / 3)
  })

  it('keeps two bits of noise flat instead of stretching it into a wave', () => {
    const heard = monoWaves(ditherAt(0.01), 44100)
    expect(Math.max(...heights(heard.pwv3))).toBe(31)
    expect(heights(monoWaves(ditherAt(2 / 32768), 44100).pwv3).every((h) => h === 0)).toBe(true)
  })

  it.each([
    [0.008, 0, 0],
    [0.0083, 1, 31],
  ])(
    'draws the detail of a track peaking at %f only if the colour preview draws anything of it',
    (peak, preview, detail) => {
      const pcm = ditherAt(peak)
      expect(Math.max(...band(colourWaves(pcm, 44100).pwv4, 6, 0))).toBe(preview)
      expect(Math.max(...heights(monoWaves(pcm, 44100).pwv3))).toBe(detail)
    },
  )

  it('writes a flat wave for silence instead of failing, white as rekordbox draws it', () => {
    const w = monoWaves(new Float32Array(44100 * 5), 44100)
    expect(body(w.pwv3).every((v) => v === 0xe0)).toBe(true)
    expect(body(w.pwav).every((v) => v === 0xa2)).toBe(true)
    expect(body(w.pwv2).every((v) => v === 0x02)).toBe(true)
  })

  it('keeps the previews at their fixed width for a track shorter than their columns, so rekordbox can still draw them', () => {
    const w = monoWaves(new Float32Array(100).fill(0.5), 44100)
    expect(body(w.pwav).length).toBe(400)
    expect(body(w.pwv2).length).toBe(100)
    expect(body(w.pwv3).length).toBe(1)
  })

  it('writes valid empty sections for empty audio instead of throwing', () => {
    const w = monoWaves(new Float32Array(0), 44100)
    expect(w.pwv3.readUInt32BE(16)).toBe(0)
    expect(w.pwv3.length).toBe(24)
    expect(body(w.pwav).length).toBe(400)
    expect(body(w.pwv2).length).toBe(100)
  })
})

// PWV5's height is PWV3's rule and reaches 0.994; rekordbox's own PWV5 and PWV3 differ in 5 % of entries.
const PWV5_MIN_HEIGHT_CORRELATION = 0.99
// The colour rule is an approximation (docs/anlz-secciones.md): red, green and blue land within one
// step of rekordbox's in 97.7, 93.1 and 96.9 % of the entries.
const PWV5_MIN_COLOUR_NEAR = [0.97, 0.92, 0.96]
// Lows, mids and highs reach 0.994, 0.994 and 0.984.
const PWV7_MIN_CORRELATION = [0.99, 0.99, 0.98]
// 0.929, 0.990 and 0.928: the preview's smoothing is fitted, not known.
const PWV6_MIN_CORRELATION = [0.92, 0.99, 0.92]
// Byte by byte 0.994, 0.967, 0.996, 0.941, 0.938 and 0.961 (what each byte holds is in the document).
const PWV4_MIN_CORRELATION = [0.99, 0.96, 0.99, 0.93, 0.93, 0.95]
// After the codec's lag, the MP3 reaches 0.966 in PWV5 and 0.983, 0.987 and 0.969 per band; the
// M4A 0.902, and 0.962, 0.974 and 0.895, its AAC dulling the highs.
const LOSSY_COLOUR_MIN_CORRELATION = {
  mp3: { pwv5: 0.95, pwv7: [0.98, 0.98, 0.93] },
  m4a: { pwv5: 0.89, pwv7: [0.95, 0.96, 0.86] },
}
// Against the 44.1 kHz rendering the lowest is the highs' 0.998, the sampled 7 kHz tone's peaks.
const COLOUR_RATE_MIN_CORRELATION = 0.99
// The highs go by energy, which doubles in their height what the sampled peak differs: 6.6 %.
const MAX_HIGHS_RATE_DRIFT = 0.08
// The previews average whole columns, so the sampled tone's peaks wash out: PWV4 reaches 0.9996 or
// more, PWV6 0.998, its mids being no taller than 19 here, and every colour lands within one step
// of the 44.1 kHz one.
const RATE_PREVIEW_MIN_CORRELATION = { pwv4: 0.999, pwv6: 0.997 }
const RATE_MIN_COLOUR_NEAR = 0.999
// 103, 227 and 500 against rekordbox's 101, 227 and 500.
const PWVC_MAX_DRIFT = 0.05
const PWVC_LIMITS = [
  [80, 300],
  [80, 300],
  [80, 500],
]

const words = (b: Buffer) =>
  Array.from({ length: body(b).length / 2 }, (_, i) => body(b).readUInt16BE(i * 2))
const wordHeights = (b: Buffer) => words(b).map((w) => (w >> 2) & 0x1f)
const wordColour = (b: Buffer, channel: number) =>
  words(b).map((w) => (w >> (13 - channel * 3)) & 7)
const band = (b: Buffer, width: number, k: number) =>
  Array.from({ length: body(b).length / width }, (_, i) => body(b)[i * width + k])
const pwvc = (b: Buffer) => [0, 1, 2].map((k) => b.readUInt16BE(14 + k * 2))

// The fixture's header with the fields that follow the audio's length set to what it implies.
function expectHeaders(w: ReturnType<typeof colourWaves>, entries: number): void {
  const ext = anlzFixture('wav', 'EXT')
  const twoEx = anlzFixture('wav', '2EX')
  const expected = (theirs: Buffer, mine: Buffer, count?: number) => {
    const h = Buffer.from(header(theirs))
    h.writeUInt32BE(mine.length, 8)
    if (count !== undefined) h.writeUInt32BE(count, 16)
    return h
  }
  expect(header(w.pwv5)).toEqual(expected(sectionOf(ext, 'PWV5'), w.pwv5, entries))
  expect(header(w.pwv7)).toEqual(expected(sectionOf(twoEx, 'PWV7'), w.pwv7, entries))
  expect(header(w.pwv4)).toEqual(expected(sectionOf(ext, 'PWV4'), w.pwv4))
  expect(header(w.pwv6)).toEqual(expected(sectionOf(twoEx, 'PWV6'), w.pwv6))
  expect(header(w.pwvc)).toEqual(header(sectionOf(twoEx, 'PWVC')))
  expect(w.pwv5.length).toBe(24 + entries * 2)
  expect(w.pwv7.length).toBe(24 + entries * 3)
}

let spikeColour: ReturnType<typeof colourWaves> | undefined
const spike = () => {
  spikeColour ??= colourWaves(spikeAudio(44100), 44100)
  return spikeColour
}

// Two bars of the spike's kick, bass and chord. Its hat is noise drawn sample by sample, a different
// sound at each rate, so a decaying tone stands in for it, 7 kHz unless the rate cannot carry it.
function rateAudio(sampleRate: number, hatHz = 7000): Float32Array {
  const beat = 60 / SPIKE_BPM
  const out = new Float32Array(Math.ceil((SPIKE_FIRST_S + 9 * beat) * sampleRate))
  for (let b = 0; b < 8; b++) {
    const at = Math.round((SPIKE_FIRST_S + b * beat) * sampleRate)
    const off = at + Math.round((beat / 2) * sampleRate)
    addKick(out, at, sampleRate)
    addBass(out, off, sampleRate)
    for (let i = 0; i < sampleRate * 0.05; i++)
      out[off + i] +=
        0.15 * Math.sin((2 * Math.PI * hatHz * i) / sampleRate) * Math.exp((-i / sampleRate) * 90)
    for (let i = 0; i < beat * sampleRate; i++) {
      const t = (at + i) / sampleRate
      out[at + i] +=
        0.05 *
        (Math.sin(2 * Math.PI * 220 * t) +
          Math.sin(2 * Math.PI * 261.63 * t) +
          Math.sin(2 * Math.PI * 329.63 * t))
    }
  }
  return out
}

const rated = new Map<number, ReturnType<typeof colourWaves>>()
const atRate = (rate: number) => {
  if (!rated.has(rate)) rated.set(rate, colourWaves(rateAudio(rate), rate))
  return rated.get(rate) as ReturnType<typeof colourWaves>
}

describe('colourWaves', () => {
  it('writes as many entries and columns as rekordbox for the same audio', () => {
    const w = spike()
    expect(w.pwv4.length).toBe(7224)
    expect(w.pwv5.length).toBe(31854)
    expect(w.pwv6.length).toBe(3620)
    expect(w.pwv7.length).toBe(47769)
    expect(w.pwvc.length).toBe(20)
  })

  it('carries the headers rekordbox writes', () => {
    const w = spike()
    const ext = anlzFixture('wav', 'EXT')
    const twoEx = anlzFixture('wav', '2EX')
    expect(header(w.pwv4)).toEqual(header(sectionOf(ext, 'PWV4')))
    expect(header(w.pwv5)).toEqual(header(sectionOf(ext, 'PWV5')))
    expect(header(w.pwv6)).toEqual(header(sectionOf(twoEx, 'PWV6')))
    expect(header(w.pwv7)).toEqual(header(sectionOf(twoEx, 'PWV7')))
    expect(header(w.pwvc)).toEqual(header(sectionOf(twoEx, 'PWVC')))
  })

  it('draws the colour detail of a quiet track as tall as the same track at full level', () => {
    const quiet = colourWaves(
      spikeAudio(44100).map((x) => x / 4),
      44100,
    )
    expect(wordHeights(quiet.pwv5)).toEqual(wordHeights(spike().pwv5))
    const noise = colourWaves(ditherAt(2 / 32768), 44100)
    expect(wordHeights(noise.pwv5).every((h) => h === 0)).toBe(true)
  })

  it('gives each band of the three-band detail the gain rekordbox gave it, and says so in PWVC', () => {
    const theirs = pwvc(sectionOf(anlzFixture('wav', '2EX'), 'PWVC'))
    pwvc(spike().pwvc).forEach((v, k) => {
      expect(Math.abs(v / theirs[k] - 1)).toBeLessThan(PWVC_MAX_DRIFT)
    })
    const quiet = colourWaves(
      spikeAudio(44100).map((x) => x / 2),
      44100,
    )
    expect(Math.abs(pwvc(quiet.pwvc)[0] / pwvc(spike().pwvc)[0] / 2 - 1)).toBeLessThan(0.01)
    expect(
      Math.abs(mean(band(quiet.pwv7, 3, 0)) / mean(band(spike().pwv7, 3, 0)) - 1),
    ).toBeLessThan(0.01)
  })

  // Past its limit (3 times in the lows and mids, 5 in the highs) a band stays as low as it sounds.
  it('stops raising a band at the limits rekordbox keeps, so a faint band is not drawn as a loud one', () => {
    const faint = colourWaves(
      spikeAudio(44100).map((x) => x / 16),
      44100,
    )
    expect(pwvc(faint.pwvc)).toEqual(PWVC_LIMITS.map(([, top]) => top))
    expect(Math.max(...band(faint.pwv7, 3, 0))).toBeLessThan(32)
    expect(mean(band(faint.pwv6, 3, 0))).toBeLessThan(mean(band(spike().pwv6, 3, 0)) / 3)
  })

  it('evens the bands of the preview and stacks its tallest column to the top, as rekordbox does', () => {
    // A pulse in each band, apart in time and none past PWVC's limits.
    const pulses = [
      [0.4, 80, 0],
      [0.3, 550, 0.15],
      [0.3, 5000, 0.3],
    ]
    const w = colourWaves(
      Float32Array.from({ length: 44100 * 8 }, (_, i) => {
        const t = i / 44100
        return pulses.reduce(
          (sum, [level, hz, at]) =>
            sum + level * Math.sin(2 * Math.PI * hz * t) * Math.exp(-6 * ((t + 1 - at) % 0.5)),
          0,
        )
      }),
      44100,
    )
    const [low, mid, high] = [0, 1, 2].map((k) => band(w.pwv6, 3, k))
    const stacked = low.map((v, c) => v + mid[c] + high[c])
    expect(Math.abs(mean(low) / mean(mid) - 1)).toBeLessThan(0.02)
    expect(Math.abs(mean(low) / mean(high) - 1)).toBeLessThan(0.02)
    expect(Math.max(...stacked)).toBeGreaterThanOrEqual(124)
    expect(Math.max(...stacked)).toBeLessThanOrEqual(127)
    const theirs = sectionOf(anlzFixture('wav', '2EX'), 'PWV6')
    for (const k of [0, 1])
      expect(Math.abs(mean(band(spike().pwv6, 3, k)) / mean(band(theirs, 3, k)) - 1)).toBeLessThan(
        MAX_GAIN_DRIFT,
      )
  })

  it('takes a band of short peaks to the top and no further, so its hits are not cut flat', () => {
    const hits = colourWaves(
      Float32Array.from({ length: 44100 * 8 }, (_, i) => {
        const t = i / 44100
        return 0.5 * Math.sin(2 * Math.PI * 80 * t) * Math.exp(-60 * (t % 1))
      }),
      44100,
    )
    const lows = band(hits.pwv7, 3, 0)
    expect(Math.max(...lows)).toBeGreaterThanOrEqual(125)
    expect(lows.filter((v) => v === 127).length).toBeLessThanOrEqual(8)
  })

  // Its bytes are on a scale of their own, apart from the bands of the other two waves.
  it('keeps the mids of the colour preview up to 2.5 kHz', () => {
    const mids = (hz: number) => {
      const pcm = Float32Array.from(
        { length: 44100 },
        (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / 44100),
      )
      return mean(band(colourWaves(pcm, 44100).pwv4, 6, 4))
    }
    expect(mids(2000) / mids(800)).toBeGreaterThan(0.7)
  })

  it('draws the highs by their energy, so a hat twice as strong stands four times taller', () => {
    const tone = (level: number) =>
      Float32Array.from(
        { length: 44100 },
        (_, i) => level * Math.sin((2 * Math.PI * 5000 * i) / 44100),
      )
    const raw = (level: number) => {
      const w = colourWaves(tone(level), 44100)
      return (mean(band(w.pwv7, 3, 2)) * 100) / pwvc(w.pwvc)[2]
    }
    const ratio = raw(0.2) / raw(0.1)
    expect(ratio).toBeGreaterThan(3.6)
    expect(ratio).toBeLessThan(4.4)
    expect(raw(1) / raw(0.5)).toBeLessThan(2.5)
  })

  it('reads back through the reader the cue editor uses', () => {
    const w = spike()
    const ext = anlzFile(encodePpth('x.wav'), w.pwv5)
    expect(colorWaveWords(ext)).toHaveLength(15915)
  })

  it('draws the colour detail as tall as rekordbox and in its colours', () => {
    const mine = spike().pwv5
    const theirs = sectionOf(anlzFixture('wav', 'EXT'), 'PWV5')
    expect(correlation(wordHeights(mine), wordHeights(theirs))).toBeGreaterThan(
      PWV5_MIN_HEIGHT_CORRELATION,
    )
    PWV5_MIN_COLOUR_NEAR.forEach((min, channel) => {
      const a = wordColour(mine, channel)
      const b = wordColour(theirs, channel)
      const near = a.filter((v, i) => Math.abs(v - b[i]) <= 1).length / a.length
      expect(near).toBeGreaterThan(min)
    })
  })

  it('draws the lows, mids and highs of the three-band detail where rekordbox does', () => {
    const theirs = sectionOf(anlzFixture('wav', '2EX'), 'PWV7')
    PWV7_MIN_CORRELATION.forEach((min, k) => {
      expect(correlation(band(spike().pwv7, 3, k), band(theirs, 3, k))).toBeGreaterThan(min)
    })
  })

  it('draws the three-band preview close to rekordbox', () => {
    const theirs = sectionOf(anlzFixture('wav', '2EX'), 'PWV6')
    PWV6_MIN_CORRELATION.forEach((min, k) => {
      expect(correlation(band(spike().pwv6, 3, k), band(theirs, 3, k))).toBeGreaterThan(min)
    })
  })

  it('fills every byte of the colour preview the way rekordbox fills it', () => {
    const theirs = sectionOf(anlzFixture('wav', 'EXT'), 'PWV4')
    PWV4_MIN_CORRELATION.forEach((min, k) => {
      expect(correlation(band(spike().pwv4, 6, k), band(theirs, 6, k))).toBeGreaterThan(min)
    })
  })

  it.each(['mp3', 'm4a'] as const)(
    'draws the colour and three-band detail rekordbox drew from the %s of the same audio, at its scale',
    (kind) => {
      const gates = LOSSY_COLOUR_MIN_CORRELATION[kind]
      const pairs: [number[], number[], number][] = [
        [
          wordHeights(spike().pwv5),
          wordHeights(sectionOf(anlzFixture(kind, 'EXT'), 'PWV5')),
          gates.pwv5,
        ],
        ...gates.pwv7.map((min, k): [number[], number[], number] => [
          band(spike().pwv7, 3, k),
          band(sectionOf(anlzFixture(kind, '2EX'), 'PWV7'), 3, k),
          min,
        ]),
      ]
      for (const [mine, theirs, min] of pairs) {
        const aligned = bestLag(mine, theirs)
        expect(aligned.r).toBeGreaterThan(min)
        expect(Math.abs(mean(aligned.theirs) / mean(aligned.mine) - 1)).toBeLessThan(MAX_GAIN_DRIFT)
      }
    },
  )

  it.each([48000, 96000])(
    'draws the same colour and three-band detail at %i Hz as at 44.1 kHz',
    (rate) => {
      const mine = atRate(rate)
      const reference = atRate(44100)
      const samples = rateAudio(rate).length
      const entries = Math.ceil((samples * 150) / rate)
      expect(body(mine.pwv5).length / 2).toBe(entries)
      expect(mine.pwv7.readUInt32BE(16)).toBe(entries)
      expect(body(mine.pwv7).length / 3).toBe(entries)
      const series = (w: ReturnType<typeof colourWaves>) => [
        wordHeights(w.pwv5),
        band(w.pwv7, 3, 0),
        band(w.pwv7, 3, 1),
        band(w.pwv7, 3, 2),
      ]
      const theirs = series(reference)
      series(mine).forEach((a, k) => {
        const n = Math.min(a.length, theirs[k].length)
        const x = a.slice(0, n)
        const y = theirs[k].slice(0, n)
        expect(correlation(x, y)).toBeGreaterThan(COLOUR_RATE_MIN_CORRELATION)
        expect(Math.abs(mean(x) / mean(y) - 1)).toBeLessThan(
          k === 3 ? MAX_HIGHS_RATE_DRIFT : MAX_GAIN_DRIFT,
        )
      })
      const previews: [Buffer, Buffer, number][] = [
        ...[0, 1, 2].map((k): [Buffer, Buffer, number] => [mine.pwv6, reference.pwv6, k]),
        ...[0, 1, 2, 3, 4, 5].map((k): [Buffer, Buffer, number] => [mine.pwv4, reference.pwv4, k]),
      ]
      for (const [a, b, k] of previews) {
        const section = a === mine.pwv4 ? 'pwv4' : 'pwv6'
        const width = section === 'pwv4' ? 6 : 3
        const x = band(a, width, k)
        const y = band(b, width, k)
        expect(correlation(x, y)).toBeGreaterThan(RATE_PREVIEW_MIN_CORRELATION[section])
        expect(Math.abs(mean(x) / mean(y) - 1)).toBeLessThan(MAX_GAIN_DRIFT)
      }
      const n = Math.min(body(mine.pwv5).length, body(reference.pwv5).length) / 2
      for (let channel = 0; channel < 3; channel++) {
        const x = wordColour(mine.pwv5, channel).slice(0, n)
        const y = wordColour(reference.pwv5, channel).slice(0, n)
        const near = x.filter((v, i) => Math.abs(v - y[i]) <= 1).length / n
        expect(near).toBeGreaterThan(RATE_MIN_COLOUR_NEAR)
      }
    },
  )

  it.each([8000, 11025])(
    'draws every band at %i Hz, where the 5 kHz edge sits near or above Nyquist, instead of a wave pinned at the top',
    (rate) => {
      const pcm = rateAudio(rate, 0.45 * rate)
      const entries = Math.ceil((pcm.length * 150) / rate)
      const mono = monoWaves(pcm, rate)
      const w = colourWaves(pcm, rate)
      expect(body(mono.pwv3).length).toBe(entries)
      expect(body(w.pwv5).length).toBe(entries * 2)
      expect(body(w.pwv7).length).toBe(entries * 3)
      expect(Math.max(...heights(mono.pwv3))).toBeGreaterThan(0)
      expect(Math.max(...heights(mono.pwav))).toBeGreaterThan(2)
      expect(Math.max(...wordHeights(w.pwv5))).toBeGreaterThan(0)
      for (let k = 0; k < 3; k++) {
        expect(Math.max(...band(w.pwv7, 3, k))).toBeGreaterThan(0)
        expect(Math.max(...band(w.pwv6, 3, k))).toBeGreaterThan(0)
      }
      for (let k = 0; k < 6; k++) expect(Math.max(...band(w.pwv4, 6, k))).toBeGreaterThan(0)
      const beat = 60 / SPIKE_BPM
      const highs = band(w.pwv7, 3, 2)
      for (let b = 0; b < 8; b++)
        expect(highs[Math.floor((SPIKE_FIRST_S + (b + 0.5) * beat) * 150) + 1]).toBeGreaterThan(0)
      const tail = (xs: number[]) => xs.slice(Math.floor(xs.length * 0.95))
      expect(tail(highs).every((v) => v === 0)).toBe(true)
      expect(tail(band(w.pwv6, 3, 2)).every((v) => v === 0)).toBe(true)
      expect(tail(band(w.pwv4, 6, 5)).every((v) => v === 0)).toBe(true)
    },
  )

  it("writes each ruling's draw gain within the limits rekordbox keeps", () => {
    pwvc(spike().pwvc).forEach((v, k) => {
      expect(v).toBeGreaterThanOrEqual(PWVC_LIMITS[k][0])
      expect(v).toBeLessThanOrEqual(PWVC_LIMITS[k][1])
    })
  })

  it('writes silence with the bytes rekordbox writes over the silent start of the track', () => {
    const w = colourWaves(new Float32Array(44100 * 5), 44100)
    const ext = anlzFixture('wav', 'EXT')
    const twoEx = anlzFixture('wav', '2EX')
    const first = (section: Buffer, width: number) => body(section).subarray(0, width)
    const every = (section: Buffer, width: number, value: Buffer) => {
      const b = body(section)
      for (let i = 0; i < b.length; i += width) expect(b.subarray(i, i + width)).toEqual(value)
    }
    every(w.pwv5, 2, first(sectionOf(ext, 'PWV5'), 2))
    every(w.pwv4, 6, first(sectionOf(ext, 'PWV4'), 6))
    every(w.pwv7, 3, first(sectionOf(twoEx, 'PWV7'), 3))
    every(w.pwv6, 3, first(sectionOf(twoEx, 'PWV6'), 3))
    expect(pwvc(w.pwvc)).toEqual(PWVC_LIMITS.map(([, top]) => top))
  })

  it('keeps the previews at their 1200 columns for a track shorter than one entry, so rekordbox can still draw them', () => {
    const w = colourWaves(new Float32Array(100).fill(0.5), 44100)
    expectHeaders(w, 1)
    expect(body(w.pwv5).length).toBe(2)
    expect(body(w.pwv7).length).toBe(3)
    expect(body(w.pwv4).length).toBe(7200)
    expect(body(w.pwv6).length).toBe(3600)
    // Column c holds samples floor(c × n / 1200) up to floor((c + 1) × n / 1200), so with 100
    // samples most hold none: those read as silence, never as a value divided by nothing.
    const empty = Array.from({ length: 1200 }, (_, c) => c).filter(
      (c) => Math.floor((c * 100) / 1200) === Math.floor(((c + 1) * 100) / 1200),
    )
    expect(empty).toHaveLength(1100)
    for (const c of empty) {
      expect(body(w.pwv4).subarray(c * 6, c * 6 + 6)).toEqual(Buffer.alloc(6))
      expect(body(w.pwv6).subarray(c * 3, c * 3 + 3)).toEqual(Buffer.alloc(3))
    }
  })

  it('writes valid empty sections for empty audio instead of throwing', () => {
    const w = colourWaves(new Float32Array(0), 44100)
    expectHeaders(w, 0)
    expect(body(w.pwv5).length).toBe(0)
    expect(body(w.pwv7).length).toBe(0)
    expect(body(w.pwv4).equals(Buffer.alloc(7200))).toBe(true)
    expect(body(w.pwv6).equals(Buffer.alloc(3600))).toBe(true)
    expect(w.pwvc.length).toBe(20)
    expect(pwvc(w.pwvc)).toEqual(PWVC_LIMITS.map(([, top]) => top))
  })

  it('saturates clipped audio instead of wrapping a field into a smaller value or its neighbour', () => {
    const quiet = atRate(44100)
    const loud = colourWaves(
      rateAudio(44100).map((x) => x * 4),
      44100,
    )
    const loudWords = words(loud.pwv5)
    const quietWords = words(quiet.pwv5)
    expect(loudWords.map((w) => w >> 7)).toEqual(quietWords.map((w) => w >> 7))
    expect(
      loudWords.every((w, i) => (w & 3) === 0 && ((w >> 2) & 31) >= ((quietWords[i] >> 2) & 31)),
    ).toBe(true)
    expect(Math.max(...wordHeights(loud.pwv5))).toBe(31)
    const louder = (section: 'pwv4' | 'pwv6' | 'pwv7', skip = -1) => {
      const a = body(loud[section])
      const b = body(quiet[section])
      const width = section === 'pwv4' ? 6 : 3
      for (let i = 0; i < a.length; i++)
        if (i % width !== skip) expect(a[i]).toBeGreaterThanOrEqual(b[i])
    }
    louder('pwv7')
    louder('pwv6')
    louder('pwv4', 1)
    const loudComplement = band(loud.pwv4, 6, 1)
    const quietDrawn = band(quiet.pwv4, 6, 0)
    band(quiet.pwv4, 6, 1).forEach((v, c) => {
      if (quietDrawn[c] > 0) expect(loudComplement[c]).toBeLessThanOrEqual(v)
    })
    // Steady lows get rekordbox's smallest gain, 0.8, so clipped ones stand at 0.8 × 127.
    expect(Math.max(...band(loud.pwv7, 3, 0))).toBe(101)
    pwvc(loud.pwvc).forEach((v, k) => {
      expect(v).toBeGreaterThanOrEqual(PWVC_LIMITS[k][0])
      expect(v).toBeLessThanOrEqual(PWVC_LIMITS[k][1])
    })
  })
})
