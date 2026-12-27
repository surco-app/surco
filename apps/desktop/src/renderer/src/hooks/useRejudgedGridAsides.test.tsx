// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { GridAudit } from '../../../shared/gridAudit'
import { gridBeats } from '../../../shared/gridEdit'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { TrackCues } from '../../../shared/types'
import { installApi } from '../test/api'
import { resetGridChecks, useGridChecks } from './useGridChecks'
import { useRejudgedGridAsides } from './useRejudgedGridAsides'

afterEach(resetGridChecks)

const BPM = 145
const DURATION_MS = 300000
const PERIOD = 60000 / BPM

const readOn = (contentId: string): TrackCues => ({
  contentId,
  analysed: true,
  grid: gridBeats({ bpm: BPM, anchorMs: 102 }, DURATION_MS),
  strong: [],
  phrases: [],
  cues: [],
  wave: null,
  durationMs: DURATION_MS,
  fingerprint: 'f0',
  gridFingerprint: 'g0',
})

const offBy =
  (ms: number) =>
  (beats: number[]): GridAudit => ({
    windows: beats.filter((_, i) => i % 8 === 0).map((at) => ({ ms: at, offsetMs: ms })),
    total: Math.ceil(beats.length / 8),
    periodMs: PERIOD,
    heardPerMinute: 30,
  })

const ENTRY: GridReviewEntry = {
  collection: '',
  contentId: '102',
  path: '/m/102.mp3',
  label: '102',
  at: 1,
  state: { kind: 'aside', reason: { kind: 'noBetter', beforeMs: 30, afterMs: 30 } },
}

function sweep(
  old: (beats: number[]) => GridAudit,
  renewed: (beats: number[]) => GridAudit,
  entry: GridReviewEntry = ENTRY,
  lengths: Partial<TrackCues> = {},
) {
  const renewing: (() => void)[] = []
  const gridAudit = vi.fn<Api['cues']['gridAudit']>(async (_id, beats, priority) =>
    priority === 'renew'
      ? new Promise((resolve) => renewing.push(() => resolve(renewed(beats))))
      : { ...old(beats), stale: true },
  )
  const replace = vi.fn<Api['gridReviews']['replace']>(async () => true)
  installApi({
    cues: {
      trackCues: async (id) => ({ ...readOn(id), ...lengths }),
      queued: async () => null,
      gridAudit,
    },
    gridReviews: {
      list: async () => ({ entries: [structuredClone(entry)], accepted: {} }),
      add: async () => true,
      remove: async () => true,
      accept: async () => true,
      replace,
      reviewAudio: async () => true,
      onChanged: () => () => {},
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const reviews = { entries: [entry], accepted: new Map<string, string>() }
  renderHook(
    () => {
      useGridChecks([['t2', '102']], true)
      useRejudgedGridAsides(reviews, 10)
    },
    { wrapper },
  )
  return { renewing, replace }
}

describe('useRejudgedGridAsides', () => {
  // The track was set aside on the reading of an older detector: heard now it reads on the
  // kicks, and To review stops asking the DJ to look at a grid that needs nothing.
  it('takes out of To review a track set aside on an old reading once the sweep hears it fine', async () => {
    const { renewing, replace } = sweep(offBy(30), offBy(1))
    await waitFor(() => expect(renewing).toHaveLength(1))
    expect(replace).not.toHaveBeenCalled()
    renewing[0]()
    await waitFor(() => expect(replace).toHaveBeenCalledWith(ENTRY, null))
  })

  // The old reading may read fine where the new one does not: only the new one is judged.
  it('keeps it while the sweep hears it still off, whatever the old reading said', async () => {
    const { renewing, replace } = sweep(offBy(1), offBy(30))
    await waitFor(() => expect(renewing).toHaveLength(1))
    renewing[0]()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(replace).not.toHaveBeenCalled()
  })

  // Analysed again in the program, the track reads with both lengths in agreement: the one
  // thing its entry asked for is done.
  const OTHER: GridReviewEntry = {
    ...ENTRY,
    state: { kind: 'aside', reason: { kind: 'otherAudio' } },
  }

  it('takes out a track set aside for another audio once it is heard with both lengths agreeing', async () => {
    const { renewing, replace } = sweep(offBy(30), offBy(30), OTHER, {
      analysisMs: DURATION_MS,
      fileMs: DURATION_MS + 40,
    })
    await waitFor(() => expect(renewing).toHaveLength(1))
    renewing[0]()
    await waitFor(() => expect(replace).toHaveBeenCalledWith(OTHER, null))
  })

  it('keeps it while the length of the file is unknown', async () => {
    const { renewing, replace } = sweep(offBy(30), offBy(30), OTHER, { analysisMs: DURATION_MS })
    await waitFor(() => expect(renewing).toHaveLength(1))
    renewing[0]()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(replace).not.toHaveBeenCalled()
  })

  it('turns a track set aside for another reason into other audio once the sweep tells it apart', async () => {
    const { replace } = sweep(offBy(30), offBy(30), ENTRY, {
      analysisMs: DURATION_MS,
      fileMs: DURATION_MS * 1.06,
    })
    await waitFor(() => expect(replace).toHaveBeenCalledWith(ENTRY, OTHER))
  })
})
