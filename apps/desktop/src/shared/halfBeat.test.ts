import { describe, expect, it } from 'vitest'
import { settleHalves } from './halfBeat'

const P = 500
const BEATS_PER_READING = 4

const at = (index: number, d: number) => ({ ms: index * BEATS_PER_READING * P, d })
const series = (ds: number[]) => ds.map((d, i) => at(i, d))
const repeat = (d: number, n: number) => Array.from({ length: n }, () => d)

describe('settleHalves', () => {
  // Without this a real 0.44 beat phase jump after a pause is folded into a 60 ms slip and the grid is shown as fine.
  it('reads a sustained jump of 0.44 beat raw', () => {
    const ds = [...repeat(2, 20), ...repeat(220, 20)]
    const settled = settleHalves(series(ds), P)
    expect(settled.slice(20)).toEqual(repeat(220, 20))
    expect(settled.slice(0, 20)).toEqual(repeat(2, 20))
  })

  // The detector picking the hat for a stretch must not move the grid: folded, the run is level with its surroundings.
  it('folds a confusion run that lands level with its surroundings', () => {
    const ds = [...repeat(3, 20), ...repeat(253, 20), ...repeat(3, 20)]
    const settled = settleHalves(series(ds), P)
    expect(settled.slice(20, 40)).toEqual(repeat(3, 20))
  })

  // A short excursion is a glitch, not a phase jump; keeping it raw would draw a false jump for a few bars.
  it('folds a short run at another level', () => {
    const ds = [...repeat(3, 20), ...repeat(200, 5), ...repeat(3, 20)]
    const settled = settleHalves(series(ds), P)
    expect(settled.slice(20, 25)).toEqual(repeat(-50, 5))
  })

  // Readings wrapping between -P/2 and +P/2 are the same phase; splitting the run would shorten it below the threshold.
  it('keeps readings that wrap around inside one run on the same side', () => {
    const ds = [...repeat(100, 20), ...repeat(245, 10), ...repeat(-245, 10), ...repeat(100, 20)]
    const settled = settleHalves(series(ds), P)
    expect(settled.slice(20, 40)).toEqual([...repeat(245, 10), ...repeat(255, 10)])
  })

  // A whole track heard half a beat late has no side to compare to; it must be folded as before, not left raw.
  it('folds when there is no long side of its own', () => {
    const settled = settleHalves(series(repeat(240, 30)), P)
    expect(settled).toEqual(repeat(-10, 30))
  })

  // A drifting tempo that only has a long side after the run still needs a reference to decide against.
  it('decides by the side after when there is none before', () => {
    const ds = [...repeat(200, 20), ...repeat(2, 20)]
    const settled = settleHalves(series(ds), P)
    expect(settled.slice(0, 20)).toEqual(repeat(200, 20))
    expect(settled.slice(20)).toEqual(repeat(2, 20))
  })

  // Matching one side is enough to call it confusion; requiring every side would turn a hat-lock next to a real change into a false jump.
  it('folds a run level with the side before even when the side after is far', () => {
    const ds = [...repeat(3, 20), ...repeat(253, 20), ...repeat(100, 20)]
    const settled = settleHalves(series(ds), P)
    expect(settled.slice(20, 40)).toEqual(repeat(3, 20))
  })

  // With two sides at different levels the run belongs to the one it follows, or the jump would be drawn the wrong way round.
  it('unfolds toward the side before when both sides differ', () => {
    const ds = [...repeat(100, 20), ...repeat(245, 20), ...repeat(-100, 20)]
    const settled = settleHalves(series(ds), P)
    expect(settled.slice(20, 40)).toEqual(repeat(245, 20))
  })

  // Music After Death against a grid on the first half: hats read on the run's own level for a
  // window or two split the kick run in pieces too short to keep, and the stretch fell back
  // onto the off-beat.
  it("settles a short blip on its own half at the run's folded level with the run around it", () => {
    const ds = [...repeat(3, 20), ...repeat(220, 8), -30, -30, ...repeat(220, 8), ...repeat(3, 20)]
    const settled = settleHalves(series(ds), P)
    expect(settled.slice(20, 38)).toEqual(repeat(220, 18))
    expect(settled.slice(0, 20)).toEqual(repeat(3, 20))
    expect(settled.slice(38)).toEqual(repeat(3, 20))
  })

  // Music After Death: after the jump the detector heard the hats for twenty beats, a stretch
  // long enough to count as a side. Taken as the side before the rest of the jumped part, it sat
  // level with it and folded two minutes of kicks onto the hats.
  it("settles a hat stretch at the run's folded level with the run when it is shorter than the run on either side", () => {
    const ds = [...repeat(20, 20), ...repeat(252, 9), ...repeat(3, 5), ...repeat(252, 30)]
    const settled = settleHalves(series(ds), P)
    expect(settled.slice(20)).toEqual([...repeat(252, 9), ...repeat(253, 5), ...repeat(252, 30)])
    expect(settled.slice(0, 20)).toEqual(repeat(20, 20))
  })

  // The same stretch of kicks between two hat stretches longer than it is the music the hats
  // confuse: it keeps its own half and the hats around it fold onto it.
  it('keeps a stretch on its own half when the runs on the other half around it are shorter', () => {
    const ds = [
      ...repeat(3, 20),
      ...repeat(252, 4),
      ...repeat(3, 15),
      ...repeat(252, 4),
      ...repeat(3, 20),
    ]
    const settled = settleHalves(series(ds), P)
    expect(settled).toEqual(
      repeat(3, 20).concat(repeat(2, 4), repeat(3, 15), repeat(2, 4), repeat(3, 20)),
    )
  })

  // A short stretch back on the kicks' own level is the music, not the hat: it still parts the
  // run, and pieces too short to be a jump fold as glitches.
  it('lets a short stretch at another level part the run', () => {
    const ds = [...repeat(3, 20), ...repeat(220, 8), 3, ...repeat(220, 8), ...repeat(3, 20)]
    const settled = settleHalves(series(ds), P)
    expect(settled.slice(20, 37)).toEqual([...repeat(-30, 8), 3, ...repeat(-30, 8)])
  })

  // Empty or tiny input must not throw in the audit.
  it('returns an empty list for no readings', () => {
    expect(settleHalves([], P)).toEqual([])
  })
})
