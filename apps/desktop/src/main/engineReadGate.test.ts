import { afterEach, describe, expect, it, vi } from 'vitest'
import { engineReading, READS_WAIT_MS, whileNobodyReadsEngine } from './engineReadGate'

const platform = Object.getOwnPropertyDescriptor(process, 'platform')
const on = (value: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { value, configurable: true })

afterEach(() => {
  vi.useRealTimers()
  if (platform) Object.defineProperty(process, 'platform', platform)
})

function held<T>(value: T) {
  let end: (v: T) => void = () => {}
  const done = new Promise<T>((resolve) => {
    end = resolve
  })
  return { done, end: () => end(value) }
}
const settle = () => new Promise((resolve) => setImmediate(resolve))

// Windows refuses to replace m.db while anyone has it open. Reading 4,600 tracks outlasted
// the three seconds the rename insists, and Surco told a DJ with Engine DJ closed that the
// library could not be written: the program holding it was Surco.
describe('whileNobodyReadsEngine', () => {
  it('replaces the library only once the reads under way have closed it', async () => {
    on('win32')
    const read = held('rows')
    const swap = vi.fn(async () => {})
    const reading = engineReading(() => read.done)
    const writing = whileNobodyReadsEngine(swap)
    await settle()
    expect(swap).not.toHaveBeenCalled()
    read.end()
    await writing
    expect(swap).toHaveBeenCalledTimes(1)
    expect(await reading).toBe('rows')
  })

  it('keeps the reads that come meanwhile waiting, so they cannot open it again', async () => {
    on('win32')
    const swap = held(undefined)
    const writing = whileNobodyReadsEngine(() => swap.done)
    await settle()
    const read = vi.fn(async () => 'rows')
    const reading = engineReading(read)
    await settle()
    expect(read).not.toHaveBeenCalled()
    swap.end()
    await writing
    expect(await reading).toBe('rows')
  })

  it('lets the reads go on after a swap that failed, and after a read that failed', async () => {
    on('win32')
    await expect(engineReading(() => Promise.reject(new Error('damaged')))).rejects.toThrow()
    await expect(whileNobodyReadsEngine(() => Promise.reject(new Error('EPERM')))).rejects.toThrow(
      'EPERM',
    )
    expect(await engineReading(async () => 'rows')).toBe('rows')
  })

  it('holds the reads until the last of two swaps, one library each, is over', async () => {
    on('win32')
    const [one, two] = [held(undefined), held(undefined)]
    const first = whileNobodyReadsEngine(() => one.done)
    const second = whileNobodyReadsEngine(() => two.done)
    await settle()
    const read = vi.fn(async () => 'rows')
    const reading = engineReading(read)
    one.end()
    await first
    await settle()
    expect(read).not.toHaveBeenCalled()
    two.end()
    await second
    expect(await reading).toBe('rows')
  })

  // A read stuck on a drive that went away would keep every Engine write waiting for good.
  it('tries anyway when a read does not end', async () => {
    on('win32')
    vi.useFakeTimers()
    const read = held('rows')
    const reading = engineReading(() => read.done)
    const swap = vi.fn(async () => {})
    const writing = whileNobodyReadsEngine(swap)
    await vi.advanceTimersByTimeAsync(READS_WAIT_MS - 1)
    expect(swap).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await writing
    expect(swap).toHaveBeenCalledTimes(1)
    read.end()
    await reading
  })

  // Elsewhere the file is replaced under an open reader, so nobody pays the wait.
  it('waits for nobody outside Windows', async () => {
    on('darwin')
    const read = held('rows')
    const reading = engineReading(() => read.done)
    const swap = vi.fn(async () => {})
    await whileNobodyReadsEngine(swap)
    expect(swap).toHaveBeenCalledTimes(1)
    read.end()
    await reading
  })
})
