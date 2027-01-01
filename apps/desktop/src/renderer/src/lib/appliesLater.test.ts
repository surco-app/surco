// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DjApi } from '../../../shared/djApi'
import { installApi } from '../test/api'
import { ANSWER_LIMIT_MS } from './answerLimit'
import { askToApply, onAppliesLater } from './appliesLater'

const asking = (ask: DjApi['askToApply']) => {
  const api = installApi({})
  api.dj.askToApply = ask
}

describe('asking whether the programs are open before a save', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  // The answer only tells the DJ that the change waits. The write looks for itself.
  it('goes on without the answer when it does not come, so the save is not held', async () => {
    let answer = (_: Awaited<ReturnType<DjApi['askToApply']>>): void => {}
    asking(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    const told = vi.fn()
    const stop = onAppliesLater(told)
    const ended = vi.fn()
    void askToApply(['rekordbox']).then(ended)
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1)
    expect(ended).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(ended).toHaveBeenCalledWith({})
    answer({ rekordbox: 'later' })
    await vi.advanceTimersByTimeAsync(0)
    expect(told).not.toHaveBeenCalled()
    stop()
  })

  // An open program never stops a save: the change waits, and the caller goes on with the answer.
  it('tells of each program found open and of no other, and hands back every answer', async () => {
    const answers = {
      rekordbox: 'later',
      engine: 'later',
      traktor: 'now',
      serato: 'unknown',
    } as const
    asking(async () => answers)
    const told = vi.fn()
    const stop = onAppliesLater(told)
    expect(await askToApply(['rekordbox', 'engine', 'traktor', 'serato'])).toEqual(answers)
    expect(told.mock.calls).toEqual([['rekordbox'], ['engine']])
    stop()
  })

  it('still fails when the asking itself fails, so nothing is written over it', async () => {
    asking(() => Promise.reject(new Error('gone')))
    await expect(askToApply(['rekordbox'])).rejects.toThrow('gone')
  })
})
