// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import { HOT_KINDS } from '../../../shared/cueRules'
import {
  type EditableGrid,
  editableGridOf,
  type GridFit,
  gridBeats,
} from '../../../shared/gridEdit'
import type { SaveCuesRequest, TrackCues } from '../../../shared/types'
import { installApi, testSettings } from '../test/api'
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

function setup({
  reads,
  fits = {},
}: {
  reads: Record<string, TrackCues>
  fits?: Record<string, GridFit | null | Error>
}) {
  installApi({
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
            const off = fit.firstMs + Math.round((ms - fit.firstMs) / period) * period - ms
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
  const saving = (reads: Record<string, TrackCues>) => {
    const client = setup({ reads })
    const save = vi.fn<Api['cues']['save']>(async () => {})
    window.api.cues.save = save
    window.api.cues.liveCues = vi.fn<Api['cues']['liveCues']>(async (ids) =>
      Object.fromEntries(
        ids.map((id) => [id, { cues: reads[id].cues, fingerprint: reads[id].fingerprint }]),
      ),
    )
    return { client, save }
  }

  it('writes the adjusted grids in one save and leaves nothing pending', async () => {
    const { client, save } = saving({ '201': readOn('201', LATE), '202': readOn('202', ON_TIME) })
    const targets = ['201', '202'].map(targetOf)
    await adjustGrids(client, targets, settings)
    expect(await saveAdjustedGrids(client, targets, settings)).toBe(true)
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

  it('leaves a track that already had changes waiting as pending, which are the DJ to save', async () => {
    const read = readOn('201', LATE)
    const { client, save } = saving({ '201': read })
    keepHandDraft(read, read.cues[0].ms + 40)
    await adjustGrids(client, [targetOf('201')], settings)
    expect(await saveAdjustedGrids(client, [targetOf('201')], settings)).toBeNull()
    expect(save).not.toHaveBeenCalled()
    expect([...unsavedCueTracks()]).toEqual(['201'])
  })

  // The program now reads what was written, the cues under ids of its own.
  const tookIt = (read: TrackCues, written: SaveCuesRequest): TrackCues => ({
    ...read,
    grid: gridBeats(written.grid as EditableGrid, read.durationMs),
    cues: written.wanted.map((w, i) => ({ id: `n${i}`, ms: w.ms, kind: w.kind, color: w.color })),
    fingerprint: 'f-after',
    gridFingerprint: 'g-after',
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
    expect(await saveAdjustedGrids(client, [targetOf('201')], settings)).toBeNull()
    expect(save).not.toHaveBeenCalled()
    expect([...unsavedCueTracks()]).toEqual(['201'])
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
})
