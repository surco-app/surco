import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GRID_BEFORE_HOLD_MS, gridBeforeShown } from './gridBeforeShown'

// The grid Cuadrar replaced, drawn for good under the new one, read as a grid twice over: it is
// shown a moment when a press lays a fit, and again only while the DJ points at Cuadrar.
describe('gridBeforeShown', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('shows nothing until a press lays a fit', () => {
    expect(gridBeforeShown().get()).toBe(false)
  })

  it('shows the grid a press replaced for a moment and lets it go by itself', () => {
    const shown = gridBeforeShown()
    const told = vi.fn()
    shown.subscribe(told)
    shown.flash()
    expect(shown.get()).toBe(true)
    expect(told).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(GRID_BEFORE_HOLD_MS - 1)
    expect(shown.get()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(shown.get()).toBe(false)
    expect(told).toHaveBeenCalledTimes(2)
  })

  it('gives a second press its own whole moment', () => {
    const shown = gridBeforeShown()
    shown.subscribe(() => {})
    shown.flash()
    vi.advanceTimersByTime(GRID_BEFORE_HOLD_MS - 500)
    shown.flash()
    vi.advanceTimersByTime(GRID_BEFORE_HOLD_MS - 1)
    expect(shown.get()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(shown.get()).toBe(false)
  })

  it('shows it at once while the pointer is on Cuadrar or its focus shows, and not after', () => {
    const shown = gridBeforeShown()
    const told = vi.fn()
    shown.subscribe(told)
    shown.point('hover', true)
    expect(shown.get()).toBe(true)
    shown.point('focus', true)
    shown.point('hover', false)
    expect(shown.get()).toBe(true)
    shown.point('focus', false)
    expect(shown.get()).toBe(false)
    expect(told).toHaveBeenCalledTimes(4)
  })

  it('keeps it while pointed at past the moment of the press', () => {
    const shown = gridBeforeShown()
    shown.subscribe(() => {})
    shown.flash()
    shown.point('hover', true)
    vi.advanceTimersByTime(GRID_BEFORE_HOLD_MS * 2)
    expect(shown.get()).toBe(true)
  })

  // Its own save mounts the editor anew a moment after the press: the wave drawn there listens
  // anew, and the moment goes on for it.
  it('goes on with the moment for a wave that listens anew, and no more', () => {
    const shown = gridBeforeShown()
    const stop = shown.subscribe(() => {})
    shown.flash()
    vi.advanceTimersByTime(500)
    stop()
    const told = vi.fn()
    shown.subscribe(told)
    expect(shown.get()).toBe(true)
    vi.advanceTimersByTime(GRID_BEFORE_HOLD_MS - 500)
    expect(shown.get()).toBe(false)
    expect(told).toHaveBeenCalledTimes(1)
  })

  it('tells no one once nobody listens', () => {
    const shown = gridBeforeShown()
    const told = vi.fn()
    const stop = shown.subscribe(told)
    shown.flash()
    stop()
    vi.advanceTimersByTime(GRID_BEFORE_HOLD_MS)
    expect(told).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  // The new grid moves into place only as an action lays it. Pointing at Cuadrar, the moment
  // running out, or a wave that listens anew lays nothing, and its lines stay where they are.
  it('tells that a grid was laid on each press alone', () => {
    const shown = gridBeforeShown()
    const laid = vi.fn()
    shown.subscribe(() => {})
    const stop = shown.onLaid(laid)
    shown.onLaid(() => {})
    shown.point('hover', true)
    shown.point('hover', false)
    expect(laid).not.toHaveBeenCalled()
    shown.flash()
    expect(laid).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(GRID_BEFORE_HOLD_MS)
    shown.onLaid(() => {})
    expect(laid).toHaveBeenCalledTimes(1)
    stop()
    shown.flash()
    expect(laid).toHaveBeenCalledTimes(1)
  })
})
