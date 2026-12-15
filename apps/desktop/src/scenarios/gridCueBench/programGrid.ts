import { type EditableGrid, type GridZone, gridBeats } from '../../shared/gridEdit'
import type { GridAlteration, Truth } from './recipe'

export interface ProgramGrid {
  grid: EditableGrid
  beats: { ms: number; beat: number }[]
}

const periodOf = (bpm: number): number => 60000 / bpm

// The app numbers beats 1 to 4 counting from each zone's anchor, so a zone is anchored on the
// beat 1 at or before its first true beat; the true beat number carries over (3/4 included).
function zonesFrom(
  truth: Truth,
  bpmOf: (bpm: number) => number,
  anchorOf: (firstMs: number, beatsFromOne: number, period: number) => number,
): GridZone[] {
  return truth.zones.map((zone) => {
    const first = truth.beats.reduce((best, b) =>
      Math.abs(b.ms - zone.fromMs) < Math.abs(best.ms - zone.fromMs) ? b : best,
    )
    const bpm = bpmOf(zone.bpm)
    return {
      fromMs: zone.fromMs,
      bpm,
      anchorMs: anchorOf(first.ms, (first.beat - 1) % 4, periodOf(zone.bpm)),
    }
  })
}

function gridOfZones(zones: GridZone[]): EditableGrid {
  const [first, ...rest] = zones
  return rest.length === 0
    ? { bpm: first.bpm, anchorMs: first.anchorMs }
    : { bpm: first.bpm, anchorMs: first.anchorMs, zones: rest }
}

function gridFor(truth: Truth, alteration: GridAlteration): EditableGrid {
  const same = (bpm: number) => bpm
  const onOne = (firstMs: number, fromOne: number, period: number) => firstMs - fromOne * period
  switch (alteration.kind) {
    case 'exact':
      return gridOfZones(zonesFrom(truth, same, onOne))
    case 'shifted':
      return gridOfZones(zonesFrom(truth, same, (f, n, p) => onOne(f, n, p) + alteration.ms))
    case 'halfBeat':
      return gridOfZones(zonesFrom(truth, same, (f, n, p) => onOne(f, n, p) + p / 2))
    case 'barOn':
      return gridOfZones(
        zonesFrom(truth, same, (f, n, p) => onOne(f, n, p) - (alteration.beat - 1) * p),
      )
    case 'tempoTimes':
      return gridOfZones(
        zonesFrom(
          truth,
          (bpm) => bpm * alteration.factor,
          (f, n, p) => onOne(f, n, p),
        ),
      )
    case 'singleTempo': {
      const first = truth.beats[0]
      const last = truth.beats[truth.beats.length - 1]
      const period = (last.ms - first.ms) / (truth.beats.length - 1)
      return {
        bpm: 60000 / period,
        anchorMs: first.ms - ((first.beat - 1) % 4) * period,
      }
    }
  }
}

export function programGridOf(truth: Truth, alteration: GridAlteration): ProgramGrid {
  const grid = gridFor(truth, alteration)
  return { grid, beats: gridBeats(grid, truth.durationMs) }
}
