// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecorderLevels } from '../../../shared/recorder'
import { installApi } from '../test/api'
import { createFakeRecorder } from '../test/fakeRecorder'
import { useLevels, useRecorder } from './useRecorder'

let fake: ReturnType<typeof createFakeRecorder>
beforeEach(() => {
  fake = createFakeRecorder()
  installApi({ recorder: fake.api })
})

describe('useRecorder', () => {
  it('starts from the state main already has, as a window opened mid-recording does', async () => {
    fake.set({ phase: 'recording', seconds: 12 })
    const { result } = renderHook(() => useRecorder())
    await act(async () => {})
    expect(result.current.state).toMatchObject({ phase: 'recording', seconds: 12 })
  })

  it('does not go back to the state it asked for when a newer one came first', async () => {
    let answer: () => void = () => {}
    fake.api.state = () =>
      new Promise((resolve) => {
        const old = fake.state()
        answer = () => resolve(old)
      })
    const { result } = renderHook(() => useRecorder())
    act(() => fake.set({ phase: 'recording' }))
    await act(async () => answer())
    expect(result.current.state.phase).toBe('recording')
  })

  // Twenty times a second, it would redraw the whole window.
  it('keeps the last levels without rendering again', async () => {
    const render = vi.fn(() => useRecorder())
    const { result } = renderHook(render)
    await act(async () => {})
    const before = render.mock.calls.length
    act(() => {
      for (let i = 0; i < 20; i++) fake.levels([i / 20, 0], i / 20)
    })
    expect(render).toHaveBeenCalledTimes(before)
    expect(result.current.levels.current?.peaks[0]).toBe(0.95)
  })

  it('forgets the last levels when nothing is listened to any more', async () => {
    const { result } = renderHook(() => useRecorder())
    await act(async () => {})
    act(() => fake.levels([1, 1]))
    act(() => fake.set({ pair: 1 }))
    expect(result.current.levels.current).not.toBeNull()
    act(() => fake.set({ phase: 'off', problem: 'device' }))
    expect(result.current.levels.current).toBeNull()
  })

  it('leaves nothing listening when it goes', async () => {
    const { unmount } = renderHook(() => {
      const { levels } = useRecorder()
      useLevels(levels, () => {})
    })
    await act(async () => {})
    expect(fake.listeners()).toBeGreaterThan(0)
    unmount()
    expect(fake.listeners()).toBe(0)
  })
})

describe('useLevels', () => {
  it('draws the last levels at once, and then each one that comes', () => {
    const last: RecorderLevels = { peaks: [0.5, 0.5], peak: 0.5, seconds: 1 }
    const draw = vi.fn()
    const levels = { current: last }
    renderHook(() => useLevels(levels, draw))
    expect(draw.mock.calls).toEqual([[last]])
    act(() => fake.levels([0.1, 0.1], 2))
    expect(draw).toHaveBeenLastCalledWith({ peaks: [0.1, 0.1], peak: 0.1, seconds: 2 })
  })

  it('goes on for the others when one of them leaves', () => {
    const draw = vi.fn()
    const levels = { current: null }
    const gone = renderHook(() => useLevels(levels, () => {}))
    renderHook(() => useLevels(levels, draw))
    expect(fake.listeners()).toBe(1)
    gone.unmount()
    act(() => fake.levels([0.1, 0.1]))
    expect(draw).toHaveBeenCalledTimes(1)
  })
})
