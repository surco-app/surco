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

beforeEach(() => {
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
    await expect(renameEngineDatabase('m.db.surco-tmp', 'M:\\Database2\\m.db')).rejects.toBe(err)
    expect(whoHolds).toHaveBeenCalledWith('M:\\Database2\\m.db')
    expect(String(vi.mocked(log.warn).mock.calls[0][0])).toContain('Surco (pid 4242)')
  })

  // A queue retries the write while it waits, and a report carries only the latest
  // warnings: the same holder is told once.
  it('tells the same holder once', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(whoHolds).mockResolvedValue('Antivirus (pid 77)')
    vi.mocked(renameWithRetry).mockRejectedValueOnce(held()).mockRejectedValueOnce(held())
    await renameEngineDatabase('t', 'm.db').catch(() => {})
    await renameEngineDatabase('t', 'm.db').catch(() => {})
    expect(log.warn).toHaveBeenCalledTimes(1)
  })

  it('asks nobody when the swap works or fails for another reason', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(renameWithRetry).mockResolvedValueOnce()
    await renameEngineDatabase('t', 'm.db')
    vi.mocked(renameWithRetry).mockRejectedValueOnce(
      Object.assign(new Error('no space'), { code: 'ENOSPC' }),
    )
    await renameEngineDatabase('t', 'm.db').catch(() => {})
    expect(whoHolds).not.toHaveBeenCalled()
  })
})
