// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LoudnessResult } from '../../../shared/types'
import { createQueryClient } from '../lib/queryClient'
import { useConversionLevels } from './useConversionLevels'

afterEach(cleanup)

const loudness = { integratedLufs: -12, truePeakDb: -3 } as LoudnessResult

// A file the scan does not split into lanes, whose drawn wave tops out at -6 dB.
function mountUnsplit(channels: number) {
  const api = {
    waveformScan: vi.fn().mockResolvedValue({ clipped: [] }),
    properties: vi.fn().mockResolvedValue({ channels }),
    waveform: vi.fn().mockResolvedValue({ peaks: [0.1, 0.5], rms: [0, 0], durationSec: 10 }),
    cancelAnalysis: vi.fn(),
  }
  ;(window as unknown as { api: unknown }).api = api
  const client = createQueryClient()
  const wrapper = ({ children }: { children: React.ReactNode }): React.JSX.Element => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => useConversionLevels('/m/a.wav', loudness, true, undefined, undefined), {
    wrapper,
  })
}

describe('useConversionLevels', () => {
  it('reads the loudest sample of a mono file off its wave', async () => {
    const { result } = mountUnsplit(1)
    await waitFor(() => expect(result.current?.samplePeakDb).toBeCloseTo(-6.0206, 3))
  })

  // The wave mixes the six channels, so the loudest one stands lower in it than in the file
  // and the gain announced would be more than the one applied.
  it('takes the true peak of a surround file, never its mixed wave', async () => {
    const { result } = mountUnsplit(6)
    await waitFor(() => expect(result.current?.samplePeakDb).not.toBeNull())
    expect(result.current?.samplePeakDb).toBe(-3)
  })
})
