import { describe, expect, it } from 'vitest'
import {
  GRID_SLIDE_MAX_PX,
  GRID_SLIDE_SPREAD_PX,
  gridLaidMotion,
  translateXOf,
} from './gridLaid'

const gridOf = (firstMs: number, beatMs: number, n = 64) =>
  Array.from({ length: n }, (_, i) => ({ ms: firstMs + i * beatMs, beat: (i % 4) + 1 }))
const PX_PER_MS = 0.05

// Cuadrar moves the grid tens of times a day: the new lines slide from where the old ones stood
// only when the eye can follow them there, all as one and by a little. Anything else reads as
// another grid, and fading it in says so without sending the lines across the wave.
describe('gridLaidMotion', () => {
  it('slides the new lines from where the old ones stood when all moved by the same little', () => {
    const before = gridOf(0, 500)
    const after = gridOf(46, 500)
    expect(gridLaidMotion(after.slice(4, 36), before, PX_PER_MS)).toEqual({
      slidePx: -46 * PX_PER_MS,
    })
  })

  it('slides them the other way when the fit moved the grid back', () => {
    const motion = gridLaidMotion(gridOf(0, 500).slice(4, 36), gridOf(120, 500), PX_PER_MS)
    expect(motion).toEqual({ slidePx: 120 * PX_PER_MS })
  })

  it('still slides lines that part by up to a pixel along the window', () => {
    const before = gridOf(0, 500)
    const spreadMs = GRID_SLIDE_SPREAD_PX / PX_PER_MS
    const after = gridOf(40, 500 + (spreadMs * 0.9) / 31).slice(0, 32)
    const motion = gridLaidMotion(after, before, PX_PER_MS)
    expect(motion).not.toBe('fade')
    expect(motion).not.toBeNull()
  })

  // A new tempo opens the lines like a fan: no one slide carries each to its place.
  it('fades lines that part by more than a pixel along the window', () => {
    const before = gridOf(0, 500)
    const after = gridOf(40, 503).slice(0, 32)
    expect(gridLaidMotion(after, before, PX_PER_MS)).toBe('fade')
  })

  it('slides a move of the largest size it allows, and fades one past it', () => {
    const before = gridOf(0, 500)
    const zoomed = 0.2
    const atMost = GRID_SLIDE_MAX_PX / zoomed
    const motion = gridLaidMotion(gridOf(atMost, 500).slice(4, 36), before, zoomed)
    expect(motion !== null && motion !== 'fade' && motion.slidePx).toBeCloseTo(-GRID_SLIDE_MAX_PX)
    expect(gridLaidMotion(gridOf(atMost + 20, 500).slice(4, 36), before, zoomed)).toBe('fade')
  })

  // A bar moved by a whole beat leaves every beat line where one stood, but the red bar lines
  // jump a beat: sliding by the beats' zero would tell the bars stood still.
  it('fades a grid whose bars moved by a beat though its beats line up', () => {
    const before = gridOf(0, 500)
    const after = before.map((b) => ({ ms: b.ms, beat: (b.beat % 4) + 1 }))
    expect(gridLaidMotion(after.slice(4, 36), before, PX_PER_MS)).toBe('fade')
  })

  // Past half a beat each beat line lies nearer the old line after it, while each bar line still
  // lies nearer the old bar before it: the two part by a whole beat, and no one slide is true.
  it('fades a move past half a beat', () => {
    const before = gridOf(0, 500)
    expect(gridLaidMotion(gridOf(260, 500).slice(4, 36), before, PX_PER_MS)).toBe('fade')
  })

  it('fades lines with no old grid to come from', () => {
    expect(gridLaidMotion(gridOf(0, 500).slice(0, 8), [], PX_PER_MS)).toBe('fade')
  })

  it('moves nothing with no line on screen', () => {
    expect(gridLaidMotion([], gridOf(0, 500), PX_PER_MS)).toBeNull()
  })
})

// A slide caught halfway goes on from where the lines are on screen, read as the browser
// computes it, so a second press never makes them jump.
describe('translateXOf', () => {
  it('reads the horizontal move of a computed transform', () => {
    expect(translateXOf('matrix(1, 0, 0, 1, -7.5, 0)')).toBe(-7.5)
    expect(translateXOf('matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3.25, 0, 0, 1)')).toBe(3.25)
    expect(translateXOf('translateX(12px)')).toBe(12)
  })

  it('reads no move where there is no transform', () => {
    expect(translateXOf('none')).toBe(0)
    expect(translateXOf('')).toBe(0)
  })
})
