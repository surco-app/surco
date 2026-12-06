import { describe, expect, it } from 'vitest'
import { litOfNeedle, needle, peakSegmentOf, resting, ride, VU_SEGMENTS, zoneOf } from './vuMeter'

const ofDb = (db: number): number => 10 ** (db / 20)
const litOf = (peak: number): number => litOfNeedle({ ...needle(), db: 20 * Math.log10(peak) })

const frames = (from: number, to: number, peak: number, n = needle()) => {
  for (let t = from; t <= to; t += 16) ride(n, peak, t)
  return n
}

describe('vuMeter', () => {
  // The ear hears loudness in dB: on a linear ladder a track at -6 dB fills half of it and
  // reads as quiet, while on djay's scale it sits just under the amber.
  it('lights the segments on a dB scale from -48 to 0 dBFS', () => {
    expect(VU_SEGMENTS).toBe(20)
    expect(litOf(ofDb(0))).toBe(20)
    expect(litOf(0.5)).toBe(17)
    expect(litOf(ofDb(-48))).toBe(1)
    expect(litOf(ofDb(-48.5))).toBe(0)
    expect(litOf(0)).toBe(0)
  })

  // Amber and red warn of a channel about to clip, so they must only start where djay's do.
  it('colours green up to -9 dB, amber to -3 dB and red above', () => {
    const zones = Array.from({ length: VU_SEGMENTS }, (_, i) => zoneOf(i))
    expect(zones.indexOf('amber')).toBe(litOf(ofDb(-9)))
    expect(zones.indexOf('red')).toBe(litOf(ofDb(-3)))
    expect(zones.lastIndexOf('green')).toBe(zones.indexOf('amber') - 1)
    expect(zones.lastIndexOf('amber')).toBe(zones.indexOf('red') - 1)
    expect(zones.at(-1)).toBe('red')
  })

  // A peak flashes by in one frame; the mark left on the highest segment is how the DJ sees
  // it touched the red after the moment has passed.
  it('holds the peak segment for a second and then lets it fall', () => {
    const n = needle()
    ride(n, 1, 0)
    frames(16, 960, 0, n)
    expect(peakSegmentOf(n)).toBe(VU_SEGMENTS - 1)
    expect(n.db).toBeLessThan(-15)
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
