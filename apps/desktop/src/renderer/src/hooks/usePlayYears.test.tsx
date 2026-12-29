// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DjApi } from '../../../shared/djApi'
import { createQueryClient } from '../lib/queryClient'
import { usePlayYears } from './usePlayYears'

afterEach(cleanup)

function setup(enabled: boolean, playYears: DjApi['playYears']) {
  ;(window as unknown as { api: unknown }).api = { dj: { playYears } }
  const client = createQueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => usePlayYears(enabled), { wrapper })
}

describe('usePlayYears', () => {
  it('asks Engine DJ for the years of its library, once', async () => {
    const playYears = vi.fn<DjApi['playYears']>(async () => [2026, 2023])
    const { result, rerender } = setup(true, playYears)
    expect(result.current).toBeUndefined()
    await waitFor(() => expect(result.current).toEqual([2026, 2023]))
    rerender()
    expect(playYears).toHaveBeenCalledExactlyOnceWith('engine')
  })

  it('asks no other program for its years', () => {
    const playYears = vi.fn<DjApi['playYears']>(async () => [2026])
    const { result } = setup(false, playYears)
    expect(result.current).toEqual([])
    expect(playYears).not.toHaveBeenCalled()
  })

  it('has no years when they cannot be read', async () => {
    const { result } = setup(true, async () => {
      throw new Error('locked')
    })
    await waitFor(() => expect(result.current).toEqual([]))
  })
})
