import { afterEach, describe, expect, it, vi } from 'vitest'
import { beginMediaWrite, MEDIA_WRITE_WAIT_MS, mediaWriteSettled } from './mediaWrites'

const settledYet = (wait: Promise<void>): Promise<boolean> =>
  Promise.race([wait.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 0))])

afterEach(() => {
  vi.useRealTimers()
})

describe('mediaWriteSettled', () => {
  // A request for a path being written waits for the write instead of opening the file that
  // is about to be renamed over.
  it('waits for a write over the path until it ends', async () => {
    const end = beginMediaWrite('/m/being-written.aiff')
    const wait = mediaWriteSettled('/m/being-written.aiff')

    expect(await settledYet(wait)).toBe(false)
    end()
    expect(await settledYet(wait)).toBe(true)
  })

  it('does not wait for a path nobody writes', async () => {
    const end = beginMediaWrite('/m/written.aiff')

    expect(await settledYet(mediaWriteSettled('/m/played.aiff'))).toBe(true)
    end()
  })

  // A write that never ends (a hung share) must not hang playback forever: past the retry
  // budget the request goes on as it would have without the wait.
  it('stops waiting after a bounded time', async () => {
    vi.useFakeTimers()
    const end = beginMediaWrite('/m/hung.aiff')
    let settled = false
    void mediaWriteSettled('/m/hung.aiff').then(() => {
      settled = true
    })

    await vi.advanceTimersByTimeAsync(MEDIA_WRITE_WAIT_MS - 1)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(settled).toBe(true)
    end()
  })
})
