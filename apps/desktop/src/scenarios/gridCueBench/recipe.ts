import type { PhraseKind } from '../../shared/cueFlows'
import type { GridMetrics } from './gridRun'

// 'hats': loud off-beat hats and bass over a kick barely there, a few bars where the detector
// hears the hats instead of the kicks.
export type SectionKind =
  | 'silence'
  | 'pads'
  | 'kicks'
  | 'break'
  | 'build'
  | 'drop'
  | 'outro'
  | 'hats'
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
  kickless?: boolean // a hat on every beat and a clap on 2 and 4 where the kick would be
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
  // What a DJ expects each flow to leave on this track, written by hand from the flow's own
  // description and the true drops. Without it the expected cues come from the app's flow rules
  // run on the truth, which cannot see a fault in those rules.
  handCues?: Record<string, HandCue[]>
  expect: RecipeExpectation
  // Why the app misses the expectation today, one sentence with file:line, per side that misses:
  // the grid, or Auto mark with the public engine. The private engine's gaps live in its own
  // repo, in brain/bench-gaps.json: an object from recipe id to such a sentence.
  knownGap?: { grid?: string; cuesBasic?: string }
}
// A flow cue on the 1 of a true bar, counted from the track's first true bar as 0.
export interface HandCue {
  bar: number
  place: 'hot' | 'call' | 'both'
}
export interface RecipeExpectation {
  before: 'fine' | 'shifted' | 'partial' | 'tempo' | 'unmeasured'
  outcome: 'untouched' | 'saved' | 'review' | 'unmeasured'
  // Why the batch leaves it for review. With 'split' the editor lays the split unsaved, and the
  // grid one Save writes is held to what a saved grid must meet.
  review?: GridMetrics['review']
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
  soundFromMs: number
  soundUntilMs: number
  sections: { kind: SectionKind; fromMs: number; bar: number }[]
  drops: number[] // ms of beat 1 of the first bar of each 'drop' section
  durationMs: number
}
export interface SynthTrack {
  pcm: Float32Array
  sampleRate: 44100
  truth: Truth
}
