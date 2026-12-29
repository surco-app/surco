// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { fakePrepare } from '../test/prepare'
import { usePreparedLists } from './usePreparedLists'

afterEach(cleanup)

describe('usePreparedLists', () => {
  // The list is also written outside this window (a conversion moves a path), and the tree
  // would keep counting what is no longer there.
  it('reads the lists again when a change is announced', async () => {
    const prepare = fakePrepare({ rekordbox: [{ path: '/m/a.flac' }] })
    ;(window as unknown as { api: unknown }).api = { prepare }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => usePreparedLists(), { wrapper })
    await waitFor(() => expect(result.current.rekordbox).toHaveLength(1))
    await act(async () => {
      await prepare.add('rekordbox', [{ path: '/m/b.flac' }])
    })
    await waitFor(() => expect(result.current.rekordbox).toHaveLength(2))
  })
})
