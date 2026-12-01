// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSettled } from './useSettled'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('useSettled', () => {
  it('gives the first value at once, so nothing waits to be shown the first time', () => {
    const { result } = renderHook(() => useSettled(5, 250))
    expect(result.current).toBe(5)
  })

  // A burst of grid steps must cost one measurement, not one per step.
  it('keeps the old value through a burst of changes and gives the new one 250 ms after the last', () => {
    const { result, rerender } = renderHook(({ value }) => useSettled(value, 250), {
      initialProps: { value: 0 },
    })
    for (const value of [1, 2, 3]) {
      rerender({ value })
      act(() => {
        vi.advanceTimersByTime(100)
      })
    }
    expect(result.current).toBe(0)
    act(() => {
      vi.advanceTimersByTime(150)
    })
    expect(result.current).toBe(3)
  })
})
