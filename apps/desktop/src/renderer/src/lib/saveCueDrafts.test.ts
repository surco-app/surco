// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { quantizePoints } from '../../../shared/cueBeats'
import { type DraftContext, reduceDraft, startDraft } from '../../../shared/cueDraft'
import { MIX_IN, normalizeCueFlows } from '../../../shared/cueFlows'
import { ALL_SLOTS } from '../../../shared/cueRules'
import { type GridReviews, gridReviewKey, reviewedAudioOf } from '../../../shared/gridReview'
import type { LibraryTracks, TrackCues } from '../../../shared/types'
import { gridReviewsQuery } from '../hooks/useGridReviews'
import { trackCuesQuery } from '../hooks/useTrackCues'
import { installApi } from '../test/api'
import { turnDown } from '../test/turnDown'
import {
  autoMarkAnswered,
  autoMarkOf,
  autoToldOn,
  cueDraftKey,
  forgetAutoMark,
  forgetDrafts,
  keepAutoMark,
  keepAutoTold,
  keepDraft,
  keepMarkOnceSaved,
  keepQueueRefused,
  resetCueSession,
  unsavedCueTracks,
  useQueueRefused,
} from './cueSession'
import { quitSaveSettled, saveAllCueDrafts, saveCueDrafts } from './saveCueDrafts'

const recordCueEdits = vi.hoisted(() => vi.fn())
vi.mock('./cueTasteEdits', () => ({ recordCueEdits }))
const forgetCoveredRefusals = vi.hoisted(() => vi.fn())
vi.mock('./proposalRefusals', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./proposalRefusals')>()),
  forgetCoveredRefusals,
}))

const engine = vi.hoisted(() => ({ canLearn: false }))
vi.mock('../../../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/autoCue')>()
  return {
    ...actual,
    autoCue: {
      ...actual.autoCue,
      get canLearn() {
        return engine.canLearn
      },
    },
  }
})

const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const READ: TrackCues = {
  contentId: '103',
  analysed: true,
  grid: GRID,
  strong: [],
  phrases: [],
  cues: [],
  wave: null,
  durationMs: 400000,
  fingerprint: 'f0',
  gridFingerprint: '',
}
const TRAKTOR = 'traktor:M/:Music/:a.wav'
const flows = normalizeCueFlows(undefined)
const SETTINGS = {
  cueFlows: flows,
  cueLettersByTime: false,
  cueFlowToRekordbox: true,
  cueFlowToTraktor: true,
  cueFlowToEngine: true,
  cueFlowToSerato: true,
  cueFlowToVirtualdj: true,
  cueLearnFromEdits: true,
}
const ctx: DraftContext = {
  beats: GRID.map((b) => b.ms),
  snapTo: quantizePoints(GRID, 'beat'),
  strong: [],
  phrases: [],
  flows,
  lettersByTime: false,
  slots: ALL_SLOTS,
}
const flowPlaced = () =>
  reduceDraft(startDraft([], MIX_IN.id), { type: 'mark-drop', ms: 128000 }, ctx)
const handPlaced = () => startDraft([{ ms: 1000, kind: 1, color: 22 }], MIX_IN.id)

const keep = (contentId: string, path: string, draft = handPlaced()) =>
  keepDraft(contentId, cueDraftKey(contentId, 'f0', null), draft, {
    path,
    label: path,
    fingerprint: 'f0',
  })

afterEach(() => {
  resetCueSession()
  recordCueEdits.mockReset()
  forgetCoveredRefusals.mockReset()
  engine.canLearn = false
})

function setup({
  twins = {},
  traktorCanSave = true,
}: {
  twins?: Record<string, LibraryTracks>
  traktorCanSave?: boolean
} = {}) {
  const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
  const canSave = vi.fn<Api['traktorCanSave']>(async () => traktorCanSave)
  const api = installApi({
    cues: {
      save,
      twins: vi.fn<Api['cues']['twins']>(async (file) => twins[file] ?? {}),
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => ({ ...READ, contentId: id })),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(ids.map((id) => [id, { cues: [], fingerprint: 'f0' }])),
      ),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
    },
    traktorCanSave: canSave,
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return { api, save, canSave, client }
}

const savedIds = (save: ReturnType<typeof setup>['save']) =>
  save.mock.calls.flatMap(([reqs]) => reqs.map((r) => r.contentId)).sort()

describe('saving every pending draft on quit, with no editor open', () => {
  // A save the queue could not write is not saved while it waits. A new save of the track starts
  // over, from the list as from the editor, or the next one to wait read as refused.
  it('clears the queue’s refusal of a track it saves again', async () => {
    const { client } = setup()
    keep('103', '/m/a.wav')
    keepQueueRefused('103', true, '/m/a.wav')
    const refused = renderHook(() => useQueueRefused('103'))
    expect(refused.result.current).toBe(true)
    await act(() => saveAllCueDrafts(client, SETTINGS))
    expect(refused.result.current).toBe(false)
  })

  // «Sin guardar» beside Cuadrar tells a save of the grid it squared that did not go through. A
  // draft squared in the editor and saved from the list or on quit is that save as much.
  it('takes the save of a grid Cuadrar squared as tried, and no other grid', async () => {
    const { client } = setup()
    const program = { bpm: 120, anchorMs: 0 }
    const squared = { bpm: 120, anchorMs: 46 }
    const draft = (grid: typeof program) =>
      reduceDraft(
        startDraft([], MIX_IN.id, [], program, '', program),
        { type: 'set-grid', grid },
        ctx,
      )
    const adjusted = { kind: 'adjusted' as const, draft: draft(squared), beforeMs: 46, afterMs: 2 }
    keep('103', '/m/a.wav', draft(squared))
    keepAutoTold('103', { grid: squared, result: adjusted })
    keep('104', '/m/b.wav', draft({ bpm: 120, anchorMs: 30 }))
    keepAutoTold('104', { grid: squared, result: adjusted })
    await saveAllCueDrafts(client, SETTINGS)
    expect(autoToldOn('103')?.tried).toBe(true)
    expect(autoToldOn('104')?.tried).toBeUndefined()
  })

  it('saves the drafts of every track in one save and forgets them, so quitting loses nothing', async () => {
    const { save, client } = setup()
    keep('103', '/m/a.wav')
    keep('engine:7', '/m/b.wav')
    await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toEqual({ ok: true })
    expect(save).toHaveBeenCalledOnce()
    expect(savedIds(save)).toEqual(['103', 'engine:7'])
    expect([...unsavedCueTracks()]).toEqual([])
    expect(recordCueEdits).toHaveBeenCalledOnce()
  })

  // A drop saved from the list or on quit answers a ✕ there as one saved in the editor does.
  it('lets every track it wrote forget the suggestions removed where a drop now sits', async () => {
    const { client } = setup()
    keep('103', '/m/a.wav')
    keep('engine:7', '/m/b.wav')
    await saveAllCueDrafts(client, SETTINGS)
    expect(
      forgetCoveredRefusals.mock.calls[0][1].map((e: { contentId: string }) => e.contentId),
    ).toEqual(['103', 'engine:7'])
  })

  // A track the batch half answered still holds suggestions nobody looked at: learning from it
  // would teach a «no» where the DJ said nothing.
  it('learns nothing from a track saved while suggestions the batch left on it wait for an answer', async () => {
    const { client } = setup()
    keep('103', '/m/a.wav')
    keep('engine:7', '/m/b.wav')
    keepAutoMark('103', {
      kind: 'proposed',
      proposals: [{ ms: 64000, sure: false, quietBars: 1 }],
    })
    await saveAllCueDrafts(client, SETTINGS)
    expect(recordCueEdits.mock.calls[0][1].map((e: { contentId: string }) => e.contentId)).toEqual([
      'engine:7',
    ])
    expect(
      forgetCoveredRefusals.mock.calls[0][1].map((e: { contentId: string }) => e.contentId),
    ).toEqual(['103', 'engine:7'])
  })

  // What the DJ left unanswered is told by when he pressed Save: suggestions forgotten while
  // the save ran were still waiting when he chose to save.
  it('decides it by what waited when the save began', async () => {
    const { client, save } = setup()
    keep('103', '/m/a.wav')
    keepAutoMark('103', {
      kind: 'proposed',
      proposals: [{ ms: 64000, sure: false, quietBars: 1 }],
    })
    save.mockImplementation(async () => {
      forgetAutoMark('103')
      return { skipped: [] }
    })
    await saveAllCueDrafts(client, SETTINGS)
    expect(recordCueEdits.mock.calls[0][1]).toEqual([])
  })

  // Before the save, the drafts gone stale are read from the program: suggestions forgotten
  // while that read ran were as much waiting when the DJ chose to save.
  it('decides it before reading which drafts went stale', async () => {
    const { client, api } = setup()
    keep('103', '/m/a.wav')
    keepAutoMark('103', {
      kind: 'proposed',
      proposals: [{ ms: 64000, sure: false, quietBars: 1 }],
    })
    vi.mocked(api.cues.liveCues).mockImplementation(async (ids) => {
      forgetAutoMark('103')
      return Object.fromEntries(ids.map((id) => [id, { cues: [], fingerprint: 'f0' }]))
    })
    await saveAllCueDrafts(client, SETTINGS)
    expect(recordCueEdits.mock.calls[0][1]).toEqual([])
  })

  // Saving many tracks left without drops would read each one in the main process only to
  // name the lesson to forget, with an engine that learns as with one that does not.
  it('reads nothing to forget the lessons of the tracks it saves without drops', async () => {
    engine.canLearn = true
    const real = await vi.importActual<typeof import('./cueTasteEdits')>('./cueTasteEdits')
    recordCueEdits.mockImplementation(real.recordCueEdits)
    const { client, api } = setup()
    const waveDetail = vi.spyOn(api.cues, 'waveDetail')
    const dropInput = vi.spyOn(api.cues, 'dropInput')
    keep('103', '/m/a.wav')
    keep('104', '/m/c.wav')
    keep('engine:7', '/m/b.wav')
    await saveAllCueDrafts(client, SETTINGS)
    await vi.waitFor(() => expect(recordCueEdits).toHaveBeenCalledOnce())
    await recordCueEdits.mock.results[0].value
    expect(api.cues.trackCues).not.toHaveBeenCalled()
    expect(waveDetail).not.toHaveBeenCalled()
    expect(dropInput).not.toHaveBeenCalled()
  })

  // A draft kept from before the track was told apart sits on a grid and phrases of another
  // audio: quitting keeps it unsaved rather than write it into that analysis.
  it('leaves unsaved the draft of a track whose program analysed another audio', async () => {
    const { save, client } = setup()
    keep('103', '/m/a.wav')
    keep('engine:7', '/m/b.wav')
    client.setQueryData(trackCuesQuery('103').queryKey, {
      ...READ,
      contentId: '103',
      analysisMs: 389_170,
      fileMs: 411_340,
    })
    await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toEqual({ ok: true })
    expect(savedIds(save)).toEqual(['engine:7'])
    expect([...unsavedCueTracks()]).toEqual(['103'])
  })

  // Music After Death: its analysis sits 132 ms off the file. What the DJ placed there by ear is
  // on today's audio and the cues he did not touch stay as rekordbox has them: his save goes
  // through. What Surco would write by itself waits until he relocates or reviews it.
  describe('on a track whose analysis sits a few frames off its file', () => {
    const shifted: TrackCues = {
      ...READ,
      contentId: '104',
      analysisMs: 389_170,
      fileMs: 389_302,
      format: 'lossless',
    }
    const reviewedOn = (read: TrackCues) =>
      ({
        entries: [],
        accepted: {},
        audioReviewed: {
          [gridReviewKey({ collection: '', contentId: '104' })]: reviewedAudioOf(read),
        },
      }) satisfies GridReviews

    it("saves the DJ's draft with the rest", async () => {
      const { save, client } = setup()
      keep('104', '/m/a.wav')
      keep('engine:7', '/m/b.wav')
      client.setQueryData(trackCuesQuery('104').queryKey, shifted)
      await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toEqual({ ok: true })
      expect(savedIds(save)).toEqual(['104', 'engine:7'])
    })

    it('writes no flow onto it as a twin until the DJ reviewed it on this file and analysis', async () => {
      const { save, client } = setup({ twins: { '/m/a.wav': { rekordbox: '104' } } })
      client.setQueryData(trackCuesQuery('104').queryKey, shifted)
      const flowOnto = async () => {
        save.mockClear()
        keep('engine:7', '/m/a.wav', flowPlaced())
        await saveCueDrafts(
          client,
          SETTINGS,
          () => true,
          () => true,
        )
        return savedIds(save)
      }
      expect(await flowOnto()).toEqual(['engine:7'])
      client.setQueryData(gridReviewsQuery.queryKey, reviewedOn({ ...shifted, fileMs: 389_340 }))
      expect(await flowOnto()).toEqual(['engine:7'])
      client.setQueryData(
        gridReviewsQuery.queryKey,
        reviewedOn({ ...shifted, analysisMs: 389_100 }),
      )
      expect(await flowOnto()).toEqual(['engine:7'])
      client.setQueryData(gridReviewsQuery.queryKey, reviewedOn(shifted))
      expect(await flowOnto()).toEqual(['104', 'engine:7'])
    })

    // Relocated onto today's audio, the DJ's flow on it is the DJ's own and goes on to its twins,
    // each placed on that twin's own breaks. A twin that holds a draft of its own, relocated or
    // not, takes a flow from another only when the DJ chose to overwrite it.
    it('carries the flow of a relocated draft onto its twins', async () => {
      const { save, client } = setup({ twins: { '/m/a.wav': { engine: 'engine:7' } } })
      client.setQueryData(trackCuesQuery('104').queryKey, shifted)
      keep('104', '/m/a.wav', { ...flowPlaced(), relocated: [{ fromMs: 0, shiftMs: 132 }] })
      await saveCueDrafts(
        client,
        SETTINGS,
        (id) => id === '104',
        () => true,
      )
      expect(savedIds(save)).toEqual(['104', 'engine:7'])
    })

    // The save writes no wave yet, so the lengths still disagree once it is taken: the track is
    // answered on the audio it was relocated on, or the editor would offer to relocate it again.
    it('answers a relocated track the program took on its file and analysis, and no other', async () => {
      const { api, client } = setup()
      const answerRelocated = vi.fn<Api['cues']['answerRelocated']>(async () => true)
      api.cues.answerRelocated = answerRelocated
      api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async (id) =>
        id === '104'
          ? { ...shifted, cues: [{ id: 'x', ms: 1000, kind: 1, color: 22 }] }
          : { ...READ, contentId: id },
      )
      client.setQueryData(trackCuesQuery('104').queryKey, shifted)
      client.setQueryData(trackCuesQuery('105').queryKey, { ...shifted, contentId: '105' })
      keep('104', '/m/a.wav', { ...handPlaced(), relocated: [{ fromMs: 0, shiftMs: 132 }] })
      keep('105', '/m/b.wav', { ...handPlaced(), relocated: [{ fromMs: 0, shiftMs: 132 }] })
      keep('engine:7', '/m/c.wav')
      // Answered before the save resolves: on quit the app goes as soon as it does.
      await saveAllCueDrafts(client, SETTINGS)
      expect(answerRelocated).toHaveBeenCalledWith(
        { collection: '', contentId: '104' },
        reviewedAudioOf(shifted),
      )
      expect(answerRelocated).toHaveBeenCalledOnce()
    })

    // Unread, a save turned down left the cues where the old audio had them: answered, the editor
    // would never offer to relocate the track again.
    it('leaves a relocated track unanswered when the program turned its save down and it cannot be read', async () => {
      const { api, client } = setup()
      const answerRelocated = vi.fn<Api['cues']['answerRelocated']>(async () => true)
      api.cues.answerRelocated = answerRelocated
      client.setQueryData(trackCuesQuery('104').queryKey, shifted)
      api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
        api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async () => null)
        turnDown('a')
      })
      keep('104', '/m/a.wav', { ...handPlaced(), relocated: [{ fromMs: 0, shiftMs: 132 }] })
      await saveAllCueDrafts(client, SETTINGS)
      expect(api.cues.settle).toHaveBeenCalledWith('104')
      expect(answerRelocated).not.toHaveBeenCalled()
    })

    // Without the read it was relocated on, which audio to answer is not known: the track is
    // left unanswered, and that leaves a trace.
    it('logs a relocated track saved with no read to answer it on', async () => {
      const { api, client } = setup()
      const answerRelocated = vi.fn<Api['cues']['answerRelocated']>(async () => true)
      const logError = vi.fn<Api['logError']>()
      api.cues.answerRelocated = answerRelocated
      api.logError = logError
      api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async (id) => ({
        ...READ,
        contentId: id,
        cues: [{ id: 'x', ms: 1000, kind: 1, color: 22 }],
      }))
      keep('106', '/m/a.wav', { ...handPlaced(), relocated: [{ fromMs: 0, shiftMs: 132 }] })
      await saveAllCueDrafts(client, SETTINGS)
      expect(answerRelocated).not.toHaveBeenCalled()
      expect(logError).toHaveBeenCalledWith(expect.stringContaining('106'))
    })

    // Relocated, the draft sits on today's audio and its save writes today's wave under it: the
    // analysis is of the file again. Not relocated, the DJ's draft on it waits.
    it('saves a relocated draft of a track analysed on another audio altogether, and not one that was not relocated', async () => {
      const { save, client } = setup()
      keep('104', '/m/a.wav', { ...handPlaced(), relocated: [{ fromMs: 0, shiftMs: 132 }] })
      keep('105', '/m/b.wav', handPlaced())
      client.setQueryData(trackCuesQuery('104').queryKey, { ...shifted, fileMs: 411_340 })
      client.setQueryData(trackCuesQuery('105').queryKey, {
        ...shifted,
        contentId: '105',
        fileMs: 411_340,
      })
      await saveAllCueDrafts(client, SETTINGS)
      expect(savedIds(save)).toEqual(['104'])
    })
  })

  // Main refuses a write into an analysis of another audio whatever the page knew: the track
  // it turned away keeps its draft, unsaved, and the others are taken as written.
  it('keeps unsaved the draft of a track main turned away, the others saved', async () => {
    const { save, client } = setup()
    save.mockResolvedValue({ skipped: ['103'] })
    keep('103', '/m/a.wav')
    keep('engine:7', '/m/b.wav')
    await saveAllCueDrafts(client, SETTINGS)
    expect([...unsavedCueTracks()]).toEqual(['103'])
  })

  // Nothing of it was written: it teaches no taste, and read again the track shows why.
  it('records no edit of a track main turned away, and reads it again', async () => {
    const { save, client } = setup()
    save.mockResolvedValue({ skipped: ['103'] })
    client.setQueryData(trackCuesQuery('103').queryKey, { ...READ, contentId: '103' })
    keep('103', '/m/a.wav')
    keep('engine:7', '/m/b.wav')
    await saveAllCueDrafts(client, SETTINGS)
    expect(recordCueEdits.mock.calls[0][1].map((e: { contentId: string }) => e.contentId)).toEqual([
      'engine:7',
    ])
    expect(client.getQueryState(trackCuesQuery('103').queryKey)?.isInvalidated).toBe(true)
  })

  it('writes no flow onto a twin whose program analysed another audio', async () => {
    const { save, client } = setup({ twins: { '/m/a.wav': { traktor: TRAKTOR } } })
    client.setQueryData(trackCuesQuery(TRAKTOR).queryKey, {
      ...READ,
      contentId: TRAKTOR,
      analysisMs: 389_170,
      fileMs: 411_340,
    })
    keep('103', '/m/a.wav', flowPlaced())
    await saveCueDrafts(
      client,
      SETTINGS,
      () => true,
      () => true,
    )
    expect(savedIds(save)).toEqual(['103'])
  })

  // Quitting with a grid he moved in the editor saves it as his review of it, as the editor
  // would. A track of cues alone carries no grid to review.
  it('marks for review the grid he moved, and not a track of cues alone', async () => {
    const { save, client } = setup()
    const program = { bpm: 120, anchorMs: 0 }
    keep('103', '/m/a.wav', {
      ...startDraft([{ ms: 1000, kind: 1, color: 22 }], MIX_IN.id, [], program, '', program),
      grid: { bpm: 120, anchorMs: 5 },
    })
    keep('engine:7', '/m/b.wav')
    await saveAllCueDrafts(client, SETTINGS)
    const marked = Object.fromEntries(
      save.mock.calls[0][0].map((r) => [r.contentId, r.handGridIn ?? null]),
    )
    expect(marked).toEqual({ '103': '', 'engine:7': null })
  })

  // A save Surco makes by itself, putting a grid back for one, is nobody's review.
  it('marks nothing on a save the DJ does not answer with', async () => {
    const { save, client } = setup()
    const program = { bpm: 120, anchorMs: 0 }
    keep('103', '/m/a.wav', {
      ...startDraft([{ ms: 1000, kind: 1, color: 22 }], MIX_IN.id, [], program, '', program),
      grid: { bpm: 120, anchorMs: 5 },
    })
    await saveCueDrafts(
      client,
      SETTINGS,
      () => true,
      () => true,
      { answered: false },
    )
    expect(save.mock.calls[0][0][0].grid).toBeDefined()
    expect(save.mock.calls[0][0][0].handGridIn).toBeUndefined()
  })

  // A saved track is the DJ's answer for it, as in the editor: next session must not
  // propose cues over what they just kept.
  it('takes every saved track as answered, so no suggestion comes back over it', async () => {
    const { client } = setup()
    keep('103', '/m/a.wav')
    await saveAllCueDrafts(client, SETTINGS)
    expect(autoMarkAnswered('103')).toBe(true)
  })

  // The editor's own save answers what Surco had said about the track's grid. Saved from
  // anywhere else, the track stayed in To review as adjusted by Surco, with a way back that
  // no longer applied. Not so its twin in another program, whose grid nobody looked at.
  it('answers what Surco said about the grid of each track the DJ saved, and not about its twins', async () => {
    const { api, client } = setup({ twins: { '/m/a.wav': { traktor: TRAKTOR } } })
    const aside = (contentId: string) => ({
      collection: '',
      contentId,
      path: '/m/a.wav',
      label: 'A',
      at: 1,
      state: { kind: 'aside' as const, reason: { kind: 'unsaved' as const } },
    })
    api.gridReviews.list = vi.fn(async () => ({
      entries: [aside('103'), aside(TRAKTOR)],
      accepted: {},
    }))
    const remove = vi.fn(async () => true)
    api.gridReviews.remove = remove
    keep('103', '/m/a.wav', flowPlaced())
    await saveAllCueDrafts(client, SETTINGS)
    await vi.waitFor(() => expect(remove).toHaveBeenCalledTimes(1))
    expect(remove).toHaveBeenCalledWith([{ collection: '', contentId: '103' }])
  })

  // The editor's save carries a flow onto the same file in the other programs; saving on
  // quit must leave the libraries as the editor's Save would have.
  it('saves the flow on the twins in the other programs too', async () => {
    const { save, client } = setup({ twins: { '/m/a.wav': { traktor: TRAKTOR } } })
    keep('103', '/m/a.wav', flowPlaced())
    await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toEqual({ ok: true })
    expect(savedIds(save)).toEqual(['103', TRAKTOR].sort())
  })

  it('asks every program it reaches to apply once, before saving', async () => {
    const { api, save, client } = setup()
    keep('103', '/m/a.wav')
    keep('engine:7', '/m/b.wav')
    await saveAllCueDrafts(client, SETTINGS)
    expect(api.dj.askToApply).toHaveBeenCalledOnce()
    expect(api.dj.askToApply).toHaveBeenCalledWith(['rekordbox', 'engine'])
    expect(vi.mocked(api.dj.askToApply).mock.invocationCallOrder[0]).toBeLessThan(
      save.mock.invocationCallOrder[0],
    )
  })

  it('has nothing to do and succeeds when no draft is pending', async () => {
    const { save, client } = setup()
    await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toEqual({ ok: true })
    expect(save).not.toHaveBeenCalled()
  })

  // The app would quit on success, so a failed save must keep every draft and say so: the
  // dialog stays open with the cues still unsaved.
  it('keeps every draft and names the program when the save fails', async () => {
    const { save, client } = setup()
    save.mockRejectedValueOnce(new Error('locked'))
    keep('103', '/m/a.wav')
    keep('104', '/m/b.wav')
    await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toEqual({
      ok: false,
      program: 'rekordbox',
    })
    expect([...unsavedCueTracks()].sort()).toEqual(['103', '104'])
    expect(autoMarkAnswered('103')).toBe(false)
  })

  it('names no program when the failed save reached several', async () => {
    const { save, client } = setup()
    save.mockRejectedValueOnce(new Error('locked'))
    keep('103', '/m/a.wav')
    keep('engine:7', '/m/b.wav')
    await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toEqual({ ok: false })
    expect([...unsavedCueTracks()].sort()).toEqual(['103', 'engine:7'])
  })

  it('keeps every draft when the program refuses to apply', async () => {
    const { api, save, client } = setup()
    vi.mocked(api.dj.askToApply).mockRejectedValueOnce(new Error('gone'))
    keep('103', '/m/a.wav')
    await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toEqual({
      ok: false,
      program: 'rekordbox',
    })
    expect(save).not.toHaveBeenCalled()
    expect([...unsavedCueTracks()]).toEqual(['103'])
  })

  // The editor leaves a Traktor draft unsaved while Traktor holds its collection. On quit
  // that draft would be lost without a word, so the whole save fails instead, before writing
  // anything, and names Traktor.
  it('fails without saving anything when an open Traktor locks a pending track', async () => {
    const { save, client } = setup({ traktorCanSave: false })
    keep('103', '/m/a.wav')
    keep(TRAKTOR, '/m/b.wav')
    await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toEqual({
      ok: false,
      program: 'traktor',
    })
    expect(save).not.toHaveBeenCalled()
    expect([...unsavedCueTracks()].sort()).toEqual(['103', TRAKTOR].sort())
  })

  it('does not ask Traktor when no pending track is in it, and saves', async () => {
    const { canSave, save, client } = setup({ traktorCanSave: false })
    keep('103', '/m/a.wav')
    await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toEqual({ ok: true })
    expect(savedIds(save)).toEqual(['103'])
    expect(canSave).not.toHaveBeenCalled()
  })

  it('fails and keeps every draft when Traktor cannot be asked whether it holds its collection', async () => {
    const { canSave, save, client } = setup()
    canSave.mockRejectedValueOnce(new Error('ipc'))
    keep(TRAKTOR, '/m/a.wav')
    await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toEqual({ ok: false })
    expect(save).not.toHaveBeenCalled()
    expect([...unsavedCueTracks()]).toEqual([TRAKTOR])
  })

  // Cancel leaves a running save behind, and quitting again offers Save and quit again. A
  // second save of the same drafts would write every track twice, so it waits on the first.
  it('waits for a save already running instead of writing the same drafts twice', async () => {
    const { save, client } = setup()
    let release = (): void => {}
    save.mockImplementationOnce(() => new Promise((r) => (release = () => r({ skipped: [] }))))
    keep('103', '/m/a.wav')
    try {
      const first = saveAllCueDrafts(client, SETTINGS)
      const second = saveAllCueDrafts(client, SETTINGS)
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
      release()
      await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }])
      expect(save).toHaveBeenCalledOnce()
    } finally {
      release()
    }
  })

  // The running save chose its tracks before Cancel; what the DJ edited since is only in the
  // second Save and quit, and the app quits on its answer.
  it('saves what was edited after the running save began before saying the cues are safe', async () => {
    const { save, client } = setup()
    let release = (): void => {}
    save.mockImplementationOnce(() => new Promise((r) => (release = () => r({ skipped: [] }))))
    keep('103', '/m/a.wav')
    try {
      const first = saveAllCueDrafts(client, SETTINGS)
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
      keep('104', '/m/b.wav')
      const second = saveAllCueDrafts(client, SETTINGS)
      release()
      await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }])
      expect(savedIds(save)).toEqual(['103', '104'])
      expect([...unsavedCueTracks()]).toEqual([])
    } finally {
      release()
    }
  })

  it('keeps a draft edited again while its save runs, so the newer cues are not lost', async () => {
    const { save, client } = setup()
    let release = (): void => {}
    save.mockImplementationOnce(() => new Promise((r) => (release = () => r({ skipped: [] }))))
    keep('103', '/m/a.wav')
    try {
      const first = saveAllCueDrafts(client, SETTINGS)
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
      keep('103', '/m/a.wav', flowPlaced())
      release()
      await expect(first).resolves.toEqual({ ok: true })
      expect([...unsavedCueTracks()]).toEqual(['103'])
    } finally {
      release()
    }
  })

  // A draft still pending was not answered by this save; its suggestion must still count.
  it('leaves a track edited again during its save unanswered', async () => {
    const { save, client } = setup()
    let release = (): void => {}
    save.mockImplementationOnce(() => new Promise((r) => (release = () => r({ skipped: [] }))))
    keep('103', '/m/a.wav')
    try {
      const first = saveAllCueDrafts(client, SETTINGS)
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
      keep('103', '/m/a.wav', flowPlaced())
      release()
      await first
      expect(autoMarkAnswered('103')).toBe(false)
    } finally {
      release()
    }
  })

  // The program has the cues now; discarding the draft does not undo that, so suggestions
  // must not come back over what was written.
  it('takes a track whose draft was discarded during its save as answered', async () => {
    const { save, client } = setup()
    let release = (): void => {}
    save.mockImplementationOnce(() => new Promise((r) => (release = () => r({ skipped: [] }))))
    keep('103', '/m/a.wav')
    try {
      const first = saveAllCueDrafts(client, SETTINGS)
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
      forgetDrafts(['103'])
      release()
      await first
      expect(autoMarkAnswered('103')).toBe(true)
    } finally {
      release()
    }
  })

  // The quit dialog waits on a save it did not start; it can only say that save failed if
  // it learns the result.
  it('gives whoever waits for the running save its result', async () => {
    const { save, client } = setup()
    let fail = (): void => {}
    save.mockImplementationOnce(
      () =>
        new Promise<{ skipped: string[] }>(
          (_, reject) => (fail = () => reject(new Error('locked'))),
        ),
    )
    keep('103', '/m/a.wav')
    try {
      const first = saveAllCueDrafts(client, SETTINGS)
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
      const settled = quitSaveSettled()
      fail()
      await first
      await expect(settled).resolves.toEqual({ ok: false, program: 'rekordbox' })
    } finally {
      fail()
    }
  })

  it('has no result to give when no save is running', async () => {
    await expect(quitSaveSettled()).resolves.toBeNull()
  })

  // The tracks to write are chosen before the twins are looked up; an edit in that wait is
  // not in the save, so its draft must outlive it.
  it('keeps a draft edited while the twins are looked up, as it was not written', async () => {
    const { api, save, client } = setup()
    let release = (): void => {}
    api.cues.twins = vi.fn<Api['cues']['twins']>(
      () => new Promise((r) => (release = () => r({ traktor: TRAKTOR }))),
    )
    keep('103', '/m/a.wav', flowPlaced())
    try {
      const first = saveAllCueDrafts(client, SETTINGS)
      await vi.waitFor(() => expect(api.cues.twins).toHaveBeenCalled())
      keep('103', '/m/a.wav', handPlaced())
      release()
      await expect(first).resolves.toEqual({ ok: true })
      expect(save).toHaveBeenCalledOnce()
      expect([...unsavedCueTracks()]).toEqual(['103'])
    } finally {
      release()
    }
  })

  // The flow goes onto the twin from 103's draft; a draft the DJ keeps on the twin itself
  // while that is written is their own edit and was never sent.
  it('keeps a draft the DJ starts on a twin while the flow is written onto it', async () => {
    const { save, client } = setup({ twins: { '/m/a.wav': { traktor: TRAKTOR } } })
    let release = (): void => {}
    save.mockImplementationOnce(() => new Promise((r) => (release = () => r({ skipped: [] }))))
    keep('103', '/m/a.wav', flowPlaced())
    try {
      const first = saveAllCueDrafts(client, SETTINGS)
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
      keep(TRAKTOR, '/m/a.wav')
      release()
      await expect(first).resolves.toEqual({ ok: true })
      expect([...unsavedCueTracks()]).toEqual([TRAKTOR])
    } finally {
      release()
    }
  })

  it('starts a new save once the last one has finished', async () => {
    const { save, client } = setup()
    save.mockRejectedValueOnce(new Error('locked'))
    keep('103', '/m/a.wav')
    await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toMatchObject({ ok: false })
    await expect(saveAllCueDrafts(client, SETTINGS)).resolves.toEqual({ ok: true })
    expect(save).toHaveBeenCalledTimes(2)
  })

  // The dialog only says the save failed; the log is the one place left to learn why.
  it('logs what threw, so a failed save on quit can be traced', async () => {
    const { api, canSave, client } = setup()
    const logError = vi.fn<Api['logError']>()
    api.logError = logError
    canSave.mockRejectedValueOnce(new Error('ipc down'))
    keep(TRAKTOR, '/m/a.wav')
    await saveAllCueDrafts(client, SETTINGS)
    expect(logError).toHaveBeenCalledWith('Error: ipc down')
  })
})

describe('saving chosen drafts', () => {
  // The line after a batch save names every program it wrote to, and the twins are cues the DJ
  // gets in a program the batch never showed, so leaving them out would hide where cues went.
  it('returns the programs the save reached, twins included', async () => {
    const { client } = setup({ twins: { '/m/a.wav': { traktor: TRAKTOR } } })
    keep('103', '/m/a.wav', flowPlaced())
    keep('engine:7', '/m/b.wav')
    const done = await saveCueDrafts(
      client,
      SETTINGS,
      () => true,
      () => true,
    )
    expect(done).toMatchObject({ ok: true, programs: ['rekordbox', 'engine', 'traktor'] })
    expect(done?.ok && done.twins.map((r) => r.contentId)).toEqual([TRAKTOR])
  })
})

describe('a save the program turns down', () => {
  // «Ya marcada» says the program holds the cues. Unread, the word of the program is the only one.
  it('does not mark the track when it cannot be read', async () => {
    const { api, client } = setup()
    const draft = handPlaced()
    keepMarkOnceSaved(draft, { kind: 'marked' })
    keep('104', '/m/a.wav', draft)
    api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
      api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async () => null)
      turnDown('a')
    })
    await saveAllCueDrafts(client, SETTINGS)
    await vi.waitFor(() => expect(api.cues.trackCues).toHaveBeenCalledWith('104'))
    await new Promise((done) => setTimeout(done, 0))
    expect(autoMarkOf('104')?.kind).not.toBe('marked')
  })

  // Each answer listens to the queue: one left behind would pile up with every save.
  it.each<[string, Api['cues']['save']]>([
    ['goes in', async () => ({ skipped: [] })],
    ['fails', async () => Promise.reject(new Error('locked'))],
    ['is turned away', async (reqs) => ({ skipped: reqs.map((r) => r.contentId) })],
  ])('stops listening to the queue once the save %s', async (_, save) => {
    const { api, client } = setup()
    api.cues.save = save
    const heard = new Set<unknown>()
    api.dj.onCueQueueApplied = vi.fn<Api['dj']['onCueQueueApplied']>((_program, cb) => {
      heard.add(cb)
      return () => heard.delete(cb)
    })
    const draft = { ...handPlaced(), relocated: [{ fromMs: 0, shiftMs: 132 }] }
    keepMarkOnceSaved(draft, { kind: 'marked' })
    keep('104', '/m/a.wav', draft)
    await saveAllCueDrafts(client, SETTINGS)
    expect(api.dj.onCueQueueApplied).toHaveBeenCalled()
    await vi.waitFor(() => expect(heard.size).toBe(0))
  })
})
