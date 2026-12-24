import { cueWaveWord, entryEnd } from './cueWaveWords'

// 150 entries per second of the decoded timeline, the last one partial: 4 679 010 samples at
// 44.1 kHz give the fixture's 15 915, and the MP3's 4 681 728 its 15 925 (docs/anlz-secciones.md).
const ENTRIES_PER_SECOND = 150
const PWAV_COLUMNS = 400
const PWV2_COLUMNS = 100
const TOP_HEIGHT = 31
const PWV2_TOP_HEIGHT = 15
const TOP_WHITENESS = 7

// The detail height is the entry's peak squared over the track's own, so every track reaches the
// top: floor(31.4875 × (peak ÷ track's peak)²) gives 99.9 % of the entries rekordbox wrote for
// tracks from 0 to -5.4 dB, and the spike WAV's (fixtures/anlz/wav).
const DETAIL_GAIN = 31.4875
// rekordbox's preview filter is unknown. Its previews keep the kick's attack and drop its low
// tail, which a 4th-order high-pass at 140 Hz approximates best among the curves tried
// (correlation 0.87 with the fixture's PWAV). Even silent columns are drawn at height 2.
const PREVIEW_HIGH_PASS_HZ = 140
const PREVIEW_GAIN = 64
const PREVIEW_FLOOR = 2
// Whiteness follows how much of the window's energy lies above ~260 Hz: a bare kick is 0, the
// break's A minor chord 5. The rule is an approximation (about 6 in 10 entries exact, 9 in 10
// within one step). rekordbox draws silence white, 7 in the detail and 5 in the preview.
const WHITENESS_HIGH_PASS_HZ = 260
const SILENT_DETAIL_WHITENESS = 7
const SILENT_PREVIEW_WHITENESS = 5

// rekordbox's colour and three-band rules are unknown; every constant below is fitted against its
// analysis of the spike WAV, and docs/anlz-secciones.md gives what each one reaches.
// PWV5 colours an entry from the 7 entries around it, 4 back and 2 ahead (2058 samples at
// 44.1 kHz): rekordbox reddens the two entries before a kick, keeps the colour 4 entries after the
// audio stops, and draws white only when that whole window is silent. Each channel is its band's energy over the
// length of the three energies as a vector, floored to 3 bits.
const COLOUR_LOW_HZ = 200
const COLOUR_HIGH_HZ = 2000
const COLOUR_ENTRIES_BEFORE = 4
const COLOUR_ENTRIES_AFTER = 2
const TOP_COLOUR = 7
const SILENT_COLOUR = 7
// PWV7 and PWV6 hear the same three bands: the break's chord at 220 Hz shows in rekordbox's lows
// as well as its mids, so the two bands overlap.
const BAND_LOW_HZ = 300
const BAND_MID_FROM_HZ = 250
const BAND_MID_TO_HZ = 1200
const BAND_HIGH_FROM_HZ = 2800
const BAND_HIGH_TO_HZ = 9600
// PWV7 is each band's peak with an instant attack and an exponential release, 127 at full scale
// whatever the track's level, times the band's own gain, which PWVC keeps.
const BAND_RELEASE_MS = [170, 78, 43]
const TOP_BAND = 127
// PWV6 averages each band over its column after smoothing it (one pole, 60, 60 and 20 ms), which
// is why rekordbox draws a kick's tail column taller than its attack.
const PREVIEW_BAND_SMOOTHING_MS = [60, 60, 20]
const COLOUR_PREVIEW_COLUMNS = 1200
// Every PWV6 band has the same mean, and its tallest column, the three bands stacked, is 127.
const PREVIEW_STACK = 127
// A band's gain takes its peak to the top, or stops where its preview's mean would pass these
// (fitted): a steady band is held lower than one of short peaks. 2420 real analyses keep PWVC
// within these limits.
const PREVIEW_BAND_CEILING = [6.04e-3, 5.2e-3, 2.89e-3]
const BAND_GAIN_LIMITS = [
  [0.8, 3],
  [0.8, 3],
  [0.8, 5],
]
// PWV4's six bytes per column: the column's peak, 255 minus its low band's peak (0 when the
// column draws nothing), the low band's peak, the peak below 120 Hz, and the mids' and highs' RMS.
const PWV4_PEAK_GAIN = 123.1
// rekordbox stretches even two bits of noise to the top. Surco does not: under this peak PWV4, on
// its fixed scale, draws nothing, and the noise stays flat at the gain a full-scale track has.
const AUDIBLE_PEAK = 1 / PWV4_PEAK_GAIN
const PWV4_LOW_GAIN = 133.1
const PWV4_LOW_COMPLEMENT_GAIN = 128.2
const PWV4_MID_TO_HZ = 2500
const PWV4_HIGH_HZ = 5000
const PWV4_SUB_HZ = 120
const PWV4_SUB_GAIN = 152
const PWV4_MID_GAIN = 255.5
const PWV4_HIGH_GAIN = 623.7
const TOP_BYTE = 255

// These biquads are only stable below Nyquist: at 8 kHz the 5 kHz high band ran away and pinned
// every entry at the top. Holding an edge at 0.45 × the rate changes nothing from 21.4 kHz up.
const MAX_CUTOFF_SHARE = 0.45

class Biquad {
  private readonly b0: number
  private readonly b1: number
  private readonly a1: number
  private readonly a2: number
  private x1 = 0
  private x2 = 0
  private y1 = 0
  private y2 = 0

  constructor(kind: 'low' | 'high', cutoff: number, sampleRate: number) {
    const w = (2 * Math.PI * Math.min(cutoff, MAX_CUTOFF_SHARE * sampleRate)) / sampleRate
    const alpha = Math.sin(w) / Math.SQRT2
    const cos = Math.cos(w)
    const a0 = 1 + alpha
    const sign = kind === 'high' ? 1 : -1
    const k = (1 + sign * cos) / a0
    this.b0 = k / 2
    this.b1 = -sign * k
    this.a1 = (-2 * cos) / a0
    this.a2 = (1 - alpha) / a0
  }

  step(x: number): number {
    const y = this.b0 * (x + this.x2) + this.b1 * this.x1 - this.a1 * this.y1 - this.a2 * this.y2
    this.x2 = this.x1
    this.x1 = x
    this.y2 = this.y1
    this.y1 = y
    return y
  }
}

function section(tag: string, headerRest: number[], body: Buffer): Buffer {
  const header = 12 + headerRest.length * 4
  const out = Buffer.alloc(header + body.length)
  out.write(tag, 0, 'latin1')
  out.writeUInt32BE(header, 4)
  out.writeUInt32BE(out.length, 8)
  headerRest.forEach((v, i) => {
    out.writeUInt32BE(v, 12 + i * 4)
  })
  body.copy(out, header)
  return out
}

const whiteness = (energy: number, high: number, silent: number): number =>
  energy > 0
    ? Math.min(TOP_WHITENESS, Math.floor(TOP_WHITENESS * Math.sqrt(high / energy)))
    : silent

const entryCount = (samples: number, sampleRate: number): number =>
  Math.ceil((samples * ENTRIES_PER_SECOND) / sampleRate)

const trackPeak = (pcm: Float32Array): number => {
  let peak = 0
  for (const x of pcm) peak = Math.max(peak, Math.abs(x))
  return peak
}

const detailHeight = (peak: number, top: number): number =>
  Math.min(TOP_HEIGHT, Math.floor(DETAIL_GAIN * (peak / (top < AUDIBLE_PEAK ? 1 : top)) ** 2))

const previewHeight = (peak: number, top: number): number =>
  Math.min(top, PREVIEW_FLOOR + Math.floor(PREVIEW_GAIN * peak * peak))

export function monoWaves(
  pcm: Float32Array,
  sampleRate: number,
): { pwav: Buffer; pwv2: Buffer; pwv3: Buffer } {
  const n = pcm.length
  const top = trackPeak(pcm)
  const entries = entryCount(n, sampleRate)
  const detail = Buffer.alloc(entries)
  const pwav = Buffer.alloc(PWAV_COLUMNS)
  const pwv2 = Buffer.alloc(PWV2_COLUMNS)
  const previewFirst = new Biquad('high', PREVIEW_HIGH_PASS_HZ, sampleRate)
  const previewSecond = new Biquad('high', PREVIEW_HIGH_PASS_HZ, sampleRate)
  const bright = new Biquad('high', WHITENESS_HIGH_PASS_HZ, sampleRate)

  let entry = 0
  let entryClose = entryEnd(0, sampleRate)
  let peak = 0
  let energy = 0
  let high = 0
  let column = -1
  let columnEnd = 0
  let columnPeak = 0
  let columnEnergy = 0
  let columnHigh = 0
  let small = -1
  let smallEnd = 0
  let smallPeak = 0

  const closeEntry = () => {
    detail[entry] =
      (whiteness(energy, high, SILENT_DETAIL_WHITENESS) << 5) | detailHeight(peak, top)
    peak = 0
    energy = 0
    high = 0
  }
  const closeColumn = () => {
    pwav[column] =
      (whiteness(columnEnergy, columnHigh, SILENT_PREVIEW_WHITENESS) << 5) |
      previewHeight(columnPeak, TOP_HEIGHT)
    columnPeak = 0
    columnEnergy = 0
    columnHigh = 0
  }

  for (let i = 0; i < n; i++) {
    while (i >= entryClose) {
      closeEntry()
      entry++
      entryClose = entryEnd(entry, sampleRate)
    }
    while (i >= columnEnd) {
      if (column >= 0) closeColumn()
      column++
      columnEnd = Math.floor(((column + 1) * n) / PWAV_COLUMNS)
    }
    while (i >= smallEnd) {
      if (small >= 0) pwv2[small] = previewHeight(smallPeak, PWV2_TOP_HEIGHT)
      smallPeak = 0
      small++
      smallEnd = Math.floor(((small + 1) * n) / PWV2_COLUMNS)
    }
    const x = pcm[i]
    const a = x < 0 ? -x : x
    if (a > peak) peak = a
    energy += x * x
    const h = bright.step(x)
    high += h * h
    const p = previewSecond.step(previewFirst.step(x))
    const pa = p < 0 ? -p : p
    if (pa > columnPeak) columnPeak = pa
    if (pa > smallPeak) smallPeak = pa
    columnEnergy += x * x
    columnHigh += h * h
  }
  if (n === 0) {
    pwav.fill((SILENT_PREVIEW_WHITENESS << 5) | PREVIEW_FLOOR)
    pwv2.fill(PREVIEW_FLOOR)
  } else {
    closeEntry()
    closeColumn()
    pwv2[small] = previewHeight(smallPeak, PWV2_TOP_HEIGHT)
  }

  return {
    pwav: section('PWAV', [PWAV_COLUMNS, 0x10000], pwav),
    pwv2: section('PWV2', [PWV2_COLUMNS, 0x10000], pwv2),
    pwv3: section('PWV3', [1, entries, ENTRIES_PER_SECOND << 16], detail),
  }
}

const filtered = (chain: Biquad[], x: number): number => {
  let y = x
  for (const f of chain) y = f.step(y)
  return y
}

const threeBands = (
  sampleRate: number,
  low: number,
  midFrom: number,
  midTo: number,
  high: number,
  highTo?: number,
) => [
  [new Biquad('low', low, sampleRate)],
  [new Biquad('high', midFrom, sampleRate), new Biquad('low', midTo, sampleRate)],
  [
    new Biquad('high', high, sampleRate),
    ...(highTo ? [new Biquad('low', highTo, sampleRate)] : []),
  ],
]

// 127 at full scale. The highs go by their energy and bend before the top.
const bandHeight = (k: number, level: number): number =>
  k === 2 ? TOP_BAND * Math.tanh(2 * level * level) : Math.min(TOP_BAND, TOP_BAND * level)

// The gain of each band of PWV7, which PWVC keeps, and of PWV6, off the preview's columns and the
// tallest each band gets.
function bandGains(preview: Float64Array[], tallest: number[]) {
  const means = preview.map((band) => band.reduce((sum, v) => sum + v, 0) / band.length)
  let stack = 0
  for (let c = 0; c < COLOUR_PREVIEW_COLUMNS; c++)
    stack = Math.max(
      stack,
      preview.reduce((sum, band, k) => (means[k] > 0 ? sum + band[c] / means[k] : sum), 0),
    )
  return means.map((mean, k) => {
    const [bottom, top] = BAND_GAIN_LIMITS[k]
    if (mean === 0) return { detail: top, preview: 0 }
    const even = PREVIEW_STACK / stack / mean
    const ceiling = PREVIEW_BAND_CEILING[k] * even
    const held = Math.min(top, Math.max(bottom, ceiling))
    return {
      detail: Math.min(held, TOP_BAND / tallest[k]),
      preview: (even * held) / ceiling,
    }
  })
}

export function colourWaves(
  pcm: Float32Array,
  sampleRate: number,
): { pwv4: Buffer; pwv5: Buffer; pwv6: Buffer; pwv7: Buffer; pwvc: Buffer } {
  const n = pcm.length
  const top = trackPeak(pcm)
  const entries = entryCount(n, sampleRate)
  const columns = COLOUR_PREVIEW_COLUMNS
  const perEntry = () => new Float64Array(entries)
  const perColumn = () => new Float64Array(columns)
  const peak = perEntry()
  const energy = perEntry()
  const colourEnergy = [perEntry(), perEntry(), perEntry()]
  const level = [perEntry(), perEntry(), perEntry()]
  const columnPeak = perColumn()
  const columnLow = perColumn()
  const columnSub = perColumn()
  const columnMid = perColumn()
  const columnHigh = perColumn()
  const columnSmooth = [perColumn(), perColumn(), perColumn()]
  const columnLength = perColumn()
  const colourBands = threeBands(
    sampleRate,
    COLOUR_LOW_HZ,
    COLOUR_LOW_HZ,
    COLOUR_HIGH_HZ,
    COLOUR_HIGH_HZ,
  )
  const bands = threeBands(
    sampleRate,
    BAND_LOW_HZ,
    BAND_MID_FROM_HZ,
    BAND_MID_TO_HZ,
    BAND_HIGH_FROM_HZ,
    BAND_HIGH_TO_HZ,
  )
  const columnMidBand = [
    new Biquad('high', BAND_MID_FROM_HZ, sampleRate),
    new Biquad('low', PWV4_MID_TO_HZ, sampleRate),
  ]
  const columnHighBand = new Biquad('high', PWV4_HIGH_HZ, sampleRate)
  const sub = new Biquad('low', PWV4_SUB_HZ, sampleRate)
  const release = BAND_RELEASE_MS.map((ms) => Math.exp(-1000 / (ms * sampleRate)))
  const smoothing = PREVIEW_BAND_SMOOTHING_MS.map((ms) => 1 - Math.exp(-1000 / (ms * sampleRate)))
  const envelope = [0, 0, 0]
  const smooth = [0, 0, 0]
  const band = [0, 0, 0]

  let entry = 0
  let entryClose = entryEnd(0, sampleRate)
  let column = 0
  let columnEnd = Math.floor(n / columns)
  for (let i = 0; i < n; i++) {
    while (i >= entryClose) {
      entry++
      entryClose = entryEnd(entry, sampleRate)
    }
    while (i >= columnEnd) {
      column++
      columnEnd = Math.floor(((column + 1) * n) / columns)
    }
    const x = pcm[i]
    const a = x < 0 ? -x : x
    if (a > peak[entry]) peak[entry] = a
    if (a > columnPeak[column]) columnPeak[column] = a
    energy[entry] += x * x
    for (let k = 0; k < 3; k++) {
      const c = filtered(colourBands[k], x)
      colourEnergy[k][entry] += c * c
      band[k] = filtered(bands[k], x)
      const b = band[k] < 0 ? -band[k] : band[k]
      envelope[k] = b > envelope[k] ? b : envelope[k] * release[k]
      if (envelope[k] > level[k][entry]) level[k][entry] = envelope[k]
      smooth[k] += (b - smooth[k]) * smoothing[k]
      columnSmooth[k][column] += smooth[k]
    }
    const low = Math.abs(band[0])
    if (low > columnLow[column]) columnLow[column] = low
    const s = Math.abs(sub.step(x))
    if (s > columnSub[column]) columnSub[column] = s
    columnMid[column] += filtered(columnMidBand, x) ** 2
    columnHigh[column] += columnHighBand.step(x) ** 2
    columnLength[column]++
  }

  for (let c = 0; c < columns; c++)
    if (columnLength[c] > 0) for (const s of columnSmooth) s[c] /= columnLength[c]
  const gains = bandGains(
    columnSmooth,
    level.map((band, k) =>
      bandHeight(
        k,
        band.reduce((a, b) => Math.max(a, b), 0),
      ),
    ),
  )

  const pwv5 = Buffer.alloc(entries * 2)
  const pwv7 = Buffer.alloc(entries * 3)
  for (let e = 0; e < entries; e++) {
    let heard = 0
    const sums = [0, 0, 0]
    const last = Math.min(entries - 1, e + COLOUR_ENTRIES_AFTER)
    for (let w = Math.max(0, e - COLOUR_ENTRIES_BEFORE); w <= last; w++) {
      heard += energy[w]
      for (let k = 0; k < 3; k++) sums[k] += colourEnergy[k][w]
    }
    const length = Math.hypot(...sums)
    const [r, g, b] =
      heard > 0
        ? sums.map((v) => Math.floor((TOP_COLOUR * v) / length))
        : [SILENT_COLOUR, SILENT_COLOUR, SILENT_COLOUR]
    pwv5.writeUInt16BE(cueWaveWord(r, g, b, detailHeight(peak[e], top)), e * 2)
    for (let k = 0; k < 3; k++)
      pwv7[e * 3 + k] = Math.min(TOP_BAND, Math.floor(gains[k].detail * bandHeight(k, level[k][e])))
  }

  const pwv6 = Buffer.alloc(columns * 3)
  const pwv4 = Buffer.alloc(columns * 6)
  const byte = (gain: number, v: number) => Math.min(TOP_BYTE, Math.floor(gain * v))
  for (let c = 0; c < columns; c++) {
    const length = columnLength[c]
    for (let k = 0; k < 3; k++) pwv6[c * 3 + k] = byte(gains[k].preview, columnSmooth[k][c])
    const drawn = byte(PWV4_PEAK_GAIN, columnPeak[c])
    pwv4[c * 6] = drawn
    pwv4[c * 6 + 1] =
      drawn > 0 ? Math.max(0, TOP_BYTE - Math.floor(PWV4_LOW_COMPLEMENT_GAIN * columnLow[c])) : 0
    pwv4[c * 6 + 2] = byte(PWV4_LOW_GAIN, columnLow[c])
    pwv4[c * 6 + 3] = byte(PWV4_SUB_GAIN, columnSub[c])
    pwv4[c * 6 + 4] = length === 0 ? 0 : byte(PWV4_MID_GAIN, Math.sqrt(columnMid[c] / length))
    pwv4[c * 6 + 5] = length === 0 ? 0 : byte(PWV4_HIGH_GAIN, Math.sqrt(columnHigh[c] / length))
  }

  const pwvc = Buffer.alloc(20)
  pwvc.write('PWVC', 0, 'latin1')
  pwvc.writeUInt32BE(14, 4)
  pwvc.writeUInt32BE(pwvc.length, 8)
  for (let k = 0; k < 3; k++) pwvc.writeUInt16BE(Math.round(100 * gains[k].detail), 14 + k * 2)

  return {
    pwv4: section('PWV4', [6, columns, 0], pwv4),
    pwv5: section('PWV5', [2, entries, 0x00960305], pwv5),
    pwv6: section('PWV6', [3, columns], pwv6),
    pwv7: section('PWV7', [3, entries, ENTRIES_PER_SECOND << 16], pwv7),
    pwvc,
  }
}
