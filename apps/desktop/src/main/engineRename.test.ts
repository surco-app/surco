import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import log from 'electron-log/main'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { engineReading } from './engineReadGate'
import { renameEngineDatabase } from './engineRename'
import { whoHolds } from './fileHolders'
import { renameWithRetry } from './renameRetry'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('./fileHolders', () => ({ whoHolds: vi.fn(async () => 'Surco (pid 4242)') }))
vi.mock('./renameRetry', async (actual) => ({
  ...(await actual<typeof import('./renameRetry')>()),
  renameWithRetry: vi.fn(),
}))

const closed = async () => {}
const held = () =>
  Object.assign(new Error('SURCO_FILE_IN_USE: EPERM: operation not permitted, rename'), {
    code: 'EPERM',
  })

const platform = Object.getOwnPropertyDescriptor(process, 'platform')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + 60 * 60_000)
  vi.mocked(log.warn).mockClear()
  vi.mocked(whoHolds).mockClear()
  if (platform) Object.defineProperty(process, 'platform', platform)
})

describe('renameEngineDatabase', () => {
  // A DJ was told for days that Engine DJ was open, with Engine uninstalled: Windows only
  // said EPERM. The log names who held m.db, so the next report says what to fix.
  it('logs who holds m.db when Windows refuses the swap, and still fails', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const err = held()
    vi.mocked(renameWithRetry).mockRejectedValueOnce(err)
    await expect(
      renameEngineDatabase('m.db.surco-tmp', 'M:\\Database2\\m.db', closed),
    ).rejects.toBe(err)
    await vi.waitFor(() => expect(log.warn).toHaveBeenCalled())
    expect(whoHolds).toHaveBeenCalledWith('M:\\Database2\\m.db', 'm.db.surco-tmp')
    expect(String(vi.mocked(log.warn).mock.calls[0][0])).toContain('Surco (pid 4242)')
  })

  it('waits for the reads of the library Surco has under way before the swap', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(renameWithRetry).mockReset()
    let end: () => void = () => {}
    const reading = engineReading(() => new Promise<void>((resolve) => (end = resolve)))
    const writing = renameEngineDatabase('t', 'm.db', closed)
    await new Promise((resolve) => setImmediate(resolve))
    expect(renameWithRetry).not.toHaveBeenCalled()
    end()
    await Promise.all([reading, writing])
    expect(renameWithRetry).toHaveBeenCalledWith('t', 'm.db')
  })

  // A read counts from when it is asked for, and one still in its thread's queue held the save,
  // and every read after it, for half a minute.
  it('goes ahead after a moment when the read under way does not have the library open', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(renameWithRetry).mockReset()
    let end: () => void = () => {}
    const reading = engineReading(() => new Promise<void>((resolve) => (end = resolve)))
    const asked = performance.now()
    await renameEngineDatabase('t', 'm.db', closed)
    expect(performance.now() - asked).toBeLessThan(2_000)
    expect(renameWithRetry).toHaveBeenCalledTimes(1)
    end()
    await reading
  })

  // A read through SQLite, or a copy from a slow drive, does hold it for seconds.
  it('waits for the read to end and tries again when the library was held', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(renameWithRetry).mockReset()
    vi.mocked(renameWithRetry).mockRejectedValueOnce(held())
    let end: () => void = () => {}
    const reading = engineReading(() => new Promise<void>((resolve) => (end = resolve)))
    const writing = renameEngineDatabase('t', 'm.db', closed)
    await vi.waitFor(() => expect(renameWithRetry).toHaveBeenCalledTimes(1), 3_000)
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(renameWithRetry).toHaveBeenCalledTimes(1)
    end()
    await Promise.all([reading, writing])
    expect(renameWithRetry).toHaveBeenCalledTimes(2)
    expect(whoHolds).not.toHaveBeenCalled()
  })

  // Engine opened and closed again within the wait leaves nothing running to find, only a
  // library newer than the one the temp was made from.
  it('leaves alone a library that changed while it waited for a read', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(renameWithRetry).mockReset()
    const dbPath = join(await mkdtemp(join(tmpdir(), 'surco-engine-rename-')), 'm.db')
    await writeFile(dbPath, 'as Surco read it')
    let end: () => void = () => {}
    const reading = engineReading(() => new Promise<void>((resolve) => (end = resolve)))
    const stillClosed = vi.fn(async () => {
      await writeFile(dbPath, 'as Engine left it when it quit')
    })
    const writing = renameEngineDatabase('t', dbPath, stillClosed)
    writing.catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 30))
    end()
    await expect(writing).rejects.toThrow('engineDjOpen')
    await reading
    expect(renameWithRetry).not.toHaveBeenCalled()
  })

  // Asking only about m.db would log «nobody» when an antivirus holds the temp Surco has
  // just written. The answer is in before the error leaves, since every caller deletes
  // the temp on it and a deleted temp is held by «nobody» too.
  it('also names who holds the temp', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.setSystemTime(Date.now() + 60 * 60_000)
    let tempOnDisk = true
    vi.mocked(whoHolds).mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 5))
      return `m.db: nobody; m.db.surco-tmp: ${tempOnDisk ? 'MsMpEng (pid 7)' : 'nobody'}`
    })
    vi.mocked(renameWithRetry).mockRejectedValueOnce(held())
    await renameEngineDatabase('X:\\a\\m.db.surco-tmp', 'X:\\a\\m.db', closed).catch(() => {
      tempOnDisk = false
    })
    await vi.waitFor(() => expect(log.warn).toHaveBeenCalled())
    expect(whoHolds).toHaveBeenCalledWith('X:\\a\\m.db', 'X:\\a\\m.db.surco-tmp')
    expect(String(vi.mocked(log.warn).mock.calls[0][0])).toContain('MsMpEng (pid 7)')
    expect(String(vi.mocked(log.warn).mock.calls[0][0])).not.toContain('late')
    vi.mocked(whoHolds).mockReset()
    vi.mocked(whoHolds).mockResolvedValue('Surco (pid 4242)')
  })

  // Asking starts PowerShell and compiles C#, seconds of work: a queue retrying a blocked
  // m.db must not pay it on every attempt.
  it('asks at most once every ten minutes', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(renameWithRetry).mockRejectedValue(held())
    await expect(renameEngineDatabase('t', 'm.db', closed)).rejects.toThrow()
    await renameEngineDatabase('t', 'm.db', closed).catch(() => {})
    expect(whoHolds).toHaveBeenCalledTimes(1)
    await renameEngineDatabase('t', 'E:\\other\\m.db', closed).catch(() => {})
    expect(whoHolds).toHaveBeenCalledTimes(2)
    vi.setSystemTime(Date.now() + 10 * 60_000)
    await renameEngineDatabase('t', 'm.db', closed).catch(() => {})
    expect(whoHolds).toHaveBeenCalledTimes(3)
    vi.mocked(renameWithRetry).mockReset()
  })

  // The library's other writes queue behind the failed one while it asks, so it waits five
  // seconds at most; a slow PowerShell's answer still reaches the log when it comes.
  it('gives the answer five seconds at most, and logs a late one', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.setSystemTime(Date.now() + 60 * 60_000)
    let answer: (holders: string) => void = () => {}
    vi.mocked(whoHolds).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    vi.mocked(renameWithRetry).mockRejectedValueOnce(held())
    let settled = false
    const write = renameEngineDatabase('t', 'Q:\\m.db', closed).catch(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(4_900)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    await write
    expect(settled).toBe(true)
    expect(log.warn).not.toHaveBeenCalled()
    answer('m.db: Surco (pid 4242); m.db.surco-tmp: nobody')
    await vi.waitFor(() => expect(log.warn).toHaveBeenCalled())
    expect(String(vi.mocked(log.warn).mock.calls[0][0])).toContain('Surco (pid 4242)')
    expect(String(vi.mocked(log.warn).mock.calls[0][0])).toContain('late')
    vi.mocked(whoHolds).mockReset()
    vi.mocked(whoHolds).mockResolvedValue('Surco (pid 4242)')
    vi.useFakeTimers({ toFake: ['Date'] })
  })

  it('asks nobody when the swap works or fails for another reason', async () => {
    vi.setSystemTime(Date.now() + 60 * 60_000)
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(renameWithRetry).mockResolvedValueOnce()
    await renameEngineDatabase('t', 'm.db', closed)
    vi.mocked(renameWithRetry).mockRejectedValueOnce(
      Object.assign(new Error('no space'), { code: 'ENOSPC' }),
    )
    await renameEngineDatabase('t', 'm.db', closed).catch(() => {})
    expect(whoHolds).not.toHaveBeenCalled()
  })
})
