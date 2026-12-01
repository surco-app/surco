import { describe, expect, it, vi } from 'vitest'
import type { LibraryRemoveOutcome } from '../shared/types'
import { removalOutcomes, virtualdjRemovalStep } from './removalSteps'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

describe('removalOutcomes', () => {
  it('tells the shared flush which files landed, were absent or were refused, so its Activity row counts only real removals', async () => {
    let results: unknown
    const outcomes = await removalOutcomes(
      ['/a', '/b', '/c', '/d'],
      'x-running',
      async (run) => {
        results = await run('/db', ['/a', '/b', '/c', '/d'])
      },
      async () => ['unlisted', 'none', 'skipped', 'failed'],
    )
    expect(outcomes).toEqual(['unlisted', 'none', 'skipped', 'failed'])
    expect(results).toEqual([
      { written: true },
      { written: false, reason: 'no-match' },
      { written: false, reason: 'x-running' },
      { written: false, reason: 'write-failed' },
    ])
  })

  it('leaves every file skipped when the flush never ran the writer, so none is trashed with a live entry', async () => {
    const write = vi.fn()
    expect(await removalOutcomes(['/a', '/b'], 'x-running', async () => undefined, write)).toEqual([
      'skipped',
      'skipped',
    ])
    expect(write).not.toHaveBeenCalled()
  })
})

describe('virtualdjRemovalStep', () => {
  const track = ((_kind: string, _step: string, run: () => Promise<unknown>) => run()) as never

  it('does not write when VirtualDJ stays open', async () => {
    const remove = vi.fn()
    const outcomes = await virtualdjRemovalStep(['/a'], {
      ensureClosed: async () => false,
      track,
      remove,
    })
    expect(outcomes).toEqual(['skipped'])
    expect(remove).not.toHaveBeenCalled()
  })

  it('answers what the writer said per file', async () => {
    const said: LibraryRemoveOutcome[] = ['removed', 'none']
    expect(
      await virtualdjRemovalStep(['/a', '/b'], {
        ensureClosed: async () => true,
        track,
        remove: async () => said,
      }),
    ).toEqual(said)
  })
})
