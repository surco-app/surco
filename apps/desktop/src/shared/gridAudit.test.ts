import { describe, expect, it } from 'vitest'
import {
  auditNear,
  checkOfAudit,
  type GridAudit,
  gridVerdictOf,
  heardWindows,
  needsGridFix,
} from './gridAudit'

const PERIOD = 60000 / 140
const STEP_MS = 8 * PERIOD

const auditOf = (offsets: number[], extra: Partial<GridAudit> = {}): GridAudit => ({
  windows: offsets.map((offsetMs, i) => ({ ms: (i + 1) * STEP_MS, offsetMs })),
  total: offsets.length,
  periodMs: PERIOD,
  heardPerMinute: 30,
  ...extra,
})

const steady = (ms: number, n = 40) => Array.from({ length: n }, () => ms)

const KICKS = Array.from({ length: 2000 }, (_, i) => i * PERIOD)
const judge = (audit: GridAudit) => checkOfAudit(audit, KICKS)
const nearest = (audit: GridAudit, ms: number) => auditNear(audit, KICKS, ms)

describe('checkOfAudit', () => {
  it('passes a grid whose hits all sit within the tolerance, so a good grid stays out of the filter', () => {
    const check = judge(auditOf(steady(4)))
    expect(needsGridFix(check, 10)).toBe(false)
  })

  it('flags a grid laid off the hit all along, with how far', () => {
    const check = judge(auditOf(steady(-22)))
    expect(needsGridFix(check, 10)).toBe(true)
    expect(gridVerdictOf(check, 10)).toEqual({ kind: 'shifted', ms: -22 })
  })

  // The grid on screen may have moved since the audit was taken; the verdict has to judge the
  // grid on screen, as the offsets beside it do.
  it('judges the grid as moved by a shift, the way the offsets on screen show it', () => {
    const late = auditOf(steady(-22))
    expect(needsGridFix(checkOfAudit(late, KICKS, -22), 10)).toBe(false)
    expect(gridVerdictOf(checkOfAudit(auditOf(steady(0)), KICKS, 30), 10)).toEqual({
      kind: 'shifted',
      ms: -30,
    })
    const drift = Array.from({ length: 40 }, (_, i) => (i < 20 ? 0 : (i - 20) * 1.5))
    expect(checkOfAudit(auditOf(drift), KICKS, 5)).toEqual({
      kind: 'measured',
      medianMs: (judge(auditOf(drift)) as { medianMs: number }).medianMs - 5,
      sustainedMs: (judge(auditOf(drift)) as { sustainedMs: number }).sustainedMs - 5,
    })
  })

  it('flags a grid that drifts off the hit in part of the track, where cues there would miss', () => {
    const drift = Array.from({ length: 40 }, (_, i) => (i < 20 ? 0 : (i - 20) * 1.5))
    const check = judge(auditOf(drift))
    expect(needsGridFix(check, 10)).toBe(true)
    expect(gridVerdictOf(check, 10)?.kind).toBe('partial')
  })

  it('ignores a short stretch that jumps to another instrument, which is the music changing, not the grid', () => {
    const offsets = steady(1)
    offsets.splice(15, 5, 76, 76, 78, 76, 76)
    expect(needsGridFix(judge(auditOf(offsets)), 10)).toBe(false)
  })

  // Symbol "Innocence" after an earlier Auto: the outro, where the DJ mixes out, sat 19 ms off
  // for its last forty seconds, a few windows too few to outweigh the rest, and the filter
  // dropped it as another instrument and passed the grid.
  it('flags an outro that settles off the hit, though it holds fewer windows than the rest of the track', () => {
    const offsets = [...steady(1, 31), ...steady(-19, 9)]
    expect(gridVerdictOf(judge(auditOf(offsets)), 10)).toEqual({ kind: 'partial', ms: -19 })
  })

  it('still ignores another instrument that takes over the end, too far off the beat to be the grid', () => {
    const offsets = [...steady(1, 31), ...steady(76, 9)]
    expect(needsGridFix(judge(auditOf(offsets)), 10)).toBe(false)
  })

  it('keeps following a drift across a long gap without a clear beat, so a slow drift is not taken for a jump', () => {
    const audit = auditOf([])
    const lastClear = 20 * STEP_MS
    audit.windows = [
      ...Array.from({ length: 20 }, (_, i) => ({ ms: (i + 1) * STEP_MS, offsetMs: 0 })),
      ...Array.from({ length: 6 }, (_, i) => ({
        ms: lastClear + 90000 + i * STEP_MS,
        offsetMs: 30 + i,
      })),
    ]
    audit.total = 40
    expect(gridVerdictOf(judge(audit), 10)?.kind).toBe('partial')
  })

  it('follows a drift past a quarter beat, where the folded reading flips sign', () => {
    const drift = Array.from({ length: 40 }, (_, i) => {
      const ms = 60 + i * 2
      return ms > PERIOD / 4 ? ms - PERIOD / 2 : ms
    })
    const verdict = gridVerdictOf(judge(auditOf(drift)), 10)
    expect(verdict).toEqual({ kind: 'shifted', ms: expect.any(Number) })
    expect(verdict?.kind === 'shifted' && verdict.ms).toBeGreaterThan(90)
  })

  it('follows a drift past a quarter beat the other way too', () => {
    const drift = Array.from({ length: 40 }, (_, i) => {
      const ms = -60 - i * 2
      return ms < -PERIOD / 4 ? ms + PERIOD / 2 : ms
    })
    const verdict = gridVerdictOf(judge(auditOf(drift)), 10)
    expect(verdict?.kind === 'shifted' && verdict.ms).toBeLessThan(-90)
  })

  it('judges nothing where the beat cannot be heard, so an a cappella is never blamed on its grid', () => {
    const check = judge(auditOf(steady(40, 4), { total: 40, heardPerMinute: 2 }))
    expect(check.kind).toBe('unmeasured')
    expect(needsGridFix(check, 10)).toBe(false)
  })

  it('blames the grid tempo when the beat is clear to Surco but smears on the grid', () => {
    const check = judge(auditOf(steady(0, 4), { total: 40, heardPerMinute: 26 }))
    expect(needsGridFix(check, 10)).toBe(true)
    expect(gridVerdictOf(check, 10)).toEqual({ kind: 'tempo' })
  })

  it('flags nothing that rounds to the tolerance itself, so a note never reads the very limit the user set', () => {
    expect(needsGridFix(judge(auditOf(steady(10.4))), 10)).toBe(false)
  })

  it('follows the tolerance chosen in Settings', () => {
    const check = judge(auditOf(steady(14)))
    expect(needsGridFix(check, 10)).toBe(true)
    expect(needsGridFix(check, 20)).toBe(false)
  })
})

describe('a draft measured against the program grid', () => {
  it('reads a draft an earlier Auto left on the offbeat as half a beat off the program kicks, never as on the beat', () => {
    const draft = auditOf([])
    draft.windows = Array.from({ length: 40 }, (_, i) => ({
      ms: (i + 1) * STEP_MS + PERIOD / 2 - 10,
      offsetMs: 10,
    }))
    draft.total = 40
    const verdict = gridVerdictOf(judge(draft), 10)
    expect(verdict?.kind).toBe('shifted')
    expect(verdict?.kind === 'shifted' && Math.abs(verdict.ms)).toBeGreaterThan(PERIOD / 2 - 20)
  })
})

describe('a long stretch heard half a beat away', () => {
  // Music After Death: the kicks come back 0.44 of a beat late after a pause, for most of the
  // track. Folded, the check read them 24 ms off and Auto could not see its fit was worse there.
  it('reads kicks that come back 0.44 of a beat late as that late, not folded onto the off-beat', () => {
    const late = 0.44 * PERIOD
    const heard = heardWindows(auditOf([...steady(0, 15), ...steady(late, 25)]), KICKS)
    expect(heard?.slice(0, 15).every((w) => Math.abs(w.offsetMs) < 1)).toBe(true)
    expect(heard?.slice(15).every((w) => Math.abs(w.offsetMs - late) < 1)).toBe(true)
  })

  // The detector taking the off-beat hat for the beat hears it exactly half a beat away: read
  // raw, a good grid would be told half a beat off.
  it('still folds a long stretch exactly half a beat away, the off-beat taken for the beat', () => {
    const heard = heardWindows(auditOf([...steady(0, 15), ...steady(PERIOD / 2, 25)]), KICKS)
    expect(heard?.every((w) => Math.abs(w.offsetMs) < 1)).toBe(true)
  })

  // The window that straddles a jump mixes readings and can land within a few ms of half a beat
  // from the one before. Taken for a drift past a quarter beat, it dragged the grid that was on
  // the kicks before the jump half a beat off with the run.
  it('keeps the kicks before a jump on the grid when the window across it reads near half a beat', () => {
    const run = PERIOD / 2 - 12
    const heard = heardWindows(
      auditOf([...steady(0, 15), PERIOD / 2 - 7, ...steady(run, 24)]),
      KICKS,
    )
    expect(heard?.slice(0, 15).every((w) => Math.abs(w.offsetMs) < 1)).toBe(true)
    expect(heard?.slice(16).every((w) => Math.abs(w.offsetMs - run) < 1)).toBe(true)
  })

  // The hat heard on the run's own level for a window split the kept run in two, and the check
  // dropped the shorter piece as another instrument: half the jump went unseen.
  it('keeps a jumped run whole across a window that reads the off-beat hat at its level', () => {
    const run = PERIOD / 2 - 12
    const heard = heardWindows(
      auditOf([...steady(0, 15), ...steady(run, 10), -12, ...steady(run, 12)]),
      KICKS,
    )
    expect(heard?.slice(0, 15).every((w) => Math.abs(w.offsetMs) < 1)).toBe(true)
    expect(heard?.slice(15).every((w) => Math.abs(w.offsetMs - run) < 1)).toBe(true)
  })

  // Just past the level a confusion sits at, the stretch is a jump and reads where it is; just
  // inside it, it is the off-beat and folds onto the kicks.
  it('reads a stretch 11 ms off half a beat as a jump and one 9 ms off as the off-beat', () => {
    const jump = heardWindows(auditOf([...steady(0, 15), ...steady(PERIOD / 2 - 11, 25)]), KICKS)
    expect(jump?.slice(0, 15).every((w) => Math.abs(w.offsetMs) < 1)).toBe(true)
    expect(jump?.slice(15).every((w) => Math.abs(w.offsetMs - (PERIOD / 2 - 11)) < 1)).toBe(true)
    const offBeat = heardWindows(auditOf([...steady(0, 15), ...steady(PERIOD / 2 - 9, 25)]), KICKS)
    expect(offBeat?.slice(15).every((w) => Math.abs(w.offsetMs + 9) < 1)).toBe(true)
  })
})

describe('auditNear', () => {
  it('tells where the grid sits against the hit heard nearest a moment, as the editor shows under the playhead', () => {
    const near = nearest(auditOf(steady(-12)), 10 * STEP_MS + 100)
    expect(near?.gridMs).toBeCloseTo(12, 6)
    expect(near?.hitMs).toBeCloseTo(10 * STEP_MS - 12, 6)
  })

  it('never reads a stretch where the music changed instrument, so a break shows no false warning', () => {
    const offsets = steady(1)
    offsets.splice(15, 5, 76, 76, 78, 76, 76)
    expect(nearest(auditOf(offsets), 17 * STEP_MS)?.gridMs).toBeCloseTo(-1, 6)
  })

  it('reads nothing where the beat cannot be heard', () => {
    expect(nearest(auditOf(steady(5, 3), { total: 40, heardPerMinute: 0 }), STEP_MS)).toBeNull()
  })
})
