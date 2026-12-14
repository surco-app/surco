import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { withBars } from '../../../shared/barPhase'
import { HOT_KINDS } from '../../../shared/cueRules'
import { mediaUrl } from '../../../shared/media'
import type {
  CollectionTrack,
  DjProgram,
  HeadphonesOutput,
  TrackCueRow,
} from '../../../shared/types'
import { type AudioSink, isSwitching, onSinkSwitch, routeAudio } from '../lib/audioOutput'
import { holdForAudition, stopAuditionsOf } from '../lib/auditionHolds'
import { cueProgramOf } from '../lib/cuePrograms'
import { contextNow, startLeadSec } from '../lib/deckEngine/deckClock'
import { createDeckVoice, type DeckVoice } from '../lib/deckEngine/deckVoice'
import { createElementVoice, MAX_VOICE_FRAMES } from '../lib/deckEngine/elementVoice'
import {
  AHEAD_SEC,
  type DeckPcm,
  DecodeLetGo,
  type FillingPcm,
  loadDeckPcm,
  TooLongForMemory,
} from '../lib/deckEngine/loadDeckPcm'
import { createHeadphoneBus, type HeadphoneBus } from '../lib/headphoneBus'
import { cueOutput, headphonesOutput, onHeadphones, watchRoomDevice } from '../lib/headphones'
import {
  beatAt,
  beatMsAt,
  candidateAt,
  dropsOf,
  knobDb,
  mixPlan,
  msAtBeat,
  ON_CALL_BEATS,
  quantizeTo,
  tempoRate,
} from '../lib/mixTest'
import { surcoGridQuery } from './useTrackCues'

export type Which = 'a' | 'b'
// The two decks may hold the same file, a DJ doubling a track: starting one must not stop the other.
const DECK_HOLDS = Symbol('deck holds')
// A track's ID only means something inside its program (rekordbox's own ID, a path in the
// others), so a deck keeps the program its track came from.
export type DeckTrack = CollectionTrack & { program: DjProgram }
export type TempoRange = 6 | 10 | 16
const TEMPO_RANGES: readonly TempoRange[] = [6, 10, 16]
export type Beats = 1 | 2 | 4 | 8 | 16 | 32

// Sync walks a slip back by bending the follower's tempo, as a DJ does with the jog: a seek
// stalls a streamed deck's media element for about 25 ms, more than a small slip, so seeking
// each one put the deck behind again and chopped its sound. A coarse slip is one the DJ
// hears at once; the bend holds until a reading reaches the beat, since every change of tempo
// stalls the element's clock a frame and changing it each frame never caught up, and the clocks
// read a few ms off from frame to frame (a deck in memory reads the context's, which moves a
// callback at a time): let go on the first reading within 3 ms, it left B about 8 ms behind.
// A slip past COARSE_SEC (a hot cue, a jump, a deck starting: about 25 ms) is walked back at
// the jog's NUDGE in about half a second, where 1 % left two seconds of
// double kicks; BEND trims a near miss. With key lock off the bend moves the key too, and the
// jog's step is still the one: the same slip at a quarter of the bend holds a detune four
// times as long. Past SEEK_DRIFT_SEC (a stall, a file reopening) bending would take seconds,
// and one seek costs far less than the slip it fixes.
// Under COARSE_SEC a slip is a flam all the same (left alone up to 10 ms, it stayed for good:
// measured in Chromium with two click tracks, 5 ms in stayed 5 ms). One reading is a few ms of
// noise, so the slip is averaged over TRIM_READINGS frames, about a quarter of a second, and
// the bend that follows is sized to walk the mean back over TRIM_OVER_SEC, never past BEND;
// under TRIM_FROM_SEC nothing moves. Measured the same way it leaves the kicks within 1.3 ms.
const TRIM_FROM_SEC = 0.002
const TRIM_READINGS = 15
const TRIM_OVER_SEC = 0.5
const COARSE_SEC = 0.015
const SEEK_DRIFT_SEC = 0.1
const BEND = 0.01
// How far before the drops the rows' ▶ cues both decks: long enough to hear B's beat sit
// under A's before they break.
const RUN_UP_BARS = 16
const MEMORY = 0
// A stopped deck this near its cue point is on it: CUE there only previews instead of moving it.
const AT_CUE_MS = 20
// A CDJ's jog bend: enough to walk a flamming kick back onto the beat in a bar or two,
// little enough that the DJ never hears the tempo move.
const NUDGE = 0.04
// The EQ bands of a DJM, and how far its knobs boost at full right.
const LOW_HZ = 100
const MID_HZ = 1000
const HI_HZ = 10_000
const EQ_TOP_DB = 6
const TRIM_TOP_DB = 9
// How long the decks sit stopped before the mixer's context is suspended: a DJ stopping a deck
// to cue it and starting it again never waits for the context to wake, and decks left stopped
// soon cost no CPU.
const REST_MS = 3000
// The master's limiter: where two kicks land together the sum still passes 0 dBFS through an
// equal-power crossfader, and Chromium clips it hard. No knee, the steepest ratio and no
// attack over the compressor's own lookahead, yet it still lets 1/20 of the excess through and
// a kick's attack about 2 dB past its curve (measured: -0.04 dBFS out of a -3 dB threshold
// with both decks' trim and EQ at full, about +18 dBFS summed). At -5 dB that case peaked at
// -1.8 dBFS. It works on the whole mix, not only the peaks: a full-scale deck alone in the
// middle peaks 3 dB down and loses about 1 dB at its loudest. Chromium adds makeup gain of its
// own, 0.6 of what the curve takes off at 0 dBFS (+2.9 dB here; at -1 dB a lone deck came out
// 0.57 dB louder), which LIMIT_MAKEUP_DB takes back after it.
const LIMIT_DB = -5
const LIMIT_RATIO = 20
const LIMIT_MAKEUP_DB = 0.6 * -(LIMIT_DB - LIMIT_DB / LIMIT_RATIO)

type Beat = { ms: number; beat: number; bpm?: number }

interface DeckInfo {
  track: DeckTrack
  cues: TrackCueRow[]
  grid: Beat[]
  durationMs: number
  bpm?: number
  // Program ms of the CALLs no hot cue sits on, where a DJ marks the track breaking.
  drops: number[]
  // The grid is one Surco measured, the program not having analysed the track yet.
  provisional: boolean
  // Surco is measuring that grid: until it lands the deck plays with none.
  measuring: boolean
  // False for a track streamed from its file, which cannot hold its key.
  keyLockAvailable: boolean
  // The grid landed while the pair played. Its tempo is shown, but the rates and sync's hold
  // work from the tempo the deck had and no grid, as before it landed, until the DJ takes the
  // rates again (PLAY, SYNC, the tempo, a load): nothing changes under a deck the room hears.
  held?: { bpm: number | undefined }
}

// The tempo a deck's rates are worked from.
const tempoOf = (info: DeckInfo | null | undefined): number | undefined =>
  info?.held ? info.held.bpm : info?.bpm

export interface MixDeckControls {
  track: DeckTrack | null
  playing: boolean
  // The track's voice is built, or could not be (PLAY then tries again): until then the deck has
  // nothing to sound, as while its file opens, though its reads show.
  ready: boolean
  // The furthest place, in program ms, the deck can be sent while its track still decodes: what
  // it sounds from there is decoded already. Infinity once the track is whole.
  decodedMs: number
  cues: TrackCueRow[]
  grid: Beat[]
  durationMs: number
  bpm: number | undefined
  drops: number[]
  provisional: boolean
  measuring: boolean
  // The tempo heard, and how far from the track's own it is in %.
  liveBpm: number | undefined
  pitch: number
  // The pitch slider in %, within ±range; a synced deck plays the master's tempo instead.
  tempo: number
  setTempo: (pct: number) => void
  range: TempoRange
  setRange: (range: TempoRange) => void
  sync: boolean
  setSync: (on: boolean) => void
  keyLock: boolean
  // A track too long for memory plays from its file and cannot hold its key; the DJ's key lock
  // is kept for the next track that can.
  keyLockAvailable: boolean
  setKeyLock: (on: boolean) => void
  // Mixer knobs 0..1 with the centre (0.5) flat; the channel fader 0..1.
  trim: number
  hi: number
  mid: number
  low: number
  fader: number
  setTrim: (value: number) => void
  setHi: (value: number) => void
  setMid: (value: number) => void
  setLow: (value: number) => void
  setFader: (value: number) => void
  // The channel in the headphones, taken after its EQ and before its fader as on a DJM.
  cueOn: boolean
  setCueOn: (on: boolean) => void
  // Held: the deck runs a little fast (1) or slow (-1) until released.
  nudge: (dir: 1 | -1, on: boolean) => void
  // Moves the deck whole beats along its grid, back with a negative count.
  jump: (beats: number) => void
  beatJump: Beats
  setBeatJump: (beats: Beats) => void
  loop: () => void
  // `startMs` and `endMs` are where a loop going round starts and ends.
  loopState: { on: boolean; beats: Beats; startMs: number; endMs: number }
  setLoopBeats: (beats: Beats) => void
  play: () => void
  pause: () => void
  toggle: () => void
  // Track ms on the program clock, as the cues are. Whether the deck takes the move: none past
  // what is decoded.
  seek: (ms: number, exact?: boolean) => boolean
  // CUE is held, as on a CDJ: pressed it goes back to the cue point while the deck plays, moves
  // the cue point to where a stopped deck is, or, already on it, plays from it until released.
  cue: () => void
  cueRelease: () => void
  jumpCall: (step: 1 | -1) => void
  // 0 is hot cue A.
  jumpHot: (letter: number) => void
  // Read every frame by the view, so not React state. Where the deck sounds: what is drawn.
  position: () => number
  // Where a change made now lands, a start lead on from `position`: what the view places the
  // deck from, or a step sent inside the lead reads the deck as not yet sent.
  placement: () => number
  // The channel's left and right peaks, 0 to 1, after its fader; [0, 0] while the deck is
  // stopped. The same pair comes back each call, read it before the next.
  levels: () => [number, number]
}

export interface MixDecks {
  a: MixDeckControls
  b: MixDeckControls
  // Puts a track on the deck stopped at its start, as djay does: the deck plays only when the
  // DJ starts it, and the other deck goes on untouched.
  loadA: (track: DeckTrack) => void
  loadB: (track: DeckTrack) => void
  // The small player's track coming into the player: A takes it where `from` says it stands
  // once A has the whole track decoded, at the audio's own second, and plays on if it was
  // playing. The small player keeps sounding until then, so the track is never cut while A reads
  // it, and `done` closes it. A is not ready meanwhile, as any deck loading.
  handOver: (
    track: DeckTrack,
    from: () => { seconds: number; playing: boolean } | null,
    done: () => void,
  ) => void
  // Matching's «Probar la mezcla», the one load that plays both decks: the pair on A and B lined up on
  // their drops and both started; while A already plays the pair's track, B comes in on its
  // beat and A goes on.
  tryMix: (a: DeckTrack, b: DeckTrack) => void
  // Moves the deck that follows so its next drop lands on the master's at the tempos heard.
  alignDrops: () => void
  // The deck a synced deck follows.
  master: Which
  setMaster: (which: Which) => void
  quantize: boolean
  setQuantize: (on: boolean) => void
  fade: number
  setFade: (fade: number) => void
  // An output for the headphones is chosen in Settings: without one the mixer has no CUE.
  headphones: boolean
  // The cue really has somewhere to play: not while the devices are still being listed, when the
  // headphones share the room's device, or when the output cannot carry them.
  cueLive: boolean
  // What the headphones hear, 0 only what is cued and 1 only the room, and how loud, 0..1.
  cueMix: number
  setCueMix: (mix: number) => void
  phonesLevel: number
  setPhonesLevel: (level: number) => void
  // Leaving the player: both decks closed and the mixer as a fresh mount has it. Quantize is
  // a preference of the DJ's, so it stays.
  eject: () => void
}

interface Deck {
  which: Which
  // Known before its cues are read, so a deck on its way is told apart from another track.
  contentId: string
  program: DjProgram
  path: string
  track: DeckTrack
  closed: boolean
  info: DeckInfo | null
  leadMs: number
  // Too long to decode into memory: the deck streams the file through a media element.
  streamed: boolean
  // What the read or the collection says the track lasts, 0 when neither knows: the decode is
  // written into storage this long.
  lengthSec: number
  voice: DeckVoice | null
  // The decode on its way, abandoned when the deck closes or lets go of its file.
  loading: AbortController | null
  // The decode still writing the buffer the voice plays, from when it hands the buffer out.
  decoding: FillingPcm | null
  // A try lines the deck up on places the decode may not have reached: it waits here for the
  // whole track.
  whole: (() => void)[]
  loaded: boolean
  released: boolean
  // Voice seconds the voice is put back at whenever it (re)loads.
  at: number
  // Program ms CUE takes the deck back to.
  cueMs: number
  // What was pressed before the deck could play, run in that order: false from one is a move
  // whose place is not decoded yet, and it holds the rest until it is.
  queue: (() => boolean)[]
  // Run once Surco's grid has landed, or is known not to come.
  measured: (() => void)[]
  unhold: () => void
  strip: Strip | null
  // Program ms of the loop going round.
  loop: { startMs: number; endMs: number } | null
  // A loop kept through a re-read whose end the decode has not reached: the voice plays straight
  // on towards it until it has.
  loopDue: boolean
  // Counts the DJ's starts and stops, so a start left waiting for the context to wake knows a
  // later press overruled it.
  ticket: number
  // Pressed to play and not yet playing: its file reopening or the context waking.
  starting: boolean
  // CUE is down, and whether it is playing the deck from the cue point until it is let go.
  cueHeld: boolean
  previewing: boolean
}

// Where each deck stood, in program ms, and at what rate it ran, at a time on the context's clock.
interface Seen {
  at: number
  ms: Record<Which, number>
  rate: Record<Which, number>
}

// A DJM channel, in the order the signal meets it.
interface Strip {
  source: AudioNode
  trim: GainNode
  low: BiquadFilterNode
  mid: BiquadFilterNode
  hi: BiquadFilterNode
  fader: GainNode
  spread: GainNode
  split: ChannelSplitterNode
  left: AnalyserNode
  right: AnalyserNode
  xfade: GainNode
}

type Knob = 'trim' | 'hi' | 'mid' | 'low' | 'fader'

interface DeckSettings extends Record<Knob, number> {
  tempo: number
  range: TempoRange
  sync: boolean
  keyLock: boolean
  beatJump: Beats
  loopBeats: Beats
}

interface PhonesSettings {
  cue: Record<Which, boolean>
  mix: number
  level: number
}

interface PairSettings {
  master: Which
  deck: Record<Which, DeckSettings>
}

const DECK: DeckSettings = {
  tempo: 0,
  range: 10,
  sync: false,
  keyLock: true,
  trim: 0.5,
  hi: 0.5,
  mid: 0.5,
  low: 0.5,
  fader: 1,
  beatJump: 16,
  loopBeats: 8,
}

// A mixer's crossfader, equal power: both full in the middle summed 6 dB over one track and
// clipped, while √½ each keeps two tracks as loud as one across the whole fade. Each end
// silences the other deck.
const volumes = (fade: number): [number, number] => [
  Math.cos((fade * Math.PI) / 2),
  Math.sin((fade * Math.PI) / 2),
]

const otherOf = (which: Which): Which => (which === 'a' ? 'b' : 'a')

const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const gainOf = (db: number): number => 10 ** (db / 20)

const clampTo = (pct: number, range: number): number => Math.min(range, Math.max(-range, pct))

// The deck that follows the master, if its SYNC is on.
const followerOf = (pair: PairSettings): Which | null => {
  const other = otherOf(pair.master)
  return pair.deck[other].sync ? other : null
}

// The rate a deck plays at with no nudge held: its slider, or the master's tempo heard.
const rateOf = (which: Which, pair: PairSettings, bpm: Record<Which, number | undefined>) => {
  const master = otherOf(which)
  return tempoRate(
    { tempo: pair.deck[which].tempo, bpm: bpm[which] },
    followerOf(pair) === which ? { tempo: pair.deck[master].tempo, bpm: bpm[master] } : null,
  )
}

const pairOf = (pair: PairSettings): PairSettings => ({
  master: pair.master,
  deck: { a: { ...pair.deck.a }, b: { ...pair.deck.b } },
})

const FRESH_FADE = 0.5
const FRESH_PHONES: PhonesSettings = { cue: { a: false, b: false }, mix: 0.5, level: 0.75 }
const phonesOf = (phones: PhonesSettings): PhonesSettings => ({
  ...phones,
  cue: { ...phones.cue },
})
const FRESH_PAIR: PairSettings = {
  master: 'a',
  deck: { a: DECK, b: { ...DECK, sync: true } },
}

// Tempos further apart than this are a half or double of each other, not the same beat.
const HALF_OR_DOUBLE = 1.4

// How long «Probar la mezcla» waits for a grid Surco is measuring before it starts the pair
// without it: measuring on a NAS can be slow, or never answer, and a DJ who pressed it must hear
// the pair.
const TRY_WAIT_MS = 10_000

// How long a deck shows Surco's measure as under way. A measure over a NAS can legitimately take
// longer than a try waits, but a deck must not look as loading for good; a grid that lands later
// is still taken.
const MEASURE_WAIT_MS = 30_000

// A deck this near its landing is already aligned: seeking it would only be heard as a stutter.
const ALIGNED_MS = 10

// Sync takes a deck's tempo from the step between two beats, and past the grid's first or last
// beat from that edge's step. A step that cannot be a beat (two beats on one instant, 1 ms apart
// or stepping back, as a hand-edited grid or a bad read has) gave a tempo of 0, a 500th or
// hundreds of times the track's own, and sync silenced the follower or threw it away. A grid
// that changes tempo or doubles it is all beats, so the rule never judges a step by the others:
// it drops only a beat that steps back or lies nearer the last one kept than BEAT_FLOOR_MS, far
// under any beat a track has. One under the floor is a twin of the one kept, which takes its
// bar's start if the twin had it, so the bar line stays where the program drew it; one that steps
// back is no twin, and goes with whatever it says.
const BEAT_FLOOR_MS = 100
const risingBeats = <T extends { ms: number; beat: number }>(grid: readonly T[]): T[] => {
  const kept: T[] = []
  for (const b of grid) {
    const last = kept.at(-1)
    if (!last || b.ms - last.ms >= BEAT_FLOOR_MS) kept.push(b)
    else if (b.ms >= last.ms && b.beat === 1) kept[kept.length - 1] = { ...last, beat: 1 }
  }
  return kept
}

const positionOf = (deck: Deck): number =>
  (deck.voice ? deck.voice.currentTime : deck.at) * 1000 + deck.leadMs
// Where the sound is now: what the playhead draws. A deck is placed from `positionOf`, a start
// lead on, where a change made now is heard.
const soundingOf = (deck: Deck): number =>
  (deck.voice ? deck.voice.soundingTime : deck.at) * 1000 + deck.leadMs

const live = (deck: Deck): boolean => !deck.closed

// Nothing waits for the decode: a place it has not reached has nothing to sound, and a move
// there is not taken.
const reachOf = (deck: Deck): number => {
  const pcm = deck.decoding
  if (!pcm) return Number.POSITIVE_INFINITY
  return (pcm.frames / pcm.buffer.sampleRate - AHEAD_SEC) * 1000 + deck.leadMs
}
const reaches = (deck: Deck, ms: number): boolean => ms <= reachOf(deck)

// Runs what waited for the deck, in order, up to a move whose place is not decoded yet. What
// those run start themselves goes at once, as it did before the deck could play. A press that
// throws is let go of: kept at the head, it held every press after it for good.
const drain = (deck: Deck): void => {
  if (!deck.loaded) return
  while (deck.queue.length > 0) {
    if (safely(deck, deck.queue[0]) === false) return
    deck.queue.shift()
  }
}

const loopOnceDecoded = (deck: Deck): void => {
  if (!deck.loopDue || (deck.loop && !reaches(deck, deck.loop.endMs))) return
  deck.loopDue = false
  if (deck.loop) deck.voice?.setLoop(loopOf(deck))
}

// What waited for the deck runs here: one that throws is logged, and what comes after it, the
// deck becoming ready among it, still runs.
const safely = (deck: Deck, run: () => unknown): unknown => {
  try {
    return run()
  } catch (e) {
    window.api.logError(`mix deck: ${deck.path} what waited for it failed (${reasonOf(e)})`)
  }
}

// How long the deck waits to show how far its decode got: a decode runs about 180 times faster
// than the track plays, and the decks drawn again for every read of it took the main thread for
// as long. Waiting on time, not on track, lights a pad within a moment on a slow source too.
const SHOWN_EVERY_MS = 150

// A deck's decoded track is hundreds of MB: once let go of, nothing may keep it. Says from what
// context time the voice is silent.
const nearest = (values: number[], to: number): number | undefined =>
  values.reduce<number | undefined>(
    (best, v) => (best === undefined || Math.abs(v - to) < Math.abs(best - to) ? v : best),
    undefined,
  )

const drop = (deck: Deck): number => {
  deck.loading?.abort()
  deck.loading = null
  deck.decoding = null
  const silentAt = deck.voice?.dispose() ?? 0
  deck.voice = null
  return silentAt
}

// The grid's beats in ms, kept per grid: sync reads them every frame.
const gridBeats = new WeakMap<object, readonly number[]>()
const beatsOf = (deck: Deck | null): readonly number[] => {
  const grid = deck?.info?.grid
  if (!grid) return []
  let beats = gridBeats.get(grid)
  if (!beats) {
    beats = grid.map((b) => b.ms)
    gridBeats.set(grid, beats)
  }
  return beats
}

// Past a grid's first or last beat, beats carry on at the step of the edge's two. A stray last
// beat (over the floor, 120 ms after the one before) made the master's beats come four times too
// fast past it, and the follower was seeked several times a second for as long as the outro
// played. Sync's beats have one more at each end, the grid's median step out, so past the
// edges they come at the track's usual beat.
const steadyEdges = new WeakMap<readonly number[], readonly number[]>()
const withSteadyEdges = (beats: readonly number[]): readonly number[] => {
  if (beats.length < 2) return beats
  let edged = steadyEdges.get(beats)
  if (!edged) {
    const steps = beats
      .slice(1)
      .map((ms, i) => ms - beats[i])
      .sort((x, y) => x - y)
    const step = steps[steps.length >> 1]
    edged = [beats[0] - step, ...beats, beats[beats.length - 1] + step]
    steadyEdges.set(beats, edged)
  }
  return edged
}

// The beats sync holds a deck by: none while its grid is held back from the rates.
const syncBeatsOf = (deck: Deck | null): readonly number[] =>
  deck?.info?.held ? [] : withSteadyEdges(beatsOf(deck))

const rolling = (deck: Deck | null): boolean => !!deck?.voice && !deck.voice.paused

const heard = (deck: Deck | null): boolean => !!deck?.starting || rolling(deck)

const holds = (deck: Deck | null, track: DeckTrack): boolean =>
  deck?.contentId === track.contentId && deck.program === track.program

// A held nudge is the DJ moving the beat on purpose: sync waits for its release.
const pinning = (
  decks: Record<Which, Deck | null>,
  pair: PairSettings,
  nudging: Record<Which, number>,
): boolean => {
  const { a, b } = decks
  return (
    followerOf(pair) !== null &&
    !nudging.a &&
    !nudging.b &&
    !!a?.loaded &&
    !!b?.loaded &&
    rolling(a) &&
    rolling(b)
  )
}

const loopEndOf = (deck: Deck, grid: readonly number[], startMs: number, beats: Beats): number =>
  Math.min(msAtBeat(grid, beatAt(grid, startMs) + beats), deck.info?.durationMs || Infinity)

// The loop in the voice's seconds, kept to the track the voice holds: the deck's lead can put a
// loop's first beat before its first sample, where the jump back the voice took over from never
// went either, or its out past its last, where the voice's clock would go round after its sound.
// Cut that way a loop can hold nothing, and the voice going round nothing reads no place. None
// until its end is decoded: the voice goes round only audio it holds.
const loopOf = (deck: Deck): { start: number; end: number } | null => {
  if (!deck.loop || !deck.voice || !reaches(deck, deck.loop.endMs)) return null
  const start = Math.max(0, (deck.loop.startMs - deck.leadMs) / 1000)
  const end = Math.min(deck.voice.duration, (deck.loop.endMs - deck.leadMs) / 1000)
  return end > start ? { start, end } : null
}

// About one frame of audio at 48 kHz: the meter shows what sounded since it last drew.
const METER_SAMPLES = 1024

const meterBuffers = new WeakMap<AnalyserNode, Float32Array<ArrayBuffer>>()

function peakOf(meter: AnalyserNode): number {
  let samples = meterBuffers.get(meter)
  if (!samples) {
    samples = new Float32Array(meter.fftSize)
    meterBuffers.set(meter, samples)
  }
  meter.getFloatTimeDomainData(samples)
  let peak = 0
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]))
  return peak
}

const NO_DECK = {
  cues: [],
  grid: [],
  durationMs: 0,
  bpm: undefined,
  drops: [],
  provisional: false,
  measuring: false,
  keyLockAvailable: true,
}

// Two decks the way a DJ tries a mix on a pair of CDJs: any track on A, any on B, each
// played, stopped and moved on its own, with quantize keeping jumps on the groove and sync
// holding B at A's tempo and beat. tryMix() is the shortcut to try a candidate: both cued the
// same bars before their drops, so they break together.
export function useMixDecks(
  onStart: () => void,
  onMissing: (track: DeckTrack) => void = () => {},
): MixDecks {
  const [info, setInfo] = useState<Record<Which, DeckInfo | null>>({ a: null, b: null })
  const [playing, setPlaying] = useState<Record<Which, boolean>>({ a: false, b: false })
  const [quantize, setQuantizeState] = useState(true)
  const [fade, setFadeState] = useState(FRESH_FADE)
  const [pair, setPair] = useState<PairSettings>(() => pairOf(FRESH_PAIR))
  const [loops, setLoops] = useState<Record<Which, boolean>>({ a: false, b: false })
  const [ready, setReady] = useState<Record<Which, boolean>>({ a: false, b: false })
  const [reach, setReach] = useState<Record<Which, number>>({
    a: Number.POSITIVE_INFINITY,
    b: Number.POSITIVE_INFINITY,
  })
  const [phones, setPhones] = useState(() => phonesOf(FRESH_PHONES))
  const [headphones, setHeadphonesOn] = useState(() => headphonesOutput() !== null)
  const settings = useRef({ quantize, fade, pair: pairOf(pair), phones: phonesOf(phones) })
  const nudging = useRef<Record<Which, 0 | 1 | -1>>({ a: 0, b: 0 })
  const context = useRef<AudioContext | null>(null)
  const unroute = useRef<(() => void) | null>(null)
  const master = useRef<DynamicsCompressorNode | null>(null)
  const bus = useRef<HeadphoneBus | null>(null)
  const cueOut = useRef(cueOutput())
  const [cueLive, setCueLive] = useState(() => cueOutput() !== null)
  // Until the mixer exists nothing says the cue cannot play, so a choice that is not shared or
  // pending is taken as live and the controls do not flash dimmed.
  const refreshLive = useCallback(() => {
    setCueLive(cueOutput() !== null && (bus.current?.live() ?? true))
  }, [])
  // How the bus was last routed. Routing disconnects the room for a moment, so a change that
  // leaves the output as it was (another device plugged in, a USB stick) must not do it again.
  // A room switch parks it on stereo until the new device is known, and nothing widens it before.
  const routedAs = useRef<{
    output: HeadphonesOutput | null
    wide: boolean
    parked: boolean
  } | null>(null)
  // Four discrete channels on a device with fewer may be refused or mis-opened, so the output
  // goes back to stereo before the room's sink switches, and is routed again once it settles.
  const parkBus = useCallback(
    (ear: HeadphoneBus) => {
      const last = routedAs.current
      if (last?.output?.kind !== 'channels' || !last.wide) return
      routedAs.current = { output: last.output, wide: false, parked: true }
      ear.route(null)
      refreshLive()
    },
    [refreshLive],
  )
  const routeBus = useCallback(
    (ear: HeadphoneBus, ctx: AudioContext, output: HeadphonesOutput | null) => {
      const wide = output?.kind === 'channels' && ctx.destination.maxChannelCount >= 4
      const last = routedAs.current
      if (last && last.output === output && (last.parked || last.wide === wide)) return
      routedAs.current = { output, wide, parked: false }
      ear.route(output)
    },
    [],
  )
  // The strips whose tap is on the bus: Web Audio throws on cutting a link that is not there.
  const tapped = useRef(new WeakSet<Strip>())
  const levelsOut = useRef<Record<Which, [number, number]>>({ a: [0, 0], b: [0, 0] })
  const decks = useRef<Record<Which, Deck | null>>({ a: null, b: null })
  const queryClient = useQueryClient()
  const onStartRef = useRef(onStart)
  onStartRef.current = onStart
  const onMissingRef = useRef(onMissing)
  onMissingRef.current = onMissing
  // Counts the tries and the DJ's moves on either deck's transport: a try still waiting for a
  // grid that finds it moved is no longer what the DJ wants, and is dropped.
  const trial = useRef(0)
  // Where each deck stood when the DJ last placed one against the other (or a loop or a nudge
  // did): sync corrects drift from this offset, never the offset. In beats of each grid, so the
  // decks stay together where a tempo wanders (a vinyl rip's grid is no straight line), or in
  // the element's seconds where a deck has no grid or no tempo to match. `per` is how many
  // beats the follower played to each of the master's when it was last measured. `seen` is
  // where the decks stood on the context's clock when it was last brought up to date, which a
  // loop going round on the voice is counted from.
  const anchor = useRef<{
    a: number
    b: number
    beats: boolean
    per?: number
    free?: boolean
    seen: Seen
  } | null>(null)
  // The fine trim's readings so far, and whether a coarse walk is under way.
  const walk = useRef({ coarse: false, sum: 0, n: 0 })
  const frame = useRef<number | null>(null)
  // How far off its tempo the follower runs while sync walks a slip back, put right once sync
  // lets go.
  const bend = useRef(0)
  const rest = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Set the moment a suspend is asked for: until it settles the context still reads running,
  // and a deck started then would play into a context about to go quiet.
  const asleep = useRef(false)
  // The resume on its way: every deck started before it settles waits for the same one, or
  // the second of two started together would find the context reading running too soon.
  const waking = useRef<Promise<void> | null>(null)

  const mark = useCallback((which: Which, on: boolean) => {
    setPlaying((p) => (p[which] === on ? p : { ...p, [which]: on }))
  }, [])

  const markLoop = useCallback((which: Which, on: boolean) => {
    setLoops((l) => (l[which] === on ? l : { ...l, [which]: on }))
  }, [])

  const markReady = useCallback((which: Which, on: boolean) => {
    setReady((r) => (r[which] === on ? r : { ...r, [which]: on }))
  }, [])

  const showReach = useCallback((deck: Deck) => {
    if (decks.current[deck.which] !== deck) return
    const ms = reachOf(deck)
    setReach((r) => (r[deck.which] === ms ? r : { ...r, [deck.which]: ms }))
  }, [])

  const publish = useCallback(() => setPair(pairOf(settings.current.pair)), [])

  const bpms = useCallback(
    (): Record<Which, number | undefined> => ({
      a: tempoOf(decks.current.a?.info),
      b: tempoOf(decks.current.b?.info),
    }),
    [],
  )

  const applyRates = useCallback(() => {
    const { pair } = settings.current
    for (const which of ['a', 'b'] as const) {
      const voice = decks.current[which]?.voice
      if (!voice) continue
      const walk = followerOf(pair) === which ? bend.current : 0
      const tempo = rateOf(which, pair, bpms())
      voice.playbackRate = tempo * (1 + NUDGE * nudging.current[which]) * (1 + walk)
      // After the rate: a voice that changes with it starts at the rate it is to play at.
      voice.tempo = tempo
      voice.preservesPitch = pair.deck[which].keyLock
    }
  }, [bpms])

  const applyMixer = useCallback(() => {
    const fades = volumes(settings.current.fade)
    for (const [i, which] of (['a', 'b'] as const).entries()) {
      const strip = decks.current[which]?.strip
      if (!strip) continue
      const knobs = settings.current.pair.deck[which]
      strip.trim.gain.value = gainOf(knobDb(knobs.trim, TRIM_TOP_DB))
      strip.low.gain.value = knobDb(knobs.low, EQ_TOP_DB)
      strip.mid.gain.value = knobDb(knobs.mid, EQ_TOP_DB)
      strip.hi.gain.value = knobDb(knobs.hi, EQ_TOP_DB)
      strip.fader.gain.value = knobs.fader
      strip.xfade.gain.value = fades[i]
    }
  }, [])

  const applyPhones = useCallback(() => {
    const ear = bus.current
    if (!ear) return
    const { cue, mix, level } = settings.current.phones
    ear.setCue('a', cue.a)
    ear.setCue('b', cue.b)
    ear.setMix(mix)
    ear.setLevel(level)
  }, [])

  // With no headphones chosen nothing hangs off the channels, so the mixer sounds exactly as
  // it did before there were any. Channels already on the mixer follow a change in Settings.
  // The choice is read at the first render and followed from the effect: one made in between
  // is taken up when it subscribes.
  useEffect(() => {
    const follow = (output: HeadphonesOutput | null): void => {
      cueOut.current = output
      const ear = bus.current
      const ctx = context.current
      if (!ear || !ctx) return
      routeBus(ear, ctx, output)
      for (const which of ['a', 'b'] as const) {
        const strip = decks.current[which]?.strip
        if (!strip || tapped.current.has(strip) === !!output) continue
        if (output) {
          strip.hi.connect(ear.input(which))
          tapped.current.add(strip)
        } else {
          strip.hi.disconnect(ear.input(which))
          tapped.current.delete(strip)
        }
      }
    }
    const settle = (): void => {
      setHeadphonesOn(headphonesOutput() !== null)
      const output = cueOutput()
      const ear = bus.current
      const ctx = context.current
      if (output !== cueOut.current) follow(output)
      else if (ear && ctx && output?.kind === 'channels') routeBus(ear, ctx, output)
      refreshLive()
    }
    settle()
    const offHeadphones = onHeadphones(settle)
    const offRoom = watchRoomDevice(settle)
    return () => {
      offHeadphones()
      offRoom()
    }
  }, [routeBus, refreshLive])

  // The channel is put on the mixer when the deck first plays, and taken off when it lets go
  // of its track or closes: a deck loaded and never played costs the mixer nothing.
  const wire = useCallback(
    (deck: Deck, voice: DeckVoice): AudioContext => {
      const ctx = context.current as AudioContext
      const limiter = master.current
      if (deck.strip || !limiter) return ctx
      const source = voice.output
      const band = (type: BiquadFilterType, hz: number): BiquadFilterNode => {
        const filter = ctx.createBiquadFilter()
        filter.type = type
        filter.frequency.value = hz
        return filter
      }
      const strip: Strip = {
        source,
        trim: ctx.createGain(),
        low: band('lowshelf', LOW_HZ),
        mid: band('peaking', MID_HZ),
        hi: band('highshelf', HI_HZ),
        fader: ctx.createGain(),
        spread: ctx.createGain(),
        split: ctx.createChannelSplitter(2),
        left: ctx.createAnalyser(),
        right: ctx.createAnalyser(),
        xfade: ctx.createGain(),
      }
      strip.left.fftSize = METER_SAMPLES
      strip.right.fftSize = METER_SAMPLES
      // A splitter takes its channels as they come, so a mono file would light only the left
      // bar. It refuses any other reading (Chrome throws, and the deck never started), so a
      // two-channel gain read as speakers spreads mono to both sides before it, as it is heard.
      strip.spread.channelCount = 2
      strip.spread.channelCountMode = 'explicit'
      strip.spread.channelInterpretation = 'speakers'
      source
        .connect(strip.trim)
        .connect(strip.low)
        .connect(strip.mid)
        .connect(strip.hi)
        .connect(strip.fader)
        .connect(strip.xfade)
        .connect(limiter)
      // A DJM's channel meter reads after the fader and before the crossfader, so it shows
      // the channel the DJ rides and not where the crossfader sits.
      strip.fader.connect(strip.spread).connect(strip.split)
      strip.split.connect(strip.left, 0)
      strip.split.connect(strip.right, 1)
      if (cueOut.current && bus.current) {
        strip.hi.connect(bus.current.input(deck.which))
        tapped.current.add(strip)
      }
      deck.strip = strip
      applyMixer()
      return ctx
    },
    [applyMixer],
  )

  const wake = useCallback(() => {
    if (rest.current) clearTimeout(rest.current)
    rest.current = null
  }, [])

  // A running context renders silence on the audio thread for as long as the decks sit
  // stopped, about 1 % of the renderer: suspended, the mix rests at 0 %.
  const sleepSoon = useCallback(() => {
    wake()
    rest.current = setTimeout(() => {
      rest.current = null
      const ctx = context.current
      if (!ctx || heard(decks.current.a) || heard(decks.current.b)) return
      asleep.current = true
      waking.current = null
      // Only once the suspend lands: headphones chosen meanwhile open their context in the
      // mixer's state, and the two must agree.
      const ear = bus.current
      ctx.suspend().then(
        () => ear?.suspend(),
        () => {},
      )
    }, REST_MS)
  }, [wake])

  // Made with the first track loaded: the decode is asked for at the context's own rate, so the
  // voice never resamples, and the voice is built in it. Nothing plays yet, so it is put to
  // rest like decks left stopped.
  const mixer = useCallback((): AudioContext => {
    if (context.current) return context.current
    const ctx = new AudioContext()
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = LIMIT_DB
    limiter.knee.value = 0
    limiter.ratio.value = LIMIT_RATIO
    limiter.attack.value = 0
    limiter.release.value = 0.1
    const makeup = ctx.createGain()
    makeup.gain.value = gainOf(-LIMIT_MAKEUP_DB)
    limiter.connect(makeup)
    const ear = createHeadphoneBus(ctx, makeup)
    bus.current = ear
    routedAs.current = null
    ear.onLive(refreshLive)
    applyPhones()
    // The mixer's first switch is on its way before the channels are widened, so the bus is
    // routed to stereo until it lands, as for any later switch of the room's sink.
    routeBus(ear, ctx, null)
    const sink = ctx as AudioContext & AudioSink
    const offSwitch = onSinkSwitch((phase, which) => {
      if (which !== sink || bus.current !== ear) return
      if (phase === 'before') {
        parkBus(ear)
        return
      }
      if (routedAs.current?.parked) routedAs.current = { ...routedAs.current, parked: false }
      routeBus(ear, ctx, cueOut.current)
      refreshLive()
    })
    const offRoute = routeAudio(sink)
    unroute.current = () => {
      offRoute()
      offSwitch()
    }
    if (!isSwitching(sink)) routeBus(ear, ctx, cueOut.current)
    refreshLive()
    // Channels 3 and 4 are there only on an output with four, which the room's output may
    // switch to or from once the mixer is made: the headphones are routed again on the device
    // it landed on. The other ways do not depend on the room's device, and routing them again
    // would cut the headphones each time it switches.
    ctx.addEventListener('sinkchange', () => {
      if (bus.current !== ear || cueOut.current?.kind !== 'channels') return
      if (routedAs.current) routedAs.current = { ...routedAs.current, parked: false }
      routeBus(ear, ctx, cueOut.current)
    })
    master.current = limiter
    context.current = ctx
    sleepSoon()
    return ctx
  }, [sleepSoon, applyPhones, routeBus, parkBus, refreshLive])

  // The context time the last voice let go of is silent from: the mixer is not closed before.
  const quiet = useRef(0)
  // A voice let go of while it plays fades out into its stop a lead ahead: its channel cut off
  // the mixer before that is heard cut the waveform anyway. A start lead on, as the main thread
  // reads the context up to a callback behind.
  const unwire = useCallback((deck: Deck, silentAt = 0) => {
    const strip = deck.strip
    if (!strip) return
    deck.strip = null
    const cut = (): void => {
      for (const node of Object.values(strip)) node.disconnect()
    }
    const ctx = context.current
    const wait = ctx ? silentAt - contextNow(ctx) : 0
    if (!ctx || wait <= 0) {
      cut()
      return
    }
    quiet.current = Math.max(quiet.current, silentAt)
    setTimeout(cut, (wait + startLeadSec(ctx)) * 1000)
  }, [])

  // A deck with no voice plays nothing: it runs at no rate.
  const seenOf = useCallback(
    (a: Deck, b: Deck): Seen => ({
      at: contextNow(context.current as AudioContext),
      ms: { a: positionOf(a), b: positionOf(b) },
      rate: { a: a.voice?.playbackRate ?? 0, b: b.voice?.playbackRate ?? 0 },
    }),
    [],
  )

  // What sync holds is the beats one on the other, not whatever lay between the decks when it
  // took hold: a start, a jump or SYNC itself can leave a few ms, and held as found they stayed
  // for good. `free` keeps the decks as they stand: the DJ's own nudge, or quantize off, which
  // is the DJ placing things by ear.
  const setAnchor = useCallback(
    (free = false) => {
      const { a, b } = decks.current
      walk.current = { coarse: false, sum: 0, n: 0 }
      if (!a?.voice || !b?.voice) {
        anchor.current = null
        return
      }
      const [beatsA, beatsB] = [syncBeatsOf(a), syncBeatsOf(b)]
      const seen = seenOf(a, b)
      // With a tempo missing the decks play unmatched, and beats held one to one would fight
      // the rates every frame.
      anchor.current =
        beatsA.length >= 2 && beatsB.length >= 2 && tempoOf(a.info) && tempoOf(b.info)
          ? {
              a: beatAt(beatsA, positionOf(a)),
              b: beatAt(beatsB, positionOf(b)),
              beats: true,
              free: free || !settings.current.quantize,
              seen,
            }
          : { a: a.voice.currentTime, b: b.voice.currentTime, beats: false, seen }
    },
    [seenOf],
  )

  // A loop goes round on the voice, which shows only as the deck's place falling back by whole
  // loops, and its anchor moves back with it. Read afresh from the clocks instead, the anchor
  // would take in whatever slip was not walked back yet at every wrap. The wraps are what the
  // deck played on the context's clock since it was last seen against where it reads now: a
  // frame later than a loop lasts still counts every one. Counted on every frame, and before a
  // loop is left or resized: a round gone between the last frame and the change is counted
  // against the loop it went round, not lost or divided by the new one. A loop set where there
  // was none, or put on a voice just built, has no round of its own to count.
  const countRounds = useCallback(() => {
    const { a, b } = decks.current
    const held = anchor.current
    if (!held || !a || !b) return
    for (const deck of [a, b]) {
      const bounds = loopOf(deck)
      if (!bounds) continue
      const { seen } = held
      const length = bounds.end - bounds.start
      const played = contextNow(context.current as AudioContext) - seen.at
      const wraps = Math.round(
        (seen.ms[deck.which] / 1000 + played * seen.rate[deck.which] - positionOf(deck) / 1000) /
          length,
      )
      if (wraps <= 0) continue
      // In the beats the anchor is counted in: past a grid's edges the grid as read steps at its
      // edge's two beats, a stray last one four times too fast, and B was seeked every round.
      const beats = withSteadyEdges(beatsOf(deck))
      held[deck.which] -= held.beats
        ? wraps *
          (beatAt(beats, bounds.end * 1000 + deck.leadMs) -
            beatAt(beats, bounds.start * 1000 + deck.leadMs))
        : wraps * length
    }
    held.seen = seenOf(a, b)
  }, [seenOf])

  // Runs only while both decks play with sync: started by whatever makes that true, and
  // falling out on the first frame it is not, so an idle mix keeps no frame loop awake.
  const kick = useCallback(() => {
    const needed = (): boolean => pinning(decks.current, settings.current.pair, nudging.current)
    const run = (): void => {
      if (!needed()) {
        frame.current = null
        if (bend.current) {
          bend.current = 0
          applyRates()
        }
        return
      }
      countRounds()
      const { pair } = settings.current
      const follower = followerOf(pair)
      const f = follower && decks.current[follower]
      const m = follower && decks.current[otherOf(follower)]
      if (
        follower &&
        f?.voice &&
        m?.voice &&
        anchor.current &&
        pinning(decks.current, pair, nudging.current)
      ) {
        // The follower's element runs bent, so the tempos it should keep come from the decks.
        const bpm = bpms()
        const rateM = rateOf(otherOf(follower), pair, bpm)
        const ratio = rateOf(follower, pair, bpm) / rateM
        let base = ratio * rateM
        let expected: number
        const [beatsM, beatsF] = [syncBeatsOf(m), syncBeatsOf(f)]
        // Taken by their beats, both grids had two at least. One held back from the rates since
        // has none for sync to read, and every reading was no number: the pair is held by the
        // clocks from where it stands.
        if (anchor.current.beats && (beatsM.length < 2 || beatsF.length < 2)) setAnchor()
        if (anchor.current.beats) {
          const beatM = beatAt(beatsM, positionOf(m))
          // The tempo each track has here, from its grid: the follower runs at the one that
          // keeps its beats under the master's, so the bend only walks back what slips. Run
          // at the one tempo of its tag, a track that wanders fell behind again at once.
          const local = beatMsAt(beatsF, beatAt(beatsF, positionOf(f))) / beatMsAt(beatsM, beatM)
          // Beats of the follower to each of the master's: matched, half time or double.
          const per = [0.5, 1, 2].reduce((best, k) =>
            Math.abs(Math.log((k * local) / ratio)) < Math.abs(Math.log((best * local) / ratio))
              ? k
              : best,
          )
          // The master's slider can take the pair from half time to beat for beat: the offset
          // was counted the other way, so it is taken afresh instead of throwing the follower
          // bars ahead.
          if (anchor.current.per !== undefined && anchor.current.per !== per) setAnchor()
          anchor.current.per = per
          base = rateM * per * local
          const from = anchor.current
          // A beat before the grid's first is a negative count, and still a place.
          const off = from[follower] - from[otherOf(follower)] * per
          // Half time puts a beat of the follower under every other one of the master's.
          const step = Math.min(1, per)
          const beat = (from.free ? off : Math.round(off / step) * step) + beatM * per
          expected = Math.max(0, msAtBeat(beatsF, beat) - f.leadMs) / 1000
        } else
          expected = candidateAt(
            {
              startA: anchor.current[otherOf(follower)],
              startB: anchor.current[follower],
              rate: ratio,
            },
            m.voice.currentTime,
          )
        const drift = f.voice.currentTime - expected
        const late = drift < 0 ? 1 : -1
        const trim = walk.current
        if (Math.abs(drift) > SEEK_DRIFT_SEC) {
          f.voice.currentTime = expected
          bend.current = 0
          walk.current = { coarse: false, sum: 0, n: 0 }
        } else if (Math.abs(drift) > COARSE_SEC) {
          bend.current = late * NUDGE
          walk.current = { coarse: true, sum: 0, n: 0 }
        } else if (trim.coarse) {
          if (drift * bend.current >= 0) {
            bend.current = 0
            trim.coarse = false
          }
        } else {
          trim.sum += drift
          if (++trim.n >= TRIM_READINGS) {
            const mean = trim.sum / trim.n
            trim.sum = 0
            trim.n = 0
            bend.current =
              Math.abs(mean) < TRIM_FROM_SEC
                ? 0
                : Math.max(-BEND, Math.min(BEND, Math.round((-mean / TRIM_OVER_SEC) * 1000) / 1000))
          }
        }
        // The last line against a grid wrong in a way that still looks like beats. `per` takes
        // the half, whole or double of the follower's beat nearest the tempos matched, so where
        // the grids agree with any of the three the follower runs within a factor of √2 of its
        // matched rate (the geometric middle between one multiple and the next): a grid that
        // changes tempo past its tag stays inside, an absurd step does not. The bend goes on top.
        const matched = ratio * rateM
        const held = Math.min(matched * Math.SQRT2, Math.max(matched / Math.SQRT2, base))
        const rate = held * (1 + bend.current)
        if (f.voice.playbackRate !== rate) f.voice.playbackRate = rate
      } else if (bend.current) {
        bend.current = 0
        walk.current = { coarse: false, sum: 0, n: 0 }
        applyRates()
      }
      const { a, b } = decks.current
      if (anchor.current && a && b) anchor.current.seen = seenOf(a, b)
      frame.current = requestAnimationFrame(run)
    }
    if (frame.current === null && needed()) frame.current = requestAnimationFrame(run)
  }, [bpms, applyRates, setAnchor, seenOf, countRounds])

  // Sync runs on animation frames, which stop while the window is hidden: a bend caught mid-walk
  // ran on for as long, up to 4 % off, and the follower left at the last beat's local tempo drifted
  // (468/469 on two 128 BPM grids in whole ms, a flam after some 15 s). Hidden, the follower plays
  // at the tempo it is matched to, unbent; a grid whose tempo really changes goes unfollowed until
  // the window is back. The rounds a loop went at the old rate are counted first and the decks
  // seen again at the new one, so the first frame back counts the time hidden at the rate it was
  // played at, and the walk starts afresh.
  useEffect(() => {
    const hidden = (): void => {
      const { pair } = settings.current
      const follower = followerOf(pair)
      const f = follower && decks.current[follower]
      if (document.visibilityState !== 'hidden' || !f?.voice) return
      // A nudge held on the follower stops sync, not the bend it caught mid-walk: that bend is
      // dropped all the same, and the nudge plays on its own.
      if (!pinning(decks.current, pair, nudging.current)) {
        if (!bend.current) return
        bend.current = 0
        walk.current = { coarse: false, sum: 0, n: 0 }
        applyRates()
        return
      }
      countRounds()
      bend.current = 0
      walk.current = { coarse: false, sum: 0, n: 0 }
      f.voice.playbackRate = rateOf(f.which, pair, bpms())
      const { a, b } = decks.current
      if (anchor.current && a && b) anchor.current.seen = seenOf(a, b)
    }
    document.addEventListener('visibilitychange', hidden)
    return () => document.removeEventListener('visibilitychange', hidden)
  }, [countRounds, bpms, seenOf, applyRates])

  // Lets the decks' rates and sync work from the tempo a held grid brought. Rates and sync's
  // offset are taken together: the new tempo against the offset of the old one would throw the
  // follower off its place on the next frame.
  const takeTempos = useCallback(
    (which: readonly Which[] = ['a', 'b']) => {
      let taken = false
      for (const w of which) {
        const deck = decks.current[w]
        if (!deck?.info?.held) continue
        const info = { ...deck.info, held: undefined }
        deck.info = info
        setInfo((i) => ({ ...i, [w]: info }))
        taken = true
      }
      if (!taken) return
      bend.current = 0
      applyRates()
      setAnchor()
      kick()
    },
    [applyRates, setAnchor, kick],
  )

  // Both filled in once setMaster exists, further down.
  const handOn = useRef<(which: Which) => void>(() => {})
  const masterTo = useRef<(which: Which) => void>(() => {})

  const halt = useCallback(
    (deck: Deck) => {
      deck.ticket++
      deck.starting = false
      deck.previewing = false
      deck.voice?.pause()
      if (live(deck)) mark(deck.which, false)
      sleepSoon()
    },
    [mark, sleepSoon],
  )

  // A stop the DJ makes, or the track's end: the one kind of stop that hands the master on.
  // Chromium pauses the element before it fires `ended`, so a track that ran out no longer
  // reads as rolling and says so itself.
  const stop = useCallback(
    (deck: Deck, ranOut = false) => {
      const played = (ranOut || rolling(deck)) && !deck.previewing
      halt(deck)
      if (played) handOn.current(deck.which)
    },
    [halt],
  )

  // A handed-over track A has not taken yet. Another track put on A first ends the handover
  // there: the small player closes all the same, or it went on sounding under the decks.
  const handing = useRef<{ deck: Deck; done: () => void } | null>(null)

  // A decode in flight holds the file open, and on Windows an open file blocks a conversion's
  // rename of it. The deck keeps its place and decodes the file again the next time it is used,
  // so a track rewritten in place is heard as it now is, as the media element did. A file that
  // could not be read lets go the same way, and is tried again on the next use.
  const letGo = useCallback(
    (deck: Deck) => {
      halt(deck)
      // A lost its track while it waited for the small player's place: the small player sounds
      // on, and A is a deck that let go like any other, never sent to that place afterwards.
      if (handing.current?.deck === deck) {
        handing.current = null
        markReady(deck.which, true)
      }
      // A try waiting for this deck is over: read again only on the DJ's next use, it lined the
      // pair up then, out of nowhere.
      trial.current++
      if (deck.released || (!deck.voice && !deck.loading)) {
        unwire(deck)
        return
      }
      if (deck.voice) deck.at = deck.voice.currentTime
      unwire(deck, drop(deck))
      deck.released = true
      deck.loaded = false
      showReach(deck)
    },
    [halt, unwire, showReach, markReady],
  )

  // A track no length said was too long for memory, found so by its decode: it streams from
  // then on, with the element's offset to the program and no key lock, as a set known long does.
  const streamLead = useCallback(
    (deck: Deck): Promise<number> =>
      window.api.cues.auditionLead(deck.contentId).catch((e: unknown) => {
        throw new Error(`the element's lead could not be read: ${reasonOf(e)}`)
      }),
    [],
  )
  const streamOn = useCallback((deck: Deck, leadMs: number) => {
    if (!deck.info) return
    const info = { ...deck.info, keyLockAvailable: false }
    deck.streamed = true
    // Where the DJ sent the deck while it decoded is a place in the track: kept in seconds of the
    // decoder the waveform is drawn with, it came up the two leads' difference off.
    deck.at = Math.max(0, deck.at * 1000 + deck.leadMs - leadMs) / 1000
    deck.leadMs = leadMs
    deck.info = info
    setInfo((i) => ({ ...i, [deck.which]: info }))
  }, [])
  const streamInstead = useCallback(
    async (deck: Deck) => {
      const leadMs = await streamLead(deck)
      if (live(deck)) streamOn(deck, leadMs)
    },
    [streamLead, streamOn],
  )

  // One path for the first voice and any replacing it: a replacement set up apart would land
  // with the first voice's key lock or handlers.
  const install = useCallback(
    (deck: Deck, voice: DeckVoice) => {
      deck.voice = voice
      // Judged again on every voice built: a deck that let go of its file and built its voice
      // again with a stretcher holds its key once more.
      const available = !deck.streamed && !voice.noKeyLock
      if (deck.info && deck.info.keyLockAvailable !== available) {
        if (voice.noKeyLock)
          window.api.logError(
            `mix deck: ${deck.path} plays without key lock (${reasonOf(voice.noKeyLock)})`,
          )
        const info = { ...deck.info, keyLockAvailable: available }
        deck.info = info
        setInfo((i) => ({ ...i, [deck.which]: info }))
      }
      voice.onended = () => stop(deck, true)
      // A streamed file failing mid-play (a NAS dropping out) is the file gone, as a failed
      // decode is: the element plays on in silence otherwise, and sync keeps seeking it.
      voice.onerror = (e) => {
        if (deck.voice !== voice) return
        window.api.logError(`mix deck: ${deck.path} stopped reading (${reasonOf(e)})`)
        onMissingRef.current(deck.track)
        stop(deck)
        letGo(deck)
      }
      voice.currentTime = deck.at
      if (deck.loop) {
        deck.loopDue = !reaches(deck, deck.loop.endMs)
        voice.setLoop(loopOf(deck))
      }
      applyRates()
    },
    [stop, letGo, applyRates],
  )

  const decodedWhole = useCallback(
    (deck: Deck) => {
      deck.decoding = null
      loopOnceDecoded(deck)
      showReach(deck)
      for (const run of deck.whole.splice(0)) safely(deck, run)
      drain(deck)
    },
    [showReach],
  )

  const becomeReady = useCallback(
    (deck: Deck) => {
      markReady(deck.which, true)
      deck.loaded = true
      drain(deck)
    },
    [markReady],
  )

  const fetchVoice = useCallback(
    (deck: Deck) => {
      const loading = new AbortController()
      const { signal } = loading
      deck.loading = loading
      // Only the decode reads the file: a voice that cannot be built is the app's fault, and
      // telling the DJ the file is missing would blame every track for it.
      let reading = false
      // Kept once handed out: later chunks only move what the deck shows as decoded, and the end
      // of this decode decides whether the voice built on the buffer holds the whole track.
      let handed: { pcm: FillingPcm; whole: Promise<DeckPcm> } | null = null
      let showing: ReturnType<typeof setTimeout> | undefined
      const decode = async (): Promise<DeckVoice> => {
        const ctx = mixer()
        reading = true
        if (!deck.streamed)
          try {
            // Ready once what it sounds from first is decoded: a whole five-minute AIFF from a NAS
            // kept PLAY off for 1.8 s.
            const pcm = await new Promise<DeckPcm | FillingPcm>((resolve, reject) => {
              const whole = loadDeckPcm(
                deck.path,
                ctx.sampleRate,
                signal,
                deck.lengthSec,
                (filling) => {
                  if (handed) {
                    queueMicrotask(() => {
                      loopOnceDecoded(deck)
                      drain(deck)
                    })
                    if (showing !== undefined) return
                    showing = setTimeout(() => {
                      showing = undefined
                      showReach(deck)
                    }, SHOWN_EVERY_MS)
                    return
                  }
                  if (filling.frames < (deck.at + AHEAD_SEC) * ctx.sampleRate) return
                  handed = { pcm: filling, whole }
                  // From now on the deck is sent only where it has audio, its voice built or not.
                  deck.decoding = filling
                  showReach(deck)
                  resolve(filling)
                },
              )
              whole.then(resolve, reject)
            })
            reading = false
            // Another track put on the deck meanwhile: this one is never built.
            signal.throwIfAborted()
            return createDeckVoice(ctx, pcm)
          } catch (e) {
            if (!(e instanceof TooLongForMemory)) throw e
            // The lead is no read of the file: its failing is not the file missing. The element
            // that follows reads the file again.
            reading = false
            await streamInstead(deck)
            signal.throwIfAborted()
            reading = true
          }
        return createElementVoice(ctx, mediaUrl(deck.path), signal)
      }
      // A length the collection had short: the decode outgrew the buffer the voice plays, or
      // what a deck holds. The deck takes the track as a decode that waited for it whole would
      // have built it, where it is and playing if it was; the first buffer goes with its voice.
      // A stream's lead is the deck's only once its voice is: one that never came leaves the deck
      // on the decoded track's lead and place.
      const replace = (
        voice: DeckVoice,
        make: (reads: () => void) => Promise<{ next: DeckVoice; streamLeadMs?: number }>,
      ): void => {
        // As on the first decode, only a read of the file failing is the file missing.
        let reading = false
        make(() => {
          reading = true
        }).then(
          ({ next, streamLeadMs }) => {
            if (signal.aborted || deck.voice !== voice) {
              next.dispose()
              return
            }
            const running = rolling(deck)
            deck.at = voice.currentTime
            if (streamLeadMs !== undefined) streamOn(deck, streamLeadMs)
            unwire(deck, drop(deck))
            install(deck, next)
            if (running) {
              wire(deck, next)
              void next.play().catch(() => halt(deck))
              setAnchor()
              kick()
            }
            decodedWhole(deck)
          },
          (e) => {
            if (signal.aborted || deck.voice !== voice) return
            window.api.logError(
              reading
                ? `mix deck: ${deck.path} could not be loaded (${reasonOf(e)})`
                : `mix deck: no voice could be built for ${deck.path} (${reasonOf(e)})`,
            )
            if (reading) onMissingRef.current(deck.track)
            letGo(deck)
          },
        )
      }
      const follow = (voice: DeckVoice, { pcm, whole }: NonNullable<typeof handed>): void => {
        whole.then(
          (full) => {
            if (deck.voice !== voice) return
            if (!pcm.done) {
              replace(voice, async () => ({ next: await createDeckVoice(mixer(), full) }))
              return
            }
            deck.loading = null
            decodedWhole(deck)
          },
          (e) => {
            if (signal.aborted || deck.voice !== voice) return
            if (e instanceof TooLongForMemory) {
              replace(voice, async (reads) => {
                const streamLeadMs = await streamLead(deck)
                signal.throwIfAborted()
                reads()
                const next = await createElementVoice(mixer(), mediaUrl(deck.path), signal)
                return { next, streamLeadMs }
              })
              return
            }
            // Main let go of it for a save landing over the file: as a deck that let go itself.
            if (e instanceof DecodeLetGo) {
              letGo(deck)
              return
            }
            voice.onerror?.(e instanceof Error ? e : new Error(String(e)))
          },
        )
      }
      void decode().then(
        (voice) => {
          if (signal.aborted) {
            voice.dispose()
            return
          }
          // A decode still writing under the voice is let go of with it.
          if (!handed) deck.loading = null
          install(deck, voice)
          // A taking the small player's track is ready only once it lands on its place.
          if (handing.current?.deck !== deck) becomeReady(deck)
          if (handed) follow(voice, handed)
          else decodedWhole(deck)
        },
        (e) => {
          // A deck that let go on purpose, or closed, abandoned the decode: no file is gone.
          if (signal.aborted) return
          markReady(deck.which, true)
          // Main let go of it for a save landing over the file: as a deck that let go itself.
          if (e instanceof DecodeLetGo) {
            letGo(deck)
            return
          }
          window.api.logError(
            reading
              ? `mix deck: ${deck.path} could not be loaded (${reasonOf(e)})`
              : `mix deck: no voice could be built for ${deck.path} (${reasonOf(e)})`,
          )
          if (reading) onMissingRef.current(deck.track)
          letGo(deck)
        },
      )
    },
    [
      mixer,
      halt,
      letGo,
      streamInstead,
      markReady,
      becomeReady,
      install,
      decodedWhole,
      showReach,
      unwire,
      wire,
      setAnchor,
      kick,
      streamOn,
      streamLead,
    ],
  )

  const close = useCallback(
    (which: Which, replacing = false) => {
      const deck = decks.current[which]
      if (!deck) return
      decks.current[which] = null
      deck.closed = true
      deck.unhold()
      unwire(deck, drop(deck))
      anchor.current = null
      if (!replacing) setInfo((i) => ({ ...i, [which]: null }))
      mark(which, false)
      markLoop(which, false)
      markReady(which, false)
      setReach((r) => ({ ...r, [which]: Number.POSITIVE_INFINITY }))
      sleepSoon()
    },
    [mark, markLoop, markReady, unwire, sleepSoon],
  )

  const open = useCallback(
    (which: Which, track: DeckTrack): Deck | null => {
      const path = track.path
      if (!path) return null
      const deck: Deck = {
        which,
        contentId: track.contentId,
        program: track.program,
        path,
        track,
        closed: false,
        info: null,
        leadMs: 0,
        streamed: false,
        lengthSec: 0,
        voice: null,
        loading: null,
        decoding: null,
        whole: [],
        loaded: false,
        released: false,
        at: 0,
        cueMs: 0,
        queue: [],
        measured: [],
        unhold: () => {},
        strip: null,
        loop: null,
        loopDue: false,
        ticket: 0,
        starting: false,
        cueHeld: false,
        previewing: false,
      }
      decks.current[which] = deck
      void Promise.all([
        window.api.cues.trackCues(track.contentId),
        window.api.cues.deckLead(track.contentId),
      ])
        .then(async ([read, decodedLeadMs]) => {
          if (!live(deck)) return
          const grid = risingBeats(read?.grid ?? [])
          const cues = read?.cues ?? []
          const measuring = !!read && !read.analysed && cueProgramOf(track.contentId).surcoGrid
          // A track whose length neither the read nor the collection knows is tried in memory,
          // as every track that fits is.
          const lengthSec = (read?.durationMs ?? 0) / 1000 || track.durationSec || 0
          const streamed = lengthSec * mixer().sampleRate > MAX_VOICE_FRAMES
          // The element decodes with Chromium's decoder, not ffmpeg's: its offset to the
          // program is the one the other players use.
          const leadMs = streamed
            ? await window.api.cues.auditionLead(track.contentId)
            : decodedLeadMs
          if (!live(deck)) return
          const deckInfo: DeckInfo = {
            track,
            cues,
            grid,
            durationMs: read?.durationMs ?? 0,
            bpm: grid.find((b) => b.bpm)?.bpm ?? track.bpm,
            drops: dropsOf(cues),
            provisional: false,
            measuring,
            keyLockAvailable: !streamed,
          }
          deck.info = deckInfo
          deck.leadMs = leadMs
          deck.streamed = streamed
          deck.lengthSec = lengthSec
          fetchVoice(deck)
          deck.unhold = holdForAudition(path, () => letGo(deck), DECK_HOLDS)
          applyRates()
          setInfo((i) => ({ ...i, [which]: deckInfo }))
          if (!measuring) return
          const stopMeasuring = (): void => {
            const settled = deck.info
            if (settled?.measuring) {
              const cleared = { ...settled, measuring: false }
              deck.info = cleared
              setInfo((i) => ({ ...i, [which]: cleared }))
            }
            for (const run of deck.measured.splice(0))
              try {
                run()
              } catch (e) {
                window.api.logError(
                  `mix deck: the try waiting for the grid of ${track.contentId} failed (${reasonOf(e)})`,
                )
              }
          }
          const giveUp = setTimeout(() => {
            if (live(deck)) stopMeasuring()
          }, MEASURE_WAIT_MS)
          // The deck plays meanwhile, and keeps this grid until it is loaded again: a grid that
          // moved under it later (rekordbox analysing the track, the editor reading it again)
          // would throw its loop and sync off. The measure is the cue editor's own query, so a
          // track open in both is measured once.
          const query = surcoGridQuery(track.contentId)
          void queryClient
            .fetchQuery(query)
            .catch(() => null)
            .then((surco) => {
              // A miss may be a grid next time (a file back on its NAS): the next load asks again.
              // Marked stale, not removed: the cue editor open on the track keeps its miss
              // instead of measuring the file again.
              if (!surco)
                queryClient.invalidateQueries({
                  queryKey: query.queryKey,
                  exact: true,
                  refetchType: 'none',
                })
              clearTimeout(giveUp)
              if (!live(deck)) return
              try {
                if (!surco?.grid.length) return
                // Only a deck the room hears keeps its tempo for the rates, and a stopped deck
                // whose tempo a heard follower is matched to: any other takes the new one now.
                const other = otherOf(which)
                const sounding =
                  heard(deck) ||
                  (heard(decks.current[other]) && followerOf(settings.current.pair) === other)
                // On what the deck has now: its voice may have found it cannot hold its key.
                const measured: DeckInfo = {
                  ...(deck.info ?? deckInfo),
                  // With no bass to place the bar on, bars count from the first beat: a beat 0
                  // leaves the deck's beat meter blank and a bar jump nothing to stand on.
                  grid: surco.words?.length
                    ? withBars(risingBeats(surco.grid), surco.words)
                    : risingBeats(surco.grid).map((b, i) => ({ ...b, beat: (i % 4) + 1 })),
                  bpm: surco.bpm,
                  provisional: true,
                  measuring: false,
                  held: sounding ? { bpm: deckInfo.bpm } : undefined,
                }
                deck.info = measured
                setInfo((i) => ({ ...i, [which]: measured }))
                if (sounding) return
                // Nothing the room hears depends on this tempo: rates and sync's offset take it
                // now, from where the decks are, and nothing moves.
                applyRates()
                setAnchor()
                kick()
              } catch (e) {
                // An answer that cannot be read is no grid: the deck plays on without one.
                window.api.logError(
                  `mix deck: Surco's grid for ${track.contentId} unreadable (${reasonOf(e)})`,
                )
              } finally {
                stopMeasuring()
              }
            })
        })
        .catch((e) => {
          if (!live(deck)) return
          window.api.logError(`mix deck: the reads for ${path} failed (${reasonOf(e)})`)
          // The deck kept the old track on show while these reads ran: never beside the new one.
          setInfo((i) => ({ ...i, [which]: null }))
        })
      return deck
    },
    [applyRates, fetchVoice, letGo, setAnchor, kick, queryClient, mixer],
  )

  const whenMeasured = useCallback((deck: Deck, fn: () => void) => {
    if (deck.info?.measuring) deck.measured.push(fn)
    else fn()
  }, [])

  // Runs `fn` once the deck's voice can be moved and played, decoding again a file a
  // conversion made it let go of. A deck replaced since is never decoded again: a try still
  // waiting on the other deck reached one that went missing, read its file a second time and
  // marked the deck now in its slot ready. On a deck that can play it runs at once, a move past
  // what is decoded refused.
  const whenReady = useCallback(
    (deck: Deck, fn: (voice: DeckVoice) => unknown) => {
      if (!live(deck)) return
      const go = (): boolean => !live(deck) || !deck.voice || fn(deck.voice) !== false
      if (deck.released) {
        deck.released = false
        fetchVoice(deck)
      }
      if (!deck.loaded) {
        deck.queue.push(go)
        return
      }
      go()
    },
    [fetchVoice],
  )

  // As whenReady, once the track is decoded whole: a try lines the decks up on their drops,
  // places the decode may not have reached yet.
  const whenWhole = useCallback(
    (deck: Deck, fn: () => void) => {
      whenReady(deck, () => {
        if (!deck.decoding) fn()
        else
          deck.whole.push(() => {
            if (live(deck) && deck.voice) fn()
          })
      })
    },
    [whenReady],
  )

  const deckOf = useCallback((which: Which): Deck | null => decks.current[which], [])

  // The voice seconds that put a deck about to start at `ms` in the other deck's beat. A stopped
  // element sounds from where it stands the moment PLAY reaches it, a start lead before a voice
  // in memory: it is put that much back, or it ran ahead of the beat from its first kick.
  const phasedSec = useCallback((deck: Deck, ms: number): number => {
    const sec = Math.max(0, ms - deck.leadMs) / 1000
    const ctx = context.current
    if (!deck.streamed || !deck.voice?.paused || !ctx) return sec
    return Math.max(0, sec - startLeadSec(ctx) * deck.voice.playbackRate)
  }, [])

  const endLoop = useCallback(
    (deck: Deck) => {
      countRounds()
      deck.loop = null
      deck.voice?.setLoop(null)
      if (live(deck)) markLoop(deck.which, false)
    },
    [markLoop, countRounds],
  )

  // Every way the mix moves a deck outside its loop ends it: the loop would pull it back.
  const leaveLoop = useCallback(
    (deck: Deck, ms: number) => {
      if (deck.loop && (ms < deck.loop.startMs || ms >= deck.loop.endMs)) endLoop(deck)
    },
    [endLoop],
  )

  // A deck that follows the master moves to the master's place in the beat, by the shortest way,
  // the way SYNC does on a CDJ or in djay. Its element is set directly: the cue point stays where
  // the DJ put it.
  const alignToMaster = useCallback(
    (deck: Deck) => {
      const { pair } = settings.current
      const master = decks.current[otherOf(deck.which)]
      if (followerOf(pair) !== deck.which || !deck.voice || !master?.loaded || !rolling(master))
        return
      const beatsM = master.info?.grid.map((b) => b.ms) ?? []
      const beatsF = deck.info?.grid.map((b) => b.ms) ?? []
      if (beatsM.length < 2 || beatsF.length < 2) return
      const ratio = master.info?.bpm && deck.info?.bpm ? master.info.bpm / deck.info.bpm : 1
      if (ratio > HALF_OR_DOUBLE || ratio < 1 / HALF_OR_DOUBLE) return
      const at = beatAt(beatsM, positionOf(master))
      const to = quantizeTo(beatsF, positionOf(deck), at - Math.floor(at))
      const sec = phasedSec(deck, to)
      if (Math.abs(deck.voice.currentTime - sec) * 1000 < ALIGNED_MS) return
      leaveLoop(deck, to)
      deck.voice.currentTime = sec
    },
    [leaveLoop, phasedSec],
  )

  // `align` is the DJ's own press of PLAY on a deck that follows: the other starts (a mix tried,
  // a hot cue) put the deck where they mean it.
  const start = useCallback(
    (deck: Deck, align = false) => {
      // A grid held while the pair played has no sound left to step under once both are quiet.
      if (!heard(decks.current.a) && !heard(decks.current.b)) takeTempos()
      const ticket = ++deck.ticket
      deck.previewing = false
      deck.starting = true
      mark(deck.which, true)
      wake()
      whenReady(deck, (voice) => {
        if (deck.ticket !== ticket) return
        if (align) alignToMaster(deck)
        // Its own hold would stop it: the hold is taken again once the others are stopped.
        deck.unhold()
        stopAuditionsOf(deck.path, DECK_HOLDS)
        deck.unhold = holdForAudition(deck.path, () => letGo(deck), DECK_HOLDS)
        const ctx = wire(deck, voice)
        onStartRef.current()
        const mine = (): boolean => live(deck) && deck.ticket === ticket
        const go = (): void => {
          if (!mine()) return
          // The whole track may have been swapped in while the mixer woke: it is the one to
          // start, not the voice let go of with the swap.
          const current = deck.voice
          if (!current) return
          if (current !== voice) wire(deck, current)
          deck.starting = false
          void current
            .play()
            .then(() => {
              if (!live(deck) || current.paused) return
              mark(deck.which, true)
              kick()
            })
            .catch(() => {
              if (deck.ticket === ticket) halt(deck)
            })
          setAnchor()
          kick()
        }
        // A voice started into a context that is not running moves with no sound, its first
        // kick lost: the deck waits for the resume, which settles after any suspend asked for
        // before it. A context known to run starts the deck at once.
        if (!waking.current && ctx.state === 'running' && !asleep.current) {
          go()
          return
        }
        if (!waking.current) {
          asleep.current = false
          const resumed: Promise<void> = ctx.resume().finally(() => {
            if (waking.current === resumed) waking.current = null
          })
          waking.current = resumed
          // Only once the resume lands: headphones chosen meanwhile open their context while the
          // mixer is still asleep, and the two must agree.
          const ear = bus.current
          resumed.then(
            () => ear?.resume(),
            () => {},
          )
        }
        waking.current.then(go, () => {
          if (mine()) halt(deck)
        })
      })
    },
    [mark, wake, whenReady, alignToMaster, letGo, wire, kick, halt, setAnchor, takeTempos],
  )

  // A deck sent elsewhere is the DJ moving on: the loop would drag it back.
  const place = useCallback(
    (deck: Deck, ms: number) => {
      if (!deck.voice) return
      leaveLoop(deck, ms)
      deck.voice.currentTime = Math.max(0, ms - deck.leadMs) / 1000
      if (deck.voice.paused) deck.cueMs = ms
    },
    [leaveLoop],
  )

  const quantized = useCallback((deck: Deck, ms: number): number => {
    const beats = deck.info?.grid.map((b) => b.ms) ?? []
    if (!settings.current.quantize || beats.length < 2) return ms
    const other = decks.current[deck.which === 'a' ? 'b' : 'a']
    const otherBeats = other?.info?.grid.map((b) => b.ms) ?? []
    let phase = 0
    if (other?.voice && other.loaded && !other.voice.paused && otherBeats.length >= 2) {
      const at = beatAt(otherBeats, positionOf(other))
      phase = at - Math.floor(at)
    }
    return quantizeTo(beats, ms, phase)
  }, [])

  // Where a cue jump lands while SYNC ties the decks and the other one is heard: the first
  // place from the cue on that sits where the other deck is in its beat, as a CDJ does with
  // sync and quantize. Taken where it lies, the deck stood wherever in the beat the press fell
  // and sync then held that slip. Never before the cue: the sound ahead of the mark is not
  // what the DJ asked for, and the start of a loop or of the track has nothing before it.
  // Quantize off is the DJ asking for the mark itself.
  const phasing = useCallback((deck: Deck, ms: number): { ms: number; phased: boolean } => {
    const other = decks.current[otherOf(deck.which)]
    const { quantize, pair } = settings.current
    if (!quantize || followerOf(pair) === null || !other?.loaded || !rolling(other))
      return { ms, phased: false }
    // The beats sync counts by, so it holds the deck where the jump put it.
    const [beatsD, beatsO] = [withSteadyEdges(beatsOf(deck)), withSteadyEdges(beatsOf(other))]
    if (beatsD.length < 2 || beatsO.length < 2) return { ms, phased: false }
    // With a tempo missing the decks play unmatched: there is no beat to land on.
    const [bpmD, bpmO] = [tempoOf(deck.info), tempoOf(other.info)]
    if (!bpmD || !bpmO) return { ms, phased: false }
    // This deck's beats to each of the other's, as sync holds them: matched, half or double.
    const ratio = bpmD / bpmO
    const per = ratio > HALF_OR_DOUBLE ? 2 : ratio < 1 / HALF_OR_DOUBLE ? 0.5 : 1
    // Counted from the grid's first beat, which the edged grid has one before: half time puts
    // the deck's beat on the other's beats the grids count even, as before past the edges too.
    const at = (beatAt(beatsO, positionOf(other)) - 1) * per
    const phase = at - Math.floor(at)
    // The hair under a whole beat is a cue already in place, not one a beat away.
    const to = msAtBeat(beatsD, Math.ceil(beatAt(beatsD, ms) - phase - 1e-6) + phase)
    return to > (deck.info?.durationMs || Infinity)
      ? { ms, phased: false }
      : { ms: to, phased: true }
  }, [])

  // `exact` is for a jump aimed at a mark (a cue): the DJ put it between beats by ear, and
  // snapping it to the grid left the playhead up to half a beat off the mark it jumped to.
  // With no other deck to keep time with it still lands on the mark.
  // The move itself, taken only where the deck has audio. A queued jump looks again with it on
  // every read of the decode: no look is the DJ pressing again, so none ends a try.
  const moveTo = useCallback(
    (deck: Deck, ms: number, exact: boolean): boolean => {
      const stopped = !!deck.voice?.paused
      const to = exact ? (heard(deck) ? phasing(deck, ms).ms : ms) : quantized(deck, ms)
      if (!reaches(deck, to)) return false
      place(deck, to)
      // A deck still starting is moved to its place in the beat, and its cue point stays on
      // the mark.
      if (exact && stopped) deck.cueMs = ms
      setAnchor()
      return true
    },
    [place, quantized, phasing, setAnchor],
  )

  const seek = useCallback(
    (which: Which, ms: number, exact = false): boolean => {
      trial.current++
      const deck = deckOf(which)
      if (!deck) return false
      // A deck still opening its file is read where it was asked to go, so the next step of a
      // swipe moves on from there instead of asking for the same place again. One whose decode
      // already runs has its voice put where it is decoded: the move waits for its place.
      if (!deck.voice && !deck.decoding) deck.at = Math.max(0, ms - deck.leadMs) / 1000
      // Said taken while it waits for the deck to play, as a move always was then.
      let taken = true
      whenReady(deck, () => {
        taken = moveTo(deck, ms, exact)
        return taken
      })
      return taken
    },
    [deckOf, whenReady, moveTo],
  )

  const play = useCallback(
    (which: Which) => {
      trial.current++
      takeTempos()
      const deck = deckOf(which)
      if (deck) start(deck, true)
    },
    [deckOf, start, takeTempos],
  )

  const pause = useCallback(
    (which: Which) => {
      trial.current++
      const deck = decks.current[which]
      if (deck) stop(deck)
    },
    [stop],
  )

  const toggle = useCallback(
    (which: Which) => {
      trial.current++
      const deck = decks.current[which]
      // PLAY pressed under a held CUE keeps the deck going once CUE is let go, as on a CDJ.
      if (deck?.previewing) deck.previewing = false
      else if (deck && heard(deck)) stop(deck)
      else play(which)
    },
    [stop, play],
  )

  // A CDJ's CUE: playing, back to the cue point and stopped there; stopped elsewhere, the cue
  // point moves here (on the beat with Quantize); stopped on it, it plays while held.
  const cue = useCallback(
    (which: Which) => {
      trial.current++
      const deck = decks.current[which]
      if (!deck) return
      deck.cueHeld = true
      whenReady(deck, () => {
        // Let go before the file answered: the press is over.
        if (!deck.cueHeld) return
        if (heard(deck)) {
          if (!reaches(deck, deck.cueMs)) return false
          stop(deck)
          place(deck, deck.cueMs)
          return
        }
        const at = positionOf(deck)
        if (Math.abs(at - deck.cueMs) > AT_CUE_MS) {
          // The cue point is a beat of this track's own grid, not of wherever the other deck is.
          const grid = deck.info?.grid.map((b) => b.ms) ?? []
          const to = settings.current.quantize ? quantizeTo(grid, at, 0) : at
          if (!reaches(deck, to)) return false
          place(deck, to)
        }
        start(deck)
        deck.previewing = true
      })
    },
    [whenReady, stop, place, start],
  )

  const cueRelease = useCallback(
    (which: Which) => {
      const deck = decks.current[which]
      if (!deck) return
      deck.cueHeld = false
      if (!deck.previewing) return
      halt(deck)
      place(deck, deck.cueMs)
    },
    [halt, place],
  )

  const jumpCall = useCallback(
    (which: Which, step: 1 | -1) => {
      trial.current++
      const deck = deckOf(which)
      if (!deck) return
      whenReady(deck, () => {
        const calls = (deck.info?.cues ?? [])
          .filter((c) => c.kind === MEMORY)
          .map((c) => c.ms)
          .sort((x, y) => x - y)
        const near = (ON_CALL_BEATS * 60_000) / (deck.info?.bpm || 120)
        const at = positionOf(deck)
        const to =
          step > 0 ? calls.find((c) => c > at + near) : calls.filter((c) => c < at - near).at(-1)
        if (to !== undefined) return moveTo(deck, to, true)
      })
    },
    [deckOf, whenReady, moveTo],
  )

  const jumpHot = useCallback(
    (which: Which, letter: number) => {
      trial.current++
      const deck = deckOf(which)
      if (!deck) return
      whenReady(deck, () => {
        const hot = deck.info?.cues.find((c) => c.kind === HOT_KINDS[letter])
        if (!hot) return
        if (heard(deck) || !deck.voice) return moveTo(deck, hot.ms, true)
        // A CDJ's hot cue plays from its point: a stopped deck starts there, at its place in
        // the other deck's beat, and its cue point stays on the mark.
        const to = phasing(deck, hot.ms)
        if (!reaches(deck, to.ms)) return false
        leaveLoop(deck, hot.ms)
        deck.cueMs = hot.ms
        deck.voice.currentTime = to.phased
          ? phasedSec(deck, to.ms)
          : Math.max(0, to.ms - deck.leadMs) / 1000
        start(deck)
      })
    },
    [deckOf, whenReady, moveTo, start, phasing, phasedSec, leaveLoop],
  )

  const jump = useCallback(
    (which: Which, beats: number) => {
      trial.current++
      const deck = deckOf(which)
      if (!deck) return
      whenReady(deck, () => {
        const grid = deck.info?.grid.map((b) => b.ms) ?? []
        if (grid.length < 2) return
        const to = msAtBeat(grid, beatAt(grid, positionOf(deck)) + beats)
        // Past the last beat the element would end and stop the deck, so the jump is not taken.
        if (to > (deck.info?.durationMs || Infinity)) return
        return moveTo(deck, to, false)
      })
    },
    [deckOf, whenReady, moveTo],
  )

  const loop = useCallback(
    (which: Which) => {
      const deck = deckOf(which)
      if (!deck) return
      whenReady(deck, () => {
        if (deck.loop) {
          endLoop(deck)
          return
        }
        // Whole beats of the grid sync counts by: past a stray last beat the grid as read made an
        // 8-beat loop a quarter of its length, and sync moved B on every round.
        const grid = withSteadyEdges(beatsOf(deck))
        if (grid.length < 2) return
        const at = positionOf(deck)
        const startMs = settings.current.quantize ? quantizeTo(grid, at, 0) : at
        const beats = settings.current.pair.deck[which].loopBeats
        const endMs = loopEndOf(deck, grid, startMs, beats)
        // The track's last stretch holds no loop at all.
        if (endMs <= startMs) return
        if (!reaches(deck, endMs)) return false
        deck.loop = { startMs, endMs }
        const bounds = loopOf(deck)
        if (!bounds) {
          deck.loop = null
          return
        }
        deck.voice?.setLoop(bounds)
        markLoop(which, true)
      })
    },
    [deckOf, whenReady, endLoop, markLoop],
  )

  const setLoopBeats = useCallback(
    (which: Which, beats: Beats) => {
      const deck = decks.current[which]
      const grid = withSteadyEdges(beatsOf(deck))
      const endMs =
        deck?.loop && grid.length >= 2 ? loopEndOf(deck, grid, deck.loop.startMs, beats) : null
      if (deck && endMs !== null && !reaches(deck, endMs)) return
      settings.current.pair.deck[which].loopBeats = beats
      if (deck?.loop && endMs !== null) {
        countRounds()
        deck.loop.endMs = endMs
        deck.voice?.setLoop(loopOf(deck))
      }
      publish()
    },
    [publish, countRounds],
  )

  // Element seconds B runs per element second of A, at the tempos set now.
  const ratioBA = useCallback((): number => {
    const { pair } = settings.current
    return rateOf('b', pair, bpms()) / rateOf('a', pair, bpms())
  }, [bpms])

  // Cues both decks the run-up before their first drops and starts them, so the two break on
  // the same beat.
  const lineUp = useCallback(
    (a: Deck, b: Deck) => {
      if (!a.voice || !b.voice || !a.info || !b.info) return
      const dropA = a.info.drops[0]
      const dropB = b.info.drops[0]
      if (dropA === undefined || dropB === undefined) return
      // B's tempo as the plan reads it: whatever makes its run-up last as long as A's at the
      // rates the two play at, which synced is B's own.
      const plan = mixPlan(
        { dropMs: dropA, bpm: a.info.bpm, leadMs: a.leadMs },
        { dropMs: dropB, bpm: a.info.bpm && a.info.bpm / ratioBA(), leadMs: b.leadMs },
        RUN_UP_BARS,
      )
      leaveLoop(a, plan.startA * 1000 + a.leadMs)
      leaveLoop(b, plan.startB * 1000 + b.leadMs)
      a.voice.currentTime = plan.startA
      b.voice.currentTime = plan.startB
      a.cueMs = positionOf(a)
      b.cueMs = positionOf(b)
      setAnchor()
      start(a)
      start(b)
    },
    [ratioBA, setAnchor, start, leaveLoop],
  )

  // The deck that holds the track already, or a new one with it.
  const put = useCallback(
    (which: Which, track: DeckTrack): Deck | null => {
      const current = decks.current[which]
      if (holds(current, track) && current) return current
      const handed = handing.current
      if (which === 'a' && handed) {
        handing.current = null
        handed.done()
      }
      // The deck keeps showing the track it leaves until the new one's reads land: a deck that
      // went empty in between read as A emptied, and the list took back the order it had.
      close(which, true)
      const opened = open(which, track)
      if (!opened) setInfo((i) => ({ ...i, [which]: null }))
      return opened
    },
    [close, open],
  )

  const tryMix = useCallback(
    (seed: DeckTrack, partner: DeckTrack) => {
      const mine = ++trial.current
      // A try takes A for its seed: a small player handing its track over closes, or it played
      // the track under the pair lined up. What was pressed on A while it waited never runs: the
      // try is the newest press, and an A on another track is closed by the try unready.
      const handed = handing.current
      if (handed) {
        handing.current = null
        if (holds(handed.deck, seed)) {
          handed.deck.queue.length = 0
          if (handed.deck.voice) becomeReady(handed.deck)
        }
        handed.done()
      }
      const a = put('a', seed)
      const aRolling = !!a && a.loaded && rolling(a)
      // After a hand-over B is the master: a new candidate there would drag the seed the room
      // hears to its tempo, so the seed takes the lead back, as on any load (see loadOn).
      if (
        settings.current.pair.master === 'b' &&
        !holds(decks.current.b, partner) &&
        heard(decks.current.a)
      )
        masterTo.current('a')
      const b = put('b', partner)
      if (!b) return
      // The try places both decks itself: a move the DJ made before either could play, still
      // waiting for its place, jumped it away from the try later.
      if (a) a.queue.length = 0
      b.queue.length = 0
      // Without a seed the try only starts the candidate from its start, decoded first.
      if (!a) {
        whenReady(b, () => {
          if (trial.current !== mine) return
          place(b, 0)
          start(b)
        })
        return
      }
      // The pair is lined up at the tempos the grids give, so it waits for a grid Surco is
      // still measuring, for a while.
      whenWhole(a, () => {
        if (trial.current !== mine) return
        whenWhole(b, () => {
          if (!a.info || !b.info || !a.voice || !b.voice) return
          if (trial.current !== mine || decks.current.a !== a || decks.current.b !== b) return
          // The drops come from the cues, not the grid: with one missing there is nothing to
          // line up and nothing to wait for.
          if (a.info.drops.length === 0 || b.info.drops.length === 0) {
            halt(a)
            place(b, 0)
            start(b)
            return
          }
          let done = false
          const go = (): void => {
            if (done) return
            done = true
            clearTimeout(timer)
            if (trial.current !== mine || decks.current.a !== a || decks.current.b !== b) return
            if (!a.info || !b.info || !a.voice || !b.voice) return
            const midRun = aRolling && !a.voice.paused
            // The decks the try starts or moves play at their grids' tempos; A heard under a
            // candidate keeps its own.
            takeTempos(midRun ? ['b'] : ['a', 'b'])
            // A keeps playing under a candidate swapped in mid-run: B comes in where it would
            // be had it started with A, against the drop A is heading to.
            if (midRun) {
              const at = positionOf(a)
              const ahead = a.info.drops.findIndex((d) => d >= at)
              const indexA = ahead >= 0 ? ahead : a.info.drops.length - 1
              const plan = mixPlan(
                { dropMs: a.info.drops[indexA], bpm: a.info.bpm, leadMs: a.leadMs },
                {
                  dropMs: b.info.drops[0],
                  bpm: a.info.bpm && a.info.bpm / ratioBA(),
                  leadMs: b.leadMs,
                },
                0,
              )
              const landing = candidateAt(plan, a.voice.currentTime)
              leaveLoop(b, landing * 1000 + b.leadMs)
              b.voice.currentTime = landing
              start(b)
              return
            }
            lineUp(a, b)
          }
          const timer = setTimeout(go, TRY_WAIT_MS)
          // A playing under a candidate keeps its own tempo whatever grid lands on it.
          if (aRolling && !a.voice.paused) whenMeasured(b, go)
          else whenMeasured(a, () => whenMeasured(b, go))
        })
      })
    },
    [
      put,
      becomeReady,
      whenReady,
      whenWhole,
      whenMeasured,
      halt,
      place,
      start,
      lineUp,
      ratioBA,
      leaveLoop,
      takeTempos,
    ],
  )

  // The deck that follows goes where its drop lands on the master's at the rates the two play
  // at, playing or not. On both decks the drop taken is the one nearest the playhead: on the
  // master it is the drop the DJ hears now or is about to, and on the other deck the move is a
  // nudge to the part the DJ cued it near, not a trip back to its intro.
  const alignDrops = useCallback(() => {
    const { pair } = settings.current
    const m = decks.current[pair.master]
    const o = decks.current[otherOf(pair.master)]
    if (!m || !o) return
    // A move the DJ made before either deck could play, still waiting for its place, jumped it
    // off the drops later.
    m.queue.length = 0
    o.queue.length = 0
    // A drop can lie where either decode has not been yet: lining up waits for both tracks whole,
    // as a try does, and a move made meanwhile overrules it.
    const mine = ++trial.current
    whenWhole(m, () => {
      if (trial.current !== mine) return
      whenWhole(o, () => {
        if (trial.current !== mine || !m.info || !o.info) return
        const at = positionOf(m)
        const dropM = nearest(m.info.drops, at)
        if (dropM === undefined) return
        const heard = (dropM - at) / rateOf(m.which, pair, bpms())
        const rate = rateOf(o.which, pair, bpms())
        const to = nearest(
          o.info.drops.map((d) => d - heard * rate).filter((t) => t >= 0),
          positionOf(o),
        )
        if (to === undefined) return
        const beatsM = m.info.grid.map((b) => b.ms)
        const beatsO = o.info.grid.map((b) => b.ms)
        let landed = to
        if (settings.current.quantize && beatsM.length >= 2 && beatsO.length >= 2) {
          const beat = beatAt(beatsM, at)
          landed = quantizeTo(beatsO, to, beat - Math.floor(beat))
        }
        if (Math.abs(positionOf(o) - landed) < ALIGNED_MS) return
        place(o, landed)
        setAnchor()
      })
    })
  }, [whenWhole, bpms, place, setAnchor])

  const setQuantize = useCallback((on: boolean) => {
    settings.current.quantize = on
    setQuantizeState(on)
  }, [])

  // A new tempo changes how far each element runs per frame. An offset held in beats does not
  // depend on the tempo, so the master's slider leaves it alone (`keep`): taken afresh on every
  // move of the slider, it took in the slip of the moment each time and the decks came apart
  // until SYNC was pressed again. Held in seconds, or after a change of who follows whom, sync
  // measures from here.
  const retune = useCallback(
    (keep = false) => {
      takeTempos()
      bend.current = 0
      applyRates()
      if (!keep || !anchor.current?.beats) setAnchor()
      kick()
      publish()
    },
    [takeTempos, applyRates, setAnchor, kick, publish],
  )

  // A deck leaving sync, or becoming master, keeps the tempo it was synced to, as rekordbox
  // does, so nothing jumps under the DJ's ears. The range widens to the smallest that holds
  // that tempo, so the next touch of the slider starts where the sound is; past ±16 the range
  // goes to 16 and the tempo is kept all the same: only the slider's position (clamped where it
  // is drawn) stops at its end, so nothing is heard until the DJ moves it.
  const settle = useCallback(
    (which: Which) => {
      const { pair } = settings.current
      if (followerOf(pair) !== which) return
      const own = pair.deck[which]
      own.tempo = (rateOf(which, pair, bpms()) - 1) * 100
      own.range = TEMPO_RANGES.find((r) => r >= own.range && r >= Math.abs(own.tempo)) ?? 16
    },
    [bpms],
  )

  const setTempo = useCallback(
    (which: Which, pct: number) => {
      const own = settings.current.pair.deck[which]
      // Taking a synced deck's slider is taking it over, as on rekordbox; the sound's tempo
      // is settled into the deck first, so the take-over starts from what is heard.
      if (which !== settings.current.pair.master) {
        settle(which)
        own.sync = false
      }
      own.tempo = clampTo(pct, own.range)
      retune(true)
    },
    [settle, retune],
  )

  const setRange = useCallback(
    (which: Which, range: TempoRange) => {
      const own = settings.current.pair.deck[which]
      own.range = range
      own.tempo = clampTo(own.tempo, range)
      retune(true)
    },
    [retune],
  )

  const setSync = useCallback(
    (which: Which, on: boolean) => {
      if (!on) settle(which)
      settings.current.pair.deck[which].sync = on
      const deck = decks.current[which]
      if (on && deck && rolling(deck)) alignToMaster(deck)
      retune()
    },
    [settle, alignToMaster, retune],
  )

  const setMaster = useCallback(
    (which: Which) => {
      settle(which)
      settings.current.pair.master = which
      retune()
    },
    [settle, retune],
  )

  masterTo.current = setMaster

  // The master the DJ stops, or that runs out, hands the lead to the deck the room still hears,
  // as a CDJ does: left on the silent deck, it would pull the playing one back to a tempo
  // nobody hears. Where the pair was synced it stays synced the other way round, so the next
  // track played on the deck that stopped comes in at the room's tempo; with sync off on both
  // (beatmatching by hand) nothing is lit. Only a real stop does it, and only towards a deck
  // really playing: a CUE preview or a deck still starting is not what the room hears.
  handOn.current = (which: Which) => {
    const { pair } = settings.current
    const other = otherOf(which)
    const to = decks.current[other]
    if (pair.master !== which || !rolling(to) || to?.previewing) return
    if (pair.deck[other].sync) pair.deck[which].sync = true
    setMaster(other)
  }

  // A CDJ hands the master on when its track changes: a synced deck playing would otherwise
  // jump to the new track's tempo under the room's ears.
  const loadOn = useCallback(
    (which: Which, track: DeckTrack) => {
      const other = otherOf(which)
      if (
        settings.current.pair.master === which &&
        !holds(decks.current[which], track) &&
        heard(decks.current[other])
      )
        setMaster(other)
      return put(which, track)
    },
    [put, setMaster],
  )

  const loadA = useCallback(
    (track: DeckTrack) => {
      loadOn('a', track)
    },
    [loadOn],
  )

  const loadB = useCallback(
    (track: DeckTrack) => {
      loadOn('b', track)
    },
    [loadOn],
  )

  const handOver = useCallback(
    (
      track: DeckTrack,
      from: () => { seconds: number; playing: boolean } | null,
      done: () => void,
    ) => {
      trial.current++
      // The small player's second is its element's, whose decoder starts the track a lead apart
      // from the deck's: through the program's time, or A came in that difference off.
      const lead = window.api.cues.auditionLead(track.contentId).catch(() => null)
      const deck = loadOn('a', track)
      if (!deck) return
      const handed = { deck, done }
      handing.current = handed
      // The small player sounds on meanwhile, so A waits for its whole track whatever it could
      // play already: what is pressed on it is held, and runs only after A has landed.
      deck.loaded = false
      markReady(deck.which, false)
      // A that already held the track may have let go of it: nothing reads it until it is used.
      if (deck.released) {
        deck.released = false
        fetchVoice(deck)
      }
      void lead.then((leadMs) => {
        const land = (): void => {
          // A later hand-over, a try or another track took A before this one landed.
          if (handing.current !== handed || !deck.voice) return
          handing.current = null
          safely(deck, () => {
            const at = from()
            if (at) {
              place(deck, at.seconds * 1000 + (leadMs ?? deck.leadMs))
              setAnchor()
              if (at.playing) start(deck)
            }
          })
          // Whatever failed above, A has the track now: the small player sounding on beside it
          // played the track twice.
          safely(deck, done)
          becomeReady(deck)
        }
        if (deck.voice && !deck.decoding) land()
        else deck.whole.push(land)
      })
    },
    [loadOn, fetchVoice, markReady, becomeReady, place, setAnchor, start],
  )

  const setKeyLock = useCallback(
    (which: Which, on: boolean) => {
      settings.current.pair.deck[which].keyLock = on
      applyRates()
      publish()
    },
    [applyRates, publish],
  )

  const setKnob = useCallback(
    (which: Which, knob: Knob, value: number) => {
      settings.current.pair.deck[which][knob] = value
      applyMixer()
      publish()
    },
    [applyMixer, publish],
  )

  const setBeatJump = useCallback(
    (which: Which, beats: Beats) => {
      settings.current.pair.deck[which].beatJump = beats
      publish()
    },
    [publish],
  )

  const nudge = useCallback(
    (which: Which, dir: 1 | -1, on: boolean) => {
      nudging.current[which] = on ? dir : 0
      applyRates()
      // Where the push left the deck is the DJ's correction: sync holds it from here.
      if (!on) setAnchor(true)
      kick()
    },
    [applyRates, setAnchor, kick],
  )

  const setFade = useCallback(
    (next: number) => {
      settings.current.fade = next
      setFadeState(next)
      applyMixer()
    },
    [applyMixer],
  )

  const tunePhones = useCallback(
    (change: (phones: PhonesSettings) => void) => {
      change(settings.current.phones)
      setPhones(phonesOf(settings.current.phones))
      applyPhones()
    },
    [applyPhones],
  )

  const setCueOn = useCallback(
    (which: Which, on: boolean) =>
      tunePhones((p) => {
        p.cue[which] = on
      }),
    [tunePhones],
  )

  const setCueMix = useCallback(
    (mix: number) =>
      tunePhones((p) => {
        p.mix = mix
      }),
    [tunePhones],
  )

  const setPhonesLevel = useCallback(
    (level: number) =>
      tunePhones((p) => {
        p.level = level
      }),
    [tunePhones],
  )

  // The context is made with the first track loaded, played or not: leaving the player ends it,
  // so nothing of the mixer stays alive off screen.
  const shut = useCallback(() => {
    wake()
    const ctx = context.current
    const unrouteCtx = unroute.current
    const ear = bus.current
    unroute.current = null
    bus.current = null
    context.current = null
    master.current = null
    asleep.current = false
    waking.current = null
    // Closed, the context renders nothing more: a deck fading out when the player is left is let
    // finish first.
    const wait = ctx ? quiet.current - contextNow(ctx) : 0
    quiet.current = 0
    const end = (): void => {
      ear?.dispose()
      unrouteCtx?.()
      ctx?.close().catch(() => {})
    }
    if (ctx && wait > 0) setTimeout(end, (wait + startLeadSec(ctx)) * 1000)
    else end()
  }, [wake])

  const eject = useCallback(() => {
    // Leaving the player before A took the small player's track leaves that track to the small
    // player, sounding where the DJ is going.
    handing.current = null
    close('a')
    close('b')
    shut()
    settings.current.pair = pairOf(FRESH_PAIR)
    settings.current.fade = FRESH_FADE
    settings.current.phones = phonesOf(FRESH_PHONES)
    nudging.current = { a: 0, b: 0 }
    bend.current = 0
    publish()
    setFadeState(FRESH_FADE)
    setPhones(phonesOf(FRESH_PHONES))
  }, [close, shut, publish])

  useEffect(
    () => () => {
      close('a')
      close('b')
      shut()
    },
    [close, shut],
  )

  const controls = (which: Which): MixDeckControls => {
    const deckInfo = info[which]
    const own = pair.deck[which]
    const rate = rateOf(which, pair, { a: tempoOf(info.a), b: tempoOf(info.b) })
    // The DJ's own press on a deck that can play wins over what is still held from before it
    // could: a move held there landed later, out of nowhere, under what the DJ did since. What
    // the hook runs on its own (a try, lining up, sync) overrules nothing.
    const press =
      <A extends unknown[], R>(fn: (which: Which, ...args: A) => R) =>
      (...args: A): R => {
        const deck = decks.current[which]
        // A try waiting on the deck is overruled with what is let go of, or it lined the pair up
        // later over the DJ's newer press.
        if (deck?.loaded && deck.queue.length > 0) {
          deck.queue.length = 0
          trial.current++
        }
        return fn(which, ...args)
      }
    return {
      ...NO_DECK,
      ...deckInfo,
      track: deckInfo?.track ?? null,
      playing: playing[which],
      ready: ready[which],
      decodedMs: reach[which],
      liveBpm: deckInfo?.bpm ? deckInfo.bpm * rate : undefined,
      pitch: (rate - 1) * 100,
      tempo: clampTo(pair.master !== which && own.sync ? (rate - 1) * 100 : own.tempo, own.range),
      setTempo: (pct) => setTempo(which, pct),
      range: own.range,
      setRange: (range) => setRange(which, range),
      sync: own.sync,
      setSync: (on) => setSync(which, on),
      keyLock: own.keyLock,
      setKeyLock: (on) => setKeyLock(which, on),
      trim: own.trim,
      hi: own.hi,
      mid: own.mid,
      low: own.low,
      fader: own.fader,
      setTrim: (value) => setKnob(which, 'trim', value),
      setHi: (value) => setKnob(which, 'hi', value),
      setMid: (value) => setKnob(which, 'mid', value),
      setLow: (value) => setKnob(which, 'low', value),
      setFader: (value) => setKnob(which, 'fader', value),
      cueOn: phones.cue[which],
      setCueOn: (on) => setCueOn(which, on),
      nudge: (dir, on) => nudge(which, dir, on),
      jump: press(jump),
      beatJump: own.beatJump,
      setBeatJump: (beats) => setBeatJump(which, beats),
      loop: press(loop),
      loopState: {
        on: loops[which],
        beats: own.loopBeats,
        startMs: decks.current[which]?.loop?.startMs ?? 0,
        endMs: decks.current[which]?.loop?.endMs ?? 0,
      },
      setLoopBeats: press(setLoopBeats),
      play: press(play),
      pause: press(pause),
      toggle: press(toggle),
      seek: press(seek),
      cue: press(cue),
      cueRelease: press(cueRelease),
      jumpCall: press(jumpCall),
      jumpHot: press(jumpHot),
      position: () => {
        const deck = decks.current[which]
        return deck ? soundingOf(deck) : 0
      },
      placement: () => {
        const deck = decks.current[which]
        return deck ? positionOf(deck) : 0
      },
      levels: () => {
        const deck = decks.current[which]
        const out = levelsOut.current[which]
        const strip = deck?.voice && !deck.voice.paused ? deck.strip : null
        out[0] = strip ? peakOf(strip.left) : 0
        out[1] = strip ? peakOf(strip.right) : 0
        return out
      },
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the callbacks are stable; what a deck shows changes with the reads (the other's tempo sets a synced one's), its state and the settings.
  const a = useMemo(
    () => controls('a'),
    [info, playing.a, pair, loops.a, ready.a, reach.a, phones.cue.a],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: as deck A.
  const b = useMemo(
    () => controls('b'),
    [info, playing.b, pair, loops.b, ready.b, reach.b, phones.cue.b],
  )

  return useMemo(
    () => ({
      a,
      b,
      loadA,
      loadB,
      handOver,
      tryMix,
      alignDrops,
      master: pair.master,
      setMaster,
      quantize,
      setQuantize,
      fade,
      setFade,
      headphones,
      cueLive,
      cueMix: phones.mix,
      setCueMix,
      phonesLevel: phones.level,
      setPhonesLevel,
      eject,
    }),
    [
      a,
      b,
      loadA,
      loadB,
      handOver,
      tryMix,
      alignDrops,
      pair.master,
      setMaster,
      quantize,
      setQuantize,
      fade,
      setFade,
      headphones,
      cueLive,
      phones.mix,
      setCueMix,
      phones.level,
      setPhonesLevel,
      eject,
    ],
  )
}
