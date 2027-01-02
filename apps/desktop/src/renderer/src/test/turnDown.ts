import { act } from '@testing-library/react'
import { vi } from 'vitest'

// rekordbox drops a save with only a notice: whoever listens to its queue hears that it went
// through and that the track is not among the written ones.
export function turnDown(track: string): void {
  for (const [program, cb] of vi.mocked(window.api.dj.onCueQueueApplied).mock.calls)
    if (program === 'rekordbox')
      act(() =>
        cb({ tracks: 0, changes: 0, notices: [{ code: 'cues-changed', track }], written: [] }),
      )
}
