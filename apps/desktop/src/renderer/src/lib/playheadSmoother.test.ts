import { describe, expect, it } from 'vitest'
import { playheadSmoother } from './playheadSmoother'

const FRAME = 1000 / 60

// The element's time, as Chromium updates it: in steps of its audio callbacks, not every frame.
const stepped = (atMs: number, stepMs: number) => Math.floor(atMs / stepMs) * stepMs

describe('playheadSmoother', () => {
  // Read straight from the element, the editor's wave moved 11 to 23 ms in a 16.7 ms frame
  // (measured): it shuddered where a DJ's eye follows it.
  it('moves by the time between frames while the readings step unevenly', () => {
    const smooth = playheadSmoother()
    const shown: number[] = []
    for (let i = 0; i < 240; i++) {
      const at = i * FRAME
      shown.push(smooth.at(64000 + stepped(at, 23.2), at, 1))
    }
    const moves = shown.slice(60).map((ms, i) => ms - shown[59 + i])
    for (const m of moves) expect(Math.abs(m - FRAME)).toBeLessThan(2)
  })

  it('stays with the sound, never drifting from the readings', () => {
    const smooth = playheadSmoother()
    let shown = 0
    for (let i = 0; i < 3600; i++) shown = smooth.at(stepped(i * FRAME * 1.002, 11.6), i * FRAME, 1)
    expect(Math.abs(shown - 3599 * FRAME * 1.002)).toBeLessThan(15)
  })

  it('moves at the rate the track plays', () => {
    const smooth = playheadSmoother()
    smooth.at(1000, 0, 1.06)
    const next = smooth.at(1000 + FRAME * 1.06, FRAME, 1.06)
    expect(next).toBeCloseTo(1000 + FRAME * 1.06, 6)
  })

  it('lands at once on a reading far from where it was going, as a jump is', () => {
    const smooth = playheadSmoother()
    smooth.at(64000, 0, 1)
    expect(smooth.at(96000, FRAME, 1)).toBe(96000)
  })

  it('never moves back while the readings go forward', () => {
    const smooth = playheadSmoother()
    let last = smooth.at(0, 0, 1)
    for (let i = 1; i < 120; i++) {
      const at = i * FRAME
      const now = smooth.at(stepped(at, 40), at, 1)
      expect(now).toBeGreaterThanOrEqual(last)
      last = now
    }
  })

  // A stalled stream (a NAS that waits for data) holds its time while it still plays: carried on
  // the frames, the wave ran ahead and fell back again and again for as long as it waited.
  it('holds close to a reading that stops moving, never running away and falling back', () => {
    const smooth = playheadSmoother()
    for (let i = 0; i < 60; i++) smooth.at(64000 + stepped(i * FRAME, 23.2), i * FRAME, 1)
    const stalledAt = 64000 + stepped(59 * FRAME, 23.2)
    let last = smooth.at(stalledAt, 60 * FRAME, 1)
    for (let i = 61; i < 180; i++) {
      const now = smooth.at(stalledAt, i * FRAME, 1)
      expect(now).toBeGreaterThanOrEqual(last)
      expect(now - stalledAt).toBeLessThanOrEqual(30)
      last = now
    }
  })

  it('starts again from the reading after a reset', () => {
    const smooth = playheadSmoother()
    smooth.at(64000, 0, 1)
    smooth.reset()
    expect(smooth.at(64050, FRAME, 1)).toBe(64050)
  })
})
