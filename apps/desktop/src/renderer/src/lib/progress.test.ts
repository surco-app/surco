import { describe, expect, it } from 'vitest'
import { EMBEDDING_TOTAL_BYTES } from '../../../shared/embeddingAssets'
import { similarSweep, sweepTasks, topBarProgress } from './progress'

describe('topBarProgress', () => {
  it('is null when nothing is running so the top bar stays hidden', () => {
    expect(topBarProgress([null, null, { done: 0, total: 0 }], false)).toBeNull()
  })

  it('reports the fraction of a single running sweep', () => {
    expect(topBarProgress([{ done: 3, total: 12 }], false)).toEqual({ fraction: 0.25 })
  })

  it('follows the first running sweep, the one the toolbar pill shows, instead of a pooled sum that matched no counter', () => {
    const progress = topBarProgress(
      [
        { done: 2, total: 4 },
        { done: 8, total: 8 },
      ],
      false,
    )
    expect(progress).toEqual({ fraction: 0.5 })
  })

  it('ignores idle sweeps whose total is still zero', () => {
    expect(
      topBarProgress(
        [
          { done: 0, total: 0 },
          { done: 1, total: 5 },
        ],
        false,
      ),
    ).toEqual({
      fraction: 0.2,
    })
  })

  it('shows an indeterminate bar while importing, when no determinate sweep is running', () => {
    // Loading tags has no fixed total, so fraction is null (the bar animates instead).
    expect(topBarProgress([null], true)).toEqual({ fraction: null })
  })

  it('prefers the determinate fraction over the import indeterminate state', () => {
    expect(topBarProgress([{ done: 1, total: 2 }], true)).toEqual({ fraction: 0.5 })
  })
})

describe('sweepTasks', () => {
  it('is empty while nothing runs, so the pill stays hidden', () => {
    expect(sweepTasks({ importing: null, analysis: null, matching: null })).toEqual([])
  })

  it('leads with the import, since the other sweeps wait on the tracks it reads', () => {
    const tasks = sweepTasks({
      importing: { done: 10, total: 40 },
      analysis: { done: 1, total: 5 },
      matching: { done: 2, total: 8 },
    })
    expect(tasks.map((t) => t.kind)).toEqual(['import', 'analyze', 'match'])
  })

  it('counts auto-match against the tracks still to be read, so its total does not climb as the import goes', () => {
    const early = sweepTasks({
      importing: { done: 1662, total: 5303 },
      analysis: null,
      matching: { done: 108, total: 1662 },
    })
    const later = sweepTasks({
      importing: { done: 1842, total: 5303 },
      analysis: null,
      matching: { done: 118, total: 1842 },
    })
    expect(early[1]).toEqual({ kind: 'match', done: 108, total: 5303, waiting: 1554 })
    expect(later[1]).toEqual({ kind: 'match', done: 118, total: 5303, waiting: 1724 })
  })

  it('counts auto-match against its own queue once nothing is left to read', () => {
    expect(
      sweepTasks({ importing: null, analysis: null, matching: { done: 3, total: 9 } }),
    ).toEqual([{ kind: 'match', done: 3, total: 9, waiting: 6 }])
  })

  it('leaves out a sweep that has no total yet', () => {
    expect(
      sweepTasks({ importing: { done: 0, total: 0 }, analysis: null, matching: null }),
    ).toEqual([])
  })
})

describe('sweepTasks similar', () => {
  it('lists the sound sweep last, since it waits on nothing the others produce', () => {
    const tasks = sweepTasks({
      importing: { done: 1, total: 4 },
      analysis: { done: 1, total: 5 },
      matching: null,
      similar: { done: 2, total: 9 },
    })
    expect(tasks.map((t) => t.kind)).toEqual(['import', 'analyze', 'similar'])
  })

  it('leaves it out when it has nothing to compute', () => {
    expect(
      sweepTasks({
        importing: null,
        analysis: null,
        matching: null,
        similar: { done: 0, total: 0 },
      }),
    ).toEqual([])
  })
})

// The engine download is the first stage of the sound sweep: without it in the pill the DJ ticks
// the switch and sees nothing happen for the whole 31 MB.
describe('similarSweep', () => {
  it('carries the download as the sound task, measured in bytes', () => {
    expect(
      similarSweep({ state: 'downloading', received: 12_000_000, total: 31_000_000 }, null),
    ).toEqual({ done: 12_000_000, total: 31_000_000, stage: 'download' })
  })

  it('measures against the pinned size before the first byte arrives, so the pill never reads empty or NaN', () => {
    const sweep = similarSweep({ state: 'downloading', received: 0, total: 0 }, null)
    expect(sweep).toEqual({ done: 0, total: EMBEDDING_TOTAL_BYTES, stage: 'download' })
    expect(sweepTasks({ importing: null, analysis: null, matching: null, similar: sweep })).toEqual(
      [{ kind: 'similar', done: 0, total: EMBEDDING_TOTAL_BYTES, stage: 'download' }],
    )
  })

  it('hands over to the listening run once the engine is ready', () => {
    expect(similarSweep({ state: 'ready' }, { done: 3, total: 10 })).toEqual({ done: 3, total: 10 })
    expect(similarSweep({ state: 'ready' }, null)).toBeNull()
  })
})
