import type { TrackProfile } from '../shared/vinylCompare'
import { fitBeatGrid, ownBeatGrid } from './beatGrid'

const LOW_HZ = 120
const MID_HZ = 250
const HIGH_HZ = 2000

// Second order, as a gentler slope leaves the kick in the mids and a breakdown goes unheard.
function filtered(
  pcm: Float32Array,
  sampleRate: number,
  kind: 'low' | 'high',
  hz: number,
): Float32Array {
  const w = (2 * Math.PI * hz) / sampleRate
  const cos = Math.cos(w)
  const alpha = Math.sin(w) / Math.SQRT2
  const a0 = 1 + alpha
  const b1 = (kind === 'low' ? 1 - cos : -(1 + cos)) / a0
  const b0 = Math.abs(b1) / 2
  const a1 = (-2 * cos) / a0
  const a2 = (1 - alpha) / a0
  const out = new Float32Array(pcm.length)
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  for (let i = 0; i < pcm.length; i++) {
    const y = b0 * (pcm[i] + x2) + b1 * x1 - a1 * y1 - a2 * y2
    x2 = x1
    x1 = pcm[i]
    y2 = y1
    y1 = y
    out[i] = y
  }
  return out
}

// How loud each beat of a track is in lows, mids and highs, or null where there is no beat.
export function trackProfile(pcm: Float32Array, sampleRate: number): TrackProfile | null {
  const fit = fitBeatGrid(pcm, sampleRate)
  if (!fit) return null
  const grid = ownBeatGrid(pcm, sampleRate, fit, 0, (pcm.length / sampleRate) * 1000)
  if (!grid) return null
  const beat = (60 / grid.bpm) * sampleRate
  const twice = (kind: 'low' | 'high', hz: number): Float32Array =>
    filtered(filtered(pcm, sampleRate, kind, hz), sampleRate, kind, hz)
  const energies = (band: Float32Array): number[] =>
    grid.beats.map(({ ms }) => {
      const from = Math.max(0, Math.round((ms * sampleRate) / 1000))
      const to = Math.min(band.length, Math.round(from + beat))
      let sum = 0
      for (let i = from; i < to; i++) sum += band[i] * band[i]
      return to > from ? sum / (to - from) : 0
    })
  return {
    bands: [
      energies(twice('low', LOW_HZ)),
      energies(filtered(filtered(pcm, sampleRate, 'high', MID_HZ), sampleRate, 'low', HIGH_HZ)),
      energies(filtered(pcm, sampleRate, 'high', HIGH_HZ)),
    ],
  }
}
