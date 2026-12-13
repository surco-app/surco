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

  it('lets the Mac sleep when a job stalls two hours, so a dialog left open or a hung read cannot keep it up all night', async () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    void awake.hold(work().run)
    await settle(119 * 60_000)
    awake.touch()
    await settle(119 * 60_000)
    expect(power.live.size).toBe(1)
    await settle(60_000)
    expect(power.live.size).toBe(0)
  })

  it('wakes the hold again as soon as a stalled job moves', async () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    void awake.hold(work().run)
    await settle(120 * 60_000)
    expect(power.live.size).toBe(0)
    awake.touch()
    expect(power.live.size).toBe(1)
  })

  it('holds a whole batch from its start until it is let go, across the waits between tracks', async () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    const release = awake.begin()
    await settle(5 * 60_000)
    expect(power.live.size).toBe(1)
    release()
    await settle(30_000)
    expect(power.live.size).toBe(0)
  })

  it('lets go of a batch only once, when a reload and its own flush both release it', async () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    const release = awake.begin()
    void awake.hold(work().run)
    release()
    release()
    await settle(60_000)
    expect(power.live.size).toBe(1)
  })

  it('does not let a job that hung stretch the next conversions to two hours', async () => {
    const power = blocker()
    const awake = createKeepAwake(power)
    void awake.hold(work().run)
    await settle(120 * 60_000)
    expect(power.live.size).toBe(0)
    const next = work()
    void awake.hold(next.run)
    expect(power.live.size).toBe(1)
    next.finish()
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
      /endConversionBatch = \(sender\) => \{\s+(\/\/[^\n]*\n\s+)*const release = batchHolds\.shift\(\)\s+return keepAwake\.hold\(\(\) => finishConversionBatch\(sender\)\)\.finally\(\(\) => release\?\.\(\)\)/,
    )
    expect(source).toMatch(
      /ipcMain\.on\('process:batch-begin', \(\) => \{\s+batchHolds\.push\(keepAwake\.begin\(\)\)/,
    )
    expect(source).toMatch(
      /win\.webContents\.on\('did-start-loading', \(\) => \{\s+dropBatchHolds\(\)/,
    )
    expect(source).toMatch(/win\.on\('closed', dropBatchHolds\)/)
    expect(source).toMatch(/win\.webContents\.on\('render-process-gone', dropBatchHolds\)/)
    expect(source).toMatch(/sendProgress: \(stage\) => \{\s+keepAwake\.touch\(\)/)
  })
})
