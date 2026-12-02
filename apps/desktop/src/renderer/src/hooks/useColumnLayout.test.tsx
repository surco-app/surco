// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ColumnShares } from '../../../shared/types'
import { columnWidths } from '../lib/columnLayout'
import { useColumnLayout } from './useColumnLayout'

function setWindowWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
}

function pointerDown(clientX: number): React.PointerEvent {
  return { clientX, preventDefault: () => {} } as unknown as React.PointerEvent
}

function pointer(type: 'pointermove' | 'pointerup' | 'pointercancel', clientX: number): void {
  const event = new Event(type) as Event & { clientX: number }
  Object.defineProperty(event, 'clientX', { value: clientX })
  window.dispatchEvent(event)
}

function flushFrames(): void {
  act(() => vi.runAllTimers())
}

function setup(saved?: ColumnShares) {
  const onCommit = vi.fn<(shares: ColumnShares) => void>()
  const hook = renderHook(
    (props: { saved?: ColumnShares }) =>
      useColumnLayout({ hasTree: true, saved: props.saved, onCommit, railWidth: 76 }),
    { initialProps: { saved } },
  )
  return { ...hook, onCommit }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  setWindowWidth(1440)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useColumnLayout', () => {
  it('sizes the columns from the window minus the source rail and the two dividers', () => {
    const { result } = setup()
    expect(result.current.widths).toEqual(columnWidths(1362, true, undefined))
  })

  it('reads the saved shares, so a drag from an earlier session comes back', () => {
    const { result } = setup({ results: 0.25 })
    expect(result.current.widths.results).toBe(341)
  })

  it('follows the window as it is resized, keeping the proportions', () => {
    const { result } = setup()
    setWindowWidth(1728)
    act(() => window.dispatchEvent(new Event('resize')))
    flushFrames()
    expect(result.current.widths).toEqual(columnWidths(1650, true, undefined))
  })

  it('catches a resize that lands while the app is still mounting, as the window does on launch', () => {
    let reads = 0
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      get: () => (reads++ === 0 ? 1320 : 1280),
    })
    const { result } = setup()
    expect(result.current.widths).toEqual(columnWidths(1202, true, undefined))
  })

  it('commits a share, not a pixel width, when a drag ends', () => {
    const { result, onCommit } = setup()
    act(() => result.current.startResize('results', pointerDown(500)))
    act(() => pointer('pointermove', 520))
    flushFrames()
    expect(result.current.widths.results).toBe(320)
    act(() => pointer('pointerup', 520))
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit.mock.calls[0][0].results).toBeCloseTo(320 / 1362)
  })

  it('keeps the other saved shares when one column is dragged', () => {
    const { result, onCommit } = setup({ results: 0.3 })
    act(() => result.current.startResize('list', pointerDown(300)))
    act(() => pointer('pointermove', 340))
    act(() => pointer('pointerup', 340))
    expect(onCommit.mock.calls[0][0]).toEqual({ results: 0.3, list: 367 / 1362 })
  })

  it('ends the drag when the system cancels the pointer, so the col-resize cursor never sticks', () => {
    const { result } = setup()
    act(() => result.current.startResize('list', pointerDown(300)))
    expect(document.body.style.cursor).toBe('col-resize')
    act(() => pointer('pointercancel', 300))
    expect(document.body.style.cursor).toBe('')
  })

  // The divider holds the pointer captured for the drag. When the capture goes without a
  // pointerup (the window loses focus, the divider unmounts) the drag must end with it, or
  // the columns keep following a pointer the DJ already let go of.
  it('ends the drag when the divider loses the pointer capture without a pointerup', () => {
    const { result, onCommit } = setup()
    const before = result.current.widths.list
    act(() => result.current.startResize('list', pointerDown(300)))
    act(() => {
      document.body.dispatchEvent(new Event('lostpointercapture', { bubbles: true }))
    })
    expect(document.body.style.cursor).toBe('')
    act(() => pointer('pointermove', 400))
    flushFrames()
    expect(result.current.widths.list).toBe(before)
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('commits nothing for a click on the divider that moves nothing', () => {
    const { result, onCommit } = setup()
    act(() => result.current.startResize('list', pointerDown(300)))
    act(() => pointer('pointerup', 300))
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('commits a share for the double-click fit as well', () => {
    const { result, onCommit } = setup()
    act(() => result.current.fit('list', 49))
    expect(onCommit).toHaveBeenCalledWith({ list: 376 / 1362 })
  })

  it('saves the width the drag shows, so the form keeps its minimum on a wider window too', () => {
    const { result, onCommit } = setup()
    act(() => result.current.startResize('results', pointerDown(500)))
    act(() => pointer('pointermove', 600))
    flushFrames()
    const shown = result.current.widths
    expect(shown.form).toBe(460)
    act(() => pointer('pointerup', 600))
    expect(onCommit.mock.calls[0][0].results).toBeCloseTo(shown.results / 1362)
  })

  it.each(['results', 'list'] as const)(
    'saves nothing when the %s divider is dragged while the form is already at its floor',
    (column) => {
      setWindowWidth(1080)
      const { result, onCommit } = setup()
      const before = result.current.widths
      act(() => result.current.startResize(column, pointerDown(500)))
      act(() => pointer('pointermove', 600))
      flushFrames()
      expect(result.current.widths).toEqual(before)
      act(() => pointer('pointerup', 600))
      expect(onCommit).not.toHaveBeenCalled()
      expect(result.current.widths).toEqual(before)
    },
  )

  it.each(['results', 'list'] as const)(
    'saves nothing when the %s fit asks for room the form cannot give',
    (column) => {
      setWindowWidth(1080)
      const { result, onCommit } = setup()
      act(() => result.current.fit(column, 100))
      expect(onCommit).not.toHaveBeenCalled()
    },
  )

  it('leaves the width alone when the fit has nothing to measure', () => {
    const { result, onCommit } = setup()
    act(() => result.current.fit('list', 0))
    expect(onCommit).not.toHaveBeenCalled()
  })
})

// A narrower rail frees pixels; they must reach the columns, or the window would end in a
// dead strip on the right instead of a wider editor.
it('hands the room a narrower rail frees to the columns', () => {
  const onCommit = vi.fn<(shares: ColumnShares) => void>()
  const wide = renderHook(() =>
    useColumnLayout({ hasTree: true, saved: undefined, onCommit, railWidth: 76 }),
  )
  const narrow = renderHook(() =>
    useColumnLayout({ hasTree: true, saved: undefined, onCommit, railWidth: 52 }),
  )
  const sum = (w: { tree: number; list: number; results: number; form: number }): number =>
    w.tree + w.list + w.results + w.form
  expect(sum(narrow.result.current.widths) - sum(wide.result.current.widths)).toBe(24)
})
