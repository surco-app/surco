// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { mediaUrl } from '../../../shared/media'
import type { SurcoGrid, TrackCueRow } from '../../../shared/types'
import { resetAudioOutput, setAudioOutput } from '../lib/audioOutput'
import { holdForAudition, stopAuditionsOf } from '../lib/auditionHolds'
import { startLeadSec } from '../lib/deckEngine/deckClock'
import { createElementVoice } from '../lib/deckEngine/elementVoice'
import { DecodeLetGo, loadDeckPcm, TooLongForMemory } from '../lib/deckEngine/loadDeckPcm'
import { createHeadphoneBus, type HeadphoneBus } from '../lib/headphoneBus'
import { resetHeadphones, setHeadphones } from '../lib/headphones'
import { beatAt } from '../lib/mixTest'
import { type DeckTrack, type MixDecks, useMixDecks } from './useMixDecks'
import { surcoGridQuery } from './useTrackCues'

vi.mock('../lib/deckEngine/loadDeckPcm', async (original) => ({
  ...(await original<typeof import('../lib/deckEngine/loadDeckPcm')>()),
  loadDeckPcm: vi.fn(
    (
      path: string,
      sampleRate: number,
      signal: AbortSignal,
      _seconds: number,
      handOut?: (pcm: unknown) => void,
    ) => new FakeVoice(path, sampleRate, signal, handOut).decoded,
  ),
}))
// The page's tasks are this test's statements: the instant a task reads the mixer at is the
// context's time unless a test says the context ran on past it.
vi.mock('../lib/deckEngine/deckClock', async (original) => ({
  ...(await original<typeof import('../lib/deckEngine/deckClock')>()),
  contextNow: (ctx: { currentTime: number; taskInstant?: number }) =>
    ctx.taskInstant ?? ctx.currentTime,
}))
// The real bus, its calls watched: what the DJ sets on the mixer must reach it.
vi.mock('../lib/headphoneBus', async (original) => {
  const real = await original<typeof import('../lib/headphoneBus')>()
  return {
    createHeadphoneBus: vi.fn((ctx: AudioContext, master: AudioNode) => {
      const bus = real.createHeadphoneBus(ctx, master)
      for (const key of Object.keys(bus) as (keyof HeadphoneBus)[]) vi.spyOn(bus, key)
      return bus
    }),
  }
})
vi.mock('../lib/deckEngine/deckVoice', () => ({
  createDeckVoice: vi.fn(async (_ctx: unknown, pcm: { voice: FakeVoice }) => {
    pcm.voice.made = true
    return pcm.voice
  }),
}))

// A track too long for memory streams through an element: the fake stands for it the same
// way, its path the URL the element was given, ready when the test lets it `arrive()`.
vi.mock('../lib/deckEngine/elementVoice', async (original) => ({
  ...(await original<typeof import('../lib/deckEngine/elementVoice')>()),
  createElementVoice: vi.fn((_ctx: unknown, url: string, signal: AbortSignal) =>
    new FakeVoice(url, 0, signal).decoded.then(({ voice }) => voice),
  ),
}))

// What createDeckVoice hands the hook, made as soon as the deck asks for the decode so a test
// holds the deck's voice from its load on, as it held the element. `arrive()` lands the decode
// and `fail()` errors its body, as main does for a file gone or unreadable.
class FakeVoice {
  paused = true
  // As the voice reads it: past the loop's end it has gone round.
  #at = 0
  loop: { start: number; end: number } | null = null
  // Every place the voice was sent to, playback aside: a loop going round is none.
  seeks = 0
  get currentTime(): number {
    const { loop } = this
    return loop && this.#at >= loop.end
      ? loop.start + ((this.#at - loop.start) % (loop.end - loop.start))
      : this.#at
  }
  set currentTime(t: number) {
    this.#at = t
    this.seeks++
  }
  // How far the sound trails the reading placements are made from: a change not heard yet.
  behind = 0
  get soundingTime(): number {
    return this.currentTime - this.behind
  }
  // The voice playing on for `sec` of its track.
  run(sec: number): void {
    this.#at = this.currentTime + sec
  }
  playbackRate = 1
  tempo = 1
  preservesPitch = false
  duration = 300
  onended: (() => void) | null = null
  onerror: ((error: Error) => void) | null = null
  output = new FakeNode()
  noKeyLock: Error | null = null
  // The state of the mixer's context each time the voice started: one started while it
  // was suspended, or about to be, plays with no sound.
  startedWith: (string | undefined)[] = []
  // Whether createDeckVoice built it: a decode abandoned before it lands is never built.
  made = false
  play = vi.fn(async () => {
    this.startedWith.push(contexts[0]?.suspending ? 'suspending' : contexts[0]?.state)
    this.paused = false
  })
  pause = vi.fn(() => {
    this.paused = true
  })
  setLoop = vi.fn((loop: { start: number; end: number } | null) => {
    this.#at = this.currentTime
    this.loop = loop
    this.#at = this.currentTime
  })
  // The context time from which the voice let go of is silent: a playing one fades out first.
  silentAt = 0
  dispose = vi.fn(() => {
    this.paused = true
    return this.silentAt
  })
  #land: (pcm: { voice: FakeVoice }) => void = () => {}
  #fail: (err: unknown) => void = () => {}
  decoded: Promise<{ voice: FakeVoice }>
  // The decode as the loader hands it out while it writes the buffer the voice plays: the voice's
  // seconds written so far, and whether it is done.
  frames = 0
  done = false
  #finish: () => void = () => {}
  whole = new Promise<void>((resolve) => {
    this.#finish = resolve
  })
  readonly view: {
    voice: FakeVoice
    buffer: object
    readonly frames: number
    readonly done: boolean
    whole: Promise<void>
  }
  constructor(
    public path: string,
    public sampleRate: number,
    public signal: AbortSignal,
    public handOut?: (pcm: unknown) => void,
  ) {
    this.decoded = new Promise((resolve, reject) => {
      this.#land = resolve
      this.#fail = reject
    })
    const voice = this
    this.view = {
      voice,
      buffer: { sampleRate },
      get frames() {
        return voice.frames
      },
      get done() {
        return voice.done
      },
      whole: this.whole,
    }
    signal.addEventListener('abort', () => this.#fail(signal.reason))
    created.push(this)
  }
  // The decode written up to `sec` of the track, as the loader tells after a read.
  async write(sec: number): Promise<void> {
    this.frames = Math.round(sec * this.sampleRate)
    this.handOut?.(this.view)
    for (let i = 0; i < 10; i++) await Promise.resolve()
  }
  async arrive(): Promise<void> {
    this.done = true
    this.#finish()
    this.#land({ voice: this })
    for (let i = 0; i < 10; i++) await Promise.resolve()
  }
  // The decode ran past the room it was handed out with: it resolves with the whole track in a
  // buffer of its own, which builds another voice.
  async outgrow(): Promise<FakeVoice> {
    const whole = new FakeVoice(this.path, this.sampleRate, this.signal)
    whole.decoded.catch(() => {})
    this.#land({ voice: whole })
    for (let i = 0; i < 10; i++) await Promise.resolve()
    return whole
  }
  async fail(err = new Error('deck decode failed')): Promise<void> {
    this.#fail(err)
    for (let i = 0; i < 10; i++) await Promise.resolve()
  }
}

class FakeNode {
  out: FakeNode[] = []
  connect = vi.fn((to: FakeNode, _output?: number) => {
    this.out.push(to)
    return to
  })
  // As in Chrome: disconnecting from a node it is not connected to throws.
  disconnect = vi.fn((to?: FakeNode) => {
    if (to && !this.out.includes(to)) throw new DOMException('not connected', 'InvalidAccessError')
    this.out = to ? this.out.filter((node) => node !== to) : []
  })
}
class FakeDestination extends FakeNode {
  maxChannelCount = 2
  channelCount = 2
  channelCountMode = 'explicit'
  channelInterpretation = 'speakers'
}
class FakeGain extends FakeNode {
  gain = { value: 1 }
  channelCount = 2
  channelCountMode = 'max'
  channelInterpretation = 'speakers'
}
class FakeFilter extends FakeNode {
  type = 'lowpass'
  frequency = { value: 350 }
  gain = { value: 0 }
}
// Reads back a known waveform, so a level is a peak the test chose.
class FakeAnalyser extends FakeNode {
  fftSize = 2048
  samples = [0.1, -0.62, 0.3]
  given: Float32Array[] = []
  getFloatTimeDomainData = (into: Float32Array) => {
    this.given.push(into)
    into.fill(0)
    into.set(this.samples)
  }
}
// As in Chrome: a splitter reads its channels as they come and refuses any other reading,
// which a fake that took the setting let through and stopped every deck from playing.
class FakeSplitter extends FakeNode {
  get channelInterpretation(): string {
    return 'discrete'
  }
  set channelInterpretation(value: string) {
    if (value !== 'discrete') throw new Error('InvalidStateError')
  }
}
class FakeCompressor extends FakeNode {
  threshold = { value: -24 }
  knee = { value: 30 }
  ratio = { value: 12 }
  attack = { value: 0.003 }
  release = { value: 0.25 }
}
// As in Chrome: a context made without a gesture runs (Electron needs none), suspend() and
// resume() settle in the order they were called, and the state changes only as each settles.
// A suspend waits for the test to let it through, so a play can land while it is pending.
class FakeContext extends EventTarget {
  state = 'running'
  currentTime = 0
  taskInstant: number | undefined = undefined
  destination = new FakeDestination()
  // The device's rate, which the context takes: a test of another sets it before the load.
  static rate = 44100
  sampleRate = FakeContext.rate
  close = vi.fn(async () => {
    this.state = 'closed'
  })
  #queue: Promise<void> = Promise.resolve()
  suspending = false
  finishSuspend = () => {}
  resume = vi.fn(() => {
    this.#queue = this.#queue.then(() => {
      this.state = 'running'
    })
    return this.#queue
  })
  setSinkId = vi.fn(async (_id: string) => {})
  suspend = vi.fn(() => {
    this.suspending = true
    this.#queue = this.#queue.then(
      () =>
        new Promise<void>((done) => {
          this.finishSuspend = () => {
            this.state = 'suspended'
            this.suspending = false
            done()
          }
        }),
    )
    return this.#queue
  })
  createGain = () => new FakeGain()
  createBiquadFilter = () => new FakeFilter()
  createAnalyser = () => new FakeAnalyser()
  createChannelSplitter = () => new FakeSplitter()
  createDynamicsCompressor = () => new FakeCompressor()
  createChannelMerger = () => new FakeNode()
  createMediaStreamDestination = () => Object.assign(new FakeNode(), { stream: {} })
  createMediaStreamSource = () => new FakeNode()
  constructor() {
    super()
    contexts.push(this)
  }
}

// The app's query client, which the cue editor shares: a measure asked by both is made once.
let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
)

let created: FakeVoice[] = []
let contexts: FakeContext[] = []
let rafQueue: FrameRequestCallback[] = []

const cue = (ms: number, kind: number): TrackCueRow => ({
  id: `${ms}-${kind}`,
  ms,
  kind,
  color: null,
})
const beats = (everyMs: number, bpm: number) =>
  Array.from({ length: 1000 }, (_, i) => ({ ms: i * everyMs, beat: (i % 4) + 1, bpm }))

// Beats laid one after another in sections of [count, BPM], rounded to 1/perMs of a ms.
const tempoGrid = (sections: [number, number][], perMs: number) => {
  let at = 0
  let i = 0
  const grid: { ms: number; beat: number; bpm: number }[] = []
  for (const [count, bpm] of sections)
    for (let n = 0; n < count; n++, i++) {
      grid.push({ ms: Math.round(at * perMs) / perMs, beat: (i % 4) + 1, bpm })
      at += 60_000 / bpm
    }
  return grid
}

interface Read {
  analysed?: boolean
  cues: TrackCueRow[]
  grid?: { ms: number; beat: number; bpm?: number }[]
  durationMs?: number
}
const READS: Record<string, Read> = {
  seed: { cues: [cue(120_000, 0), cue(240_000, 0)] },
  cand: { cues: [cue(90_000, 0)] },
  next: { cues: [cue(60_000, 0)] },
  bare: { cues: [] },
  ga: {
    cues: [cue(30_000, 0), cue(60_000, 0), cue(90_000, 0), cue(45_000, 1), cue(75_000, 3)],
    grid: beats(500, 120),
    durationMs: 300_000,
  },
  gb: { cues: [cue(20_000, 0)], grid: beats(400, 150), durationMs: 300_000 },
  gh: { cues: [cue(20_000, 0)], grid: beats(800, 75), durationMs: 300_000 },
  gm: {
    cues: [cue(20_000, 0), cue(40_000, 0), cue(60_000, 0), cue(80_000, 0)],
    grid: beats(400, 150),
    durationMs: 300_000,
  },
  // Grids with no tempo in them, as Serato's: with no BPM in the collection either, sync has no
  // tempo to match.
  na: { cues: [], grid: beats(500, 0), durationMs: 300_000 },
  nb: { cues: [], grid: beats(470, 0), durationMs: 300_000 },
  // A track that drifts, as a vinyl rip does: 150 BPM for its first 50 beats, then slower.
  gv: {
    cues: [cue(20_000, 0)],
    grid: beats(400, 150).map((b, i) => (i > 50 ? { ...b, ms: 20_000 + (i - 50) * 410 } : b)),
    durationMs: 300_000,
  },
  // Grids with two beats on one instant, as a hand-edited one can have: at the start of a
  // follower whose first beat is a second in, and at the end of a master's grid that stops at
  // 49.5 s.
  gdf: {
    cues: [],
    grid: [
      { ms: 1000, beat: 1, bpm: 150 },
      ...beats(400, 150).map((b) => ({ ...b, ms: b.ms + 1000 })),
    ],
    durationMs: 300_000,
  },
  gdl: {
    cues: [],
    grid: [...beats(500, 120).slice(0, 100), { ms: 49_500, beat: 4, bpm: 120 }],
    durationMs: 300_000,
  },
  // Beats a hand or a bad read put 1 ms apart, at the start of a follower and at the end of a
  // master; and a follower whose grid steps back by 300 ms after 10 s.
  gnf: {
    cues: [],
    grid: [
      { ms: 1000, beat: 1, bpm: 150 },
      ...beats(400, 150).map((b) => ({ ...b, ms: b.ms + 1001 })),
    ],
    durationMs: 300_000,
  },
  gnl: {
    cues: [],
    grid: [...beats(500, 120).slice(0, 100), { ms: 49_501, beat: 1, bpm: 120 }],
    durationMs: 300_000,
  },
  gof: {
    cues: [],
    grid: [
      ...beats(400, 150).slice(0, 26),
      { ms: 9700, beat: 3, bpm: 150 },
      { ms: 9800, beat: 4, bpm: 150 },
      ...beats(400, 150).slice(26),
    ],
    durationMs: 300_000,
  },
  // Real grids that change tempo: 200 beats at 87 BPM then 150 at 174, as a program writes
  // them in whole ms and in µs; and a 174 BPM track with a 300-beat half-time part.
  g87i: {
    cues: [],
    grid: tempoGrid(
      [
        [200, 87],
        [150, 174],
      ],
      1,
    ),
    durationMs: 300_000,
  },
  g87u: {
    cues: [],
    grid: tempoGrid(
      [
        [200, 87],
        [150, 174],
      ],
      1000,
    ),
    durationMs: 300_000,
  },
  g174h: {
    cues: [],
    grid: tempoGrid(
      [
        [100, 174],
        [300, 87],
        [100, 174],
      ],
      1000,
    ),
    durationMs: 400_000,
  },
  // A beat 200 ms after a bar's fourth that says it starts a bar: a beat, not a twin.
  gnt: {
    cues: [],
    grid: [
      ...beats(500, 120).slice(0, 4),
      { ms: 1700, beat: 1, bpm: 120 },
      ...beats(500, 120).slice(4),
    ],
    durationMs: 300_000,
  },
  // A bar's first beat with a twin before it on the same instant that says it is the fourth.
  gbt: {
    cues: [],
    grid: [
      ...beats(500, 120).slice(0, 4),
      { ms: 2000, beat: 4, bpm: 120 },
      ...beats(500, 120).slice(4),
    ],
    durationMs: 300_000,
  },
  // A master whose grid's last step skips two beats, which no rule on the grid can tell from a
  // slow last beat.
  gsl: {
    cues: [],
    grid: [...beats(500, 120).slice(0, 100), { ms: 51_000, beat: 1, bpm: 120 }],
    durationMs: 300_000,
  },
  // A stray beat 120 ms after a master's last: over the floor, so the grid keeps it.
  gst: {
    cues: [],
    grid: [...beats(500, 120).slice(0, 100), { ms: 49_620, beat: 1, bpm: 120 }],
    durationMs: 300_000,
  },
  // An edit that goes from 100 to 128 BPM after a minute, tagged at 100, and a track at 128.
  gtm: {
    cues: [],
    grid: tempoGrid(
      [
        [100, 100],
        [400, 128],
      ],
      1000,
    ),
    durationMs: 300_000,
  },
  gtf: { cues: [], grid: tempoGrid([[600, 128]], 1000), durationMs: 300_000 },
  // A 128 BPM track as rekordbox writes it, in whole ms: its steps go 469, 469, 468, 469.
  gi: { cues: [], grid: tempoGrid([[600, 128]], 1), durationMs: 300_000 },
  gi2: { cues: [], grid: tempoGrid([[600, 128]], 1), durationMs: 300_000 },
  // B's own hot cue, on its grid.
  gc: { cues: [cue(20_000, 1)], grid: beats(400, 150), durationMs: 300_000 },
  // The same at half the master's tempo.
  gk: { cues: [cue(20_000, 1)], grid: beats(800, 75), durationMs: 300_000 },
  go: {
    cues: [cue(30_130, 0), cue(60_270, 0), cue(45_190, 1)],
    grid: beats(500, 120).slice(0, 601),
    durationMs: 300_000,
  },
  // Tracks rekordbox has not analysed yet: no grid of its own until Surco measures one.
  ua: { analysed: false, cues: [cue(60_000, 0)], grid: [], durationMs: 300_000 },
  // A grid the program wrote though it says the track is not analysed: Surco measures it too.
  ug: { analysed: false, cues: [], grid: beats(400, 150), durationMs: 300_000 },
  ub: { analysed: false, cues: [cue(40_000, 0)], grid: [], durationMs: 300_000 },
  uc: { analysed: false, cues: [], grid: [], durationMs: 300_000 },
  'engine:7': { analysed: false, cues: [], grid: [], durationMs: 300_000 },
  // A recorded set of an hour, too long to hold decoded in memory.
  set: { cues: [cue(600_000, 0)], grid: beats(400, 150), durationMs: 3_600_000 },
  // The same with a hot cue of its own.
  seth: { cues: [cue(20_000, 1)], grid: beats(400, 150), durationMs: 3_600_000 },
  // Read with no length: the collection's own is all the deck has.
  nolen: { cues: [], grid: beats(500, 120), durationMs: 0 },
}
// The grid Surco measures, 150 BPM, with the bass coming in on beat 41: that is where a bar
// starts, so the bars are not simply counted from the first beat.
const surcoMeasured = (): SurcoGrid => {
  const words = new Uint16Array(60_000)
  words.fill((31 << 2) | (7 << 13), 41 * 60)
  return {
    bpm: 150,
    grid: Array.from({ length: 700 }, (_, i) => ({ ms: i * 400, beat: 0 })),
    words,
  }
}
let measures: Record<string, Promise<SurcoGrid | null>> = {}
// Surco's measure of a track, held until the test lets it land.
function measuring(id: string): { land: (grid: SurcoGrid | null) => void; fail: () => void } {
  const held = { land: (_: SurcoGrid | null) => {}, fail: () => {} }
  measures[id] = new Promise((resolve, reject) => {
    held.land = resolve
    held.fail = () => reject(new Error('unmeasurable'))
  })
  return held
}
let leads: Record<string, number> = {}

beforeEach(() => {
  created = []
  contexts = []
  rafQueue = []
  leads = {}
  measures = {}
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal('AudioContext', FakeContext)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => rafQueue.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})
  window.api = {
    cues: {
      // As rekordbox reads it: a track with a grid is one it has analysed.
      trackCues: vi.fn(async (id: string) => {
        const read = READS[id] ?? { cues: [] }
        return { analysed: !!read.grid?.length, ...read }
      }),
      deckLead: vi.fn(async (id: string) => leads[id] ?? 0),
      // The other players' lead, never the decks': a deck reading it is 1000 s off.
      auditionLead: vi.fn(async () => 1_000_000),
      surcoGrid: vi.fn((id: string) => measures[id] ?? Promise.resolve(null)),
    },
    logError: vi.fn(),
  } as unknown as typeof window.api
})

afterEach(() => {
  resetAudioOutput()
  resetHeadphones()
  vi.unstubAllGlobals()
  FakeContext.rate = 44100
})

const track = (contentId: string, bpm: number): DeckTrack => ({
  contentId,
  path: `/m/${contentId}.wav`,
  title: contentId,
  artist: '',
  bpm,
  program: 'rekordbox',
})
// The track heard on B, null while B is stopped.
const heardOnB = (mix: MixDecks) => (mix.b.playing ? (mix.b.track?.contentId ?? null) : null)
const seed = track('seed', 140)
const cand = track('cand', 137)
const ga = track('ga', 120)
const gb = track('gb', 150)
const gh = track('gh', 75)
const gm = track('gm', 150)
const gv = track('gv', 150)
const na = track('na', 0)
const nb = track('nb', 0)
const go = track('go', 120)
const gc = track('gc', 150)
const gk = track('gk', 75)

const audioOf = (id: string) =>
  created.filter((a) => a.path.includes(`${id}.wav`)).at(-1) as FakeVoice
// The voice stops its clock before it fires `ended`, so the handler sees it already stopped.
const runOut = (el: FakeVoice): void => {
  el.paused = true
  el.onended?.()
}
// The nodes from a voice's output to the speakers, in order.
const chainOf = (el: FakeVoice): FakeNode[] => {
  const chain: FakeNode[] = []
  let node: FakeNode | undefined = el.output
  while (node?.out[0]) {
    node = node.out[0]
    chain.push(node)
  }
  return chain
}
const strip = (el: FakeVoice) => {
  const [trim, low, mid, hi, fader, xfade] = chainOf(el) as [
    FakeGain,
    FakeFilter,
    FakeFilter,
    FakeFilter,
    FakeGain,
    FakeGain,
  ]
  return { trim, low, mid, hi, fader, xfade }
}
const dbOf = (gain: number) => 20 * Math.log10(gain)
const frame = () =>
  act(() => {
    for (const cb of rafQueue.splice(0)) cb(0)
  })

async function loaded(a = ga, b = gb, onStart = () => {}) {
  const hook = renderHook(() => useMixDecks(onStart), { wrapper })
  act(() => {
    hook.result.current.loadA(a)
    hook.result.current.loadB(b)
  })
  await waitFor(() => expect(created).toHaveLength(2))
  await act(async () => {
    for (const el of created) await el.arrive()
  })
  await waitFor(() => expect(hook.result.current.b.track?.contentId).toBe(b.contentId))
  return hook
}

async function startMix(other = cand, onStart = () => {}) {
  const hook = renderHook(() => useMixDecks(onStart), { wrapper })
  act(() => {
    hook.result.current.tryMix(seed, other)
  })
  await waitFor(() => expect(created.length).toBeGreaterThan(1))
  await act(async () => {
    for (const el of created) await el.arrive()
  })
  await waitFor(() => expect(heardOnB(hook.result.current)).toBe(other.contentId))
  return hook
}

describe('useMixDecks: two decks', () => {
  // Each deck is a player of its own, as on a pair of CDJs: the DJ starts and stops either
  // without touching the other.
  it('plays and pauses each deck on its own', async () => {
    const onStart = vi.fn()
    const hook = await loaded(ga, gb, onStart)
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    expect(b.paused).toBe(true)
    expect(onStart).toHaveBeenCalled()
    act(() => hook.result.current.b.toggle())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    act(() => hook.result.current.a.pause())
    expect(a.paused).toBe(true)
    expect(b.paused).toBe(false)
    expect(hook.result.current.a.playing).toBe(false)
    expect(hook.result.current.b.playing).toBe(true)
  })

  // Leaving the player is closing the pair: a deck left sounding or a tempo, sync or crossfader
  // kept would come back with the next tracks as if the DJ had set them.
  it('ejects both decks silent and empty, with the mixer as a fresh mount has it', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    act(() => hook.result.current.a.setTempo(4))
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.setMaster('b'))
    act(() => hook.result.current.setFade(0.9))
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.eject())
    expect(a.paused).toBe(true)
    expect(a.dispose).toHaveBeenCalled()
    expect(b.dispose).toHaveBeenCalled()
    expect(hook.result.current.a.track).toBeNull()
    expect(hook.result.current.b.track).toBeNull()
    expect(hook.result.current.a.playing).toBe(false)
    expect(hook.result.current.a.tempo).toBe(0)
    expect(hook.result.current.b.sync).toBe(true)
    expect(hook.result.current.master).toBe('a')
    expect(hook.result.current.fade).toBe(0.5)
    expect(hook.result.current.quantize).toBe(false)
  })

  // A loop or a held nudge left running would come back with the next tracks, pulling a deck
  // round a loop its new track never had.
  it('ejects a deck that loops and is nudged, leaving no loop on either', async () => {
    const bare = READS.seed
    READS.seed = { ...bare, grid: beats(500, 120) }
    onTestFinished(() => {
      READS.seed = bare
    })
    const hook = await startMix()
    await act(async () => hook.result.current.a.seek(10_000))
    await act(async () => hook.result.current.a.loop())
    expect(hook.result.current.a.loopState.on).toBe(true)
    act(() => hook.result.current.b.nudge(1, true))
    act(() => hook.result.current.eject())
    expect(hook.result.current.a.loopState.on).toBe(false)
    expect(hook.result.current.a.track).toBeNull()
    expect(hook.result.current.b.track).toBeNull()
  })

  // The waves draw the loop going round from where it starts to where it ends: a long loop
  // otherwise played on for 15 s as if the press did nothing.
  it('tells where a loop going round ends, and where it ends once resized', async () => {
    const bare = READS.seed
    READS.seed = { ...bare, grid: beats(500, 120) }
    onTestFinished(() => {
      READS.seed = bare
    })
    const hook = await startMix()
    await act(async () => hook.result.current.a.seek(10_000))
    await act(async () => hook.result.current.a.loop())
    expect(hook.result.current.a.loopState).toMatchObject({
      on: true,
      startMs: 10_000,
      endMs: 14_000,
    })
    act(() => hook.result.current.a.setLoopBeats(4))
    expect(hook.result.current.a.loopState).toMatchObject({
      on: true,
      startMs: 10_000,
      endMs: 12_000,
    })
  })

  // The DJ leaves while a track is still being read: the read landing afterwards must not put
  // it back on a deck of a player that is no longer there.
  it('puts nothing on a deck when the reads of a load in flight land after eject', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    let land: (read: Read) => void = () => {}
    vi.mocked(window.api.cues.trackCues).mockImplementationOnce(
      () => new Promise((resolve) => (land = resolve as (read: Read) => void)) as never,
    )
    act(() => hook.result.current.loadA(ga))
    act(() => hook.result.current.eject())
    await act(async () => land(READS.ga))
    await act(async () => {})
    expect(hook.result.current.a.track).toBeNull()
    expect(created).toHaveLength(0)
  })

  // The view draws both tracks with their cues and beats, and the tempo B is brought to.
  // A track put on A shows its wave and cues before anything plays or any candidate is there
  // to load, so the DJ sees where the track breaks from the start.
  it('opens A alone when there is nothing on B', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(hook.result.current.a.durationMs).toBe(300_000))
    expect(created).toHaveLength(1)
    expect(hook.result.current.b.track).toBeNull()
  })

  // The deck keeps the track it leaves on show while the new one is read, so the list does not
  // see A empty and back; once the new one lands nothing of the old one is left.
  it('shows the new track and its tempo as soon as its reads land, with nothing of the old one', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('ga'))
    let land: (read: Read) => void = () => {}
    vi.mocked(window.api.cues.trackCues).mockImplementationOnce(
      () => new Promise((resolve) => (land = resolve as (read: Read) => void)) as never,
    )
    act(() => hook.result.current.loadA(gb))
    expect(hook.result.current.a.track?.contentId).toBe('ga')
    await act(async () => land(READS.gb))
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('gb'))
    expect(hook.result.current.a.bpm).toBe(150)
    expect(hook.result.current.a.cues).toHaveLength(1)
  })

  // A read that fails must not leave the old track on show while the deck holds the new one.
  it('empties the deck when the reads of the track put on it fail', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('ga'))
    vi.mocked(window.api.cues.trackCues).mockRejectedValueOnce(new Error('unreadable'))
    act(() => hook.result.current.loadA(gb))
    await waitFor(() => expect(hook.result.current.a.track).toBeNull())
    expect(hook.result.current.a.durationMs).toBe(0)
  })

  // The log says which file's reads failed and why; a deck the DJ already closed has nothing
  // left to report, and a failure landing after eject is no error of the player's.
  it('logs the file whose reads failed, and nothing once its deck is closed', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    vi.mocked(window.api.cues.trackCues).mockRejectedValueOnce(new Error('unreadable'))
    act(() => hook.result.current.loadA(ga))
    await waitFor(() =>
      expect(window.api.logError).toHaveBeenCalledWith(
        expect.stringMatching(/\/m\/ga\.wav.*unreadable/),
      ),
    )

    vi.mocked(window.api.logError).mockClear()
    let fail: (e: Error) => void = () => {}
    vi.mocked(window.api.cues.trackCues).mockImplementationOnce(
      () => new Promise((_, reject) => (fail = reject)) as never,
    )
    act(() => hook.result.current.loadB(gb))
    act(() => hook.result.current.eject())
    await act(async () => fail(new Error('unreadable')))
    await act(async () => {})
    expect(window.api.logError).not.toHaveBeenCalled()
  })

  // The DJ loads on B the candidate Matching's ▶ has just started mixing; loading it again
  // before its cues are read must not tear down the mix on its way.
  it('keeps the candidate on its way when it is loaded again', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => {
      hook.result.current.tryMix(seed, cand)
      hook.result.current.loadB(cand)
    })
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => {
      for (const el of created) await el.arrive()
    })
    await waitFor(() => expect(heardOnB(hook.result.current)).toBe('cand'))
  })

  it('shows each deck with its cues, grid, length and tempo', async () => {
    const hook = await loaded()
    const { a, b } = hook.result.current
    expect(a.track?.contentId).toBe('ga')
    expect(a.cues).toHaveLength(5)
    expect(a.grid).toHaveLength(1000)
    expect(a.durationMs).toBe(300_000)
    expect(a.bpm).toBe(120)
    expect(b.bpm).toBe(150)
    expect(a.drops).toEqual([30_000, 60_000, 90_000])
  })

  // A cue sits on the program's clock; the file the element plays starts that much later
  // when the encoder put a delay in front of it.
  it('seeks on the program clock, whatever lead the file has', async () => {
    leads = { ga: 50 }
    const hook = await loaded()
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.a.seek(30_000))
    expect(audioOf('ga').currentTime).toBeCloseTo(29.95, 6)
    expect(hook.result.current.a.position()).toBeCloseTo(30_000, 6)
  })

  // Placements read a deck where a change made now is heard; the playhead is drawn where the
  // sound is, or it would run ahead of what the DJ hears by the start lead.
  it('draws the playhead where the deck sounds, and places it from where a change lands', async () => {
    leads = { ga: 50 }
    const hook = await loaded()
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.a.seek(30_000))
    audioOf('ga').behind = 0.0116
    expect(hook.result.current.a.position()).toBeCloseTo(30_000 - 11.6, 6)
    expect(hook.result.current.a.placement()).toBeCloseTo(30_000, 6)
    act(() => hook.result.current.a.jump(4))
    expect(audioOf('ga').currentTime).toBeCloseTo(29.95 + 2, 6)
  })

  // A swipe steps on from where the last step sent the deck. On a deck that let go of its file
  // and is opening it again, every step read where it had been let go of and asked for the same
  // place: the swipe stood still until the file came back.
  it('moves a deck opening its file again on from each step of a swipe', async () => {
    const hook = await loaded()
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.a.seek(10_000))
    act(() => {
      stopAuditionsOf(ga.path as string)
    })
    act(() => hook.result.current.a.seek(hook.result.current.a.placement() + 1000))
    act(() => hook.result.current.a.seek(hook.result.current.a.placement() + 1000))
    expect(hook.result.current.a.placement()).toBeCloseTo(12_000, 6)
    await act(async () => audioOf('ga').arrive())
    expect(audioOf('ga').currentTime).toBeCloseTo(12, 6)
  })

  // Quantize keeps a jump on the groove: with A playing, B lands as far into its beat as A
  // is into its own, so the kicks fall together instead of flamming.
  it('lands a jump on the beat phase of the deck that plays', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    a.currentTime = 10.1
    act(() => hook.result.current.b.seek(5000))
    expect(b.currentTime).toBeCloseTo(4.88, 6)
    const phaseA = (a.currentTime * 1000) / 500
    const phaseB = (b.currentTime * 1000) / 400
    expect(phaseB - Math.floor(phaseB)).toBeCloseTo(phaseA - Math.floor(phaseA), 6)
  })

  it('snaps a jump to the nearest beat with nothing else playing', async () => {
    const hook = await loaded()
    act(() => hook.result.current.b.seek(5100))
    expect(audioOf('gb').currentTime).toBeCloseTo(5.2, 6)
  })

  // Off, the DJ places the deck where they click, between beats included.
  it('jumps exactly where asked with quantize off', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    audioOf('ga').currentTime = 10.1
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.b.seek(5100))
    expect(audioOf('gb').currentTime).toBeCloseTo(5.1, 6)
  })

  // The CALLs and hot cues are where a DJ cues a track: the arrows walk the CALLs from
  // where the deck is, the letters jump to the hot cues.
  it('jumps to the next and previous CALL and to the hot cues by letter', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.jumpCall(1))
    expect(a.currentTime).toBeCloseTo(30, 6)
    act(() => hook.result.current.a.jumpCall(1))
    expect(a.currentTime).toBeCloseTo(60, 6)
    act(() => hook.result.current.a.jumpCall(-1))
    expect(a.currentTime).toBeCloseTo(30, 6)
    act(() => hook.result.current.a.jumpHot(0))
    expect(a.currentTime).toBeCloseTo(45, 6)
    act(() => hook.result.current.a.jumpHot(2))
    expect(a.currentTime).toBeCloseTo(75, 6)
    act(() => hook.result.current.a.jumpHot(5))
    expect(a.currentTime).toBeCloseTo(75, 6)
  })

  // A cue is a place the DJ put by ear, often between beats. A jump to it lands on it, whatever
  // Quantize does to the jumps that are only a guess: the playhead sits on the mark, never up to
  // half a beat away from it.
  it('lands a cue jump exactly on the cue with quantize on, off the beat grid', async () => {
    const hook = await loaded(go)
    const a = audioOf('go')
    expect(hook.result.current.quantize).toBe(true)
    act(() => hook.result.current.a.jumpCall(1))
    expect(a.currentTime).toBeCloseTo(30.13, 6)
    act(() => hook.result.current.a.jumpCall(1))
    expect(a.currentTime).toBeCloseTo(60.27, 6)
    act(() => hook.result.current.a.jumpCall(-1))
    expect(a.currentTime).toBeCloseTo(30.13, 6)
    act(() => hook.result.current.a.jumpHot(0))
    expect(a.currentTime).toBeCloseTo(45.19, 6)
  })

  // A hot cue on a CDJ plays from its point: a stopped deck starts there, a playing one
  // carries on from it, so one press is how the DJ hears the track from that cue.
  it('plays from a hot cue, whether the deck was stopped or playing', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.jumpHot(0))
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    expect(a.paused).toBe(false)
    expect(a.currentTime).toBeCloseTo(45, 6)
    act(() => hook.result.current.a.jumpHot(2))
    expect(a.currentTime).toBeCloseTo(75, 6)
    expect(a.paused).toBe(false)
  })

  // With SYNC on, a cue jump taken where it lies left the deck wherever in the beat the press
  // fell, and sync then held that slip: the DJ had to press SYNC again. As on a CDJ with sync
  // and quantize, the jump lands at the cue moved to the other deck's place in the beat.
  it("lands a hot cue on the master's place in the beat on a synced deck that plays", async () => {
    const hook = await loaded(ga, gc)
    const [a, b] = [audioOf('ga'), audioOf('gc')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = 10.1
    act(() => hook.result.current.b.jumpHot(0))
    expect(b.currentTime).toBeCloseTo(20.08, 6)
  })

  it("starts a stopped synced deck from its hot cue on the master's place in the beat", async () => {
    const hook = await loaded(ga, gc)
    const [a, b] = [audioOf('ga'), audioOf('gc')]
    act(() => hook.result.current.a.play())
    a.currentTime = 10.1
    act(() => hook.result.current.b.jumpHot(0))
    await waitFor(() => expect(b.paused).toBe(false))
    expect(b.currentTime).toBeCloseTo(20.08, 6)
  })

  // The master jumping is the same slip seen from the other side: the deck that follows is
  // heard, so it is the master's landing that moves.
  it("lands the master's hot cue on the place in the beat of the deck that follows it", async () => {
    const hook = await loaded(ga, gc)
    const [a, b] = [audioOf('ga'), audioOf('gc')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    b.currentTime = 4.08
    act(() => hook.result.current.a.jumpHot(0))
    expect(a.currentTime).toBeCloseTo(45.1, 6)
  })

  // The landing is never before the mark: the sound ahead of a cue is not what the DJ asked
  // for, and a cue at the start of a loop or of the track has nothing before it to land on.
  it('lands a synced hot cue after the cue, never before it', async () => {
    const hook = await loaded(ga, gc)
    const [a, b] = [audioOf('ga'), audioOf('gc')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = 10.35
    act(() => hook.result.current.b.jumpHot(0))
    expect(b.currentTime).toBeCloseTo(20.28, 6)
  })

  // A track at half the master's tempo is held one beat to two of the master's: its place in
  // the beat is counted the same way, or the jump left the slip sync then held.
  it('lands a hot cue in the beat of a master at twice the tempo', async () => {
    const hook = await loaded(ga, gk)
    const [a, b] = [audioOf('ga'), audioOf('gk')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = 10.1
    act(() => hook.result.current.b.jumpHot(0))
    expect(b.currentTime).toBeCloseTo(20.08, 6)
  })

  // Quantize off is the DJ asking for jumps where they aim them, as on a CDJ.
  it('lands a synced hot cue exactly on the cue with quantize off', async () => {
    const hook = await loaded(ga, gc)
    const [a, b] = [audioOf('ga'), audioOf('gc')]
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = 10.1
    act(() => hook.result.current.b.jumpHot(0))
    expect(b.currentTime).toBeCloseTo(20, 6)
  })

  it('lands a hot cue exactly on the cue with sync off, the other deck playing', async () => {
    const hook = await loaded(ga, gc)
    const [a, b] = [audioOf('ga'), audioOf('gc')]
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = 10.1
    act(() => hook.result.current.b.jumpHot(0))
    expect(b.currentTime).toBeCloseTo(20, 6)
  })

  // A CDJ's CUE: the place the DJ last aimed at with the deck stopped is where CUE takes
  // it back to, stopped, ready to start again from the same beat.
  it('goes back to the last cue point and stops there', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.seek(20_000))
    act(() => hook.result.current.a.play())
    a.currentTime = 31
    act(() => hook.result.current.a.seek(40_000))
    act(() => hook.result.current.a.cue())
    expect(a.paused).toBe(true)
    expect(a.currentTime).toBeCloseTo(20, 6)
    expect(hook.result.current.a.playing).toBe(false)
  })

  // A CDJ's CUE while stopped away from the cue point makes the place it stopped at the new cue
  // point, so the DJ marks where to start again without clicking the wave.
  it('makes the place a stopped deck is at the new cue point', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.seek(20_000))
    act(() => hook.result.current.a.play())
    a.currentTime = 31
    act(() => hook.result.current.a.pause())
    act(() => hook.result.current.a.cue())
    act(() => hook.result.current.a.cueRelease())
    expect(a.paused).toBe(true)
    expect(a.currentTime).toBeCloseTo(31, 6)
    act(() => hook.result.current.a.play())
    a.currentTime = 50
    act(() => hook.result.current.a.cue())
    expect(a.currentTime).toBeCloseTo(31, 6)
    expect(a.paused).toBe(true)
  })

  // As on a CDJ, the press that sets the new cue also plays from it while it is held, and letting
  // go takes the deck back to it, stopped.
  it('previews from the cue point it has just set while CUE is held', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    a.currentTime = 31
    act(() => hook.result.current.a.pause())
    act(() => hook.result.current.a.cue())
    expect(a.paused).toBe(false)
    a.currentTime = 33
    act(() => hook.result.current.a.cueRelease())
    expect(a.paused).toBe(true)
    expect(a.currentTime).toBeCloseTo(31, 6)
  })

  // The cue point is a beat of the deck's own track: cueing B while A plays must not hang it on A's
  // phase, or every return to the cue lands off B's grid.
  it('snaps a new cue point to the deck own beat, whatever the other deck plays', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    b.currentTime = 4.1
    act(() => hook.result.current.b.pause())
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    a.currentTime = 10.1
    act(() => hook.result.current.b.cue())
    act(() => hook.result.current.b.cueRelease())
    expect(b.currentTime).toBeCloseTo(4, 6)
  })

  it('keeps the new cue point where the deck is with Quantize off', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    a.currentTime = 31.2
    act(() => hook.result.current.a.pause())
    act(() => hook.result.current.a.cue())
    act(() => hook.result.current.a.cueRelease())
    expect(a.currentTime).toBeCloseTo(31.2, 6)
  })

  // With Quantize on the new cue point lands on the beat, as rekordbox's does.
  it('snaps the new cue point to the beat with quantize on', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.seek(20_000))
    act(() => hook.result.current.a.play())
    a.currentTime = 31.2
    act(() => hook.result.current.a.pause())
    act(() => hook.result.current.a.cue())
    act(() => hook.result.current.a.cueRelease())
    expect(a.currentTime).toBeCloseTo(31, 6)
  })

  // Held on the cue point, CUE plays from it and letting go takes the deck back, stopped: the
  // DJ hears the next downbeat without committing to it.
  it('previews from the cue point while CUE is held and returns on release', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.seek(20_000))
    act(() => hook.result.current.a.cue())
    await waitFor(() => expect(a.paused).toBe(false))
    a.currentTime = 22
    act(() => hook.result.current.a.cueRelease())
    expect(a.paused).toBe(true)
    expect(a.currentTime).toBeCloseTo(20, 6)
    expect(hook.result.current.a.playing).toBe(false)
  })

  // As on a CDJ, PLAY pressed while CUE is held keeps the deck playing after CUE is let go.
  it('keeps playing when PLAY is pressed during a CUE preview', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.seek(20_000))
    act(() => hook.result.current.a.cue())
    await waitFor(() => expect(a.paused).toBe(false))
    act(() => hook.result.current.a.toggle())
    act(() => hook.result.current.a.cueRelease())
    expect(a.paused).toBe(false)
    expect(hook.result.current.a.playing).toBe(true)
  })

  // The press that went back to the cue while the deck played started no preview, so its
  // release must not stop or move anything.
  it('does nothing on release after a CUE that did not preview', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.seek(20_000))
    act(() => hook.result.current.a.play())
    a.currentTime = 31
    act(() => hook.result.current.a.cue())
    act(() => hook.result.current.a.play())
    a.currentTime = 33
    act(() => hook.result.current.a.cueRelease())
    expect(a.paused).toBe(false)
    expect(a.currentTime).toBe(33)
  })

  // Sync brings B to A's tempo; off, B keeps its own and the DJ rides it by ear.
  it('plays B at the tempo of A with sync, at its own without', async () => {
    const hook = await loaded()
    expect(audioOf('gb').playbackRate).toBeCloseTo(0.8, 6)
    expect(hook.result.current.b.liveBpm).toBeCloseTo(120, 6)
    expect(hook.result.current.b.pitch).toBeCloseTo(-20, 6)
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.b.setTempo(0))
    expect(audioOf('gb').playbackRate).toBe(1)
    expect(hook.result.current.b.liveBpm).toBe(150)
  })

  // Two elements drift apart over a few bars; with sync the drift is pulled back, but only
  // the drift: where the DJ put B against A stays as they put it.
  it('pulls B back to the offset the DJ set while both play with sync', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    a.currentTime = 10
    act(() => hook.result.current.b.seek(5000))
    const startB = b.currentTime
    frame()
    expect(b.currentTime).toBeCloseTo(startB, 6)
    a.currentTime = 20
    b.currentTime = startB + 7
    frame()
    expect(b.currentTime).toBeCloseTo(startB + 8, 6)
    b.currentTime = startB + 8.01
    frame()
    expect(b.currentTime).toBeCloseTo(startB + 8.01, 6)
  })

  // A track whose tempo wanders (a vinyl rip, a live drummer) has a grid that is not a straight
  // line. Sync holds the beats together, so it follows the grid: held to a straight line from
  // where the decks started, the kicks came apart a little more with every bar.
  it('keeps B on the beat of its own grid where its tempo wanders', async () => {
    const hook = await loaded(ga, gv)
    const [a, b] = [audioOf('ga'), audioOf('gv')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    a.currentTime = 10
    act(() => hook.result.current.b.seek(5000))
    // Quantize lands B on its beat 13.
    expect(b.currentTime).toBeCloseTo(5.2, 6)
    // 40 beats on: B's beat 53 is at 21 230 ms on its grid, 30 ms past the straight line.
    a.currentTime = 30
    b.currentTime = 21.2
    frame()
    expect(b.playbackRate).toBeGreaterThan(0.82)
    // On the beat it runs at the tempo its grid has there (410 ms a beat against A's 500), not
    // at the one tempo of its tag: held at that one, it fell behind again at once and the bend
    // came and went several times a second.
    b.currentTime = 21.23
    frame()
    expect(b.playbackRate).toBeCloseTo(0.82, 9)
  })

  // Two beats on one instant made a beat of no length: a follower before its first beat ran at
  // rate 0, silent, and a master past its grid's last beat gave sync no tempo to hold the
  // follower at, so it drifted until a seek jumped it back.
  // Beats 1 ms apart did the same with a number: a follower at a 500th of its tempo, a master
  // whose last beat lasted 1 ms throwing B to hundreds of times its own, and a grid stepping
  // back a negative beat.
  it.each([
    ['the follower has two beats on one instant', 'gdf', 'follower', 10, 0.2],
    ['the master has two beats on one instant', 'gdl', 'master', 60, 48],
    ["the follower's first two beats are 1 ms apart", 'gnf', 'follower', 10, 0.2],
    ["the master's last two beats are 1 ms apart", 'gnl', 'master', 60, 48],
    ["the follower's grid steps back", 'gof', 'follower', 30, 10.1],
  ])('keeps B synced at its tempo when %s', async (_what, id, side, aAt, bAt) => {
    const [master, follower] = side === 'follower' ? [ga, track(id, 150)] : [track(id, 120), gb]
    const hook = await loaded(master, follower)
    const [a, b] = [audioOf(master.contentId), audioOf(follower.contentId)]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = aAt
    b.currentTime = bAt
    for (let i = 0; i < 20; i++) {
      frame()
      expect(b.playbackRate).toBeGreaterThan(0.8 * (1 - 0.041))
      expect(b.playbackRate).toBeLessThan(0.8 * (1 + 0.041))
    }
    expect(b.paused).toBe(false)
  })

  // The waveform draws a bar line on a beat 1 and the meter reads the beat it stands on: the
  // twin kept in place of the bar's start took the line away and showed 4 on the bar.
  it('keeps the bar start where a grid has two beats on its instant', async () => {
    const hook = await loaded(track('gbt', 120), gb)
    const { grid } = hook.result.current.a
    expect(grid.filter((b) => b.ms === 2000)).toEqual([{ ms: 2000, beat: 1, bpm: 120 }])
    expect(grid[5]).toEqual({ ms: 2500, beat: 2, bpm: 120 })
  })

  // A grid that changes tempo, or doubles it for a part, is all beats: one dropped is a marker
  // gone, a loop or a jump the wrong length and sync re-anchoring.
  it.each([
    ['87 to 174 BPM in whole ms', 'g87i'],
    ['87 to 174 BPM in µs', 'g87u'],
    ['174 BPM with a half-time part', 'g174h'],
  ])('keeps every beat of a grid going %s', async (_what, id) => {
    const hook = await loaded(track(id, 174), gb)
    expect(hook.result.current.a.grid).toEqual(READS[id].grid)
  })

  // Only a twin moves the bar's start: a beat of its own, whatever it says, leaves the bar line
  // where the program drew it.
  it('leaves the bar line where it is for a beat that is no twin', async () => {
    const hook = await loaded(track('gnt', 120), gb)
    const { grid } = hook.result.current.a
    expect(grid.find((b) => b.ms === 1500)?.beat).toBe(4)
  })

  // A grid can still be wrong in a way that looks like a beat. Sync then holds B no further from
  // its matched tempo than half or double time leaves it, √2 either way, bent on top.
  it.each([
    ['skips beats at its end', 'gsl'],
    ['has a stray beat 120 ms after its last', 'gst'],
  ])("keeps B within √2 of its matched tempo when the master's grid %s", async (_what, id) => {
    const hook = await loaded(track(id, 120), gb)
    const [a, b] = [audioOf(id), audioOf('gb')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = 50
    b.currentTime = 40
    for (let i = 0; i < 20; i++) {
      frame()
      expect(b.playbackRate).toBeGreaterThanOrEqual((0.8 / Math.SQRT2) * (1 - 0.04) - 1e-9)
      expect(b.playbackRate).toBeLessThanOrEqual(0.8 * Math.SQRT2 * (1 + 0.04) + 1e-9)
    }
    expect(b.paused).toBe(false)
  })

  // Past a grid's last beat sync carried on with the step of its last two: a stray beat 120 ms
  // after the last made the master's beats come four times too fast there, and B was seeked
  // about 8.5 times a second for as long as the outro played. Past the edges it takes the
  // grid's usual step.
  it("holds B without seeking it past the master's last beat when that beat is a stray", async () => {
    const hook = await loaded(track('gst', 120), gb)
    const [a, b] = [audioOf('gst'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = 60
    act(() => hook.result.current.b.seek(20_000))
    frame()
    let seeks = 0
    for (let i = 0; i < 600; i++) {
      const step = 1 / 60
      a.currentTime += step
      b.currentTime += step * b.playbackRate
      const placed = b.currentTime
      frame()
      if (b.currentTime !== placed) seeks++
    }
    expect(seeks).toBe(0)
    expect(b.playbackRate).toBeCloseTo(0.8, 2)
  })

  // A loop's rounds were counted in beats of the grid as read, while sync holds the decks by the
  // grid with its edges at the median step: past a stray last beat the two disagree by a factor
  // of four, and B was seeked on every round of a loop set in the outro.
  it('holds B without seeking it while the master loops past a stray last beat', async () => {
    const hook = await loaded(track('gst', 120), gb)
    const [a, b] = [audioOf('gst'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = 60
    act(() => hook.result.current.b.seek(20_000))
    frame()
    act(() => hook.result.current.a.setLoopBeats(1))
    act(() => hook.result.current.a.loop())
    frame()
    const seeks = b.seeks
    let wraps = 0
    for (let i = 0; i < 600; i++) {
      const step = 1 / 60
      contexts[0].currentTime += step
      const wasA = a.currentTime
      a.run(step)
      b.run(step * b.playbackRate)
      if (a.currentTime < wasA) wraps++
      frame()
    }
    expect(wraps).toBeGreaterThanOrEqual(8)
    expect(b.seeks).toBe(seeks)
  })

  // A synced hot cue lands where the master is in the beat sync holds it by: past a stray last
  // beat the grid as read put the master's beat at 120 ms steps, and B landed off it.
  it("lands a synced hot cue in the master's beat past the master's stray last beat", async () => {
    const hook = await loaded(track('gst', 120), gc)
    const [a, b] = [audioOf('gst'), audioOf('gc')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = 60.1
    act(() => hook.result.current.b.jumpHot(0))
    expect(b.currentTime).toBeCloseTo(20 + 0.96 * 0.4, 6)
  })

  // A master tagged at 100 that goes to 128 plays its second part beat for beat with a track at
  // 128: B runs at its own speed there, 1.28 times the tag's match. Held to a narrower band it
  // ran 6 % slow and was seeked back every second or two for the whole part.
  it("holds B on the master's beat where the master's grid speeds up past its tag", async () => {
    const hook = await loaded(track('gtm', 100), track('gtf', 128))
    const [a, b] = [audioOf('gtm'), audioOf('gtf')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = 80
    act(() => hook.result.current.b.seek(20_000))
    frame()
    for (let i = 0; i < 200; i++) {
      const step = 0.05
      a.currentTime += step
      b.currentTime += step * b.playbackRate
      const placed = b.currentTime
      frame()
      expect(b.currentTime).toBe(placed)
      expect(b.playbackRate).toBeGreaterThan(1 - 0.041)
      expect(b.playbackRate).toBeLessThan(1 + 0.041)
    }
  })

  // With no tempo known the decks cannot be matched, so there are no beats to hold together:
  // each plays at its slider and sync only keeps the drift between the two clocks out.
  it('holds two tracks with no BPM by their clocks, not beat for beat', async () => {
    const hook = await loaded(na, nb)
    const [a, b] = [audioOf('na'), audioOf('nb')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    a.currentTime = 10
    act(() => hook.result.current.b.seek(5000, true))
    a.currentTime = 30
    b.currentTime = 25
    frame()
    expect(b.currentTime).toBe(25)
    expect(b.playbackRate).toBe(1)
  })

  // With no tempo the offset is held in seconds: a loop going round moves it back by the loop's
  // length all the same, or sync pulls the deck out of its loop at the first wrap.
  it('keeps a looping deck with no BPM in its loop', async () => {
    const hook = await loaded(na, nb)
    const [a, b] = [audioOf('na'), audioOf('nb')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    a.currentTime = 10
    act(() => hook.result.current.b.seek(5000, true))
    act(() => hook.result.current.b.setLoopBeats(1))
    act(() => hook.result.current.b.loop())
    const seeks = b.seeks
    const dt = 1 / 60
    let wraps = 0
    for (let i = 0; i < 100; i++) {
      contexts[0].currentTime += dt
      a.run(dt)
      const wasB = b.currentTime
      b.run(dt)
      if (b.currentTime < wasB) wraps++
      frame()
    }
    expect(wraps).toBeGreaterThan(1)
    expect(b.seeks).toBe(seeks)
  })

  // A half-time track under the master plays one beat to the master's two. Where the master's
  // slider takes it across to beat for beat, the offset held so far was counted the other way:
  // it is taken afresh there instead of throwing B bars ahead.
  it('does not throw B across the track where the master tempo takes it out of half time', async () => {
    const hook = await loaded(ga, gh)
    const [a, b] = [audioOf('ga'), audioOf('gh')]
    act(() => hook.result.current.a.setRange(16))
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    a.currentTime = 10
    act(() => hook.result.current.b.seek(8000))
    const startB = b.currentTime
    a.currentTime = 30
    b.currentTime = startB + 16
    frame()
    expect(b.currentTime).toBe(startB + 16)
    act(() => hook.result.current.a.setTempo(-14))
    frame()
    expect(b.currentTime).toBe(startB + 16)
  })

  // A seek stalls a media element's clock for longer than the slip it fixes (about 25 ms in
  // Chromium), so seeking B for every small slip put it behind again and re-seeked it 23 times
  // a second: B came out chopped, heard as distortion. A DJ walks a small slip back with the
  // jog, and so does sync: B runs a touch fast or slow until it is on the beat again.
  it('walks a small slip back by bending B, never seeking it', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    a.currentTime = 10
    act(() => hook.result.current.b.seek(5000))
    const startB = b.currentTime
    a.currentTime = 11
    const late = startB + 0.8 - 0.03
    b.currentTime = late
    frame()
    expect(b.currentTime).toBe(late)
    expect(b.playbackRate).toBeGreaterThan(0.8)
    b.currentTime = startB + 0.8 + 0.03
    frame()
    expect(b.playbackRate).toBeLessThan(0.8)
    b.currentTime = startB + 0.8
    frame()
    expect(b.playbackRate).toBeCloseTo(0.8, 9)
    b.currentTime = late
    frame()
    act(() => hook.result.current.a.pause())
    frame()
    expect(b.playbackRate).toBeCloseTo(0.8, 9)
  })

  // A slip under the coarse step was left alone up to 10 ms, and a kick 5 or 9 ms off the other
  // is a flam the DJ hears (measured in Chromium with two click tracks: it stayed for good).
  // One reading is a few ms of noise, so the slip is averaged over a quarter of a second and
  // trimmed with a bend sized to it; under 2 ms nothing moves.
  it('trims a slip of a few ms once it has read it for a while, and leaves 1 ms alone', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    a.currentTime = 10
    act(() => hook.result.current.b.seek(5000))
    const startB = b.currentTime
    a.currentTime = 11
    b.currentTime = startB + 0.8 - 0.005
    frame()
    expect(b.playbackRate).toBeCloseTo(0.8, 9)
    for (let i = 0; i < 15; i++) frame()
    expect(b.playbackRate).toBeGreaterThan(0.8)
    expect(b.playbackRate).toBeLessThanOrEqual(0.8 * 1.01 + 1e-9)
    b.currentTime = startB + 0.8 - 0.001
    for (let i = 0; i < 16; i++) frame()
    expect(b.playbackRate).toBeCloseTo(0.8, 9)
  })

  // What sync holds is the beats one on the other, not whatever lay between the decks when it
  // took hold: SYNC pressed with B 8 ms past the beat kept those 8 ms for good.
  it('brings B onto the beat when SYNC takes hold a few ms off it', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = 10
    b.currentTime = 4.008
    act(() => hook.result.current.b.setSync(true))
    expect(b.currentTime).toBeCloseTo(4.008, 6)
    for (let i = 0; i < 16; i++) frame()
    expect(b.playbackRate).toBeLessThan(0.8)
  })

  // Quantize off is the DJ placing things by ear: sync holds the decks as they put them.
  it('holds B where SYNC found it with quantize off', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    a.currentTime = 10
    b.currentTime = 4.008
    act(() => hook.result.current.b.setSync(true))
    for (let i = 0; i < 16; i++) frame()
    expect(b.playbackRate).toBeCloseTo(0.8, 9)
  })

  // A fresh slip on B, as a hot cue, a jump or B's own start leaves it: about 25 ms of a
  // stalled clock. Walked back at 1 % it was two seconds of double kicks; a slip a DJ hears
  // goes back at the jog's 4 % in about half a second, and only a near miss gets the fine 1 %.
  // Key lock off bends the key with it: the same 4 % keeps that bend to half a second where
  // 1 % would hold a smaller one four times as long for the same slip.
  describe('the bend that walks a slip back', () => {
    const synced = async () => {
      const hook = await loaded()
      const [a, b] = [audioOf('ga'), audioOf('gb')]
      act(() => hook.result.current.a.play())
      act(() => hook.result.current.b.play())
      a.currentTime = 10
      act(() => hook.result.current.b.seek(5000))
      const onBeat = b.currentTime
      a.currentTime = 11
      return { hook, a, b, at: (ms: number) => onBeat + 0.8 + ms / 1000 }
    }

    // Vicent, 07/12: «hay momentitos que parece que ambas pistas se descuadran y tengo que
    // volver a pulsar SYNC». Each move of the master's tempo took the decks' places afresh as
    // the offset to hold, slip included, so a slip being walked back was kept for good.
    it('keeps walking a slip back when the master tempo moves', async () => {
      const { hook, b, at } = await synced()
      b.currentTime = at(-30)
      frame()
      act(() => hook.result.current.a.setTempo(1))
      frame()
      expect(b.playbackRate).toBeGreaterThan((120 * 1.01) / 150)
    })

    it('keeps walking a slip back when the master range changes', async () => {
      const { hook, b, at } = await synced()
      b.currentTime = at(-30)
      frame()
      act(() => hook.result.current.a.setRange(10))
      frame()
      expect(b.playbackRate).toBeGreaterThan(0.8)
    })

    it('walks a heard slip back at the jog bend and a near miss at 1 %', async () => {
      const { b, at } = await synced()
      b.currentTime = at(-25)
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8 * 1.04, 9)
      b.currentTime = at(-12)
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8 * 1.04, 9)
      b.currentTime = at(0)
      frame()
      // A near miss is read for a quarter of a second before it is trimmed.
      b.currentTime = at(12)
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8, 9)
      for (let i = 0; i < 15; i++) frame()
      expect(b.playbackRate).toBeCloseTo(0.8 * 0.99, 9)
    })

    // Sync runs on animation frames, which stop while the window is hidden: a bend caught mid-walk
    // ran on for as long, 4 % fast or slow, and B walked off the beat it was walking to.
    it('puts the follower back at its tempo, unbent, when the window is hidden mid-walk', async () => {
      const { b, at } = await synced()
      b.currentTime = at(-25)
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8 * 1.04, 9)
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      })
      try {
        act(() => {
          document.dispatchEvent(new Event('visibilitychange'))
        })
      } finally {
        delete (document as { visibilityState?: unknown }).visibilityState
      }
      expect(b.playbackRate).toBeCloseTo(0.8, 9)
      b.currentTime = at(-5)
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8, 9)
    })

    const showing = (state: 'hidden' | 'visible'): void => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
      try {
        act(() => {
          document.dispatchEvent(new Event('visibilitychange'))
        })
      } finally {
        delete (document as { visibilityState?: unknown }).visibilityState
      }
    }

    // A nudge held on the follower halts sync's walk, not its bend: hidden then, the bend caught
    // mid-walk would run on under the nudge for as long as the window stays hidden.
    it('drops the bend of a follower nudged when the window hides, keeping the nudge', async () => {
      const { hook, b, at } = await synced()
      b.currentTime = at(-25)
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8 * 1.04, 9)
      act(() => hook.result.current.b.nudge(1, true))
      expect(b.playbackRate).toBeCloseTo(0.8 * 1.04 * 1.04, 9)

      showing('hidden')

      expect(b.playbackRate).toBeCloseTo(0.8 * 1.04, 9)
      act(() => hook.result.current.b.nudge(1, false))
      expect(b.playbackRate).toBeCloseTo(0.8, 9)
    })

    // Hidden, sync's frames stop, and the follower ran on at the last beat's local tempo: on two
    // 128 BPM grids in whole ms that is 468/469, 0.21 % slow, a flam after some 15 s. Hidden, it
    // plays at the tempo it is matched to, which keeps it on the beat for as long.
    it('keeps two decks on 128 BPM grids in whole ms within 2 ms through a minute hidden', async () => {
      const hook = await loaded(track('gi', 128), track('gi2', 128))
      const [a, b] = [audioOf('gi'), audioOf('gi2')]
      const grid = (READS.gi.grid ?? []).map((g) => g.ms)
      act(() => hook.result.current.a.play())
      act(() => hook.result.current.b.play())
      await waitFor(() => expect(b.paused).toBe(false))
      a.currentTime = 10
      act(() => hook.result.current.b.seek(20_000))
      const phase = () => beatAt(grid, b.currentTime * 1000) - beatAt(grid, a.currentTime * 1000)
      const run = (sec: number): void => {
        contexts[0].currentTime += sec
        a.run(sec)
        b.run(sec * b.playbackRate)
      }
      frame()
      expect(b.playbackRate).toBeCloseTo(468 / 469, 9)
      const held = phase()
      const seeks = b.seeks

      showing('hidden')
      run(60)
      showing('visible')

      expect(Math.abs(phase() - held) * 468.75).toBeLessThan(2)
      for (let i = 0; i < 60; i++) {
        run(1 / 60)
        frame()
      }
      expect(b.seeks).toBe(seeks)
    })

    // A loop's rounds are counted from the rates the decks were last seen at: hidden mid-walk,
    // the follower's rate changed under that reading, and back on screen its rounds were miscounted
    // by the bend over the whole time hidden, the anchor a beat off and B seeked every frame.
    it('holds a follower looping one beat without seeking it once the window comes back from hiding mid-walk', async () => {
      const { hook, a, b, at } = await synced()
      const run = (sec: number): void => {
        contexts[0].currentTime += sec
        a.run(sec)
        b.run(sec * b.playbackRate)
      }
      b.currentTime = at(0)
      frame()
      act(() => hook.result.current.b.setLoopBeats(1))
      act(() => hook.result.current.b.loop())
      frame()
      b.currentTime += 0.025
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8 * 0.96, 9)
      run(0.1)
      frame()

      showing('hidden')
      run(10)
      showing('visible')
      const seeks = b.seeks
      for (let i = 0; i < 120; i++) {
        run(1 / 60)
        frame()
      }

      expect(b.seeks - seeks).toBeLessThanOrEqual(1)
    })

    it('bends as far with key lock off', async () => {
      const { hook, b, at } = await synced()
      act(() => hook.result.current.b.setKeyLock(false))
      b.currentTime = at(-25)
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8 * 1.04, 9)
    })

    // Every change of tempo costs the element's clock: a coarse bend holds until B reaches the
    // beat, and one reading of a small slip starts none. The clocks read a few ms off from frame
    // to frame, so a bend let go as soon as one reading came near the beat left B about 8 ms
    // behind in the app: it holds until a reading has gone past it.
    it('holds a coarse bend until B has reached the beat and starts none on one small reading', async () => {
      const { b, at } = await synced()
      b.currentTime = at(-5)
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8, 9)
      b.currentTime = at(-25)
      frame()
      b.currentTime = at(-5)
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8 * 1.04, 9)
      b.currentTime = at(-2)
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8 * 1.04, 9)
      b.currentTime = at(0.5)
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8, 9)
    })

    it('bends a slip of 60 ms back and seeks one of 150 ms', async () => {
      const { b, at } = await synced()
      b.currentTime = at(-60)
      frame()
      expect(b.currentTime).toBeCloseTo(at(-60), 9)
      expect(b.playbackRate).toBeGreaterThan(0.8)
      b.currentTime = at(-150)
      frame()
      expect(b.currentTime).toBeCloseTo(at(0), 6)
    })

    it('keeps the bend when key lock changes mid-walk', async () => {
      const { hook, b, at } = await synced()
      b.currentTime = at(-25)
      frame()
      act(() => hook.result.current.b.setKeyLock(false))
      expect(b.playbackRate).toBeCloseTo(0.8 * 1.04, 9)
    })

    it('puts the exact tempo back when sync goes off or the master changes', async () => {
      const { hook, a, b, at } = await synced()
      b.currentTime = at(-25)
      frame()
      act(() => hook.result.current.b.setSync(false))
      expect(b.playbackRate).toBeCloseTo(0.8, 9)
      act(() => hook.result.current.b.setSync(true))
      b.currentTime = at(-25)
      frame()
      act(() => hook.result.current.setMaster('b'))
      expect(b.playbackRate).toBeCloseTo(0.8, 9)
      expect(a.playbackRate).toBe(1)
    })

    // A's loop goes round on its voice, which the hook sees only as A's place falling back.
    // Taking the offset afresh from the clocks at each wrap kept whatever slip was not walked
    // back yet, and B crept off the beat wrap after wrap; a wrap missed, as when a frame comes
    // later than a loop lasts, threw B a whole loop off.
    it('keeps B on the beat of a looping A, wrap after wrap, frames late or not', async () => {
      const { hook, a, b, at } = await synced()
      b.currentTime = at(0)
      act(() => hook.result.current.a.setLoopBeats(2))
      act(() => hook.result.current.a.loop())
      const seeks = b.seeks
      const dt = 1 / 60
      let music = 0
      let wraps = 0
      const slips: number[] = []
      for (let i = 0; i < 30 * 60; i++) {
        const step = i % 400 === 399 ? 2.5 : dt
        contexts[0].currentTime += step
        const wasA = a.currentTime
        a.run(step)
        music += step
        b.run(step * b.playbackRate)
        if (a.currentTime < wasA) wraps++
        frame()
        slips.push(b.currentTime - at(0) - 0.8 * music)
      }
      expect(wraps).toBeGreaterThan(25)
      for (const slip of slips) expect(Math.abs(slip)).toBeLessThan(0.005)
      expect(b.seeks).toBe(seeks)
    })

    // Chromium moves the context's time on in the middle of a task: read raw, the time a frame
    // counted a looping deck's rounds over took in a stretch the decks' places were not read at.
    it('counts a looping A`s rounds at the instant the decks are read, however far the context ran on in the task', async () => {
      const { hook, a, b, at } = await synced()
      b.currentTime = at(0)
      act(() => hook.result.current.a.setLoopBeats(2))
      act(() => hook.result.current.a.loop())
      const seeks = b.seeks
      const dt = 1 / 60
      let music = 0
      let t = contexts[0].currentTime
      const slips: number[] = []
      for (let i = 0; i < 10 * 60; i++) {
        t += dt
        contexts[0].taskInstant = t
        contexts[0].currentTime = t + (i % 2 ? 0.7 : 0)
        a.run(dt)
        music += dt
        b.run(dt * b.playbackRate)
        frame()
        slips.push(b.currentTime - at(0) - 0.8 * music)
      }
      for (const slip of slips) expect(Math.abs(slip)).toBeLessThan(0.005)
      expect(b.seeks).toBe(seeks)
    })

    // The voice goes round on the sample: a frame sending the deck back, as the old jump did,
    // restarts it up to a frame late, and nothing the DJ or sync changes meanwhile may bring
    // that back.
    it('never sends a looping follower anywhere itself while sync bends it and the rates change', async () => {
      const { hook, a, b, at } = await synced()
      b.currentTime = at(-25)
      act(() => hook.result.current.b.setLoopBeats(1))
      act(() => hook.result.current.b.loop())
      const seeks = [a.seeks, b.seeks]
      const dt = 1 / 60
      let wraps = 0
      for (let i = 0; i < 100; i++) {
        if (i === 30) act(() => hook.result.current.a.setTempo(2))
        if (i === 60) act(() => hook.result.current.b.setKeyLock(false))
        contexts[0].currentTime += dt
        a.run(dt * a.playbackRate)
        const wasB = b.currentTime
        b.run(dt * b.playbackRate)
        if (b.currentTime < wasB) wraps++
        frame()
        if (i === 0) expect(b.playbackRate).toBeCloseTo(0.8 * 1.04, 9)
      }
      expect(wraps).toBeGreaterThan(1)
      expect([a.seeks, b.seeks]).toEqual(seeks)
    })

    // A shorter loop puts the voice back by as many of its new lengths as it was past them:
    // sync must count them all, or it pulls the deck out of the loop it is now in.
    it('keeps a looping follower where its shortened loop put it', async () => {
      const { hook, a, b, at } = await synced()
      b.currentTime = at(0)
      act(() => hook.result.current.b.loop())
      const seeks = b.seeks
      const dt = 1 / 60
      const play = (frames: number) => {
        for (let i = 0; i < frames; i++) {
          contexts[0].currentTime += dt
          a.run(dt)
          b.run(dt * b.playbackRate)
          frame()
        }
      }
      play(160)
      const wasB = b.currentTime
      act(() => hook.result.current.b.setLoopBeats(1))
      expect(b.currentTime).toBeLessThan(wasB - 1)
      play(20)
      expect(b.seeks).toBe(seeks)
    })

    // A loop can go round in the few ms between a frame and the DJ leaving or resizing it: that
    // round is counted before the loop changes, or sync takes the follower a whole loop off and
    // seeks it there.
    describe('a loop changed just after it went round', () => {
      type Mix = ReturnType<typeof useMixDecks>
      const changes: [string, 1 | 2, (deck: Mix['a']) => void][] = [
        ['left', 1, (deck) => deck.loop()],
        ['lengthened', 1, (deck) => deck.setLoopBeats(2)],
        ['shortened', 2, (deck) => deck.setLoopBeats(1)],
        [
          'replaced',
          1,
          (deck) => {
            deck.loop()
            deck.loop()
          },
        ],
      ]
      // How far apart the two decks' beats fall, in seconds as heard.
      const gap = (a: FakeVoice, b: FakeVoice) => {
        const d = b.currentTime / 0.4 - a.currentTime / 0.5
        return (d - Math.round(d)) * 0.5
      }
      for (const which of ['a', 'b'] as const)
        for (const [what, beats, change] of changes)
          it(`keeps the follower on the beat when ${which === 'a' ? "the master's" : "the follower's"} loop is ${what}`, async () => {
            const { hook, a, b, at } = await synced()
            b.currentTime = at(0)
            const looper = which === 'a' ? a : b
            act(() => hook.result.current[which].setLoopBeats(beats))
            act(() => hook.result.current[which].loop())
            const seeks = b.seeks
            const dt = 1 / 60
            const play = (sec: number) => {
              contexts[0].currentTime += sec
              a.run(sec)
              b.run(sec * b.playbackRate)
            }
            const rateOf = () => (which === 'a' ? 1 : b.playbackRate)
            for (let i = 0; i < 30; i++) {
              play(dt)
              frame()
            }
            while ((looper.loop?.end ?? 0) - looper.currentTime >= dt * rateOf()) {
              play(dt)
              frame()
            }
            const was = looper.currentTime
            play(((looper.loop?.end ?? 0) - looper.currentTime) / rateOf() + 0.005)
            expect(looper.currentTime).toBeLessThan(was)
            act(() => change(hook.result.current[which]))
            for (let i = 0; i < 30; i++) {
              play(dt)
              frame()
              expect(Math.abs(gap(a, b))).toBeLessThan(0.005)
            }
            expect(b.seeks).toBe(seeks)
          })
    })
  })

  it('leaves B alone without sync, and stops looking once a deck stops', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    act(() => hook.result.current.a.pause())
    frame()
    expect(rafQueue).toHaveLength(0)
    act(() => hook.result.current.a.play())
    // A gave the master up when it stopped, so it follows B now: with sync off on both, neither
    // is touched.
    act(() => hook.result.current.a.setSync(false))
    act(() => hook.result.current.b.setSync(false))
    a.currentTime = 20
    b.currentTime = 3
    frame()
    expect(a.currentTime).toBe(20)
    expect(b.currentTime).toBe(3)
    expect(rafQueue).toHaveLength(0)
  })

  // The crossfader keeps the power of the mix: two tracks both full in the middle summed
  // 6 dB over one and peaked at +3.9 dBFS in the app, clipped. Equal power holds the room's
  // level across the whole fade, and each end still silences the other deck.
  it('blends the two with an equal-power crossfader', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    const [a, b] = [strip(audioOf('ga')).xfade, strip(audioOf('gb')).xfade]
    expect(a.gain.value).toBeCloseTo(Math.SQRT1_2, 6)
    expect(b.gain.value).toBeCloseTo(Math.SQRT1_2, 6)
    for (const fade of [0.1, 0.3, 0.75, 0.9]) {
      act(() => hook.result.current.setFade(fade))
      expect(a.gain.value ** 2 + b.gain.value ** 2).toBeCloseTo(1, 6)
    }
    act(() => hook.result.current.setFade(0.75))
    expect(b.gain.value).toBeGreaterThan(a.gain.value)
    act(() => hook.result.current.setFade(0))
    expect(a.gain.value).toBeCloseTo(1, 6)
    expect(b.gain.value).toBeCloseTo(0, 6)
    act(() => hook.result.current.setFade(1))
    expect(a.gain.value).toBeCloseTo(0, 6)
    expect(b.gain.value).toBeCloseTo(1, 6)
  })

  // Key lock is each deck's own, as on a CDJ: off, that deck's key moves with its tempo and
  // the other's stays.
  it('lets a deck change key with its tempo when its key lock is off', async () => {
    const hook = await loaded()
    expect(audioOf('gb').preservesPitch).toBe(true)
    act(() => hook.result.current.b.setKeyLock(false))
    expect(audioOf('gb').preservesPitch).toBe(false)
    expect(audioOf('ga').preservesPitch).toBe(true)
    expect(hook.result.current.b.keyLock).toBe(false)
  })

  // A file that fails or ends takes only its own deck down; the other keeps the music going.
  it('stops only the deck whose file ends or fails', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    act(() => runOut(audioOf('gb')))
    expect(hook.result.current.b.playing).toBe(false)
    expect(hook.result.current.a.playing).toBe(true)
    expect(audioOf('ga').paused).toBe(false)
  })

  // A play the browser turns down after the DJ has pressed again must not stop the newer one.
  it('keeps a newer start playing when an older play is turned down', async () => {
    const hook = await loaded()
    const b = audioOf('gb')
    let refuse = () => {}
    b.play.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          refuse = () => reject(new Error('AbortError'))
        }),
    )
    act(() => hook.result.current.b.play())
    act(() => hook.result.current.b.pause())
    act(() => hook.result.current.b.play())
    await act(async () => refuse())
    expect(b.paused).toBe(false)
    expect(hook.result.current.b.playing).toBe(true)
  })

  // A start cancelled before its file opened again silences nothing and holds nothing.
  it('leaves the player alone when a start is cancelled before the file opens', async () => {
    const onStart = vi.fn()
    const hook = await loaded(ga, gb, onStart)
    const b = audioOf('gb')
    act(() => {
      stopAuditionsOf(gb.path as string)
    })
    act(() => hook.result.current.b.play())
    act(() => hook.result.current.b.pause())
    await act(async () => b.arrive())
    await act(async () => {})
    expect(onStart).not.toHaveBeenCalled()
    expect(b.play).not.toHaveBeenCalled()
  })

  // A conversion about to rewrite a file has to be able to let go of it; the deck picks the
  // file up again where it was when the DJ next plays it.
  it('lets go of a file a conversion needs and reopens it on the next play', async () => {
    const hook = await loaded()
    const b = audioOf('gb')
    act(() => hook.result.current.b.play())
    b.currentTime = 12
    act(() => {
      stopAuditionsOf(gb.path as string)
    })
    expect(b.paused).toBe(true)
    expect(b.dispose).toHaveBeenCalled()
    expect(hook.result.current.b.playing).toBe(false)
    act(() => hook.result.current.b.play())
    const reopened = audioOf('gb')
    expect(reopened).not.toBe(b)
    await act(async () => reopened.arrive())
    expect(reopened.currentTime).toBe(12)
    expect(reopened.paused).toBe(false)
  })
})

describe('useMixDecks: loading a deck', () => {
  // Vicent mixes as on djay: a track put on a deck waits there, stopped at its start, until
  // he presses that deck's Play. The deck already playing is what the room hears, so loading
  // the other one must not stop it, move it or change its tempo.
  it('loads B stopped while A plays on where it was, at its tempo', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    a.currentTime = 42
    const rate = a.playbackRate
    act(() => hook.result.current.loadB(cand))
    await waitFor(() => expect(hook.result.current.b.track?.contentId).toBe('cand'))
    await act(async () => audioOf('cand').arrive())
    await act(async () => {})
    expect(audioOf('cand').play).not.toHaveBeenCalled()
    expect(audioOf('cand').currentTime).toBe(0)
    expect(hook.result.current.b.playing).toBe(false)
    expect(a.paused).toBe(false)
    expect(a.currentTime).toBe(42)
    expect(a.playbackRate).toBe(rate)
    expect(hook.result.current.a.playing).toBe(true)
  })

  // The other way round B follows A's tempo with sync: a new track on A must not drag the
  // tempo of the B the room is hearing, so B takes the lead as a CDJ hands the master on.
  it('loads A stopped while B plays on where it was, at its tempo', async () => {
    const hook = await loaded()
    const b = audioOf('gb')
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    b.currentTime = 42
    const rate = b.playbackRate
    act(() => hook.result.current.loadA(cand))
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('cand'))
    await act(async () => audioOf('cand').arrive())
    await act(async () => {})
    expect(audioOf('cand').play).not.toHaveBeenCalled()
    expect(audioOf('cand').currentTime).toBe(0)
    expect(hook.result.current.a.playing).toBe(false)
    expect(b.paused).toBe(false)
    expect(b.currentTime).toBe(42)
    expect(b.playbackRate).toBeCloseTo(rate, 9)
    expect(hook.result.current.b.liveBpm).toBeCloseTo(120, 9)
    expect(hook.result.current.b.playing).toBe(true)
  })

  // The lead goes to the deck the room hears, as on a CDJ, and only when the track changes.
  it('hands the master to the deck playing when the master gets a new track', async () => {
    const hook = await loaded()
    act(() => hook.result.current.b.play())
    act(() => hook.result.current.loadA(ga))
    expect(hook.result.current.master).toBe('a')
    act(() => hook.result.current.loadA(cand))
    expect(hook.result.current.master).toBe('b')
  })

  // Vicent, 07/12: «cuando una pista A deja de sonar, debería B convertirse en master». The
  // room now hears only B, so B's tempo is the one to follow; a master left on the silent deck
  // would pull B back to it the next time anything retunes.
  it('hands the master to the deck still playing when the master stops', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    expect(hook.result.current.master).toBe('a')
    act(() => hook.result.current.a.pause())
    expect(hook.result.current.master).toBe('b')
  })

  it('hands the master on when the master track runs out', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    act(() => runOut(audioOf('ga')))
    expect(hook.result.current.master).toBe('b')
  })

  // With nothing else sounding there is no one to hand it to.
  it('keeps the master on a deck that stops alone', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    act(() => hook.result.current.a.pause())
    expect(hook.result.current.master).toBe('a')
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    expect(hook.result.current.master).toBe('a')
  })

  // The DJ who makes a stopped deck the master means it: checking its cue point with a held
  // CUE is not playing it, so letting go does not give the master away.
  it('keeps a master chosen by hand on a stopped deck through a CUE preview', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    act(() => hook.result.current.a.pause())
    expect(hook.result.current.master).toBe('b')
    act(() => hook.result.current.setMaster('a'))
    expect(hook.result.current.master).toBe('a')
    act(() => hook.result.current.a.cue())
    act(() => hook.result.current.a.cueRelease())
    expect(hook.result.current.master).toBe('a')
    expect(hook.result.current.b.playing).toBe(true)
  })

  // The deck that gave the master up follows the new one, so a trial after the hand-over
  // still has a deck following the other and the next track on it comes in at the room's tempo.
  it('leaves the deck that gave up the master following the new one', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    expect(hook.result.current.a.sync).toBe(false)
    act(() => hook.result.current.a.pause())
    expect(hook.result.current.master).toBe('b')
    expect(hook.result.current.a.sync).toBe(true)
  })

  // A deck held on CUE is being checked, not played: it is not what the room dances to.
  it('keeps the master when the other deck is only a held CUE preview', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    act(() => hook.result.current.b.cue())
    act(() => hook.result.current.a.pause())
    expect(hook.result.current.master).toBe('a')
    act(() => hook.result.current.b.cueRelease())
    expect(hook.result.current.master).toBe('a')
  })

  // The DJ who beatmatches by hand has sync off on both decks: the hand-over must not light
  // SYNC on the deck that stopped, or its next PLAY would jump to the other's beat and tempo.
  it('leaves sync off on the deck that gave up the master when nothing was synced', async () => {
    const hook = await loaded()
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    act(() => hook.result.current.a.pause())
    expect(hook.result.current.master).toBe('b')
    expect(hook.result.current.a.sync).toBe(false)
  })

  // After a hand-over the trial's next candidate lands on the master deck: the seed the room
  // hears takes the lead back, as on any load, so it does not jump to the newcomer's tempo.
  it('gives the master back to the seed playing when the trial swaps the candidate', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    act(() => hook.result.current.a.pause())
    expect(hook.result.current.master).toBe('b')
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    act(() => hook.result.current.tryMix(ga, cand))
    expect(hook.result.current.master).toBe('a')
  })

  it('hands the master on to a deck still starting', async () => {
    const hook = await loaded()
    act(() => {
      stopAuditionsOf(gb.path as string)
    })
    act(() => hook.result.current.b.play())
    act(() => hook.result.current.loadA(cand))
    expect(hook.result.current.master).toBe('b')
  })

  it('plays nothing when tracks are loaded on an empty pair', async () => {
    const onStart = vi.fn()
    const hook = await loaded(seed, cand, onStart)
    await act(async () => {})
    for (const el of created) expect(el.play).not.toHaveBeenCalled()
    expect(hook.result.current.a.playing).toBe(false)
    expect(hook.result.current.b.playing).toBe(false)
    expect(onStart).not.toHaveBeenCalled()
  })

  // A new track on a deck that is playing replaces what it played: it waits stopped too.
  it('loads a new track on a playing deck stopped at its start', async () => {
    const hook = await loaded(seed, cand)
    const first = audioOf('seed')
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    act(() => hook.result.current.loadA(track('next', 140)))
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('next'))
    await act(async () => audioOf('next').arrive())
    await act(async () => {})
    expect(first.paused).toBe(true)
    expect(audioOf('next').play).not.toHaveBeenCalled()
    expect(audioOf('next').currentTime).toBe(0)
    expect(hook.result.current.a.playing).toBe(false)
  })

  it('starts a loaded deck when the DJ presses its Play', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    act(() => hook.result.current.loadB(cand))
    await waitFor(() => expect(hook.result.current.b.track?.contentId).toBe('cand'))
    await act(async () => audioOf('cand').arrive())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    expect(audioOf('cand').paused).toBe(false)
    expect(audioOf('cand').currentTime).toBe(0)
  })
})

describe('useMixDecks: mix', () => {
  // The DJ wants to hear whether the two break well together: both play at once, B at the
  // editor track's tempo with its key kept, each from 16 bars before its drop, so the drops
  // land on the same beat.
  it("loads B in sync like the row's play did", async () => {
    await startMix()
    const [a, b] = [audioOf('seed'), audioOf('cand')]
    const runUp = (16 * 4 * 60) / 140
    expect(a.currentTime).toBeCloseTo(120 - runUp, 3)
    expect(b.playbackRate).toBeCloseTo(140 / 137, 6)
    expect(b.preservesPitch).toBe(true)
    expect(b.currentTime + runUp * b.playbackRate).toBeCloseTo(90, 3)
    expect(a.paused).toBe(false)
    expect(b.paused).toBe(false)
  })

  // The mix puts each deck at its run-up: a loop the deck was in would pull it straight back
  // from there, so the mix is heard from the loop's start instead of from the drop's run-up.
  it('leaves the loop of a deck it moves to the run-up', async () => {
    const bare = READS.seed
    READS.seed = { ...bare, grid: beats(500, 120) }
    onTestFinished(() => {
      READS.seed = bare
    })
    const hook = await startMix()
    const a = audioOf('seed')
    await act(async () => hook.result.current.a.seek(10_000))
    await act(async () => hook.result.current.a.loop())
    expect(hook.result.current.a.loopState.on).toBe(true)
    act(() => hook.result.current.a.pause())
    act(() => hook.result.current.tryMix(seed, cand))
    await waitFor(() => expect(a.currentTime).toBeGreaterThan(60))
    expect(hook.result.current.a.loopState.on).toBe(false)
    expect(a.setLoop).toHaveBeenLastCalledWith(null)
  })

  // A candidate swapped in while A plays comes in where it would have been: a loop B was in
  // would pull it back from there.
  it('leaves the loop of a candidate it brings in against a playing A', async () => {
    const bare = READS.cand
    READS.cand = { ...bare, grid: beats(500, 120) }
    onTestFinished(() => {
      READS.cand = bare
    })
    const hook = await startMix()
    await act(async () => hook.result.current.b.seek(5_000))
    await act(async () => hook.result.current.b.loop())
    expect(hook.result.current.b.loopState.on).toBe(true)
    act(() => hook.result.current.tryMix(seed, cand))
    await waitFor(() => expect(hook.result.current.b.loopState.on).toBe(false))
    expect(audioOf('cand').setLoop).toHaveBeenLastCalledWith(null)
  })

  // Two elements never start together, and a candidate that drifts off the beat sounds
  // like a bad mix the DJ would blame on the track.
  it('keeps B on the beat of the editor track while they play', async () => {
    await startMix()
    const [a, b] = [audioOf('seed'), audioOf('cand')]
    const startA = a.currentTime
    const startB = b.currentTime
    a.currentTime = startA + 10
    frame()
    expect(b.currentTime).toBeCloseTo(startB + 10 * b.playbackRate, 3)
  })

  // One thing sounds at a time in Surco: the player and any cue audition stop for the mix.
  it('silences the player and the auditions of both tracks as it starts', async () => {
    const onStart = vi.fn()
    const stopped: string[] = []
    const unhold = holdForAudition(seed.path as string, () => stopped.push('seed'))
    await startMix(cand, onStart)
    expect(onStart).toHaveBeenCalled()
    expect(stopped).toEqual(['seed'])
    unhold()
  })

  // Without a drop on both sides there is nothing to line up: B is heard alone from its
  // start rather than the button doing nothing.
  it('plays B alone from its start when a drop is missing', async () => {
    await startMix(track('bare', 137))
    expect(audioOf('bare').currentTime).toBe(0)
    expect(audioOf('bare').paused).toBe(false)
    expect(audioOf('seed').paused).toBe(true)
  })

  // The decks belong to the player, not to the editor: the DJ walks the list for the next
  // track to try while the two keep playing.
  it("keeps both decks playing when the editor's track changes", async () => {
    const onStart = () => {}
    const hook = renderHook(
      ({ editing }: { editing: DeckTrack }) => {
        void editing
        return useMixDecks(onStart)
      },
      { initialProps: { editing: seed }, wrapper },
    )
    act(() => {
      hook.result.current.tryMix(seed, cand)
    })
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => {
      for (const el of created) await el.arrive()
    })
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    hook.rerender({ editing: track('other', 140) })
    expect(hook.result.current.a.playing).toBe(true)
    expect(heardOnB(hook.result.current)).toBe('cand')
    expect(created.every((a) => !a.paused && a.dispose.mock.calls.length === 0)).toBe(true)
  })

  const runUp = (bars: number) => (bars * 4 * 60) / 140

  // Trying Matching's candidates one after another is the point: A keeps playing and the next
  // one comes in on the same beat, so the DJ compares them at the same moment.
  it('tries the next candidate without stopping A, still on its beat', async () => {
    const hook = await startMix()
    const a = audioOf('seed')
    const first = audioOf('cand')
    a.currentTime = 120 - runUp(4)
    act(() => hook.result.current.tryMix(seed, track('next', 140)))
    await waitFor(() => expect(created).toHaveLength(3))
    await act(async () => created[2].arrive())
    await waitFor(() => expect(heardOnB(hook.result.current)).toBe('next'))
    expect(a.paused).toBe(false)
    expect(a.currentTime).toBeCloseTo(120 - runUp(4), 3)
    expect(first.paused).toBe(true)
    expect(created[2].currentTime).toBeCloseTo(60 - runUp(4), 3)
  })

  // A is as free as B: the DJ puts any track on it to look for partners, and the one on B
  // stays where it was, so a pair that worked is not lost.
  it('loads any track on A and keeps B', async () => {
    const hook = await loaded()
    const [first, b] = [audioOf('ga'), audioOf('gb')]
    b.currentTime = 12
    act(() => hook.result.current.loadA(cand))
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('cand'))
    expect(window.api.cues.trackCues).toHaveBeenLastCalledWith('cand')
    expect(first.dispose).toHaveBeenCalled()
    expect(hook.result.current.b.track?.contentId).toBe('gb')
    expect(b.dispose).not.toHaveBeenCalled()
    expect(b.currentTime).toBe(12)
    expect(created).toHaveLength(3)
  })
})

describe('useMixDecks: the mixer', () => {
  // A DJM channel in the order the signal meets it: trim sets the level going in, the EQ
  // shapes it, the channel fader and the crossfader take it out to the speakers.
  it('routes each deck through trim, a three-band EQ, its fader and the crossfader', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    expect(contexts).toHaveLength(1)
    for (const el of [audioOf('ga'), audioOf('gb')]) {
      const chain = chainOf(el)
      expect(chain).toHaveLength(9)
      expect(chain.at(-1)).toBe(contexts[0].destination)
      const { low, mid, hi } = strip(el)
      expect([low.type, mid.type, hi.type]).toEqual(['lowshelf', 'peaking', 'highshelf'])
      expect(low.frequency.value).toBeLessThanOrEqual(150)
      expect(mid.frequency.value).toBe(1000)
      expect(hi.frequency.value).toBeGreaterThanOrEqual(8000)
    }
  })

  // Where two kicks land together the sum still passes full scale, and Chromium clips it
  // hard: the master goes through one limiter, as a DJM's master does. Chromium's compressor
  // adds its own makeup gain (0.6 of what its curve takes off at 0 dBFS), which put the real
  // ceiling over the threshold: a gain after it takes that back, so a quiet deck passes
  // untouched. A kick's attack gets about 2 dB past the curve in Chromium (measured), so the
  // curve keeps both decks with trim (+9 dB) and EQ (+6 dB) at full 2 dB under -1 dBFS.
  it('sums both decks into one limiter on the master that never reaches full scale', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    const [a, b] = [chainOf(audioOf('ga')), chainOf(audioOf('gb'))]
    const limiter = a.at(-3) as FakeCompressor
    const makeup = a.at(-2) as FakeGain
    expect(limiter).toBeInstanceOf(FakeCompressor)
    expect(makeup).toBeInstanceOf(FakeGain)
    expect(b.at(-3)).toBe(limiter)
    const { threshold, knee, ratio, attack, release } = limiter
    expect([knee.value, ratio.value, attack.value]).toEqual([0, 20, 0])
    expect(release.value).toBeGreaterThan(0)
    expect(release.value).toBeLessThanOrEqual(0.25)
    const chromeMakeupDb = 0.6 * -(threshold.value + -threshold.value / ratio.value)
    const outDb = (inDb: number) =>
      (inDb > threshold.value ? threshold.value + (inDb - threshold.value) / ratio.value : inDb) +
      chromeMakeupDb +
      dbOf(makeup.gain.value)
    expect(outDb(-12)).toBeCloseTo(-12, 6)
    const loudest = dbOf(2 * Math.SQRT1_2) + 9 + 6
    expect(outDb(loudest)).toBeLessThan(-3)
  })

  describe('the audio context at rest', () => {
    afterEach(() => {
      vi.useRealTimers()
    })
    const stoppedFor = async (ms: number) => {
      await act(async () => {
        vi.advanceTimersByTime(ms)
      })
    }
    const playB = async (hook: Awaited<ReturnType<typeof loaded>>) => {
      act(() => hook.result.current.b.play())
      await act(async () => {})
    }
    const stopB = async (hook: Awaited<ReturnType<typeof loaded>>) => {
      act(() => hook.result.current.b.pause())
      await act(async () => {})
    }
    const restAfterPlaying = async () => {
      const hook = await loaded()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      await playB(hook)
      expect(hook.result.current.b.playing).toBe(true)
      return hook
    }

    // A running context renders silence on its audio thread for as long as the decks sit
    // stopped, about 1 % of the renderer: the mix rests at 0 % only with it suspended.
    it('suspends the audio once no deck has played for a few seconds', async () => {
      const hook = await restAfterPlaying()
      act(() => hook.result.current.a.play())
      await act(async () => {})
      await stopB(hook)
      await stoppedFor(10_000)
      expect(contexts[0].suspend).not.toHaveBeenCalled()
      act(() => hook.result.current.a.pause())
      await act(async () => {})
      await stoppedFor(2_999)
      expect(contexts[0].suspend).not.toHaveBeenCalled()
      await stoppedFor(1)
      expect(contexts[0].suspend).toHaveBeenCalledTimes(1)
      await act(async () => contexts[0].finishSuspend())
      expect(contexts[0].state).toBe('suspended')
    })

    // The DJ stops a deck to cue it and starts it again at once: the context must still be
    // running, and nothing must suspend it under the deck afterwards.
    it('plays at once with sound when a deck stops and starts again', async () => {
      const hook = await restAfterPlaying()
      const b = audioOf('gb')
      await stopB(hook)
      act(() => hook.result.current.b.play())
      expect(b.play).toHaveBeenCalledTimes(2)
      await act(async () => {})
      await stoppedFor(10_000)
      expect(contexts[0].suspend).not.toHaveBeenCalled()
      expect(contexts[0].state).toBe('running')
      expect(b.startedWith).toEqual(['running', 'running'])
      expect(hook.result.current.b.playing).toBe(true)
    })

    // A suspend takes a moment to settle: a play landing in it must wait for the context to
    // run again, or the deck moves with no sound, its first kick lost.
    it('starts a deck only once the context runs again, also mid-suspend', async () => {
      const hook = await restAfterPlaying()
      const b = audioOf('gb')
      await stopB(hook)
      await stoppedFor(3_000)
      expect(contexts[0].suspend).toHaveBeenCalledTimes(1)
      act(() => hook.result.current.b.play())
      await act(async () => {})
      expect(b.play).toHaveBeenCalledTimes(1)
      await act(async () => contexts[0].finishSuspend())
      await act(async () => {})
      expect(contexts[0].resume).toHaveBeenCalled()
      expect(contexts[0].state).toBe('running')
      expect(b.startedWith).toEqual(['running', 'running'])
      expect(hook.result.current.b.playing).toBe(true)
    })

    it('starts a deck from a suspended context with sound', async () => {
      const hook = await restAfterPlaying()
      const b = audioOf('gb')
      await stopB(hook)
      await stoppedFor(3_000)
      await act(async () => contexts[0].finishSuspend())
      await playB(hook)
      expect(b.startedWith).toEqual(['running', 'running'])
      expect(hook.result.current.b.playing).toBe(true)
    })

    // Headphones on another device play through a second context, which would go on rendering
    // silence while the mixer rests, and stay asleep once a deck plays again.
    it('puts the headphones to rest with the mixer and wakes them with it', async () => {
      const hook = await restAfterPlaying()
      const bus = vi.mocked(createHeadphoneBus).mock.results.at(-1)?.value as HeadphoneBus
      await stopB(hook)
      await stoppedFor(3_000)
      await act(async () => contexts[0].finishSuspend())
      expect(bus.suspend).toHaveBeenCalledTimes(1)
      expect(bus.resume).not.toHaveBeenCalled()
      await playB(hook)
      expect(bus.resume).toHaveBeenCalledTimes(1)
    })

    // The headphones' own context starts asleep while the mixer reads suspended: chosen while
    // the mixer wakes, it must wake with it, or the room plays and the headphones stay silent.
    it('wakes headphones chosen while the mixer is waking', async () => {
      const hook = await restAfterPlaying()
      await stopB(hook)
      await stoppedFor(3_000)
      await act(async () => contexts[0].finishSuspend())
      await act(async () => {
        hook.result.current.b.play()
        setHeadphones({ kind: 'device', id: 'phones', label: 'Phones' })
      })
      const phones = contexts[1]
      expect(phones.suspend).toHaveBeenCalled()
      expect(phones.resume).toHaveBeenCalled()
      expect(contexts[0].state).toBe('running')
    })

    // And the other way round: chosen while the mixer goes to rest, they rest with it.
    it('puts to rest headphones chosen while the mixer goes to rest', async () => {
      const hook = await restAfterPlaying()
      await stopB(hook)
      await stoppedFor(3_000)
      expect(contexts[0].suspending).toBe(true)
      act(() => setHeadphones({ kind: 'device', id: 'phones', label: 'Phones' }))
      const phones = contexts[1]
      expect(phones.suspend).not.toHaveBeenCalled()
      await act(async () => contexts[0].finishSuspend())
      expect(phones.suspend).toHaveBeenCalled()
    })

    // Play pressed is the DJ about to hear the deck, even while its file is still opening
    // again: suspending then would only make it wait for the context to wake.
    it('keeps the audio awake from the press of Play, before the deck sounds', async () => {
      const hook = await restAfterPlaying()
      act(() => {
        stopAuditionsOf(gb.path as string)
      })
      await act(async () => {})
      act(() => hook.result.current.b.play())
      await stoppedFor(10_000)
      expect(contexts[0].suspend).not.toHaveBeenCalled()
    })

    const midSuspend = async () => {
      const hook = await restAfterPlaying()
      await stopB(hook)
      await stoppedFor(3_000)
      expect(contexts[0].suspending).toBe(true)
      return hook
    }
    const wakeUp = async () => {
      await act(async () => contexts[0].finishSuspend())
      await act(async () => {})
    }

    // Space starts both decks in one press: the second must wait for the same wake-up as the
    // first, not take the context for running while it is still on its way to sleep.
    it('starts both decks with sound when Space lands mid-suspend', async () => {
      const hook = await midSuspend()
      act(() => {
        hook.result.current.a.play()
        hook.result.current.b.play()
      })
      await wakeUp()
      expect(audioOf('ga').startedWith).toEqual(['running'])
      expect(audioOf('gb').startedWith).toEqual(['running', 'running'])
      expect(contexts[0].state).toBe('running')
    })

    it('starts the mix of «Probar la mezcla» with sound mid-suspend', async () => {
      const hook = await midSuspend()
      act(() => hook.result.current.tryMix(ga, gb))
      await wakeUp()
      expect(audioOf('ga').startedWith).toEqual(['running'])
      expect(audioOf('gb').startedWith).toEqual(['running', 'running'])
      expect(hook.result.current.a.playing).toBe(true)
      expect(hook.result.current.b.playing).toBe(true)
    })

    // A second press of the deck's ▶ while it wakes is the DJ changing their mind: it stops.
    it('takes a second press while a deck wakes as its pause', async () => {
      const hook = await midSuspend()
      act(() => hook.result.current.b.toggle())
      expect(hook.result.current.b.playing).toBe(true)
      act(() => hook.result.current.b.toggle())
      await wakeUp()
      expect(audioOf('gb').play).toHaveBeenCalledTimes(1)
      expect(hook.result.current.b.playing).toBe(false)
    })

    // A context that cannot wake leaves the deck stopped, not showing play with no sound.
    it('stops a deck whose context fails to wake', async () => {
      const hook = await midSuspend()
      await act(async () => contexts[0].finishSuspend())
      contexts[0].resume.mockImplementationOnce(() => Promise.reject(new Error('closed')))
      act(() => hook.result.current.b.play())
      await act(async () => {})
      expect(audioOf('gb').play).toHaveBeenCalledTimes(1)
      expect(hook.result.current.b.playing).toBe(false)
    })

    // A new track loaded over the only deck playing stops it without a Pause: the decks rest.
    it('suspends the audio once a load has stopped the last deck playing', async () => {
      const hook = await restAfterPlaying()
      act(() => hook.result.current.loadB(cand))
      await act(async () => {})
      await stoppedFor(3_000)
      expect(contexts[0].suspend).toHaveBeenCalledTimes(1)
    })

    // A Pause pressed while the context wakes is the DJ's last word: the deck stays stopped.
    it('leaves a deck stopped when it is paused while the context wakes', async () => {
      const hook = await restAfterPlaying()
      const b = audioOf('gb')
      await stopB(hook)
      await stoppedFor(3_000)
      act(() => hook.result.current.b.play())
      act(() => hook.result.current.b.pause())
      await act(async () => contexts[0].finishSuspend())
      await act(async () => {})
      expect(b.play).toHaveBeenCalledTimes(1)
      expect(hook.result.current.b.playing).toBe(false)
    })
  })

  // The knobs a DJ blends with: the centre leaves the track as it is, full left takes the
  // bass out so two kick drums never fight, full right lifts a band a little.
  it('turns the knobs into gains, flat in the middle', async () => {
    const hook = await loaded()
    const { a, b } = hook.result.current
    expect([a.trim, a.hi, a.mid, a.low, a.fader]).toEqual([0.5, 0.5, 0.5, 0.5, 1])
    act(() => b.setLow(0))
    act(() => b.setHi(1))
    act(() => b.setFader(0.5))
    act(() => hook.result.current.b.play())
    const channel = strip(audioOf('gb'))
    expect(channel.low.gain.value).toBeLessThanOrEqual(-26)
    expect(channel.hi.gain.value).toBe(6)
    expect(channel.mid.gain.value).toBe(0)
    expect(channel.trim.gain.value).toBe(1)
    expect(channel.fader.gain.value).toBe(0.5)
    act(() => hook.result.current.b.setTrim(1))
    act(() => hook.result.current.b.setMid(0.25))
    expect(dbOf(channel.trim.gain.value)).toBeGreaterThan(0)
    expect(channel.mid.gain.value).toBeLessThan(0)
    expect(hook.result.current.b.low).toBe(0)
    act(() => hook.result.current.a.play())
    expect(strip(audioOf('ga')).low.gain.value).toBe(0)
  })

  // The meter reads the channel as a DJM's does, after its fader and before the crossfader:
  // a fader pulled down shows on the meter, a crossfader thrown to the other side does not.
  // Each side is read on its own, so a track panned hard or a dead channel shows as it is. A peak
  // past full scale is passed on as it is: the meter's red is how the DJ sees the channel clip.
  it("reads each side's peak after the fader", async () => {
    const hook = await loaded()
    expect(hook.result.current.b.levels()).toEqual([0, 0])
    act(() => hook.result.current.b.play())
    const { fader, xfade } = strip(audioOf('gb'))
    expect(audioOf('gb').paused).toBe(false)
    // A mono file would light only the left bar if nothing spread it to both: a two-channel
    // gain read as speakers does, since the splitter itself only reads channels as they come.
    const spread = fader.out.find((node) => node instanceof FakeGain && node !== xfade) as FakeGain
    expect(spread).toMatchObject({
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
    })
    const split = spread.out.find((node) => node instanceof FakeSplitter)
    expect(split).toBeDefined()
    expect(xfade.out).not.toContain(split)
    const side = (output: number) =>
      split?.connect.mock.calls.find(([, out]) => out === output)?.[0] as FakeAnalyser
    const [left, right] = [side(0), side(1)]
    expect(left).toBeInstanceOf(FakeAnalyser)
    expect(right).toBeInstanceOf(FakeAnalyser)
    right.samples = [0.3, -0.1]
    const [l, r] = hook.result.current.b.levels()
    expect(l).toBeCloseTo(0.62, 6)
    expect(r).toBeCloseTo(0.3, 6)
    expect(hook.result.current.a.levels()).toEqual([0, 0])
    left.samples = [2, -0.5]
    expect(hook.result.current.b.levels()).toEqual([2, expect.closeTo(0.3, 6)])
    // Read every frame: one buffer per analyser, so a playing deck makes no garbage.
    expect(new Set(left.given).size).toBe(1)
    expect(new Set(right.given).size).toBe(1)
    act(() => hook.result.current.b.pause())
    expect(hook.result.current.b.levels()).toEqual([0, 0])
  })

  // A conversion's hold takes the file away from the deck: its channel goes quiet with it,
  // and comes back whole the next time the DJ plays it, decoded again.
  it('takes a released deck off the mixer and puts it back on the next play', async () => {
    const hook = await loaded()
    const b = audioOf('gb')
    act(() => hook.result.current.b.play())
    const before = strip(b)
    act(() => {
      stopAuditionsOf(gb.path as string)
    })
    expect(before.trim.disconnect).toHaveBeenCalled()
    expect(b.output.out).toHaveLength(0)
    act(() => hook.result.current.b.play())
    const reopened = audioOf('gb')
    await act(async () => reopened.arrive())
    expect(chainOf(reopened)).toHaveLength(9)
    expect(chainOf(reopened).at(-1)).toBe(contexts[0].destination)
  })

  // The voice fades out into its stop a lead ahead: its channel cut off the mixer at once cut the
  // waveform anyway, loading over a playing deck or leaving the player mid-play.
  describe('a deck let go of while it plays', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('keeps its channel on the mixer until its fade is heard', async () => {
      const hook = await loaded()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      act(() => hook.result.current.b.play())
      const b = audioOf('gb')
      const before = strip(b)
      b.silentAt = contexts[0].currentTime + 0.015
      act(() => hook.result.current.loadB(cand))
      expect(before.xfade.disconnect).not.toHaveBeenCalled()
      contexts[0].currentTime += 0.015
      await act(async () => vi.advanceTimersByTime(40))
      expect(before.xfade.disconnect).toHaveBeenCalled()
    })

    it('closes the mixer only once the fade of a deck playing when the player is left is heard', async () => {
      const hook = await loaded()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      act(() => hook.result.current.a.play())
      audioOf('ga').silentAt = contexts[0].currentTime + 0.015
      act(() => hook.result.current.eject())
      expect(contexts[0].close).not.toHaveBeenCalled()
      contexts[0].currentTime += 0.015
      await act(async () => vi.advanceTimersByTime(40))
      expect(contexts[0].close).toHaveBeenCalledOnce()
    })
  })

  it('disconnects a deck that closes', async () => {
    const hook = await loaded()
    act(() => hook.result.current.b.play())
    const before = strip(audioOf('gb'))
    act(() => hook.result.current.loadB(cand))
    expect(before.xfade.disconnect).toHaveBeenCalled()
  })
})

describe('useMixDecks: the headphones', () => {
  const busOf = () => vi.mocked(createHeadphoneBus).mock.results.at(-1)?.value as HeadphoneBus
  const makeupOf = () => vi.mocked(createHeadphoneBus).mock.calls.at(-1)?.[1] as unknown as FakeNode
  const tapOf = (which: 'a' | 'b') => busOf().input(which) as unknown as FakeGain
  const playing = async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    return hook
  }

  beforeEach(() => {
    vi.mocked(createHeadphoneBus).mockClear()
  })

  // «Ninguno» is how every DJ without a cue output plays: the mixer must sound exactly as it
  // did before there were headphones, with nothing hanging off the channels.
  it('leaves the graph as it was with no headphones chosen', async () => {
    const hook = await playing()
    expect(hook.result.current.headphones).toBe(false)
    for (const el of [audioOf('ga'), audioOf('gb')]) {
      const { hi, fader } = strip(el)
      expect(hi.out).toEqual([fader])
    }
    expect(makeupOf().out).toEqual([contexts[0].destination])
    expect(busOf().route).toHaveBeenLastCalledWith(null)
  })

  // As on a DJM, CUE takes the channel after its EQ and before its fader: the DJ hears the
  // next track with the fader down, shaped as it will reach the room.
  it('sends deck A to the headphones after its EQ once its CUE is on', async () => {
    setHeadphones({ kind: 'split' })
    const hook = await playing()
    expect(hook.result.current.headphones).toBe(true)
    const { hi, fader } = strip(audioOf('ga'))
    expect(hi.out).toEqual([fader, tapOf('a')])
    expect(hook.result.current.a.cueOn).toBe(false)
    expect(tapOf('a').gain.value).toBe(0)
    act(() => hook.result.current.a.setCueOn(true))
    expect(hook.result.current.a.cueOn).toBe(true)
    expect(hook.result.current.b.cueOn).toBe(false)
    expect(tapOf('a').gain.value).toBe(1)
    expect(tapOf('b').gain.value).toBe(0)
    act(() => hook.result.current.a.setCueOn(false))
    expect(tapOf('a').gain.value).toBe(0)
  })

  // Settings can change while the decks play: the channels already on the mixer follow.
  it('taps the playing channels when headphones are chosen and lets go of them for none', async () => {
    const hook = await playing()
    act(() => setHeadphones({ kind: 'split' }))
    expect(hook.result.current.headphones).toBe(true)
    expect(busOf().route).toHaveBeenLastCalledWith({ kind: 'split' })
    expect(strip(audioOf('ga')).hi.out).toContain(tapOf('a'))
    expect(strip(audioOf('gb')).hi.out).toContain(tapOf('b'))
    act(() => setHeadphones(null))
    expect(hook.result.current.headphones).toBe(false)
    expect(busOf().route).toHaveBeenLastCalledWith(null)
    for (const el of [audioOf('ga'), audioOf('gb')]) {
      const { hi, fader } = strip(el)
      expect(hi.out).toEqual([fader])
    }
  })

  // Settings are read again whenever they change: the same choice must not cut the headphones
  // to route them again.
  it('does not route the headphones again for the same choice', async () => {
    setHeadphones({ kind: 'device', id: 'phones', label: 'Phones' })
    await loaded()
    const routes = vi.mocked(busOf().route).mock.calls.length
    act(() => setHeadphones({ kind: 'device', id: 'phones', label: 'Phones' }))
    expect(busOf().route).toHaveBeenCalledTimes(routes)
  })

  it('starts with MIX centred and LEVEL at 0.75, and passes both to the headphones', async () => {
    const hook = await loaded()
    expect(hook.result.current.cueMix).toBe(0.5)
    expect(hook.result.current.phonesLevel).toBe(0.75)
    act(() => hook.result.current.setCueMix(0.2))
    act(() => hook.result.current.setPhonesLevel(0.4))
    expect(hook.result.current.cueMix).toBe(0.2)
    expect(hook.result.current.phonesLevel).toBe(0.4)
    expect(busOf().setMix).toHaveBeenLastCalledWith(0.2)
    expect(busOf().setLevel).toHaveBeenLastCalledWith(0.4)
  })

  // The mixer is made with the first track loaded: what the DJ set before reaches it then.
  it('gives a mixer made later the CUE, MIX and LEVEL already set', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => {
      hook.result.current.b.setCueOn(true)
      hook.result.current.setCueMix(0.3)
      hook.result.current.setPhonesLevel(0.6)
    })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(contexts).toHaveLength(1))
    expect(busOf().setCue).toHaveBeenCalledWith('b', true)
    expect(busOf().setMix).toHaveBeenLastCalledWith(0.3)
    expect(busOf().setLevel).toHaveBeenLastCalledWith(0.6)
  })

  // Channels 3 and 4 exist only on an interface with four outputs, which the room's output
  // may switch to after the mixer was made: the headphones are routed again once it lands.
  it('routes the headphones again when the room output changes device', async () => {
    setHeadphones({ kind: 'channels' })
    await loaded()
    const destination = contexts[0].destination
    expect(makeupOf().out).toEqual([destination])
    destination.maxChannelCount = 4
    act(() => {
      contexts[0].dispatchEvent(new Event('sinkchange'))
    })
    expect(busOf().route).toHaveBeenLastCalledWith({ kind: 'channels' })
    expect(makeupOf().out).not.toContain(destination)
    expect(destination.channelCount).toBe(4)
  })

  // Only channels 3 and 4 depend on the room's device: headphones on their own device or on a
  // split cable are not cut and rebuilt each time the room switches output.
  it('does not route headphones on a device or a split cable again when the room output changes', async () => {
    setHeadphones({ kind: 'device', id: 'phones', label: 'Phones' })
    await loaded()
    const routes = () => vi.mocked(busOf().route).mock.calls.length
    const before = routes()
    act(() => {
      contexts[0].dispatchEvent(new Event('sinkchange'))
    })
    expect(routes()).toBe(before)
    act(() => setHeadphones({ kind: 'split' }))
    const split = routes()
    act(() => {
      contexts[0].dispatchEvent(new Event('sinkchange'))
    })
    expect(routes()).toBe(split)
  })

  // Headphones on the room's own device would play the cue in the room: the mixer then sounds as
  // it does with none, and the headphones come back once either choice moves apart.
  it('routes no headphones while they share the room output, and again once they part', async () => {
    setHeadphones({ kind: 'device', id: 'phones', label: 'Phones' })
    const hook = await playing()
    expect(busOf().route).toHaveBeenLastCalledWith({
      kind: 'device',
      id: 'phones',
      label: 'Phones',
    })
    act(() => setAudioOutput('phones'))
    expect(busOf().route).toHaveBeenLastCalledWith(null)
    expect(hook.result.current.headphones).toBe(true)
    expect(strip(audioOf('ga')).hi.out).toEqual([strip(audioOf('ga')).fader])
    act(() => setAudioOutput('booth'))
    expect(busOf().route).toHaveBeenLastCalledWith({
      kind: 'device',
      id: 'phones',
      label: 'Phones',
    })
    expect(hook.result.current.headphones).toBe(true)
    expect(strip(audioOf('ga')).hi.out).toEqual([strip(audioOf('ga')).fader, tapOf('a')])
  })

  it('routes no headphones when they are moved onto the room output, and none are lost leaving it', async () => {
    setAudioOutput('booth')
    setHeadphones({ kind: 'split' })
    const hook = await playing()
    act(() => setHeadphones({ kind: 'device', id: 'booth', label: 'Booth' }))
    expect(busOf().route).toHaveBeenLastCalledWith(null)
    expect(hook.result.current.headphones).toBe(true)
    act(() => setHeadphones({ kind: 'device', id: 'phones', label: 'Phones' }))
    expect(busOf().route).toHaveBeenLastCalledWith({
      kind: 'device',
      id: 'phones',
      label: 'Phones',
    })
    expect(hook.result.current.headphones).toBe(true)
  })

  it('does not route the headphones again when the room output changes without touching them', async () => {
    setHeadphones({ kind: 'device', id: 'phones', label: 'Phones' })
    await loaded()
    const routes = vi.mocked(busOf().route).mock.calls.length
    act(() => setAudioOutput('booth'))
    expect(busOf().route).toHaveBeenCalledTimes(routes)
  })

  describe('on the device the room really plays on', () => {
    const SPEAKERS = { kind: 'audiooutput', deviceId: 'spk', groupId: 'g-spk', label: 'Speakers' }
    const DEFAULT = { kind: 'audiooutput', deviceId: 'default', groupId: 'g-spk', label: 'Default' }
    const CANS = { kind: 'audiooutput', deviceId: 'cans', groupId: 'g-cans', label: 'Cans' }
    let list: unknown[]
    let release: (value: unknown[]) => void = () => {}
    let media: EventTarget & { enumerateDevices: ReturnType<typeof vi.fn> }
    const headphonesOnSpeakers = { kind: 'device' as const, id: 'spk', label: 'Speakers' }
    const headphonesOnCans = { kind: 'device' as const, id: 'cans', label: 'Cans' }

    beforeEach(() => {
      list = [DEFAULT, SPEAKERS, CANS]
      media = Object.assign(new EventTarget(), {
        enumerateDevices: vi.fn(() => Promise.resolve(list)),
      })
      Object.defineProperty(navigator, 'mediaDevices', { value: media, configurable: true })
    })
    afterEach(() => {
      Reflect.deleteProperty(navigator, 'mediaDevices')
    })

    // Room on the system output and headphones on the device macOS has as its default: the room
    // plays on that very device, so the cue would be heard in it.
    it('stays silent for headphones on the default device while the room is the system output', async () => {
      setHeadphones(headphonesOnSpeakers)
      const hook = await playing()
      expect(busOf().route).toHaveBeenLastCalledWith(null)
      expect(hook.result.current.headphones).toBe(true)
    })

    it('stays silent for headphones on the default device while the room device is unplugged', async () => {
      setAudioOutput('gone')
      setHeadphones(headphonesOnSpeakers)
      const hook = await playing()
      expect(busOf().route).toHaveBeenLastCalledWith(null)
      expect(hook.result.current.headphones).toBe(true)
    })

    // Channels 3 and 4 depend on the device the system output points to, which moves when an
    // interface is plugged in or out while the room follows the system. A change that leaves the
    // capability as it was must not cut the room, as routing again disconnects it for a moment.
    it('does not route channels 3 and 4 again on a device change that leaves the output as it was', async () => {
      setHeadphones({ kind: 'channels' })
      await loaded()
      const routes = vi.mocked(busOf().route).mock.calls.length
      await act(async () => {
        media.dispatchEvent(new Event('devicechange'))
      })
      expect(busOf().route).toHaveBeenCalledTimes(routes)
    })

    it('routes channels 3 and 4 again on a device change that gave the output four channels', async () => {
      setHeadphones({ kind: 'channels' })
      await loaded()
      contexts[0].destination.maxChannelCount = 4
      await act(async () => {
        media.dispatchEvent(new Event('devicechange'))
      })
      expect(busOf().route).toHaveBeenLastCalledWith({ kind: 'channels' })
      expect(contexts[0].destination.channelCount).toBe(4)
    })

    it('does not route channels 3 and 4 again when the output switched but is as wide as before', async () => {
      setHeadphones({ kind: 'channels' })
      await loaded()
      const routes = vi.mocked(busOf().route).mock.calls.length
      act(() => {
        contexts[0].dispatchEvent(new Event('sinkchange'))
      })
      expect(busOf().route).toHaveBeenCalledTimes(routes)
    })

    // Four discrete channels on a device that has fewer may be refused or opened badly: the
    // destination is stereo whenever setSinkId is called, whatever made the switch, and the
    // channels are widened again once it settles, whether or not a sinkchange follows.
    describe('around a switch of the room output', () => {
      let widths: number[]
      let land: () => void = () => {}
      const open = async (rejects = false, hold = false) => {
        widths = []
        vi.stubGlobal(
          'AudioContext',
          class extends FakeContext {
            constructor() {
              super()
              this.destination.maxChannelCount = 4
              Object.assign(this, { sinkId: '' })
              this.setSinkId = vi.fn(async (id: string) => {
                widths.push(this.destination.channelCount)
                if (hold) await new Promise<void>((resolve) => (land = resolve))
                if (rejects) throw new Error('NotFoundError')
                Object.assign(this, { sinkId: id })
              })
            }
          },
        )
        setHeadphones({ kind: 'channels' })
        await loaded()
        if (!hold) await act(async () => {})
      }

      it('puts the output back to stereo before the switch and widens it once it landed, with no sinkchange', async () => {
        await open()
        expect(contexts[0].destination.channelCount).toBe(4)
        act(() => setAudioOutput('booth'))
        expect(widths).toEqual([2])
        expect(contexts[0].destination.channelCount).toBe(2)
        await act(async () => {})
        expect(contexts[0].destination.channelCount).toBe(4)
      })

      it('widens it again when the switch is refused', async () => {
        await open(true)
        widths.length = 0
        act(() => setAudioOutput('booth'))
        await act(async () => {})
        expect(widths[0]).toBe(2)
        expect(contexts[0].destination.channelCount).toBe(4)
      })

      it('puts it back to stereo before the switch a device change makes, where no choice changed', async () => {
        setAudioOutput('booth')
        await open()
        widths.length = 0
        await act(async () => {
          media.dispatchEvent(new Event('devicechange'))
        })
        await act(async () => {})
        expect(widths[0]).toBe(2)
        expect(contexts[0].destination.channelCount).toBe(4)
      })

      it('does not route again for a switch to the sink the context is already on', async () => {
        setAudioOutput('booth')
        await open()
        const routes = vi.mocked(busOf().route).mock.calls.length
        Object.assign(contexts[0], { sinkId: '' })
        await act(async () => {
          media.dispatchEvent(new Event('devicechange'))
        })
        await act(async () => {})
        expect(contexts[0].setSinkId).toHaveBeenLastCalledWith('')
        expect(busOf().route).toHaveBeenCalledTimes(routes)
        expect(contexts[0].destination.channelCount).toBe(4)
      })

      it("stays stereo while the mixer's first switch is on its way, and widens once it landed", async () => {
        setAudioOutput('booth')
        await open(false, true)
        expect(widths[0]).toBe(2)
        expect(contexts[0].destination.channelCount).toBe(2)
        await act(async () => land())
        expect(contexts[0].destination.channelCount).toBe(4)
      })
    })

    describe('whether the cue is live', () => {
      it('is for a split cable on another device and for none shared', async () => {
        setHeadphones({ kind: 'split' })
        const hook = await playing()
        expect(hook.result.current.cueLive).toBe(true)
      })

      it('is not with channels 3 and 4 on an output with fewer, and is with four', async () => {
        setHeadphones({ kind: 'channels' })
        const hook = await playing()
        expect(hook.result.current.cueLive).toBe(false)
        contexts[0].destination.maxChannelCount = 4
        act(() => {
          contexts[0].dispatchEvent(new Event('sinkchange'))
        })
        expect(hook.result.current.cueLive).toBe(true)
      })

      it('is not for headphones that share the room, though the column stays', async () => {
        setHeadphones(headphonesOnSpeakers)
        const hook = await playing()
        expect(hook.result.current.headphones).toBe(true)
        expect(hook.result.current.cueLive).toBe(false)
      })

      it('is not while the devices have not been listed, and is once they are', async () => {
        media.enumerateDevices.mockImplementation(
          () =>
            new Promise((resolve) => {
              release = resolve
            }),
        )
        setHeadphones(headphonesOnCans)
        const hook = await playing()
        expect(hook.result.current.cueLive).toBe(false)
        await act(async () => release(list))
        await waitFor(() => expect(hook.result.current.cueLive).toBe(true))
      })

      it('is not with no headphones chosen', async () => {
        const hook = await playing()
        expect(hook.result.current.cueLive).toBe(false)
      })
    })

    it('does not route channels 3 and 4 again on a device change when the room has its own device', async () => {
      setAudioOutput('spk')
      setHeadphones({ kind: 'channels' })
      await loaded()
      const routes = vi.mocked(busOf().route).mock.calls.length
      await act(async () => {
        media.dispatchEvent(new Event('devicechange'))
      })
      expect(busOf().route).toHaveBeenCalledTimes(routes)
    })

    it('plays the headphones on a device the room is not on', async () => {
      setHeadphones(headphonesOnCans)
      const hook = await playing()
      expect(busOf().route).toHaveBeenLastCalledWith(headphonesOnCans)
      expect(hook.result.current.headphones).toBe(true)
    })

    it('wakes the headphones when the default moves away from their device', async () => {
      setHeadphones(headphonesOnSpeakers)
      const hook = await playing()
      list = [{ ...DEFAULT, groupId: 'g-cans' }, SPEAKERS, CANS]
      await act(async () => {
        media.dispatchEvent(new Event('devicechange'))
      })
      expect(busOf().route).toHaveBeenLastCalledWith(headphonesOnSpeakers)
      expect(hook.result.current.headphones).toBe(true)
    })

    it('goes silent when the default moves onto the headphones device', async () => {
      setHeadphones(headphonesOnCans)
      const hook = await playing()
      list = [{ ...DEFAULT, groupId: 'g-cans' }, SPEAKERS, CANS]
      await act(async () => {
        media.dispatchEvent(new Event('devicechange'))
      })
      expect(busOf().route).toHaveBeenLastCalledWith(null)
      expect(hook.result.current.headphones).toBe(true)
    })

    // Loading never changes the mixer's width: a chosen device shows the headphones column from
    // the first frame, while the devices are still being listed and while they share the room.
    it('shows the headphones column on the first render while the devices are being listed', () => {
      media.enumerateDevices.mockImplementation(() => new Promise(() => {}))
      setHeadphones(headphonesOnCans)
      const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
      expect(hook.result.current.headphones).toBe(true)
    })

    // Until the devices are known the headphones may be on the room: silence, never a leak.
    it('stays silent while the devices have not been listed yet', async () => {
      media.enumerateDevices.mockImplementation(
        () =>
          new Promise((resolve) => {
            release = resolve
          }),
      )
      setHeadphones(headphonesOnCans)
      const hook = await playing()
      expect(busOf().route).toHaveBeenLastCalledWith(null)
      expect(hook.result.current.headphones).toBe(true)
      await act(async () => release(list))
      expect(busOf().route).toHaveBeenLastCalledWith(headphonesOnCans)
      expect(hook.result.current.headphones).toBe(true)
    })
  })

  // Moving the headphones to another output keeps each channel on the bus once, as it was.
  it('keeps each playing channel tapped once when the headphones move to another output', async () => {
    setHeadphones({ kind: 'split' })
    const hook = await playing()
    act(() => setHeadphones({ kind: 'device', id: 'phones', label: 'Phones' }))
    expect(hook.result.current.headphones).toBe(true)
    const { hi, fader } = strip(audioOf('ga'))
    expect(hi.out).toEqual([fader, tapOf('a')])
  })

  // Settings may land between the hook's first render and its subscription: the choice made
  // then is the one the mixer follows, and choosing none afterwards cuts nothing that was not
  // connected.
  it('follows a choice made before it subscribed', async () => {
    let first = true
    const hook = renderHook(
      () => {
        const mix = useMixDecks(() => {})
        if (first) {
          first = false
          setHeadphones({ kind: 'split' })
        }
        return mix
      },
      { wrapper },
    )
    expect(hook.result.current.headphones).toBe(true)
    act(() => {
      hook.result.current.loadA(ga)
      hook.result.current.loadB(gb)
    })
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => {
      for (const el of created) await el.arrive()
    })
    act(() => hook.result.current.a.play())
    expect(strip(audioOf('ga')).hi.out).toContain(tapOf('a'))
    act(() => setHeadphones(null))
    expect(strip(audioOf('ga')).hi.out).not.toContain(tapOf('a'))
  })

  it('cuts nothing that was not connected when the choice changes back before it subscribed', async () => {
    setHeadphones({ kind: 'split' })
    let first = true
    const hook = renderHook(
      () => {
        const mix = useMixDecks(() => {})
        if (first) {
          first = false
          setHeadphones(null)
        }
        return mix
      },
      { wrapper },
    )
    expect(hook.result.current.headphones).toBe(false)
    act(() => {
      hook.result.current.loadA(ga)
      hook.result.current.loadB(gb)
    })
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => {
      for (const el of created) await el.arrive()
    })
    act(() => hook.result.current.a.play())
    const { hi, fader } = strip(audioOf('ga'))
    expect(hi.out).toEqual([fader])
    act(() => setHeadphones({ kind: 'split' }))
    expect(hi.out).toEqual([fader, tapOf('a')])
    expect(() => act(() => setHeadphones(null))).not.toThrow()
    expect(hi.out).toEqual([fader])
  })

  // A deck that lets go of its track takes its channel off the mixer, CUE included: the old
  // track must not linger in the headphones.
  it('takes a closed deck with CUE on out of the headphones', async () => {
    setHeadphones({ kind: 'split' })
    const hook = await playing()
    act(() => hook.result.current.a.setCueOn(true))
    const { hi } = strip(audioOf('ga'))
    expect(hi.out).toContain(tapOf('a'))
    act(() => hook.result.current.loadA(cand))
    await waitFor(() => expect(hi.out).not.toContain(tapOf('a')))
  })

  // Leaving the player leaves the mixer as a fresh mount has it, the headphones' too.
  it('lets go of the headphones and puts CUE, MIX and LEVEL back when the player is left', async () => {
    const hook = await playing()
    const bus = busOf()
    act(() => {
      hook.result.current.a.setCueOn(true)
      hook.result.current.setCueMix(0.1)
      hook.result.current.setPhonesLevel(0.2)
    })
    act(() => hook.result.current.eject())
    expect(bus.dispose).toHaveBeenCalled()
    expect(hook.result.current.a.cueOn).toBe(false)
    expect(hook.result.current.cueMix).toBe(0.5)
    expect(hook.result.current.phonesLevel).toBe(0.75)
  })
})

describe('useMixDecks: tempo and sync', () => {
  // The pitch slider: the DJ sets a deck's tempo in %, within the range picked for it.
  it('plays a deck at the pitch the DJ sets, within its range', async () => {
    const hook = await loaded()
    const { a } = hook.result.current
    expect(a.range).toBe(10)
    act(() => a.setTempo(5))
    expect(audioOf('ga').playbackRate).toBeCloseTo(1.05, 6)
    expect(hook.result.current.a.liveBpm).toBeCloseTo(126, 6)
    expect(hook.result.current.a.pitch).toBeCloseTo(5, 6)
    act(() => hook.result.current.a.setRange(6))
    expect(hook.result.current.a.tempo).toBe(5)
    act(() => hook.result.current.a.setTempo(8))
    expect(hook.result.current.a.tempo).toBe(6)
    expect(audioOf('ga').playbackRate).toBeCloseTo(1.06, 6)
  })

  // MASTER carries the mix: moving its tempo moves the synced deck with it, so the two stay
  // on one tempo whatever the DJ does to the master.
  it('carries the synced deck with the master tempo', async () => {
    const hook = await loaded()
    expect(hook.result.current.master).toBe('a')
    expect(hook.result.current.b.sync).toBe(true)
    act(() => hook.result.current.a.setTempo(5))
    expect(audioOf('gb').playbackRate).toBeCloseTo((120 * 1.05) / 150, 6)
    expect(hook.result.current.b.liveBpm).toBeCloseTo(126, 6)
  })

  // As on rekordbox: touching a synced deck's own slider is the DJ taking it over, so sync
  // goes off and the slider's tempo is what plays.
  it('turns sync off when the DJ moves a synced deck tempo', async () => {
    const hook = await loaded()
    act(() => hook.result.current.b.setTempo(2))
    expect(hook.result.current.b.sync).toBe(false)
    expect(audioOf('gb').playbackRate).toBeCloseTo(1.02, 6)
  })

  // Turning sync off must not jump the tempo under the DJ's ears: the deck keeps playing at
  // the tempo it was synced to.
  it('keeps the synced tempo when sync goes off', async () => {
    const hook = await loaded()
    act(() => hook.result.current.b.setSync(false))
    expect(audioOf('gb').playbackRate).toBeCloseTo(0.8, 6)
    expect(hook.result.current.b.tempo).toBeCloseTo(-16, 6)
  })

  // The tempo settled can be further out than the slider reaches (a 120 BPM master under a 150
  // BPM deck is -20%, and the widest range is ±16): the range goes to the widest, the deck keeps
  // playing at it, the slider sits at its end, and nothing is heard until the DJ moves it.
  it('keeps the audible tempo when it lies beyond the widest range, with the slider at its end', async () => {
    const hook = await loaded()
    act(() => hook.result.current.b.setSync(false))
    expect(hook.result.current.b.range).toBe(16)
    expect(audioOf('gb').playbackRate).toBeCloseTo(0.8, 6)
    act(() => hook.result.current.b.setTempo(hook.result.current.b.tempo))
    expect(audioOf('gb').playbackRate).toBeCloseTo(0.84, 6)
  })

  // As rekordbox does: a tempo that fits a wider range than the deck's widens it to the
  // smallest that holds it, so the next touch of the slider starts where the sound is.
  it('widens the range to the smallest that holds the synced tempo when sync goes off', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.setTempo(8))
    act(() => hook.result.current.b.setSync(false))
    expect(hook.result.current.b.range).toBe(16)
    expect(hook.result.current.b.tempo).toBeCloseTo(-13.6, 6)
    act(() => hook.result.current.b.setTempo(hook.result.current.b.tempo))
    expect(audioOf('gb').playbackRate).toBeCloseTo((120 * 1.08) / 150, 6)
  })

  // A synced deck's slider rides the master's tempo it plays at: grabbed at the stale own
  // value it would jump the sound the moment the DJ touches it.
  it('shows the tempo a synced deck plays at, so a grab starts where the sound is', async () => {
    const hook = await loaded(ga, go)
    act(() => hook.result.current.a.setTempo(3))
    expect(hook.result.current.b.tempo).toBeCloseTo(3, 6)
    act(() => hook.result.current.b.setTempo(hook.result.current.b.tempo))
    expect(audioOf('go').playbackRate).toBeCloseTo(1.03, 6)
    expect(hook.result.current.b.sync).toBe(false)
  })

  // Either deck can be master: with B master, A synced follows B's tempo and is pulled back
  // to its beat, the same pinning the other way round.
  it('lets B be master and A follow it, tempo and beat', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.setMaster('b'))
    act(() => hook.result.current.a.setSync(true))
    expect(b.playbackRate).toBeCloseTo(0.8, 6)
    expect(a.playbackRate).toBeCloseTo(1, 6)
    act(() => hook.result.current.b.setTempo(0))
    expect(a.playbackRate).toBeCloseTo(1.25, 6)
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    b.currentTime = 10
    a.currentTime = 4
    act(() => hook.result.current.a.seek(4000))
    const startA = a.currentTime
    b.currentTime = 18
    a.currentTime = startA + 3
    frame()
    expect(a.currentTime).toBeCloseTo(startA + 8 * 1.25, 6)
  })

  // A jog bend: held, the deck runs a little fast or slow so the DJ can push it onto the
  // other's beat; sync must not undo the push, and what the push set is kept.
  it('bends a deck while the nudge is held and keeps the offset it leaves', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    a.currentTime = 10
    act(() => hook.result.current.b.seek(5000))
    const startB = b.currentTime
    act(() => hook.result.current.b.nudge(1, true))
    expect(b.playbackRate).toBeCloseTo(0.8 * 1.04, 6)
    a.currentTime = 11
    b.currentTime = startB + 0.9
    frame()
    expect(b.currentTime).toBeCloseTo(startB + 0.9, 6)
    act(() => hook.result.current.b.nudge(1, false))
    expect(b.playbackRate).toBeCloseTo(0.8, 6)
    a.currentTime = 21
    b.currentTime = startB + 0.9 + 7
    frame()
    expect(b.currentTime).toBeCloseTo(startB + 0.9 + 8, 6)
  })
})

describe('useMixDecks: the same track on both decks', () => {
  // A DJ doubles a track to loop or echo it on the other deck: starting the second must not stop
  // the first, though the audition holds that stop a file for a conversion are keyed by its path.
  it('plays the same file on both decks at once', async () => {
    const hook = await loaded(ga, ga)
    const [first, second] = created
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    expect(hook.result.current.a.playing).toBe(true)
    expect(first.paused).toBe(false)
    expect(second.paused).toBe(false)
  })

  // The hold is still there for the conversion that needs the file: it stops both decks.
  it('lets go of both decks when a conversion stops the file', async () => {
    const hook = await loaded(ga, ga)
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    act(() => {
      stopAuditionsOf(ga.path ?? '')
    })
    expect(hook.result.current.a.playing).toBe(false)
    expect(hook.result.current.b.playing).toBe(false)
  })
})

describe('useMixDecks: a file that cannot be opened', () => {
  // The deck letting go of a file it could not read is said out loud: silence there reads as a
  // broken Play button.
  it('reports a deck whose file fails to open', async () => {
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].fail())
    expect(onMissing).toHaveBeenCalledOnce()
    expect(onMissing).toHaveBeenCalledWith(ga)
  })

  // Matching moves on to the next candidate when one is missing, while the seed still decodes. The
  // try for the missing one was still waiting on the seed: once it was ready, the deck already
  // replaced was decoded again, reported missing a second time and marked B ready under the new
  // candidate, which had nothing to play yet.
  it('lets a candidate replaced after it went missing rest once the seed it waited on is ready', async () => {
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.tryMix(seed, cand))
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => audioOf('cand').fail())
    expect(onMissing).toHaveBeenCalledOnce()
    const next = track('next', 137)
    act(() => hook.result.current.tryMix(seed, next))
    await waitFor(() => expect(created).toHaveLength(3))

    await act(async () => audioOf('seed').arrive())

    expect(created.filter((v) => v.path.includes('cand.wav'))).toHaveLength(1)
    expect(onMissing).toHaveBeenCalledOnce()
    expect(hook.result.current.b.track?.contentId).toBe('next')
    expect(hook.result.current.b.ready).toBe(false)
  })

  // A save landing over the track lets go of the decode in main: the deck holds nothing of the
  // file and decodes it again on PLAY, as a deck the DJ's own save let go of does. Nothing is
  // missing.
  it('decodes again on PLAY a track whose decode main let go of, reporting no file missing', async () => {
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))

    await act(async () => created[0].fail(new DecodeLetGo('let go of for a write')))

    expect(onMissing).not.toHaveBeenCalled()
    expect(window.api.logError).not.toHaveBeenCalled()
    expect(hook.result.current.a.ready).toBe(true)
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => created[1].arrive())
    await waitFor(() => expect(created[1].paused).toBe(false))
  })

  // A conversion asking for the file lets go on purpose, and the element's own empty-source error
  // that follows is not a missing file.
  it('does not report a deck that let go of its file on purpose', async () => {
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].arrive())
    act(() => {
      stopAuditionsOf(ga.path ?? '')
    })
    await act(async () => created[0].fail())
    expect(onMissing).not.toHaveBeenCalled()
  })
})

describe('useMixDecks: beat sync', () => {
  // SYNC on a CDJ or in djay brings a deck onto the other's beat as well as its tempo: a
  // deck started with sync on under a playing master lands on the master's place in the beat,
  // so the DJ never has to push it into time by hand.
  it('starts a synced deck on the beat of the master that is playing', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    a.currentTime = 10.2
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    expect(b.currentTime).toBeCloseTo(0.16, 6)
  })

  // The cue point of the deck is where it goes back to, not where sync happened to start it.
  it('keeps the cue point when sync moves the start', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    a.currentTime = 10.2
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    act(() => hook.result.current.b.cue())
    expect(b.currentTime).toBe(0)
  })

  // A half-time track plays at its own speed under the master (see tempoRate), and its beat is
  // every other beat of the master's: the fraction of a beat means nothing across the two, so
  // the deck starts where it is.
  it('does not move a half-time deck to the master beat', async () => {
    const hook = await loaded(gb, gh)
    const [a, b] = [audioOf('gb'), audioOf('gh')]
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    a.currentTime = 10.2
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    expect(b.playbackRate).toBeCloseTo(1, 6)
    expect(b.currentTime).toBe(0)
  })

  it('starts a deck with sync off where it is', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    a.currentTime = 10.2
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    expect(b.currentTime).toBe(0)
  })

  it('starts a synced deck where it is when the master is stopped', async () => {
    const hook = await loaded()
    const b = audioOf('gb')
    act(() => hook.result.current.b.seek(4800))
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    expect(b.currentTime).toBe(4.8)
  })

  // Pressing SYNC on a deck that plays off the beat pulls it onto the beat, by the shortest way.
  it('puts a playing deck on the master beat when sync is pressed', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    a.currentTime = 10.2
    b.currentTime = 5
    act(() => hook.result.current.b.setSync(true))
    expect(b.currentTime).toBeCloseTo(4.96, 6)
  })
})

describe('useMixDecks: beat jump and loop', () => {
  // A beat jump moves the deck whole beats, so it lands on the same place in the bar and
  // the mix stays in phase.
  it('jumps the deck by beats along its grid', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    expect(hook.result.current.a.beatJump).toBe(16)
    act(() => hook.result.current.a.seek(10_000))
    act(() => hook.result.current.a.jump(16))
    expect(a.currentTime).toBeCloseTo(18, 6)
    act(() => hook.result.current.a.setBeatJump(4))
    expect(hook.result.current.a.beatJump).toBe(4)
    act(() => hook.result.current.a.jump(-4))
    expect(a.currentTime).toBeCloseTo(16, 6)
  })

  // An auto loop holds the bars the DJ is on while they bring the other track in: it starts
  // on the beat and goes round without leaving the grid.
  it('loops the beats from the current beat and goes round on the grid', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.play())
    a.currentTime = 10.1
    act(() => hook.result.current.a.loop())
    expect(hook.result.current.a.loopState).toEqual({
      on: true,
      beats: 8,
      startMs: 10_000,
      endMs: 14_000,
    })
    a.currentTime = 13.9
    frame()
    expect(a.currentTime).toBeCloseTo(13.9, 6)
    a.currentTime = 14.01
    frame()
    expect(a.currentTime).toBeCloseTo(10.01, 6)
    act(() => hook.result.current.a.setLoopBeats(4))
    a.currentTime = 12.02
    frame()
    expect(a.currentTime).toBeCloseTo(10.02, 6)
    act(() => hook.result.current.a.loop())
    expect(hook.result.current.a.loopState.on).toBe(false)
    a.currentTime = 14.5
    frame()
    expect(a.currentTime).toBeCloseTo(14.5, 6)
  })

  // The voice goes round on the sample, so it is handed the loop in its own seconds: with the
  // deck's lead left in, the loop would sound that far off the beats it was set on.
  it('hands the loop to the voice in its seconds, the lead taken off, and takes it back', async () => {
    leads.ga = 40
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.play())
    a.currentTime = 10.06
    act(() => hook.result.current.a.loop())
    expect(a.setLoop).toHaveBeenLastCalledWith({ start: 9.96, end: 13.96 })
    act(() => hook.result.current.a.setLoopBeats(4))
    expect(a.setLoop).toHaveBeenLastCalledWith({ start: 9.96, end: 11.96 })
    act(() => hook.result.current.a.loop())
    expect(a.setLoop).toHaveBeenLastCalledWith(null)
  })

  // A loop pressed on a deck still loading, or kept while a conversion made the deck let go of
  // its file, is the DJ's: the voice that arrives goes round it as the old one did.
  it('puts the loop on a voice that arrives after it, and on one built again', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = audioOf('ga')
    act(() => hook.result.current.a.loop())
    await act(async () => a.arrive())
    expect(a.loop).toEqual({ start: 0, end: 4 })
    expect(hook.result.current.a.loopState.on).toBe(true)
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(a.paused).toBe(false))
    a.run(1)
    act(() => {
      stopAuditionsOf(ga.path as string)
    })
    act(() => hook.result.current.a.play())
    const reopened = audioOf('ga')
    expect(reopened).not.toBe(a)
    await act(async () => reopened.arrive())
    await waitFor(() => expect(reopened.paused).toBe(false))
    expect(reopened.loop).toEqual({ start: 0, end: 4 })
    reopened.run(3.5)
    expect(reopened.currentTime).toBeCloseTo(0.5, 6)
  })

  // A loop set on a stopped deck is the DJ preparing it: PLAY goes round it.
  it('goes round a loop set while the deck was stopped once it plays', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.seek(10_000))
    act(() => hook.result.current.a.loop())
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(a.paused).toBe(false))
    expect(a.loop).toEqual({ start: 10, end: 14 })
    a.run(4.5)
    expect(a.currentTime).toBeCloseTo(10.5, 6)
  })

  // The lead can put a loop's first beat before the voice's first sample, or its out past the
  // voice's last: the loop is kept to the sound the voice holds, as the old jump back never
  // went before the file's start and the loop's out is kept inside the track.
  it('keeps a loop inside the voice when the lead puts its bounds outside it', async () => {
    leads.ga = 200
    leads.go = -200
    const hook = await loaded(ga, go)
    const [a, b] = [audioOf('ga'), audioOf('go')]
    act(() => hook.result.current.a.loop())
    expect(a.setLoop).toHaveBeenLastCalledWith({ start: 0, end: 3.8 })
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.b.seek(298_000))
    act(() => hook.result.current.b.loop())
    expect(b.setLoop).toHaveBeenLastCalledWith({ start: 298.2, end: 300 })
  })

  // Pressed in the track's last moment, a loop the lead pushes past the voice's end would hold
  // nothing at all, and a voice going round nothing reads no place: no loop is set.
  it('sets no loop the voice would have nothing of', async () => {
    leads.go = -200
    const hook = await loaded(ga, go)
    const b = audioOf('go')
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.b.seek(299_800))
    act(() => hook.result.current.b.loop())
    expect(b.setLoop).not.toHaveBeenCalled()
    expect(hook.result.current.b.loopState.on).toBe(false)
  })

  // Calling a cue somewhere else ends the loop: the DJ is moving on, not to be dragged back.
  it('leaves the loop when the deck is sent outside it', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.play())
    a.currentTime = 10
    act(() => hook.result.current.a.loop())
    act(() => hook.result.current.a.seek(60_000))
    expect(hook.result.current.a.loopState.on).toBe(false)
    expect(a.setLoop).toHaveBeenLastCalledWith(null)
    a.currentTime = 61
    frame()
    expect(a.currentTime).toBe(61)
  })

  // A jump the track cannot take (past its last beat) does nothing, where seeking beyond the end
  // would stop the deck under the room's ears.
  it('does not jump past the end of the track', async () => {
    const hook = await loaded(go, gb)
    const a = audioOf('go')
    act(() => hook.result.current.a.seek(296_000))
    act(() => hook.result.current.a.jump(16))
    expect(a.currentTime).toBeCloseTo(296, 6)
  })

  // The voice has no sound past the track's end: a loop whose out lies beyond it would go round
  // on the voice's clock after its sound ran out, so it is cut to the last stretch the track has.
  it('keeps a loop set near the end of the track inside the track', async () => {
    const hook = await loaded(go, gb)
    const a = audioOf('go')
    act(() => hook.result.current.a.play())
    a.currentTime = 298
    act(() => hook.result.current.a.loop())
    expect(a.loop).toEqual({ start: 298, end: 300 })
    a.run(2.01)
    expect(a.currentTime).toBeCloseTo(298.01, 6)
  })

  // CUE ends the loop when its point lies outside, as seeking there does: a deck cued past the
  // loop would be pulled straight back into it on PLAY.
  it('leaves the loop when CUE takes the deck outside it', async () => {
    const hook = await loaded()
    const a = audioOf('ga')
    act(() => hook.result.current.a.seek(60_000))
    act(() => hook.result.current.a.play())
    a.currentTime = 10
    act(() => hook.result.current.a.loop())
    act(() => hook.result.current.a.cue())
    expect(hook.result.current.a.loopState.on).toBe(false)
    expect(a.setLoop).toHaveBeenLastCalledWith(null)
  })

  // PLAY on a deck that follows puts it on the master's beat, which can be a hair before the
  // loop it sits at the start of: the loop would pull it back from there.
  it('leaves the loop when aligning to the master takes the deck out of it', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    await act(async () => hook.result.current.b.seek(4000))
    await act(async () => hook.result.current.b.loop())
    expect(hook.result.current.b.loopState.on).toBe(true)
    act(() => hook.result.current.a.play())
    a.currentTime = 10.4
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(b.paused).toBe(false))
    expect(b.currentTime).toBeLessThan(4)
    expect(hook.result.current.b.loopState.on).toBe(false)
    expect(b.setLoop).toHaveBeenLastCalledWith(null)
  })

  // A synced deck that loops is moved back by whole beats on purpose: sync must keep it
  // there, not pull it forward to where it would have been.
  it('keeps a synced deck in its loop', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    a.currentTime = 10
    act(() => hook.result.current.b.seek(4000))
    act(() => hook.result.current.b.loop())
    expect(b.loop).toEqual({ start: 4, end: 7.2 })
    const seeks = b.seeks
    const play = (sec: number) => {
      contexts[0].currentTime += sec
      a.run(sec)
      b.run(sec * b.playbackRate)
      frame()
    }
    play(2.6)
    expect(b.currentTime).toBeCloseTo(6.08, 6)
    play(1.5)
    expect(b.currentTime).toBeCloseTo(4.08, 6)
    play(4)
    expect(b.currentTime).toBeCloseTo(4.08, 6)
    play(0.1)
    expect(b.currentTime).toBeCloseTo(4.16, 6)
    expect(b.seeks).toBe(seeks)
  })
})

describe('useMixDecks: lining up the drops', () => {
  // How late B's next drop lands after A's, in ms as heard, and the bars to A's: plain
  // arithmetic from the decks as they stand, on the test grid of one beat every 500 ms.
  const meeting = (hook: { result: { current: ReturnType<typeof useMixDecks> } }) => {
    const { a, b } = hook.result.current
    const next = (deck: typeof a) => deck.drops.find((d) => d > deck.position())
    const [dropA, dropB] = [next(a), next(b)]
    if (dropA === undefined || dropB === undefined) return null
    const heard = (deck: typeof a, drop: number) =>
      (drop - deck.position()) / (1 + deck.pitch / 100)
    const lateMs = heard(b, dropB) - heard(a, dropA)
    return {
      together: Math.abs(lateMs) <= 500,
      bars: Math.ceil((dropA - a.position()) / 2000 - 1e-6),
    }
  }

  // Both tracks breaking on the same beat is what the DJ is trying: one press moves the
  // deck that follows so its next drop lands on the master's, at the tempos they play at.
  it('moves the deck that follows so both next drops land together, stopped', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    a.currentTime = 10
    act(() => hook.result.current.alignDrops())
    expect(a.currentTime).toBe(10)
    expect(b.currentTime).toBeCloseTo(4, 6)
    expect(meeting(hook)).toEqual({ together: true, bars: 10 })
    expect(b.paused).toBe(true)
  })

  // A playing B that already sits where the alignment would put it is left alone: seeking it
  // by a hair would be heard as a stutter for nothing.
  it('does not move a deck already within a hair of where its drop would land', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    a.currentTime = 10
    act(() => hook.result.current.alignDrops())
    expect(b.currentTime).toBeCloseTo(4, 6)
    b.currentTime = 4.004
    act(() => hook.result.current.alignDrops())
    expect(b.currentTime).toBe(4.004)
    b.currentTime = 4.5
    act(() => hook.result.current.alignDrops())
    expect(b.currentTime).toBeCloseTo(4, 6)
  })

  // With B as the master the lead is B's: A is the deck moved.
  it('moves A when B leads the tempo', async () => {
    const hook = await loaded()
    act(() => hook.result.current.setMaster('b'))
    act(() => hook.result.current.b.setTempo(0))
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    b.currentTime = 2
    act(() => hook.result.current.alignDrops())
    expect(b.currentTime).toBe(2)
    expect(a.currentTime).toBeCloseTo(12, 6)
    expect(meeting(hook)).toMatchObject({ together: true })
  })

  // Aligning mid-mix must not stop the music: the moved deck carries on from its new place.
  it('keeps a playing deck playing from where it lands', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    a.currentTime = 10
    act(() => hook.result.current.alignDrops())
    expect(b.currentTime).toBeCloseTo(4, 6)
    expect(b.paused).toBe(false)
    expect(hook.result.current.b.playing).toBe(true)
  })

  // Quantize keeps the moved deck on the master's beat, as a seek does: half a beat into A's
  // bar, B lands half a beat into its own.
  it("lands on the master's beat phase with quantize on, exactly with it off", async () => {
    const hook = await loaded()
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.b.setTempo(0))
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    a.currentTime = 10.1
    act(() => hook.result.current.alignDrops())
    expect(b.currentTime).toBeCloseTo(0.08, 6)
    expect(meeting(hook)).toMatchObject({ together: true })
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.alignDrops())
    expect(b.currentTime).toBeCloseTo(0.1, 6)
  })

  // The DJ has the other deck near the part they want to bring in: of its drops, the one
  // taken is the nearest to where it sits, so the press is a nudge and not a trip back to
  // the intro.
  it("takes the other deck's drop nearest to where it sits", async () => {
    const hook = await loaded(ga, gm)
    const [a, b] = [audioOf('ga'), audioOf('gm')]
    a.currentTime = 50
    b.currentTime = 50
    act(() => hook.result.current.alignDrops())
    expect(a.currentTime).toBe(50)
    expect(b.currentTime).toBeCloseTo(52, 6)
  })

  // The drop the master sits on right now is the one the DJ means, even a beat past it: the
  // other deck goes where its own drop would be heard as long ago.
  it("lines up on the master's drop nearest to its playhead, behind it too", async () => {
    const hook = await loaded(ga, gm)
    const [a, b] = [audioOf('ga'), audioOf('gm')]
    a.currentTime = 31
    b.currentTime = 50
    act(() => hook.result.current.alignDrops())
    expect(a.currentTime).toBe(31)
    expect(b.currentTime).toBeCloseTo(40.8, 6)
  })

  // With the master's drop one the other deck cannot reach from its start, there is nothing
  // to line up: both decks stay where the DJ put them.
  it('leaves both decks alone when the drops cannot meet', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    b.currentTime = 3
    a.currentTime = 0
    act(() => hook.result.current.alignDrops())
    expect(a.currentTime).toBe(0)
    expect(b.currentTime).toBe(3)
  })
})

describe("useMixDecks: Surco's grid", () => {
  const ua = track('ua', 0)
  const ub = track('ub', 0)
  const onEngine: DeckTrack = { ...track('engine:7', 0), program: 'engine' }

  async function shown(hook: { result: { current: MixDecks } }, id: string) {
    await waitFor(() => expect(audioOf(id)).toBeDefined())
    await act(async () => audioOf(id).arrive())
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe(id))
  }

  // A DJ loads a track they have just bought: the deck sounds at once, as with any other, and
  // Surco's measure only adds the grid when it is ready.
  it('plays a track rekordbox has not analysed before Surco has measured its grid', async () => {
    measuring('ua')
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ua))
    await shown(hook, 'ua')
    expect(hook.result.current.a.measuring).toBe(true)
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    expect(hook.result.current.a.grid).toEqual([])
    expect(hook.result.current.a.provisional).toBe(false)
  })

  // The deck runs on Surco's grid and its tempo, and says so, so the view can mark that the
  // grid is not rekordbox's.
  it("takes Surco's grid once measured and says it is provisional", async () => {
    const measure = measuring('ua')
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ua))
    await shown(hook, 'ua')
    await act(async () => measure.land(surcoMeasured()))
    const { a } = hook.result.current
    expect(a.grid).toHaveLength(700)
    expect(a.grid[1].ms).toBe(400)
    expect(a.bpm).toBe(150)
    expect(a.provisional).toBe(true)
    expect(a.measuring).toBe(false)
  })

  // A loop or a jump of 16 counts from the bar's first beat: the bars come from where the bass
  // changes, not from whatever beat the measure began on.
  it("numbers the bars of Surco's grid", async () => {
    measures.ua = Promise.resolve(surcoMeasured())
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ua))
    await waitFor(() => expect(hook.result.current.a.provisional).toBe(true))
    const { grid } = hook.result.current.a
    expect(grid[41].beat).toBe(1)
    expect(grid[40].beat).toBe(4)
    expect(grid[45].beat).toBe(1)
  })

  // With no bass to read the bar cannot be placed, but the deck still counts in bars: a beat 0
  // would leave its beat meter blank and a jump of a bar nothing to stand on.
  it('counts the bars from the first beat when Surco has no bass to read', async () => {
    measures.ua = Promise.resolve({ ...surcoMeasured(), words: null })
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ua))
    await waitFor(() => expect(hook.result.current.a.provisional).toBe(true))
    const { grid } = hook.result.current.a
    expect(grid.slice(0, 5).map((b) => b.beat)).toEqual([1, 2, 3, 4, 1])
  })

  // The cue editor measures the same track when it is open there: one measure of the file
  // serves both, and the deck keeps the grid it took even when the editor reads it again.
  it('shares the measure with the cue editor and keeps its grid when the editor reads again', async () => {
    const measure = measuring('ua')
    void client.fetchQuery(surcoGridQuery('ua'))
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ua))
    await shown(hook, 'ua')
    await act(async () => measure.land(surcoMeasured()))
    expect(hook.result.current.a.provisional).toBe(true)
    expect(window.api.cues.surcoGrid).toHaveBeenCalledTimes(1)
    measures.ua = Promise.resolve({ ...surcoMeasured(), bpm: 128 })
    await act(async () => {
      await client.refetchQueries({ queryKey: surcoGridQuery('ua').queryKey })
    })
    expect(hook.result.current.a.bpm).toBe(150)
  })

  // Measuring takes seconds: by then the DJ may have left the player or put another track on
  // the deck, and the old track's grid must not land on it.
  it('drops a grid that arrives after the deck was ejected or loaded again', async () => {
    const first = measuring('ua')
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ua))
    await shown(hook, 'ua')
    act(() => hook.result.current.eject())
    await act(async () => first.land(surcoMeasured()))
    expect(hook.result.current.a.track).toBeNull()
    expect(hook.result.current.a.grid).toEqual([])

    const second = measuring('ub')
    act(() => hook.result.current.loadA(ub))
    await shown(hook, 'ub')
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('ga'))
    await act(async () => second.land(surcoMeasured()))
    expect(hook.result.current.a.track?.contentId).toBe('ga')
    expect(hook.result.current.a.grid[1].ms).toBe(500)
    expect(hook.result.current.a.provisional).toBe(false)
  })

  // A grid moving under a deck that plays would throw its loop, its sync and its cue points
  // off: the deck keeps the grid it loaded with until the DJ loads it again.
  it('keeps the grid it loaded with when rekordbox analyses the track meanwhile', async () => {
    measures.ua = Promise.resolve(surcoMeasured())
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ua))
    await waitFor(() => expect(hook.result.current.a.provisional).toBe(true))
    const unanalysed = READS.ua
    READS.ua = { ...READS.ga, analysed: true }
    onTestFinished(() => {
      READS.ua = unanalysed
    })
    measures.ua = Promise.resolve({ ...surcoMeasured(), bpm: 128 })
    act(() => hook.result.current.loadA(ua))
    await act(async () => audioOf('ua').arrive())
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    expect(hook.result.current.a.grid[1].ms).toBe(400)
    expect(hook.result.current.a.bpm).toBe(150)
    expect(hook.result.current.a.provisional).toBe(true)
    expect(window.api.cues.trackCues).toHaveBeenCalledTimes(1)
    expect(window.api.cues.surcoGrid).toHaveBeenCalledTimes(1)
  })

  // The program's own grid is the one the DJ's cue points were set on: a track it has analysed
  // never waits for Surco, nor plays on a grid of Surco's.
  it('never asks Surco for a grid of a track its program has analysed', async () => {
    measures.ga = Promise.resolve(surcoMeasured())
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('ga'))
    await act(async () => {})
    expect(window.api.cues.surcoGrid).not.toHaveBeenCalled()
    expect(hook.result.current.a.provisional).toBe(false)
    expect(hook.result.current.a.measuring).toBe(false)
    expect(hook.result.current.a.grid[1].ms).toBe(500)
  })

  // Surco may find no beat (an ambient intro, a file it cannot read): the deck stops waiting
  // and plays on as a track with no grid, never stuck measuring.
  it('stops measuring and stays without a grid when Surco cannot measure one', async () => {
    const onA = measuring('ua')
    const onB = measuring('ub')
    const hook = await loaded(ua, ub)
    await act(async () => onA.land(null))
    await act(async () => onB.fail())
    for (const deck of [hook.result.current.a, hook.result.current.b]) {
      expect(deck.measuring).toBe(false)
      expect(deck.provisional).toBe(false)
      expect(deck.grid).toEqual([])
    }
    expect(hook.result.current.a.track?.contentId).toBe('ua')
    expect(hook.result.current.b.track?.contentId).toBe('ub')
  })

  // Engine and Serato keep their own grid to themselves and Surco measures none for them:
  // asking would only leave the deck waiting for nothing.
  it('does not ask Surco for a grid when the program has none to give', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(onEngine))
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('engine:7'))
    expect(window.api.cues.surcoGrid).not.toHaveBeenCalled()
    expect(hook.result.current.a.measuring).toBe(false)
  })

  // «Probar la mezcla» lines the pair up at the tempos the grids give: lined up before the
  // seed's grid lands, it would use a tempo the deck is about to drop. If the grid never
  // comes, the pair still starts, as it does for any track with no grid.
  it("waits for both grids before aligning a pair to try, and starts it the way a grid-less one starts when Surco's grid never comes", async () => {
    const measure = measuring('seed')
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.tryMix(seed, cand))
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => {
      for (const el of created) await el.arrive()
    })
    await act(async () => {})
    expect(audioOf('seed').paused).toBe(true)
    expect(audioOf('cand').paused).toBe(true)
    await act(async () => measure.land(surcoMeasured()))
    await waitFor(() => expect(heardOnB(hook.result.current)).toBe('cand'))
    expect(audioOf('seed').currentTime).toBeCloseTo(120 - (16 * 4 * 60) / 150, 3)
    expect(audioOf('seed').paused).toBe(false)
    hook.unmount()
    client.clear()

    const never = measuring('seed')
    const again = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => again.result.current.tryMix(seed, cand))
    await waitFor(() => expect(created).toHaveLength(4))
    await act(async () => {
      for (const el of created.slice(2)) await el.arrive()
    })
    await act(async () => never.fail())
    await waitFor(() => expect(heardOnB(again.result.current)).toBe('cand'))
    // As any pair with no grid: lined up on the drops at the tempos of the tags.
    const [a, b] = [audioOf('seed'), audioOf('cand')]
    const runUp = (16 * 4 * 60) / 140
    expect(a.paused).toBe(false)
    expect(a.currentTime).toBeCloseTo(120 - runUp, 3)
    expect(b.playbackRate).toBeCloseTo(140 / 137, 6)
    expect(b.currentTime + runUp * b.playbackRate).toBeCloseTo(90, 3)
  })

  // Pressing «Probar la mezcla» starts a try that waits for the seed's grid. The DJ may move on
  // before it lands: what they did since is what the decks do, never the old try.
  describe('a try waiting for a grid', () => {
    async function waiting() {
      const measure = measuring('seed')
      const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
      act(() => hook.result.current.tryMix(seed, cand))
      await waitFor(() => expect(created).toHaveLength(2))
      await act(async () => {
        for (const el of created) await el.arrive()
      })
      await act(async () => {})
      return { hook, measure }
    }

    // A pair with no drop to line up is not lined up at all: B plays from its start alone, as
    // soon as it can, whatever its grid. Waiting for the grid left A sounding for seconds.
    it('swaps in a candidate with no drops at once, without waiting for its grid', async () => {
      const hook = await startMix()
      const measure = measuring('uc')
      act(() => hook.result.current.tryMix(seed, track('uc', 0)))
      await waitFor(() => expect(audioOf('uc')).toBeDefined())
      await act(async () => audioOf('uc').arrive())
      await act(async () => {})
      expect(hook.result.current.b.measuring).toBe(true)
      expect(audioOf('seed').paused).toBe(true)
      expect(heardOnB(hook.result.current)).toBe('uc')
      expect(audioOf('uc').currentTime).toBe(0)
      audioOf('uc').currentTime = 3
      await act(async () => measure.land(surcoMeasured()))
      expect(hook.result.current.b.provisional).toBe(true)
      expect(audioOf('seed').paused).toBe(true)
      expect(heardOnB(hook.result.current)).toBe('uc')
      expect(audioOf('uc').currentTime).toBe(3)
    })

    // A playing under a candidate keeps its own tempo whatever grid lands on it, so the try has
    // only B's grid to wait for.
    it("swaps a candidate in under a playing seed at once, without waiting for the seed's grid", async () => {
      measuring('ua')
      const seedA = track('ua', 140)
      const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
      act(() => hook.result.current.loadA(seedA))
      await waitFor(() => expect(audioOf('ua')).toBeDefined())
      const a = audioOf('ua')
      await act(async () => a.arrive())
      act(() => hook.result.current.a.play())
      await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
      expect(hook.result.current.a.measuring).toBe(true)
      a.currentTime = 30
      frame()
      const rateA = a.playbackRate
      act(() => hook.result.current.tryMix(seedA, gb))
      await waitFor(() => expect(audioOf('gb')).toBeDefined())
      await act(async () => audioOf('gb').arrive())
      await act(async () => {})
      expect(heardOnB(hook.result.current)).toBe('gb')
      frame()
      expect(a.playbackRate).toBe(rateA)
      expect(a.currentTime).toBe(30)
      expect(a.paused).toBe(false)
    })

    it('is dropped when the DJ loads another track on B', async () => {
      const { hook, measure } = await waiting()
      act(() => hook.result.current.loadB(gb))
      await waitFor(() => expect(hook.result.current.b.track?.contentId).toBe('gb'))
      await act(async () => audioOf('gb').arrive())
      await act(async () => measure.land(surcoMeasured()))
      await act(async () => {})
      expect(audioOf('seed').paused).toBe(true)
      expect(audioOf('seed').currentTime).toBe(0)
      expect(audioOf('gb').paused).toBe(true)
    })

    it('gives way to a newer try, so only the pair on the decks lines up', async () => {
      const { hook, measure } = await waiting()
      const first = audioOf('cand')
      act(() => hook.result.current.tryMix(seed, track('next', 137)))
      await waitFor(() => expect(created).toHaveLength(3))
      await act(async () => audioOf('next').arrive())
      await act(async () => measure.land(surcoMeasured()))
      await waitFor(() => expect(heardOnB(hook.result.current)).toBe('next'))
      expect(audioOf('seed').play).toHaveBeenCalledTimes(1)
      expect(first.currentTime).toBe(0)
      expect(audioOf('seed').currentTime).toBeCloseTo(120 - (16 * 4 * 60) / 150, 3)
    })

    it('is dropped when the DJ plays A meanwhile', async () => {
      const { hook, measure } = await waiting()
      act(() => hook.result.current.a.play())
      await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
      audioOf('seed').currentTime = 30
      await act(async () => measure.land(surcoMeasured()))
      await act(async () => {})
      expect(audioOf('seed').currentTime).toBe(30)
      expect(audioOf('cand').paused).toBe(true)
    })

    // Measuring on a NAS can take long, or never answer: a DJ who pressed the button must hear
    // the pair. The grid still lands on the deck later, without moving it or trying again.
    it('starts the pair after ten seconds and takes the grid when it lands later', async () => {
      const { hook, measure } = await (async () => {
        const measure = measuring('seed')
        const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
        act(() => hook.result.current.tryMix(seed, cand))
        await waitFor(() => expect(created).toHaveLength(2))
        await act(async () => {})
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        onTestFinished(() => {
          vi.useRealTimers()
        })
        await act(async () => {
          for (const el of created) await el.arrive()
        })
        await act(async () => {})
        return { hook, measure }
      })()
      const a = audioOf('seed')
      await act(async () => vi.advanceTimersByTime(9_999))
      expect(a.paused).toBe(true)
      await act(async () => vi.advanceTimersByTime(1))
      await act(async () => {})
      expect(heardOnB(hook.result.current)).toBe('cand')
      expect(a.currentTime).toBeCloseTo(120 - (16 * 4 * 60) / 140, 3)
      expect(hook.result.current.a.measuring).toBe(true)
      a.currentTime = 70
      const rate = audioOf('cand').playbackRate
      await act(async () => measure.land(surcoMeasured()))
      expect(hook.result.current.a.provisional).toBe(true)
      expect(a.currentTime).toBe(70)
      expect(a.play).toHaveBeenCalledTimes(1)
      expect(audioOf('cand').playbackRate).toBe(rate)
    })

    // An answer the deck cannot read must not leave it measuring for good, nor the try waiting.
    it('starts the pair when the grid that lands cannot be read', async () => {
      measures.seed = Promise.resolve({ bpm: 150, grid: null, words: null } as unknown as SurcoGrid)
      const hook = await startMix()
      expect(hook.result.current.a.measuring).toBe(false)
      expect(hook.result.current.a.provisional).toBe(false)
      expect(window.api.logError).toHaveBeenCalledWith(expect.stringMatching(/seed.*\(.+\)/))
    })
  })

  // A measure over a NAS may never answer: the deck must not look as loading for good, nor keep
  // a try waiting on it. A grid that still lands later is taken as any other.
  describe('a measure that never answers', () => {
    const flush = () => act(async () => {})
    const elapse = (ms: number) => act(async () => vi.advanceTimersByTime(ms))
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      onTestFinished(() => {
        vi.useRealTimers()
      })
    })

    it('stops measuring after 30 seconds and starts a try that was waiting on it then', async () => {
      measuring('seed')
      const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
      act(() => hook.result.current.loadA(seed))
      await flush()
      await act(async () => audioOf('seed').arrive())
      await flush()
      expect(hook.result.current.a.measuring).toBe(true)
      await elapse(25_000)
      // The deck sat loaded and stopped, so the mixer went to rest meanwhile.
      await act(async () => contexts[0].finishSuspend())
      act(() => hook.result.current.tryMix(seed, cand))
      await flush()
      await act(async () => audioOf('cand').arrive())
      await flush()
      await elapse(4_999)
      expect(hook.result.current.a.measuring).toBe(true)
      expect(audioOf('seed').paused).toBe(true)
      await elapse(1)
      await flush()
      expect(hook.result.current.a.measuring).toBe(false)
      expect(hook.result.current.a.provisional).toBe(false)
      expect(heardOnB(hook.result.current)).toBe('cand')
      await elapse(10_000)
      await flush()
      expect(audioOf('seed').play).toHaveBeenCalledTimes(1)
      expect(audioOf('cand').play).toHaveBeenCalledTimes(1)
    })

    it('takes a grid that lands after the 30 seconds without moving the deck the room hears', async () => {
      const measure = measuring('ub')
      const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
      act(() => {
        hook.result.current.loadA(ga)
        hook.result.current.loadB(track('ub', 140))
      })
      await flush()
      const [a, b] = [audioOf('ga'), audioOf('ub')]
      await act(async () => {
        await a.arrive()
        await b.arrive()
      })
      await flush()
      act(() => hook.result.current.a.play())
      act(() => hook.result.current.b.play())
      await flush()
      expect(hook.result.current.b.playing).toBe(true)
      expect(hook.result.current.b.sync).toBe(true)
      await elapse(30_000)
      expect(hook.result.current.b.measuring).toBe(false)
      a.currentTime = 10
      act(() => hook.result.current.b.seek(4800, true))
      frame()
      const rate = b.playbackRate
      await elapse(10_000)
      await act(async () => measure.land(surcoMeasured()))
      expect(hook.result.current.b.provisional).toBe(true)
      expect(hook.result.current.b.bpm).toBe(150)
      frame()
      expect(b.playbackRate).toBeCloseTo(rate, 6)
      expect(b.currentTime).toBeCloseTo(4.8, 6)
    })

    it('leaves the next track on the deck measuring when the one before is unloaded before 30 seconds', async () => {
      measuring('ua')
      measuring('ub')
      const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
      act(() => hook.result.current.loadA(ua))
      await flush()
      act(() => hook.result.current.eject())
      await elapse(20_000)
      act(() => hook.result.current.loadA(ub))
      await flush()
      expect(hook.result.current.a.measuring).toBe(true)
      await elapse(10_000)
      await flush()
      expect(hook.result.current.a.track?.contentId).toBe('ub')
      expect(hook.result.current.a.measuring).toBe(true)
      await elapse(20_000)
      await flush()
      expect(hook.result.current.a.measuring).toBe(false)
    })
  })

  // The controls a deck lacked come on as the grid lands, with the deck where it was and at the
  // rate it plays: sync takes Surco's tempo and beat when the DJ presses it off and on again.
  it("lets a loop, a beat jump and sync work on Surco's grid", async () => {
    const measure = measuring('ub')
    const hook = await loaded(ga, ub)
    const [a, b] = [audioOf('ga'), audioOf('ub')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    expect(hook.result.current.b.sync).toBe(true)
    a.currentTime = 10
    act(() => hook.result.current.b.seek(4800, true))
    act(() => hook.result.current.b.jump(16))
    act(() => hook.result.current.b.loop())
    expect(b.currentTime).toBeCloseTo(4.8, 6)
    expect(hook.result.current.b.loopState.on).toBe(false)
    expect(b.playbackRate).toBe(1)

    await act(async () => measure.land(surcoMeasured()))
    frame()
    expect(b.currentTime).toBeCloseTo(4.8, 6)
    expect(b.playbackRate).toBe(1)
    act(() => hook.result.current.b.jump(16))
    expect(b.currentTime).toBeCloseTo(11.2, 6)
    frame()
    expect(b.currentTime).toBeCloseTo(11.2, 6)
    expect(b.playbackRate).toBe(1)
    act(() => hook.result.current.b.setSync(false))
    act(() => hook.result.current.b.setSync(true))
    expect(b.playbackRate).toBeCloseTo(0.8, 6)
    a.currentTime = 12
    b.currentTime = 12.65
    frame()
    expect(b.currentTime).toBeCloseTo(12.8, 6)
    act(() => hook.result.current.b.loop())
    expect(hook.result.current.b.loopState.on).toBe(true)
  })

  // Nothing changes on the fly under a deck the room hears: a grid landing while the pair plays
  // leaves every rate and place as it is, frame after frame, and the tempo it brings is taken
  // where the DJ takes rates again. SYNC on a CDJ is pressed off and on to re-take.
  describe('a grid landing while the pair plays', () => {
    // Where a beat falls in the deck's 400 ms beat: 0 on the beat.
    const phaseOf = (sec: number) => (sec * 1000) / 400 - Math.round((sec * 1000) / 400)
    // A minute of both decks playing at the rates they had.
    const aMinute = (a: FakeVoice, b: FakeVoice, rate: number) => {
      a.currentTime += 60
      b.currentTime += 60 * rate
    }
    const r = 120 / 140
    const q = 140 / 150

    // B, tagged 140, follows A (120) while Surco measures B: its grid lands mid-mix.
    async function followerHeld() {
      const measure = measuring('ub')
      const hook = await loaded(ga, track('ub', 140))
      const [a, b] = [audioOf('ga'), audioOf('ub')]
      act(() => hook.result.current.a.play())
      act(() => hook.result.current.b.play())
      await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
      a.currentTime = 10
      act(() => hook.result.current.b.seek(4800, true))
      await act(async () => measure.land(surcoMeasured()))
      return { hook, a, b }
    }

    // A, tagged 140 and measured by Surco, is the master B (150) follows: A's grid lands mid-mix.
    async function masterHeld() {
      const measure = measuring('ua')
      const hook = await loaded(track('ua', 140), gb)
      const [a, b] = [audioOf('ua'), audioOf('gb')]
      act(() => hook.result.current.a.play())
      act(() => hook.result.current.b.play())
      await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
      a.currentTime = 10
      act(() => hook.result.current.b.seek(5000, true))
      await act(async () => measure.land(surcoMeasured()))
      return { hook, a, b }
    }

    it("keeps the follower's rate and place when its own grid lands, until SYNC is pressed off and on", async () => {
      const { hook, a, b } = await followerHeld()
      expect(hook.result.current.b.bpm).toBe(150)
      frame()
      expect(b.playbackRate).toBeCloseTo(r, 6)
      expect(b.currentTime).toBeCloseTo(4.8, 6)
      aMinute(a, b, r)
      frame()
      expect(b.playbackRate).toBeCloseTo(r, 6)
      expect(b.currentTime).toBeCloseTo(4.8 + 60 * r, 6)
      act(() => hook.result.current.b.setSync(false))
      frame()
      expect(b.playbackRate).toBeCloseTo(r, 6)
      expect(b.currentTime).toBeCloseTo(4.8 + 60 * r, 6)
      act(() => hook.result.current.b.setSync(true))
      expect(b.playbackRate).toBeCloseTo(0.8, 6)
      expect(phaseOf(b.currentTime)).toBeCloseTo(0, 6)
    })

    it("keeps the follower's rate and place when the master's grid lands, until SYNC is pressed off and on", async () => {
      const { hook, a, b } = await masterHeld()
      expect(hook.result.current.a.bpm).toBe(150)
      frame()
      expect(b.playbackRate).toBeCloseTo(q, 6)
      expect(b.currentTime).toBeCloseTo(5, 6)
      aMinute(a, b, q)
      frame()
      expect(b.playbackRate).toBeCloseTo(q, 6)
      expect(b.currentTime).toBeCloseTo(5 + 60 * q, 6)
      act(() => hook.result.current.b.setSync(false))
      frame()
      expect(b.playbackRate).toBeCloseTo(q, 6)
      expect(b.currentTime).toBeCloseTo(5 + 60 * q, 6)
      act(() => hook.result.current.b.setSync(true))
      expect(b.playbackRate).toBeCloseTo(1, 6)
      expect(phaseOf(b.currentTime)).toBeCloseTo(0, 6)
    })

    // The master taking a new track hands the lead to B, which goes on at the tempo it plays.
    it("keeps the follower's rate and place when the master whose grid landed gets another track", async () => {
      const { hook, a, b } = await masterHeld()
      aMinute(a, b, q)
      frame()
      act(() => hook.result.current.loadA(ga))
      await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('ga'))
      frame()
      expect(b.playbackRate).toBeCloseTo(q, 6)
      expect(b.currentTime).toBeCloseTo(5 + 60 * q, 6)
      expect(b.paused).toBe(false)
    })

    // Loading the track a deck already holds asks for nothing new: no tempo is re-taken.
    it("keeps the pair where it is when the follower's own track is loaded again", async () => {
      const { hook, a, b } = await followerHeld()
      aMinute(a, b, r)
      frame()
      act(() => hook.result.current.loadB(track('ub', 140)))
      frame()
      expect(b.playbackRate).toBeCloseTo(r, 6)
      expect(b.currentTime).toBeCloseTo(4.8 + 60 * r, 6)
    })

    // The candidate was not playing when its grid landed: the try plays it at the tempo the
    // grid gives, which is what it waited for, and A goes on untouched.
    it('starts a candidate measured mid-mix at the tempo of its grid', async () => {
      const hook = await startMix()
      const a = audioOf('seed')
      const measure = measuring('ub')
      act(() => hook.result.current.tryMix(seed, track('ub', 137)))
      await waitFor(() => expect(audioOf('ub')).toBeDefined())
      await act(async () => audioOf('ub').arrive())
      await act(async () => {})
      const [rateA, atA] = [a.playbackRate, a.currentTime]
      await act(async () => measure.land(surcoMeasured()))
      await waitFor(() => expect(heardOnB(hook.result.current)).toBe('ub'))
      const b = audioOf('ub')
      expect(b.playbackRate).toBeCloseTo(140 / 150, 6)
      const atB = b.currentTime
      frame()
      expect(a.playbackRate).toBe(rateA)
      expect(a.currentTime).toBe(atA)
      expect(b.playbackRate).toBeCloseTo(140 / 150, 6)
      expect(b.currentTime).toBeCloseTo(atB, 6)
    })

    // Held by their beats, a grid held back from the rates has none for sync to read: every
    // reading was no number, and the follower's rate with it.
    it('holds the pair by the clocks when the follower held by its beats gets a grid mid-mix', async () => {
      const measure = measuring('ug')
      const hook = await loaded(ga, track('ug', 150))
      const [a, b] = [audioOf('ga'), audioOf('ug')]
      act(() => hook.result.current.a.play())
      act(() => hook.result.current.b.play())
      await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
      a.currentTime = 10
      act(() => hook.result.current.b.seek(4800, true))
      frame()
      await act(async () => measure.land(surcoMeasured()))
      const placed = b.currentTime
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8, 6)
      expect(b.currentTime).toBe(placed)
      aMinute(a, b, 0.8)
      frame()
      expect(b.playbackRate).toBeCloseTo(0.8, 6)
      expect(b.currentTime).toBeCloseTo(placed + 60 * 0.8, 6)
    })

    it('takes the tempo at once on a pair that is stopped', async () => {
      const measure = measuring('ub')
      await loaded(ga, track('ub', 140))
      const b = audioOf('ub')
      expect(b.playbackRate).toBeCloseTo(r, 6)
      await act(async () => measure.land(surcoMeasured()))
      expect(b.playbackRate).toBeCloseTo(0.8, 6)
    })

    // Started again by CUE with nothing else heard, the deck takes the grid's tempo: there is no
    // sound left for it to step under.
    it('takes the tempo of a held grid when its deck starts again with the pair silent', async () => {
      const { hook, b } = await followerHeld()
      frame()
      expect(b.playbackRate).toBeCloseTo(r, 6)
      expect(b.currentTime).toBeCloseTo(4.8, 6)
      act(() => hook.result.current.b.pause())
      act(() => hook.result.current.a.pause())
      act(() => hook.result.current.b.cue())
      await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
      expect(b.playbackRate).toBeCloseTo(0.8, 6)
    })
  })

  // B with no drops is started alone at once, but only if the DJ has not played A meanwhile.
  it('drops a try with no drops when the DJ plays A before B has opened', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.tryMix(seed, track('uc', 0)))
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => audioOf('seed').arrive())
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
    await act(async () => audioOf('uc').arrive())
    await act(async () => {})
    expect(audioOf('seed').paused).toBe(false)
    expect(audioOf('uc').paused).toBe(true)
  })

  // A measure that found nothing, or failed, may find a grid next time (a file back on its NAS):
  // the next load asks again instead of reading the miss from the cache.
  it('asks Surco again on the next load after a measure found nothing or failed', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    const nothing = measuring('ua')
    act(() => hook.result.current.loadA(ua))
    await shown(hook, 'ua')
    await act(async () => nothing.land(null))
    act(() => hook.result.current.eject())
    const failed = measuring('ua')
    act(() => hook.result.current.loadA(ua))
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('ua'))
    await act(async () => failed.fail())
    act(() => hook.result.current.eject())
    measures.ua = Promise.resolve(surcoMeasured())
    act(() => hook.result.current.loadA(ua))
    await waitFor(() => expect(hook.result.current.a.provisional).toBe(true))
    expect(window.api.cues.surcoGrid).toHaveBeenCalledTimes(3)
  })

  // The cue editor open on the same track keeps the miss it read: a deck load that gets the
  // same miss must not send the editor back to measuring a heavy file again.
  it('leaves the cue editor with its miss when a deck load of the same track gets one', async () => {
    const hook = renderHook(
      () => ({ mix: useMixDecks(() => {}), editor: useQuery(surcoGridQuery('ua')) }),
      { wrapper },
    )
    await waitFor(() => expect(hook.result.current.editor.isSuccess).toBe(true))
    act(() => hook.result.current.mix.loadA(ua))
    await waitFor(() => expect(hook.result.current.mix.a.track?.contentId).toBe('ua'))
    await waitFor(() => expect(hook.result.current.mix.a.measuring).toBe(false))
    await act(async () => {})
    expect(hook.result.current.editor.data).toBeNull()
    expect(hook.result.current.editor.isFetching).toBe(false)
    expect(window.api.cues.surcoGrid).toHaveBeenCalledTimes(1)
  })

  // The log has to say which went wrong: the grid Surco sent, or the try that waited for it.
  it('logs a try that fails once its grid lands apart from a grid that cannot be read', async () => {
    const measure = measuring('seed')
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.tryMix(seed, cand))
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => {
      for (const el of created) await el.arrive()
    })
    await act(async () => {})
    audioOf('seed').play.mockImplementation(() => {
      throw new Error('boom')
    })
    await act(async () => measure.land(surcoMeasured()))
    expect(window.api.logError).toHaveBeenCalledWith(expect.stringContaining('boom'))
    expect(window.api.logError).not.toHaveBeenCalledWith(expect.stringContaining('unreadable'))
  })
})

describe('useMixDecks: the decoded track', () => {
  const loadDeckPcmMock = async () =>
    vi.mocked((await import('../lib/deckEngine/loadDeckPcm')).loadDeckPcm)
  const createDeckVoiceMock = async () =>
    vi.mocked((await import('../lib/deckEngine/deckVoice')).createDeckVoice)

  // The deck plays its track from memory: until the whole decode is there it has nothing to
  // play, and a PLAY pressed meanwhile is the DJ's, kept until it can sound.
  it('is not ready until its decode lands, and starts a PLAY pressed meanwhile when it does', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    act(() => hook.result.current.a.play())
    await act(async () => {})
    expect(a.made).toBe(false)
    expect(a.play).not.toHaveBeenCalled()
    await act(async () => a.arrive())
    await act(async () => {})
    expect(a.made).toBe(true)
    expect(a.play).toHaveBeenCalledOnce()
    expect(hook.result.current.a.playing).toBe(true)
  })

  // The deck showed as loaded the moment its reads came, before the decode had begun: on a slow
  // disk PLAY sat lit with nothing to sound. It is ready once its voice is built, or could not be
  // (a file gone lets go, and PLAY tries it again); the next track is not ready until its own is.
  it('says the deck is ready only once its voice is built or has failed, for each track loaded', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    expect(hook.result.current.a.ready).toBe(false)
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    await waitFor(() => expect(hook.result.current.a.durationMs).toBe(300_000))
    expect(hook.result.current.a.ready).toBe(false)
    await act(async () => created[0].arrive())
    expect(hook.result.current.a.ready).toBe(true)

    act(() => hook.result.current.loadA(gb))
    await waitFor(() => expect(created).toHaveLength(2))
    expect(hook.result.current.a.ready).toBe(false)
    await act(async () => created[1].fail())
    expect(hook.result.current.a.ready).toBe(true)
  })

  // The voice never resamples: the decode is asked at the mixer's own rate.
  it("asks for the decode at the mixer's sample rate", async () => {
    await loaded()
    const loadDeckPcm = await loadDeckPcmMock()
    expect(loadDeckPcm).toHaveBeenCalledWith(
      gb.path,
      44100,
      expect.any(AbortSignal),
      expect.any(Number),
      expect.any(Function),
    )
    expect(created.every((v) => v.sampleRate === contexts[0].sampleRate)).toBe(true)
  })

  // The decode is written straight into storage sized from the length the deck knows before it
  // asks for audio: a copy grown as it came held the track two and a half times.
  it('tells the decode how long the track is, from the read, else the collection, else unknown', async () => {
    const loadDeckPcm = await loadDeckPcmMock()
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(gb))
    act(() => hook.result.current.loadB({ ...track('nolen', 120), durationSec: 200 }))
    await waitFor(() => expect(created).toHaveLength(2))
    act(() => hook.result.current.loadA(track('nolen', 120)))
    await waitFor(() => expect(created).toHaveLength(3))

    expect(loadDeckPcm.mock.calls.map((c) => c[3])).toEqual([300, 200, 0])
  })

  // A DJ flicking through tracks on a deck: the decode of the one left behind must stop (it
  // keeps ffmpeg and hundreds of MB busy) and must never land on the deck over the new one.
  it('abandons the decode of a track replaced on the deck before it landed', async () => {
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    const x = created[0]
    act(() => hook.result.current.loadA(gb))
    await waitFor(() => expect(created).toHaveLength(2))
    const y = created[1]
    expect(x.signal.aborted).toBe(true)
    expect(y.signal.aborted).toBe(false)
    await act(async () => x.arrive())
    await act(async () => y.arrive())
    expect(x.made).toBe(false)
    const createDeckVoice = await createDeckVoiceMock()
    expect(createDeckVoice).not.toHaveBeenCalledWith(expect.anything(), { voice: x })
    expect(hook.result.current.a.track?.contentId).toBe('gb')
    act(() => hook.result.current.a.play())
    await act(async () => {})
    expect(y.play).toHaveBeenCalledOnce()
    expect(x.play).not.toHaveBeenCalled()
    expect(onMissing).not.toHaveBeenCalled()
    expect(window.api.logError).not.toHaveBeenCalled()
  })

  // The decode can be whole in the very moment the DJ puts another track on the deck: the
  // track left behind is still never built.
  it('never builds a decode that landed as its track was replaced', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    const x = created[0]
    await act(async () => {
      const landing = x.arrive()
      hook.result.current.loadA(gb)
      await landing
    })
    expect(x.made).toBe(false)
    expect(x.dispose).not.toHaveBeenCalled()
  })

  // Nothing sounds off screen and nothing is held for it: leaving the player stops every
  // decode on its way and lets go of every decoded track.
  it('abandons every decode on its way and lets go of every voice when the player is left', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => {
      hook.result.current.loadA(ga)
      hook.result.current.loadB(gb)
    })
    await waitFor(() => expect(created).toHaveLength(2))
    const [a, b] = created
    await act(async () => a.arrive())
    act(() => hook.result.current.eject())
    expect(a.dispose).toHaveBeenCalled()
    expect(b.signal.aborted).toBe(true)
    await act(async () => b.arrive())
    expect(b.made).toBe(false)
  })

  it('lets go of every voice when the player unmounts', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    hook.unmount()
    expect(a.dispose).toHaveBeenCalled()
    expect(b.dispose).toHaveBeenCalled()
  })

  // The mixer is made with the first track loaded, played or not: once the player is left
  // nothing of it may stay alive.
  it('closes the mixer when the player is left with decks loaded and never played', async () => {
    const hook = await loaded()
    expect(contexts).toHaveLength(1)
    act(() => hook.result.current.eject())
    expect(contexts[0].close).toHaveBeenCalledOnce()
  })

  it('makes the mixer sound through the chosen output device and lets it go once it is closed', async () => {
    setAudioOutput('dev-1')
    const hook = await loaded()
    expect(contexts[0].setSinkId).toHaveBeenCalledWith('dev-1')
    act(() => hook.result.current.eject())
    setAudioOutput('dev-2')
    expect(contexts[0].setSinkId).not.toHaveBeenCalledWith('dev-2')
  })

  it('closes the mixer when the player unmounts with decks loaded and never played', async () => {
    const hook = await loaded()
    hook.unmount()
    expect(contexts[0].close).toHaveBeenCalledOnce()
  })

  // The waveform, the grid and the cues sit on the program's timeline, and the decks play
  // ffmpeg's decode: the shift between the two is the one the waveform is drawn with, not the
  // media element's that the other players use.
  it("places the deck on the program's clock with the deck's own lead", async () => {
    leads = { ga: 50 }
    const hook = await loaded()
    audioOf('ga').currentTime = 10
    expect(hook.result.current.a.position()).toBeCloseTo(10_050, 6)
    expect(window.api.cues.deckLead).toHaveBeenCalledWith('ga')
    expect(window.api.cues.auditionLead).not.toHaveBeenCalled()
  })

  // A file gone or unreadable answers with a body that fails: the deck says so, says why in
  // the log, and tries the file again the next time the DJ uses it.
  it('reports a decode that fails, logs why, and decodes again on the next play', async () => {
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].fail(new Error('Invalid data found')))
    expect(onMissing).toHaveBeenCalledWith(ga)
    expect(window.api.logError).toHaveBeenCalledWith(
      expect.stringMatching(/ga\.wav.*Invalid data found/),
    )
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => created[1].arrive())
    await act(async () => {})
    expect(created[1].play).toHaveBeenCalledOnce()
  })

  // A voice that cannot be built (the stretcher failing to load) says nothing about the file:
  // telling the DJ it is missing would blame every track for what is the app's own fault. It is
  // logged, and the deck stays unloaded, tried again on the next use, as a failed load is.
  it('logs a voice that cannot be built without reporting the file missing', async () => {
    const createDeckVoice = await createDeckVoiceMock()
    createDeckVoice.mockRejectedValueOnce(new Error('worklet failed to load'))
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    act(() => hook.result.current.a.play())
    await act(async () => created[0].arrive())
    await act(async () => {})
    expect(onMissing).not.toHaveBeenCalled()
    expect(window.api.logError).toHaveBeenCalledWith(
      expect.stringMatching(/ga\.wav.*worklet failed to load/),
    )
    expect(hook.result.current.a.playing).toBe(false)
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => created[1].arrive())
    await act(async () => {})
    expect(created[1].play).toHaveBeenCalledOnce()
  })

  // The decode failing is the file: gone, moved or unreadable.
  it('reports the file missing when its decode fails', async () => {
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].fail())
    expect(onMissing).toHaveBeenCalledOnce()
    expect(onMissing).toHaveBeenCalledWith(ga)
  })

  describe('the mixer at rest before any play', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    // A deck loaded and left there costs the machine nothing: the mixer made for its decode
    // rests like decks left stopped, and the first PLAY wakes it and sounds.
    it('rests the mixer of decks loaded and never played, and wakes it on PLAY', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
      act(() => hook.result.current.loadA(ga))
      await act(async () => {})
      await act(async () => audioOf('ga').arrive())
      await act(async () => vi.advanceTimersByTime(2_999))
      expect(contexts[0].suspend).not.toHaveBeenCalled()
      await act(async () => vi.advanceTimersByTime(1))
      expect(contexts[0].suspend).toHaveBeenCalledOnce()
      await act(async () => contexts[0].finishSuspend())
      expect(contexts[0].state).toBe('suspended')
      act(() => hook.result.current.a.play())
      await act(async () => {})
      expect(contexts[0].resume).toHaveBeenCalled()
      expect(contexts[0].state).toBe('running')
      expect(audioOf('ga').startedWith).toEqual(['running'])
      expect(hook.result.current.a.playing).toBe(true)
    })
  })
})

describe('useMixDecks: a track too long for memory', () => {
  const set = track('set', 150)
  const streamedFor = (id: string) =>
    vi.mocked(createElementVoice).mock.calls.filter(([, url]) => url === mediaUrl(`/m/${id}.wav`))
  const decodedFor = (id: string) =>
    vi.mocked(loadDeckPcm).mock.calls.filter(([path]) => path === `/m/${id}.wav`)

  beforeEach(() => {
    vi.mocked(createElementVoice).mockClear()
    vi.mocked(loadDeckPcm).mockClear()
  })

  // An hour decoded is over a gigabyte: the set streams from its file as the decks used to,
  // and is never asked for whole. A track that fits is played from memory as before.
  it('streams a track longer than memory holds, never asking for its decode', async () => {
    const hook = await loaded(set, ga)
    expect(streamedFor('set')).toHaveLength(1)
    expect(decodedFor('set')).toHaveLength(0)
    expect(decodedFor('ga')).toHaveLength(1)
    expect(streamedFor('ga')).toHaveLength(0)
    expect(hook.result.current.a.keyLockAvailable).toBe(false)
    expect(hook.result.current.b.keyLockAvailable).toBe(true)
  })

  // The decode is at the context's rate, which is the device's: a cap in seconds held 9 % more
  // bytes at 48 kHz and twice as many at 96. Capped in frames, 660 s at 44.1 kHz, a deck holds
  // the same at every rate.
  it.each([
    [44_100, 659, 661],
    [48_000, 606, 607],
    [96_000, 303, 304],
  ])(
    'holds in memory at %i Hz a track of up to the frames 660 s are at 44.1 kHz (%i s), and streams a longer one (%i s)',
    async (rate, fits, over) => {
      FakeContext.rate = rate
      const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
      act(() => hook.result.current.loadA({ ...track('nolen', 120), durationSec: fits }))
      await waitFor(() => expect(created).toHaveLength(1))
      act(() => hook.result.current.loadB({ ...track('nolen', 120), durationSec: over }))
      await waitFor(() => expect(created).toHaveLength(2))
      expect(decodedFor('nolen')).toHaveLength(1)
      expect(streamedFor('nolen')).toHaveLength(1)
      expect(hook.result.current.a.keyLockAvailable).toBe(true)
      expect(hook.result.current.b.keyLockAvailable).toBe(false)
    },
  )

  // The element decodes with Chromium's decoder, whose offset to the program is the one the
  // other players use: with ffmpeg's lead every cue and the grid of a set would sound off.
  it("places a streamed deck with Chromium's lead, a deck in memory with ffmpeg's", async () => {
    leads = { set: 900, ga: 50 }
    window.api.cues.auditionLead = vi.fn(async (id: string) => (id === 'set' ? 37 : 1_000_000))
    const hook = await loaded(set, ga)
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.a.seek(30_000))
    act(() => hook.result.current.b.seek(30_000))
    expect(audioOf('set').currentTime).toBeCloseTo(29.963, 6)
    expect(hook.result.current.a.position()).toBeCloseTo(30_000, 6)
    expect(audioOf('ga').currentTime).toBeCloseTo(29.95, 6)
  })

  // A read with no length falls back on the collection's: a set it knows is long still
  // streams. Knowing neither, the deck tries memory, as it does every track it can hold.
  it('decides by the collection length when the read has none, memory when neither knows', async () => {
    const longer = { ...track('nolen', 120), durationSec: 3_600 }
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(longer))
    await waitFor(() => expect(created).toHaveLength(1))
    expect(streamedFor('nolen')).toHaveLength(1)
    expect(decodedFor('nolen')).toHaveLength(0)
    act(() => hook.result.current.loadB(track('nolen', 120)))
    await waitFor(() => expect(created).toHaveLength(2))
    expect(streamedFor('nolen')).toHaveLength(1)
    expect(decodedFor('nolen')).toHaveLength(1)
  })

  // A PLAY pressed while the element still opens the file plays it once it can.
  it('plays a streamed deck pressed before its file opened, once it has', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(set))
    await waitFor(() => expect(created).toHaveLength(1))
    act(() => hook.result.current.a.play())
    expect(created[0].play).not.toHaveBeenCalled()
    await act(async () => created[0].arrive())
    await waitFor(() => expect(created[0].paused).toBe(false))
  })

  // The element failing to open the file is the file: gone, moved or unreadable.
  it('reports the file missing when the element cannot open it', async () => {
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(set))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].fail())
    expect(onMissing).toHaveBeenCalledOnce()
    expect(onMissing).toHaveBeenCalledWith(set)
  })

  // The set cannot hold its key, and says so on the deck, but the DJ's key lock is theirs: the
  // next track that can hold it does, as they left it.
  it("keeps the DJ's key lock through a set that cannot hold it", async () => {
    const hook = await loaded(ga, gb)
    expect(hook.result.current.a.keyLock).toBe(true)
    act(() => hook.result.current.loadA(set))
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('set'))
    await act(async () => audioOf('set').arrive())
    expect(hook.result.current.a.keyLockAvailable).toBe(false)
    expect(hook.result.current.a.keyLock).toBe(true)
    act(() => hook.result.current.loadA(go))
    await waitFor(() => expect(hook.result.current.a.track?.contentId).toBe('go'))
    await act(async () => audioOf('go').arrive())
    expect(hook.result.current.a.keyLockAvailable).toBe(true)
    expect(hook.result.current.a.keyLock).toBe(true)
    expect(audioOf('go').preservesPitch).toBe(true)
  })

  // Sync holds a set like any track: it plays at the master's tempo, its pitch moving with it.
  it('plays a streamed deck at the master tempo with sync', async () => {
    const hook = await loaded(ga, set)
    expect(audioOf('set').playbackRate).toBeCloseTo(0.8, 6)
    expect(hook.result.current.b.liveBpm).toBeCloseTo(120, 6)
  })

  // A stopped element starts sounding from where it stands the moment PLAY reaches it, a start
  // lead before a deck in memory would: placed on the master's place in the beat as a memory
  // deck is, it ran that lead ahead of the beat from its first kick, and with Quantize off it
  // stayed there.
  it.each([true, false])(
    "starts a stopped streamed deck that follows a start lead behind the master's place in the beat, quantize %s",
    async (quantize) => {
      window.api.cues.auditionLead = vi.fn(async () => 0)
      const hook = await loaded(ga, set)
      const [a, b] = [audioOf('ga'), audioOf('set')]
      act(() => hook.result.current.setQuantize(quantize))
      act(() => hook.result.current.a.play())
      a.currentTime = 10.1
      act(() => hook.result.current.b.play())
      await waitFor(() => expect(b.paused).toBe(false))
      const lead = startLeadSec(contexts[0] as unknown as BaseAudioContext)
      expect(b.currentTime).toBeCloseTo(0.08 - lead * 0.8, 9)
    },
  )

  it("starts a stopped streamed deck that follows from its hot cue a start lead behind the master's place in the beat", async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = await loaded(ga, track('seth', 150))
    const [a, b] = [audioOf('ga'), audioOf('seth')]
    act(() => hook.result.current.a.play())
    a.currentTime = 10.1
    act(() => hook.result.current.b.jumpHot(0))
    await waitFor(() => expect(b.paused).toBe(false))
    const lead = startLeadSec(contexts[0] as unknown as BaseAudioContext)
    expect(b.currentTime).toBeCloseTo(20.08 - lead * 0.8, 9)
  })

  // A hot cue on a beat with the master on its beat is already in phase: still placed for the
  // beat, it takes the lead like any other.
  it("starts a stopped streamed deck that follows from a hot cue already on the master's beat a start lead back", async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = await loaded(ga, track('seth', 150))
    const [a, b] = [audioOf('ga'), audioOf('seth')]
    act(() => hook.result.current.a.play())
    a.currentTime = 10
    act(() => hook.result.current.b.jumpHot(0))
    await waitFor(() => expect(b.paused).toBe(false))
    const lead = startLeadSec(contexts[0] as unknown as BaseAudioContext)
    expect(b.currentTime).toBeCloseTo(20 - lead * 0.8, 9)
  })

  // The DJ's own cue is where the element starts: it sounds the cue itself at once.
  it('starts a stopped streamed deck exactly on its hot cue with quantize off', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = await loaded(ga, track('seth', 150))
    const [a, b] = [audioOf('ga'), audioOf('seth')]
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.a.play())
    a.currentTime = 10.1
    act(() => hook.result.current.b.jumpHot(0))
    await waitFor(() => expect(b.paused).toBe(false))
    expect(b.currentTime).toBeCloseTo(20, 9)
  })

  // A streamed file failing mid-play (a NAS dropping out) is the file gone, as it was for the
  // decks before the engine: said out loud, the deck stopped as any stop stops it, the master
  // handed on, and the file let go of until the next PLAY opens it again where it was.
  it('reports a set that fails while it plays, stops its deck and reopens it on the next play', async () => {
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => {
      hook.result.current.loadA(set)
      hook.result.current.loadB(gb)
    })
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => {
      for (const v of created) await v.arrive()
    })
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    expect(hook.result.current.master).toBe('a')
    const a = audioOf('set')
    a.currentTime = 1_200
    act(() => a.onerror?.(new Error('network gone')))
    expect(onMissing).toHaveBeenCalledOnce()
    expect(onMissing).toHaveBeenCalledWith(set)
    expect(window.api.logError).toHaveBeenCalledWith(
      expect.stringMatching(/\/m\/set\.wav.*network gone/),
    )
    expect(hook.result.current.a.playing).toBe(false)
    expect(hook.result.current.master).toBe('b')
    expect(a.dispose).toHaveBeenCalled()
    act(() => hook.result.current.a.play())
    const reopened = audioOf('set')
    expect(reopened).not.toBe(a)
    await act(async () => reopened.arrive())
    await waitFor(() => expect(reopened.paused).toBe(false))
    expect(reopened.currentTime).toBe(1_200)
  })

  // A set the deck has already put down is not the deck's any more: its failing says nothing.
  it('says nothing of a set that fails after the deck took another track', async () => {
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(set))
    await waitFor(() => expect(created).toHaveLength(1))
    const old = created[0]
    await act(async () => old.arrive())
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => created[1].arrive())
    act(() => old.onerror?.(new Error('network gone')))
    expect(onMissing).not.toHaveBeenCalled()
    expect(window.api.logError).not.toHaveBeenCalled()
    expect(hook.result.current.a.track?.contentId).toBe('ga')
  })

  // A lead that cannot be read leaves the deck empty: the log says which file and why.
  it.each([
    ['set', 'auditionLead'],
    ['ga', 'deckLead'],
  ] as const)('logs the file whose %s lead could not be read', async (id, lead) => {
    window.api.cues[lead] = vi.fn(async () => {
      throw new Error('probe failed')
    })
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(id === 'set' ? set : ga))
    await waitFor(() =>
      expect(window.api.logError).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`/m/${id}\\.wav.*probe failed`)),
      ),
    )
    expect(hook.result.current.a.track).toBeNull()
  })

  // A set whose length nobody knew, or the collection had wrong, is tried in memory and stops
  // decoding past what a deck holds: it streams instead, as a set known to be long does, with
  // Chromium's lead and no key lock, and no file is reported missing.
  it('streams a track the decode found too long for memory, as a set known to be long', async () => {
    window.api.cues.auditionLead = vi.fn(async (id: string) => (id === 'nolen' ? 37 : 1_000_000))
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(track('nolen', 120)))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].fail(new TooLongForMemory('over')))
    await waitFor(() => expect(streamedFor('nolen')).toHaveLength(1))
    await act(async () => audioOf('nolen').arrive())

    expect(hook.result.current.a.keyLockAvailable).toBe(false)
    expect(onMissing).not.toHaveBeenCalled()
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.a.seek(30_000))
    expect(audioOf('nolen').currentTime).toBeCloseTo(29.963, 6)
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(audioOf('nolen').paused).toBe(false))
  })

  // The DJ moves a deck while it decodes, and the decode then finds it too long: the place was
  // kept in seconds of the decoder that drew the waveform while the deck took the element's lead,
  // and it read, and came up, the difference between the two off where the DJ sent it.
  it('keeps the place a deck was sent to while it decoded once it streams instead', async () => {
    leads.nolen = 50
    window.api.cues.auditionLead = vi.fn(async (id: string) => (id === 'nolen' ? 37 : 1_000_000))
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(track('nolen', 120)))
    await waitFor(() => expect(created).toHaveLength(1))
    act(() => hook.result.current.setQuantize(false))
    act(() => hook.result.current.a.seek(30_000))
    expect(hook.result.current.a.placement()).toBeCloseTo(30_000, 6)

    await act(async () => created[0].fail(new TooLongForMemory('over')))
    await waitFor(() => expect(streamedFor('nolen')).toHaveLength(1))

    expect(hook.result.current.a.placement()).toBeCloseTo(30_000, 6)
    act(() => hook.result.current.a.seek(hook.result.current.a.placement() + 1000))
    await act(async () => audioOf('nolen').arrive())
    expect(audioOf('nolen').currentTime).toBeCloseTo(30.963, 6)
  })

  // The decode read the file whole; the element's lead that fails to come after it is no file
  // missing, and the DJ was told it was.
  it('logs the lead that could not be read for a track the decode found too long, reporting no file missing', async () => {
    window.api.cues.auditionLead = vi.fn(async () => {
      throw new Error('probe failed')
    })
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(track('nolen', 120)))
    await waitFor(() => expect(created).toHaveLength(1))

    await act(async () => created[0].fail(new TooLongForMemory('over')))

    await waitFor(() => expect(hook.result.current.a.ready).toBe(true))
    expect(onMissing).not.toHaveBeenCalled()
    expect(window.api.logError).toHaveBeenCalledWith(
      expect.stringMatching(/\/m\/nolen\.wav.*lead.*probe failed/),
    )
    expect(window.api.logError).not.toHaveBeenCalledWith(
      expect.stringContaining('could not be loaded'),
    )
  })

  it('reports the file missing when the element a too long track streams through cannot open it', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 37)
    const onMissing = vi.fn()
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(track('nolen', 120)))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].fail(new TooLongForMemory('over')))
    await waitFor(() => expect(streamedFor('nolen')).toHaveLength(1))

    await act(async () => audioOf('nolen').fail(new Error('MEDIA_ERR_SRC_NOT_SUPPORTED')))

    expect(onMissing).toHaveBeenCalledOnce()
  })

  // The worklet or its WASM failing took every deck's sound with it. Now the deck plays plain,
  // its ♪ dimmed as a set's is, and the log says why once, with the file.
  it('plays a deck whose stretcher could not be made, without key lock, and logs why once', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    expect(hook.result.current.a.keyLockAvailable).toBe(true)
    created[0].noKeyLock = new Error('the stretcher was not up after 5000 ms')
    await act(async () => created[0].arrive())

    expect(hook.result.current.a.keyLockAvailable).toBe(false)
    expect(hook.result.current.a.keyLock).toBe(true)
    const said = vi
      .mocked(window.api.logError)
      .mock.calls.filter(([line]) => /stretcher was not up/.test(line))
    expect(said).toEqual([[expect.stringContaining('/m/ga.wav')]])
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(created[0].paused).toBe(false))
    act(() => hook.result.current.a.setTempo(3))
    expect(vi.mocked(window.api.logError).mock.calls).toHaveLength(said.length)
  })

  // A deck that let go of its file builds its voice again on its next use: a stretcher made then
  // gives the deck its key lock back, where one failure had dimmed ♪ until the track was loaded
  // again.
  it('gives a deck its key lock back when the voice built again has a stretcher', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    created[0].noKeyLock = new Error('the stretcher was not up after 5000 ms')
    await act(async () => created[0].arrive())
    expect(hook.result.current.a.keyLockAvailable).toBe(false)

    act(() => {
      stopAuditionsOf(ga.path ?? '')
    })
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => created[1].arrive())

    expect(hook.result.current.a.keyLockAvailable).toBe(true)
  })

  // Surco's grid landing later is a new read of the track's beats, not of what its voice can do.
  it('keeps a deck that streams for want of memory without key lock when its grid lands', async () => {
    const measure = measuring('ua')
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(track('ua', 0)))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].fail(new TooLongForMemory('over')))
    await waitFor(() => expect(hook.result.current.a.keyLockAvailable).toBe(false))

    await act(async () => measure.land(surcoMeasured()))

    expect(hook.result.current.a.provisional).toBe(true)
    expect(hook.result.current.a.keyLockAvailable).toBe(false)
  })

  // A conversion makes the deck let go of the set's file; the next play streams it again, never
  // decoding it, and the DJ's loop goes round on the new element.
  it('streams the set again with its loop after letting go of it', async () => {
    const hook = await loaded(set, ga)
    const a = audioOf('set')
    act(() => hook.result.current.a.loop())
    expect(a.loop).not.toBeNull()
    const loop = a.loop
    act(() => {
      stopAuditionsOf(set.path as string)
    })
    expect(a.dispose).toHaveBeenCalled()
    act(() => hook.result.current.a.play())
    const reopened = audioOf('set')
    expect(reopened).not.toBe(a)
    await act(async () => reopened.arrive())
    await waitFor(() => expect(reopened.paused).toBe(false))
    expect(reopened.loop).toEqual(loop)
    expect(streamedFor('set')).toHaveLength(2)
    expect(decodedFor('set')).toHaveLength(0)
  })
})

describe('useMixDecks: a deck playing while its track decodes', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  // A deck loaded with the first `sec` of its track decoded, the decode going on.
  async function decoding(sec: number, onMissing = vi.fn()) {
    const hook = renderHook(() => useMixDecks(() => {}, onMissing), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    const voice = created[0]
    await act(async () => voice.write(sec))
    return { hook, voice, onMissing }
  }
  const playing = async (hook: { result: { current: MixDecks } }) => {
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(hook.result.current.a.playing).toBe(true))
  }

  // PLAY stayed off 1.8 s after a five-minute AIFF from a NAS was loaded: the whole track was
  // decoded first. The deck sounds from its first seconds, the rest landing about 180 times
  // faster than it plays.
  it('is ready to play once its first seconds are decoded, before the decode ends', async () => {
    const { hook, voice } = await decoding(1)
    expect(hook.result.current.a.ready).toBe(false)

    await act(async () => voice.write(2))

    expect(hook.result.current.a.ready).toBe(true)
    await playing(hook)
    expect(voice.play).toHaveBeenCalledOnce()
    expect(voice.done).toBe(false)
  })

  // A deck sent before its file answered sounds from there: ready once that place is decoded,
  // not from the track's first seconds.
  it('is ready once the place the DJ sent it to before its file answered is decoded', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    act(() => hook.result.current.a.seek(60_000, true))

    await act(async () => created[0].write(10))
    expect(hook.result.current.a.ready).toBe(false)
    await act(async () => created[0].write(62))

    expect(hook.result.current.a.ready).toBe(true)
    expect(created[0].currentTime).toBe(60)
  })

  // A deck with no voice yet takes every move as main always did, queued: it shows all of its
  // track as there, its buttons lit, and nothing it was sent to is undone.
  it('shows a deck that let go of its file as all there, its moves queued', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].arrive())
    act(() => {
      stopAuditionsOf(ga.path as string)
    })
    expect(hook.result.current.a.decodedMs).toBe(Number.POSITIVE_INFINITY)

    let taken: boolean | undefined
    act(() => {
      taken = hook.result.current.a.seek(90_000, true)
    })
    expect(taken).toBe(true)
  })

  // The voice takes a moment to build on the buffer handed out: a deck sent meanwhile past what
  // is decoded sat there once built, sounding silence until the decode caught up. The move waits
  // instead, said taken as on any deck that cannot play yet, and lands once it is decoded.
  it('holds a move past what is decoded while the voice is built until it is decoded', async () => {
    const createDeckVoice = vi.mocked((await import('../lib/deckEngine/deckVoice')).createDeckVoice)
    let build = () => {}
    createDeckVoice.mockImplementationOnce(
      (_ctx, pcm) =>
        new Promise((resolve) => {
          build = () => resolve((pcm as unknown as { voice: never }).voice)
        }),
    )
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].write(10))
    expect(hook.result.current.a.decodedMs).toBe(8000)

    let taken: boolean | undefined
    act(() => {
      taken = hook.result.current.a.seek(60_000, true)
    })
    expect(taken).toBe(true)
    await act(async () => build())

    expect(hook.result.current.a.ready).toBe(true)
    expect(created[0].currentTime).toBe(0)
    await act(async () => created[0].write(62))
    expect(created[0].currentTime).toBe(60)
  })

  // A pad lights once what it jumps to is decoded: from a slow NAS the decode creeps on a few
  // seconds at a time, and a cue it reached stayed dark until 30 s more of the track came in.
  it('shows a slow decode moving on within a moment', async () => {
    const { hook, voice } = await decoding(10)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await act(async () => voice.write(13))
    await act(async () => vi.advanceTimersByTime(150))

    expect(hook.result.current.a.decodedMs).toBe(11_000)
  })

  // A decode runs far faster than the track plays: the decks drawn again for every read of it
  // took the main thread while the DJ mixed.
  it('draws the decks at most once a moment however many reads a fast decode makes', async () => {
    let renders = 0
    const hook = renderHook(
      () => {
        renders++
        return useMixDecks(() => {})
      },
      { wrapper },
    )
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    const voice = created[0]
    await act(async () => voice.write(10))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const before = renders
    for (let sec = 11; sec <= 120; sec++) await act(async () => voice.write(sec))
    expect(renders).toBe(before)
    await act(async () => vi.advanceTimersByTime(150))
    expect(hook.result.current.a.decodedMs).toBe(118_000)
    expect(renders).toBe(before + 1)

    for (let sec = 121; sec <= 220; sec++)
      await act(async () => {
        await voice.write(sec)
        vi.advanceTimersByTime(10)
      })
    await act(async () => vi.advanceTimersByTime(150))
    expect(hook.result.current.a.decodedMs).toBe(218_000)
    expect(renders).toBeLessThanOrEqual(before + 1 + 8)
  })

  // A press that fails as it runs is logged and let go of: it held every press after it, and
  // the deck took none again until it was loaded anew.
  it('runs on past a queued press that fails, logging it', async () => {
    const createDeckVoice = vi.mocked((await import('../lib/deckEngine/deckVoice')).createDeckVoice)
    let build = () => {}
    createDeckVoice.mockImplementationOnce(
      (_ctx, pcm) =>
        new Promise((resolve) => {
          build = () => resolve((pcm as unknown as { voice: never }).voice)
        }),
    )
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.write(10))
    a.setLoop.mockImplementationOnce(() => {
      throw new Error('stretcher gone')
    })
    act(() => hook.result.current.a.loop())
    act(() => hook.result.current.a.seek(5000, true))

    await act(async () => build())
    expect(window.api.logError).toHaveBeenCalledWith(expect.stringContaining('stretcher gone'))
    expect(a.currentTime).toBe(5)
    act(() => hook.result.current.a.seek(2000, true))
    expect(a.currentTime).toBe(2)
  })

  // Where the grid puts a move is worked out when the move runs, not when it was sent: a move
  // queued while the voice is built waits for the beat it lands on, past where it was sent.
  it('holds a queued move until the beat the grid puts it on is decoded', async () => {
    const createDeckVoice = vi.mocked((await import('../lib/deckEngine/deckVoice')).createDeckVoice)
    let build = () => {}
    createDeckVoice.mockImplementationOnce(
      (_ctx, pcm) =>
        new Promise((resolve) => {
          build = () => resolve((pcm as unknown as { voice: never }).voice)
        }),
    )
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    await waitFor(() => expect(hook.result.current.a.durationMs).toBeGreaterThan(0))
    await act(async () => created[0].write(9.9))

    let taken: boolean | undefined
    act(() => {
      taken = hook.result.current.a.seek(7800)
    })
    expect(taken).toBe(true)
    await act(async () => build())
    expect(created[0].currentTime).toBe(0)

    await act(async () => created[0].write(10.1))
    await waitFor(() => expect(created[0].currentTime).toBe(8))
  })

  // A move queued before the deck could play and still past what is decoded once it can waits
  // there instead of being dropped: it was said taken.
  it.each([
    ['a hot cue', (a: MixDecks['a']) => a.jumpHot(0), (v: FakeVoice) => v.currentTime === 45],
    ['a CALL', (a: MixDecks['a']) => a.jumpCall(1), (v: FakeVoice) => v.currentTime === 60],
    ['a beat jump', (a: MixDecks['a']) => a.jump(32), (v: FakeVoice) => v.currentTime === 46],
    ['a loop', (a: MixDecks['a']) => a.loop(), (v: FakeVoice) => v.loop !== null],
  ] as const)('holds %s queued past what is decoded until it is', async (_, move, moved) => {
    const createDeckVoice = vi.mocked((await import('../lib/deckEngine/deckVoice')).createDeckVoice)
    let build = () => {}
    createDeckVoice.mockImplementationOnce(
      (_ctx, pcm) =>
        new Promise((resolve) => {
          build = () => resolve((pcm as unknown as { voice: never }).voice)
        }),
    )
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.write(10))
    act(() => hook.result.current.a.seek(30_000, true))

    act(() => move(hook.result.current.a))
    await act(async () => build())
    await act(async () => a.write(33))
    expect(a.currentTime).toBe(30)
    expect(moved(a)).toBe(false)

    await act(async () => a.arrive())
    expect(moved(a)).toBe(true)
  })

  // What was pressed on A while it waited for the small player runs once A has taken over, in
  // the order it was pressed and from where A landed: CALL goes on from the small player's place,
  // and PLAY sounds from where CALL took A. Nothing runs before A lands.
  it('runs what was pressed while A waited after it lands, in order', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.handOver(ga, () => ({ seconds: 30, playing: false }), vi.fn()))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.write(10))

    act(() => hook.result.current.a.jumpCall(1))
    act(() => hook.result.current.a.play())
    await act(async () => a.write(62))
    expect(a.currentTime).toBe(0)
    expect(a.play).not.toHaveBeenCalled()

    await act(async () => a.arrive())
    expect(a.currentTime).toBe(60)
    await waitFor(() => expect(a.play).toHaveBeenCalledOnce())
  })

  // A hot cue pressed on a stopped deck before it could play starts it from the cue once it can,
  // and that start is no press of the DJ's: a move pressed after it still runs, not let go of as
  // overruled.
  it('runs a move pressed after a hot cue while the deck could not play yet', async () => {
    const createDeckVoice = vi.mocked((await import('../lib/deckEngine/deckVoice')).createDeckVoice)
    let build = () => {}
    createDeckVoice.mockImplementationOnce(
      (_ctx, pcm) =>
        new Promise((resolve) => {
          build = () => resolve((pcm as unknown as { voice: never }).voice)
        }),
    )
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.write(50))
    act(() => hook.result.current.a.jumpHot(0))
    act(() => hook.result.current.a.seek(5000, true))

    await act(async () => build())

    await waitFor(() => expect(a.play).toHaveBeenCalledOnce())
    expect(a.currentTime).toBe(5)
  })

  // A press that lets go of what is held on a deck is the DJ's newer word over a try waiting on
  // that deck too: the try ends there, as any move ends it, and does not start the pair later.
  // A loop is the held press that ends no try itself, and a new loop size the press that lets go.
  it('ends a try waiting on a deck whose held move a press lets go of', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.arrive())
    const createDeckVoice = vi.mocked((await import('../lib/deckEngine/deckVoice')).createDeckVoice)
    let build = () => {}
    createDeckVoice.mockImplementationOnce(
      (_ctx, pcm) =>
        new Promise((resolve) => {
          build = () => resolve((pcm as unknown as { voice: never }).voice)
        }),
    )
    act(() => hook.result.current.loadB(gb))
    await waitFor(() => expect(created).toHaveLength(2))
    const b = created[1]
    act(() => hook.result.current.b.seek(60_000, true))
    act(() => hook.result.current.tryMix(ga, gb))
    act(() => hook.result.current.b.loop())
    await act(async () => b.write(62))
    await act(async () => build())

    act(() => hook.result.current.b.setLoopBeats(4))
    await act(async () => b.arrive())
    await act(async () => {})

    expect(a.play).not.toHaveBeenCalled()
    expect(b.play).not.toHaveBeenCalled()
  })

  // Lining the drops up and a try take both decks to places of their own: a move the DJ made
  // before a deck could play, still waiting for its place, jumped that deck away from them later.
  // It is let go of, as on any newer press.
  it.each([
    ['lining the drops up', 'a', (mix: MixDecks) => mix.alignDrops()],
    ['lining the drops up', 'b', (mix: MixDecks) => mix.alignDrops()],
    ['a try', 'a', (mix: MixDecks) => mix.tryMix(ga, gb)],
    ['a try', 'b', (mix: MixDecks) => mix.tryMix(ga, gb)],
  ] as const)(
    'lets go of a move held from before the deck could play on %s, held on %s',
    async (_, held, ask) => {
      const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
      const load = (which: 'a' | 'b') =>
        which === 'a' ? hook.result.current.loadA(ga) : hook.result.current.loadB(gb)
      const whole = held === 'a' ? 'b' : 'a'
      act(() => load(whole))
      await waitFor(() => expect(created).toHaveLength(1))
      await act(async () => created[0].arrive())
      const createDeckVoice = vi.mocked(
        (await import('../lib/deckEngine/deckVoice')).createDeckVoice,
      )
      let build = () => {}
      createDeckVoice.mockImplementationOnce(
        (_ctx, pcm) =>
          new Promise((resolve) => {
            build = () => resolve((pcm as unknown as { voice: never }).voice)
          }),
      )
      act(() => load(held))
      await waitFor(() => expect(created).toHaveLength(2))
      const deck = created[1]
      await act(async () => deck.write(10))
      act(() => hook.result.current[held].seek(60_000, true))
      await act(async () => build())

      act(() => ask(hook.result.current))
      await act(async () => deck.write(62))

      expect(deck.currentTime).not.toBe(60)
    },
  )

  // Once the deck can play, the DJ's latest press wins: PLAY or a move made then runs at once,
  // and a move held from before the deck could play, still waiting for its place, is let go of.
  // Kept, it jumped the deck later, out of nowhere, under what the DJ did since.
  it.each([
    [
      'PLAY',
      (a: MixDecks['a']): boolean => {
        a.play()
        return true
      },
      (v: FakeVoice): void => expect(v.play).toHaveBeenCalledOnce(),
    ],
    [
      'a move',
      (a: MixDecks['a']): boolean => a.seek(5000, true),
      (v: FakeVoice): void => expect(v.currentTime).toBe(5),
    ],
  ] as const)(
    'runs %s on a deck that can play at once, letting go of a move held from before',
    async (_, press, pressed) => {
      const createDeckVoice = vi.mocked(
        (await import('../lib/deckEngine/deckVoice')).createDeckVoice,
      )
      let build = () => {}
      createDeckVoice.mockImplementationOnce(
        (_ctx, pcm) =>
          new Promise((resolve) => {
            build = () => resolve((pcm as unknown as { voice: never }).voice)
          }),
      )
      const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
      act(() => hook.result.current.loadA(ga))
      await waitFor(() => expect(created).toHaveLength(1))
      const a = created[0]
      await act(async () => a.write(10))
      act(() => hook.result.current.a.seek(60_000, true))
      await act(async () => build())
      expect(hook.result.current.a.ready).toBe(true)

      let taken: boolean | undefined
      act(() => {
        taken = press(hook.result.current.a)
      })
      expect(taken).toBe(true)
      await waitFor(() => pressed(a))

      await act(async () => a.write(62))
      expect(a.currentTime).not.toBe(60)
    },
  )

  // CUE on a stopped deck moves its cue point to the nearest beat, which can lie past what is
  // decoded when a deck that let go of its file is read again: queued, it waits for that beat
  // instead of being dropped.
  it('holds a CUE queued on a deck read again until the beat it cues is decoded', async () => {
    const { hook, voice } = await decoding(9.9)
    await playing(hook)
    voice.run(7.9)
    act(() => hook.result.current.a.pause())
    act(() => {
      stopAuditionsOf(ga.path as string)
    })

    act(() => hook.result.current.a.cue())
    await waitFor(() => expect(created).toHaveLength(2))
    const again = created[1]
    await act(async () => again.write(9.9))
    expect(again.currentTime).toBeCloseTo(7.9, 6)
    expect(again.play).not.toHaveBeenCalled()

    await act(async () => again.write(10.1))
    expect(again.currentTime).toBe(8)
    await waitFor(() => expect(again.play).toHaveBeenCalledOnce())
  })

  // Nothing waits: a place not decoded yet has nothing to sound, so a move there is not taken,
  // and the same press a moment later, once it is decoded, is. With 10 s decoded the deck can
  // be sent up to 8 s, what it sounds from there decoded already.
  it('takes no move to a place not decoded yet, and takes it once it is', async () => {
    const { hook, voice } = await decoding(10)
    const a = () => hook.result.current.a
    expect(a().decodedMs).toBe(8000)
    const seeks = voice.seeks

    let taken: boolean | undefined
    act(() => {
      taken = a().seek(9000, true)
    })
    expect(taken).toBe(false)
    act(() => a().jumpHot(0))
    act(() => a().jumpCall(1))
    act(() => a().jump(32))

    expect(voice.seeks).toBe(seeks)
    expect(voice.play).not.toHaveBeenCalled()
    act(() => {
      taken = a().seek(8000, true)
    })
    expect(taken).toBe(true)
    expect(voice.currentTime).toBe(8)

    await act(async () => voice.write(60))
    await waitFor(() => expect(a().decodedMs).toBe(58_000))
    act(() => a().jumpHot(0))
    expect(voice.currentTime).toBe(45)
    await waitFor(() => expect(voice.play).toHaveBeenCalledOnce())

    await act(async () => voice.arrive())
    expect(a().decodedMs).toBe(Number.POSITIVE_INFINITY)
    act(() => a().seek(290_000, true))
    expect(voice.currentTime).toBe(290)
  })

  // CUE sends a playing deck back to its cue point: one left past what a decode started again
  // has reached (the file let go of for a save) is no place to send it, and the deck plays on.
  it('plays on when CUE would send it back to a cue point past what is decoded', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].arrive())
    act(() => hook.result.current.a.seek(200_000, true))
    await playing(hook)
    act(() => hook.result.current.a.seek(10_000, true))
    act(() => {
      stopAuditionsOf(ga.path ?? '')
    })
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => created[1].write(12))
    await waitFor(() => expect(created[1].play).toHaveBeenCalledOnce())

    act(() => hook.result.current.a.cue())

    expect(created[1].paused).toBe(false)
    expect(created[1].currentTime).toBe(10)
  })

  // CUE on a stopped deck moves its cue point to the beat nearest where it stands, which can lie
  // past what is decoded: the press is not taken, rather than preview from silence.
  it('takes no CUE on a stopped deck whose nearest beat lies past what is decoded', async () => {
    const { hook, voice } = await decoding(9.9)
    await playing(hook)
    voice.run(7.9)
    act(() => hook.result.current.a.pause())

    act(() => hook.result.current.a.cue())

    expect(voice.currentTime).toBe(7.9)
    expect(voice.play).toHaveBeenCalledOnce()
  })

  // A playing deck's hot cue and a click on the waveform go through the same move: past what is
  // decoded the deck plays on where it is.
  it('plays on where it is when a hot cue lies past what is decoded', async () => {
    const { hook, voice } = await decoding(10)
    await playing(hook)
    voice.run(3)

    act(() => hook.result.current.a.jumpHot(0))

    expect(voice.currentTime).toBe(3)
    expect(hook.result.current.a.playing).toBe(true)
  })

  // A loop going round reads up to its out: one set or stretched past what is decoded is not
  // taken, and the loop as it was plays on.
  it('takes no loop whose out lies past what is decoded', async () => {
    const { hook, voice } = await decoding(10)
    act(() => hook.result.current.a.loop())
    expect(voice.loop).toEqual({ start: 0, end: 4 })

    act(() => hook.result.current.a.setLoopBeats(32))

    expect(voice.loop).toEqual({ start: 0, end: 4 })
    expect(hook.result.current.a.loopState.beats).toBe(8)
    act(() => hook.result.current.a.loop())
    act(() => hook.result.current.a.seek(6000, true))
    act(() => hook.result.current.a.loop())
    expect(voice.loop).toBeNull()
    expect(hook.result.current.a.loopState.on).toBe(false)
  })

  // Lining the drops up sends the deck that follows to a drop of its own track, where the decode
  // may not be yet: pressed while either deck still decodes, it waits for both tracks whole and
  // lines them up then, as a try does, never half-done on what was decoded.
  it.each([
    ['following', 'gb'],
    ['leading', 'ga'],
  ])('lines the drops up once the %s deck still decoding is whole', async (_, decoding) => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => {
      hook.result.current.loadA(ga)
      hook.result.current.loadB(gb)
    })
    await waitFor(() => expect(created).toHaveLength(2))
    const whole = decoding === 'ga' ? 'gb' : 'ga'
    await act(async () => {
      await audioOf(whole).arrive()
      await audioOf(decoding).write(60)
    })
    act(() => hook.result.current.a.seek(25_000, true))
    const b = audioOf('gb')
    const seeks = b.seeks

    act(() => hook.result.current.alignDrops())
    expect(b.seeks).toBe(seeks)

    await act(async () => audioOf(decoding).arrive())
    expect(b.currentTime).toBeCloseTo(16, 0)
  })

  // A move made while lining up waits for the decode is the DJ's newer word, as for a try: the
  // drops are not lined up over it.
  it('lines up no drops a move made meanwhile overruled', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => {
      hook.result.current.loadA(ga)
      hook.result.current.loadB(gb)
    })
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => {
      await audioOf('ga').arrive()
      await audioOf('gb').write(60)
    })
    act(() => hook.result.current.a.seek(25_000, true))
    act(() => hook.result.current.alignDrops())
    act(() => hook.result.current.b.seek(3000, true))

    await act(async () => audioOf('gb').arrive())
    expect(audioOf('gb').currentTime).toBeCloseTo(3, 1)
  })

  // A try or a lining up overruled while it waits for one deck's whole track ends there: it
  // read the other deck's file again, let go of meanwhile, for nothing.
  it.each([
    ['a try', (hook: { result: { current: MixDecks } }) => hook.result.current.tryMix(seed, cand)],
    [
      'lining the drops up',
      (hook: { result: { current: MixDecks } }) => hook.result.current.alignDrops(),
    ],
  ])('reads no deck again for %s overruled while it waited', async (_, ask) => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(seed))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => audioOf('seed').write(10))
    act(() => hook.result.current.loadB(cand))
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => audioOf('cand').arrive())
    act(() => ask(hook))
    act(() => {
      stopAuditionsOf(cand.path as string)
    })

    await act(async () => audioOf('seed').arrive())

    expect(created).toHaveLength(2)
  })

  // «Probar la mezcla» lines both decks up on their drops, places the decode may not have
  // reached: it waits for both tracks whole, as it always did.
  it('starts a try only once both tracks are decoded whole', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.tryMix(seed, cand))
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => {
      for (const v of created) await v.write(10)
    })
    expect(hook.result.current.a.ready).toBe(true)
    expect(hook.result.current.b.ready).toBe(true)

    await act(async () => audioOf('seed').arrive())
    expect(audioOf('seed').play).not.toHaveBeenCalled()
    expect(audioOf('cand').play).not.toHaveBeenCalled()
    await act(async () => audioOf('cand').arrive())

    await waitFor(() => expect(heardOnB(hook.result.current)).toBe('cand'))
    expect(audioOf('seed').play).toHaveBeenCalled()
  })

  // The small player's track comes into A where the small player stands as A's whole track is
  // decoded: it sounds on until then, so the DJ hears no wait, and A takes it where it went.
  it('hands the small player over where it stands once A has decoded the whole track', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    const done = vi.fn()
    let seconds = 30
    act(() => hook.result.current.handOver(ga, () => ({ seconds, playing: true }), done))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.write(10))
    await act(async () => a.write(33))
    expect(done).not.toHaveBeenCalled()
    seconds = 31

    await act(async () => a.arrive())

    expect(done).toHaveBeenCalledOnce()
    expect(a.currentTime).toBe(31)
    expect(a.play).toHaveBeenCalledOnce()
  })

  // A queued CALL or beat jump looks again on every read of the decode while its place is not
  // decoded: each look counted as the DJ pressing again, and a try asked for meanwhile was
  // dropped.
  it.each([
    ['CALL', cand, (b: MixDecks['b']) => b.jumpCall(1)],
    ['beat jump', track('gc', 150), (b: MixDecks['b']) => b.jump(32)],
  ] as const)(
    'starts a try asked for while a queued %s waits for its place',
    async (_, candidate, move) => {
      const createDeckVoice = vi.mocked(
        (await import('../lib/deckEngine/deckVoice')).createDeckVoice,
      )
      let build = () => {}
      createDeckVoice.mockImplementationOnce(
        (_ctx, pcm) =>
          new Promise((resolve) => {
            build = () => resolve((pcm as unknown as { voice: never }).voice)
          }),
      )
      const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
      act(() => hook.result.current.loadB(candidate))
      await waitFor(() => expect(created).toHaveLength(1))
      const b = created[0]
      await act(async () => b.write(9.9))
      act(() => move(hook.result.current.b))
      await act(async () => build())

      act(() => hook.result.current.tryMix({ ...seed, path: null }, candidate))
      await act(async () => b.write(50))
      await act(async () => b.write(92))

      await waitFor(() => expect(b.play).toHaveBeenCalledOnce())
    },
  )

  // A try without a seed only starts the candidate from its start, which is decoded two seconds
  // in: waiting for the whole track kept it silent for as long as the decode took.
  it('starts a try without a seed as soon as the candidate can play', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.tryMix({ ...seed, path: null }, cand))
    await waitFor(() => expect(created).toHaveLength(1))

    await act(async () => created[0].write(10))

    expect(created[0].currentTime).toBe(0)
    await waitFor(() => expect(created[0].play).toHaveBeenCalledOnce())
  })

  // What the DJ did with the candidate before it could play is not undone from its start.
  it('starts no try without a seed once the DJ moved the candidate before it could play', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.tryMix({ ...seed, path: null }, cand))
    await waitFor(() => expect(created).toHaveLength(1))
    act(() => hook.result.current.b.seek(5000, true))

    await act(async () => created[0].write(10))

    expect(created[0].currentTime).toBe(5)
    expect(created[0].play).not.toHaveBeenCalled()
  })

  // A try waits for both tracks whole. A deck that let go of its file meanwhile is read again
  // only on its next use, which is the DJ's: the try is over, or it lined the pair up then,
  // long after, out of nowhere.
  it('drops a try waiting for a whole track once that deck lets go of its file', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.tryMix(seed, cand))
    await waitFor(() => expect(created).toHaveLength(2))
    const [a, b] = created
    await act(async () => a.write(10))
    await act(async () => b.arrive())
    act(() => {
      stopAuditionsOf(seed.path as string)
    })

    act(() => hook.result.current.a.loop())
    await waitFor(() => expect(created).toHaveLength(3))
    await act(async () => created[2].arrive())

    expect(created[2].play).not.toHaveBeenCalled()
    expect(b.play).not.toHaveBeenCalled()
  })

  // A try queued on a deck that could not play yet is over once that deck lets go of its file:
  // read again on the DJ's next use, it lined the pair up then, out of nowhere.
  it('drops a try queued on a deck that lets go of its file before it could play', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.tryMix(seed, cand))
    await waitFor(() => expect(created).toHaveLength(2))
    const [, b] = created
    await act(async () => b.arrive())
    act(() => {
      stopAuditionsOf(seed.path as string)
    })

    act(() => hook.result.current.a.loop())
    await waitFor(() => expect(created).toHaveLength(3))
    await act(async () => created[2].arrive())

    expect(created[2].play).not.toHaveBeenCalled()
    expect(b.play).not.toHaveBeenCalled()
  })

  // The small player's track handed over again before the first lead came: that lead, arriving
  // last, is of a hand-over gone, and only the latest one lands.
  it('lands the latest hand-over whatever order the leads come in', async () => {
    const leads: ((ms: number) => void)[] = []
    window.api.cues.auditionLead = vi.fn(
      () => new Promise<number>((resolve) => leads.push(resolve)),
    )
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    const first = vi.fn()
    const second = vi.fn()
    act(() => hook.result.current.handOver(ga, () => ({ seconds: 30, playing: true }), first))
    act(() => hook.result.current.handOver(ga, () => ({ seconds: 30, playing: true }), second))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => leads[1](0))
    await act(async () => leads[0](0))

    await act(async () => created[0].arrive())

    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledOnce()
    expect(created[0].currentTime).toBe(30)
  })

  // A already holding the track can have let go of its file, for a conversion: nothing is read
  // until the deck is used, and the hand-over waited for a decode no one started. Read again,
  // it is not ready until it lands, as any A taking the small player's track.
  it('reads the track again to hand the small player over to an A that let go of it', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].arrive())
    act(() => {
      stopAuditionsOf(ga.path as string)
    })
    const done = vi.fn()

    act(() => hook.result.current.handOver(ga, () => ({ seconds: 30, playing: true }), done))
    await waitFor(() => expect(created).toHaveLength(2))
    expect(hook.result.current.a.ready).toBe(false)
    await act(async () => created[1].arrive())

    expect(done).toHaveBeenCalledOnce()
    expect(hook.result.current.a.ready).toBe(true)
    expect(created[1].currentTime).toBe(30)
    act(() => hook.result.current.a.pause())
    act(() => hook.result.current.a.play())
    expect(created).toHaveLength(2)
  })

  // The small player sounds on until A takes over, so A waiting for its whole track costs the DJ
  // nothing: an A already playable while it decodes is held all the same, or a press on it
  // fought the small player, and it lands only once the decode ends, before what was pressed.
  it('holds an A already playable while it decodes until its whole track is decoded', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.write(10))
    expect(hook.result.current.a.ready).toBe(true)
    const done = vi.fn()

    act(() => hook.result.current.handOver(ga, () => ({ seconds: 5, playing: false }), done))
    expect(hook.result.current.a.ready).toBe(false)
    act(() => hook.result.current.a.play())
    await act(async () => a.write(33))
    expect(done).not.toHaveBeenCalled()
    expect(a.play).not.toHaveBeenCalled()
    expect(hook.result.current.a.ready).toBe(false)

    await act(async () => a.arrive())
    expect(done).toHaveBeenCalledOnce()
    expect(a.currentTime).toBe(5)
    await waitFor(() => expect(a.play).toHaveBeenCalledOnce())
    expect(hook.result.current.a.ready).toBe(true)
  })

  // An A that holds the whole track already has nothing to wait for: it takes the small player
  // over at once.
  it('hands the small player over at once to an A that holds the whole track', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.arrive())
    const done = vi.fn()

    await act(async () =>
      hook.result.current.handOver(ga, () => ({ seconds: 30, playing: true }), done),
    )

    expect(done).toHaveBeenCalledOnce()
    expect(a.currentTime).toBe(30)
    expect(a.play).toHaveBeenCalledOnce()
    expect(hook.result.current.a.ready).toBe(true)
  })

  // Closing the small player or reading where it stands can fail as A lands: logged, A is still
  // a deck that can play, and what was pressed on it meanwhile runs, or A stayed dead for good.
  it.each([
    [
      'closing the small player',
      () => ({ seconds: 30, playing: false }),
      () => {
        throw new Error('small player gone')
      },
    ],
    [
      'reading where the small player stands',
      () => {
        throw new Error('small player gone')
      },
      () => {},
    ],
  ])('readies A when %s fails as A lands', async (_, from, done) => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.handOver(ga, from, done))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.write(10))
    act(() => hook.result.current.a.play())

    await act(async () => a.arrive())

    expect(window.api.logError).toHaveBeenCalledWith(expect.stringContaining('small player gone'))
    expect(hook.result.current.a.ready).toBe(true)
    await waitFor(() => expect(a.play).toHaveBeenCalledOnce())
  })

  // A ready A with the small player still sounding beside it plays the track twice: the small
  // player closes as A takes the track, whatever failed while A was put in its place.
  it('closes the small player when reading where it stands fails as A lands', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    const done = vi.fn()
    act(() =>
      hook.result.current.handOver(
        ga,
        () => {
          throw new Error('small player gone')
        },
        done,
      ),
    )
    await waitFor(() => expect(created).toHaveLength(1))

    await act(async () => created[0].arrive())

    expect(done).toHaveBeenCalledOnce()
    expect(hook.result.current.a.ready).toBe(true)
  })

  // The same for an A that holds the whole track already, which lands as the hand-over is made.
  it('readies an A holding the whole track when closing the small player fails', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].arrive())

    await act(async () =>
      hook.result.current.handOver(
        ga,
        () => ({ seconds: 30, playing: false }),
        () => {
          throw new Error('small player gone')
        },
      ),
    )

    expect(window.api.logError).toHaveBeenCalledWith(expect.stringContaining('small player gone'))
    expect(hook.result.current.a.ready).toBe(true)
    expect(created[0].currentTime).toBe(30)
  })

  // A waiting for the small player is a deck still loading: nothing on it can be pressed until it
  // takes the track over, once its whole track is decoded. A pad or CUE taken meanwhile fought
  // the small player, sounding the track twice or cutting it.
  it('keeps A not ready until it takes the small player over', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    const done = vi.fn()
    act(() => hook.result.current.handOver(ga, () => ({ seconds: 30, playing: true }), done))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.write(10))
    expect(hook.result.current.a.ready).toBe(false)
    await act(async () => a.write(33))
    expect(hook.result.current.a.ready).toBe(false)

    await act(async () => a.arrive())

    expect(done).toHaveBeenCalledOnce()
    expect(hook.result.current.a.ready).toBe(true)
  })

  // The small player is what the DJ hears until A takes over: A lands as it is then, paused if
  // the DJ paused it meanwhile.
  it('takes the small player over paused when it is paused as A lands', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    const done = vi.fn()
    let playing = true
    act(() => hook.result.current.handOver(ga, () => ({ seconds: 30, playing }), done))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.write(10))
    playing = false

    await act(async () => a.arrive())

    expect(done).toHaveBeenCalledOnce()
    expect(a.currentTime).toBe(30)
    expect(a.play).not.toHaveBeenCalled()
  })

  // A that lost its track while it waited has nothing to take over with: the small player
  // sounds on, and A is a deck that let go, read again on the next use and never sent to the
  // small player's place, which went on without it.
  it.each([
    ['its decode fails', (a: FakeVoice) => a.fail()],
    [
      'it lets go of its file',
      async () => {
        stopAuditionsOf(ga.path as string)
      },
    ],
  ] as const)('drops the hand-over, the small player sounding on, when %s', async (_, lose) => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}, vi.fn()), { wrapper })
    const done = vi.fn()
    act(() => hook.result.current.handOver(ga, () => ({ seconds: 30, playing: true }), done))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].write(10))
    await act(async () => lose(created[0]))
    expect(hook.result.current.a.ready).toBe(true)

    act(() => hook.result.current.a.play())
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => created[1].arrive())

    expect(done).not.toHaveBeenCalled()
    expect(created[1].currentTime).not.toBe(30)
    await waitFor(() => expect(created[1].play).toHaveBeenCalled())
  })

  // A try with the small player's track as its seed takes A for the try: the small player
  // closes, or it played the track under the pair lined up.
  it('ends the hand-over and closes the small player when a try takes its track on A', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    const done = vi.fn()
    act(() => hook.result.current.handOver(ga, () => ({ seconds: 30, playing: true }), done))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.write(10))

    act(() => hook.result.current.tryMix(ga, gb))
    expect(done).toHaveBeenCalledOnce()
    expect(hook.result.current.a.ready).toBe(true)
    await act(async () => a.arrive())
    act(() => hook.result.current.loadA(gb))

    expect(done).toHaveBeenCalledOnce()
    expect(a.currentTime).not.toBe(30)
  })

  // A try on the small player's track is the DJ's newest word: what was pressed on A while it
  // waited for the small player never runs, or PLAY started A under the try as it lined up.
  it.each([
    ['playable while it decodes', 10],
    ['still reading its first seconds', 0],
  ])(
    'runs nothing pressed on an A %s during the hand-over when a try takes its track',
    async (_, written) => {
      window.api.cues.auditionLead = vi.fn(async () => 0)
      const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
      act(() => hook.result.current.handOver(ga, () => ({ seconds: 30, playing: false }), vi.fn()))
      await waitFor(() => expect(created).toHaveLength(1))
      const a = created[0]
      if (written) await act(async () => a.write(written))
      act(() => hook.result.current.a.play())

      act(() => hook.result.current.tryMix(ga, gb))
      await act(async () => a.write(40))

      expect(a.play).not.toHaveBeenCalled()
    },
  )

  // A try on another seed closes the A the small player was handing over to: what was pressed on
  // that A while it waited goes with it, or PLAY sounded the old track a moment under the try.
  it('sounds nothing from the A a try on another seed takes over', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.handOver(ga, () => ({ seconds: 30, playing: false }), vi.fn()))
    await waitFor(() => expect(created).toHaveLength(1))
    const old = created[0]
    await act(async () => old.write(10))
    act(() => hook.result.current.a.play())

    act(() => hook.result.current.tryMix(seed, cand))
    await act(async () => {})

    expect(old.play).not.toHaveBeenCalled()
  })

  it('leaves the hand-over going on a move on B', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    const done = vi.fn()
    act(() => hook.result.current.loadB(gb))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].arrive())
    act(() => hook.result.current.handOver(ga, () => ({ seconds: 200, playing: true }), done))
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => created[1].write(10))

    act(() => hook.result.current.b.seek(5000, true))
    act(() => hook.result.current.b.play())

    expect(done).not.toHaveBeenCalled()
  })

  // The small player starting pauses the decks so the two never sound together: A waiting for
  // its place is not playing yet, so the hand-over goes on and lands as the small player plays.
  it('keeps a hand-over waiting when the small player starts and pauses the decks', async () => {
    window.api.cues.auditionLead = vi.fn(async () => 0)
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    const done = vi.fn()
    act(() => hook.result.current.handOver(ga, () => ({ seconds: 30, playing: true }), done))
    await waitFor(() => expect(created).toHaveLength(1))
    const a = created[0]
    await act(async () => a.write(10))

    act(() => {
      hook.result.current.a.pause()
      hook.result.current.b.pause()
    })
    expect(done).not.toHaveBeenCalled()

    await act(async () => a.arrive())
    expect(done).toHaveBeenCalledOnce()
    expect(a.currentTime).toBe(30)
    expect(a.play).toHaveBeenCalledOnce()
  })

  // A loop kept through a re-read of the track is put on the new voice only once its end is
  // decoded: cut to what was decoded it went round a part of the loop the DJ never set, and with
  // no length known it went round silence. Until then the deck plays straight on towards it.
  it.each([
    ['of a known length', ga],
    ['whose length nothing read', track('nolen', 120)],
  ])('puts a loop on a track read again %s only once its end is decoded', async (_, read) => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(read))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].arrive())
    act(() => hook.result.current.a.seek(60_000, true))
    act(() => hook.result.current.a.loop())
    expect(created[0].loop).toEqual({ start: 60, end: 64 })
    act(() => {
      stopAuditionsOf(read.path as string)
    })

    act(() => hook.result.current.a.play())
    await waitFor(() => expect(created).toHaveLength(2))
    const again = created[1]
    await act(async () => again.write(62))
    expect(again.loop).toBeNull()
    expect(hook.result.current.a.loopState.on).toBe(true)
    await act(async () => again.write(65.9))
    expect(again.loop).toBeNull()

    await act(async () => again.write(66))
    expect(again.loop).toEqual({ start: 60, end: 64 })
    const set = again.setLoop.mock.calls.length
    await act(async () => again.write(70))
    expect(again.setLoop).toHaveBeenCalledTimes(set)
  })

  // A loop whose end lies in the track's last seconds is decoded only as the decode ends.
  it('puts a loop kept through a re-read on the voice as the decode ends', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(ga))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => created[0].arrive())
    act(() => hook.result.current.a.seek(60_000, true))
    act(() => hook.result.current.a.loop())
    act(() => {
      stopAuditionsOf(ga.path as string)
    })
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(created).toHaveLength(2))
    const again = created[1]
    await act(async () => again.write(65))
    expect(again.loop).toBeNull()

    await act(async () => again.arrive())
    expect(again.loop).toEqual({ start: 60, end: 64 })
  })

  // A collection's length can be short of the track: the decode outgrows the buffer the deck
  // plays and ends in one of its own. The deck takes the whole track where it is, playing on,
  // and nothing keeps the first buffer or the voice on it.
  it('swaps in a voice on the whole track where the deck is, playing on, when the decode outgrew its buffer', async () => {
    const { hook, voice } = await decoding(10)
    await playing(hook)
    voice.run(5)

    let whole: FakeVoice | undefined
    await act(async () => {
      whole = await voice.outgrow()
    })

    expect(voice.dispose).toHaveBeenCalledOnce()
    expect(whole?.made).toBe(true)
    expect(whole?.currentTime).toBe(5)
    expect(whole?.play).toHaveBeenCalledOnce()
    expect(chainOf(whole as FakeVoice)).not.toHaveLength(0)
    expect(hook.result.current.a.playing).toBe(true)
    expect(hook.result.current.a.decodedMs).toBe(Number.POSITIVE_INFINITY)
    act(() => hook.result.current.a.seek(200_000, true))
    expect(whole?.currentTime).toBe(200)
    expect(voice.currentTime).toBe(5)
  })

  // What waited for the whole track runs once the swapped-in voice is where the deck left off:
  // a try that stops A as it lands had A started again by the swap, under the candidate.
  it('leaves A stopped by a try that lands as the whole track is swapped in', async () => {
    const { hook, voice } = await decoding(10)
    await playing(hook)
    act(() => hook.result.current.tryMix(ga, track('bare', 120)))
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => created[1].arrive())

    let whole: FakeVoice | undefined
    await act(async () => {
      whole = await voice.outgrow()
    })

    await waitFor(() => expect(created[1].play).toHaveBeenCalled())
    expect(whole?.paused).toBe(true)
    expect(hook.result.current.a.playing).toBe(false)
  })

  // What waited for the whole track can fail as it runs: logged, and what waited after it still
  // runs, or a failing try left the deck's other waits hanging.
  it('logs a try that fails as the seed lands whole', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => hook.result.current.loadA(seed))
    await waitFor(() => expect(created).toHaveLength(1))
    await act(async () => audioOf('seed').write(10))
    act(() => hook.result.current.tryMix(seed, cand))
    await waitFor(() => expect(created).toHaveLength(2))
    await act(async () => audioOf('cand').arrive())
    Object.defineProperty(audioOf('cand'), 'currentTime', {
      get: () => 0,
      set: () => {
        throw new Error('voice gone')
      },
    })

    await act(async () => audioOf('seed').arrive())

    expect(window.api.logError).toHaveBeenCalledWith(expect.stringContaining('voice gone'))
  })

  // PLAY pressed while the mixer wakes waits for it: the whole track swapped in meanwhile is the
  // one that starts, not the voice let go of with the swap, which would play nothing.
  it('starts the whole track when it was swapped in while PLAY waited for the mixer', async () => {
    const { hook, voice } = await decoding(10)
    const ctx = contexts[0]
    ctx.state = 'suspended'
    let resumed = () => {}
    ctx.resume = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resumed = () => {
            ctx.state = 'running'
            resolve()
          }
        }),
    )
    act(() => hook.result.current.a.play())
    let whole: FakeVoice | undefined
    await act(async () => {
      whole = await voice.outgrow()
    })

    await act(async () => resumed())

    expect(voice.play).not.toHaveBeenCalled()
    expect(whole?.play).toHaveBeenCalledOnce()
    expect(chainOf(whole as FakeVoice)).not.toHaveLength(0)
    expect(hook.result.current.a.playing).toBe(true)
  })

  it('swaps in the whole track stopped where the deck stood when it was not playing', async () => {
    const { hook, voice } = await decoding(10)
    act(() => hook.result.current.a.seek(6000, true))

    let whole: FakeVoice | undefined
    await act(async () => {
      whole = await voice.outgrow()
    })

    expect(whole?.currentTime).toBe(6)
    expect(whole?.play).not.toHaveBeenCalled()
    expect(hook.result.current.a.playing).toBe(false)
  })

  // Said to fit, a set ran past what a deck holds in memory: it streams from the file from where
  // the deck is, on the element's own lead and without key lock, as a set known long does.
  it('streams a track found too long for memory once the deck plays it, where it is and playing on', async () => {
    vi.mocked(window.api.cues.auditionLead).mockResolvedValue(0)
    const { hook, voice } = await decoding(10)
    await playing(hook)
    voice.run(5)

    await act(async () => voice.fail(new TooLongForMemory('over what a deck holds')))
    const element = created.at(-1) as FakeVoice
    expect(element.path).toBe(mediaUrl(ga.path ?? ''))
    await act(async () => element.arrive())

    expect(voice.dispose).toHaveBeenCalledOnce()
    expect(element.currentTime).toBe(5)
    expect(element.play).toHaveBeenCalledOnce()
    expect(hook.result.current.a.keyLockAvailable).toBe(false)
  })

  // The stream's lead and its lack of key lock are the deck's only once the stream plays: one
  // that never came leaves the deck on the decoded track's lead and place, not the two mixed.
  it("keeps the decoded track's lead and key lock when the stream that was to replace it fails", async () => {
    const { hook, voice } = await decoding(10)
    await playing(hook)
    voice.run(5)

    await act(async () => voice.fail(new TooLongForMemory('over what a deck holds')))
    expect(hook.result.current.a.keyLockAvailable).toBe(true)
    await act(async () => (created.at(-1) as FakeVoice).fail(new Error('NAS gone')))

    expect(hook.result.current.a.position()).toBe(5000)
    expect(hook.result.current.a.keyLockAvailable).toBe(true)
  })

  // The NAS dropping out under a deck already playing what was decoded: the file is gone, as for
  // a streamed deck, said out loud and tried again on the next use.
  it('stops and reports a deck whose decode fails once it plays', async () => {
    const { hook, voice, onMissing } = await decoding(10)
    await playing(hook)

    await act(async () => voice.fail(new Error('NAS gone')))

    expect(onMissing).toHaveBeenCalledWith(ga)
    expect(window.api.logError).toHaveBeenCalledWith(
      expect.stringMatching(/ga\.wav stopped reading.*NAS gone/),
    )
    expect(hook.result.current.a.playing).toBe(false)
    expect(voice.dispose).toHaveBeenCalledOnce()
  })

  // A save landing over the file lets go of the decode in main: nothing is missing, and the deck
  // decodes it again on PLAY.
  it('lets go without a word of a deck whose decode main let go of once it was ready', async () => {
    const { hook, voice, onMissing } = await decoding(10)

    await act(async () => voice.fail(new DecodeLetGo('let go of for a write')))

    expect(onMissing).not.toHaveBeenCalled()
    expect(window.api.logError).not.toHaveBeenCalled()
    expect(voice.dispose).toHaveBeenCalledOnce()
    act(() => hook.result.current.a.play())
    await waitFor(() => expect(created).toHaveLength(2))
  })

  // A track found too long for memory streams from its file, which can be gone by then: that
  // is the file missing, told to the DJ as on a first read, not a voice the app failed to build.
  it('tells the DJ the file is missing when the stream it was found too long for cannot read it', async () => {
    vi.mocked(window.api.cues.auditionLead).mockResolvedValue(0)
    const { hook, voice, onMissing } = await decoding(10)
    await playing(hook)

    await act(async () => voice.fail(new TooLongForMemory('over what a deck holds')))
    const element = created.at(-1) as FakeVoice
    await act(async () => element.fail(new Error('file gone')))

    expect(onMissing).toHaveBeenCalledOnce()
    expect(window.api.logError).toHaveBeenCalledWith(
      expect.stringMatching(/ga\.wav could not be loaded.*file gone/),
    )
  })

  // The element's lead comes from the app, not the file: its failing is no file missing.
  it('blames no file when the lead of the stream a track was found too long for cannot be read', async () => {
    vi.mocked(window.api.cues.auditionLead).mockRejectedValue(new Error('no lead'))
    const { hook, voice, onMissing } = await decoding(10)
    await playing(hook)

    await act(async () => voice.fail(new TooLongForMemory('over what a deck holds')))

    expect(onMissing).not.toHaveBeenCalled()
    expect(window.api.logError).toHaveBeenCalledWith(
      expect.stringMatching(/no voice could be built for .*ga\.wav/),
    )
  })

  // The whole track not becoming a voice is the app's fault, not the file's.
  it('logs a whole voice that cannot be built after the decode outgrew its buffer, and lets go without blaming the file', async () => {
    const { voice, onMissing } = await decoding(10)
    const createDeckVoice = vi.mocked((await import('../lib/deckEngine/deckVoice')).createDeckVoice)
    createDeckVoice.mockRejectedValueOnce(new Error('worklet failed to load'))

    await act(async () => {
      await voice.outgrow()
    })

    expect(onMissing).not.toHaveBeenCalled()
    expect(window.api.logError).toHaveBeenCalledWith(
      expect.stringMatching(/no voice could be built for .*ga\.wav.*worklet failed to load/),
    )
    expect(voice.dispose).toHaveBeenCalledOnce()
  })
})
