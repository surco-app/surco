import { describe, expect, it } from 'vitest'
import { litOfNeedle, needle, peakSegmentOf, resting, ride, VU_SEGMENTS, zoneOf } from './vuMeter'

const ofDb = (db: number): number => 10 ** (db / 20)
const litOf = (peak: number): number => litOfNeedle({ ...needle(), db: 20 * Math.log10(peak) })

const zones = () => Array.from({ length: VU_SEGMENTS }, (_, i) => zoneOf(i))

const frames = (from: number, to: number, peak: number, n = needle()) => {
  for (let t = from; t <= to; t += 16) ride(n, peak, t)
  return n
}

describe('vuMeter', () => {
  // The ear hears loudness in dB: on a linear ladder a track at -6 dB fills half of it and
  // reads as quiet. The ladder runs past full scale so an over has segments of its own.
  it('lights the segments on a dB scale from -36 to +9 dBFS', () => {
    expect(VU_SEGMENTS).toBe(20)
    expect(litOf(ofDb(9))).toBe(20)
    expect(litOf(2)).toBe(19)
    expect(litOf(0.5)).toBe(14)
    expect(litOf(ofDb(-35.9))).toBe(1)
    expect(litOf(ofDb(-36))).toBe(0)
    expect(litOf(0)).toBe(0)
  })

  // Red must mean the channel is over full scale, something the DJ can fix with the trim. A
  // track mastered to 0 dBFS with everything flat must never light it.
  it('lights no red segment at full scale and a red one above it', () => {
    const redLit = (peak: number) => litOf(peak) > zones().indexOf('red')
    expect(redLit(1)).toBe(false)
    expect(redLit(1.2)).toBe(true)
    expect(litOf(1)).toBe(16)
    expect(zoneOf(litOf(1) - 1)).toBe('amber')
    expect(zoneOf(litOf(1.2) - 1)).toBe('red')
  })

  // Amber starts at -6 dB, a ladder's segment before the full scale, and red only past 0.
  it('colours green below -6 dB, amber up to 0 dB and red above', () => {
    const z = zones()
    expect(z.indexOf('amber')).toBe(litOf(ofDb(-4.4)) - 1)
    expect(z.indexOf('red')).toBe(litOf(1))
    expect(z.lastIndexOf('green')).toBe(z.indexOf('amber') - 1)
    expect(z.lastIndexOf('amber')).toBe(z.indexOf('red') - 1)
    expect(z.at(-1)).toBe('red')
    expect(litOf(ofDb(-6.5)) - 1).toBeLessThan(z.indexOf('amber'))
  })

  // A peak flashes by in one frame; the mark left on the highest segment is how the DJ sees
  // it touched the red after the moment has passed.
  it('holds the peak segment for a second and then lets it fall', () => {
    const n = needle()
    ride(n, ofDb(9), 0)
    frames(16, 960, 0, n)
    expect(peakSegmentOf(n)).toBe(VU_SEGMENTS - 1)
    expect(n.db).toBeLessThan(-9)
    frames(976, 1300, 0, n)
    expect(peakSegmentOf(n)).toBeLessThan(VU_SEGMENTS - 1)
  })

  // A real VU falls at about 20 dB a second instead of snapping to nothing: the meter
  // drifts down after a beat instead of flickering on every sample.
  it('falls about 20 dB a second when the sound stops', () => {
    const n = needle()
    ride(n, 1, 0)
    ride(n, 0, 100)
    expect(n.db).toBeCloseTo(-2, 6)
    ride(n, ofDb(-1), 116)
    expect(n.db).toBeCloseTo(-1, 6)
    frames(132, 1500, 0, n)
    expect(resting(n)).toBe(false)
    frames(1516, 4000, 0, n)
    expect(resting(n)).toBe(true)
    expect(peakSegmentOf(n)).toBe(-1)
  })
})
