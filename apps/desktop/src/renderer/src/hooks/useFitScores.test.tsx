// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as tasteTracks from '../../../shared/autoCue/tasteTracks'
import type { FitSounds, SimilarStatus } from '../../../shared/similar'
import { createQueryClient } from '../lib/queryClient'
import { installApi } from '../test/api'
import type { TrackItem } from '../types'
import { type SettledScope, useFitScores } from './useFitScores'

vi.mock('../../../shared/autoCue/tasteTracks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/autoCue/tasteTracks')>()
  return { ...actual, hashOf: vi.fn(actual.hashOf) }
})

const row = (id: string, meta: { bpm?: string; key?: string } = {}) =>
  ({ id, status: 'idle', meta: { bpm: '', key: '', ...meta } }) as unknown as TrackItem

const scopeOf = (tracks: TrackItem[]): SettledScope => ({
  tracks,
  rowPathOf: new Map(tracks.map((t) => [t.id, `/m/${t.id}.mp3`])),
})

const REFERENCE = { path: '/m/ref.mp3', bpm: 144, key: '8A' }

function setUp(fit: FitSounds, status: SimilarStatus = { state: 'ready' }) {
  const fitCall = vi.fn(async (_seed: string, _paths: string[]) => fit)
  installApi({
    similar: {
      status: async () => status,
      onStatus: () => () => {},
      enable: async () => ({ state: 'off' as const }),
      disable: async () => {},
      compute: async () => false,
      missing: async () => [],
      heard: async () => 0,
      rank: async () => [],
      fit: fitCall,
    },
  })
  const client = createQueryClient()
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return { fitCall, wrapper, client }
}

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => vi.useRealTimers())

describe('useFitScores', () => {
  // The type and the sound come from the engine; key and tempo are read off the rows.
  it('scores each row from the engine rows plus its own key and tempo', async () => {
    const { wrapper } = setUp({
      seedVocal: false,
      rows: [
        { id: '/m/sung.mp3', vocal: true, sound: 1 },
        { id: '/m/bare.mp3', vocal: false, sound: 0 },
      ],
    })
    const scope = scopeOf([
      row('sung', { key: '8A', bpm: '144' }),
      row('bare', { key: '8A', bpm: '144' }),
    ])
    const { result } = renderHook(() => useFitScores(REFERENCE, scope, undefined), { wrapper })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(result.current?.get('sung')?.vocal).toBe(true))
    expect(result.current?.get('sung')).toMatchObject({ score: 100, vocal: true, keyFit: 'fits' })
    expect(result.current?.get('bare')?.score).toBe(45)
    expect(result.current?.get('bare')?.vocal).toBe(false)
  })

  // The tooltip says «cantadita sobre tu base», which needs what the reference is, not only the row.
  it('carries the type of the reference on every scored row', async () => {
    const { wrapper } = setUp({ seedVocal: true, rows: [{ id: '/m/bare.mp3', vocal: false }] })
    const { result } = renderHook(
      () => useFitScores(REFERENCE, scopeOf([row('bare', { key: '8A' })]), undefined),
      { wrapper },
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(result.current?.get('bare')?.vocal).toBe(false))
    expect(result.current?.get('bare')?.referenceVocal).toBe(true)
  })

  // The rows are memoised on what they are given: a recompute that changes one row's score must
  // hand every other row the object it already had.
  it('keeps the object of every row whose values did not change', () => {
    const { wrapper } = setUp({ seedVocal: null, rows: [] }, { state: 'off' })
    const scope = scopeOf([row('a', { bpm: '144' }), row('b', { bpm: '150' })])
    let pairs: { saved: string[]; played: string[] } | undefined
    const { result, rerender } = renderHook(() => useFitScores(REFERENCE, scope, pairs), {
      wrapper,
    })
    const first = result.current
    pairs = { saved: ['/m/a.mp3'], played: [] }
    rerender()
    expect(result.current?.get('a')?.score).toBe(100)
    expect(result.current?.get('a')).not.toBe(first?.get('a'))
    expect(result.current?.get('b')).toBe(first?.get('b'))
  })

  // Before the engine answers, or without it, a row is judged on what the DJ can see.
  it('scores from key and tempo alone while the sound is off, and never asks the engine', async () => {
    const { wrapper, fitCall } = setUp({ seedVocal: false, rows: [] }, { state: 'off' })
    const scope = scopeOf([row('near', { key: '8A', bpm: '144' }), row('far', { bpm: '160' })])
    const { result } = renderHook(() => useFitScores(REFERENCE, scope, undefined), { wrapper })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(fitCall).not.toHaveBeenCalled()
    expect(result.current?.get('near')?.score).toBe(73)
    expect(result.current?.get('far')?.score).toBe(38)
    expect(result.current?.get('far')?.keyFit).toBeNull()
  })

  it('leaves a row with nothing to judge without a score', () => {
    const { wrapper } = setUp({ seedVocal: null, rows: [] }, { state: 'off' })
    const { result } = renderHook(
      () => useFitScores(REFERENCE, scopeOf([row('blank')]), undefined),
      {
        wrapper,
      },
    )
    expect(result.current?.get('blank')).toEqual({ score: null, shift: null, keyFit: null })
  })

  // The switch off is for the score, its sort and its column: the tempo shift and the key dot
  // against the reference stay, and the engine is never asked.
  it('keeps the shift and key against the reference but no score, history or engine call when not scoring', async () => {
    const { wrapper, fitCall } = setUp({
      seedVocal: false,
      rows: [{ id: '/m/a.mp3', vocal: true }],
    })
    const scope = scopeOf([row('a', { key: '8A', bpm: '148' })])
    const { result } = renderHook(
      () => useFitScores(REFERENCE, scope, { saved: ['/m/a.mp3'], played: [] }, false),
      { wrapper },
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(fitCall).not.toHaveBeenCalled()
    expect(result.current?.get('a')).toMatchObject({
      score: null,
      unscored: true,
      keyFit: 'fits',
    })
    expect(result.current?.get('a')?.shift).not.toBeNull()
    expect(result.current?.get('a')?.history).toBeUndefined()
  })

  it('has no scores without a reference deck', () => {
    const { wrapper } = setUp({ seedVocal: null, rows: [] })
    const { result } = renderHook(() => useFitScores(null, scopeOf([row('a')]), undefined), {
      wrapper,
    })
    expect(result.current).toBeUndefined()
  })

  // The saved pair is the DJ's own word; played together lifts halfway.
  it('applies the history of the reference track', () => {
    const { wrapper } = setUp({ seedVocal: null, rows: [] }, { state: 'off' })
    const scope = scopeOf([row('saved', { bpm: '160' }), row('played', { bpm: '160' })])
    const { result } = renderHook(
      () => useFitScores(REFERENCE, scope, { saved: ['/m/saved.mp3'], played: ['/m/played.mp3'] }),
      { wrapper },
    )
    expect(result.current?.get('saved')).toMatchObject({ score: 100, history: 'saved' })
    expect(result.current?.get('played')).toMatchObject({ score: 69, history: 'played' })
  })

  // A path may reach the pairs and the rows in different Unicode forms (macOS names).
  it('matches history paths whatever their Unicode form', () => {
    const { wrapper } = setUp({ seedVocal: null, rows: [] }, { state: 'off' })
    const tracks = [row('é', { bpm: '160' })]
    const scope: SettledScope = { tracks, rowPathOf: new Map([['é', '/m/é.mp3']]) }
    const { result } = renderHook(
      () => useFitScores(REFERENCE, scope, { saved: ['/m/é.mp3'], played: [] }),
      { wrapper },
    )
    expect(result.current?.get('é')?.history).toBe('saved')
  })

  it('does not score the reference track against itself', () => {
    const { wrapper } = setUp({ seedVocal: null, rows: [] }, { state: 'off' })
    const scope: SettledScope = {
      tracks: [row('self', { key: '8A', bpm: '144' })],
      rowPathOf: new Map([['self', REFERENCE.path]]),
    }
    const { result } = renderHook(() => useFitScores(REFERENCE, scope, undefined), { wrapper })
    expect(result.current?.get('self')?.score).toBeNull()
  })

  // The previous reference's types say nothing about the next one: the sound part waits for its own answer.
  it('keeps the engine rows only for the reference they were asked about', async () => {
    const { wrapper } = setUp({
      seedVocal: false,
      rows: [{ id: '/m/x.mp3', vocal: true, sound: 1 }],
    })
    const scope = scopeOf([row('x', { key: '8A', bpm: '144' })])
    const { result, rerender } = renderHook(({ ref }) => useFitScores(ref, scope, undefined), {
      wrapper,
      initialProps: { ref: REFERENCE },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(result.current?.get('x')?.vocal).toBe(true))
    rerender({ ref: { ...REFERENCE, path: '/m/other.mp3' } })
    expect(result.current?.get('x')?.vocal).toBeUndefined()
  })

  // A playlist filling row by row asks again for the same reference: the answer already in hand
  // keeps its type and sound until the new one lands, so rows do not re-sort twice.
  it('keeps the sound part while the same reference is asked again for a changed playlist', async () => {
    const { wrapper, fitCall } = setUp({
      seedVocal: false,
      rows: [{ id: '/m/x.mp3', vocal: true, sound: 1 }],
    })
    const first = scopeOf([row('x', { key: '8A', bpm: '144' })])
    const { result, rerender } = renderHook(
      ({ scope }) => useFitScores(REFERENCE, scope, undefined),
      {
        wrapper,
        initialProps: { scope: first },
      },
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(result.current?.get('x')?.vocal).toBe(true))
    fitCall.mockImplementation(() => new Promise(() => {}))
    rerender({ scope: scopeOf([row('x', { key: '8A', bpm: '144' }), row('y')]) })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(fitCall).toHaveBeenCalledTimes(2)
    expect(result.current?.get('x')?.vocal).toBe(true)
  })

  it('drops the sound part once another reference has settled and its answer is pending', async () => {
    const { wrapper, fitCall } = setUp({
      seedVocal: false,
      rows: [{ id: '/m/x.mp3', vocal: true, sound: 1 }],
    })
    const scope = scopeOf([row('x', { key: '8A', bpm: '144' })])
    const { result, rerender } = renderHook(({ ref }) => useFitScores(ref, scope, undefined), {
      wrapper,
      initialProps: { ref: REFERENCE },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(result.current?.get('x')?.vocal).toBe(true))
    fitCall.mockImplementation(() => new Promise(() => {}))
    rerender({ ref: { ...REFERENCE, path: '/m/other.mp3' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(result.current?.get('x')?.vocal).toBeUndefined()
  })

  // A DJ flicking through tracks must not queue an engine call per stop.
  it('asks the engine only for the reference it settles on', async () => {
    const { wrapper, fitCall } = setUp({ seedVocal: false, rows: [] })
    const scope = scopeOf([row('x')])
    const { rerender } = renderHook(({ ref }) => useFitScores(ref, scope, undefined), {
      wrapper,
      initialProps: { ref: REFERENCE },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    rerender({ ref: { ...REFERENCE, path: '/m/b.mp3' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    rerender({ ref: { ...REFERENCE, path: '/m/c.mp3' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    expect(fitCall.mock.calls.map((c) => c[0])).toEqual(['/m/ref.mp3', '/m/c.mp3'])
  })

  // A failed answer must not be cached as an empty success for good: it is an error, and the
  // rows meanwhile keep the score key and tempo give them.
  it('keeps scoring on key and tempo and caches an error when the engine call fails', async () => {
    const { wrapper, fitCall, client } = setUp({ seedVocal: false, rows: [] })
    fitCall.mockRejectedValue(new Error('engine failed'))
    const scope = scopeOf([row('near', { key: '8A', bpm: '144' })])
    const { result } = renderHook(() => useFitScores(REFERENCE, scope, undefined), { wrapper })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(fitCall).toHaveBeenCalled()
    const asked = client.getQueryCache().findAll({ queryKey: ['fit', REFERENCE.path] })
    expect(asked.map((q) => q.state.status)).toEqual(['error'])
    expect(result.current?.get('near')?.score).toBe(73)
  })

  // Every reference tried keeps a whole playlist of rows: only the one on the deck, and the
  // answer its placeholder borrows, may outlive a short while.
  it('collects the answer of a reference left behind and keeps the current one', async () => {
    const { wrapper, client } = setUp({ seedVocal: false, rows: [{ id: '/m/x.mp3', vocal: true }] })
    const scope = scopeOf([row('x')])
    const { rerender } = renderHook(({ ref }) => useFitScores(ref, scope, undefined), {
      wrapper,
      initialProps: { ref: REFERENCE },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    rerender({ ref: { ...REFERENCE, path: '/m/b.mp3' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    const kept = client
      .getQueryCache()
      .findAll({ queryKey: ['fit'] })
      .map((q) => q.queryKey[1])
    expect(kept).toContain('/m/b.mp3')
    expect(kept).not.toContain(REFERENCE.path)
  })

  // A settled edit makes a new scope object over the same files: joining and hashing thirteen
  // thousand paths for it would be work for nothing.
  it('reads the paths of the playlist once while its file map is the same', async () => {
    const { wrapper } = setUp({ seedVocal: false, rows: [] })
    const rowPathOf = new Map([['x', '/m/x.mp3']])
    const values = vi.spyOn(rowPathOf, 'values')
    const tracks = [row('x')]
    const { rerender } = renderHook(({ scope }) => useFitScores(REFERENCE, scope, undefined), {
      wrapper,
      initialProps: { scope: { tracks, rowPathOf } as SettledScope },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    const before = values.mock.calls.length
    rerender({ scope: { tracks: [row('x')], rowPathOf } })
    rerender({ scope: { tracks: [row('x')], rowPathOf } })
    expect(values.mock.calls.length).toBe(before)
    expect(before).toBeGreaterThan(0)
  })

  // The row of the track on the deck says what the track is, so its type column does not read
  // «not heard» when the engine does know it; with no fingerprint it stays a dash.
  it("carries the reference's own type on its own row", async () => {
    const own: SettledScope = {
      tracks: [row('self')],
      rowPathOf: new Map([['self', REFERENCE.path]]),
    }
    const { wrapper } = setUp({ seedVocal: true, rows: [] })
    const { result } = renderHook(() => useFitScores(REFERENCE, own, undefined), { wrapper })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(result.current?.get('self')?.vocal).toBe(true))
  })

  it('carries a base reference as a base on its own row and leaves a reference with no fingerprint without a type', async () => {
    const own: SettledScope = {
      tracks: [row('self')],
      rowPathOf: new Map([['self', REFERENCE.path]]),
    }
    const base = setUp({ seedVocal: false, rows: [] })
    const first = renderHook(() => useFitScores(REFERENCE, own, undefined), {
      wrapper: base.wrapper,
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(first.result.current?.get('self')?.vocal).toBe(false))
    const none = setUp({ seedVocal: null, rows: [] })
    const second = renderHook(() => useFitScores(REFERENCE, own, undefined), {
      wrapper: none.wrapper,
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(none.fitCall).toHaveBeenCalled())
    expect(second.result.current?.get('self')).not.toHaveProperty('vocal')
  })
  describe('rise', () => {
    const risesOf = (answer: Record<string, number>) => {
      const { wrapper } = setUp({ seedVocal: null, rows: [] }, { state: 'off' })
      const rises = vi.fn(async (_requests: unknown[]) => answer)
      installApi({ rises })
      return { wrapper, rises }
    }
    const scope = scopeOf([
      row('climbs', { key: '8A', bpm: '144' }),
      row('flat', { key: '8A', bpm: '144' }),
    ])
    const settle = () =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(400)
      })

    // A deck track that climbs for long wants a partner that climbs alike, so the same key and
    // tempo no longer tie the two rows.
    it('raises the row whose rise matches a deck track that climbs for long', async () => {
      const { wrapper } = risesOf({ '/m/ref.mp3': 30, '/m/climbs.mp3': 30, '/m/flat.mp3': 0 })
      const { result } = renderHook(() => useFitScores(REFERENCE, scope, undefined), { wrapper })
      await settle()
      await waitFor(() =>
        expect(result.current?.get('climbs')?.score).toBeGreaterThan(
          result.current?.get('flat')?.score ?? 100,
        ),
      )
    })

    it('asks for the rise of every row with a tempo and of the reference, by analysis path', async () => {
      const { wrapper, rises } = risesOf({})
      const withPreview = {
        ...row('climbs', { key: '8A', bpm: '144' }),
        sourcePreview: { analysisPath: '/a/climbs.wav' },
      } as unknown as TrackItem
      const mixed = scopeOf([withPreview, row('blank')])
      renderHook(() => useFitScores(REFERENCE, mixed, undefined), { wrapper })
      await settle()
      await waitFor(() => expect(rises).toHaveBeenCalled())
      expect(rises.mock.calls[0][0]).toEqual([
        { path: '/m/climbs.mp3', analysisPath: '/a/climbs.wav', bpm: 144 },
        { path: '/m/ref.mp3', bpm: 144 },
      ])
    })

    // Without a long rise on the deck the part does not exist, so the scores are the old ones.
    it('leaves the scores alone when the deck track has no long rise', async () => {
      const { wrapper, rises } = risesOf({ '/m/ref.mp3': 0, '/m/climbs.mp3': 30, '/m/flat.mp3': 0 })
      const { result } = renderHook(() => useFitScores(REFERENCE, scope, undefined), { wrapper })
      await settle()
      await waitFor(() => expect(rises).toHaveBeenCalled())
      await settle()
      expect(result.current?.get('climbs')?.score).toBe(73)
      expect(result.current?.get('flat')?.score).toBe(73)
    })

    // The rise is read at the track's tempo, so an edited tempo must ask again.
    it('asks again for the rises when the tempo of a row changes', async () => {
      const { wrapper, rises } = risesOf({})
      let tempo = '144'
      const { rerender } = renderHook(
        () => useFitScores(REFERENCE, scopeOf([row('a', { bpm: tempo })]), undefined),
        { wrapper },
      )
      await settle()
      await waitFor(() => expect(rises).toHaveBeenCalledTimes(1))
      tempo = '150'
      rerender()
      await settle()
      await waitFor(() => expect(rises).toHaveBeenCalledTimes(2))
    })

    it('asks again for the rises when the tempo of the reference changes', async () => {
      const { wrapper, rises } = risesOf({})
      let reference = REFERENCE
      const { rerender } = renderHook(() => useFitScores(reference, scope, undefined), { wrapper })
      await settle()
      await waitFor(() => expect(rises).toHaveBeenCalledTimes(1))
      reference = { ...REFERENCE, bpm: 150 }
      rerender()
      await settle()
      await waitFor(() => expect(rises).toHaveBeenCalledTimes(2))
    })

    it('does not ask for the rises of a reference without a tempo', async () => {
      const { wrapper, rises } = risesOf({})
      renderHook(() => useFitScores({ ...REFERENCE, bpm: 0 }, scope, undefined), { wrapper })
      await settle()
      expect(rises).not.toHaveBeenCalled()
    })

    // The scores compare paths as NFC, so the reference row must be found the same way.
    it('finds the reference row whatever the Unicode form of its path', async () => {
      const { wrapper, rises } = risesOf({})
      const nfd = 'ré'.normalize('NFD')
      const reference = { ...REFERENCE, path: `/m/${nfd}.mp3` }
      const refRow = {
        ...row('ré', { bpm: '144' }),
        sourcePreview: { analysisPath: '/a/ref.wav' },
      } as unknown as TrackItem
      const inScope = {
        tracks: [refRow],
        rowPathOf: new Map([['ré', '/m/ré.mp3'.normalize('NFC')]]),
      }
      renderHook(() => useFitScores(reference, inScope, undefined), { wrapper })
      await settle()
      await waitFor(() => expect(rises).toHaveBeenCalled())
      expect(rises.mock.calls[0][0]).toEqual([
        { path: reference.path, analysisPath: '/a/ref.wav', bpm: 144 },
      ])
    })

    // A reference change must not ask with the path still settled on the old one and the new tempo.
    it('does not ask for the rises with the old path and the tempo of the new reference', async () => {
      const { wrapper, rises } = risesOf({})
      let reference = REFERENCE
      const { rerender } = renderHook(() => useFitScores(reference, scope, undefined), { wrapper })
      await settle()
      await waitFor(() => expect(rises).toHaveBeenCalledTimes(1))
      reference = { ...REFERENCE, path: '/m/other.mp3', bpm: 150 }
      rerender()
      await settle()
      await waitFor(() => expect(rises).toHaveBeenCalledTimes(2))
      const asked = rises.mock.calls.map((c) => c[0] as { path: string; bpm: number }[])
      for (const requests of asked) {
        const own = requests[requests.length - 1]
        expect([own.path, own.bpm]).not.toEqual(['/m/ref.mp3', 150])
      }
    })

    // The hash is the cost a settled edit must not pay again for rows that did not change.
    it('does not hash the requests again for a new scope over the same rows and tempos', async () => {
      const { wrapper } = risesOf({})
      const rowsOf = () => [row('a', { bpm: '144' }), row('b', { bpm: '150' })]
      let current = scopeOf(rowsOf())
      const { rerender } = renderHook(() => useFitScores(REFERENCE, current, undefined), {
        wrapper,
      })
      await settle()
      const hashed = vi.mocked(tasteTracks.hashOf).mock.calls.length
      current = scopeOf(rowsOf())
      rerender()
      await settle()
      expect(vi.mocked(tasteTracks.hashOf).mock.calls.length).toBe(hashed)
    })

    // The rise was measured at the old tempo, so once the deck track loses its tempo it no longer
    // describes the track being mixed.
    it('drops the rises once the deck track loses its tempo', async () => {
      const { wrapper } = risesOf({ '/m/ref.mp3': 30, '/m/climbs.mp3': 30, '/m/flat.mp3': 0 })
      let reference = REFERENCE
      const { result, rerender } = renderHook(() => useFitScores(reference, scope, undefined), {
        wrapper,
      })
      await settle()
      await waitFor(() =>
        expect(result.current?.get('climbs')?.score).not.toBe(result.current?.get('flat')?.score),
      )
      reference = { ...REFERENCE, bpm: 0 }
      rerender()
      await settle()
      expect(result.current?.get('climbs')?.score).toBe(result.current?.get('flat')?.score)
    })

    it('never scores with the rises of the previous reference', async () => {
      const { wrapper, rises } = risesOf({
        '/m/ref.mp3': 30,
        '/m/climbs.mp3': 30,
        '/m/flat.mp3': 0,
      })
      let reference = REFERENCE
      const { result, rerender } = renderHook(() => useFitScores(reference, scope, undefined), {
        wrapper,
      })
      await settle()
      await waitFor(() =>
        expect(result.current?.get('climbs')?.score).not.toBe(result.current?.get('flat')?.score),
      )
      reference = { ...REFERENCE, path: '/m/other.mp3' }
      rerender()
      expect(result.current?.get('climbs')?.score).toBe(result.current?.get('flat')?.score)
      await settle()
      expect(rises).toHaveBeenCalledTimes(2)
    })
  })
})
