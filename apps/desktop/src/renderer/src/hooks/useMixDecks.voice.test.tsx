// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeContext, fakeNode, fakeStretch, ramp } from '../test/deckVoiceFakes'
import { type DeckTrack, useMixDecks } from './useMixDecks'

// The hook driving the real deck voices, on the fakes the voice's own tests use: what is counted
// is what the voice does with what sync tells it, frame after frame.
const RATE = 1000
const stretches: ReturnType<typeof fakeStretch>[] = []
vi.mock('../lib/deckEngine/stretch', () => ({
  createStretch: vi.fn(async () => {
    const s = fakeStretch(RATE)
    stretches.push(s)
    return s
  }),
}))
vi.mock('../lib/deckEngine/loadDeckPcm', async (original) => ({
  ...(await original<typeof import('../lib/deckEngine/loadDeckPcm')>()),
  loadDeckPcm: vi.fn(async () => ramp(300, RATE)),
}))

let contexts: ReturnType<typeof mixerContext>[] = []
// The mixer chains its nodes, so each connect hands back the node it reached.
const chained = <T extends ReturnType<typeof fakeNode>>(n: T): T => {
  n.connect.mockImplementation((to: unknown) => to)
  return n
}
const mixerContext = () => {
  const fake = fakeContext(RATE)
  const node = () => chained(fakeNode())
  const gain = fake.ctx.createGain
  return Object.assign(fake.ctx, {
    createGain: vi.fn(() => chained(gain())),
    fake,
    destination: node(),
    // The mixer is never let rest here: a suspend would stop the clock the frames run on.
    suspend: vi.fn(async () => {}),
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    createDynamicsCompressor: () => ({
      ...node(),
      threshold: { value: 0 },
      knee: { value: 0 },
      ratio: { value: 0 },
      attack: { value: 0 },
      release: { value: 0 },
    }),
    createBiquadFilter: () => ({
      ...node(),
      type: '',
      frequency: { value: 0 },
      gain: { value: 0 },
    }),
    createAnalyser: () => ({ ...node(), fftSize: 0, getFloatTimeDomainData: () => {} }),
    createChannelSplitter: () => node(),
    addEventListener: () => {},
  })
}

let rafQueue: FrameRequestCallback[] = []
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
)

// A 128 BPM track as rekordbox writes its grid, in whole ms: its steps go 469, 469, 468, 469.
const grid128 = Array.from({ length: 600 }, (_, i) => ({
  ms: Math.round(i * 468.75),
  beat: (i % 4) + 1,
  bpm: 128,
}))
const track = (contentId: string): DeckTrack => ({
  contentId,
  path: `/m/${contentId}.wav`,
  title: contentId,
  artist: '',
  bpm: 128,
  program: 'rekordbox',
})

beforeEach(() => {
  contexts = []
  rafQueue = []
  stretches.length = 0
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        const ctx = mixerContext()
        contexts.push(ctx)
        // biome-ignore lint/correctness/noConstructorReturn: the fake context is the mixer's.
        return ctx
      }
    },
  )
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => rafQueue.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})
  window.api = {
    cues: {
      trackCues: vi.fn(async () => ({
        analysed: true,
        cues: [],
        grid: grid128,
        durationMs: 300_000,
      })),
      deckLead: vi.fn(async () => 0),
      auditionLead: vi.fn(async () => 0),
      surcoGrid: vi.fn(async () => null),
    },
    logError: vi.fn(),
  } as unknown as typeof window.api
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useMixDecks on the real deck voices', () => {
  // Two 128 BPM tracks, key lock on, the master at 0 %: sync's rate for the follower lands on 1
  // on some beats and on 468/469 or 469/468 on others. Each change of voice is a 20 ms
  // crossfade and a stretcher start right after the kick, every few beats.
  it('never swaps the voice of a key-locked follower matched at exactly 0 % over 64 beats of an integer-ms grid', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => {
      hook.result.current.loadA(track('a128'))
      hook.result.current.loadB(track('b128'))
    })
    await waitFor(() => expect(hook.result.current.b.ready).toBe(true))
    await waitFor(() => expect(hook.result.current.a.ready).toBe(true))
    const ctx = contexts[0]
    await act(async () => hook.result.current.b.seek(469))
    await act(async () => hook.result.current.a.play())
    await act(async () => hook.result.current.b.play())
    const before = ctx.fake.sources.length

    for (let t = 1; t <= 64 * 0.46875 * 60; t++) {
      await act(async () => {
        await ctx.advance(100 + t / 60)
        for (const cb of rafQueue.splice(0)) cb(0)
      })
    }

    const plain = ctx.fake.sources.slice(1)
    const locked = stretches.flatMap((s) => s.schedule.mock.calls.map(([c]) => c))
    const rates = [
      ...plain.flatMap((p) => [
        p.playbackRate.value,
        ...p.playbackRate.setValueAtTime.mock.calls.map(([r]) => r),
      ]),
      ...locked.flatMap((c) => (c.rate === undefined ? [] : [c.rate])),
    ]
    expect(rates).toEqual(expect.arrayContaining([1, 468 / 469, 469 / 468]))
    expect(before).toBe(2)
    expect(locked).toEqual([])
    expect(ctx.fake.sources).toHaveLength(2)
  })

  // Matched at +3 %, the follower holds its key through the stretcher, and sync's rate going
  // through exactly 1 on the way is no reason to drop it for the plain voice.
  it('keeps a key-locked follower matched at +3 % on the stretcher while sync bends it round its tempo', async () => {
    const hook = renderHook(() => useMixDecks(() => {}), { wrapper })
    act(() => {
      hook.result.current.loadA(track('a128'))
      hook.result.current.loadB(track('b128'))
    })
    await waitFor(() => expect(hook.result.current.b.ready).toBe(true))
    await waitFor(() => expect(hook.result.current.a.ready).toBe(true))
    const ctx = contexts[0]
    act(() => hook.result.current.a.setTempo(3))
    await act(async () => hook.result.current.b.seek(469))
    await act(async () => hook.result.current.a.play())
    await act(async () => hook.result.current.b.play())

    for (let t = 1; t <= 16 * 0.46875 * 60; t++) {
      await act(async () => {
        await ctx.advance(100 + t / 60)
        for (const cb of rafQueue.splice(0)) cb(0)
      })
    }

    expect(ctx.fake.sources).toHaveLength(0)
    const follower = stretches[1].schedule.mock.calls.map(([c]) => c)
    expect(follower.length).toBeGreaterThan(0)
    expect(follower.every((c) => c.active)).toBe(true)
  })
})
