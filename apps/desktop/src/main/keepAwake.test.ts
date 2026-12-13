import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createKeepAwake } from './keepAwake'

function blocker() {
  let next = 1
  const live = new Set<number>()
  return {
    live,
    start: vi.fn(() => {
      const id = next++
      live.add(id)
      return id
    }),
    stop: vi.fn((id: number) => {
      live.delete(id)
    }),
  }
}

describe('createKeepAwake', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('keeps the Mac awake from the first job, so a long batch is not cut by sleep', () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    awake.begin('a')
    expect(power.start).toHaveBeenCalledWith('prevent-app-suspension')
    expect(power.live.size).toBe(1)
    awake.begin('b')
    expect(power.start).toHaveBeenCalledTimes(1)
  })

  it('lets it sleep again only once the last job has been gone a while', () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    awake.begin('a')
    awake.begin('b')
    awake.end('a')
    vi.advanceTimersByTime(60_000)
    expect(power.live.size).toBe(1)
    awake.end('b')
    vi.advanceTimersByTime(29_999)
    expect(power.live.size).toBe(1)
    vi.advanceTimersByTime(1)
    expect(power.live.size).toBe(0)
  })

  it('stays awake across the gap between two tracks of a batch', () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    awake.begin('a')
    awake.end('a')
    vi.advanceTimersByTime(500)
    awake.begin('b')
    vi.advanceTimersByTime(60_000)
    expect(power.live.size).toBe(1)
    expect(power.start).toHaveBeenCalledTimes(1)
    expect(power.stop).not.toHaveBeenCalled()
  })

  it('wraps every conversion job in the app', () => {
    const source = readFileSync(join(__dirname, 'index.ts'), 'utf-8')
    expect(source).toMatch(/const keepAwake = createKeepAwake\(powerSaveBlocker\)/)
    expect(source).toMatch(
      /beginJob: \(jobId, paths\) => \{\s+keepAwake\.begin\(jobId\)\s+activeConversions\.beginJob\(jobId, paths\)\s+\},\s+endJob: \(jobId\) => \{\s+activeConversions\.endJob\(jobId\)\s+keepAwake\.end\(jobId\)\s+\},/,
    )
  })
})
