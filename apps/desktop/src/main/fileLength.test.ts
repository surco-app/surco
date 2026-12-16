import { describe, expect, it, vi } from 'vitest'
import { fileLengthMs } from './fileLength'

describe('fileLengthMs', () => {
  it('takes the length of the wave Surco already drew, reading no header', async () => {
    const probe = vi.fn(async () => 300)
    expect(await fileLengthMs('/m/a.mp3', { peek: async () => 411.34, probe })).toBe(411_340)
    expect(probe).not.toHaveBeenCalled()
  })

  // A file replaced in place has no wave of Surco's under its new key: without its length the
  // track is never told apart for the whole session, the very case the check is for.
  it("reads the file's header when Surco has drawn no wave of it", async () => {
    expect(
      await fileLengthMs('/m/a.mp3', { peek: async () => null, probe: async () => 411.34 }),
    ).toBe(411_340)
  })

  it('knows no length when neither has one', async () => {
    const failing = async (): Promise<number | null> => {
      throw new Error('gone')
    }
    expect(await fileLengthMs('/m/a.mp3', { peek: failing, probe: async () => null })).toBeNull()
    expect(await fileLengthMs('/m/a.mp3', { peek: async () => null, probe: failing })).toBeNull()
  })
})
