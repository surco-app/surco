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

function work() {
  let finish = (): void => undefined
  const done = new Promise<void>((resolve) => {
    finish = resolve
  })
  return { run: () => done, finish }
}

async function settle(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms)
}

describe('createKeepAwake', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('keeps the Mac awake from the first job, so a long batch is not cut by sleep', async () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    const a = work()
    const b = work()
    void awake.hold(a.run)
    void awake.hold(b.run)
    expect(power.start).toHaveBeenCalledWith('prevent-app-suspension')
    expect(power.start).toHaveBeenCalledTimes(1)
    expect(power.live.size).toBe(1)
  })

  it('lets it sleep again only once the last job has been gone a while', async () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    const a = work()
    const b = work()
    void awake.hold(a.run)
    void awake.hold(b.run)
    a.finish()
    await settle(60_000)
    expect(power.live.size).toBe(1)
    b.finish()
    await settle(29_999)
    expect(power.live.size).toBe(1)
    await settle(1)
    expect(power.live.size).toBe(0)
  })

  it('stays awake across the gap between two tracks of a batch', async () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    const a = work()
    const b = work()
    void awake.hold(a.run)
    a.finish()
    await settle(500)
    void awake.hold(b.run)
    await settle(60_000)
    expect(power.live.size).toBe(1)
    expect(power.start).toHaveBeenCalledTimes(1)
    expect(power.stop).not.toHaveBeenCalled()
  })

  it('counts the same track converted twice at once as two jobs', async () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    const first = work()
    const second = work()
    void awake.hold(first.run)
    void awake.hold(second.run)
    first.finish()
    await settle(60_000)
    expect(power.live.size).toBe(1)
  })

  it('lets go after a job that failed too, and hands its failure on', async () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    await expect(awake.hold(() => Promise.reject(new Error('ffmpeg')))).rejects.toThrow('ffmpeg')
    await settle(30_000)
    expect(power.live.size).toBe(0)
  })

  it('holds the whole of every track job and the library flush that ends a batch', () => {
    const source = readFileSync(join(__dirname, 'index.ts'), 'utf-8')
    expect(source).toMatch(/const keepAwake = createKeepAwake\(powerSaveBlocker\)/)
    expect(source).toMatch(
      /const convertTrack = \(e: IpcMainInvokeEvent, job: ProcessJob\) =>\s+runProcessTrack\(job,/,
    )
    expect(source).toMatch(
      /ipcMain\.handle\('process:track', \(e, job: ProcessJob\) =>\s+keepAwake\.hold\(\(\) => convertTrack\(e, job\)\),/,
    )
    expect(source).toMatch(
      /const finishConversionBatch = \(sender: WebContents\): Promise<boolean> => \{\s+resetMusicBatch\(\)\s+const upTo = verifyRegistry\.cut\(\)\s+return moments\.runFlush\(serialLibraryFlush,/,
    )
    expect(source).toMatch(
      /endConversionBatch = \(sender\) => keepAwake\.hold\(\(\) => finishConversionBatch\(sender\)\)/,
    )
  })
})
