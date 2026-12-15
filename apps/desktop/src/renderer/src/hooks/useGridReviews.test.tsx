// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { installApi } from '../test/api'
import { useGridReviews } from './useGridReviews'

afterEach(cleanup)

const ASIDE: GridReviewEntry = {
  contentId: '201',
  path: '/m/club.wav',
  label: 'Club Robbers',
  at: 5,
  state: { kind: 'aside', reason: { kind: 'unsaved' } },
}

const storeApi = (over: Partial<Api['gridReviews']>): Api['gridReviews'] => ({
  list: async () => ({ entries: [], accepted: {} }),
  add: async () => {},
  remove: async () => {},
  accept: async () => {},
  onChanged: () => () => {},
  ...over,
})

const hook = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => useGridReviews(), { wrapper })
}

describe('useGridReviews', () => {
  // The To review list is memoized on this; a fresh empty value on each render while the
  // store is still being read would rebuild it on every render.
  it('hands back the same empty reviews on every render until the store is read', () => {
    installApi({ gridReviews: storeApi({ list: () => new Promise(() => {}) }) })
    const { result, rerender } = hook()
    const first = result.current
    rerender()
    expect(first).toEqual({ entries: [], accepted: {} })
    expect(result.current).toBe(first)
  })

  it('reads the store again when the main process changes it, so a grid put back leaves To review', async () => {
    let changed = () => {}
    const list = vi
      .fn<Api['gridReviews']['list']>()
      .mockResolvedValueOnce({ entries: [ASIDE], accepted: {} })
      .mockResolvedValueOnce({ entries: [], accepted: { '201': 'g1' } })
    installApi({
      gridReviews: storeApi({
        list,
        onChanged: (cb) => {
          changed = cb
          return () => {}
        },
      }),
    })
    const { result } = hook()
    await waitFor(() => expect(result.current.entries).toEqual([ASIDE]))
    act(() => changed())
    await waitFor(() => expect(result.current).toEqual({ entries: [], accepted: { '201': 'g1' } }))
  })
})
