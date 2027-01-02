// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { describe, expect, it, vi } from 'vitest'
import '../i18n'
import { onEdits } from '../lib/editRefused'
import { djReads, installApi, type ProgramReads } from '../test/api'
import { useMatchingSteps } from './useMatchingEdit'

describe('useMatchingSteps', () => {
  // An undo holds the ones after it: held by the open list, read again off a volume that hangs,
  // it would hold them for good.
  it('ends once the pair is written, though reading the open playlist again hangs', async () => {
    const playlist = vi.fn<ProgramReads['playlist']>().mockResolvedValueOnce([])
    playlist.mockReturnValue(new Promise(() => {}))
    const match = vi.fn<ProgramReads['match']>(async () => ({ applied: true }))
    installApi({ dj: djReads({ rekordbox: { playlist, match } }) })
    const client = new QueryClient()
    const { result } = renderHook(
      () => ({
        run: useMatchingSteps(),
        open: useQuery({
          queryKey: ['source-playlist', 'rekordbox', 'f'],
          queryFn: () => window.api.dj.playlist('rekordbox', 'f'),
        }).data,
      }),
      {
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    )
    await waitFor(() => expect(result.current.open).toEqual([]))
    const ended = vi.fn()
    await act(async () => {
      void result.current
        .run([{ action: 'add', pair: ['1', '2'], label: 'a · b', paths: null }])
        .then(ended)
    })
    await waitFor(() => expect(playlist).toHaveBeenCalledTimes(2))
    expect(match).toHaveBeenCalledOnce()
    expect(ended).toHaveBeenCalledWith({ applied: true })
  })

  // Unsaid, the DJ would believe the pair is in rekordbox.
  it('tells that rekordbox did not take the pair, and why', async () => {
    const match = vi.fn<ProgramReads['match']>(async () => ({
      applied: false,
      reason: 'read-only',
    }))
    installApi({ dj: djReads({ rekordbox: { match } }) })
    const refused = vi.fn()
    const stop = onEdits({ refused, saved: () => {} })
    const { result } = renderHook(() => useMatchingSteps(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
      ),
    })
    await act(async () => {
      await result.current([{ action: 'add', pair: ['1', '2'], label: 'a · b', paths: null }])
    })
    stop()
    expect(refused).toHaveBeenCalledExactlyOnceWith('rekordbox', 'read-only', undefined, undefined)
  })
})
