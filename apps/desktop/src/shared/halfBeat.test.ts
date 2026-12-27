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

  // Music After Death: the kicks came back across a pause on the other half, then the detector
  // heard the hats for twenty beats, a stretch long enough to count as a side. Taken as the side
  // before the rest of the jumped part, it sat level with it and folded two minutes of kicks
  // onto the hats.
  it("settles a hat stretch at the run's folded level with the jumped run that came back across a pause", () => {
    const after = [...repeat(252, 9), ...repeat(3, 5), ...repeat(252, 30)]
    const readings = [
      ...repeat(20, 20).map((d, i) => at(i, d)),
      ...after.map((d, i) => at(32 + i, d)),
    ]
    const settled = settleHalves(readings, P)
    expect(settled.slice(20)).toEqual([...repeat(252, 9), ...repeat(253, 5), ...repeat(252, 30)])
    expect(settled.slice(0, 20)).toEqual(repeat(20, 20))
  })

  // Owner's ruling 17/12: after a pause, only a stretch of up to six readings, as long as the
  // hats of Music After Death, is taken for the hats. Ten or twelve readings of kicks between hat
  // stretches are the kicks, and the hats around them fold onto them.
  it('keeps longer kicks between hat stretches after a pause on their own half', () => {
    const afterPause = (before: number[], after: number[]) => [
      ...before.map((d, i) => at(i, d)),
      ...after.map((d, i) => at(before.length + 8 + i, d)),
    ]
    const outro = settleHalves(
      afterPause(repeat(15, 20), [
        ...repeat(250, 20),
        ...repeat(0, 10),
        ...repeat(250, 20),
        ...repeat(15, 20),
      ]),
      P,
    )
    expect(outro).toEqual(repeat(15, 20).concat(repeat(0, 50), repeat(15, 20)))
    const kicks = settleHalves(
      afterPause(repeat(12, 30), [...repeat(250, 25), ...repeat(0, 12), ...repeat(250, 25)]),
      P,
    )
    expect(kicks).toEqual(repeat(12, 30).concat(repeat(0, 62)))
  })

  // The audit reads every eight beats, so the hats Music After Death holds for some twenty beats
  // can take four of its windows, 24 beats from first to last: the owner's 24 beats include them.
  it('settles four audit windows of hats after a pause with the jumped run', () => {
    const window = (index: number, d: number) => ({ ms: index * 8 * P, d })
    const after = [...repeat(252, 10), ...repeat(3, 4), ...repeat(252, 15)]
    const readings = [
      ...repeat(20, 10).map((d, i) => window(i, d)),
      ...after.map((d, i) => window(14 + i, d)),
    ]
    expect(settleHalves(readings, P).slice(10)).toEqual([
      ...repeat(252, 10),
      ...repeat(253, 4),
      ...repeat(252, 15),
    ])
  })

  // The accepted limit (owner, 17/12): six readings of kicks between hat runs of a jump's length
  // after a pause read as Music After Death's hats do, so the readings cannot tell them apart
  // and the part after the pause stays raw, half a beat off the kicks.
  it('takes six readings of kicks between long hat runs after a pause for the hats', () => {
    const after = [...repeat(250, 25), ...repeat(0, 6), ...repeat(250, 25)]
    const readings = [
      ...repeat(12, 30).map((d, i) => at(i, d)),
      ...after.map((d, i) => at(38 + i, d)),
    ]
    expect(settleHalves(readings, P).slice(30)).toEqual(repeat(250, 56))
  })

  // A stretch on the own half as long as a jump weighs as a part of its own even after a pause:
  // the hats around it fold onto it, as they did before hat stretches were joined at all.
  it('keeps a stretch of 56 beats on its own half after a pause, though the runs around it are longer', () => {
    const after = [...repeat(252, 30), ...repeat(3, 15), ...repeat(252, 30)]
    const readings = [
      ...repeat(20, 20).map((d, i) => at(i, d)),
      ...after.map((d, i) => at(32 + i, d)),
    ]
    expect(settleHalves(readings, P).slice(20)).toEqual([
      ...repeat(2, 30),
      ...repeat(3, 15),
      ...repeat(2, 30),
    ])
  })

  // The kicks between two hat stretches longer than them are the music the hats confuse: they
  // keep their own half and the hats fold onto them, though the parts around sit 20 ms off.
  it('keeps a stretch on its own half when the runs on the other half around it are shorter', () => {
    const ds = [
      ...repeat(20, 20),
      ...repeat(252, 4),
      ...repeat(3, 15),
      ...repeat(252, 4),
      ...repeat(20, 20),
    ]
    const settled = settleHalves(series(ds), P)
    expect(settled).toEqual(
      repeat(20, 20).concat(repeat(2, 4), repeat(3, 15), repeat(2, 4), repeat(20, 20)),
    )
  })

  // The owner's rule: a detector on the off-beat for a stretch at the kicks' folded level still
  // reads on the line (Onirik heard the off-beat in 46 of 50 windows). Kicks heard between two
  // longer hat stretches, with no pause where the music could have jumped, are the kicks, even
  // when the parts around sit more than SAME_LEVEL_MS off; joined to the hats, a right grid read
  // half a beat off and Auto moved it.
  it('keeps kicks between two longer hat stretches on their own half when nothing paused', () => {
    for (const kicks of [18, 12]) {
      const ds = [...repeat(12, 30), ...repeat(250, 25), ...repeat(0, kicks), ...repeat(250, 25)]
      const settled = settleHalves(series(ds), P)
      expect(settled.slice(55, 55 + kicks), `${kicks} readings of kicks`).toEqual(repeat(0, kicks))
      expect(settled.slice(55 + kicks), `${kicks} readings of kicks`).toEqual(repeat(0, 25))
    }
  })

  it('keeps an outro on the kicks after hats either side of a stretch of kicks', () => {
    const ds = [
      ...repeat(15, 20),
      ...repeat(250, 20),
      ...repeat(0, 15),
      ...repeat(250, 20),
      ...repeat(15, 20),
    ]
    const settled = settleHalves(series(ds), P)
    expect(settled).toEqual(
      repeat(15, 20).concat(repeat(0, 20), repeat(0, 15), repeat(0, 20), repeat(15, 20)),
    )
  })

  // A jump held exactly the 56 beats of eight check windows counts, whatever the float error of
  // a period that is not a whole number of ms.
  it('keeps a jumped run of exactly 56 beats raw at a tempo whose period is not whole', () => {
    const period = 60000 / 151
    const ds = [...repeat(3, 20), ...repeat(180, 15), ...repeat(3, 20)]
    const readings = ds.map((d, i) => ({ ms: i * 4 * period, d }))
    expect(settleHalves(readings, period).slice(20, 35)).toEqual(repeat(180, 15))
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
