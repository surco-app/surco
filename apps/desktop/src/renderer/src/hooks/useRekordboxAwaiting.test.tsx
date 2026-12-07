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
})
