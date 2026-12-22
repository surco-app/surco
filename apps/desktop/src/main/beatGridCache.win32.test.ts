import { describe, expect, it, vi } from 'vitest'

vi.mock(
  'node:path',
  async () => (await vi.importActual<typeof import('node:path')>('node:path')).win32,
)
vi.mock('./analysisCache', () => ({
  BEAT_GRID_NAMESPACE: 'beat-grid',
  cachedAnalysis: (_namespace: string, _file: string, measure: () => Promise<unknown>) => measure(),
  peekAnalysis: async () => null,
  storeAnalysis: async () => {},
}))
vi.mock('./ffmpeg', () => ({ measureGridAudit: vi.fn(), measureBeatGrid: vi.fn() }))

import { analysisLimiter } from './analysisLimiter'
import { cachedBeatGrid, stopHearing } from './beatGridCache'

// rekordbox on Windows stores its files as C:/..., and the list hands the renderer that path
// spelled the Windows way: the review asked to stop a hearing no one had under that name, and
// the tracks it moved past kept their turns ahead of the one on screen.
describe('the hearings of a track the review left, on Windows', () => {
  it('give up their turn whichever way the slashes of the path go', async () => {
    const turn = vi
      .spyOn(analysisLimiter, 'run')
      .mockImplementation(
        (_task, _priority, signal) =>
          new Promise((_resolve, reject) =>
            signal?.addEventListener('abort', () => reject(signal.reason), { once: true }),
          ),
      )
    try {
      const fitting = cachedBeatGrid('C:/Music/a.wav')
      await vi.waitFor(() => expect(turn).toHaveBeenCalledTimes(1))
      stopHearing('C:\\Music\\a.wav')
      expect(turn.mock.calls[0][2]?.aborted).toBe(true)
      await expect(fitting).rejects.toThrow()
    } finally {
      turn.mockRestore()
    }
  })
})
