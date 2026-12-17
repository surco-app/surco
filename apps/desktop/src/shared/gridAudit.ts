import { nearestBeatMs } from './cueGrid'
import { settleHalves } from './halfBeat'

export interface GridAudit {
  windows: { ms: number; offsetMs: number }[]
  total: number
  periodMs: number
  heardPerMinute: number
  // The length of the file the audit decoded; readings kept before it was recorded have none.
  fileMs?: number
  detector?: number
  // Heard by an older detector, or on other beats than the grid asked: the list shows it until
  // its sweep hears the grid again.
  stale?: boolean
}

// 'renew' is the list's sweep hearing again a reading told stale, behind everything else.
export type GridAuditPriority = 'high' | 'low' | 'renew'

export type GridCheck =
  | { kind: 'unmeasured' }
  | { kind: 'tempo' }
  // Not heard: the program's analysis is of another audio (otherAudio.ts).
  | { kind: 'otherAudio' }
  // heard: every reading the check heard, on the line it was read against, kept for Auto to
  // tell where along the track a fit moves the grid on or off the kicks.
  | {
      kind: 'measured'
      medianMs: number
      sustainedMs: number
      heard?: { periodMs: number; windows: GridAudit['windows'] }
    }

export type GridVerdict =
  | { kind: 'shifted'; ms: number }
  | { kind: 'partial'; ms: number }
  | { kind: 'tempo' }
  | { kind: 'otherAudio' }

// The audit reads a window every this many beats (kickedWindows, src/main/beatGrid.ts).
export const AUDIT_STEP_BEATS = 8
const MIN_WINDOWS = 6
const MIN_HEARD_SHARE = 0.25
const HEARD_PER_MINUTE = 10
const JUMP_MS = 8
const DRIFT_MS_PER_SECOND = 0.4
const STEADY_GAP_MS = 4000
// A short run is mostly another instrument taking over for a while, and is dropped. The outro is
// the exception the DJ cares most about: a run that holds there, within an eighth of a beat of
// the line, is the grid off where the mix out happens (Symbol "Innocence", 19 ms for 40 s).
const KEPT_SHARE = 0.3
const SUSTAINED_WINDOWS = 4
// Within an eighth of a beat a kick still reads as on its own line; past it, as another beat's.
const NEAR_THE_LINE_SHARE = 1 / 8
// Fewer readings than a sustained run, but put that far off a DJ mixing in hears the grid wrong.
const FAR_OFF_WINDOWS = 3
// A grid that misses the beats by more than this beyond the one it replaced is worse, and a
// second pass that lays a line more than this from the saved one moved it. It sits under the
// app's finest grid tolerance (5 ms) and above the ~2 ms the detector moves a perfect synthetic
// grid, which comes from where it hears a one-sample step and is nothing anyone hears. The bench
// judges saved grids with it, and Auto a reading put off the kicks.
export const WORSE_SAVE_SLACK_MS = 3
// Readings more steps apart than this belong to two stretches, as on each side of a drop whose
// windows the kick test drops: a run is not carried across them. One reading missed between
// two leaves them two steps apart, still one stretch. Windows sit on whole steps of the grid.
const RUN_GAP_STEPS = 2

const median = (xs: number[]): number => {
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[sorted.length >> 1]
}

const folded = (ms: number, span: number): number => ms - Math.round(ms / span) * span

// Each window's offset from the line it was read against, short runs and all. Which half of the
// program's beat each kick is on is settled over the whole track: a long stretch at another
// level is a jump in the music and kept, the rest folded onto the program's kicks.
export function heardWindows(audit: GridAudit, kicks: number[]): GridAudit['windows'] | null {
  const { windows, total, periodMs } = audit
  if (windows.length < MIN_WINDOWS || windows.length < MIN_HEARD_SHARE * total) return null
  const half = periodMs / 2
  const anchors = windows.map(({ ms, offsetMs }) => nearestBeatMs(ms + offsetMs, kicks))
  const raw = windows.map(({ ms, offsetMs }, i) => ({
    ms,
    d: folded(ms + offsetMs - anchors[i], periodMs),
  }))
  const settled = settleHalves(raw, periodMs)
  // How far settleHalves moved each reading from where the half-beat fold puts it: neighbours
  // moved by different amounts sit on the halves it chose for them, and the window across a
  // jump, mixing both sides, can land within JUMP_MS of half a beat from the one before. Wrapped
  // there, the run it kept would turn back onto the other half and drag the track with it.
  const moved = raw.map(({ d }, i) =>
    Math.round((settled[i] - (Math.abs(d) > periodMs / 4 ? folded(d, half) : d)) / half),
  )
  const offsets: number[] = []
  for (const [i, fromKick] of settled.entries()) {
    const previous = offsets.at(-1)
    const wrapped =
      previous === undefined || moved[i] !== moved[i - 1]
        ? fromKick
        : Math.abs(fromKick - previous - half) <= JUMP_MS
          ? fromKick - half
          : Math.abs(fromKick - previous + half) <= JUMP_MS
            ? fromKick + half
            : fromKick
    offsets.push(wrapped)
  }
  // Following a drift past a quarter beat from neighbour to neighbour carries whichever half the
  // first window took; it is brought back to the half most windows were followed on. Only those
  // steps are undone, never a half a jump was settled on.
  const centre = median(offsets.map((offset, i) => offset - settled[i]))
  return windows.map(({ ms }, i) => ({
    ms,
    offsetMs: folded(anchors[i] + offsets[i] - centre - ms, periodMs),
  }))
}

function steadyWindows(audit: GridAudit, kicks: number[]): GridAudit['windows'] | null {
  const heard = heardWindows(audit, kicks)
  if (heard === null) return null
  const runs: GridAudit['windows'][] = []
  heard.forEach(({ ms, offsetMs }) => {
    const run = runs.at(-1)
    const last = run?.at(-1)
    const gapMs = last === undefined ? 0 : Math.max(0, ms - last.ms - STEADY_GAP_MS)
    const reach = JUMP_MS + (DRIFT_MS_PER_SECOND * gapMs) / 1000
    if (run && last && Math.abs(offsetMs - last.offsetMs) <= reach) run.push({ ms, offsetMs })
    else runs.push([{ ms, offsetMs }])
  })
  const longest = Math.max(...runs.map((run) => run.length))
  const outro = runs.length - 1
  const holdsNearTheLine = (run: GridAudit['windows']) =>
    run.length >= 2 * SUSTAINED_WINDOWS &&
    Math.abs(median(run.map((w) => w.offsetMs))) <= audit.periodMs * NEAR_THE_LINE_SHARE
  return runs
    .filter(
      (run, i) =>
        run.length === longest ||
        run.length >= KEPT_SHARE * heard.length ||
        (i === outro && holdsNearTheLine(run)),
    )
    .flat()
}

// shiftMs is how far the grid moved since the audit was taken: every kick is then that much
// earlier relative to its line, which is how the offsets on screen read the moved grid too.
export function checkOfAudit(audit: GridAudit, kicks: number[], shiftMs = 0): GridCheck {
  const steady = steadyWindows(audit, kicks)
  if (steady === null)
    return audit.heardPerMinute >= HEARD_PER_MINUTE ? { kind: 'tempo' } : { kind: 'unmeasured' }
  const kept = steady.map((w) => w.offsetMs - shiftMs)
  let sustainedMs = 0
  for (let i = 0; i + SUSTAINED_WINDOWS <= kept.length; i++) {
    const nearest = kept
      .slice(i, i + SUSTAINED_WINDOWS)
      .reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a))
    if (Math.abs(nearest) > Math.abs(sustainedMs)) sustainedMs = nearest
  }
  return { kind: 'measured', medianMs: median(kept), sustainedMs }
}

const withinTolerance = (ms: number, toleranceMs: number): boolean =>
  Math.abs(Math.round(ms)) <= toleranceMs

const nearestWindow = (windows: GridAudit['windows'], ms: number) =>
  windows.reduce((a, b) => (Math.abs(b.ms - ms) < Math.abs(a.ms - ms) ? b : a))

// The readings of the old grid that held on the kicks: a run of at least as many in a row as
// a sustained reading takes, read the way a run of put-off readings is. A shorter run on the
// line is as likely another instrument sitting there as the kicks.
function heldOn(
  windows: GridAudit['windows'],
  periodMs: number,
  toleranceMs: number,
): Set<GridAudit['windows'][number]> {
  const stepMs = AUDIT_STEP_BEATS * periodMs
  const held = new Set<GridAudit['windows'][number]>()
  let run: GridAudit['windows'] = []
  const close = () => {
    if (run.length >= SUSTAINED_WINDOWS) for (const w of run) held.add(w)
    run = []
  }
  for (const w of windows) {
    const last = run.at(-1)
    if (last && Math.round((w.ms - last.ms) / stepMs) > RUN_GAP_STEPS) close()
    if (withinTolerance(w.offsetMs, toleranceMs)) run.push(w)
    else close()
  }
  close()
  return held
}

// A fit can read closer over the track and still put off the kicks a stretch the grid it
// replaces had on them: laid on the music after a jump in the recording, it leaves the intro
// before the jump off, and that short run is dropped from its sustained reading. The intro is
// where a DJ mixes in. Each reading after is set against the reading before within half a step
// of it. One with none that close is never taken as put off, and a reading the old grid missed
// inside a stretch the fit reads off does not cut it in two; where the fit reads on the kicks
// there, the stretch ends.
export function putsOffWhatWasOn(
  before: GridCheck,
  after: GridCheck,
  toleranceMs: number,
): boolean {
  if (before.kind !== 'measured' || after.kind !== 'measured') return false
  const now = after.heard
  if (!before.heard || before.heard.windows.length === 0 || !now) return false
  const was = before.heard.windows
  const wasOn = heldOn(was, before.heard.periodMs, toleranceMs)
  const stepMs = AUDIT_STEP_BEATS * now.periodMs
  const farMs = now.periodMs * NEAR_THE_LINE_SHARE
  let run = 0
  let far = 0
  let lastMs: number | null = null
  for (const w of now.windows) {
    const then = nearestWindow(was, w.ms)
    if (Math.abs(then.ms - w.ms) > stepMs / 2) {
      if (withinTolerance(w.offsetMs, toleranceMs)) {
        run = 0
        far = 0
      }
      continue
    }
    if (lastMs !== null && Math.round((w.ms - lastMs) / stepMs) > RUN_GAP_STEPS) {
      run = 0
      far = 0
    }
    lastMs = w.ms
    const broken =
      wasOn.has(then) &&
      !withinTolerance(w.offsetMs, toleranceMs) &&
      Math.abs(w.offsetMs) - Math.abs(then.offsetMs) > WORSE_SAVE_SLACK_MS
    run = broken ? run + 1 : 0
    far = broken && Math.abs(w.offsetMs) > farMs ? far + 1 : 0
    if (run >= SUSTAINED_WINDOWS || far >= FAR_OFF_WINDOWS) return true
  }
  return false
}

export function auditNear(
  audit: GridAudit,
  kicks: number[],
  ms: number,
): { hitMs: number; gridMs: number } | null {
  const steady = steadyWindows(audit, kicks)
  if (steady === null || steady.length === 0) return null
  const near = steady.reduce((a, b) => (Math.abs(b.ms - ms) < Math.abs(a.ms - ms) ? b : a))
  return { hitMs: near.ms + near.offsetMs, gridMs: -near.offsetMs }
}

export function gridVerdictOf(check: GridCheck, toleranceMs: number): GridVerdict | null {
  if (check.kind === 'tempo') return { kind: 'tempo' }
  if (check.kind === 'otherAudio') return { kind: 'otherAudio' }
  if (check.kind === 'unmeasured') return null
  const shifted = Math.round(check.medianMs)
  if (Math.abs(shifted) > toleranceMs) return { kind: 'shifted', ms: shifted }
  const partial = Math.round(check.sustainedMs)
  if (Math.abs(partial) > toleranceMs) return { kind: 'partial', ms: partial }
  return null
}

export function needsGridFix(check: GridCheck, toleranceMs: number): boolean {
  return gridVerdictOf(check, toleranceMs) !== null
}
