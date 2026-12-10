import log from 'electron-log/main'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renameEngineDatabase } from './engineRename'
import { whoHolds } from './fileHolders'
import { renameWithRetry } from './renameRetry'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('./fileHolders', () => ({ whoHolds: vi.fn(async () => 'Surco (pid 4242)') }))
vi.mock('./renameRetry', async (actual) => ({
  ...(await actual<typeof import('./renameRetry')>()),
  renameWithRetry: vi.fn(),
}))

const held = () =>
  Object.assign(new Error('SURCO_FILE_IN_USE: EPERM: operation not permitted, rename'), {
    code: 'EPERM',
  })

const platform = Object.getOwnPropertyDescriptor(process, 'platform')

const waited: number[] = []
const sleep = async (ms: number) => {
  waited.push(ms)
  vi.setSystemTime(Date.now() + ms)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + 60 * 60_000)
  vi.mocked(log.warn).mockClear()
  vi.mocked(whoHolds).mockClear()
  vi.mocked(renameWithRetry).mockReset()
  waited.length = 0
  if (platform) Object.defineProperty(process, 'platform', platform)
})

describe('renameEngineDatabase', () => {
  // A DJ was told for days that Engine DJ was open, with Engine uninstalled: Windows only
  // said EPERM. The log names who held m.db, so the next report says what to fix.
  it('logs who holds m.db when Windows refuses the swap, and still fails', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const err = held()
    vi.mocked(renameWithRetry).mockRejectedValueOnce(err)
    vi.mocked(renameWithRetry).mockRejectedValue(err)
    await expect(
      renameEngineDatabase('M:\\Database2\\m.db.surco-tmp', 'M:\\Database2\\m.db', sleep),
    ).rejects.toBe(err)
    await vi.waitFor(() => expect(log.warn).toHaveBeenCalled())
    expect(whoHolds).toHaveBeenCalledWith('M:\\Database2\\m.db')
    expect(String(vi.mocked(log.warn).mock.calls[0][0])).toContain('Surco (pid 4242)')
  })

  // Windows refuses the rename when either side is held, and an antivirus scans the temp
  // Surco has just written, not m.db. Asking only about m.db would log «nobody» and point
  // the search the wrong way.
  it('also names who holds the temp', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(whoHolds).mockImplementation(async (path) =>
      path.endsWith('surco-tmp') ? 'MsMpEng (pid 7)' : 'nobody',
    )
    vi.mocked(renameWithRetry).mockRejectedValue(held())
    await renameEngineDatabase('X:\\a\\m.db.surco-tmp', 'X:\\a\\m.db', sleep).catch(() => {})
    await vi.waitFor(() => expect(log.warn).toHaveBeenCalled())
    expect(whoHolds).toHaveBeenCalledWith('X:\\a\\m.db.surco-tmp')
    expect(String(vi.mocked(log.warn).mock.calls[0][0])).toContain('MsMpEng (pid 7)')
    vi.mocked(whoHolds).mockReset()
    vi.mocked(whoHolds).mockResolvedValue('Surco (pid 4242)')
  })

  // A DJ on Windows saw every Engine write fail for twelve minutes. Giving up after three
  // seconds made the queue write the 52 MB library again into a new temp, which the
  // antivirus scanned again, so the block never ended. The same temp waits instead.
  it('keeps trying the same temp for half a minute before giving up', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(renameWithRetry)
      .mockRejectedValueOnce(held())
      .mockRejectedValueOnce(held())
      .mockResolvedValueOnce()
    await renameEngineDatabase('t', 'Y:\\m.db', sleep)
    expect(renameWithRetry).toHaveBeenCalledTimes(3)
    expect(vi.mocked(renameWithRetry).mock.calls.every(([from]) => from === 't')).toBe(true)

    vi.mocked(renameWithRetry).mockReset()
    vi.mocked(renameWithRetry).mockRejectedValue(held())
    waited.length = 0
    await expect(renameEngineDatabase('t', 'Y:\\m.db', sleep)).rejects.toThrow()
    const total = waited.reduce((a, b) => a + b, 0)
    expect(total).toBeGreaterThanOrEqual(30_000)
    expect(total).toBeLessThan(35_000)
  })

  // Asking starts PowerShell and compiles C#, seconds of work: a queue retrying a blocked
  // m.db must neither pay it on every attempt nor make the write wait for it.
  it('asks at most once every ten minutes, without making the failed write wait', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(whoHolds).mockReturnValueOnce(new Promise(() => {}))
    vi.mocked(renameWithRetry).mockRejectedValue(held())
    await expect(renameEngineDatabase('t', 'm.db', sleep)).rejects.toThrow()
    await renameEngineDatabase('t', 'm.db', sleep).catch(() => {})
    expect(whoHolds).toHaveBeenCalledTimes(2)
    await renameEngineDatabase('t', 'E:\\other\\m.db', sleep).catch(() => {})
    expect(whoHolds).toHaveBeenCalledTimes(4)
    vi.setSystemTime(Date.now() + 10 * 60_000)
    await renameEngineDatabase('t', 'm.db', sleep).catch(() => {})
    expect(whoHolds).toHaveBeenCalledTimes(6)
  })

  it('asks nobody when the swap works or fails for another reason', async () => {
    vi.setSystemTime(Date.now() + 60 * 60_000)
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(renameWithRetry).mockResolvedValueOnce()
    await renameEngineDatabase('t', 'm.db', sleep)
    vi.mocked(renameWithRetry).mockRejectedValueOnce(
      Object.assign(new Error('no space'), { code: 'ENOSPC' }),
    )
    await renameEngineDatabase('t', 'm.db', sleep).catch(() => {})
    expect(whoHolds).not.toHaveBeenCalled()
    expect(renameWithRetry).toHaveBeenCalledTimes(2)
  })
})
