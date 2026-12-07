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
  it('lights the segments on a dB scale in 2.25 dB steps from -34.5 dBFS', () => {
    expect(VU_SEGMENTS).toBe(20)
    expect(litOf(ofDb(8.3))).toBe(20)
    expect(litOf(ofDb(8.2))).toBe(19)
    expect(litOf(2)).toBe(19)
    expect(litOf(0.5)).toBe(13)
    expect(litOf(ofDb(-34.4))).toBe(1)
    expect(litOf(ofDb(-34.6))).toBe(0)
    expect(litOf(0)).toBe(0)
  })

  // Lossy files decode to float samples that overshoot full scale by up to about 1 dB. Red
  // must mean the channel is really over, so a loud MP3 with everything flat never lights it
  // and never sends the DJ to lower a trim that is not clipping.
  it('lights no red segment up to +1 dB and a red one from +1.5 dB', () => {
    const redLit = (peak: number) => litOf(peak) > zones().indexOf('red')
    expect(redLit(1)).toBe(false)
    expect(redLit(ofDb(1))).toBe(false)
    expect(redLit(ofDb(1.4))).toBe(false)
    expect(redLit(1.2)).toBe(true)
    expect(litOf(1)).toBe(16)
    expect(zoneOf(litOf(ofDb(1)) - 1)).toBe('amber')
    expect(zoneOf(litOf(1.2) - 1)).toBe('red')
  })

  // Amber starts at the segment lit above -5.25 dB, red at the one lit above +1.5 dB.
  it('colours green below -5.25 dB, amber up to +1.5 dB and red above', () => {
    const z = zones()
    expect(z.indexOf('amber')).toBe(13)
    expect(z.indexOf('red')).toBe(16)
    expect(z.lastIndexOf('green')).toBe(12)
    expect(z.lastIndexOf('amber')).toBe(15)
    expect(z.at(-1)).toBe('red')
    expect(litOf(ofDb(-5.3))).toBe(13)
    expect(litOf(ofDb(-5.2))).toBe(14)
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
