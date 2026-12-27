import { describe, expect, it, vi } from 'vitest'
import { createConcurrencyLimiter } from './analysisLimiter'
import { createMusicFileLookups } from './musicFileLookups'

vi.mock('electron-log/main', () => ({
  default: { warn: vi.fn(), error: vi.fn(), debug: vi.fn(), info: vi.fn() },
}))

const FILE = [{ path: '/m/a.aiff', title: 'T' }]
const NOT_ASKED = { consulted: false, entries: {} }

// Stands for an osascript reading locations off a slow share: it only ends when killed.
const stuck = () => {
  const signals: AbortSignal[] = []
  const run = vi.fn((_script: string, options?: { signal?: AbortSignal }) => {
    const signal = options?.signal as AbortSignal
    signals.push(signal)
    return new Promise<string>((_, reject) =>
      signal.addEventListener('abort', () => reject(new Error('killed'))),
    )
  })
  return { run, signals }
}

describe('the review asking Music which files it holds', () => {
  // One question at a time goes to Music, the conversions' included: a review closed on 2,439
  // tracks kept that turn for minutes, and whatever was opened next waited behind it.
  it('gives its turn back when the review closes', async () => {
    const limiter = createConcurrencyLimiter(1)
    const { run, signals } = stuck()
    const lookups = createMusicFileLookups(limiter, run)
    const answer = lookups.ask(FILE, true)
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
    const next = limiter.run(async () => 'next')
    lookups.cancel()
    expect(signals[0].aborted).toBe(true)
    expect(await answer).toEqual(NOT_ASKED)
    expect(await next).toBe('next')
  })

  it('never asks Music a question cancelled while it waited its turn', async () => {
    const limiter = createConcurrencyLimiter(1)
    let free = () => {}
    const busy = limiter.run(() => new Promise<void>((resolve) => (free = resolve)))
    const { run } = stuck()
    const lookups = createMusicFileLookups(limiter, run)
    const answer = lookups.ask(FILE, true)
    lookups.cancel()
    expect(await answer).toEqual(NOT_ASKED)
    free()
    await busy
    await limiter.run(async () => {})
    expect(run).not.toHaveBeenCalled()
  })

  it('answers the review opened after a cancelled one', async () => {
    const run = vi.fn().mockResolvedValue('')
    const lookups = createMusicFileLookups(createConcurrencyLimiter(1), run)
    lookups.cancel()
    expect(await lookups.ask(FILE, true)).toEqual({ consulted: true, entries: {} })
  })
})
