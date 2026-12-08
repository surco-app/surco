// 150 entries per second of the decoded timeline, the last one partial: 4 679 010 samples at
// 44.1 kHz give the fixture's 15 915, and the MP3's 4 681 728 its 15 925 (docs/anlz-secciones.md).
const ENTRIES_PER_SECOND = 150
const PWAV_COLUMNS = 400
const PWV2_COLUMNS = 100
const TOP_HEIGHT = 31
const PWV2_TOP_HEIGHT = 15
const TOP_WHITENESS = 7

// Measured on rekordbox 7's analysis of the spike WAV (fixtures/anlz/wav): the detail height
// is the entry's peak squared, and floor(36.48 × peak²) gives 15 912 of its 15 915 entries.
const DETAIL_GAIN = 36.48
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

class HighPass {
  private readonly b0: number
  private readonly b1: number
  private readonly a1: number
  private readonly a2: number
  private x1 = 0
  private x2 = 0
  private y1 = 0
  private y2 = 0

  constructor(cutoff: number, sampleRate: number) {
    const w = (2 * Math.PI * cutoff) / sampleRate
    const alpha = Math.sin(w) / Math.SQRT2
    const cos = Math.cos(w)
    const a0 = 1 + alpha
    this.b0 = (1 + cos) / 2 / a0
    this.b1 = -(1 + cos) / a0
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

const entryEnd = (entry: number, sampleRate: number): number =>
  Math.floor(((entry + 1) * sampleRate) / ENTRIES_PER_SECOND)

const detailHeight = (peak: number): number =>
  Math.min(TOP_HEIGHT, Math.floor(DETAIL_GAIN * peak * peak))

const previewHeight = (peak: number, top: number): number =>
  Math.min(top, PREVIEW_FLOOR + Math.floor(PREVIEW_GAIN * peak * peak))

export function monoWaves(
  pcm: Float32Array,
  sampleRate: number,
): { pwav: Buffer; pwv2: Buffer; pwv3: Buffer } {
  const n = pcm.length
  const entries = entryCount(n, sampleRate)
  const detail = Buffer.alloc(entries)
  const pwav = Buffer.alloc(PWAV_COLUMNS)
  const pwv2 = Buffer.alloc(PWV2_COLUMNS)
  const previewFirst = new HighPass(PREVIEW_HIGH_PASS_HZ, sampleRate)
  const previewSecond = new HighPass(PREVIEW_HIGH_PASS_HZ, sampleRate)
  const bright = new HighPass(WHITENESS_HIGH_PASS_HZ, sampleRate)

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
    detail[entry] = (whiteness(energy, high, SILENT_DETAIL_WHITENESS) << 5) | detailHeight(peak)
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
