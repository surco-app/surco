// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createQueryClient } from '../lib/queryClient'
import { useMatchingPathPairsRead } from './useMatchingPathPairs'

afterEach(cleanup)

function read(matching: () => Promise<[string, string][]>) {
  ;(window as unknown as { api: unknown }).api = {
    matchingPairs: vi.fn().mockResolvedValue([]),
    dj: { matching: vi.fn(matching) },
  }
  const client = createQueryClient()
  return renderHook(() => useMatchingPathPairsRead(), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
}

// The section says a track has no pairs from this: said early, it is false of a paired one.
describe('useMatchingPathPairsRead', () => {
  it('waits for the pairs rekordbox holds too', async () => {
    let answer: (pairs: [string, string][]) => void = () => {}
    const { result } = read(() => new Promise((r) => (answer = r)))
    await waitFor(() => expect(window.api.dj.matching).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(result.current).toBe(false)
    answer([])
    await waitFor(() => expect(result.current).toBe(true))
  })
})
