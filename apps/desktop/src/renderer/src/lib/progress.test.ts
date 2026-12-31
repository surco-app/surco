import { describe, expect, it } from 'vitest'
import { EMBEDDING_TOTAL_BYTES } from '../../../shared/embeddingAssets'
import { readingBeforeTotal, similarSweep, sweepTasks } from './progress'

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

  it('lists the silence a selection is searched for before the sound sweep', () => {
    const tasks = sweepTasks({
      importing: null,
      analysis: { done: 1, total: 5 },
      matching: null,
      trimming: { done: 0, total: 3 },
      similar: { done: 2, total: 9 },
    })
    expect(tasks.map((t) => t.kind)).toEqual(['analyze', 'trim', 'similar'])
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

describe('readingBeforeTotal', () => {
  it('keeps the line while tags are read and nothing else shows progress yet', () => {
    expect(readingBeforeTotal({ loadingMeta: true, tasks: [], batch: null })).toBe(true)
  })

  it('hides the line once the pill lists the import, so the progress is shown once', () => {
    const tasks = sweepTasks({ importing: { done: 1, total: 4 }, analysis: null, matching: null })
    expect(readingBeforeTotal({ loadingMeta: true, tasks, batch: null })).toBe(false)
  })

  it('hides the line while the main button counts a batch', () => {
    expect(readingBeforeTotal({ loadingMeta: true, tasks: [], batch: { done: 1, total: 3 } })).toBe(
      false,
    )
  })

  it('keeps the line when the batch is idle with nothing counted yet', () => {
    expect(readingBeforeTotal({ loadingMeta: true, tasks: [], batch: { done: 0, total: 0 } })).toBe(
      true,
    )
  })

  it('draws nothing when no file is being read', () => {
    expect(readingBeforeTotal({ loadingMeta: false, tasks: [], batch: null })).toBe(false)
  })
})
