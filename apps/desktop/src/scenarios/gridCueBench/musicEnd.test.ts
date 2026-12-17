import { describe, expect, it } from 'vitest'
import { musicEndMs } from '../../shared/musicEnd'
import { wordsOf } from './bandWords'
import type { Recipe } from './recipe'
import { synthTrack } from './synth'

const SR = 44100
const BPM = 128
const BEAT_MS = 60000 / BPM
const BAR_MS = BEAT_MS * 4

// 96 bars of music and 20 s of silence after it, on a grid that stops with the music: the way
// out counts from the bar line where the music ends, here the 1 of bar 96, past the grid.
const recipe: Recipe = {
  id: 'music-end',
  bpm: BPM,
  firstBeatMs: 250,
  sections: [
    { kind: 'kicks', bars: 16 },
    { kind: 'break', bars: 8 },
    { kind: 'drop', bars: 32 },
    { kind: 'break', bars: 8 },
    { kind: 'drop', bars: 16 },
    { kind: 'outro', bars: 16 },
  ],
  tailSilenceMs: 20000,
  programGrid: { kind: 'exact' },
  expect: { before: 'fine', outcome: 'untouched' },
}
const track = synthTrack(recipe)
const END = track.truth.soundUntilMs
const at = (ms: number) => Math.round((ms * SR) / 1000)

let seed = 7
const noise = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff
  return (seed / 0x7fffffff) * 2 - 1
}

// Sound added from `fromMs` on, `wave(t)` with t in seconds from there.
const adding =
  (fromMs: number, toMs: number, wave: (t: number) => number) => (pcm: Float32Array) => {
    for (let i = at(fromMs); i < at(toMs); i++) pcm[i] += wave((i - at(fromMs)) / SR)
  }
const scaling = (bars: number, gain: (left: number) => number) => (pcm: Float32Array) => {
  for (let i = at(END - bars * BAR_MS); i < at(END); i++)
    pcm[i] *= gain((at(END) - i) / (at(END) - at(END - bars * BAR_MS)))
}
// A reverb after the last hit, 12 dB under it, falling 60 dB in `seconds`.
const reverb = (seconds: number) =>
  adding(END - BEAT_MS, END + 19000, (t) => 0.25 * noise() * Math.exp((-6.91 * t) / seconds))

const endOf = (edit: (pcm: Float32Array) => void) => {
  const pcm = Float32Array.from(track.pcm)
  edit(pcm)
  return musicEndMs(wordsOf(pcm, SR), track.truth.beats)
}

describe('musicEndMs', () => {
  it('ends a dry stop on the bar line after its last bar', () => {
    expect(endOf(() => {})).toBeCloseTo(END, 0)
  })

  it('does not move with a ring-out shorter than a beat', () => {
    expect(
      endOf(
        adding(
          END - BEAT_MS,
          END + BEAT_MS,
          (t) => 0.6 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-t * 5),
        ),
      ),
    ).toBeCloseTo(END, 0)
  })

  it('does not move with a reverb tail of 2 s', () => {
    expect(endOf(reverb(2))).toBeCloseTo(END, 0)
  })

  it('does not move with a reverb tail of 6 s', () => {
    expect(endOf(reverb(6))).toBeCloseTo(END, 0)
  })

  // The last hit on a 1 closes the track: the bar it starts holds nothing else.
  it('ends on a lone final hit on the 1', () => {
    expect(
      endOf(
        adding(END, END + 250, (t) => 0.8 * Math.cos(2 * Math.PI * 60 * t) * Math.exp(-t * 14)),
      ),
    ).toBeCloseTo(END, 0)
  })

  it('keeps a quiet outro 12 dB down as music', () => {
    expect(endOf(scaling(16, () => 0.25))).toBeCloseTo(END, 0)
  })

  // A fade has no bar where the music stops; in doubt, no way out.
  it('finds no end in a 16-bar fade-out', () => {
    expect(endOf(scaling(16, (left) => left))).toBeUndefined()
  })

  // rekordbox's grid runs on to the end of the file, past where the music stops.
  it('ends in the same place on a grid that runs on into the silence', () => {
    const last = track.truth.beats[track.truth.beats.length - 1]
    const onward = Array.from({ length: 32 }, (_, i) => ({
      ms: last.ms + (i + 1) * BEAT_MS,
      beat: (i % 4) + 1,
    }))
    const pcm = Float32Array.from(track.pcm)
    reverb(6)(pcm)
    expect(musicEndMs(wordsOf(pcm, SR), [...track.truth.beats, ...onward])).toBeCloseTo(END, 0)
  })

  it('finds no end without the wave', () => {
    expect(musicEndMs(new Uint16Array(0), track.truth.beats)).toBeUndefined()
  })
})
