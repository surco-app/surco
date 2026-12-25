import { describe, expect, it, vi } from 'vitest'
import { createLibraryLooks } from './libraryLooks'

const silent = async () => Promise.reject(new Error('disk not answering'))

describe('createLibraryLooks', () => {
  // Every library write looks first: at a second each, a run of a hundred tracks beside a NAS
  // that hung took minutes more.
  it('waits little for the disks while one stays silent, and as usual once all answer', async () => {
    const ask = vi.fn<(ms?: number) => Promise<unknown>>(async () => {})
    const looks = createLibraryLooks({ ask, forget: vi.fn() })
    ask.mockImplementationOnce(silent)
    for (let i = 0; i < 3; i++) await looks.again()
    expect(ask.mock.calls.map(([ms]) => ms)).toEqual([1000, 100, 1000])
  })

  // What was remembered of a sleeping disk may be old: a library made there since would let the
  // file it lists go to the Trash. Forgotten, the disk itself is waited for, as it always was.
  it('forgets what it knew before a file is let go when a disk does not answer', async () => {
    const forget = vi.fn()
    const ask = vi.fn<(ms?: number) => Promise<unknown>>(async () => {})
    const looks = createLibraryLooks({ ask, forget })
    await looks.beforeLettingGo()
    expect(forget).not.toHaveBeenCalled()
    ask.mockImplementation(silent)
    await looks.beforeLettingGo()
    expect(forget).toHaveBeenCalledExactlyOnceWith()
  })

  // Asked for each track of a conversion: a minute each beside a NAS that hung was hours.
  it('gives a silent disk its long wait once, not for every file of a run', async () => {
    const ask = vi.fn<(ms?: number) => Promise<unknown>>(silent)
    const looks = createLibraryLooks({ ask, forget: vi.fn() })
    await looks.beforeLettingGo()
    await looks.beforeLettingGo()
    ask.mockImplementation(async () => {})
    await looks.beforeLettingGo()
    await looks.beforeLettingGo()
    expect(ask.mock.calls.map(([ms]) => ms)).toEqual([undefined, 1000, 1000, undefined])
  })
})
