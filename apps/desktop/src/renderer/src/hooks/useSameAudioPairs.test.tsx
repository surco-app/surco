// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSameAudioPairs } from './useSameAudioPairs'

const row = (id: string, title: string) => ({ id, artist: 'Ann', title, durationSec: 200 })
const locate = (id: string) => `/m/${id}`

const install = (sameAudio: (a: string, b: string) => Promise<boolean | null>) => {
  const fn = vi.fn(sameAudio)
  ;(window as unknown as { api: unknown }).api = { sameAudio: fn }
  return fn
}

afterEach(() => vi.restoreAllMocks())

describe('useSameAudioPairs', () => {
  it('hands over only the pairs the audio confirmed', async () => {
    const ask = install(async (_a, b) => b === '/m/b')
    const items = [row('a', 'Song'), row('b', 'Song (Remix)'), row('c', 'Song (Dub)')]
    const { result } = renderHook(() => useSameAudioPairs(items, locate))
    await waitFor(() => expect(result.current).toEqual([['a', 'b']]))
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(3))
  })

  // Each question decodes two files, often from a NAS: they wait for each other.
  it('asks one pair at a time', async () => {
    const answers: ((v: boolean) => void)[] = []
    const ask = install(() => new Promise((resolve) => answers.push(resolve)))
    const items = [row('a', 'Song'), row('b', 'Song (Remix)'), row('c', 'Song (Dub)')]
    renderHook(() => useSameAudioPairs(items, locate))
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1))
    await act(async () => answers[0](false))
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2))
  })

  // An edited title is judged by what it says now, and the pair already measured is kept.
  it('drops a pair whose title changed and does not ask again for the same one', async () => {
    const ask = install(async () => true)
    const { result, rerender } = renderHook(({ items }) => useSameAudioPairs(items, locate), {
      initialProps: { items: [row('a', 'Song'), row('b', 'Song (Remix)')] },
    })
    await waitFor(() => expect(result.current).toHaveLength(1))
    rerender({ items: [row('a', 'Song'), row('b', 'Song (Remix)')] })
    expect(result.current).toHaveLength(1)
    expect(ask).toHaveBeenCalledTimes(1)
    rerender({ items: [row('a', 'Song'), row('b', 'Tune')] })
    expect(result.current).toEqual([])
  })

  // A list still loading hands over new rows many times a second: the question under way must
  // go on, not be sent again beside itself.
  it('does not repeat a question under way when the list changes', async () => {
    const answers: ((v: boolean) => void)[] = []
    const ask = install(() => new Promise((resolve) => answers.push(resolve)))
    const pair = [row('a', 'Song'), row('b', 'Song (Remix)')]
    const { result, rerender } = renderHook(({ items, at }) => useSameAudioPairs(items, at), {
      initialProps: { items: pair, at: (id: string) => `/m/${id}` },
    })
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1))
    rerender({
      items: [...pair, row('d', 'Tune'), row('e', 'Tune (Dub)')],
      at: (id: string) => `/m/${id}`,
    })
    await act(async () => {})
    expect(ask).toHaveBeenCalledTimes(1)
    await act(async () => answers[0](true))
    expect(result.current).toEqual([['a', 'b']])
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2))
  })

  // The NAS was asleep when the list loaded.
  it('asks again on coming back to the window about a pair it could not read', async () => {
    const ask = install(async () => null)
    const items = [row('a', 'Song'), row('b', 'Song (Remix)')]
    const { result } = renderHook(() => useSameAudioPairs(items, locate))
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1))
    ask.mockResolvedValue(true)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(result.current).toEqual([['a', 'b']]))
  })

  // Converting a row points it at another file, which may be another recording.
  it('forgets what it knew of a row that points at another file', async () => {
    const ask = install(async () => true)
    const items = [row('a', 'Song'), row('b', 'Song (Remix)')]
    const { result, rerender } = renderHook(({ at }) => useSameAudioPairs(items, at), {
      initialProps: { at: locate },
    })
    await waitFor(() => expect(result.current).toHaveLength(1))
    ask.mockReturnValue(new Promise(() => {}))
    rerender({ at: (id: string) => `/new/${id}` })
    await waitFor(() => expect(result.current).toEqual([]))
  })

  // A copy Music holds without a file has nothing to compare.
  it('does not ask about a copy with no file', async () => {
    const ask = install(async () => true)
    const items = [row('a', 'Song'), row('b', 'Song (Remix)')]
    const { result } = renderHook(() => useSameAudioPairs(items, async () => ''))
    await act(async () => {})
    expect(ask).not.toHaveBeenCalled()
    expect(result.current).toEqual([])
  })
})
