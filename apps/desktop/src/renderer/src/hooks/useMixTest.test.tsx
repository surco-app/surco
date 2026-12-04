// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CollectionTrack, TrackCueRow } from '../../../shared/types'
import { stopAuditionsOf } from '../lib/auditionHolds'
import { useMixTest } from './useMixTest'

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
  removeAttribute = vi.fn()
  constructor(public src: string) {
    created.push(this)
  }
}

let created: FakeAudio[] = []
let rafQueue: FrameRequestCallback[] = []

const cue = (ms: number, kind: number): TrackCueRow => ({ id: `${ms}`, ms, kind, color: null })
const CUES: Record<string, TrackCueRow[]> = {
  seed: [cue(120_000, 0), cue(240_000, 0)],
  cand: [cue(90_000, 0)],
  next: [cue(60_000, 0)],
  bare: [],
}

beforeEach(() => {
  created = []
  rafQueue = []
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => rafQueue.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})
  window.api = {
    cues: {
      trackCues: vi.fn(async (id: string) => ({ cues: CUES[id] ?? [] })),
      auditionLead: vi.fn(async () => 0),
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

async function startMix(other = cand, onStart = () => {}) {
  const hook = renderHook(() => useMixTest(seed, onStart))
  act(() => hook.result.current.toggle(other))
  await waitFor(() => expect(created.length).toBeGreaterThan(0))
  act(() => {
    for (const a of created) a.onloadedmetadata?.()
  })
  await waitFor(() => expect(hook.result.current.playingId).toBe(other.contentId))
  return hook
}

describe('useMixTest', () => {
  // The DJ wants to hear whether the two break well together: both play at once, the
  // candidate at the editor track's tempo with its key kept, each from 16 bars before its
  // drop, so the drops land on the same beat.
  it('plays both tracks so their drops land together, the candidate at the editor tempo', async () => {
    await startMix()
    const [a, b] = created
    expect(a.src).toContain('seed.wav')
    expect(b.src).toContain('cand.wav')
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
  it('keeps the candidate on the beat of the editor track while they play', async () => {
    await startMix()
    const [a, b] = created
    const startA = a.currentTime
    const startB = b.currentTime
    a.currentTime = startA + 10
    act(() => {
      for (const cb of rafQueue.splice(0)) cb(0)
    })
    expect(b.currentTime).toBeCloseTo(startB + 10 * b.playbackRate, 3)
  })

  // One thing sounds at a time in Surco: the player and any cue audition stop for the mix.
  it('silences the player and the auditions of both tracks as it starts', async () => {
    const onStart = vi.fn()
    const stopped: string[] = []
    const { holdForAudition } = await import('../lib/auditionHolds')
    const unhold = holdForAudition(seed.path as string, () => stopped.push('seed'))
    await startMix(cand, onStart)
    expect(onStart).toHaveBeenCalled()
    expect(stopped).toEqual(['seed'])
    unhold()
  })

  it('stops both with the same button', async () => {
    const hook = await startMix()
    act(() => hook.result.current.toggle(cand))
    expect(created.every((a) => a.paused)).toBe(true)
    expect(hook.result.current.playingId).toBeNull()
  })

  // A conversion about to rewrite one of the files has to be able to let go of it.
  it('lets go when a conversion stops the auditions of its track', async () => {
    const hook = await startMix()
    act(() => {
      stopAuditionsOf(cand.path as string)
    })
    expect(created.every((a) => a.paused)).toBe(true)
    expect(hook.result.current.playingId).toBeNull()
  })

  // Without a drop on both sides there is nothing to line up: the candidate is heard alone
  // from its start, at the editor tempo, rather than the button doing nothing.
  it('plays the candidate alone from its start when a drop is missing', async () => {
    await startMix(track('bare', 137))
    expect(created).toHaveLength(1)
    expect(created[0].src).toContain('bare.wav')
    expect(created[0].currentTime).toBe(0)
    expect(created[0].paused).toBe(false)
  })

  it('stops when the editor moves to another track', async () => {
    const onStart = () => {}
    let current = seed
    const hook = renderHook(() => useMixTest(current, onStart))
    act(() => hook.result.current.toggle(cand))
    await waitFor(() => expect(created.length).toBe(2))
    act(() => {
      for (const a of created) a.onloadedmetadata?.()
    })
    await waitFor(() => expect(hook.result.current.playingId).toBe('cand'))
    current = track('other', 140)
    hook.rerender()
    expect(created.every((a) => a.paused)).toBe(true)
    expect(hook.result.current.playingId).toBeNull()
  })

  const runUp = (bars: number) => (bars * 4 * 60) / 140

  // The run-up is the DJ's: 32, 16 or 8 bars before the drop, the way they would cue it.
  it('starts again from the bars the DJ picks, still breaking together', async () => {
    const hook = await startMix()
    const [a, b] = created
    act(() => hook.result.current.setBars(8))
    expect(a.currentTime).toBeCloseTo(120 - runUp(8), 3)
    expect(b.currentTime + runUp(8) * b.playbackRate).toBeCloseTo(90, 3)
  })

  // A track breaks more than once; the DJ may want to try the second drop with the vocal.
  it('lines up the next drop of the editor track when the DJ steps to it', async () => {
    const hook = await startMix()
    const [a, b] = created
    expect(hook.result.current.drops.a).toEqual([120, 240])
    act(() => hook.result.current.stepDrop('a', 1))
    expect(hook.result.current.dropIndex.a).toBe(1)
    expect(a.currentTime).toBeCloseTo(240 - runUp(16), 3)
    expect(b.currentTime + runUp(16) * b.playbackRate).toBeCloseTo(90, 3)
    act(() => hook.result.current.stepDrop('a', 1))
    expect(hook.result.current.dropIndex.a).toBe(1)
  })

  // Trying candidates one after another is the point: the editor track keeps playing and
  // the next one comes in on the same beat, so the DJ compares them at the same moment.
  it('swaps the candidate without stopping the editor track, still on its beat', async () => {
    const hook = await startMix()
    const [a] = created
    a.currentTime = 120 - runUp(4)
    act(() => hook.result.current.toggle(track('next', 140)))
    await waitFor(() => expect(created).toHaveLength(3))
    act(() => created[2].onloadedmetadata?.())
    await waitFor(() => expect(hook.result.current.playingId).toBe('next'))
    expect(a.paused).toBe(false)
    expect(a.currentTime).toBeCloseTo(120 - runUp(4), 3)
    expect(created[1].paused).toBe(true)
    expect(created[2].currentTime).toBeCloseTo(60 - runUp(4), 3)
  })

  // The crossfader: in the middle both are full, as on a mixer, and each end silences the
  // other track.
  it('blends the two with the crossfader, both full in the middle', async () => {
    const hook = await startMix()
    const [a, b] = created
    expect([a.volume, b.volume]).toEqual([1, 1])
    act(() => hook.result.current.setFade(0))
    expect([a.volume, b.volume]).toEqual([1, 0])
    act(() => hook.result.current.setFade(0.75))
    expect([a.volume, b.volume]).toEqual([0.5, 1])
  })

  it('lets the candidate change key with its tempo when key lock is off', async () => {
    const hook = await startMix()
    act(() => hook.result.current.setKeyLock(false))
    expect(created[1].preservesPitch).toBe(false)
  })

  // The countdown the view draws: how far the editor track is from its drop.
  it('tells how long until the drop', async () => {
    const hook = await startMix()
    created[0].currentTime = 118
    expect(hook.result.current.untilDrop()).toBeCloseTo(2, 6)
  })
})
