export const LONG_RISE_BARS = 16

const WORDS_PER_SECOND = 150
const BEATS_PER_BAR = 4
const MIN_BARS = 64
const MIN_BREAK_BARS = 8
const MAX_GAP_BARS = 4
const BASS_GONE = 0.7
const BASS_BACK = 0.85
const START_MAX = 0.35
const END_MIN = 0.75
const MIN_R2 = 0.7
const MAX_STEP = 0.3
const MAX_DROP = 0.25

const heightOf = (word: number): number => (word >> 2) & 31
const bassOf = (word: number): number => (word >> 13) & 7

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length

function barsOf(words: ArrayLike<number>, bpm: number): { H: number[]; L: number[] } {
  const perBar = (WORDS_PER_SECOND * 60 * BEATS_PER_BAR) / bpm
  const H: number[] = []
  const L: number[] = []
  if (perBar < 1) return { H, L }
  const counts = new Uint32Array(32)
  for (let i = 0; perBar * (i + 1) <= words.length; i++) {
    const from = Math.floor(perBar * i)
    const to = Math.floor(perBar * (i + 1))
    counts.fill(0)
    let bass = 0
    for (let k = from; k < to; k++) {
      counts[heightOf(words[k])]++
      bass += bassOf(words[k])
    }
    const target = Math.floor((to - from) * 0.9)
    let seen = 0
    let level = 0
    while (seen + counts[level] <= target) seen += counts[level++]
    H.push(level)
    L.push(bass / (to - from))
  }
  return { H, L }
}

function line(y: number[]): { start: number; end: number; r2: number } {
  const n = y.length
  const mx = (n - 1) / 2
  const my = mean(y)
  let sxx = 0
  let sxy = 0
  let ss = 0
  for (let x = 0; x < n; x++) {
    sxx += (x - mx) ** 2
    sxy += (x - mx) * (y[x] - my)
    ss += (y[x] - my) ** 2
  }
  const slope = sxy / sxx
  const start = my - slope * mx
  let res = 0
  for (let x = 0; x < n; x++) res += (y[x] - (start + slope * x)) ** 2
  return { start, end: start + slope * (n - 1), r2: ss ? 1 - res / ss : 0 }
}

// A real build-up is a continuous ramp. A jump to a plateau (or a ramp that never gets near the
// track's full height) is a different move: the line must start low, end high, fit well, and have
// neither a big single step nor a big sag along the way.
function isRamp(y: number[], full: number): boolean {
  const { start, end, r2 } = line(y)
  const rise = Math.max(...y.slice(-4)) - Math.min(...y.slice(0, 4))
  if (start > START_MAX * full || end < END_MIN * full || r2 < MIN_R2 || rise <= 0) return false
  let sag = 0
  let worstSag = 0
  for (let k = 0; k < y.length - 1; k++) {
    const step = y[k + 1] - y[k]
    if (step > MAX_STEP * rise) return false
    sag = Math.max(0, sag - step)
    worstSag = Math.max(worstSag, sag)
  }
  return worstSag <= MAX_DROP * rise
}

function bassless(L: number[], usual: number): [number, number][] {
  const runs: [number, number][] = []
  for (let k = 0; k < L.length; ) {
    if (L[k] >= BASS_GONE * usual) {
      k++
      continue
    }
    const from = k
    while (k < L.length && L[k] < BASS_GONE * usual) k++
    const last = runs[runs.length - 1]
    if (last && from - last[1] <= MAX_GAP_BARS) last[1] = k
    else runs.push([from, k])
  }
  return runs
}

export function riseBars(words: ArrayLike<number>, bpm: number): number {
  if (!Number.isFinite(bpm) || bpm <= 0) return 0
  const { H, L } = barsOf(words, bpm)
  const n = H.length
  if (n < MIN_BARS) return 0
  const full = median([...H].sort((a, b) => a - b).slice(n >> 1))
  const medianH = median(H)
  const usual = median(L.filter((_, i) => H[i] >= medianH))
  let best = 0
  for (const [i, j] of bassless(L, usual)) {
    if (j - i < MIN_BREAK_BARS || i < MIN_BREAK_BARS || j > n - MIN_BREAK_BARS) continue
    if (mean(L.slice(j, j + MIN_BREAK_BARS)) < BASS_BACK * usual) continue
    for (let s = i; s <= j - MIN_BREAK_BARS; s++) {
      const y: number[] = []
      for (let k = s; k < j; k++) y.push(median(H.slice(Math.max(0, k - 1), k + 2)))
      if (isRamp(y, full)) {
        best = Math.max(best, j - s)
        break
      }
    }
  }
  return best
}

export function riseFit(
  reference: number | null | undefined,
  candidate: number | null | undefined,
): number | null | undefined {
  if (reference == null || reference < LONG_RISE_BARS) return undefined
  if (candidate == null) return null
  if (candidate < LONG_RISE_BARS) return 0
  return Math.min(reference, candidate) / Math.max(reference, candidate)
}
