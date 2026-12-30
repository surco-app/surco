// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, configure, renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode, useMemo } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import { type GridAudit, type GridCheck, needsGridFix } from '../../../shared/gridAudit'
import {
  type EditableGrid,
  editableGridOf,
  type GridFit,
  gridBeats,
  queuedGridOf,
} from '../../../shared/gridEdit'
import type { QueuedCues, TrackCues } from '../../../shared/types'
import { cueDraftKey, keepDraft, resetCueSession } from '../lib/cueSession'
import { installApi } from '../test/api'
import { auditHeard } from '../test/heardGrid'
import {
  gridFingerprintOf,
  onSweptGridCheck,
  readGridsAgain,
  resetGridChecks,
  useGridChecks,
} from './useGridChecks'
import { gridAuditQuery, trackCuesQuery } from './useTrackCues'

// A burst of measures is told at most once a second, so the counts land within two.
configure({ asyncUtilTimeout: 2000 })

afterEach(() => {
  resetGridChecks()
  resetCueSession()
})

const BPM = 145
const DURATION_MS = 300000
const PERIOD = 60000 / BPM

const auditOnKicks = (beats: number[]): GridAudit => {
  const windows = beats
    .filter((_, i) => i % 8 === 0)
    .map((ms) => {
      const off = Math.round(ms / PERIOD) * PERIOD - ms
      return {
        ms,
        offsetMs: Math.abs(off) > PERIOD / 4 ? off - Math.sign(off) * (PERIOD / 2) : off,
      }
    })
  return { windows, total: windows.length, periodMs: PERIOD, heardPerMinute: 30 }
}

const ENTRIES: [string, string][] = [
  ['t1', '101'],
  ['t2', '102'],
  ['t3', '103'],
]

const readOn = (contentId: string, anchorMs: number): TrackCues => ({
  contentId,
  analysed: true,
  grid: gridBeats({ bpm: BPM, anchorMs }, DURATION_MS),
  strong: [],
  phrases: [],
  cues: [],
  wave: null,
  durationMs: DURATION_MS,
  fingerprint: 'f0',
  gridFingerprint: 'g0',
})

const ANCHORS: Record<string, number> = { '101': 7, '102': 102, '103': 15 }

function setup(
  trackCues = vi.fn<Api['cues']['trackCues']>(async (id) => readOn(id, ANCHORS[id])),
  queued = vi.fn<Api['cues']['queued']>(async () => null),
) {
  const gridAudit = vi.fn<Api['cues']['gridAudit']>(async (_id, beats) => auditOnKicks(beats))
  installApi({ cues: { trackCues, gridAudit, queued } })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children)
  return { trackCues, gridAudit, client, wrapper }
}

const pending = () => {
  const release: (() => void)[] = []
  const trackCues = vi.fn<Api['cues']['trackCues']>(
    () =>
      new Promise((resolve) => {
        release.push(() => resolve(null))
      }),
  )
  return { trackCues, release }
}

const needsFix = (check: ReturnType<ReturnType<typeof useGridChecks>['checkOf']>, ms = 10) =>
  check ? needsGridFix(check, ms) : check

describe('useGridChecks', () => {
  it('measures nothing until the filter asks, since each track means decoding its audio', () => {
    const { trackCues, gridAudit, wrapper } = setup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, false), { wrapper })
    expect(trackCues).not.toHaveBeenCalled()
    expect(gridAudit).not.toHaveBeenCalled()
    expect(result.current.done).toBe(0)
    expect(result.current.total).toBe(3)
  })

  it('measures every row of the list once asked, counting how far it got', async () => {
    const { gridAudit, wrapper } = setup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(gridAudit).toHaveBeenCalledTimes(3)
    expect(needsFix(result.current.checkOf('t2'))).toBe(true)
    expect(needsFix(result.current.checkOf('t1'))).toBe(false)
    expect(result.current.checkOfContent('102')).toEqual(result.current.checkOf('t2'))
  })

  it('measures only the tracks asked for, and tells which are still to be', async () => {
    const { trackCues, wrapper } = setup()
    const asked = new Set(['t2'])
    const { result } = renderHook(() => useGridChecks(ENTRIES, asked), { wrapper })
    expect(result.current.unmeasured('t2')).toBe(true)
    await waitFor(() => expect(result.current.done).toBe(1))
    expect(trackCues.mock.calls).toEqual([['102']])
    expect(result.current.total).toBe(3)
    expect(result.current.measuring).toBe(false)
    expect(['t1', 't2', 'gone'].map(result.current.unmeasured)).toEqual([true, false, false])
  })

  it('keeps no wave from the tracks it measures, since judging a grid needs only its beats and a big list would hold thousands of them', async () => {
    const wave = Array.from({ length: 1200 }, () => ({ h: 0.5, rgb: null }))
    const { client, wrapper } = setup(
      vi.fn<Api['cues']['trackCues']>(async (id) => ({ ...readOn(id, ANCHORS[id]), wave })),
    )
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    const kept = client
      .getQueryCache()
      .getAll()
      .filter((q) => (q.state.data as TrackCues | null | undefined)?.wave)
    expect(kept).toEqual([])
    expect(needsFix(result.current.checkOf('t2'))).toBe(true)
    expect(needsFix(result.current.checkOf('t1'))).toBe(false)
  })

  it('keeps each measured track’s beats as plain times and drops its phrases and sections, since thousands of rows each holding beat objects still added up to hundreds of megabytes', async () => {
    const { client, wrapper } = setup(
      vi.fn<Api['cues']['trackCues']>(async (id) => ({
        ...readOn(id, ANCHORS[id]),
        strong: [{ startMs: 0, endMs: 1000 }] as unknown as TrackCues['strong'],
        phrases: [{ ms: 0 }] as unknown as TrackCues['phrases'],
      })),
    )
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    const stored = client
      .getQueryCache()
      .getAll()
      .map((q) => q.state.data as Record<string, unknown> | null | undefined)
      .filter((d) => d && 'gridFingerprint' in d)
    expect(stored).toHaveLength(3)
    for (const d of stored) {
      expect(d).not.toHaveProperty('grid')
      expect(d).not.toHaveProperty('strong')
      expect(d).not.toHaveProperty('phrases')
      expect(d).not.toHaveProperty('wave')
      expect((d as { kicks: unknown[] }).kicks.every((k) => typeof k === 'number')).toBe(true)
    }
    expect(needsFix(result.current.checkOf('t2'))).toBe(true)
    expect(needsFix(result.current.checkOf('t1'))).toBe(false)
  })

  it('walks a big list once while measuring it, so checking thousands of tracks stays linear', async () => {
    const { wrapper } = setup(vi.fn<Api['cues']['trackCues']>(async () => null))
    const size = 200
    let reads = 0
    const list: [string, string][] = Array.from({ length: size }, (_, i) => [`t${i}`, `${i}`])
    const counted = new Proxy(list, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1
        return Reflect.get(target, key, receiver)
      },
    })
    const { result } = renderHook(() => useGridChecks(counted, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(size))
    expect(reads).toBeLessThan(size * 20)
  })

  // Heard against the file that plays, its grid reads as a tempo at odds; the DJ must be told
  // it is the analysis that is of another audio, and no decode is spent on a verdict known.
  it('counts a track whose program analysed another audio as a bad grid for that reason, hearing nothing', async () => {
    const { gridAudit, wrapper } = setup(
      vi.fn<Api['cues']['trackCues']>(async (id) => ({
        ...readOn(id, ANCHORS[id]),
        ...(id === '102' ? { analysisMs: DURATION_MS, fileMs: DURATION_MS * 1.06 } : {}),
      })),
    )
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(result.current.checkOf('t2')).toEqual({ kind: 'otherAudio' })
    expect(needsFix(result.current.checkOf('t2'))).toBe(true)
    expect(gridAudit).toHaveBeenCalledTimes(2)
  })

  // An entry set aside before the track was told apart reads as other audio from then on: the
  // sweep that tells it apart says so to To review, hearing nothing.
  it('tells a track whose program analysed another audio as soon as it reads it', async () => {
    const lengths = { analysisMs: DURATION_MS, fileMs: DURATION_MS * 1.06 }
    const { wrapper } = setup(
      vi.fn<Api['cues']['trackCues']>(async (id) => ({
        ...readOn(id, ANCHORS[id]),
        ...(id === '102' ? lengths : {}),
      })),
    )
    const told: [string, GridCheck | null, unknown][] = []
    const stop = onSweptGridCheck((id, check, read) => told.push([id, check, read]))
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    stop()
    expect(told.filter(([id]) => id === '102')).toEqual([['102', { kind: 'otherAudio' }, lengths]])
  })

  it('counts a track with no beat to hear as unmeasurable, never as a bad grid', async () => {
    const { wrapper } = setup()
    installApi({
      cues: {
        trackCues: async (id) => readOn(id, ANCHORS[id]),
        queued: async () => null,
        gridAudit: async () => ({ windows: [], total: 40, periodMs: PERIOD, heardPerMinute: 0 }),
      },
    })
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(result.current.checkOf('t2')).toBeNull()
  })

  // The editor and the batch refuse to touch that grid, so the list must not offer it as one to fix.
  it('hears no grid of a Traktor track with several markers, even all on one tempo', async () => {
    const id = 'traktor:HD/:m/:a.flac'
    const trackCues = vi.fn<Api['cues']['trackCues']>(async () => ({
      ...readOn(id, ANCHORS['102']),
      clockLeadMs: 0,
      severalGridMarkers: true as const,
    }))
    const { gridAudit, wrapper } = setup(trackCues)
    const { result } = renderHook(() => useGridChecks([['t1', id]], true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(1))
    expect(gridAudit).not.toHaveBeenCalled()
    expect(result.current.checkOf('t1')).toBeNull()
  })

  it('keeps what it measured for the session, so turning the filter on again is instant', async () => {
    const { gridAudit, wrapper } = setup()
    const first = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(first.result.current.done).toBe(3))
    first.unmount()
    const again = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    expect(again.result.current.done).toBe(3)
    expect(gridAudit).toHaveBeenCalledTimes(3)
  })

  it('stops measuring when the filter is turned off', async () => {
    const { trackCues, release } = pending()
    const { wrapper } = setup(trackCues)
    const { rerender } = renderHook(({ on }) => useGridChecks(ENTRIES, on), {
      wrapper,
      initialProps: { on: true },
    })
    await waitFor(() => expect(trackCues).toHaveBeenCalled())
    const asked = trackCues.mock.calls.length
    rerender({ on: false })
    await act(async () => {
      for (const r of release) r()
    })
    expect(trackCues).toHaveBeenCalledTimes(asked)
  })

  it('keeps measuring while the list is re-read around it, as rows arrive, without losing or repeating a track', async () => {
    const { trackCues, release } = pending()
    const { wrapper } = setup(trackCues)
    const { result, rerender } = renderHook(({ list }) => useGridChecks(list, true), {
      wrapper,
      initialProps: { list: ENTRIES.map((e) => [...e] as [string, string]) },
    })
    await waitFor(() => expect(trackCues).toHaveBeenCalledTimes(2))
    rerender({ list: ENTRIES.map((e) => [...e] as [string, string]) })
    await act(async () => {
      for (const r of release.splice(0)) r()
    })
    await waitFor(() => expect(trackCues).toHaveBeenCalledTimes(3))
    await act(async () => {
      for (const r of release.splice(0)) r()
    })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(trackCues).toHaveBeenCalledTimes(3)
  })

  it('measures the unsaved draft so an adjusted track leaves the filter before saving', async () => {
    const { wrapper } = setup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(needsFix(result.current.checkOf('t2'))).toBe(true)
    const read = readOn('102', 102)
    const programGrid = editableGridOf(read.grid) as EditableGrid
    const adjusted = startDraft([], 'f', [], { bpm: BPM, anchorMs: 0 }, 'g0', programGrid)
    act(() => {
      keepDraft('102', cueDraftKey('102', 'f0', null), adjusted, {
        path: '/m/102.mp3',
        label: '102',
        fingerprint: 'f0',
      })
    })
    await waitFor(() => expect(needsFix(result.current.checkOf('t2'))).toBe(false))
  })

  it('measures the grid a fresh queued save already holds, so a track adjusted while the program was open leaves the filter', async () => {
    const { wrapper } = setup(
      undefined,
      vi.fn<Api['cues']['queued']>(async (id) =>
        id === '102'
          ? { wanted: [], fingerprint: 'f0', grid: { bpm: BPM, anchorMs: 0 }, gridFingerprint: 'q' }
          : null,
      ),
    )
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(needsFix(result.current.checkOf('t2'))).toBe(false)
  })

  it('ignores a draft kept for cues the library no longer holds, as the batch does', async () => {
    const { wrapper } = setup()
    const read = readOn('102', 102)
    const programGrid = editableGridOf(read.grid) as EditableGrid
    const adjusted = startDraft([], 'f', [], { bpm: BPM, anchorMs: 0 }, 'g0', programGrid)
    keepDraft('102', cueDraftKey('102', 'older', null), adjusted, {
      path: '/m/102.mp3',
      label: '102',
      fingerprint: 'older',
    })
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(needsFix(result.current.checkOf('t2'))).toBe(true)
  })

  it('recounts when the grid of a draft already kept is fitted in the editor', async () => {
    const { wrapper } = setup()
    const read = readOn('102', 102)
    const programGrid = editableGridOf(read.grid) as EditableGrid
    const target = { path: '/m/102.mp3', label: '102', fingerprint: 'f0' }
    const draftKey = cueDraftKey('102', 'f0', null)
    const original = startDraft([], 'f', [], programGrid, 'g0', programGrid)
    keepDraft('102', draftKey, original, target)
    const { result } = renderHook(
      () => {
        const { checkOfContent, done } = useGridChecks(ENTRIES, true)
        const bad = useMemo(
          () => ENTRIES.filter(([, id]) => needsFix(checkOfContent(id))).length,
          [checkOfContent],
        )
        return { bad, done }
      },
      { wrapper },
    )
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(result.current.bad).toBe(2)
    act(() => {
      keepDraft('102', draftKey, { ...original, grid: { bpm: BPM, anchorMs: 0 } }, target)
    })
    await waitFor(() => expect(result.current.bad).toBe(1))
  })

  it('measures behind whatever the DJ opens, asking for the measure at low priority', async () => {
    const { gridAudit, wrapper } = setup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(gridAudit).toHaveBeenCalledWith('102', expect.any(Array), 'low')
  })

  // After an update the sweep keeps the reading an older detector left, and the editor or the
  // batch hears the track again. The row kept its old warning until the app was restarted.
  it('takes the reading the editor or the batch just heard for a grid it already judged', async () => {
    const { gridAudit, client, wrapper } = setup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(needsFix(result.current.checkOf('t2'))).toBe(true)
    const beats = readOn('102', ANCHORS['102']).grid.map((b) => b.ms)
    gridAudit.mockImplementation(async (_id, heard) => ({
      windows: heard.filter((_, i) => i % 8 === 0).map((ms) => ({ ms, offsetMs: 0 })),
      total: Math.ceil(heard.length / 8),
      periodMs: PERIOD,
      heardPerMinute: 30,
    }))
    await act(() => client.fetchQuery(gridAuditQuery('102', beats)))
    await waitFor(() => expect(needsFix(result.current.checkOf('t2'))).toBe(false))
    expect(gridAudit).toHaveBeenCalledTimes(4)
  })

  // Opening a track on a volume not mounted hears nothing: that is no reading, and the track
  // left Rejilla mal as if it had never been measured.
  it('keeps the reading it has when the editor could not hear the track', async () => {
    const { gridAudit, client, wrapper } = setup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    const before = result.current.checkOf('t2')
    expect(needsFix(before)).toBe(true)
    const beats = readOn('102', ANCHORS['102']).grid.map((b) => b.ms)
    gridAudit.mockResolvedValue(null)
    await act(() => client.fetchQuery(gridAuditQuery('102', beats)))
    expect(result.current.checkOf('t2')).toEqual(before)
  })

  // A track that starts mid-kick is drawn in the editor with one more beat at 0, so what the
  // editor heard never matched the grid the list had judged: opening the track heard it with
  // the new detector and the list kept the old verdict, also after a restart.
  it('hears again the grid it judged when the editor heard it with its first kick drawn at 0', async () => {
    const { gridAudit, client, wrapper } = setup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(needsFix(result.current.checkOf('t2'))).toBe(true)
    const beats = readOn('102', ANCHORS['102']).grid.map((b) => b.ms)
    gridAudit.mockImplementation(async (_id, heard) => ({
      windows: heard.filter((_, i) => i % 8 === 0).map((ms) => ({ ms, offsetMs: 0 })),
      total: Math.ceil(heard.length / 8),
      periodMs: PERIOD,
      heardPerMinute: 30,
    }))
    await act(() => client.fetchQuery(gridAuditQuery('102', [0, ...beats])))
    await waitFor(() => expect(needsFix(result.current.checkOf('t2'))).toBe(false))
    expect(gridAudit).toHaveBeenLastCalledWith('102', beats, 'high')
  })

  it('recounts when tolerance changes without measuring again', async () => {
    const { gridAudit, wrapper } = setup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    const count = (ms: number) =>
      ENTRIES.filter(([id]) => needsFix(result.current.checkOf(id), ms)).length
    expect(count(10)).toBe(2)
    expect(count(20)).toBe(1)
    expect(count(5)).toBe(3)
    expect(gridAudit).toHaveBeenCalledTimes(3)
  })

  it('drops a track from the count once its saved grid is the adjusted one, measuring only that grid again', async () => {
    const reads: Record<string, TrackCues> = {
      '101': readOn('101', 0),
      '102': readOn('102', 102),
      '103': readOn('103', 0),
    }
    const { client, gridAudit, wrapper } = setup(
      vi.fn<Api['cues']['trackCues']>(async (id) => reads[id]),
    )
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(needsFix(result.current.checkOf('t2'))).toBe(true)
    reads['102'] = readOn('102', 0)
    await act(async () => {
      await client.invalidateQueries({ queryKey: trackCuesQuery('102').queryKey.slice(0, 1) })
    })
    await waitFor(() => expect(needsFix(result.current.checkOf('t2'))).toBe(false))
    expect(gridAudit).toHaveBeenCalledTimes(4)
  })

  // A grid the DJ accepted is known by its fingerprint: the filter and the batch ask for the
  // one the sweep read, and must get the new one as soon as the grid changes.
  it('tells the fingerprint of the grid it read for each track, and the new one once the grid changes', async () => {
    const reads: Record<string, TrackCues> = {
      '101': readOn('101', 0),
      '102': { ...readOn('102', 102), gridFingerprint: 'g-late' },
      '103': readOn('103', 0),
    }
    const { client, wrapper } = setup(vi.fn<Api['cues']['trackCues']>(async (id) => reads[id]))
    expect(gridFingerprintOf('102')).toBeUndefined()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(gridFingerprintOf('102')).toBe('g-late')
    expect(gridFingerprintOf('101')).toBe('g0')
    reads['102'] = { ...readOn('102', 0), gridFingerprint: 'g-fixed' }
    await act(async () => {
      await client.invalidateQueries({ queryKey: trackCuesQuery('102').queryKey.slice(0, 1) })
    })
    await waitFor(() => expect(gridFingerprintOf('102')).toBe('g-fixed'))
  })

  // The DJ analysed or moved grids in rekordbox with Surco open, and asks the batch to check
  // again: the list must reflect what the program holds now, not what it read at first.
  it('reads again the grid the program holds now for the tracks asked, telling each one done', async () => {
    const reads: Record<string, TrackCues> = {
      '101': readOn('101', 0),
      '102': readOn('102', 0),
      '103': readOn('103', 0),
    }
    const { client, wrapper } = setup(vi.fn<Api['cues']['trackCues']>(async (id) => reads[id]))
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(needsFix(result.current.checkOf('t2'))).toBe(false)
    reads['102'] = { ...readOn('102', 102), gridFingerprint: 'g-moved' }
    const steps: number[] = []
    await act(() => readGridsAgain(client, ['101', '102'], (done) => steps.push(done)))
    expect(steps).toEqual([1, 2])
    expect(gridFingerprintOf('102')).toBe('g-moved')
    await waitFor(() => expect(needsFix(result.current.checkOf('t2'))).toBe(true))
  })

  // Hearing the same beats again gives the same reading, and decoding a whole playlist takes
  // minutes: checking again costs a read of the library unless a grid changed.
  it('hears no grid again that the program still holds as it was', async () => {
    const { client, gridAudit, trackCues, wrapper } = setup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    await act(() => readGridsAgain(client, ['101', '102', '103'], () => {}))
    expect(trackCues).toHaveBeenCalledTimes(6)
    expect(gridAudit).toHaveBeenCalledTimes(3)
  })

  // A save tells the list twice: when it is queued and when the program has it. The second
  // word arrived while the first reading was still on its way and was dropped, so a grid
  // saved 40 ms off its kicks stayed "fine" in the filter and in the batch until a restart.
  it('reads a track again when its grid lands while an earlier reading of it is still on its way', async () => {
    const reads: Record<string, TrackCues> = {
      '101': readOn('101', 0),
      '102': readOn('102', 0),
      '103': readOn('103', 0),
    }
    let held: (() => void) | null = null
    let hold = false
    const queued = vi.fn<Api['cues']['queued']>(
      () =>
        new Promise((resolve) => {
          if (hold) held = () => resolve(null)
          else resolve(null)
        }),
    )
    const { client, wrapper } = setup(
      vi.fn<Api['cues']['trackCues']>(async (id) => reads[id]),
      queued,
    )
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(needsFix(result.current.checkOf('t2'))).toBe(false)
    hold = true
    void client.invalidateQueries({ queryKey: ['rekordbox-queued-cues', '102'] })
    await waitFor(() => expect(held).not.toBeNull())
    hold = false
    reads['102'] = readOn('102', 102)
    void client.invalidateQueries({ queryKey: trackCuesQuery('102').queryKey })
    await act(async () => held?.())
    await waitFor(() => expect(needsFix(result.current.checkOf('t2'))).toBe(true))
  })

  // A grid the editor reads on its own lines is read so in the list too: on the program's lines a
  // grid laid across them reads half a beat off however well it sits, and the track freshly
  // fixed in the editor showed in the list as off until the program took the save.
  describe('over a grid read on its own lines', () => {
    const ON_TIME: EditableGrid = { bpm: BPM, anchorMs: 4 }
    const HEARD_MS = 4 + (3 / 8) * PERIOD
    const FIT: GridFit = { bpm: BPM, firstMs: HEARD_MS }
    const LAID: EditableGrid = { bpm: BPM, anchorMs: HEARD_MS }
    const waiting = (flag: { ownLines?: true }): QueuedCues =>
      JSON.parse(
        JSON.stringify({
          wanted: [],
          fingerprint: 'f0',
          grid: LAID,
          gridFingerprint: 'q',
          ...flag,
        }),
      )

    function setupLaid(queued: QueuedCues | null) {
      const gridAudit = vi.fn<Api['cues']['gridAudit']>(async (_id, beats) =>
        auditHeard(FIT, beats),
      )
      installApi({
        cues: {
          trackCues: async (id) => ({
            ...readOn(id, 0),
            grid: gridBeats(ON_TIME, DURATION_MS),
          }),
          gridAudit,
          queued: async (id) => (id === '102' ? queued : null),
        },
      })
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children)
      return { gridAudit, client, wrapper }
    }

    it('finds the grid waiting in the program’s queue on the beat', async () => {
      const { wrapper } = setupLaid(waiting({ ownLines: true }))
      const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
      await waitFor(() => expect(result.current.done).toBe(3))
      expect(needsFix(result.current.checkOf('t2'))).toBe(false)
    })

    it('reads the same grid queued with no flag on the program’s lines', async () => {
      const { wrapper } = setupLaid(waiting({}))
      const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
      await waitFor(() => expect(result.current.done).toBe(3))
      expect(needsFix(result.current.checkOf('t2'))).toBe(true)
    })

    it('finds the unsaved draft of that grid on the beat', async () => {
      const { wrapper } = setupLaid(null)
      const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
      await waitFor(() => expect(result.current.done).toBe(3))
      const laid = queuedGridOf({ grid: { ...LAID }, ownLines: true }) as EditableGrid
      act(() => {
        keepDraft(
          '102',
          cueDraftKey('102', 'f0', null),
          startDraft([], 'f', [], laid, 'g0', ON_TIME),
          {
            path: '/m/102.mp3',
            label: '102',
            fingerprint: 'f0',
          },
        )
      })
      await waitFor(() => expect(result.current.checkOf('t2')).toBeDefined())
      expect(needsFix(result.current.checkOf('t2'))).toBe(false)
    })

    it('keeps it on the beat when the editor hears that grid again', async () => {
      const { gridAudit, client, wrapper } = setupLaid(waiting({ ownLines: true }))
      const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
      await waitFor(() => expect(result.current.done).toBe(3))
      const beats = gridBeats(LAID, DURATION_MS).map((b) => b.ms)
      await act(() => client.fetchQuery(gridAuditQuery('102', beats)))
      expect(gridAudit).toHaveBeenCalledTimes(4)
      expect(needsFix(result.current.checkOf('t2'))).toBe(false)
    })
  })
})

// With every import analysed, the grid of each of 8,000 Traktor rows is measured, and each
// measure re-rendered the whole App and recounted every filter over the list: 130 renders a
// second, the list's read starved behind them. A burst of measures is told in batches.
// The re-measure the DJ agreed to once, after the reading was made continuous: the list keeps
// what it had read until the new reading arrives, so the counts never drop to zero and Adjust is
// never disabled for a track that had a reading.
describe('useGridChecks with readings an older detector left', () => {
  const onTheBeat = (beats: number[]): GridAudit => ({
    windows: beats.filter((_, i) => i % 8 === 0).map((ms) => ({ ms, offsetMs: 0 })),
    total: Math.ceil(beats.length / 8),
    periodMs: PERIOD,
    heardPerMinute: 30,
  })

  function staleSetup(renewed: (beats: number[]) => GridAudit | null = onTheBeat) {
    const setUp = setup()
    setUp.gridAudit.mockImplementation(async (_id, beats, priority) =>
      priority === 'renew' ? renewed(beats) : { ...auditOnKicks(beats), stale: true },
    )
    return setUp
  }

  it('shows the old reading at once, counted as done, and replaces it with the one heard again', async () => {
    const { gridAudit, wrapper } = staleSetup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    const lows = gridAudit.mock.calls.filter((c) => c[2] === 'low')
    expect(lows).toHaveLength(3)
    await waitFor(() => expect(needsFix(result.current.checkOf('t2'))).toBe(false))
    expect(gridAudit.mock.calls.filter((c) => c[2] === 'renew').map((c) => c[0])).toEqual(
      expect.arrayContaining(['101', '102', '103']),
    )
  })

  it('has a reading for every track that had one while it hears them again, never measuring', async () => {
    const { gridAudit, wrapper } = staleSetup()
    const renewing: (() => void)[] = []
    gridAudit.mockImplementation(async (_id, beats, priority) =>
      priority === 'renew'
        ? new Promise((resolve) => renewing.push(() => resolve(onTheBeat(beats))))
        : { ...auditOnKicks(beats), stale: true },
    )
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(renewing.length).toBeGreaterThan(0))
    for (const id of ['t1', 't2', 't3']) expect(result.current.checkOf(id)).toBeTruthy()
    expect(needsFix(result.current.checkOf('t2'))).toBe(true)
  })

  // Hearing a track again decodes it: the list first reads every row, quick from what is kept,
  // and only then spends the sweep's workers on hearing them again.
  it('hears a track again only once every row of the list is read or being read', async () => {
    const entries = Array.from({ length: 8 }, (_, i): [string, string] => [`t${i}`, `${300 + i}`])
    const { gridAudit, wrapper } = staleSetup()
    const trackCues = vi.fn<Api['cues']['trackCues']>(async (id) => readOn(id, 7))
    installApi({ cues: { trackCues, gridAudit, queued: async () => null } })
    const readAtRenewal: number[] = []
    gridAudit.mockImplementation(async (_id, beats, priority) => {
      if (priority !== 'renew') return { ...auditOnKicks(beats), stale: true }
      readAtRenewal.push(trackCues.mock.calls.length)
      return onTheBeat(beats)
    })
    const { result } = renderHook(() => useGridChecks(entries, true), { wrapper })
    await waitFor(() => expect(readAtRenewal).toHaveLength(8))
    // The other worker may still be reading the last row.
    expect(readAtRenewal[0]).toBeGreaterThanOrEqual(7)
    await waitFor(() => expect(result.current.done).toBe(8))
  })

  // To review judged some grids on readings an older detector took: they are judged again on
  // the reading heard now, and never on one told stale.
  it('tells a reading of the grid the program holds once it is heard now, never before', async () => {
    const { wrapper } = staleSetup()
    const told: [string, boolean][] = []
    const stop = onSweptGridCheck((id, check) =>
      told.push([id, !!check && needsGridFix(check, 10)]),
    )
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    expect(told.filter(([, off]) => off)).toEqual([])
    await waitFor(() => expect(told).toHaveLength(3))
    stop()
    expect(told).toEqual(
      expect.arrayContaining([
        ['101', false],
        ['102', false],
        ['103', false],
      ]),
    )
  })

  // Main hands back the reading it had, told stale again, when the file cannot be decoded now.
  it('tells nothing of a track it could not hear again', async () => {
    const { gridAudit, wrapper } = staleSetup((beats) => ({ ...onTheBeat(beats), stale: true }))
    const told: string[] = []
    const stop = onSweptGridCheck((id) => told.push(id))
    renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() =>
      expect(gridAudit.mock.calls.filter((c) => c[2] === 'renew')).toHaveLength(3),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    stop()
    expect(told).toEqual([])
  })

  it('tells a reading already heard now as the sweep reads it', async () => {
    const { wrapper } = setup()
    const told: string[] = []
    const stop = onSweptGridCheck((id) => told.push(id))
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    stop()
    expect(told.sort()).toEqual(['101', '102', '103'])
  })

  // An entry set aside for another audio leaves only once both lengths are known to agree: the
  // reading is told with the lengths it was judged on.
  it('tells a reading with the two lengths of the track as read', async () => {
    const { wrapper } = setup(
      vi.fn<Api['cues']['trackCues']>(async (id) => ({
        ...readOn(id, ANCHORS[id]),
        ...(id === '101' ? { analysisMs: DURATION_MS, fileMs: DURATION_MS + 40 } : {}),
      })),
    )
    const told: [string, unknown][] = []
    const stop = onSweptGridCheck((id, _check, lengths) => told.push([id, lengths]))
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    stop()
    expect(told).toEqual(
      expect.arrayContaining([
        ['101', { analysisMs: DURATION_MS, fileMs: DURATION_MS + 40 }],
        ['102', {}],
      ]),
    )
  })

  // Whether the analysis sits a few frames off its file is told by the band of the file's format,
  // and only together with the lengths of the same read.
  it('tells the format of the file with the lengths it came with', async () => {
    const lengths = { analysisMs: DURATION_MS, fileMs: DURATION_MS + 132, format: 'lossless' }
    const { wrapper } = setup(
      vi.fn<Api['cues']['trackCues']>(async (id) => ({
        ...readOn(id, ANCHORS[id]),
        ...(id === '101' ? { ...lengths, format: 'lossless' as const } : {}),
      })),
    )
    const told: [string, unknown][] = []
    const stop = onSweptGridCheck((id, _check, read) => told.push([id, read]))
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    stop()
    expect(told.filter(([id]) => id === '101')).toContainEqual(['101', lengths])
  })

  // Analysed again in the program, the track may have a grid the sweep hears nothing of (gated
  // or with no kicks): the lengths agreeing are told anyway, so an entry for another audio leaves.
  it('tells the agreeing lengths of a track whose grid it hears nothing of', async () => {
    const lengths = { analysisMs: DURATION_MS, fileMs: DURATION_MS + 40 }
    const { wrapper } = setup(
      vi.fn<Api['cues']['trackCues']>(async (id) => ({
        ...readOn(id, ANCHORS[id]),
        ...(id === '101' ? { ...lengths, analysed: false } : {}),
      })),
    )
    const told: [string, unknown, unknown][] = []
    const stop = onSweptGridCheck((id, check, read) => told.push([id, check, read]))
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    stop()
    expect(told.filter(([id]) => id === '101')).toEqual([['101', null, lengths]])
  })

  // What To review judged is the grid the program holds, not one the DJ is still drafting.
  it('tells nothing of a reading of a grid still being drafted', async () => {
    const { wrapper } = setup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    const told: string[] = []
    const stop = onSweptGridCheck((id) => told.push(id))
    const programGrid = editableGridOf(readOn('102', 102).grid) as EditableGrid
    const adjusted = startDraft([], 'f', [], { bpm: BPM, anchorMs: 0 }, 'g0', programGrid)
    act(() => {
      keepDraft('102', cueDraftKey('102', 'f0', null), adjusted, {
        path: '/m/102.mp3',
        label: '102',
        fingerprint: 'f0',
      })
    })
    await waitFor(() => expect(needsFix(result.current.checkOf('t2'))).toBe(false))
    stop()
    expect(told).toEqual([])
  })

  // The DJ saved a grid by hand, or rekordbox analysed the track again, while its renewal waited:
  // hearing the old beats would decode for a grid nobody holds, and To review would be judged on it.
  it('drops a renewal of a grid the program no longer holds', async () => {
    const reads: Record<string, TrackCues> = {
      '101': readOn('101', 7),
      '102': readOn('102', 102),
      '103': readOn('103', 15),
    }
    const oldBeats = reads['103'].grid.map((b) => b.ms)
    const { gridAudit, client, wrapper } = setup(
      vi.fn<Api['cues']['trackCues']>(async (id) => reads[id]),
    )
    const held: (() => void)[] = []
    gridAudit.mockImplementation(async (_id, beats, priority) => {
      if (priority !== 'renew') return { ...auditOnKicks(beats), stale: true }
      if (held.length < 2)
        return new Promise((resolve) => held.push(() => resolve(onTheBeat(beats))))
      return { ...onTheBeat(beats), stale: true }
    })
    const told: string[] = []
    const stop = onSweptGridCheck((id) => told.push(id))
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(held).toHaveLength(2))
    reads['103'] = readOn('103', 40)
    await act(() => client.invalidateQueries({ queryKey: trackCuesQuery('103').queryKey }))
    await waitFor(() => expect(result.current.checkOf('t3')).toBeTruthy())
    await act(async () => {
      for (const release of held) release()
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    stop()
    const renewed103 = gridAudit.mock.calls.filter((c) => c[0] === '103' && c[2] === 'renew')
    expect(renewed103.map((c) => c[1])).not.toContainEqual(oldBeats)
    expect(told).not.toContain('103')
  })

  it('hears again only the readings told stale', async () => {
    const { gridAudit, wrapper } = setup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() => expect(result.current.done).toBe(3))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(gridAudit.mock.calls.filter((c) => c[2] === 'renew')).toEqual([])
  })

  // A volume not mounted: the track cannot be heard now, and the reading it had is still the
  // best there is.
  it('keeps the old reading when the track cannot be heard again', async () => {
    const { gridAudit, wrapper } = staleSetup(() => null)
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })
    await waitFor(() =>
      expect(gridAudit.mock.calls.filter((c) => c[2] === 'renew')).toHaveLength(3),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(needsFix(result.current.checkOf('t2'))).toBe(true)
  })
})

describe('useGridChecks telling a burst of measures', () => {
  it('re-renders about once a second while measures keep landing, and ends with all of them', async () => {
    const entries = Array.from({ length: 30 }, (_, i): [string, string] => [`t${i}`, `${200 + i}`])
    const { wrapper } = setup(vi.fn<Api['cues']['trackCues']>(async (id) => readOn(id, 7)))
    let renders = 0
    const { result } = renderHook(
      () => {
        renders++
        return useGridChecks(entries, true)
      },
      { wrapper },
    )

    await waitFor(() => expect(result.current.done).toBe(30), { timeout: 3000 })

    expect(renders).toBeLessThanOrEqual(5)
  })

  it('tells the last reading of the list at once, since readings already kept land in a moment and the batch editor showed them measuring for a whole second', async () => {
    const { wrapper } = setup()
    const { result } = renderHook(() => useGridChecks(ENTRIES, true), { wrapper })

    await waitFor(() => expect(result.current.done).toBe(3), { timeout: 300 })

    expect(ENTRIES.every(([trackId]) => result.current.checkOf(trackId) !== undefined)).toBe(true)
  })
})
