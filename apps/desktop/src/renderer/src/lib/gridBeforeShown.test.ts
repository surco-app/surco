import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GRID_BEFORE_HOLD_MS, gridBeforeShown } from './gridBeforeShown'

// The grid Cuadrar replaced, drawn for good under the new one, read as a grid twice over: it is
// shown a moment when a press lays a fit, and again only while the DJ points at Cuadrar.
describe('gridBeforeShown', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  let n = 0
  const track = () => `t${++n}`

  it('shows nothing until a press lays a fit', () => {
    expect(gridBeforeShown(track()).get()).toBe(false)
  })

  it('shows the grid a press replaced for a moment and lets it go by itself', () => {
    const shown = gridBeforeShown(track())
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
    const shown = gridBeforeShown(track())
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
    const shown = gridBeforeShown(track())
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
    const shown = gridBeforeShown(track())
    shown.subscribe(() => {})
    shown.flash()
    shown.point('hover', true)
    vi.advanceTimersByTime(GRID_BEFORE_HOLD_MS * 2)
    expect(shown.get()).toBe(true)
  })

  // Its own save mounts the editor anew a moment after the press: the moment goes on there, and
  // an editor opened on the track later shows nothing by itself.
  it('lets an editor mounted anew on the track finish the moment, and no more', () => {
    const id = track()
    gridBeforeShown(id).flash()
    vi.advanceTimersByTime(500)
    const again = gridBeforeShown(id)
    const told = vi.fn()
    again.subscribe(told)
    expect(again.get()).toBe(true)
    expect(gridBeforeShown(track()).get()).toBe(false)
    vi.advanceTimersByTime(GRID_BEFORE_HOLD_MS - 500)
    expect(again.get()).toBe(false)
    expect(told).toHaveBeenCalledTimes(1)
    expect(gridBeforeShown(id).get()).toBe(false)
  })

  it('tells no one once nobody listens', () => {
    const shown = gridBeforeShown(track())
    const told = vi.fn()
    const stop = shown.subscribe(told)
    shown.flash()
    stop()
    vi.advanceTimersByTime(GRID_BEFORE_HOLD_MS)
    expect(told).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})
