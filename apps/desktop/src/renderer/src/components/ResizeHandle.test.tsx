// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResizeHandle } from './ResizeHandle'

const setPointerCapture = vi.fn()

beforeEach(() => {
  setPointerCapture.mockClear()
  Element.prototype.setPointerCapture = setPointerCapture
  vi.stubGlobal(
    'PointerEvent',
    class extends MouseEvent {
      pointerId: number
      constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
        super(type, init)
        this.pointerId = init.pointerId ?? 0
      }
    },
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// A tooltip advertises a gesture. When the panel has nothing to fit to (an empty list),
// the caller drops the title so the divider never promises a double-click that can't do
// anything — the hover hint appears only when a title is actually passed.
describe('ResizeHandle', () => {
  it('shows no hover tooltip when no title is given', () => {
    vi.useFakeTimers()
    render(<ResizeHandle onPointerDown={vi.fn()} />)
    const handle = screen.getByRole('separator')
    fireEvent.pointerEnter(handle)
    fireEvent.pointerMove(handle, { clientX: 10, clientY: 10 })
    act(() => vi.advanceTimersByTime(500))
    expect(screen.queryByRole('tooltip')).toBeNull()
    vi.useRealTimers()
  })

  it('shows the hover tooltip when a title is given', () => {
    vi.useFakeTimers()
    render(<ResizeHandle onPointerDown={vi.fn()} title="Fit to content" />)
    const handle = screen.getByRole('separator')
    fireEvent.pointerEnter(handle)
    fireEvent.pointerMove(handle, { clientX: 10, clientY: 10 })
    act(() => vi.advanceTimersByTime(500))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Fit to content')
    vi.useRealTimers()
  })

  it('keeps its hint away for the whole drag, so it never floats over the panels being resized', () => {
    vi.useFakeTimers()
    render(<ResizeHandle onPointerDown={vi.fn()} title="Fit to content" />)
    const handle = screen.getByRole('separator')
    fireEvent.pointerDown(handle, { clientX: 10, clientY: 10 })
    fireEvent.pointerLeave(handle)
    fireEvent.pointerEnter(handle)
    fireEvent.pointerMove(handle, { clientX: 40, clientY: 10 })
    act(() => vi.advanceTimersByTime(500))
    expect(screen.queryByRole('tooltip')).toBeNull()

    fireEvent.pointerUp(window)
    act(() => vi.advanceTimersByTime(500))
    expect(screen.queryByRole('tooltip')).toBeNull()

    fireEvent.pointerLeave(handle)
    fireEvent.pointerEnter(handle)
    fireEvent.pointerMove(handle, { clientX: 40, clientY: 10 })
    act(() => vi.advanceTimersByTime(500))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Fit to content')
    vi.useRealTimers()
  })

  // Without capture the pointer leaves the divider as soon as it outruns it, and the rows
  // it crosses light up, show their hand cursor and prepare their tooltips mid-drag.
  it('captures the pointer on press so the drag stays on the divider', () => {
    render(<ResizeHandle onPointerDown={vi.fn()} />)
    fireEvent.pointerDown(screen.getByRole('separator'), { pointerId: 7 })
    expect(setPointerCapture).toHaveBeenCalledWith(7)
  })

  it.each(['lostPointerCapture', 'pointerCancel'] as const)(
    'ends the drag highlight on %s, even though no pointerup arrives',
    (name) => {
      render(<ResizeHandle onPointerDown={vi.fn()} />)
      const handle = screen.getByRole('separator')
      fireEvent.pointerDown(handle)
      expect(handle).toHaveAttribute('data-resizing', 'true')
      fireEvent[name](handle)
      expect(handle).not.toHaveAttribute('data-resizing')
    },
  )
})
