// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CollectionTrack, TrackCueRow } from '../../../shared/types'
import { holdForAudition, stopAuditionsOf } from '../lib/auditionHolds'
import { mixPlan } from '../lib/mixTest'
import { useMixDecks } from './useMixDecks'

class FakeAudio {
  paused = true
  volume = 1
  currentTime = 0
  playbackRate = 1
  preservesPitch = false
  onended: (() => void) | null = null
  onloadedmetadata: (() => void) | null = null
  onerror: (() => void) | null = null
  play = vi.fn(async () => {
    this.paused = false
  })
  pause = vi.fn(() => {
    this.paused = true
  })
  load = vi.fn()
  removeAttribute = vi.fn((name: string) => {
    if (name === 'src') this.src = ''
  })
  constructor(public src: string) {
    created.push(this)
  }
}

let created: FakeAudio[] = []
let rafQueue: FrameRequestCallback[] = []

const cue = (ms: number, kind: number): TrackCueRow => ({
  id: `${ms}-${kind}`,
  ms,
  kind,
  color: null,
})
const beats = (everyMs: number, bpm: number) =>
  Array.from({ length: 1000 }, (_, i) => ({ ms: i * everyMs, beat: (i % 4) + 1, bpm }))

interface Read {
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
}
let leads: Record<string, number> = {}

beforeEach(() => {
  created = []
  rafQueue = []
  leads = {}
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => rafQueue.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})
  window.api = {
    cues: {
      trackCues: vi.fn(async (id: string) => READS[id] ?? { cues: [] }),
      auditionLead: vi.fn(async (id: string) => leads[id] ?? 0),
    },
  } as unknown as typeof window.api
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const track = (contentId: string, bpm: number): CollectionTrack => ({
  contentId,
  path: `/m/${contentId}.wav`,
  title: contentId,
  artist: '',
  bpm,
})
const seed = track('seed', 140)
const cand = track('cand', 137)
const ga = track('ga', 120)
const gb = track('gb', 150)

const audioOf = (id: string) =>
  created.filter((a) => a.src.includes(`${id}.wav`)).at(-1) as FakeAudio
const frame = () =>
  act(() => {
    for (const cb of rafQueue.splice(0)) cb(0)
  })

async function loaded(a = ga, b = gb, onStart = () => {}) {
  const hook = renderHook(() => useMixDecks(a, onStart))
  act(() => hook.result.current.load(b))
  await waitFor(() => expect(created).toHaveLength(2))
  act(() => {
    for (const el of created) el.onloadedmetadata?.()
  })
  await waitFor(() => expect(hook.result.current.b.track?.contentId).toBe(b.contentId))
  return hook
}

async function startMix(other = cand, onStart = () => {}) {
  const hook = renderHook(() => useMixDecks(seed, onStart))
  act(() => hook.result.current.mix(other))
  await waitFor(() => expect(created.length).toBeGreaterThan(1))
  act(() => {
    for (const el of created) el.onloadedmetadata?.()
  })
  await waitFor(() => expect(hook.result.current.playingId).toBe(other.contentId))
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

  // The view draws both tracks with their cues and beats, and the tempo B is brought to.
  // Full screen shows the editor track's wave and cues before anything plays or any
  // candidate is there to load, so the DJ sees where the track breaks from the start.
  it('opens the editor track alone when there is no candidate to load', async () => {
    const hook = renderHook(() => useMixDecks(ga, () => {}))
    act(() => hook.result.current.load(undefined))
    await waitFor(() => expect(hook.result.current.a.durationMs).toBe(300_000))
    expect(created).toHaveLength(1)
    expect(hook.result.current.b.track).toBeUndefined()
  })

  // The full screen loads the candidate a row's ▶ has just started mixing; loading it again
  // before its cues are read must not tear down the mix on its way.
  it('keeps the candidate on its way when it is loaded again', async () => {
    const hook = renderHook(() => useMixDecks(seed, () => {}))
    act(() => {
      hook.result.current.mix(cand)
      hook.result.current.load(cand)
    })
    await waitFor(() => expect(created).toHaveLength(2))
    act(() => {
      for (const el of created) el.onloadedmetadata?.()
    })
    await waitFor(() => expect(hook.result.current.playingId).toBe('cand'))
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

  // Sync brings B to A's tempo; off, B keeps its own and the DJ rides it by ear.
  it('plays B at the tempo of A with sync, at its own without', async () => {
    const hook = await loaded()
    expect(audioOf('gb').playbackRate).toBeCloseTo(0.8, 6)
    expect(hook.result.current.b.rate).toBeCloseTo(0.8, 6)
    act(() => hook.result.current.setSync(false))
    expect(audioOf('gb').playbackRate).toBe(1)
    expect(hook.result.current.b.rate).toBe(1)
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

  it('leaves B alone without sync, and stops looking once a deck stops', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    act(() => hook.result.current.a.pause())
    frame()
    expect(rafQueue).toHaveLength(0)
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.setSync(false))
    a.currentTime = 20
    b.currentTime = 3
    frame()
    expect(b.currentTime).toBe(3)
    expect(rafQueue).toHaveLength(0)
  })

  // The crossfader: in the middle both are full, as on a mixer, and each end silences the
  // other deck.
  it('blends the two with the crossfader, both full in the middle', async () => {
    const hook = await loaded()
    const [a, b] = [audioOf('ga'), audioOf('gb')]
    expect([a.volume, b.volume]).toEqual([1, 1])
    act(() => hook.result.current.setFade(0))
    expect([a.volume, b.volume]).toEqual([1, 0])
    act(() => hook.result.current.setFade(0.75))
    expect([a.volume, b.volume]).toEqual([0.5, 1])
  })

  it('lets B change key with its tempo when key lock is off', async () => {
    const hook = await loaded()
    expect(audioOf('gb').preservesPitch).toBe(true)
    act(() => hook.result.current.setKeyLock(false))
    expect(audioOf('gb').preservesPitch).toBe(false)
  })

  // A file that fails or ends takes only its own deck down; the other keeps the music going.
  it('stops only the deck whose file ends or fails', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.play())
    act(() => hook.result.current.b.play())
    await waitFor(() => expect(hook.result.current.b.playing).toBe(true))
    act(() => audioOf('gb').onended?.())
    expect(hook.result.current.b.playing).toBe(false)
    expect(hook.result.current.a.playing).toBe(true)
    expect(audioOf('ga').paused).toBe(false)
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
    expect(b.src).toBe('')
    expect(hook.result.current.b.playing).toBe(false)
    act(() => hook.result.current.b.play())
    expect(b.src).toContain('gb.wav')
    act(() => b.onloadedmetadata?.())
    expect(b.currentTime).toBe(12)
    expect(b.paused).toBe(false)
  })
})

describe('useMixDecks: the play of both decks', () => {
  // Full screen there is one play: what the DJ tries is the two tracks breaking together, so
  // with nothing moved yet both start the bars before their first drops.
  it('starts both the bars before their drops when the DJ has moved neither', async () => {
    const hook = await loaded()
    act(() => hook.result.current.toggle())
    await waitFor(() => expect(hook.result.current.playing).toBe(true))
    const plan = mixPlan(
      { dropMs: 30_000, bpm: 120, leadMs: 0 },
      { dropMs: 20_000, bpm: 150, leadMs: 0 },
      16,
    )
    expect(audioOf('ga').paused).toBe(false)
    expect(audioOf('gb').paused).toBe(false)
    expect(audioOf('ga').currentTime).toBeCloseTo(plan.startA)
    expect(audioOf('gb').currentTime).toBeCloseTo(plan.startB)
  })

  // Once the DJ has placed the decks with cues, CALLs or the waves, that placement is the mix
  // they want to hear: the play must not throw it away.
  it('starts both from where the DJ left them', async () => {
    const hook = await loaded()
    act(() => hook.result.current.a.seek(10_000))
    act(() => hook.result.current.b.seek(40_000))
    act(() => hook.result.current.toggle())
    await waitFor(() => expect(hook.result.current.playing).toBe(true))
    expect(audioOf('ga').currentTime).toBeCloseTo(10)
    expect(audioOf('gb').currentTime).toBeCloseTo(40)
  })

  // The same button stops the pair, so the DJ never hunts for the deck still playing.
  it('stops both with the same button', async () => {
    const hook = await loaded()
    act(() => hook.result.current.toggle())
    await waitFor(() => expect(hook.result.current.playing).toBe(true))
    act(() => hook.result.current.toggle())
    expect(audioOf('ga').paused).toBe(true)
    expect(audioOf('gb').paused).toBe(true)
    expect(hook.result.current.playing).toBe(false)
  })
})

describe('useMixDecks: mix', () => {
  // The DJ wants to hear whether the two break well together: both play at once, B at the
  // editor track's tempo with its key kept, each from 16 bars before its drop, so the drops
  // land on the same beat.
  it('plays both tracks so their drops land together, B at the editor tempo', async () => {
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

  it('stops both with the same button', async () => {
    const hook = await startMix()
    act(() => hook.result.current.mix(cand))
    expect(created.every((a) => a.paused)).toBe(true)
    expect(hook.result.current.playingId).toBeNull()
  })

  // Without a drop on both sides there is nothing to line up: B is heard alone from its
  // start rather than the button doing nothing.
  it('plays B alone from its start when a drop is missing', async () => {
    await startMix(track('bare', 137))
    expect(audioOf('bare').currentTime).toBe(0)
    expect(audioOf('bare').paused).toBe(false)
    expect(audioOf('seed').paused).toBe(true)
  })

  it('stops and lets go of both decks when the editor moves to another track', async () => {
    const onStart = () => {}
    let current = seed
    const hook = renderHook(() => useMixDecks(current, onStart))
    act(() => hook.result.current.mix(cand))
    await waitFor(() => expect(created).toHaveLength(2))
    act(() => {
      for (const el of created) el.onloadedmetadata?.()
    })
    await waitFor(() => expect(hook.result.current.playingId).toBe('cand'))
    current = track('other', 140)
    hook.rerender()
    expect(created.every((a) => a.paused && a.src === '')).toBe(true)
    expect(hook.result.current.playingId).toBeNull()
    expect(hook.result.current.b.track).toBeUndefined()
  })

  const runUp = (bars: number) => (bars * 4 * 60) / 140

  // The run-up is the DJ's: 32, 16 or 8 bars before the drop, the way they would cue it.
  it('starts again from the bars the DJ picks, still breaking together', async () => {
    const hook = await startMix()
    const [a, b] = [audioOf('seed'), audioOf('cand')]
    act(() => hook.result.current.setBars(8))
    expect(a.currentTime).toBeCloseTo(120 - runUp(8), 3)
    expect(b.currentTime + runUp(8) * b.playbackRate).toBeCloseTo(90, 3)
  })

  // Trying candidates one after another is the point: the editor track keeps playing and
  // the next one comes in on the same beat, so the DJ compares them at the same moment.
  it('swaps B without stopping the editor track, still on its beat', async () => {
    const hook = await startMix()
    const a = audioOf('seed')
    const first = audioOf('cand')
    a.currentTime = 120 - runUp(4)
    act(() => hook.result.current.mix(track('next', 140)))
    await waitFor(() => expect(created).toHaveLength(3))
    act(() => created[2].onloadedmetadata?.())
    await waitFor(() => expect(hook.result.current.playingId).toBe('next'))
    expect(a.paused).toBe(false)
    expect(a.currentTime).toBeCloseTo(120 - runUp(4), 3)
    expect(first.paused).toBe(true)
    expect(created[2].currentTime).toBeCloseTo(60 - runUp(4), 3)
  })
})
