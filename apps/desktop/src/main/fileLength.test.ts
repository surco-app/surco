import { describe, expect, it, vi } from 'vitest'
import { analysisLimiter } from './analysisLimiter'
import { createFileLength } from './fileLength'

const setup = (peek: number | null, header: number | null, mtime = () => 1) => {
  const headerOf = vi.fn(async () => header)
  const limit = vi.fn()
  const fileLengthMs = createFileLength({
    peek: async () => peek,
    header: headerOf,
    limit: <T>(task: () => Promise<T>) => {
      limit()
      return task()
    },
    mtimeOf: async () => mtime(),
  })
  return { fileLengthMs, headerOf, limit }
}

describe('fileLengthMs', () => {
  it('takes the length of the wave Surco already drew, reading no header', async () => {
    const { fileLengthMs, headerOf } = setup(411.34, 300)
    expect(await fileLengthMs('/m/a.mp3')).toBe(411_340)
    expect(headerOf).not.toHaveBeenCalled()
  })

  // A file replaced in place has no wave of Surco's under its new key: without its length the
  // track is never told apart for the whole session, the very case the check is for.
  it("reads the file's header when Surco has drawn no wave of it, in its own queue", async () => {
    const { fileLengthMs, limit } = setup(null, 411.34)
    expect(await fileLengthMs('/m/a.mp3')).toBe(411_340)
    expect(limit).toHaveBeenCalledOnce()
  })

  // «Rejilla mal» reads every track of the list: each file's header is read once a session,
  // and again only once the file has changed.
  it('reads the header of one file once until the file changes', async () => {
    let mtime = 1
    const { fileLengthMs, headerOf } = setup(null, null, () => mtime)
    await Promise.all([fileLengthMs('/m/a.flac'), fileLengthMs('/m/a.flac')])
    expect(await fileLengthMs('/m/a.flac')).toBeNull()
    expect(headerOf).toHaveBeenCalledOnce()
    mtime = 2
    await fileLengthMs('/m/a.flac')
    expect(headerOf).toHaveBeenCalledTimes(2)
  })

  it('knows no length when neither the wave nor the header has one, or the file is gone', async () => {
    expect(await setup(null, null).fileLengthMs('/m/a.flac')).toBeNull()
    const gone = createFileLength({
      peek: async () => {
        throw new Error('gone')
      },
      header: async () => 300,
      limit: (task) => task(),
      mtimeOf: async () => {
        throw new Error('gone')
      },
    })
    expect(await gone('/m/a.flac')).toBeNull()
  })
})

// Opening a track reads its length: behind the sweep's decodes it waited seconds to minutes.
// A header read is one short ffprobe, queued only behind other header reads.
describe('fileLengthMs behind a full analysis queue', () => {
  it('reads the header without waiting for the decodes queued for the sweep', async () => {
    const hold = new Promise<void>(() => {})
    for (let i = 0; i < 64; i++) void analysisLimiter.run(() => hold, 'low')
    const fileLengthMs = createFileLength({
      peek: async () => null,
      header: async () => 411.34,
      mtimeOf: async () => 1,
    })
    expect(await fileLengthMs('/m/a.flac')).toBe(411_340)
  })
})
