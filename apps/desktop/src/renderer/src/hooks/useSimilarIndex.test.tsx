// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SimilarStatus } from '../../../shared/similar'
import { installApi } from '../test/api'
import { useSimilarIndex } from './useSimilarIndex'
import { useSimilarStatus } from './useSimilarStatus'

const ONE = ['/a']
const TWO = ['/a', '/b']
const THREE = ['/a', '/b', '/c']

afterEach(() => vi.restoreAllMocks())

const wrapperOf =
  (client: QueryClient) =>
  ({ children }: { children: React.ReactNode }): React.JSX.Element => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
const wrapper = wrapperOf(new QueryClient())

function setup(over: {
  status?: SimilarStatus
  missing?: string[]
  compute?: (path: string) => Promise<boolean>
  djApp?: boolean
}) {
  let push: (s: SimilarStatus) => void = () => {}
  let focus: (f: boolean) => void = () => {}
  const unsubscribe = vi.fn()
  const compute = vi.fn(over.compute ?? (async () => true))
  const missing = vi.fn(async () => over.missing ?? [])
  installApi({
    similar: {
      status: async () => over.status ?? { state: 'ready' },
      onStatus: (cb: (s: SimilarStatus) => void) => {
        push = cb
        return unsubscribe
      },
      enable: async () => ({ state: 'off' as const }),
      disable: async () => {},
      compute,
      missing,
      rank: async () => [],
    },
    djAppRunning: async () => over.djApp ?? false,
    onWindowFocus: (cb: (focused: boolean) => void) => {
      focus = cb
      return () => {}
    },
  } as never)
  return {
    compute,
    missing,
    unsubscribe,
    push: (s: SimilarStatus) => push(s),
    focus: (f: boolean) => focus(f),
  }
}

describe('useSimilarStatus', () => {
  it('follows the engine state and stops listening on unmount', async () => {
    const api = setup({ status: { state: 'off' } })
    const { result, unmount } = renderHook(() => useSimilarStatus())
    expect(result.current).toEqual({ state: 'unknown' })
    await waitFor(() => expect(result.current).toEqual({ state: 'off' }))
    act(() => api.push({ state: 'ready' }))
    expect(result.current).toEqual({ state: 'ready' })
    unmount()
    expect(api.unsubscribe).toHaveBeenCalled()
  })
})

describe('useSimilarIndex', () => {
  it('computes only the tracks without an embedding, one at a time, and reports progress', async () => {
    let release: () => void = () => {}
    const api = setup({
      missing: ['/a', '/b'],
      compute: () =>
        new Promise<boolean>((r) => {
          release = () => r(true)
        }),
    })
    const { result } = renderHook(() => useSimilarIndex('traktor', THREE), { wrapper })
    await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(1))
    expect(api.compute).toHaveBeenCalledWith('/a')
    expect(result.current.progress).toEqual({ done: 0, total: 2 })
    await act(async () => release())
    await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(2))
    expect(api.compute).toHaveBeenLastCalledWith('/b')
    await act(async () => release())
    await waitFor(() => expect(result.current.progress).toBeNull())
  })

  it('does nothing while the engine is not ready, so no track is listened to before the download verifies', async () => {
    const api = setup({ status: { state: 'off' }, missing: ['/a'] })
    const { result } = renderHook(() => useSimilarIndex('traktor', ONE), { wrapper })
    await new Promise((r) => setTimeout(r, 20))
    expect(api.missing).not.toHaveBeenCalled()
    expect(result.current.progress).toBeNull()
  })

  it('does nothing in the Tracks tab, where no paths are given', async () => {
    const api = setup({ missing: ['/a'] })
    renderHook(() => useSimilarIndex(null, undefined), { wrapper })
    await new Promise((r) => setTimeout(r, 20))
    expect(api.missing).not.toHaveBeenCalled()
  })

  it('pauses while the window is hidden and a DJ app is running, so the sweep never competes with a set', async () => {
    let release: () => void = () => {}
    const api = setup({
      djApp: true,
      missing: ['/a', '/b'],
      compute: () =>
        new Promise<boolean>((r) => {
          release = () => r(true)
        }),
    })
    renderHook(() => useSimilarIndex('traktor', TWO), { wrapper })
    await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(1))
    act(() => api.focus(false))
    await new Promise((r) => setTimeout(r, 20))
    await act(async () => release())
    await new Promise((r) => setTimeout(r, 20))
    expect(api.compute).toHaveBeenCalledTimes(1)
    act(() => api.focus(true))
    await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(2))
  })

  it('keeps going while the window is hidden if no DJ app is running', async () => {
    let release: () => void = () => {}
    const api = setup({
      djApp: false,
      missing: ['/a', '/b'],
      compute: () =>
        new Promise<boolean>((r) => {
          release = () => r(true)
        }),
    })
    renderHook(() => useSimilarIndex('traktor', TWO), { wrapper })
    await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(1))
    act(() => api.focus(false))
    await new Promise((r) => setTimeout(r, 20))
    await act(async () => release())
    await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(2))
  })

  it('stops the run when the paths change and starts over on the new ones', async () => {
    let release: () => void = () => {}
    const api = setup({
      missing: ['/a', '/b'],
      compute: () =>
        new Promise<boolean>((r) => {
          release = () => r(true)
        }),
    })
    const first = ['/a', '/b']
    const { rerender } = renderHook(({ p }) => useSimilarIndex('traktor', p), {
      initialProps: { p: first },
      wrapper,
    })
    await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(1))
    rerender({ p: ['/z'] })
    await act(async () => release())
    await waitFor(() => expect(api.missing).toHaveBeenCalledTimes(2))
    expect(api.compute.mock.calls.filter(([p]) => p === '/b')).toHaveLength(0)
  })

  // Every read of the collection hands over a new array with the same tracks; starting over
  // would ask the main process again and restart the progress from zero each time.
  it('keeps going when the same paths come back in a new array', async () => {
    let release: () => void = () => {}
    const api = setup({
      missing: ['/a', '/b'],
      compute: () =>
        new Promise<boolean>((r) => {
          release = () => r(true)
        }),
    })
    const { rerender } = renderHook(({ p }) => useSimilarIndex('traktor', p), {
      initialProps: { p: ['/a', '/b'] },
      wrapper,
    })
    await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(1))
    rerender({ p: ['/b', '/a'] })
    await act(async () => release())
    await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(2))
    expect(api.missing).toHaveBeenCalledTimes(1)
    expect(api.compute).toHaveBeenLastCalledWith('/b')
  })

  // App renders many times between two reads of the collection; comparing ten thousand paths
  // on each of those renders is wasted work once the reread was found to hold the same tracks.
  it('compares a reread collection once, not again on every later render', async () => {
    setup({})
    let reads = 0
    const reread = new Proxy(['/b', '/a'], {
      get(target, key, receiver) {
        reads++
        return Reflect.get(target, key, receiver)
      },
    })
    const { rerender } = renderHook(({ p }) => useSimilarIndex('traktor', p), {
      initialProps: { p: ['/a', '/b'] as readonly string[] },
      wrapper,
    })
    rerender({ p: reread })
    expect(reads).toBeGreaterThan(0)
    reads = 0

    rerender({ p: reread })
    rerender({ p: reread })

    expect(reads).toBe(0)
  })

  // The DJ pressed Stop on this tab's listening; a reread of its collection on the next window
  // focus is not the DJ asking for it again. Another tab is.
  it('stays stopped for the tab when its collection is read again, and runs in another tab', async () => {
    const api = setup({ missing: ['/a', '/b'], compute: () => new Promise<boolean>(() => {}) })
    const { result, rerender } = renderHook(({ s, p }) => useSimilarIndex(s, p), {
      initialProps: { s: 'traktor', p: ['/a', '/b'] },
      wrapper,
    })
    await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(1))
    act(() => result.current.stop())
    rerender({ s: 'traktor', p: ['/a', '/b', '/c'] })
    await new Promise((r) => setTimeout(r, 20))
    expect(api.missing).toHaveBeenCalledTimes(1)
    rerender({ s: 'rekordbox', p: ['/x'] })
    await waitFor(() => expect(api.missing).toHaveBeenCalledTimes(2))
    rerender({ s: 'traktor', p: ['/a', '/b'] })
    await new Promise((r) => setTimeout(r, 20))
    expect(api.missing).toHaveBeenCalledTimes(2)
  })

  it('stops for good when asked, so Stop is not undone by the next render', async () => {
    let release: () => void = () => {}
    const api = setup({
      missing: ['/a', '/b'],
      compute: () =>
        new Promise<boolean>((r) => {
          release = () => r(true)
        }),
    })
    const paths = ['/a', '/b']
    const { result } = renderHook(() => useSimilarIndex('traktor', paths), { wrapper })
    await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(1))
    act(() => result.current.stop())
    await act(async () => release())
    await new Promise((r) => setTimeout(r, 20))
    expect(api.compute).toHaveBeenCalledTimes(1)
    expect(result.current.progress).toBeNull()
  })

  it('stops when the engine goes off', async () => {
    let release: () => void = () => {}
    const api = setup({
      missing: ['/a', '/b'],
      compute: () =>
        new Promise<boolean>((r) => {
          release = () => r(true)
        }),
    })
    const paths = ['/a', '/b']
    const { result } = renderHook(() => useSimilarIndex('traktor', paths), { wrapper })
    await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(1))
    act(() => api.push({ state: 'off' }))
    await act(async () => release())
    await new Promise((r) => setTimeout(r, 20))
    expect(api.compute).toHaveBeenCalledTimes(1)
    expect(result.current.progress).toBeNull()
  })

  describe('refreshing the similar lists while the index fills', () => {
    const many = Array.from({ length: 12 }, (_, i) => `/t${i}`)

    function seeded() {
      const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
      const empty = vi.fn(async () => [] as string[])
      const full = vi.fn(async () => ['x'])
      return { client, empty, full }
    }

    async function mountLists(
      client: QueryClient,
      empty: () => Promise<string[]>,
      full: () => Promise<string[]>,
    ) {
      const { useQuery } = await import('@tanstack/react-query')
      renderHook(
        () => {
          useQuery({ queryKey: ['similar', 'empty'], queryFn: empty })
          useQuery({ queryKey: ['similar', 'full'], queryFn: full })
        },
        { wrapper: wrapperOf(client) },
      )
    }

    it('refetches a list cached empty after a batch of computes, since new vectors may now fill it', async () => {
      const { client, empty, full } = seeded()
      let release: () => void = () => {}
      const api = setup({
        missing: many,
        compute: () =>
          new Promise<boolean>((r) => {
            release = () => r(true)
          }),
      })
      await mountLists(client, empty, full)
      await waitFor(() => expect(empty).toHaveBeenCalledTimes(1))
      renderHook(() => useSimilarIndex('traktor', many), { wrapper: wrapperOf(client) })
      for (let i = 1; i <= 10; i++) {
        await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(i))
        await act(async () => release())
      }
      await waitFor(() => expect(empty).toHaveBeenCalledTimes(2))
      expect(full).toHaveBeenCalledTimes(1)
    })

    it('leaves a list that already has tracks alone mid-run, so it never reshuffles under the pointer', async () => {
      const { client, empty, full } = seeded()
      let release: () => void = () => {}
      const api = setup({
        missing: many,
        compute: () =>
          new Promise<boolean>((r) => {
            release = () => r(true)
          }),
      })
      await mountLists(client, empty, full)
      await waitFor(() => expect(full).toHaveBeenCalledTimes(1))
      renderHook(() => useSimilarIndex('traktor', many), { wrapper: wrapperOf(client) })
      for (let i = 1; i <= 11; i++) {
        await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(i))
        await act(async () => release())
      }
      await new Promise((r) => setTimeout(r, 20))
      expect(full).toHaveBeenCalledTimes(1)
    })

    it('refetches every list when the run ends, so the final ranking replaces the partial one', async () => {
      const { client, empty, full } = seeded()
      let release: () => void = () => {}
      const api = setup({
        missing: ['/a', '/b'],
        compute: () =>
          new Promise<boolean>((r) => {
            release = () => r(true)
          }),
      })
      await mountLists(client, empty, full)
      await waitFor(() => expect(full).toHaveBeenCalledTimes(1))
      renderHook(() => useSimilarIndex('traktor', TWO), { wrapper: wrapperOf(client) })
      for (let i = 1; i <= 2; i++) {
        await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(i))
        await act(async () => release())
      }
      await waitFor(() => expect(full).toHaveBeenCalledTimes(2))
      expect(empty).toHaveBeenCalledTimes(2)
    })

    // The fit scores are cached for good like the lists, so a fingerprint stored later reaches
    // them only through this invalidation.
    describe('the fit scores', () => {
      async function mountFits(
        client: QueryClient,
        bare: () => Promise<unknown>,
        rich: () => Promise<unknown>,
      ) {
        const { useQuery } = await import('@tanstack/react-query')
        renderHook(
          () => {
            useQuery({ queryKey: ['fit', '/ref', 'bare'], queryFn: bare })
            useQuery({ queryKey: ['fit', '/ref', 'rich'], queryFn: rich })
          },
          { wrapper: wrapperOf(client) },
        )
      }
      const fits = () => ({
        bare: vi.fn(async () => ({ seedVocal: null, rows: [] })),
        rich: vi.fn(async () => ({ seedVocal: false, rows: [{ id: '/a', vocal: true }] })),
      })

      it('refetches every fit when the run ends, so the new fingerprints count in the score', async () => {
        const { client } = seeded()
        const { bare, rich } = fits()
        let release: () => void = () => {}
        const api = setup({
          missing: ['/a', '/b'],
          compute: () =>
            new Promise<boolean>((r) => {
              release = () => r(true)
            }),
        })
        await mountFits(client, bare, rich)
        await waitFor(() => expect(rich).toHaveBeenCalledTimes(1))
        renderHook(() => useSimilarIndex('traktor', TWO), { wrapper: wrapperOf(client) })
        for (let i = 1; i <= 2; i++) {
          await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(i))
          await act(async () => release())
        }
        await waitFor(() => expect(rich).toHaveBeenCalledTimes(2))
        expect(bare).toHaveBeenCalledTimes(2)
      })

      it('refetches a fit that came back with no rows mid-run and leaves one with rows alone', async () => {
        const { client } = seeded()
        const { bare, rich } = fits()
        let release: () => void = () => {}
        const api = setup({
          missing: many,
          compute: () =>
            new Promise<boolean>((r) => {
              release = () => r(true)
            }),
        })
        await mountFits(client, bare, rich)
        await waitFor(() => expect(rich).toHaveBeenCalledTimes(1))
        renderHook(() => useSimilarIndex('traktor', many), { wrapper: wrapperOf(client) })
        for (let i = 1; i <= 10; i++) {
          await waitFor(() => expect(api.compute).toHaveBeenCalledTimes(i))
          await act(async () => release())
        }
        await waitFor(() => expect(bare).toHaveBeenCalledTimes(2))
        expect(rich).toHaveBeenCalledTimes(1)
      })
    })
  })
})
