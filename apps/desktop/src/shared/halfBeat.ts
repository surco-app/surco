type Reading = { ms: number; d: number }
type Run = { from: number; to: number; other: boolean }

// 56 beats is 8 windows of the check: shorter than that, a stretch heard half a beat away is far
// more likely the detector locking on the off-beat hat than a real phase jump.
const MIN_RUN_BEATS = 56
const MIN_SIDE_BEATS = 16
// Owner's ruling 17/12: after a pause, a stretch on the own half is taken for the hats only while
// it spans up to 24 beats from first reading to last, as Music After Death's hats at 3:01-3:09
// do (six fine readings four beats apart span 20; the same stretch read in audit windows eight
// beats apart can take four, which span 24). The readings cannot
// tell a longer stretch of hats from kicks heard between hats, and kicks taken for hats move a
// right grid half a beat, so anything longer stays the kicks.
const MAX_HAT_STRETCH_BEATS = 24
// In a confusion the hat falls exactly half a beat away, so folded it sits level with its
// surroundings; a real jump leaves it at another level.
const SAME_LEVEL_MS = 10

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

const folded = (d: number, period: number): number =>
  Math.abs(d) > period / 4 ? d - Math.sign(d) * (period / 2) : d

// Readings on either side of the wrap at plus or minus half a beat are the same phase, so the
// run is "other half" regardless of sign.
function runsOf(readings: readonly Reading[], period: number): Run[] {
  const runs: Run[] = []
  readings.forEach((r, i) => {
    const other = Math.abs(r.d) > period / 4
    const last = runs[runs.length - 1]
    if (last && last.other === other) last.to = i
    else runs.push({ from: i, to: i, other })
  })
  return runs
}

// To a millionth of a beat, so a run of 15 readings four beats apart counts the 56 beats it
// spans and not 55.999… at a period that is not a whole number of ms.
const beatsOf = (readings: readonly Reading[], run: Run, period: number): number =>
  Math.round(((readings[run.to].ms - readings[run.from].ms) / period) * 1e6) / 1e6

// The hat heard for a window or two inside a run on the other half sits at the run's folded
// level, as a confusion does: it belongs to the run and must not cut it into pieces too short to
// count as a jump. So does a stretch of hats of up to MAX_HAT_STRETCH_BEATS inside a part that
// came back on the other half across a pause, shorter than the run on either side of it (Music
// After Death, twenty beats of hats after the pause): taken as a side it sat level with the run
// and folded the whole jumped part onto the hats. Without a pause the music cannot have jumped, so a
// stretch on the own half between longer ones on the other is the kicks the hats confuse, and
// stays (the owner's rule: the detector on the off-beat at the kicks' folded level still reads
// on the line). A stretch at another level is the music and still parts the run. Joined until
// nothing more joins, so a run broken by one blip counts whole when it is weighed against a
// longer stretch beside it.
function joinBlips(
  runs: Run[],
  readings: readonly Reading[],
  settled: readonly number[],
  period: number,
): Run[] {
  const afterPause = (run: Run) =>
    run.from > 0 && readings[run.from].ms - readings[run.from - 1].ms > MIN_SIDE_BEATS * period
  const joined: Run[] = []
  for (let i = 0; i < runs.length; i++) {
    const last = joined[joined.length - 1]
    const blip = runs[i]
    const next = runs[i + 1]
    if (
      last?.other &&
      !blip.other &&
      next?.other &&
      (beatsOf(readings, blip, period) < MIN_SIDE_BEATS ||
        (afterPause(last) &&
          beatsOf(readings, blip, period) <= MAX_HAT_STRETCH_BEATS &&
          beatsOf(readings, blip, period) <
            Math.min(beatsOf(readings, last, period), beatsOf(readings, next, period)))) &&
      Math.abs(
        median(settled.slice(blip.from, blip.to + 1)) -
          median([
            ...settled.slice(last.from, last.to + 1),
            ...settled.slice(next.from, next.to + 1),
          ]),
      ) <= SAME_LEVEL_MS
    ) {
      last.to = next.to
      i++
    } else joined.push({ ...blip })
  }
  return joined
}

export function settleHalves(readings: readonly Reading[], period: number): number[] {
  const settled = readings.map((r) => folded(r.d, period))
  let runs = runsOf(readings, period)
  for (let count = Number.POSITIVE_INFINITY; runs.length < count; ) {
    count = runs.length
    runs = joinBlips(runs, readings, settled, period)
  }
  const levelOf = (run: Run, values: readonly number[]) =>
    median(values.slice(run.from, run.to + 1))
  const raw = readings.map((r) => r.d)

  runs.forEach((run, index) => {
    if (!run.other || beatsOf(readings, run, period) < MIN_RUN_BEATS) return
    const isSide = (r: Run) => !r.other && beatsOf(readings, r, period) >= MIN_SIDE_BEATS
    const before = runs.slice(0, index).reverse().find(isSide)
    const after = runs.slice(index + 1).find(isSide)
    const sides = [before, after].filter((r): r is Run => r !== undefined)
    if (sides.length === 0) return
    const level = levelOf(run, settled)
    const sideLevels = sides.map((r) => levelOf(r, raw))
    if (sideLevels.some((l) => Math.abs(level - l) <= SAME_LEVEL_MS)) return
    const reference = sideLevels[0]
    const sign =
      Math.abs(level + period / 2 - reference) <= Math.abs(level - period / 2 - reference) ? 1 : -1
    for (let i = run.from; i <= run.to; i++) settled[i] += sign * (period / 2)
  })
  return settled
}
