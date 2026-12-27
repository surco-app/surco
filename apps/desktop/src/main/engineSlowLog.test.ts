import log from 'electron-log/main'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { withEngineDatabase } from './engineLibrary'
import { sendLogsTo } from './threadLog'
import { readEngine } from './worker'
import { runWorkerJob } from './workerJobs'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('./workerJobs', () => ({ runWorkerJob: vi.fn() }))

const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const said = () => vi.mocked(log.warn).mock.calls.map(([line]) => String(line))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'performance'] })
  vi.mocked(log.warn).mockClear()
  sendLogsTo(log)
})
afterEach(() => vi.useRealTimers())

// «Surco gets stuck saving to Engine» came without a cause, and nothing in the log told a slow
// write from one waiting its turn. A warning, the least a report takes with it.
it('tells a write that waited its turn, once a minute, and keeps quiet about a quick one', async () => {
  const write = async (dbPath: string, ms: number) => {
    const done = withEngineDatabase(dbPath, () => later(ms))
    await vi.advanceTimersByTimeAsync(ms)
    await done
  }
  await write('/slow/m.db', 1900)
  expect(said()).toEqual([])
  const both = Promise.all([
    withEngineDatabase('/slow/m.db', () => later(1900)),
    withEngineDatabase('/slow/m.db', () => later(200)),
  ])
  await vi.advanceTimersByTimeAsync(2100)
  await both
  const line = 'Engine DJ write slow: waited 1900 ms for the writes before it, took 200 ms'
  expect(said()).toEqual([line])
  await write('/slow/m.db', 3000)
  expect(said()).toEqual([line])
  await vi.advanceTimersByTimeAsync(60_000)
  await write('/slow/m.db', 3000)
  expect(said()).toHaveLength(2)
})

it('names the read that kept the DJ waiting', async () => {
  vi.mocked(runWorkerJob).mockImplementation((async () => {
    await later(2500)
    return 3
  }) as never)
  const reading = readEngine('/lib', 'trackCount', undefined)
  await vi.waitFor(() => expect(runWorkerJob).toHaveBeenCalled())
  await vi.advanceTimersByTimeAsync(2500)
  await reading
  expect(said()).toEqual([
    expect.stringMatching(/^Engine DJ read slow: trackCount answered after \d+ ms$/),
  ])
})
