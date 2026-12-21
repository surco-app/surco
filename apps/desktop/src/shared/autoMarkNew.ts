import type { DropInput, DropTaste } from './autoCue'
import { acceptOnDraft, dropsOnGrid } from './autoMarkAccept'
import { quantizePoints, withCutFirstBeat } from './cueBeats'
import { startDraft, wantedOfDraft } from './cueDraft'
import type { CueFlow, FlowPhrase } from './cueFlows'
import type { CueQuantize } from './cueQuantize'
import type { CueSlots, StrongPart, WantedCue } from './cueRules'
import { withoutRefused } from './proposalRefusals'
import type { TrackCueRow } from './types'

export interface NewTrackRead {
  cues: TrackCueRow[]
  grid: { ms: number; beat: number }[]
  strong: StrongPart[]
  phrases: FlowPhrase[]
  soundFromMs?: number
  soundToMs?: number
}

export interface NewTrackMarking {
  read: NewTrackRead
  input: DropInput
  taste: DropTaste | null
  flowId: string
  flows: CueFlow[]
  quantize: CueQuantize
  lettersByTime: boolean
  slots: CueSlots
  // Where the DJ removed a suggestion with its ✕ on this track, on the program's grid.
  refused?: readonly number[]
}

// Same steps as accepting every proposal of Auto mark on a track, so a new track gets what
// the DJ would have got by pressing Accept. The manual flow is the caller's to handle.
export function autoMarkNew(m: NewTrackMarking): WantedCue[] | null {
  const { read } = m
  const grid = withCutFirstBeat(read.grid)
  const found = withoutRefused(
    dropsOnGrid(m.input, grid, m.taste, read.soundFromMs),
    m.refused ?? [],
    grid,
  )
  if (found.length === 0) return null
  const baseline = read.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color }))
  const kept = startDraft(
    baseline,
    m.flowId,
    read.cues.filter((c) => c.loop).map((c) => c.id),
  )
  const accepted = acceptOnDraft(
    kept,
    found.map((p) => p.ms),
    grid,
    {
      beats: grid.map((b) => b.ms),
      snapTo: quantizePoints(grid, m.quantize),
      strong: read.strong,
      phrases: read.phrases,
      soundFromMs: read.soundFromMs,
      soundToMs: read.soundToMs,
      flows: m.flows,
      lettersByTime: m.lettersByTime,
      slots: m.slots,
    },
    m.flowId,
    false,
  )
  const wanted = wantedOfDraft(accepted.cues)
  return JSON.stringify(wanted) === JSON.stringify(baseline) ? null : wanted
}
