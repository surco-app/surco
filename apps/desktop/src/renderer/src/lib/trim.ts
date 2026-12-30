import type { SilentEnds, TrimRange } from '../../../shared/types'

// The gate's floor, generous compared to a digital-silence gate (-90 dB): a
// vinyl track's lead-in is surface noise, not zeros, and the suggestion must see
// through it. Real clean floors measure -73..-87 dB, all safely below it.
const GATE_MIN_DB = -60
// The gate's ceiling: quiet musical builds measure -35..-26 dB on real intros,
// and whatever the lead-in noise, the gate must never climb into them.
const GATE_MAX_DB = -40
// How far the gate clears the measured floor: hiss peak flutter spans 2-3 dB on
// real rips, so the margin keeps the noise's own peaks under the gate.
const GATE_MARGIN_DB = 12
// The envelope's quietest percentile, past a couple of glitch buckets. The
// estimator errs low on odd material, which fails safe: the gate falls back
// toward GATE_MIN_DB and the suggestion behaves exactly as it always did.
const FLOOR_PERCENTILE = 0.01

// The per-track gate, measured off the same envelope the detection reads: a
// lead-in of -50 dB hiss (a real user report) sits ABOVE a fixed -60 dB gate and
// used to read as music, leaving the cut loose. Anchored to the track's own
// floor, the gate clears that hiss on noisy rips and stays at -60 on clean ones.
export function trimThresholdDb(peaks: number[]): number {
  const nonzero = peaks.filter((peak) => peak > 0).sort((a, b) => a - b)
  if (nonzero.length === 0) return GATE_MIN_DB
  const floorDb = 20 * Math.log10(nonzero[Math.floor(nonzero.length * FLOOR_PERCENTILE)])
  return Math.min(GATE_MAX_DB, Math.max(GATE_MIN_DB, floorDb + GATE_MARGIN_DB))
}
// Backed off from the first/last audible bucket so the cut never bites a fade-in.
// Small: at 8192 buckets a bucket covers tens of milliseconds, and a fatter pad
// used to leave a visible gap between the suggested cut and the wave at deep zoom.
const PAD_SEC = 0.1
// Below this a suggestion shaves fractions of a second — noise, not help.
const MIN_TRIM_SEC = 0.5

// Where the music actually starts and ends: the edges of the first/last bucket
// above the threshold, unpadded. What the trim handles snap to while dragging —
// the spot the user is aiming for when they say "cut at the wave". Undefined for
// an empty or all-silent decode.
export function detectOnsets(
  wave: {
    peaks: number[]
    durationSec: number
  },
  thresholdDb = trimThresholdDb(wave.peaks),
): { startSec: number; endSec: number } | undefined {
  const { peaks, durationSec } = wave
  if (peaks.length === 0 || durationSec <= 0) return undefined
  const threshold = 10 ** (thresholdDb / 20)
  const first = peaks.findIndex((p) => p > threshold)
  if (first === -1) return undefined
  const last = peaks.findLastIndex((p) => p > threshold)
  const bucketSec = durationSec / peaks.length
  return { startSec: first * bucketSec, endSec: (last + 1) * bucketSec }
}

export interface GatedWave {
  wave: { peaks: number[]; durationSec: number }
  gateDb: number
}

// Where the music starts and ends in two copies of one master, read at one gate: each file's
// own gate sits on its own floor (the tail of a fade in one, dither padding in the other), and
// on a slow fade-out two gates a few dB apart end the music seconds apart. The higher of the
// two is clear of both floors.
export function pairOnsets(
  a: GatedWave,
  b: GatedWave,
): [ReturnType<typeof detectOnsets>, ReturnType<typeof detectOnsets>] {
  const gateDb = Math.max(a.gateDb, b.gateDb)
  return [detectOnsets(a.wave, gateDb), detectOnsets(b.wave, gateDb)]
}

// Sharpens a coarse onset with a finely-bucketed window decoded around it (the
// deep zoom's re-decode): the same threshold, but against buckets hundreds of
// times narrower, so the drag magnet lands ON the wave instead of up to one
// coarse bucket away — the gap the eye catches at deep zoom. Undefined when the
// window holds no audible bucket (the coarse estimate stands).
export function refineOnset(
  peaks: number[],
  windowStartSec: number,
  windowDurSec: number,
  side: 'start' | 'end',
  // The track's gate, not the window's: a refine window is mostly the noise the
  // coarse pass already cut, and measuring a floor off it would move the line.
  thresholdDb: number,
): number | undefined {
  if (peaks.length === 0 || windowDurSec <= 0) return undefined
  const threshold = 10 ** (thresholdDb / 20)
  const bucketSec = windowDurSec / peaks.length
  if (side === 'start') {
    const first = peaks.findIndex((p) => p > threshold)
    return first === -1 ? undefined : windowStartSec + first * bucketSec
  }
  const last = peaks.findLastIndex((p) => p > threshold)
  return last === -1 ? undefined : windowStartSec + (last + 1) * bucketSec
}

// Suggests a trim from the player's decoded envelope: the onsets above, padded
// outward. Runs instantly in the renderer — no extra ffmpeg pass — because the
// suggestion only seeds the handles; the exact cut is whatever seconds the user
// confirms. Undefined means "nothing worth suggesting": a well-cut track, or an
// all-silent decode where there is no music to keep.
export function detectTrim(wave: { peaks: number[]; durationSec: number }): TrimRange | undefined {
  const onsets = detectOnsets(wave)
  if (!onsets) return undefined
  const { durationSec } = wave
  const startSec = Math.max(0, onsets.startSec - PAD_SEC)
  const endSec = Math.min(durationSec, onsets.endSec + PAD_SEC)
  const trim: TrimRange = {}
  if (startSec >= MIN_TRIM_SEC) trim.startSec = Number(startSec.toFixed(2))
  if (durationSec - endSec >= MIN_TRIM_SEC) trim.endSec = Number(endSec.toFixed(2))
  return trim.startSec === undefined && trim.endSec === undefined ? undefined : trim
}

// How long the suggested cut is at each end, for a row to say before the track is opened.
export function silentEnds(wave: { peaks: number[]; durationSec: number }): SilentEnds | undefined {
  const trim = detectTrim(wave)
  if (!trim) return undefined
  return {
    ...(trim.startSec !== undefined && { start: trim.startSec }),
    ...(trim.endSec !== undefined && { end: wave.durationSec - trim.endSec }),
  }
}
