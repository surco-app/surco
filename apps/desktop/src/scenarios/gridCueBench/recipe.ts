import type { PhraseKind } from '../../shared/cueFlows'

export type SectionKind = 'silence' | 'pads' | 'kicks' | 'break' | 'build' | 'drop' | 'outro'
export interface Section {
  kind: SectionKind
  bars: number
}
export type Meter = '4/4' | '3/4' | '6/8'
export interface Percussion {
  offbeatBass?: boolean
  lateBassLouder?: boolean // Jetlag: bass a sixteenth after the kick, louder than it
  sixteenthHats?: boolean
  denseOffKick?: boolean // the MDT-2 tracks that come out unmeasured
  shuffle?: number // 0..0.3 of a sixteenth
}
export type TempoChange =
  | { kind: 'drift'; msPerMinute: number }
  | { kind: 'ramp'; fromBar: number; toBar: number; toBpm: number }
  | { kind: 'zone'; fromBar: number; bpm: number }
  | { kind: 'splice'; atBar: number; ms: number }
export type GridAlteration =
  | { kind: 'exact' }
  | { kind: 'shifted'; ms: number }
  | { kind: 'halfBeat' }
  | { kind: 'barOn'; beat: 2 | 3 | 4 }
  | { kind: 'tempoTimes'; factor: 0.5 | 2 }
  | { kind: 'singleTempo' }
  | { kind: 'nominalTempo' } // one tempo at the recipe's bpm, as printed on the record
export interface Recipe {
  id: string
  bpm: number
  firstBeatMs: number
  sections: Section[]
  meter?: Meter
  pickupBeats?: number
  percussion?: Percussion
  tempo?: TempoChange[]
  leadSilenceMs?: number
  tailSilenceMs?: number
  seed?: number
  programGrid: GridAlteration
  phrases?: { bar: number; kind: PhraseKind }[]
  expect: RecipeExpectation
  // Why the app misses the expectation today, one sentence with file:line, per side that misses:
  // the grid, or Auto mark with the public engine. The private engine's gaps live in its own
  // repo, in brain/bench-gaps.json: an object from recipe id to such a sentence.
  knownGap?: { grid?: string; cuesBasic?: string }
}
export interface RecipeExpectation {
  before: 'fine' | 'shifted' | 'partial' | 'tempo' | 'unmeasured'
  outcome: 'untouched' | 'saved' | 'review' | 'unmeasured'
  // Auto mark with the default flow on the program's grid, every proposal accepted. `perfect`
  // already rules out a cue in silence; it is stated apart because the spec names it as a fault
  // of its own, and a gap there reads as that fault and not as some cue off.
  cues?: { perfect: boolean; inSilence: number }
  // Where the audio bends and never steps, the saved grid may not step more than this between
  // two lines either, or a synced deck is yanked there.
  jumpAfterMaxMs?: number
}
export interface Truth {
  beats: { ms: number; beat: number }[]
  zones: { fromMs: number; bpm: number }[]
  soundFromMs: number
  soundUntilMs: number
  firstKickMs: number | null
  lastKickMs: number | null
  sections: { kind: SectionKind; fromMs: number; bar: number }[]
  drops: number[] // ms of beat 1 of the first bar of each 'drop' section
  durationMs: number
}
export interface SynthTrack {
  pcm: Float32Array
  sampleRate: 44100
  truth: Truth
}
