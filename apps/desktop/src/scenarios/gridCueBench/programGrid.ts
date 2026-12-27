import { type EditableGrid, type GridZone, gridBeats } from '../../shared/gridEdit'
import type { GridAlteration, Truth } from './recipe'

export interface ProgramGrid {
  grid: EditableGrid
  beats: { ms: number; beat: number }[]
}

type Beat = { ms: number; beat: number }

// Below this a change in the gap between beats is float noise, not a tempo change.
const SAME_GAP_MS = 0.001

const gapsOf = (beats: Beat[]): number[] => {
  const gaps = beats.slice(1).map((b, i) => b.ms - beats[i].ms)
  return [...gaps, gaps[gaps.length - 1]]
}

// A ramp changes tempo every beat and a splice stretches one gap, so the zones come from the
// beats themselves: a new zone starts wherever the gap to the next beat changes. Each zone is
// anchored on the beat 1 at or before its first beat, so the first beat keeps its number.
function zonesFromBeats(beats: Beat[]): GridZone[] {
  const gaps = gapsOf(beats)
  const zones: GridZone[] = []
  beats.forEach((beat, i) => {
    if (i > 0 && Math.abs(gaps[i] - gaps[i - 1]) <= SAME_GAP_MS) return
    zones.push({
      fromMs: beat.ms,
      bpm: 60000 / gaps[i],
      anchorMs: beat.ms - ((beat.beat - 1) % 4) * gaps[i],
    })
  })
  return zones
}

function gridOfBeats(beats: Beat[]): EditableGrid {
  const [first, ...rest] = zonesFromBeats(beats)
  return rest.length === 0
    ? { bpm: first.bpm, anchorMs: first.anchorMs }
    : { bpm: first.bpm, anchorMs: first.anchorMs, zones: rest }
}

const renumbered = (beats: { ms: number }[], firstBeat: number): Beat[] =>
  beats.map((b, i) => ({ ms: b.ms, beat: ((firstBeat - 1 + i) % 4) + 1 }))

const oneTempoFrom = (first: Beat, period: number): EditableGrid => ({
  bpm: 60000 / period,
  anchorMs: first.ms - ((first.beat - 1) % 4) * period,
})

function gridFor(truth: Truth, alteration: GridAlteration, nominalBpm: number): EditableGrid {
  const beats = truth.beats
  switch (alteration.kind) {
    case 'exact':
      return gridOfBeats(beats)
    case 'shifted':
      return gridOfBeats(beats.map((b) => ({ ...b, ms: b.ms + alteration.ms })))
    case 'halfBeat': {
      const gaps = gapsOf(beats)
      return gridOfBeats(beats.map((b, i) => ({ ...b, ms: b.ms + gaps[i] / 2 })))
    }
    case 'barOn':
      return gridOfBeats(
        beats.map((b) => ({ ...b, beat: ((b.beat - 1 + alteration.beat - 1) % 4) + 1 })),
      )
    case 'tempoTimes': {
      const first = beats[0].beat
      if (alteration.factor === 0.5)
        return gridOfBeats(
          renumbered(
            beats.filter((_, i) => i % 2 === 0),
            first,
          ),
        )
      const gaps = gapsOf(beats)
      const doubled = beats.flatMap((b, i) => [b, { ms: b.ms + gaps[i] / 2 }])
      return gridOfBeats(renumbered(doubled, first))
    }
    case 'singleTempo':
      return oneTempoFrom(beats[0], (beats[beats.length - 1].ms - beats[0].ms) / (beats.length - 1))
    case 'nominalTempo':
      return oneTempoFrom(beats[0], 60000 / nominalBpm)
  }
}

export function programGridOf(
  truth: Truth,
  alteration: GridAlteration,
  nominalBpm: number,
): ProgramGrid {
  const grid = gridFor(truth, alteration, nominalBpm)
  return { grid, beats: gridBeats(grid, truth.durationMs) }
}
