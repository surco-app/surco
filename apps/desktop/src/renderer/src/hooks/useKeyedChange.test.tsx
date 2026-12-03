// @vitest-environment jsdom
import { fireEvent, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useKeyedChange } from './useKeyedChange'

// A keystroke expects its answer on the next frame, so a surface opened or folded from the
// keyboard skips its motion. What decides it is the input that caused the change, read when
// the change lands: a key pressed later, with the surface already open, changes nothing.
describe('useKeyedChange', () => {
  it('reports a change that came right after a key', () => {
    fireEvent.pointerDown(window)
    const { result, rerender } = renderHook(({ v }) => useKeyedChange(v), {
      initialProps: { v: false },
    })
    expect(result.current).toBe(false)
    fireEvent.keyDown(window, { key: 'Enter' })
    rerender({ v: true })
    expect(result.current).toBe(true)
  })

  it('reports a change that came right after a pointer press as not keyed', () => {
    fireEvent.keyDown(window, { key: 'Enter' })
    const { result, rerender } = renderHook(({ v }) => useKeyedChange(v), {
      initialProps: { v: false },
    })
    fireEvent.pointerDown(window)
    rerender({ v: true })
    expect(result.current).toBe(false)
  })

  it('keeps its answer while the value stays, whatever is pressed after', () => {
    fireEvent.pointerDown(window)
    const { result, rerender } = renderHook(({ v }) => useKeyedChange(v), {
      initialProps: { v: false },
    })
    rerender({ v: true })
    fireEvent.keyDown(window, { key: 'Enter' })
    rerender({ v: true })
    expect(result.current).toBe(false)
  })
})
