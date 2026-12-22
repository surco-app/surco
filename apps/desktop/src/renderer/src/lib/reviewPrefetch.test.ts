// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { TrackCues } from '../../../shared/types'
import {
  cueWaveDetailQuery,
  cueWaveFineQuery,
  gridAuditQuery,
  gridFitQuery,
  queuedCuesQuery,
  trackCuesQuery,
} from '../hooks/useTrackCues'
import { installApi } from '../test/api'
import { nextToPrefetch, prefetchReviewTrack, prefetchWhenIdle } from './reviewPrefetch'
import { type ReviewRun, reviewQueueOf } from './reviewRun'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const BEATS_102 = [0, 500, 1000, 1500]

const read = (contentId: string): TrackCues => ({
  contentId,
  analysed: true,
  grid: BEATS_102.map((ms, i) => ({ ms, beat: (i % 4) + 1 })),
  strong: [],
  phrases: [],
  cues: [],
  wave: null,
  durationMs: 2000,
  fingerprint: 'f0',
  gridFingerprint: 'g0',
  clockLeadMs: 0,
})

const runAt = (ids: string[], at: number): ReviewRun => ({
  id: 1,
  queue: reviewQueueOf(
    ids.map(
      (contentId) =>
        ({
          collection: '',
          contentId,
          path: `/m/${contentId}.wav`,
          label: `Track ${contentId}`,
          at: 1,
          state: { kind: 'aside', reason: { kind: 'split' } },
        }) as GridReviewEntry,
    ),
    ids,
  ),
  at,
  decided: {},
  history: [],
  advancing: false,
})

const install = () =>
  installApi({
    logError: vi.fn(),
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => read(id)),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => null),
      waveFine: vi.fn<Api['cues']['waveFine']>(async () => null),
      gridFit: vi.fn<Api['cues']['gridFit']>(async () => null),
      gridAudit: vi.fn<Api['cues']['gridAudit']>(async () => null),
    },
  })

const keysIn = (client: QueryClient) =>
  client
    .getQueryCache()
    .findAll()
    .map((q) => q.queryKey)

describe('the next track of a quick review', () => {
  it('prefetches the next track only, and nothing past the last', () => {
    expect(nextToPrefetch(runAt(['1', '2', '3'], 0))).toBe('2')
    expect(nextToPrefetch(runAt(['1', '2', '3'], 2))).toBeNull()
    expect(nextToPrefetch(runAt(['1'], 0))).toBeNull()
    expect(nextToPrefetch(runAt(['1'], 1))).toBeNull()
  })

  // What the editor reads on arriving, so «next» opens on what is already in hand.
  it('reads the next track’s cues, queue, waves, fit and the audit of its program beats', async () => {
    install()
    const client = new QueryClient()
    await prefetchReviewTrack(client, '102')
    expect(keysIn(client)).toEqual(
      expect.arrayContaining([
        trackCuesQuery('102').queryKey,
        queuedCuesQuery('102').queryKey,
        cueWaveDetailQuery('102').queryKey,
        cueWaveFineQuery('102').queryKey,
        gridFitQuery('102').queryKey,
        gridAuditQuery('102', BEATS_102).queryKey,
      ]),
    )
    expect(window.api.cues.gridAudit).toHaveBeenCalledWith('102', BEATS_102, 'high')
  })

  // A read that fails is the editor's to meet when the DJ arrives; ahead of time it is logged.
  it('logs a read that fails and tells nothing on screen', async () => {
    install()
    vi.mocked(window.api.cues.trackCues).mockRejectedValueOnce(new Error('gone'))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await expect(prefetchReviewTrack(client, '102')).resolves.toBeUndefined()
    expect(window.api.logError).toHaveBeenCalledWith(expect.stringContaining('gone'))
    expect(window.api.cues.gridAudit).not.toHaveBeenCalled()
  })

  it('waits for idle and can be called off', () => {
    install()
    const idle = new Map<number, () => void>()
    const runIdle = () => {
      for (const f of idle.values()) f()
      idle.clear()
    }
    vi.stubGlobal('requestIdleCallback', (f: () => void) => idle.set(idle.size + 1, f).size)
    vi.stubGlobal('cancelIdleCallback', (id: number) => idle.delete(id))
    const client = new QueryClient()
    const cancel = prefetchWhenIdle(client, '102')
    expect(window.api.cues.trackCues).not.toHaveBeenCalled()
    cancel()
    runIdle()
    expect(window.api.cues.trackCues).not.toHaveBeenCalled()
    prefetchWhenIdle(client, '102')
    runIdle()
    expect(window.api.cues.trackCues).toHaveBeenCalledWith('102')
  })

  // The run moved past the track while its reads were out: hearing its grid then takes a 'high'
  // turn the track on screen waits for, for a track nobody is going to.
  it('hears nothing more of a track called off while its reads were out, and logs no call-off', async () => {
    install()
    let answer: (cues: TrackCues) => void = () => {}
    vi.mocked(window.api.cues.trackCues).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    vi.mocked(window.api.cues.gridFit).mockReturnValueOnce(new Promise(() => {}))
    vi.stubGlobal('requestIdleCallback', (f: () => void) => {
      f()
      return 1
    })
    vi.stubGlobal('cancelIdleCallback', () => {})
    const client = new QueryClient()
    const stop = prefetchWhenIdle(client, '102')
    await vi.waitFor(() => expect(window.api.cues.gridFit).toHaveBeenCalled())
    stop()
    await client.cancelQueries({ queryKey: gridFitQuery('102').queryKey })
    answer(read('102'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(window.api.cues.gridAudit).not.toHaveBeenCalled()
    expect(window.api.logError).not.toHaveBeenCalled()
  })

  it('falls back to the next turn where there is no idle callback', () => {
    install()
    vi.useFakeTimers()
    vi.stubGlobal('requestIdleCallback', undefined)
    const client = new QueryClient()
    prefetchWhenIdle(client, '102')
    expect(window.api.cues.trackCues).not.toHaveBeenCalled()
    vi.advanceTimersByTime(0)
    expect(window.api.cues.trackCues).toHaveBeenCalledWith('102')
  })
})
