// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useHoldRepeat } from './useHoldRepeat'

const down = (shiftKey = false) => ({ button: 0, shiftKey }) as React.MouseEvent

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('useHoldRepeat', () => {
  it('steps once on press and then repeats after the first delay, faster each time', () => {
    const step = vi.fn()
    const { result } = renderHook(() => useHoldRepeat(step))
    act(() => result.current.onMouseDown(down()))
    expect(step).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(379))
    expect(step).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(1))
    expect(step).toHaveBeenCalledTimes(2)
    act(() => vi.advanceTimersByTime(70))
    expect(step).toHaveBeenCalledTimes(3)
  })

  it('stops on release, so letting go never leaves the grid drifting', () => {
    const step = vi.fn()
    const { result } = renderHook(() => useHoldRepeat(step))
    act(() => result.current.onMouseDown(down()))
    act(() => result.current.onMouseUp())
    act(() => vi.advanceTimersByTime(1000))
    expect(step).toHaveBeenCalledTimes(1)
  })

  it('stops when the pointer leaves the button', () => {
    const step = vi.fn()
    const { result } = renderHook(() => useHoldRepeat(step))
    act(() => result.current.onMouseDown(down()))
    act(() => result.current.onMouseLeave())
    act(() => vi.advanceTimersByTime(1000))
    expect(step).toHaveBeenCalledTimes(1)
  })

  it('stops when the mouse is released outside the button', () => {
    const step = vi.fn()
    const { result } = renderHook(() => useHoldRepeat(step))
    act(() => result.current.onMouseDown(down()))
    act(() => {
      window.dispatchEvent(new MouseEvent('mouseup'))
    })
    act(() => vi.advanceTimersByTime(1000))
    expect(step).toHaveBeenCalledTimes(1)
  })

  it('stops when the window loses focus, since the release would never arrive', () => {
    const step = vi.fn()
    const { result } = renderHook(() => useHoldRepeat(step))
    act(() => result.current.onMouseDown(down()))
    act(() => {
      window.dispatchEvent(new Event('blur'))
    })
    act(() => vi.advanceTimersByTime(1000))
    expect(step).toHaveBeenCalledTimes(1)
  })

  // A button disabled under the pointer may never get its mouseup, so being disabled is a
  // stop of its own.
  it('stops when the button becomes disabled mid hold', () => {
    const step = vi.fn()
    const { result, rerender } = renderHook(({ off }) => useHoldRepeat(step, off), {
      initialProps: { off: false },
    })
    act(() => result.current.onMouseDown(down()))
    rerender({ off: true })
    act(() => vi.advanceTimersByTime(1000))
    expect(step).toHaveBeenCalledTimes(1)
  })

  it('ignores the other mouse buttons', () => {
    const step = vi.fn()
    const { result } = renderHook(() => useHoldRepeat(step))
    act(() => result.current.onMouseDown({ button: 2, shiftKey: false } as React.MouseEvent))
    expect(step).not.toHaveBeenCalled()
  })

  it('steps once for a click that came from the keyboard and not for the click after a press', () => {
    const step = vi.fn()
    const { result } = renderHook(() => useHoldRepeat(step))
    act(() => result.current.onClick({ detail: 0, shiftKey: false } as React.MouseEvent))
    expect(step).toHaveBeenCalledTimes(1)
    act(() => result.current.onClick({ detail: 1, shiftKey: false } as React.MouseEvent))
    expect(step).toHaveBeenCalledTimes(1)
  })

  it('passes the shift key held at the press to every repeat', () => {
    const step = vi.fn()
    const { result } = renderHook(() => useHoldRepeat(step))
    act(() => result.current.onMouseDown(down(true)))
    act(() => vi.advanceTimersByTime(380))
    expect(step.mock.calls).toEqual([[true], [true]])
  })

  it('uses the latest step on each repeat, because the grid it reads moves between steps', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { result, rerender } = renderHook(({ step }) => useHoldRepeat(step), {
      initialProps: { step: first },
    })
    act(() => result.current.onMouseDown(down()))
    rerender({ step: second })
    act(() => vi.advanceTimersByTime(380))
    expect(second).toHaveBeenCalledTimes(1)
  })
})
