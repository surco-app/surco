// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { HOT_KINDS } from '../../../shared/cueRules'
import { type EditableGrid, type GridFit, gridBeats } from '../../../shared/gridEdit'
import type { QueuedCues, TrackCues } from '../../../shared/types'
import { installApi, testSettings } from '../test/api'
import { auditHeard } from '../test/heardGrid'
import { adjustGrids } from './cueGridBatch'
import { gridAdjusts, resetCueSession, unsavedCueTracks } from './cueSession'

// The whole file runs with an engine that has an opinion. The batch with the engine the app is
// built with by default is in cueGridBatch.test.ts, untouched.
vi.mock('../../../shared/gridEngine', async () => {
  const { fixtureGridEngine } = await import('../../../shared/gridEngine/fixture')
  return { gridEngine: fixtureGridEngine }
})

const BPM = 145
const DURATION_MS = 300000
const PERIOD = 60000 / BPM
const ON_TIME: EditableGrid = { bpm: BPM, anchorMs: 4 }
// The beat heard 3/8 of a beat past the program's lines.
const HEARD_MS = 4 + (3 / 8) * PERIOD
const PHASES = Array.from({ length: 40 }, (_, i) => ({ ms: 6800 * (i + 1), firstMs: HEARD_MS }))

const readOn = (contentId: string, grid: EditableGrid): TrackCues => {
  const beats = gridBeats(grid, DURATION_MS)
  return {
    contentId,
    analysed: true,
    grid: beats,
    strong: [],
    phrases: [],
    cues: [50, 300, 600].map((i, n) => ({
      id: `${contentId}-c${n}`,
      ms: beats[i].ms,
      kind: HOT_KINDS[n],
      color: null,
      loop: false,
    })),
    wave: null,
    durationMs: DURATION_MS,
    fingerprint: 'f0',
    gridFingerprint: 'g0',
  }
}

const settings = {
  cueGridTolerance: testSettings.cueGridTolerance,
  cueFlows: testSettings.cueFlows,
  activeCueFlow: testSettings.activeCueFlow,
  cueQuantize: testSettings.cueQuantize,
  cueLettersByTime: testSettings.cueLettersByTime,
  cueFlowToRekordbox: false,
  cueFlowToTraktor: false,
  cueFlowToEngine: false,
  cueFlowToSerato: false,
  cueFlowToVirtualdj: false,
}

afterEach(resetCueSession)

function setup(fit: GridFit, queued: QueuedCues | null = null) {
  const gridFit = vi.fn<Api['cues']['gridFit']>(async () => fit)
  installApi({
    gridReviews: {
      list: async () => ({ entries: [], accepted: {} }),
      add: async () => true,
      remove: async () => true,
      accept: async () => true,
      reviewAudio: async () => true,
      replace: async () => true,
      onChanged: () => () => {},
    },
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async () => readOn('204', ON_TIME)),
      queued: vi.fn<Api['cues']['queued']>(async () => queued),
      gridFit,
      gridAudit: vi.fn<Api['cues']['gridAudit']>(async (_id, beats) => auditHeard(fit, beats)),
    },
  })
  return { gridFit, client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }
}

const target = { contentId: '204', path: '/m/204.mp3', label: '204' }
const askedEngine = (gridFit: ReturnType<typeof setup>['gridFit']) =>
  gridFit.mock.calls.filter(([, priority]) => priority === 'engine').length

describe('Ajustar rejilla with a grid engine that lays on the beat it hears', () => {
  // Nobody watches a batch move a grid: where the engine and the program's lines name different
  // beats it leaves the grid as it was, for the DJ to look at.
  it('leaves a grid the engine would lay across the program’s lines where it was', async () => {
    const { gridFit, client } = setup({
      bpm: BPM,
      firstMs: HEARD_MS,
      phases: PHASES,
      engineData: { lays: 1 },
    })
    await adjustGrids(client, [target], settings)
    expect(gridAdjusts().get('204')).toMatchObject({
      kind: 'review',
      reason: { kind: 'editor' },
    })
    expect([...unsavedCueTracks()]).toEqual([])
    expect(askedEngine(gridFit)).toBe(0)
  })

  // Hearing a track again for the engine is for the editor's Cuadrar alone: a batch over a
  // playlist would decode every track the DJ measured before.
  it('hears no track again for the data its kept fit lacks, though the engine would ask for it', async () => {
    const { gridFit, client } = setup({ bpm: BPM, firstMs: HEARD_MS, phases: PHASES })
    await adjustGrids(client, [target], settings)
    expect(gridAdjusts().get('204')).toBeDefined()
    expect(gridFit).toHaveBeenCalled()
    expect(askedEngine(gridFit)).toBe(0)
  })

  // The grid the editor's Cuadrar laid across the program's lines waits in the program's queue.
  // The batch reads it on its own lines, as the editor does, and so finds it on the beat.
  describe('over the grid Cuadrar laid, still waiting in the program’s queue', () => {
    const fit = { bpm: BPM, firstMs: HEARD_MS, phases: PHASES, engineData: { lays: 1 } }
    const waiting = (flag: { ownLines?: true }): QueuedCues =>
      JSON.parse(
        JSON.stringify({
          wanted: readOn('204', ON_TIME).cues.map(({ id, ms, kind, color }) => ({
            id,
            ms,
            kind,
            color,
          })),
          fingerprint: 'f0',
          grid: { bpm: BPM, anchorMs: HEARD_MS },
          gridFingerprint: 'g0',
          ...flag,
        }),
      )

    it('finds it on the beat and sends it to nobody to review', async () => {
      const { gridFit, client } = setup(fit, waiting({ ownLines: true }))
      await adjustGrids(client, [target], settings)
      expect(gridAdjusts().get('204')?.kind).toBe('fine')
      expect(askedEngine(gridFit)).toBe(0)
    })

    it('reads the same grid saved with no flag on the program’s lines', async () => {
      const { client } = setup(fit, waiting({}))
      await adjustGrids(client, [target], settings)
      expect(gridAdjusts().get('204')?.kind).not.toBe('fine')
    })
  })
})
