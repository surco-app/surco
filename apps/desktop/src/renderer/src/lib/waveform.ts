import type { NormalizeConfig } from '../../../shared/types'
import { clampLoudnessTargets } from './quality'

// Tokyo Night's dark red, for a caller that hands no clipColor of its own.
const CLIP_COLOR = 'rgba(247, 118, 142, 0.95)'

// The RMS core drawn over the peak outline, in the same hue but fully opaque: the
// peak layer is the translucent envelope, this solid inner body is what Audacity's
// darker fill gives — the contrast that lets a transient stand out of sustained
// material instead of both melting into one flat block. Derived per-draw from the
// bar colour so before/after/preview each keep their own hue.
function rmsColor(base: string): string {
  // The strips' colours arrive as rgba(r, g, b, a); swap the alpha for a solid
  // core. A non-rgba colour (unexpected) falls back to the base unchanged.
  const m = base.match(/^rgba?\(([^)]+)\)$/)
  if (!m) return base
  const [r, g, b] = m[1].split(',')
  return `rgba(${r},${g},${b}, 1)`
}

// How far past the ceiling a bucket must reach before it counts as an over. The
// deep zoom draws its window from a 4 kHz mono decode (see main/waveform.ts), and that
// resampling overshoots the source's own peaks by up to ~0.24 dB — measured against a
// tone mastered to exactly -1.0 dBFS. Without this margin a track limited right to the
// ceiling, which is what a limiter is *for*, reported itself as "Peaks over -1.0 dB".
// Sized just past the measured slop: a real over clears it easily.
const CLIP_TOLERANCE_DB = 0.3

// Peaks are absolute (1.0 = 0 dBFS, see main/waveform.ts), so a dB ceiling converts
// straight to a linear amplitude. Strictly above, and past the decode's own ripple: a
// normalized output sitting at its ceiling is compliant, not clipping.
function clipsOver(amp: number, clipDb: number): boolean {
  return amp > 10 ** ((clipDb + CLIP_TOLERANCE_DB) / 20)
}

// How many peak buckets poke over the ceiling — the legend's cue to show (and the
// tests' way to assert) the red marks drawWaveform paints.
export function clippedCount(peaks: number[], clipDb: number): number {
  return peaks.filter((p) => clipsOver(p, clipDb)).length
}

// The normalization preview: the envelope after the mode's linear gain, plus the dB
// line its limiter would hold (drawWaveform's limitDb clamps and marks the bars that
// hit it). The gain comes from the measurements in both modes, never from the envelope: it
// averages the channels, so it tops out under the peak the conversion works from. Null when
// there is nothing honest to predict.
export function previewPeaks(
  peaks: number[],
  cfg: NormalizeConfig,
  measured: { integratedLufs: number | null; samplePeakDb: number | null } | null | undefined,
): { peaks: number[]; limitDb: number; gainDb: number } | null {
  if (cfg.mode === 'peak') {
    const samplePeakDb = measured?.samplePeakDb
    if (samplePeakDb == null || !Number.isFinite(samplePeakDb)) return null
    const gainDb = cfg.peakDb - samplePeakDb
    const gain = 10 ** (gainDb / 20)
    // The red line is digital clipping, not the target: scaling the loudest sample
    // TO the target means nothing ever exceeds the target by construction. Against
    // 0 dBFS the marks appear exactly when a past-full-scale target would clip.
    return { peaks: peaks.map((p) => p * gain), limitDb: 0, gainDb }
  }
  if (cfg.mode === 'loudness') {
    const integratedLufs = measured?.integratedLufs
    if (integratedLufs == null || !Number.isFinite(integratedLufs)) return null
    const { targetLufs, ceilingDb } = clampLoudnessTargets(cfg)
    const gainDb = targetLufs - integratedLufs
    const gain = 10 ** (gainDb / 20)
    return { peaks: peaks.map((p) => p * gain), limitDb: ceilingDb, gainDb }
  }
  return null
}

// Where a pixel falls between two bucket centres, for a strip with fewer buckets than
// pixels: the bucket nearest to it, and the value of any per-bucket array right there.
function betweenBuckets(
  pos: number,
  count: number,
): { nearest: number; of: (values: number[]) => number } {
  const i0 = Math.max(0, Math.min(count - 1, Math.floor(pos)))
  const i1 = Math.min(count - 1, i0 + 1)
  const t = Math.min(1, Math.max(0, pos - i0))
  return {
    nearest: t < 0.5 ? i0 : i1,
    of: (values) => values[i0] * (1 - t) + values[i1] * t,
  }
}

// Draws the mirrored peak-bar strip onto the canvas's own raster (scaled by CSS to
// the container). Shared by the player's scrubbable strip and the editor's
// before/after comparison so the two render the same envelope identically.
// `clear: false` lets the comparison's overlaid view stack a second envelope on
// top of the first instead of wiping it. With `clipDb`, bars poking over that dB
// ceiling paint red — where a limiter will act. With `limitDb` (the preview), bars
// are also CLAMPED at that line, so the strip shows the limited outcome while the
// red still says "the limiter acted here". With `clipped` (and no dB line), red
// follows the decoder's per-bucket true-clipping flags instead — the envelope can't
// tell a pinned sample from loud mastering, only the native-rate scan can. `marks:
// false` keeps the clamp but paints everything the base color — the legend's
// toggle switches the red off without un-limiting the drawn outcome. `limitMarks:
// 'tip'` reddens only the ends of the clamped bars instead of striking the lane, so
// the preview keeps its wave readable when the limiter holds most of it. `lane` confines
// the mirrored wave to one horizontal slice of the canvas — the split L/R view is
// two calls stacking Audacity-style lanes on the one raster.
export function drawWaveform(
  canvas: HTMLCanvasElement,
  peaks: number[],
  opts: {
    color?: string
    clipColor?: string
    clear?: boolean
    clipDb?: number
    clipped?: boolean[]
    lane?: { index: number; count: number }
    limitDb?: number
    limitMarks?: 'line' | 'tip'
    marks?: boolean
    // The per-bucket RMS body (same grid as peaks). Present, the strip draws
    // Audacity-style two layers: the translucent peak outline plus this solid
    // inner core, the contrast that makes transients read. Absent (the skeleton,
    // the mono preview envelope), the single peak layer draws as before.
    rms?: number[]
    // Draw only this slice of the peak array (0..1 fractions of it), stretched
    // across the full canvas — the deep zoom's viewport canvas renders the
    // visible window this way instead of rastering the whole zoomed strip.
    window?: { from: number; to: number }
  } = {},
): void {
  const ctx = canvas.getContext('2d')
  // jsdom (tests) has no 2D context; the strips assert their geometry via the DOM.
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height
  if (opts.clear !== false) ctx.clearRect(0, 0, w, h)
  const laneH = opts.lane ? h / opts.lane.count : h
  const mid = (opts.lane ? laneH * opts.lane.index : 0) + laneH / 2
  const baseColor = opts.color ?? 'rgba(122, 162, 247, 0.8)'
  const coreColor = rmsColor(baseColor)
  const clipColor = opts.clipColor ?? CLIP_COLOR
  const rms = opts.rms
  const limitLin = opts.limitDb !== undefined ? 10 ** (opts.limitDb / 20) : null
  const from = (opts.window?.from ?? 0) * peaks.length
  const to = (opts.window?.to ?? 1) * peaks.length
  const span = to - from
  if (span <= 0) return
  const barW = w / span
  const halfH = laneH / 2 - 2
  // By default ('line') clip marks paint as full-height vertical lines struck over the
  // wave, not as a recoloured bar: a red bar barely taller than its blue neighbours hides in a
  // hot passage, while a line crossing the whole lane reads from across the room —
  // Audacity's red cursor lines. Collected during the wave pass, drawn on top after.
  const clips: ClipMark[] = []
  const tips = opts.limitMarks === 'tip' && limitLin !== null
  const mark = (x: number, amp: number, raw: number): void => {
    clips.push({ x, amp, over: limitLin === null ? 0 : Math.max(0, raw - limitLin) })
  }
  const isOver = (i: number): boolean =>
    opts.marks !== false &&
    (limitLin !== null
      ? peaks[i] > limitLin
      : opts.clipDb !== undefined
        ? clipsOver(peaks[i], opts.clipDb)
        : opts.clipped?.[i] === true)
  // Upsampling (fewer buckets than pixels — a deep zoom outrunning its data):
  // one rectangle per bucket reads as a wall of fat blocks, so draw per-pixel
  // columns linearly interpolated between bucket centres instead — a soft
  // envelope the eye reads as "coarse", not broken.
  if (barW > 2) {
    for (let x = 0; x < w; x++) {
      const pos = from + ((x + 0.5) / w) * span - 0.5
      const at = betweenBuckets(pos, peaks.length)
      const raw = at.of(peaks)
      const amp = limitLin !== null ? Math.min(raw, limitLin) : raw
      const bar = Math.max(amp * halfH, 0.5)
      ctx.fillStyle = baseColor
      ctx.fillRect(x, mid - bar, 1, bar * 2)
      if (rms) {
        const core = Math.min(at.of(rms), amp) * halfH
        if (core > 0.5) {
          ctx.fillStyle = coreColor
          ctx.fillRect(x, mid - core, 1, core * 2)
        }
      }
      // A tip belongs to a clamped column, and between two buckets only this one knows
      // whether it was; the full-height strike keeps following the nearest bucket.
      if (tips ? opts.marks !== false && amp < raw : isOver(at.nearest)) mark(x, amp, raw)
    }
    strikeClips(ctx, clips, mid, halfH, 1, clipColor, tips)
    return
  }
  // More buckets than pixels — the overview at any normal width, where 8192 buckets
  // land on a ~1200 px raster. Drawing one sub-pixel bar per bucket painted each pixel
  // ~7 times over (32k canvas ops for a strip the player draws twice), so reduce to one
  // column per pixel first: peak by max, so no transient is lost — the whole reason the
  // envelope is max-abs — and the RMS body by quadratic mean, which is what an RMS over
  // the merged span actually is. Two passes, one fillStyle each, instead of two per bar.
  if (barW < 1) {
    const first = Math.max(0, Math.floor(from))
    const last = Math.min(peaks.length, Math.ceil(to))
    const cols = Math.max(1, Math.ceil((last - first) * barW))
    const colPeak = new Float64Array(cols)
    const colRms = new Float64Array(cols)
    const colCount = new Float64Array(cols)
    const colClip = new Uint8Array(cols)
    const colRaw = new Float64Array(cols)
    for (let i = first; i < last; i++) {
      const col = Math.min(cols - 1, Math.floor((i - from) * barW))
      const amp = limitLin !== null ? Math.min(peaks[i], limitLin) : peaks[i]
      if (amp > colPeak[col]) colPeak[col] = amp
      if (rms) {
        const r = Math.min(rms[i], amp)
        colRms[col] += r * r
        colCount[col]++
      }
      if (isOver(i)) colClip[col] = 1
      if (peaks[i] > colRaw[col]) colRaw[col] = peaks[i]
    }
    ctx.fillStyle = baseColor
    for (let col = 0; col < cols; col++) {
      const bar = Math.max(colPeak[col] * halfH, 0.5)
      ctx.fillRect(col, mid - bar, 1, bar * 2)
    }
    if (rms) {
      ctx.fillStyle = coreColor
      for (let col = 0; col < cols; col++) {
        if (colCount[col] === 0) continue
        const core = Math.min(Math.sqrt(colRms[col] / colCount[col]), colPeak[col]) * halfH
        if (core > 0.5) ctx.fillRect(col, mid - core, 1, core * 2)
      }
    }
    for (let col = 0; col < cols; col++) if (colClip[col]) mark(col, colPeak[col], colRaw[col])
    strikeClips(ctx, clips, mid, halfH, 1, clipColor, tips)
    return
  }
  // Each bar takes whole pixels up to where the next one starts: with a gap between them, or
  // edges halfway into a pixel, a wave of bars this thin comes out pale.
  for (let i = Math.max(0, Math.floor(from)); i < Math.min(peaks.length, Math.ceil(to)); i++) {
    const x = Math.floor((i - from) * barW)
    const bw = Math.floor((i + 1 - from) * barW) - x
    const amp = limitLin !== null ? Math.min(peaks[i], limitLin) : peaks[i]
    const bar = Math.max(amp * halfH, 0.5)
    ctx.fillStyle = baseColor
    ctx.fillRect(x, mid - bar, bw, bar * 2)
    if (rms) {
      const core = Math.min(rms[i], amp) * halfH
      if (core > 0.5) {
        ctx.fillStyle = coreColor
        ctx.fillRect(x, mid - core, bw, core * 2)
      }
    }
    if (isOver(i)) mark(x, amp, peaks[i])
  }
  strikeClips(ctx, clips, mid, halfH, Math.max(1, Math.floor(barW)), clipColor, tips)
}

interface ClipMark {
  x: number
  // The height of the bar as drawn, and how far past the limiter's line it would have gone.
  amp: number
  over: number
}

// The clip lines struck over the drawn wave: one full-lane-height red line per
// flagged bucket, coalescing adjacent flags so a run of clipped buckets paints one
// solid band instead of a moiré of hairlines. Width tracks the bar so a zoomed-in
// clip stays a visible mark, not a sub-pixel sliver. With `tips`, each mark is instead
// the two outer ends of its clamped bar, longer the more the limiter holds back.
function strikeClips(
  ctx: CanvasRenderingContext2D,
  marks: ClipMark[],
  mid: number,
  halfH: number,
  barW: number,
  color: string,
  tips: boolean,
): void {
  if (marks.length === 0) return
  ctx.fillStyle = color
  const top = mid - halfH - 2
  const height = (halfH + 2) * 2
  const lineW = Math.max(barW, 1)
  for (const { x, amp, over } of marks) {
    if (!tips) {
      ctx.fillRect(x, top, lineW, height)
      continue
    }
    const bar = amp * halfH
    // The approved mockup's tip, 2 px plus 0.6 of the excess up to 12 px on its 52 px
    // half-height, kept as fractions of the lane so it scales with the raster.
    const tip = Math.min(bar, halfH * Math.min(0.23, 0.04 + over * 0.6))
    ctx.fillRect(x, mid - bar, lineW, tip)
    ctx.fillRect(x, mid + bar - tip, lineW, tip)
  }
}

// The envelope as a 1 px line along both edges, so one wave can be read over another
// without covering it. Same geometry as drawWaveform, one point per pixel column: the
// column's max, or once a bucket passes two pixels the same interpolation, so it stays on
// the wave under it when zoomed in. It never clears: it is drawn on top.
export function drawOutline(canvas: HTMLCanvasElement, peaks: number[], color: string): void {
  const ctx = canvas.getContext('2d')
  if (!ctx || peaks.length === 0) return
  const w = canvas.width
  const mid = canvas.height / 2
  const halfH = mid - 2
  const columns = Array.from({ length: w }, (_, x) => {
    if (peaks.length < w / 2) {
      const pos = ((x + 0.5) / w) * peaks.length - 0.5
      return betweenBuckets(pos, peaks.length).of(peaks)
    }
    const first = Math.floor((x * peaks.length) / w)
    const last = Math.max(first + 1, Math.floor(((x + 1) * peaks.length) / w))
    let max = 0
    for (let i = first; i < last; i++) if (peaks[i] > max) max = peaks[i]
    return max
  })
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  for (const side of [-1, 1]) {
    ctx.beginPath()
    columns.forEach((amp, x) => {
      const y = mid + side * amp * halfH
      if (x === 0) ctx.moveTo(x + 0.5, y)
      else ctx.lineTo(x + 0.5, y)
    })
    ctx.stroke()
  }
}

// A synthetic amplitude envelope for the decode placeholder. Real music swells and
// dips, so a row of equal bars (the old repeating gradient) read as fake. We blend a
// slow macro envelope (track dynamics) with a per-bar jitter (transient detail), both
// seeded by index so the shape is deterministic — it never reflows while it pulses,
// and tests can assert it. Kept in 0.08..1 so every bar stays visible on the strip.
export function skeletonPeaks(count: number): number[] {
  const peaks: number[] = []
  for (let i = 0; i < count; i++) {
    const t = i / count
    const macro = 0.55 + 0.3 * Math.sin(t * Math.PI * 3 + 0.6) + 0.12 * Math.sin(t * Math.PI * 11)
    const seeded = Math.sin(i * 12.9898) * 43758.5453
    const jitter = seeded - Math.floor(seeded)
    peaks.push(Math.min(1, Math.max(0.08, macro * (0.55 + 0.5 * jitter))))
  }
  return peaks
}
