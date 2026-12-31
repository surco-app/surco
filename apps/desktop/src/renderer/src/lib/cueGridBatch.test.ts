// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import { HOT_KINDS } from '../../../shared/cueRules'
import {
  autoFitGrid,
  type EditableGrid,
  editableGridOf,
  type GridFit,
  gridBeats,
  shiftGrid,
} from '../../../shared/gridEdit'
import {
  type GridRef,
  type GridReviews,
  gridReviewKey,
  reviewedAudioOf,
} from '../../../shared/gridReview'
import type { SaveCuesRequest, TrackCues } from '../../../shared/types'
import { trackCuesQuery } from '../hooks/useTrackCues'
import { installApi, testSettings } from '../test/api'
import { auditHeard } from '../test/heardGrid'
import { adjustGrids, saveAdjustedGrids, undoAdjustedGrids } from './cueGridBatch'
import {
  autoMarkAnswered,
  cueDraftKey,
  gridAdjusts,
  keepDraft,
  keptDrafts,
  resetCueSession,
  undoGridAdjusts,
  unsavedCueTracks,
} from './cueSession'
import { runGridBatch } from './gridBatchRun'
import { reviewGrid } from './gridReviewActions'

const BPM = 145
const DURATION_MS = 300000
const ON_KICKS: GridFit = { bpm: BPM, firstMs: 0 }
const BEAT_INDEXES = [50, 300, 600]

const readOn = (contentId: string, grid: EditableGrid): TrackCues => {
  const beats = gridBeats(grid, DURATION_MS)
  return {
    contentId,
    analysed: true,
    grid: beats,
    strong: [],
    phrases: [],
    cues: BEAT_INDEXES.map((i, n) => ({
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

const LATE = { bpm: BPM, anchorMs: 102 }
const ON_TIME = { bpm: BPM, anchorMs: 4 }
const FITTED = { bpm: BPM, anchorMs: 0 }
const CLUB_ROBBERS = {
  bpm: BPM,
  anchorMs: 0,
  zones: [
    { fromMs: 100000, bpm: BPM, anchorMs: 100300 },
    { fromMs: 200000, bpm: BPM, anchorMs: 200600 },
  ],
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

const targetOf = (contentId: string) => ({
  contentId,
  path: `/m/${contentId}.mp3`,
  label: contentId,
})

afterEach(resetCueSession)

// Where the detector heard the beat near ms, for a fit that hears it move along the track.
const nearestPhaseOf = (fit: GridFit, ms: number): number =>
  (fit.phases ?? []).reduce<{ ms: number; firstMs: number } | null>(
    (a, p) => (a && Math.abs(a.ms - ms) <= Math.abs(p.ms - ms) ? a : p),
    null,
  )?.firstMs ?? fit.firstMs

// A rip that holds 142.1 BPM for three minutes and then speeds up: following the kicks takes a
// second stretch of tempo from there on.
const SPEEDS_UP: GridFit = {
  bpm: 142.104,
  firstMs: 244,
  phases: Array.from({ length: Math.floor((DURATION_MS - 6800) / 6757) + 1 }, (_, i) => {
    const ms = 6800 + i * 6757
    return { ms, firstMs: 244 + (ms < 180000 ? 0 : (-(ms - 180000) * 50) / 108000) }
  }),
}
const ONE_TEMPO_RIP = { bpm: 142.13, anchorMs: 270 }

// The store of the main process, kept here for as long as a test runs.
let reviews: GridReviews = { entries: [], accepted: {} }
const entryOf = (contentId: string) => reviews.entries.find((e) => e.contentId === contentId)
const ref = (contentId: string, collection = ''): GridRef => ({ collection, contentId })

function setup({
  reads,
  fits = {},
}: {
  reads: Record<string, TrackCues>
  fits?: Record<string, GridFit | null | Error>
}) {
  reviews = { entries: [], accepted: {} }
  const without = (refs: GridRef[]) => {
    const keys = refs.map(gridReviewKey)
    return reviews.entries.filter((e) => !keys.includes(gridReviewKey(e)))
  }
  installApi({
    gridReviews: {
      list: async () => structuredClone(reviews),
      add: vi.fn<Api['gridReviews']['add']>(async (entries) => {
        reviews.entries = [...without(entries), ...entries]
        return true
      }),
      remove: vi.fn<Api['gridReviews']['remove']>(async (refs) => {
        reviews.entries = without(refs)
        return true
      }),
      accept: vi.fn<Api['gridReviews']['accept']>(async (at, gridFingerprint) => {
        reviews.accepted = { ...reviews.accepted, [gridReviewKey(at)]: gridFingerprint }
        return true
      }),
      reviewAudio: vi.fn<Api['gridReviews']['reviewAudio']>(async (at, audio) => {
        reviews.entries = without([at])
        reviews.audioReviewed = { ...reviews.audioReviewed, [gridReviewKey(at)]: audio }
        return true
      }),
      replace: async () => true,
      onChanged: () => () => {},
    },
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => reads[id] ?? null),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      gridFit: vi.fn<Api['cues']['gridFit']>(async (id) => {
        const fit = id in fits ? fits[id] : ON_KICKS
        if (fit instanceof Error) throw fit
        return fit
      }),
      gridAudit: vi.fn<Api['cues']['gridAudit']>(async (id, beats) => {
        const fit = id in fits ? fits[id] : ON_KICKS
        if (fit instanceof Error) throw fit
        if (fit === null) return null
        const period = 60000 / fit.bpm
        const windows = beats
          .filter((_, i) => i % 8 === 0)
          .map((ms) => {
            const first = nearestPhaseOf(fit, ms)
            const off = first + Math.round((ms - first) / period) * period - ms
            return {
              ms,
              offsetMs: Math.abs(off) > period / 4 ? off - Math.sign(off) * (period / 2) : off,
            }
          })
        return { windows, total: windows.length, periodMs: period, heardPerMinute: 30 }
      }),
    },
  })
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

const draftOf = (contentId: string) => keptDrafts().find((d) => d.contentId === contentId)?.draft

const keepHandDraft = (read: TrackCues, movedMs: number) => {
  const cues = read.cues.map(({ id, ms, kind, color }, n) => ({
    id,
    ms: n === 0 ? movedMs : ms,
    kind,
    color,
  }))
  const grid = editableGridOf(read.grid)
  const draft = startDraft(cues, settings.activeCueFlow, [], grid, read.gridFingerprint)
  keepDraft(read.contentId, cueDraftKey(read.contentId, read.fingerprint, null), draft, {
    path: `/m/${read.contentId}.mp3`,
    label: read.contentId,
    fingerprint: read.fingerprint,
  })
  return draft
}

describe('Ajustar rejilla over several tracks', () => {
  it('adjusts only the tracks that need it and leaves the rest without a draft', async () => {
    const client = setup({
      reads: {
        '201': readOn('201', LATE),
        '202': readOn('202', ON_TIME),
        '203': readOn('203', CLUB_ROBBERS),
      },
      fits: { '203': { bpm: 137.9, firstMs: 0 } },
    })
    await adjustGrids(client, ['201', '202', '203'].map(targetOf), settings)
    expect(gridAdjusts().get('201')?.kind).toBe('adjusted')
    expect(gridAdjusts().get('202')).toEqual({ kind: 'fine' })
    expect(gridAdjusts().get('203')).toEqual({
      kind: 'review',
      reason: { kind: 'tempo', heardBpm: 137.9, programBpm: BPM },
    })
    expect([...unsavedCueTracks()]).toEqual(['201'])
    const adjusted = draftOf('201')
    expect(adjusted?.grid?.anchorMs).not.toBeCloseTo(102, 0)
  })

  // rekordbox keeps beats in whole milliseconds, and «I Believe In Dreams» read as off tempo
  // on them and fine on the fit, which rounded to those very beats. Every run said it had
  // adjusted and saved a grid that never moved. Taken as good instead, it counted as on the
  // beats while the list read its stored beats off: it goes to To review, no better fit.
  it('sets aside, with nothing to save, a grid the fit would store exactly as it is and that reads off', async () => {
    const stored = readOn('201', FITTED)
    stored.grid = stored.grid.map((b) => ({ ...b, ms: Math.round(b.ms) }))
    const client = setup({ reads: { '201': stored } })
    const onKicks = vi.mocked(window.api.cues.gridAudit).getMockImplementation()
    vi.mocked(window.api.cues.gridAudit).mockImplementation(async (id, beats, priority) => {
      const audit = await onKicks?.(id, beats, priority)
      if (!audit || !beats.every(Number.isInteger)) return audit ?? null
      return { ...audit, windows: audit.windows.slice(0, 8) }
    })
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')).toMatchObject({
      kind: 'review',
      reason: { kind: 'noBetter' },
    })
    expect([...unsavedCueTracks()]).toEqual([])
    expect(reviews.accepted).toEqual({})
  })

  // rekordbox writes each beat rounded to the millisecond. A fit that reads on the kicks only
  // with its decimals would be saved, unseen, as a grid that reads off them.
  it('sets aside, with nothing written, a fit that rounded as rekordbox stores it reads off', async () => {
    const stored = readOn('201', LATE)
    stored.grid = stored.grid.map((b) => ({ ...b, ms: Math.floor(b.ms) }))
    const client = setup({ reads: { '201': stored }, fits: { '201': { bpm: BPM, firstMs: 0.4 } } })
    const heard = vi.mocked(window.api.cues.gridAudit).getMockImplementation()
    vi.mocked(window.api.cues.gridAudit).mockImplementation(async (id, beats, priority) => {
      const audit = await heard?.(id, beats, priority)
      if (!audit || !beats.every(Number.isInteger) || beats[0] === stored.grid[0].ms)
        return audit ?? null
      return { ...audit, windows: audit.windows.map((w) => ({ ...w, offsetMs: 12 })) }
    })
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')).toMatchObject({
      kind: 'review',
      reason: { kind: 'noBetter', afterMs: 12 },
    })
    expect([...unsavedCueTracks()]).toEqual([])
  })

  // Saved, the list reads the grid on the beats rekordbox then holds. Read on the old grid's
  // beats instead, a fit to another tempo can read half a beat off and would never be saved.
  it('reads the fit as rekordbox will store it on its own beats', async () => {
    const fit = { bpm: 121, firstMs: 46 }
    const stretched = {
      ...readOn('201', ON_TIME),
      grid: gridBeats({ bpm: 120, anchorMs: 0 }, DURATION_MS),
      cues: [],
    }
    const client = setup({ reads: { '201': stretched }, fits: { '201': fit } })
    vi.mocked(window.api.cues.gridAudit).mockImplementation(async (_id, beats) =>
      auditHeard(fit, beats),
    )
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')?.kind).toBe('adjusted')
  })

  // A grid the DJ locked in rekordbox is one they took as it is. The batch writes to every
  // track picked at once, with nobody looking at each, so it leaves that one for the DJ.
  it('sets aside, with nothing written, a grid the DJ locked in the program', async () => {
    const client = setup({ reads: { '201': { ...readOn('201', LATE), gridLockedByDj: true } } })
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')).toEqual({ kind: 'review', reason: { kind: 'locked' } })
    expect([...unsavedCueTracks()]).toEqual([])
  })

  // Surco reads each track once and keeps the reading. Locked in rekordbox after that, the
  // grid still read as unlocked and the batch wrote over the lock the DJ had just put.
  it('sets aside a grid the DJ locked after Surco first read the track', async () => {
    const reads = { '201': readOn('201', LATE) }
    const client = setup({ reads })
    await client.fetchQuery(trackCuesQuery('201'))
    reads['201'] = { ...reads['201'], gridLockedByDj: true }
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')).toEqual({ kind: 'review', reason: { kind: 'locked' } })
    expect([...unsavedCueTracks()]).toEqual([])
  })

  // A change the DJ has made to that track in Surco, and not saved yet, is theirs: the lock
  // does not turn their own work into something Surco left untouched.
  it('goes on with a locked grid the DJ is changing in Surco', async () => {
    const read = { ...readOn('201', LATE), gridLockedByDj: true as const }
    const client = setup({ reads: { '201': read } })
    keepHandDraft(read, read.cues[0].ms + 40)
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')?.kind).toBe('adjusted')
  })

  // The DJ saved in the editor the split Auto laid there. On the kicks, the next batch leaves it.
  it('leaves alone a split the DJ saved that reads on the kicks', async () => {
    const kicks = gridBeats(ONE_TEMPO_RIP, DURATION_MS).map((b) => b.ms)
    const split = autoFitGrid(ONE_TEMPO_RIP, SPEEDS_UP, 0, kicks, true)
    expect(split.zones?.length).toBeGreaterThan(0)
    const client = setup({ reads: { '201': readOn('201', split) }, fits: { '201': SPEEDS_UP } })
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')).toEqual({ kind: 'fine' })
    expect([...unsavedCueTracks()]).toEqual([])
  })

  // His Save is his review of that grid: off the kicks or not, the batch does not lay its own
  // fit over it. The same grid nobody reviewed is adjusted.
  it('leaves alone a split the DJ saved and reviewed though it reads off the kicks', async () => {
    const kicks = gridBeats(ONE_TEMPO_RIP, DURATION_MS).map((b) => b.ms)
    const off = shiftGrid(autoFitGrid(ONE_TEMPO_RIP, SPEEDS_UP, 0, kicks, true), 20)
    const client = setup({
      reads: { '201': readOn('201', off), '202': readOn('202', off) },
      fits: { '201': SPEEDS_UP, '202': SPEEDS_UP },
    })
    reviews.accepted = { [gridReviewKey(ref('201'))]: 'g0' }
    await adjustGrids(client, ['201', '202'].map(targetOf), settings)
    expect(gridAdjusts().get('201')).toEqual({ kind: 'fine' })
    expect(gridAdjusts().get('202')?.kind).toBe('adjusted')
    expect([...unsavedCueTracks()]).toEqual(['202'])
  })

  // The lock is the DJ's own word on the grid, the more telling reason to give.
  it('says the grid is locked when the batch would also split it', async () => {
    const client = setup({
      reads: { '201': { ...readOn('201', ONE_TEMPO_RIP), gridLockedByDj: true } },
      fits: { '201': SPEEDS_UP },
    })
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')).toEqual({ kind: 'review', reason: { kind: 'locked' } })
  })

  it('leaves alone a locked grid that is already on the beats', async () => {
    const client = setup({ reads: { '201': { ...readOn('201', ON_TIME), gridLockedByDj: true } } })
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')).toEqual({ kind: 'fine' })
  })

  it('names each track as it starts on it, so the panel can say how far along it is', async () => {
    const client = setup({ reads: { '201': readOn('201', LATE), '202': readOn('202', ON_TIME) } })
    const seen: string[] = []
    await adjustGrids(client, ['201', '202'].map(targetOf), settings, (index, target) => {
      // Told before the track is read: its adjustment is not in yet.
      seen.push(`${index}:${target.contentId}:${gridAdjusts().has(target.contentId)}`)
    })
    expect(seen).toEqual(['0:201:false', '1:202:false'])
  })

  // The reading of the grid hears the track and keeps the fit of that same decode. Asking for the
  // fit first decoded every selected track twice after an update, the fine ones too.
  // While the library is heard again after the reading changed, the list shows readings an older
  // detector took. Auto saves with nobody looking: it judges each track on a reading heard now.
  it('judges every track on a reading heard now while the list still shows old ones', async () => {
    const client = setup({ reads: { '201': readOn('201', LATE), '202': readOn('202', ON_TIME) } })
    const heardNow = vi.mocked(window.api.cues.gridAudit).getMockImplementation()
    vi.mocked(window.api.cues.gridAudit).mockImplementation(async (id, beats, priority, ...rest) =>
      priority === 'high'
        ? (heardNow?.(id, beats, priority, ...rest) ?? null)
        : {
            windows: beats.filter((_, i) => i % 8 === 0).map((ms) => ({ ms, offsetMs: 0 })),
            total: Math.ceil(beats.length / 8),
            periodMs: 60000 / BPM,
            heardPerMinute: 30,
            stale: true,
          },
    )
    await adjustGrids(client, ['201', '202'].map(targetOf), settings)
    expect(gridAdjusts().get('201')?.kind).toBe('adjusted')
    expect(gridAdjusts().get('202')).toEqual({ kind: 'fine' })
    const priorities = vi.mocked(window.api.cues.gridAudit).mock.calls.map((c) => c[2])
    expect(new Set(priorities)).toEqual(new Set(['high']))
  })

  it('reads the grid before asking for the fit, and never asks for the fit of a track that needs nothing', async () => {
    const client = setup({ reads: { '201': readOn('201', LATE), '202': readOn('202', ON_TIME) } })
    const asked: string[] = []
    const { gridFit, gridAudit } = window.api.cues
    vi.mocked(gridFit).mockImplementation(async (id) => {
      asked.push(`fit ${id}`)
      return ON_KICKS
    })
    const audit = vi.mocked(gridAudit).getMockImplementation()
    vi.mocked(gridAudit).mockImplementation(async (id, ...rest) => {
      asked.push(`audit ${id}`)
      return audit?.(id, ...rest) ?? null
    })
    await adjustGrids(client, ['201', '202'].map(targetOf), settings)
    expect(asked.filter((a) => a.endsWith('202'))).toEqual(['audit 202'])
    expect(asked.filter((a) => a.endsWith('201')).slice(0, 2)).toEqual(['audit 201', 'fit 201'])
  })

  it('counts an already adjusted track as fine on a second run instead of touching it again', async () => {
    const client = setup({ reads: { '201': readOn('201', LATE) } })
    await adjustGrids(client, [targetOf('201')], settings)
    const first = draftOf('201')
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')).toEqual({ kind: 'fine' })
    expect(draftOf('201')).toBe(first)
  })

  it('measures a Serato or unanalysed track as unmeasured without failing the batch', async () => {
    const client = setup({
      reads: {
        'serato:/a.mp3': readOn('serato:/a.mp3', LATE),
        '204': { ...readOn('204', LATE), analysed: false },
        '205': readOn('205', LATE),
        '206': readOn('206', LATE),
        '201': readOn('201', LATE),
      },
      fits: { '205': null, '206': new Error('no audio') },
    })
    await adjustGrids(client, ['serato:/a.mp3', '204', '205', '206', '201'].map(targetOf), settings)
    for (const id of ['serato:/a.mp3', '204', '205', '206'])
      expect(gridAdjusts().get(id)).toEqual({ kind: 'unmeasured' })
    expect(gridAdjusts().get('201')?.kind).toBe('adjusted')
    expect([...unsavedCueTracks()]).toEqual(['201'])
  })

  it('sets aside a track whose draft sits on Surco’s grid with the editor’s reason', async () => {
    const read = readOn('201', LATE)
    const client = setup({ reads: { '201': read } })
    keepDraft(
      '201',
      cueDraftKey('201', 'f0', null),
      startDraft([], settings.activeCueFlow, [], editableGridOf(read.grid)),
      {
        path: '/m/201.mp3',
        label: '201',
        fingerprint: 'f0',
        provisional: true,
      },
    )
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')).toEqual({
      kind: 'review',
      reason: { kind: 'gate', key: 'editor.cues.grid.surcoDraft' },
    })
  })

  it('adjusts on top of an unsaved draft, as Auto marcar does', async () => {
    const read = readOn('201', LATE)
    const client = setup({ reads: { '201': read } })
    const movedMs = read.grid[48].ms
    const hand = keepHandDraft(read, movedMs)
    await adjustGrids(client, [targetOf('201')], settings)
    const adjust = gridAdjusts().get('201')
    expect(adjust?.kind === 'adjusted' && adjust.before).toBe(hand)
    const adjusted = draftOf('201')
    const moved = adjusted?.cues.find((c) => c.id === '201-c0')
    expect((moved?.ms ?? 0) - movedMs).toBeCloseTo(-102, 0)
    expect(adjusted?.grid).not.toEqual(hand.grid)
    undoGridAdjusts(['201'])
    expect(draftOf('201')).toBe(hand)
  })

  it('undoes every adjusted track except one retouched in the editor', async () => {
    const client = setup({ reads: { '201': readOn('201', LATE), '207': readOn('207', LATE) } })
    await adjustGrids(client, [targetOf('201'), targetOf('207')], settings)
    const after = draftOf('207')
    const retouched = { ...(after as NonNullable<typeof after>), selected: null }
    keepDraft('207', cueDraftKey('207', 'f0', null), retouched, {
      path: '/m/207.mp3',
      label: '207',
      fingerprint: 'f0',
    })
    undoGridAdjusts(['201', '207'])
    expect([...unsavedCueTracks()]).toEqual(['207'])
    expect(draftOf('207')).toBe(retouched)
    expect(gridAdjusts().size).toBe(0)
  })
})

// Adjusting in one section and saving with a button of another read as two unrelated things.
describe('Ajustar rejilla saving what it adjusted', () => {
  // The program now reads what was written, the cues under ids of its own.
  const tookIt = (read: TrackCues, written: SaveCuesRequest): TrackCues => ({
    ...read,
    grid: gridBeats(written.grid as EditableGrid, read.durationMs),
    cues: written.wanted.map((w, i) => ({ id: `n${i}`, ms: w.ms, kind: w.kind, color: w.color })),
    fingerprint: 'f-after',
    gridFingerprint: 'g-after',
  })

  // rekordbox answers a save it refuses with a notice: the save resolves and nothing changed.
  const saving = (
    reads: Record<string, TrackCues>,
    { refuses = false, fits = {} }: { refuses?: boolean; fits?: Record<string, GridFit> } = {},
  ) => {
    const client = setup({ reads, fits })
    const save = vi.fn<Api['cues']['save']>(async (reqs) => {
      if (!refuses) for (const req of reqs) reads[req.contentId] = tookIt(reads[req.contentId], req)
      return { skipped: [] }
    })
    window.api.cues.save = save
    window.api.cues.liveCues = vi.fn<Api['cues']['liveCues']>(async (ids) =>
      Object.fromEntries(
        ids.map((id) => [id, { cues: reads[id].cues, fingerprint: reads[id].fingerprint }]),
      ),
    )
    return { client, save }
  }

  // A track whose file cannot be decoded now (a volume not mounted) is answered with the reading
  // an older detector left. Auto saves with nobody looking, so it saves nothing on it and sets
  // nothing aside on it either.
  it('neither saves nor sets aside a track whose reading could only come from an older detector', async () => {
    const { client, save } = saving({ '201': readOn('201', LATE), '207': readOn('207', LATE) })
    const heard = vi.mocked(window.api.cues.gridAudit).getMockImplementation()
    vi.mocked(window.api.cues.gridAudit).mockImplementation(async (...args) => {
      const audit = (await heard?.(...args)) ?? null
      return audit && { ...audit, stale: true }
    })
    expect(await runGridBatch(client, ['201', '207'].map(targetOf), settings)).toEqual({
      saved: null,
    })
    expect(gridAdjusts().get('201')).toEqual({ kind: 'unmeasured' })
    expect(save).not.toHaveBeenCalled()
    expect(window.api.gridReviews.add).not.toHaveBeenCalled()
  })

  // The fit kept by an older detector, handed back when the file cannot be heard again.
  it('neither saves nor sets aside a track whose fit could only come from an older detector', async () => {
    const { client, save } = saving(
      { '201': readOn('201', LATE) },
      { fits: { '201': { ...ON_KICKS, stale: true } } },
    )
    expect(await runGridBatch(client, [targetOf('201')], settings)).toEqual({ saved: null })
    expect(gridAdjusts().get('201')).toEqual({ kind: 'unmeasured' })
    expect(save).not.toHaveBeenCalled()
    expect(window.api.gridReviews.add).not.toHaveBeenCalled()
  })

  // Once the volume is back the track is heard again: a fit of before kept for the session
  // would leave Auto answering that there is nothing to measure until Surco is opened again.
  it('judges a track again once its file is heard, after a run that only had an older fit', async () => {
    const { client, save } = saving(
      { '201': readOn('201', LATE) },
      { fits: { '201': { ...ON_KICKS, stale: true } } },
    )
    await runGridBatch(client, [targetOf('201')], settings)
    window.api.cues.gridFit = vi.fn<Api['cues']['gridFit']>(async () => ON_KICKS)
    await runGridBatch(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')?.kind).toBe('adjusted')
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('writes the adjusted grids in one save and leaves nothing pending', async () => {
    const { client, save } = saving({ '201': readOn('201', LATE), '202': readOn('202', ON_TIME) })
    const targets = ['201', '202'].map(targetOf)
    await adjustGrids(client, targets, settings)
    expect(await saveAdjustedGrids(client, targets, settings)).toEqual({
      saved: true,
      notListed: 0,
    })
    expect(save).toHaveBeenCalledTimes(1)
    const reqs = save.mock.calls[0][0]
    expect(reqs.map((r) => r.contentId)).toEqual(['201'])
    expect(reqs[0].grid?.anchorMs).not.toBeCloseTo(102, 0)
    expect([...unsavedCueTracks()]).toEqual([])
  })

  // Pressed again from a block mounted anew, a second run adjusted and saved the same tracks
  // on top of the first.
  it('answers a second press with the run already going instead of starting another', async () => {
    const { client, save } = saving({ '201': readOn('201', LATE) })
    const first = runGridBatch(client, [targetOf('201')], settings)
    const second = runGridBatch(client, [targetOf('201')], settings)
    expect(second).toBe(first)
    expect(await first).toEqual({ saved: true })
    expect(save).toHaveBeenCalledTimes(1)
    const third = runGridBatch(client, [targetOf('201')], settings)
    expect(third).not.toBe(first)
    await third
  })

  // Told apart after the batch adjusted it (its wave drawn since): saving the pending grids
  // leaves its grid unsaved, as it sits on the timeline of another audio.
  it('saves no pending grid of a track told since as analysed on another audio', async () => {
    const reads = { '201': readOn('201', LATE), '202': readOn('202', LATE) }
    const { client, save } = saving(reads)
    await adjustGrids(client, [targetOf('201'), targetOf('202')], settings)
    client.setQueryData(trackCuesQuery('202').queryKey, {
      ...reads['202'],
      analysisMs: DURATION_MS,
      fileMs: DURATION_MS * 1.06,
    })
    await saveAdjustedGrids(client, [targetOf('201'), targetOf('202')], settings)
    const written = save.mock.calls.flatMap(([reqs]) => reqs.map((r) => r.contentId))
    expect(written).toEqual(['201'])
  })

  it('leaves a track that already had changes waiting as pending, which are the DJ to save', async () => {
    const read = readOn('201', LATE)
    const { client, save } = saving({ '201': read })
    keepHandDraft(read, read.cues[0].ms + 40)
    await adjustGrids(client, [targetOf('201')], settings)
    expect(await saveAdjustedGrids(client, [targetOf('201')], settings)).toEqual({
      saved: null,
      notListed: 0,
    })
    expect(save).not.toHaveBeenCalled()
    expect([...unsavedCueTracks()]).toEqual(['201'])
  })

  it('puts the saved grid and its cues back and saves them when the adjustment is undone', async () => {
    const read = readOn('201', LATE)
    const reads = { '201': read }
    const { client, save } = saving(reads)
    await adjustGrids(client, [targetOf('201')], settings)
    await saveAdjustedGrids(client, [targetOf('201')], settings)
    reads['201'] = tookIt(read, save.mock.calls[0][0][0])
    expect(await undoAdjustedGrids(client, ['201'], settings)).toEqual({
      back: ['201'],
      skipped: [],
      failed: false,
    })
    expect(save).toHaveBeenCalledTimes(2)
    const back = save.mock.calls[1][0][0]
    expect(back.grid?.anchorMs).toBeCloseTo(editableGridOf(read.grid)?.anchorMs ?? Number.NaN, 3)
    expect(back.gridFingerprint).toBe('g-after')
    expect(back.wanted.map((w) => [w.id, Math.round(w.ms)])).toEqual(
      read.cues.map((c, i) => [`n${i}`, Math.round(c.ms)]),
    )
    expect(gridAdjusts().has('201')).toBe(false)
    expect([...unsavedCueTracks()]).toEqual([])
  })

  // The DJ decided nothing about the cues of a track whose grid the batch moved by itself, so
  // the suggested cues must still come when they open it.
  it('does not count its save as the DJ answering the suggested cues', async () => {
    const { client, save } = saving({ '201': readOn('201', LATE) })
    await adjustGrids(client, [targetOf('201')], settings)
    await saveAdjustedGrids(client, [targetOf('201')], settings)
    expect(save).toHaveBeenCalledTimes(1)
    expect(autoMarkAnswered('201')).toBe(false)
  })

  // The program's queue keeps one save per track. Saved on top of a save of the DJ's that
  // still waits there, the two become one, and taking the grid back would take their cues too.
  it('leaves pending a track adjusted on top of a save of the DJ still waiting in the queue', async () => {
    const read = readOn('201', LATE)
    const { client, save } = saving({ '201': read })
    window.api.cues.queued = vi.fn<Api['cues']['queued']>(async () => ({
      wanted: read.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color })),
      fingerprint: read.fingerprint,
    }))
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')?.kind).toBe('adjusted')
    expect(await saveAdjustedGrids(client, [targetOf('201')], settings)).toEqual({
      saved: null,
      notListed: 0,
    })
    expect(save).not.toHaveBeenCalled()
    expect([...unsavedCueTracks()]).toEqual(['201'])
  })

  // A save the DJ relocated onto today's audio is still relocated after the batch adjusts it,
  // so the editor never offers to move it again.
  it('keeps a queued save relocated when it adjusts the grid on top of it', async () => {
    const read = readOn('201', LATE)
    const { client } = saving({ '201': read })
    const relocated = [{ fromMs: 0, shiftMs: -75 }]
    window.api.cues.queued = vi.fn<Api['cues']['queued']>(async () => ({
      wanted: read.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color })),
      fingerprint: read.fingerprint,
      relocated,
    }))
    await adjustGrids(client, [targetOf('201')], settings)
    const adjusted = gridAdjusts().get('201')
    expect(adjusted?.kind === 'adjusted' && adjusted.after.relocated).toEqual(relocated)
  })

  // Measured again, a grid already on the kicks reads as fine, and that verdict replaced the
  // one holding the grid to go back to: the undo was gone after pressing Adjust twice.
  it('keeps the way back of a track it already saved when the batch runs again', async () => {
    const read = readOn('201', LATE)
    const reads = { '201': read }
    const { client, save } = saving(reads)
    await adjustGrids(client, [targetOf('201')], settings)
    await saveAdjustedGrids(client, [targetOf('201')], settings)
    reads['201'] = tookIt(read, save.mock.calls[0][0][0])
    await client.invalidateQueries()
    const first = gridAdjusts().get('201')
    await adjustGrids(client, [targetOf('201')], settings)
    const second = gridAdjusts().get('201')
    expect(second).toBe(first)
    expect(second?.kind === 'adjusted' && second.saved).toBe(true)
    expect(second?.kind === 'adjusted' && second.was?.grid).toEqual(editableGridOf(read.grid))
  })

  // A track the DJ changed after the batch is not put back, so its adjustment stays to be
  // undone later; the ones that went back and the ones never saved are done with.
  it('forgets only the tracks that went back and still takes back the pending ones', async () => {
    const reads: Record<string, TrackCues> = {
      '201': readOn('201', LATE),
      '207': readOn('207', LATE),
      '208': readOn('208', LATE),
    }
    const { client, save } = saving(reads)
    const hand = keepHandDraft(reads['208'], reads['208'].cues[0].ms + 40)
    const targets = ['201', '207', '208'].map(targetOf)
    await adjustGrids(client, targets, settings)
    await saveAdjustedGrids(client, targets, settings)
    const written = save.mock.calls[0][0]
    expect(written.map((r) => r.contentId)).toEqual(['201', '207'])
    reads['201'] = tookIt(reads['201'], written[0])
    const theirs = tookIt(reads['207'], written[1])
    reads['207'] = {
      ...theirs,
      cues: theirs.cues.map((c, n) => (n === 0 ? { ...c, ms: c.ms + 20 } : c)),
    }
    expect(await undoAdjustedGrids(client, ['201', '207', '208'], settings)).toEqual({
      back: ['201'],
      skipped: ['207'],
      failed: false,
    })
    expect(save.mock.calls[1][0].map((r) => r.contentId)).toEqual(['201'])
    expect([...gridAdjusts().keys()]).toEqual(['207'])
    expect(draftOf('208')).toBe(hand)
    expect([...unsavedCueTracks()]).toEqual(['208'])
  })

  it('keeps every saved adjustment when the save back fails, so undo can be pressed again', async () => {
    const read = readOn('201', LATE)
    const reads = { '201': read }
    const { client, save } = saving(reads)
    await adjustGrids(client, [targetOf('201')], settings)
    await saveAdjustedGrids(client, [targetOf('201')], settings)
    reads['201'] = tookIt(read, save.mock.calls[0][0][0])
    save.mockRejectedValueOnce(new Error('locked'))
    expect(await undoAdjustedGrids(client, ['201'], settings)).toEqual({
      back: [],
      skipped: [],
      failed: true,
    })
    expect(gridAdjusts().get('201')?.kind).toBe('adjusted')
    expect([...unsavedCueTracks()]).toEqual([])
  })

  // Taken for closed, To review went on listing a grid as adjusted that is no longer in the track.
  it('tells of the entries the store did not take out once the grids went back', async () => {
    const read = readOn('201', LATE)
    const reads = { '201': read }
    const { client, save } = saving(reads)
    await adjustGrids(client, [targetOf('201')], settings)
    await saveAdjustedGrids(client, [targetOf('201')], settings)
    reads['201'] = tookIt(read, save.mock.calls[0][0][0])
    vi.mocked(window.api.gridReviews.remove).mockResolvedValue(false)
    expect(await undoAdjustedGrids(client, ['201'], settings)).toEqual({
      back: ['201'],
      skipped: [],
      failed: false,
      stillListed: 1,
    })
    expect(gridAdjusts().has('201')).toBe(false)
  })

  // Every grid Surco changed with nobody looking has to be findable afterwards, with what was
  // measured and the grid to go back to.
  it('leaves an entry for each grid it saved, with how far off it was and is, and none for one left pending', async () => {
    const reads: Record<string, TrackCues> = {
      '201': readOn('201', LATE),
      '207': readOn('207', LATE),
      '208': readOn('208', LATE),
    }
    const { client, save } = saving(reads)
    const was = editableGridOf(reads['201'].grid)
    keepHandDraft(reads['208'], reads['208'].cues[0].ms + 40)
    const targets = ['201', '207', '208'].map(targetOf)
    await adjustGrids(client, targets, settings)
    expect(await saveAdjustedGrids(client, targets, settings)).toEqual({
      saved: true,
      notListed: 0,
    })
    expect(reviews.entries.map((e) => e.contentId)).toEqual(['201', '207'])
    const written = save.mock.calls[0][0][0]
    expect(entryOf('201')).toMatchObject({
      path: '/m/201.mp3',
      label: '201',
      state: {
        kind: 'adjusted',
        beforeMs: 102,
        afterMs: 0,
        zones: 1,
        was: { grid: was, flowId: settings.activeCueFlow },
        left: { grid: written.grid, cues: written.wanted.map(({ ms, kind }) => ({ ms, kind })) },
      },
    })
    expect(entryOf('201')?.at).toBeGreaterThan(0)
  })

  it('leaves no entry when the save fails, since no grid was changed', async () => {
    const { client, save } = saving({ '201': readOn('201', LATE) })
    save.mockRejectedValueOnce(new Error('locked'))
    await adjustGrids(client, [targetOf('201')], settings)
    expect(await saveAdjustedGrids(client, [targetOf('201')], settings)).toEqual({
      saved: false,
      notListed: 0,
    })
    expect(reviews.entries).toEqual([])
    expect(window.api.gridReviews.add).not.toHaveBeenCalled()
  })

  // The grids are in the program by then. A store that could not keep their entries, told as
  // if it had, left grids changed with no trace in To review and no way back.
  it('says how many grids it saved could not be written down in To review', async () => {
    const { client } = saving({
      '201': readOn('201', LATE),
      '207': readOn('207', LATE),
    })
    const targets = ['201', '207'].map(targetOf)
    await adjustGrids(client, targets, settings)
    vi.mocked(window.api.gridReviews.add).mockResolvedValueOnce(false)
    expect(await saveAdjustedGrids(client, targets, settings)).toEqual({
      saved: true,
      notListed: 2,
    })
    expect(reviews.entries).toEqual([])
  })

  // A grid the program refused was not saved: not written down, there is no saved grid lost.
  it('does not count among them a grid the program did not take', async () => {
    const { client } = saving({ '201': readOn('201', LATE) }, { refuses: true })
    await adjustGrids(client, [targetOf('201')], settings)
    vi.mocked(window.api.gridReviews.add).mockResolvedValueOnce(false)
    expect(await saveAdjustedGrids(client, [targetOf('201')], settings)).toEqual({
      saved: true,
      notListed: 0,
    })
  })

  // Nobody waits for the run of a batch whose block was left: a rejection there was heard
  // by no one.
  it('never rejects: a run that breaks is told as a save that failed, and logged', async () => {
    const { client } = saving({ '201': readOn('201', LATE) })
    const logError = vi.fn()
    window.api.logError = logError
    vi.mocked(window.api.gridReviews.add).mockRejectedValueOnce(new Error('ipc gone'))
    expect(await runGridBatch(client, [targetOf('201')], settings)).toEqual({ saved: false })
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('ipc gone'))
    expect(await runGridBatch(client, [], settings)).toEqual({ saved: null })
  })

  // Track 209918178, 15/12: more than 8 hot cues, so rekordbox refused the write with a
  // notice. The save resolved, the batch said «1 ajustada y guardada» and the row came back.
  it('does not count as saved a grid the program did not take, and sets it aside saying so', async () => {
    const { client, save } = saving({ '201': readOn('201', LATE) }, { refuses: true })
    await adjustGrids(client, [targetOf('201')], settings)
    await saveAdjustedGrids(client, [targetOf('201')], settings)
    expect(save).toHaveBeenCalledTimes(1)
    expect(gridAdjusts().get('201')).toEqual({ kind: 'review', reason: { kind: 'unsaved' } })
    expect(reviews.entries).toHaveLength(1)
    expect(entryOf('201')).toMatchObject({
      path: '/m/201.mp3',
      state: { kind: 'aside', reason: { kind: 'unsaved' } },
    })
  })

  // The DJ plays the track on the fixed grid the program gave it. Cut into stretches with
  // nobody looking, a synced deck would move at each cut; the editor still offers the split.
  it('leaves as it is, in To review, a grid of one tempo the fit would split', async () => {
    const { client, save } = saving(
      { '201': readOn('201', ONE_TEMPO_RIP) },
      { fits: { '201': SPEEDS_UP } },
    )
    await runGridBatch(client, [targetOf('201')], settings)
    expect(save).not.toHaveBeenCalled()
    expect([...unsavedCueTracks()]).toEqual([])
    expect(entryOf('201')).toMatchObject({ state: { kind: 'aside', reason: { kind: 'split' } } })
  })

  // The quick review draws the kept proposal on arrival, and only on the grid it was fitted on.
  // A locked grid gets none: one key in a fast review would write over the DJ's lock.
  it('writes the proposal into the set-aside entry of a split, and none into a locked one', async () => {
    const { client } = saving(
      {
        '201': readOn('201', ONE_TEMPO_RIP),
        '202': { ...readOn('202', ONE_TEMPO_RIP), gridLockedByDj: true },
      },
      { fits: { '201': SPEEDS_UP, '202': SPEEDS_UP } },
    )
    await runGridBatch(client, ['201', '202'].map(targetOf), settings)
    expect(entryOf('201')?.state).toMatchObject({
      kind: 'aside',
      reason: { kind: 'split' },
      proposed: { heardBpm: SPEEDS_UP.bpm, on: 'g0' },
    })
    expect(entryOf('202')?.state).toEqual({ kind: 'aside', reason: { kind: 'locked' } })
  })

  // The recording jumps 60 ms late 27 s in, and the program's grid is on the kicks before it.
  // The fit follows the music after the jump: saved, the intro a DJ mixes in on, right before,
  // would sit 60 ms off.
  it('leaves as it is, in To review, a grid the fit would put off the kicks where it was on them', async () => {
    const jumped: GridFit = {
      bpm: BPM,
      firstMs: 60,
      phases: Array.from({ length: 45 }, (_, i) => {
        const ms = 3300 + i * 6600
        return { ms, firstMs: ms < 27000 ? 0 : 60 }
      }),
    }
    const { client, save } = saving({ '201': readOn('201', FITTED) }, { fits: { '201': jumped } })
    await runGridBatch(client, [targetOf('201')], settings)
    expect(save).not.toHaveBeenCalled()
    expect([...unsavedCueTracks()]).toEqual([])
    expect(entryOf('201')).toMatchObject({ state: { kind: 'aside', reason: { kind: 'noBetter' } } })
  })

  it('leaves an entry for each track the batch set aside, with its reason', async () => {
    const { client } = saving({ '201': readOn('201', LATE), '203': readOn('203', CLUB_ROBBERS) })
    window.api.cues.gridFit = vi.fn<Api['cues']['gridFit']>(async (id) =>
      id === '203' ? { bpm: 137.9, firstMs: 0 } : ON_KICKS,
    )
    await runGridBatch(client, ['201', '203'].map(targetOf), settings)
    expect(entryOf('203')).toMatchObject({
      path: '/m/203.mp3',
      label: '203',
      state: { kind: 'aside', reason: { kind: 'tempo', heardBpm: 137.9, programBpm: BPM } },
    })
    expect(entryOf('201')?.state.kind).toBe('adjusted')
  })

  // A row pointed at another master after rekordbox analysed it keeps the old grid: fitted to
  // the file that plays, it would be saved inside an analysis of another audio.
  it('sets aside, with nothing saved, a track whose program analysed another audio', async () => {
    const other = { ...readOn('208', LATE), analysisMs: DURATION_MS, fileMs: DURATION_MS * 1.06 }
    const { client, save } = saving({ '201': readOn('201', LATE), '208': other })
    await runGridBatch(client, ['201', '208'].map(targetOf), settings)
    expect(entryOf('208')?.state).toEqual({ kind: 'aside', reason: { kind: 'otherAudio' } })
    expect(draftOf('208')).toBeUndefined()
    const written = save.mock.calls.flatMap(([reqs]) => reqs.map((r) => r.contentId))
    expect(written).toEqual(['201'])
  })

  // Music After Death: the AIFF was edited after rekordbox analysed it, and the analysis sits
  // 132 ms off the file. Fitted there, the grid and cues would be saved on the old audio.
  describe('on a track whose analysis sits a few frames off its file', () => {
    const shifted = (contentId: string): TrackCues => ({
      ...readOn(contentId, LATE),
      analysisMs: DURATION_MS,
      fileMs: DURATION_MS + 132,
      format: 'lossless',
    })
    const written = (save: ReturnType<typeof saving>['save']) =>
      save.mock.calls.flatMap(([reqs]) => reqs.map((r) => r.contentId))

    it('sets it aside, with nothing saved', async () => {
      const { client, save } = saving({ '201': readOn('201', LATE), '210': shifted('210') })
      await runGridBatch(client, ['201', '210'].map(targetOf), settings)
      expect(entryOf('210')?.state).toEqual({ kind: 'aside', reason: { kind: 'shiftedAudio' } })
      expect(draftOf('210')).toBeUndefined()
      expect(written(save)).toEqual(['201'])
    })

    // Revisada: the DJ heard it and the few frames do not matter to them. The batch works the
    // track as any other from then on, and To review no longer lists it.
    it('works it again once the DJ reviewed it there', async () => {
      const { client, save } = saving({ '210': shifted('210') })
      await runGridBatch(client, [targetOf('210')], settings)
      const aside = entryOf('210')
      if (!aside) throw new Error('not set aside')
      await reviewGrid(client, aside, 'g0')
      expect(entryOf('210')).toBeUndefined()
      expect(window.api.gridReviews.accept).not.toHaveBeenCalled()
      await runGridBatch(client, [targetOf('210')], settings)
      expect(entryOf('210')?.state.kind).toBe('adjusted')
      expect(written(save)).toEqual(['210'])
    })

    it('sets it aside again once the file or the analysis is another', async () => {
      const read = shifted('210')
      const { client } = saving({ '210': read })
      const reviewedOn = (audio: TrackCues) => {
        reviews.audioReviewed = { [gridReviewKey(ref('210'))]: reviewedAudioOf(audio) }
      }
      reviewedOn({ ...read, fileMs: DURATION_MS + 140 })
      await adjustGrids(client, [targetOf('210')], settings)
      expect(gridAdjusts().get('210')).toEqual({ kind: 'review', reason: { kind: 'shiftedAudio' } })
      reviewedOn({ ...read, analysisMs: DURATION_MS - 7 })
      await adjustGrids(client, [targetOf('210')], settings)
      expect(gridAdjusts().get('210')).toEqual({ kind: 'review', reason: { kind: 'shiftedAudio' } })
    })

    it('sets aside a grid the DJ accepted, as the file under it is not the one it was accepted on', async () => {
      const { client } = saving({ '210': shifted('210') })
      reviews.accepted = { [gridReviewKey(ref('210'))]: 'g0' }
      await adjustGrids(client, [targetOf('210')], settings)
      expect(gridAdjusts().get('210')).toEqual({ kind: 'review', reason: { kind: 'shiftedAudio' } })
    })

    it("works a draft the DJ relocated onto today's audio", async () => {
      const read = shifted('210')
      const { client } = saving({ '210': read })
      const draft = keepHandDraft(read, read.cues[0].ms)
      keepDraft(
        '210',
        cueDraftKey('210', read.fingerprint, null),
        { ...draft, relocated: [{ fromMs: 0, shiftMs: 132 }] },
        { path: '/m/210.mp3', label: '210', fingerprint: read.fingerprint },
      )
      await adjustGrids(client, [targetOf('210')], settings)
      expect(gridAdjusts().get('210')?.kind).toBe('adjusted')
    })
  })

  // No length anywhere (a reading kept before lengths were, a header with none, no wave of
  // Surco's): another audio cannot be shown, and a batch that skipped such files would leave
  // old MP3s untouched. It adjusts as before; the editor still tells it once opened.
  it('adjusts as any track one whose file length nothing tells', async () => {
    const unknown = { ...readOn('209', LATE), analysisMs: DURATION_MS }
    const { client, save } = saving({ '201': readOn('201', LATE), '209': unknown })
    await runGridBatch(client, ['201', '209'].map(targetOf), settings)
    expect(entryOf('209')?.state.kind).toBe('adjusted')
    const written = save.mock.calls.flatMap(([reqs]) => reqs.map((r) => r.contentId))
    expect(written).toEqual(['201', '209'])
  })

  // A CBR MP3 with no Info frame has no length in its header, yet the batch decodes it to hear
  // its beats: that decode tells the length, and the track is judged in the same pass.
  describe('on a track whose length only the decode of its audit tells', () => {
    const toldBy = (fileMs: number) => {
      const heard = vi.mocked(window.api.cues.gridAudit).getMockImplementation()
      vi.mocked(window.api.cues.gridAudit).mockImplementation(async (...args) => {
        const audit = await heard?.(...args)
        return audit && args[0] === '209' ? { ...audit, fileMs } : (audit ?? null)
      })
    }

    it('sets it aside as other audio, saving nothing, when the decode is of another length', async () => {
      const unknown = { ...readOn('209', LATE), analysisMs: DURATION_MS }
      const { client, save } = saving({ '201': readOn('201', LATE), '209': unknown })
      toldBy(DURATION_MS * 1.06)
      await runGridBatch(client, ['201', '209'].map(targetOf), settings)
      expect(entryOf('209')?.state).toEqual({ kind: 'aside', reason: { kind: 'otherAudio' } })
      expect(draftOf('209')).toBeUndefined()
      const written = save.mock.calls.flatMap(([reqs]) => reqs.map((r) => r.contentId))
      expect(written).toEqual(['201'])
    })

    it('adjusts it as any track when the decode is of the same length', async () => {
      const unknown = { ...readOn('209', LATE), analysisMs: DURATION_MS }
      const { client, save } = saving({ '201': readOn('201', LATE), '209': unknown })
      toldBy(DURATION_MS)
      await runGridBatch(client, ['201', '209'].map(targetOf), settings)
      expect(entryOf('209')?.state.kind).toBe('adjusted')
      const written = save.mock.calls.flatMap(([reqs]) => reqs.map((r) => r.contentId))
      expect(written).toEqual(['201', '209'])
    })
  })

  // After a restart nothing is left in the session. Measured again, a grid Surco saved reads
  // as fine, and its entry, the only way back to the grid it had, would be taken for stale.
  it('leaves alone a track whose entry says Surco adjusted it and that still reads so', async () => {
    const { client } = saving({ '201': readOn('201', LATE) })
    await runGridBatch(client, [targetOf('201')], settings)
    const entry = entryOf('201')
    resetCueSession()
    vi.mocked(window.api.cues.gridAudit).mockClear()
    await adjustGrids(client, [targetOf('201')], settings)
    expect(window.api.cues.gridAudit).not.toHaveBeenCalled()
    expect(gridAdjusts().has('201')).toBe(false)
    expect(entryOf('201')).toEqual(entry)
  })

  it('adjusts as new a track changed since Surco adjusted it, and retires the entry that no longer describes it', async () => {
    const reads = { '201': readOn('201', LATE) }
    const { client } = saving(reads)
    await runGridBatch(client, [targetOf('201')], settings)
    resetCueSession()
    reads['201'] = { ...readOn('201', LATE), fingerprint: 'f-theirs', gridFingerprint: 'g-theirs' }
    await adjustGrids(client, [targetOf('201')], settings)
    expect(window.api.gridReviews.remove).toHaveBeenCalledWith([ref('201')])
    expect(entryOf('201')).toBeUndefined()
    expect(gridAdjusts().get('201')?.kind).toBe('adjusted')
  })

  // Content id 201 of another rekordbox database is another track. Its entry, taken for this
  // one's, would leave this grid unadjusted or be retired for a track it does not describe.
  it("adjusts a track as new whatever another collection's entry and accepted grid say of its content id", async () => {
    const reads = { '201': readOn('201', LATE), '203': readOn('203', CLUB_ROBBERS) }
    const { client } = saving(reads)
    const theirDb = { ...settings, rekordboxDbPath: '/db/theirs/master.db' }
    await runGridBatch(client, [targetOf('201')], theirDb)
    const theirs = entryOf('201')
    expect(theirs).toMatchObject({ collection: '/db/theirs/master.db' })
    resetCueSession()
    reads['201'] = { ...readOn('201', ON_TIME), gridFingerprint: 'g-mine' }
    reviews.accepted = { [gridReviewKey(ref('201', '/db/theirs/master.db'))]: 'g-mine' }
    await client.invalidateQueries()
    vi.mocked(window.api.gridReviews.remove).mockClear()
    vi.mocked(window.api.cues.gridAudit).mockClear()
    await runGridBatch(client, [targetOf('201')], settings)
    expect(window.api.cues.gridAudit).toHaveBeenCalled()
    expect(window.api.gridReviews.remove).not.toHaveBeenCalled()
    expect(gridAdjusts().get('201')).toEqual({ kind: 'fine' })
    expect(reviews.entries).toEqual([theirs])
  })

  // rekordbox locked for a moment is not the DJ changing the grid: retired on a failed read,
  // the entry would take with it the only way back to the grid the track had.
  it('leaves alone, entry and all, a track Surco adjusted that cannot be read this time', async () => {
    const { client } = saving({ '201': readOn('201', LATE) })
    await runGridBatch(client, [targetOf('201')], settings)
    const entry = entryOf('201')
    resetCueSession()
    await client.invalidateQueries()
    window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async () => {
      throw new Error('locked')
    })
    vi.mocked(window.api.cues.gridAudit).mockClear()
    vi.mocked(window.api.gridReviews.remove).mockClear()
    await runGridBatch(client, [targetOf('201')], settings)
    expect(window.api.gridReviews.remove).not.toHaveBeenCalled()
    expect(window.api.cues.gridAudit).not.toHaveBeenCalled()
    expect(gridAdjusts().has('201')).toBe(false)
    expect(reviews.entries).toEqual([entry])
  })

  // The save resolved and the track cannot be read back. Without its entry a grid that did
  // reach the program would have no way back; an entry that turns out untrue is retired
  // when the track is opened.
  it('keeps the entry and the way back of a saved grid it could not read back', async () => {
    const { client, save } = saving({ '201': readOn('201', LATE) })
    await adjustGrids(client, [targetOf('201')], settings)
    save.mockImplementationOnce(async () => {
      window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async () => null)
      return { skipped: [] }
    })
    expect(await saveAdjustedGrids(client, [targetOf('201')], settings)).toEqual({
      saved: true,
      notListed: 0,
    })
    expect(entryOf('201')?.state.kind).toBe('adjusted')
  })

  // The DJ looked at a grid Surco set aside and said it is right as it is.
  it('counts as fine a grid the DJ accepted as it is, until the grid changes', async () => {
    const reads = { '201': readOn('201', LATE) }
    const { client } = saving(reads)
    reviews.accepted = { [gridReviewKey(ref('201'))]: 'g0' }
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')).toEqual({ kind: 'fine' })
    expect(window.api.cues.gridAudit).not.toHaveBeenCalled()
    reads['201'] = { ...reads['201'], gridFingerprint: 'g1' }
    await client.invalidateQueries()
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')?.kind).toBe('adjusted')
  })

  it('sets aside as other audio a grid the DJ accepted, once its analysis is of another audio', async () => {
    const reads = {
      '201': { ...readOn('201', LATE), analysisMs: DURATION_MS, fileMs: DURATION_MS * 1.06 },
    }
    const { client } = saving(reads)
    reviews.accepted = { [gridReviewKey(ref('201'))]: 'g0' }
    await adjustGrids(client, [targetOf('201')], settings)
    expect(gridAdjusts().get('201')).toEqual({ kind: 'review', reason: { kind: 'otherAudio' } })
  })

  // The entry said «for you to review by hand» of a grid that has since been put right: the
  // list went on asking the DJ to look at a track with nothing left to look at.
  it('takes out of To review a track it had set aside and now finds on the beats or adjusts', async () => {
    const reads = { '201': readOn('201', LATE), '202': readOn('202', ON_TIME) }
    const { client } = saving(reads)
    keepHandDraft(reads['201'], reads['201'].cues[0].ms + 40)
    const aside = (contentId: string) => ({
      collection: '',
      ...targetOf(contentId),
      at: 1,
      state: { kind: 'aside' as const, reason: { kind: 'cueJump' as const, ms: 41 } },
    })
    reviews.entries = [aside('201'), aside('202')]
    await adjustGrids(client, ['201', '202'].map(targetOf), settings)
    expect(gridAdjusts().get('201')?.kind).toBe('adjusted')
    expect(gridAdjusts().get('202')?.kind).toBe('fine')
    expect(reviews.entries).toEqual([])
  })

  it('keeps in To review a track it sets aside again', async () => {
    const { client } = saving({ '203': readOn('203', CLUB_ROBBERS) })
    window.api.cues.gridFit = vi.fn<Api['cues']['gridFit']>(async () => ({
      bpm: 137.9,
      firstMs: 0,
    }))
    reviews.entries = [
      {
        collection: '',
        ...targetOf('203'),
        at: 1,
        state: { kind: 'aside', reason: { kind: 'cueJump', ms: 41 } },
      },
    ]
    await runGridBatch(client, [targetOf('203')], settings)
    expect(entryOf('203')).toMatchObject({ state: { kind: 'aside', reason: { kind: 'tempo' } } })
  })

  // Left pending because the track had changes of the DJ waiting, the adjustment is theirs to
  // save, and saved on their word it is their save: an entry would offer a way back that
  // writes the grid and the cues of before over the cues they had moved.
  it('saves the pending ones when the DJ asks, and leaves no entry for a track that held changes of theirs', async () => {
    const read = readOn('201', LATE)
    const { client, save } = saving({ '201': read })
    keepHandDraft(read, read.cues[0].ms + 40)
    await adjustGrids(client, [targetOf('201')], settings)
    expect(await saveAdjustedGrids(client, [targetOf('201')], settings)).toEqual({
      saved: null,
      notListed: 0,
    })
    expect(await saveAdjustedGrids(client, [targetOf('201')], settings, 'pending')).toEqual({
      saved: true,
      notListed: 0,
    })
    expect(save).toHaveBeenCalledTimes(1)
    expect([...unsavedCueTracks()]).toEqual([])
    expect(reviews.entries).toEqual([])
    expect(gridAdjusts().has('201')).toBe(false)
  })

  // Told since to sit a few frames off its file: what the DJ asks the block to save is his,
  // and goes as Save all would take it; what Surco adjusted alone waits for his Revisada.
  describe('on a track told since to sit a few frames off its file', () => {
    const shiftedNow = (client: QueryClient, read: TrackCues) =>
      client.setQueryData(trackCuesQuery(read.contentId).queryKey, {
        ...read,
        analysisMs: DURATION_MS,
        fileMs: DURATION_MS + 132,
        format: 'lossless' as const,
      })

    it('saves the pending ones when the DJ asks', async () => {
      const read = readOn('201', LATE)
      const { client, save } = saving({ '201': read })
      keepHandDraft(read, read.cues[0].ms + 40)
      await adjustGrids(client, [targetOf('201')], settings)
      shiftedNow(client, read)
      await saveAdjustedGrids(client, [targetOf('201')], settings, 'pending')
      expect(save.mock.calls.flatMap(([reqs]) => reqs.map((r) => r.contentId))).toEqual(['201'])
    })

    it('saves nothing of its own', async () => {
      const read = readOn('201', LATE)
      const { client, save } = saving({ '201': read })
      await adjustGrids(client, [targetOf('201')], settings)
      shiftedNow(client, read)
      await saveAdjustedGrids(client, [targetOf('201')], settings)
      expect(save).not.toHaveBeenCalled()
    })
  })

  // Saved from the block on the DJ's word, a track with cues they had changed is their answer
  // for it: held as nobody's, the suggestions came back over what they had just decided. A
  // grid Surco adjusted alone, saved in the same press, is still no answer about its cues.
  it('counts as answered the track whose own changes the DJ saved, and not the one Surco adjusted alone', async () => {
    const reads = { '201': readOn('201', LATE), '207': readOn('207', LATE) }
    const { client, save } = saving(reads)
    keepHandDraft(reads['201'], reads['201'].cues[0].ms + 40)
    const targets = ['201', '207'].map(targetOf)
    await adjustGrids(client, targets, settings)
    await saveAdjustedGrids(client, targets, settings, 'pending')
    expect(save.mock.calls[0][0].map((r) => r.contentId)).toEqual(['201', '207'])
    expect(autoMarkAnswered('201')).toBe(true)
    expect(autoMarkAnswered('207')).toBe(false)
  })

  // The queue keeps one save per track: this one became one with the DJ's waiting save, and
  // undoing an entry for it would take that whole operation, their cues included, out of
  // the queue.
  it('leaves no entry either for a pending one saved on top of a save of the DJ still in the queue', async () => {
    const read = readOn('201', LATE)
    const { client, save } = saving({ '201': read })
    window.api.cues.queued = vi.fn<Api['cues']['queued']>(async () => ({
      wanted: read.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color })),
      fingerprint: read.fingerprint,
    }))
    await adjustGrids(client, [targetOf('201')], settings)
    expect(await saveAdjustedGrids(client, [targetOf('201')], settings, 'pending')).toEqual({
      saved: true,
      notListed: 0,
    })
    expect(save).toHaveBeenCalledTimes(1)
    expect(reviews.entries).toEqual([])
    expect(gridAdjusts().has('201')).toBe(false)
  })

  // Pending only because the first save failed, the grid is still Surco's alone: saved on
  // the second try it gets the entry any grid Surco saved gets.
  it('leaves its entry for a pending one that was Surco’s alone, saved on a second try', async () => {
    const { client, save } = saving({ '201': readOn('201', LATE) })
    save.mockRejectedValueOnce(new Error('locked'))
    await adjustGrids(client, [targetOf('201')], settings)
    expect(await saveAdjustedGrids(client, [targetOf('201')], settings)).toEqual({
      saved: false,
      notListed: 0,
    })
    expect(await saveAdjustedGrids(client, [targetOf('201')], settings, 'pending')).toEqual({
      saved: true,
      notListed: 0,
    })
    expect(entryOf('201')?.state.kind).toBe('adjusted')
  })

  // A track Surco set aside last week is still in doubt. Undoing today's batch on a selection
  // that holds it took its entry out of To review, and nothing told the doubt was ever there.
  it('leaves the entry of a track set aside by an earlier batch when this one is undone', async () => {
    const read = readOn('201', LATE)
    const reads = { '201': read, '203': readOn('203', CLUB_ROBBERS) }
    const { client, save } = saving(reads)
    window.api.cues.gridFit = vi.fn<Api['cues']['gridFit']>(async (id) =>
      id === '203' ? { bpm: 137.9, firstMs: 0 } : ON_KICKS,
    )
    await runGridBatch(client, [targetOf('203')], settings)
    expect(entryOf('203')?.state.kind).toBe('aside')
    resetCueSession()
    await new Promise((r) => setTimeout(r, 5))
    await runGridBatch(client, [targetOf('201')], settings)
    reads['201'] = tookIt(read, save.mock.calls[0][0][0])
    expect((await undoAdjustedGrids(client, ['201', '203'], settings)).back).toEqual(['201'])
    expect(reviews.entries.map((e) => e.contentId)).toEqual(['203'])
  })

  // Pressing Adjust again on a wider selection stamps what is set aside anew, and a batch
  // whose save failed is saved later at another moment: the moment alone left behind tracks
  // this very session had set aside.
  it('takes out what this session set aside, whenever the grids going back were saved', async () => {
    const read = readOn('201', LATE)
    const reads = { '201': read, '203': readOn('203', CLUB_ROBBERS) }
    const { client, save } = saving(reads)
    window.api.cues.gridFit = vi.fn<Api['cues']['gridFit']>(async (id) =>
      id === '203' ? { bpm: 137.9, firstMs: 0 } : ON_KICKS,
    )
    await runGridBatch(client, [targetOf('203')], settings)
    await new Promise((r) => setTimeout(r, 5))
    await runGridBatch(client, [targetOf('201')], settings)
    reads['201'] = tookIt(read, save.mock.calls[0][0][0])
    expect((await undoAdjustedGrids(client, ['201', '203'], settings)).back).toEqual(['201'])
    expect(reviews.entries).toEqual([])
  })

  // The way back lived in the session only, so closing Surco made every batch permanent.
  it('undoes from the entries alone, after a restart, and takes the set-aside ones out too', async () => {
    const read = readOn('201', LATE)
    const { client, save } = saving({ '201': read, '203': readOn('203', CLUB_ROBBERS) })
    window.api.cues.gridFit = vi.fn<Api['cues']['gridFit']>(async (id) =>
      id === '203' ? { bpm: 137.9, firstMs: 0 } : ON_KICKS,
    )
    await runGridBatch(client, ['201', '203'].map(targetOf), settings)
    expect(reviews.entries).toHaveLength(2)
    resetCueSession()
    expect(await undoAdjustedGrids(client, ['201', '203'], settings)).toEqual({
      back: ['201'],
      skipped: [],
      failed: false,
    })
    const back = save.mock.calls[1][0][0]
    expect(back.contentId).toBe('201')
    expect(back.grid?.anchorMs).toBeCloseTo(editableGridOf(read.grid)?.anchorMs ?? Number.NaN, 3)
    expect(reviews.entries).toEqual([])
  })
})
