// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { AwaitingState } from '../../../shared/types'
import { installApi } from '../test/api'
import { useRekordboxAwaiting } from './useRekordboxAwaiting'

const waiting: AwaitingState = { tracks: 1, withCues: 0, paths: ['/Music/Gowan.mp3'] }

describe('useRekordboxAwaiting', () => {
  it('reads the list once, follows the pushes and stops listening on unmount', async () => {
    let push: (s: AwaitingState) => void = () => undefined
    const off = vi.fn()
    const api = installApi()
    vi.mocked(api.dj.rekordboxAwaiting).mockResolvedValue(waiting)
    vi.mocked(api.dj.onRekordboxAwaitingChanged).mockImplementation((cb) => {
      push = cb
      return off
    })
    const { result, unmount } = renderHook(() => useRekordboxAwaiting())
    expect(result.current.tracks).toBe(0)
    await waitFor(() => expect(result.current).toEqual(waiting))
    act(() => push({ tracks: 0, withCues: 0, paths: [] }))
    expect(result.current.paths).toEqual([])
    unmount()
    expect(off).toHaveBeenCalled()
  })

  it('keeps a push that arrives before the first read, which was taken before the change', async () => {
    let push: (s: AwaitingState) => void = () => undefined
    let read: (s: AwaitingState) => void = () => undefined
    const api = installApi()
    vi.mocked(api.dj.rekordboxAwaiting).mockReturnValue(
      new Promise<AwaitingState>((resolve) => (read = resolve)),
    )
    vi.mocked(api.dj.onRekordboxAwaitingChanged).mockImplementation((cb) => {
      push = cb
      return () => undefined
    })
    const { result } = renderHook(() => useRekordboxAwaiting())
    const after = { tracks: 2, withCues: 1, paths: ['/Music/Gowan.mp3', '/Music/Vacation.mp3'] }
    act(() => push(after))
    await act(async () => read(waiting))
    expect(result.current).toEqual(after)
  })
})
