// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { DropInput, DropProposal, DropTaste } from '../../../shared/autoCue'
import { autoMarkNew } from '../../../shared/autoMarkNew'
import { quantizePoints } from '../../../shared/cueBeats'
import { reduceDraft, startDraft, wantedOfDraft } from '../../../shared/cueDraft'
import { MIX_IN, MIX_IN_32, normalizeCueFlows } from '../../../shared/cueFlows'
import type { CueProfile } from '../../../shared/cueProfile'
import { ALL_SLOTS } from '../../../shared/cueRules'
import { editableGridOf } from '../../../shared/gridEdit'
import { type GridReviews, gridReviewKey, reviewedAudioOf } from '../../../shared/gridReview'
import { type ProposalRefusal, refusalTrackOf } from '../../../shared/proposalRefusals'
import type { QueuedCues, TrackCues } from '../../../shared/types'
import { gridReviewsQuery } from '../hooks/useGridReviews'
import { installApi } from '../test/api'
import {
  type AutoMarkRun,
  acceptAutoMarks,
  autoMarkTracks,
  clearCueDrafts,
  useAutoMarkRun,
} from './cueAutoMark'
import {
  autoMarkOf,
  cueDraftKey,
  draftsToSave,
  keepAutoMark,
  keepDraft,
  resetCueSession,
  subscribeCueDrafts,
  unsavedCueTracks,
} from './cueSession'

const dropProposals = vi.hoisted(() =>
  vi.fn<(input: DropInput, taste: DropTaste | null) => DropProposal[]>(),
)
vi.mock('../../../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/autoCue')>()
  return { ...actual, autoCue: { ...actual.autoCue, dropProposals } }
})

const sure = (ms: number): DropProposal => ({ ms, sure: true, quietBars: 8 })
const doubt = (ms: number): DropProposal => ({ ms, sure: false, quietBars: 1 })
const found = (...ms: number[]): DropProposal[] => ms.map(sure)
const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const FOUND_ON = editableGridOf(GRID)
const proposed = (...ms: number[]) => ({
  kind: 'proposed',
  proposals: found(...ms),
  grid: FOUND_ON,
})
const bar = (n: number) => n * 2000
const WORDS = new Uint16Array(3000).fill((7 << 13) | (20 << 2))
const READ: TrackCues = {
  contentId: '103',
  analysed: true,
  grid: GRID,
  strong: [],
  phrases: [{ ms: bar(56), kind: 'up' }],
  cues: [],
  wave: null,
  durationMs: 400000,
  fingerprint: 'f0',
  gridFingerprint: '',
}

// 132 ms between the AIFF and its analysis, out of the ±20 ms of a lossless file.
const SHIFTED = { analysisMs: 389_170, fileMs: 389_302, format: 'lossless' as const }
const reviewedOn = (contentId: string, read: TrackCues): GridReviews => ({
  entries: [],
  accepted: {},
  audioReviewed: { [gridReviewKey({ collection: '', contentId })]: reviewedAudioOf(read) },
})

afterEach(resetCueSession)

beforeEach(() => {
  dropProposals.mockReset().mockReturnValue(found(bar(64), bar(128)))
})

function setup({
  reads = {},
  words = {},
  queued = {},
  dropInputs = {},
  profile = null,
  refusals = [],
}: {
  refusals?: ProposalRefusal[]
  reads?: Record<string, TrackCues | null>
  words?: Record<string, Uint16Array | null>
  queued?: Record<string, QueuedCues | null>
  dropInputs?: Record<string, DropInput | null>
  profile?: CueProfile | null
} = {}) {
  const api = installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) =>
        id in reads ? reads[id] : { ...READ, contentId: id },
      ),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(
          ids.flatMap((id) => {
            const read = id in reads ? reads[id] : { ...READ, contentId: id }
            return read ? [[id, { cues: read.cues, fingerprint: read.fingerprint }]] : []
          }),
        ),
      ),
      queued: vi.fn<Api['cues']['queued']>(async (id) => queued[id] ?? null),
      waveDetail: vi.fn<Api['cues']['waveDetail']>(async (id) => (id in words ? words[id] : WORDS)),
      dropInput: vi.fn<Api['cues']['dropInput']>(async (id) => dropInputs[id] ?? null),
      save: vi.fn<Api['cues']['save']>(async () => ({ skipped: [] })),
    },
    cueProfile: vi.fn<Api['cueProfile']>(async () => ({
      profile,
      edits: { count: 0, sinceLearn: 0, corrected: 0 },
      marked: 0,
    })),
    cueRefusals: vi.fn<Api['cueRefusals']>(async () => refusals),
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return { api, client }
}

describe('Auto marcar over several tracks', () => {
  it('leaves each track its own proposals pending and accepts or writes nothing', async () => {
    dropProposals.mockReturnValueOnce(found(bar(64))).mockReturnValueOnce(found(bar(32), bar(96)))
    const { api, client } = setup()
    await autoMarkTracks(client, ['103', '104'])
    expect(autoMarkOf('103')).toEqual(proposed(bar(64)))
    expect(autoMarkOf('104')).toEqual(proposed(bar(32), bar(96)))
    expect([...unsavedCueTracks()]).toEqual([])
    expect(api.cues.save).not.toHaveBeenCalled()
  })

  it('says which track it is on and clears when it ends, so the panel can show the run', async () => {
    const { client } = setup()
    const seen: (AutoMarkRun | null)[] = []
    const { result } = renderHook(() => {
      const run = useAutoMarkRun()
      seen.push(run)
      return run
    })
    await act(() => autoMarkTracks(client, ['103', '104']))
    expect(seen).toContainEqual({ index: 0, total: 2, contentId: '103' })
    expect(seen).toContainEqual({ index: 1, total: 2, contentId: '104' })
    expect(result.current).toBeNull()
  })

  // The newer run is held on its first track: left free, under load it could finish all three
  // before the older one, and the progress was gone before the test looked.
  it('keeps the progress of a newer run when an older one finishes first', async () => {
    const { api, client } = setup()
    let release = (): void => {}
    const held = new Promise<void>((done) => (release = done))
    vi.mocked(api.cues.waveDetail).mockImplementation(async (id) => {
      if (id === '104') await held
      return WORDS
    })
    const { result } = renderHook(() => useAutoMarkRun())
    let finishFirst: Promise<void> = Promise.resolve()
    let finishNewer: Promise<void> = Promise.resolve()
    act(() => {
      finishFirst = autoMarkTracks(client, ['103'])
    })
    await act(async () => {
      finishNewer = autoMarkTracks(client, ['104', '105', '106'])
      await finishFirst
    })
    expect(result.current).toMatchObject({ total: 3 })
    release()
    await act(() => finishNewer)
  })

  // A grid can start beats before the music, and a CALL there starts the deck on nothing.
  it('leaves out a break heard before the track starts to sound', async () => {
    dropProposals.mockReturnValue(found(bar(1), bar(64)))
    const { client } = setup({ reads: { '103': { ...READ, soundFromMs: bar(2) } } })
    await autoMarkTracks(client, ['103'])
    expect(autoMarkOf('103')).toEqual(proposed(bar(64)))
  })

  // A ✕ is the DJ's answer for that track: proposing it again in a batch would ask twice.
  it('leaves out a break removed with its ✕ on that track', async () => {
    const { client } = setup({
      refusals: [{ track: refusalTrackOf('103', READ.durationMs), ms: bar(64) }],
    })
    await autoMarkTracks(client, ['103'])
    expect(autoMarkOf('103')).toEqual(proposed(bar(128)))
  })

  // A track without a single CALL is not «already marked», and Auto did find breaks there: with
  // every one of them refused there is nothing true to say, so the track sits in no row.
  it('leaves a track whose every break was removed with its ✕ with nothing to say', async () => {
    const { client } = setup({
      refusals: [bar(64), bar(128)].map((ms) => ({
        track: refusalTrackOf('103', READ.durationMs),
        ms,
      })),
    })
    keepAutoMark('103', { kind: 'proposed', proposals: found(bar(64)) })
    await autoMarkTracks(client, ['103'])
    expect(autoMarkOf('103')).toBeUndefined()
  })

  it('keeps proposing a break removed on another track', async () => {
    const { client } = setup({
      refusals: [{ track: refusalTrackOf('104', READ.durationMs), ms: bar(64) }],
    })
    await autoMarkTracks(client, ['103'])
    expect(autoMarkOf('103')).toEqual(proposed(bar(64), bar(128)))
  })

  it('reads each track’s grid, phrases and detailed wave, as the editor’s button does', async () => {
    const { client } = setup()
    await autoMarkTracks(client, ['103'])
    expect(dropProposals).toHaveBeenCalledWith(
      { grid: GRID, phrases: READ.phrases, words: WORDS },
      null,
    )
  })

  it('says a track has no analysis when rekordbox has no grid or detailed wave for it, or cannot read it', async () => {
    const { client } = setup({
      reads: { '104': { ...READ, contentId: '104', analysed: false }, '106': null },
      words: { '105': null },
    })
    await autoMarkTracks(client, ['104', '105', '106'])
    expect(autoMarkOf('104')).toEqual({ kind: 'unanalysed' })
    expect(autoMarkOf('105')).toEqual({ kind: 'unanalysed' })
    expect(autoMarkOf('106')).toEqual({ kind: 'unanalysed' })
    expect(dropProposals).not.toHaveBeenCalled()
  })

  // Found on the phrases and grid of another master, the breaks would be the other audio's.
  it('says a track has no analysis when its program analysed another audio, detecting nothing', async () => {
    const { client } = setup({
      reads: { '104': { ...READ, contentId: '104', analysisMs: 389_170, fileMs: 411_340 } },
    })
    await autoMarkTracks(client, ['104'])
    expect(autoMarkOf('104')).toEqual({ kind: 'unanalysed' })
    expect(dropProposals).not.toHaveBeenCalled()
  })

  // Music After Death: edited after rekordbox analysed it, its analysis sits 132 ms off the file,
  // and breaks found on that grid would be marked off the music.
  it('says a track has no analysis when it sits a few frames off its file, until the DJ reviews it there', async () => {
    const shifted = { ...READ, contentId: '104', ...SHIFTED }
    const { client } = setup({ reads: { '104': shifted } })
    await autoMarkTracks(client, ['104'])
    expect(autoMarkOf('104')).toEqual({ kind: 'unanalysed' })
    expect(dropProposals).not.toHaveBeenCalled()
    client.setQueryData(gridReviewsQuery.queryKey, reviewedOn('104', shifted))
    await autoMarkTracks(client, ['104'])
    expect(autoMarkOf('104')).toEqual(proposed(bar(64), bar(128)))
  })

  // A file whose header gives no length (a VBR MP3 with no frame count) is rare, and Auto
  // marcar reads no audio that could tell it: refusing it would break a working feature on a
  // bad header to guard a rarer miss.
  it('marks a track whose file length is not known, as on any analysed track', async () => {
    dropProposals.mockReturnValue(found(bar(64)))
    const { client } = setup({
      reads: { '104': { ...READ, contentId: '104', analysisMs: 389_170 } },
    })
    await autoMarkTracks(client, ['104'])
    expect(autoMarkOf('104')).toEqual(proposed(bar(64)))
  })

  it('keeps whether each proposal is sure, so the list and the editor can show the doubtful apart', async () => {
    dropProposals.mockReturnValue([sure(bar(64)), doubt(bar(128))])
    const { client } = setup()
    await autoMarkTracks(client, ['103'])
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: [sure(bar(64)), doubt(bar(128))],
      grid: FOUND_ON,
    })
  })

  it('detects with what Surco learned of the DJ’s marking once there is something learned', async () => {
    const taste = { trees: [[[0.5]]], picking: { threshold: 0, spacingBars: 16, maxDrops: 2 } }
    const { client } = setup({ profile: { taste } as unknown as CueProfile })
    await autoMarkTracks(client, ['103'])
    expect(dropProposals.mock.calls[0][1]).toEqual(taste)
  })

  it('says so when the detector finds nothing', async () => {
    dropProposals.mockReturnValue(found())
    const { client } = setup()
    await autoMarkTracks(client, ['103'])
    expect(autoMarkOf('103')).toEqual({ kind: 'none' })
  })

  it('leaves out breaks that already have a CALL in their bar, and says the track is marked when none is left', async () => {
    const call = (ms: number) => ({ id: `c${ms}`, ms, kind: 0, color: null })
    const { client } = setup({
      reads: {
        '103': { ...READ, cues: [call(bar(64))] },
        '104': { ...READ, contentId: '104', cues: [call(bar(64)), call(bar(128) + 500)] },
      },
    })
    await autoMarkTracks(client, ['103', '104'])
    expect(autoMarkOf('103')).toEqual(proposed(bar(128)))
    expect(autoMarkOf('104')).toEqual({ kind: 'marked' })
  })

  it('counts the CALLs of an unsaved draft and of a save waiting for rekordbox, what the editor would show', async () => {
    const fresh: QueuedCues = {
      wanted: [{ ms: bar(128), kind: 0, color: null }],
      fingerprint: 'f0',
    }
    keepDraft(
      '103',
      cueDraftKey('103', 'f0', null),
      startDraft([{ ms: bar(64), kind: 0, color: null }], 'mine'),
      { path: '/m/g.wav', label: 'Gowan', fingerprint: 'f0' },
    )
    const { client } = setup({ queued: { '104': fresh } })
    await autoMarkTracks(client, ['103', '104'])
    expect(autoMarkOf('103')).toEqual(proposed(bar(128)))
    expect(autoMarkOf('104')).toEqual(proposed(bar(64)))
  })

  it('lets the window breathe between tracks even when everything is already read, so a long playlist never freezes it', async () => {
    const order: string[] = []
    dropProposals.mockImplementation(() => {
      order.push('detect')
      return []
    })
    const { client } = setup()
    for (const id of ['103', '104']) {
      client.setQueryData(['rekordbox-track-cues', id], { ...READ, contentId: id })
      client.setQueryData(['rekordbox-cue-wave-detail', id], WORDS)
      client.setQueryData(['rekordbox-queued-cues', id], null)
    }
    const running = autoMarkTracks(client, ['103', '104'])
    setTimeout(() => order.push('ui'), 0)
    await running
    expect(order).toEqual(['detect', 'ui', 'detect'])
  })
})

describe('accepting Auto marcar over several tracks', () => {
  const flows = normalizeCueFlows(undefined)
  const settings = (flowId: string) => ({
    cueFlows: flows,
    activeCueFlow: flowId,
    cueQuantize: 'beat' as const,
    cueLettersByTime: false,
  })
  const target = (contentId: string) => ({
    contentId,
    path: `/m/${contentId}.wav`,
    label: contentId,
  })
  const editorAccept = (flowId: string, drops: number[]) =>
    wantedOfDraft(
      reduceDraft(
        startDraft([], flowId),
        { type: 'batch', actions: drops.map((ms) => ({ type: 'mark-drop' as const, ms })) },
        {
          beats: GRID.map((b) => b.ms),
          snapTo: quantizePoints(GRID, 'beat'),
          strong: READ.strong,
          phrases: READ.phrases,
          flows,
          lettersByTime: false,
        },
      ).cues,
    )

  // The whole point of accepting from the list: thirteen tracks marked with one click instead
  // of opening each. What each track gets must be exactly what accepting its proposals in the
  // editor would give it, with the flow the DJ picked, and it stays a draft to save later.
  it('leaves every proposed track the cues the editor would place with the chosen flow, unsaved', async () => {
    dropProposals.mockReturnValueOnce(found(bar(64))).mockReturnValueOnce(found(bar(32), bar(96)))
    const { api, client } = setup()
    await autoMarkTracks(client, ['103', '104'])

    const accepted = await acceptAutoMarks(
      client,
      [target('103'), target('104')],
      settings(MIX_IN.id),
    )

    expect(accepted).toHaveLength(2)
    expect([...unsavedCueTracks()]).toEqual(['103', '104'])
    const saved = Object.fromEntries(draftsToSave().map((r) => [r.contentId, r]))
    expect(saved['103'].wanted).toEqual(editorAccept(MIX_IN.id, [bar(64)]))
    expect(saved['104'].wanted).toEqual(editorAccept(MIX_IN.id, [bar(32), bar(96)]))
    expect(saved['103']).toMatchObject({ path: '/m/103.wav', label: '103', fingerprint: 'f0' })
    expect(autoMarkOf('103')).toEqual(proposed(bar(64)))
    expect(accepted[0].mark).toEqual({ kind: 'marked' })
    expect(api.cues.save).not.toHaveBeenCalled()
  })

  // Same rule as the editor: a first kick the file cut off counts as the first beat, so the
  // cue 16 bars before a drop on bar 17 lands on it from the list too, not one beat later.
  it('counts the bars from a first kick the file cut off, as the editor does', async () => {
    const cut = Array.from({ length: 900 }, (_, i) => ({
      ms: 397 + i * 403,
      beat: ((i + 1) % 4) + 1,
    }))
    const drop = 64 * 403
    dropProposals.mockReturnValue(found(drop))
    const { client } = setup({ reads: { '103': { ...READ, grid: cut } } })
    await autoMarkTracks(client, ['103'])

    await acceptAutoMarks(client, [target('103')], settings(MIX_IN.id))

    expect(draftsToSave()[0].wanted.map((c) => c.ms)).toContain(0)
  })

  it('places the cues of the flow picked for the batch, not a fixed one', async () => {
    dropProposals.mockReturnValue(found(bar(64)))
    const { client } = setup()
    await autoMarkTracks(client, ['103'])

    await acceptAutoMarks(client, [target('103')], settings(MIX_IN_32.id))

    expect(draftsToSave()[0].wanted).toEqual(editorAccept(MIX_IN_32.id, [bar(64)]))
    expect(editorAccept(MIX_IN_32.id, [bar(64)])).not.toEqual(editorAccept(MIX_IN.id, [bar(64)]))
  })

  // On a track Surco analysed itself the beats are measured but its 1 is a guess, so a cue on
  // the second beat of a bar must stay there and not jump to a bar line Surco made up.
  it('keeps a cue on the beat it falls on for a track Surco analysed, even with cues set to snap to bars', async () => {
    const offBar = bar(64) + 500
    dropProposals.mockReturnValue(found(offBar))
    const { client } = setup({ reads: { '103': { ...READ, ownAnalysed: true } } })
    await autoMarkTracks(client, ['103', '104'])

    await acceptAutoMarks(client, [target('103'), target('104')], {
      ...settings(MIX_IN.id),
      cueQuantize: 'bar',
    })

    const saved = Object.fromEntries(draftsToSave().map((r) => [r.contentId, r]))
    expect(saved['103'].wanted.map((c) => c.ms)).toContain(offBar)
    expect(saved['104'].wanted.map((c) => c.ms)).not.toContain(offBar)
    expect(saved['104'].wanted.map((c) => c.ms)).toContain(bar(64))
  })

  describe('marking a new track in the main process', () => {
    const newTrack = (read: TrackCues, flowId: string) => ({
      read,
      input: { grid: read.grid, phrases: read.phrases, words: WORDS },
      taste: null,
      flowId,
      flows,
      quantize: 'beat' as const,
      lettersByTime: false,
      slots: ALL_SLOTS,
    })
    const batchAccept = async (read: TrackCues, flowId: string) => {
      const { client } = setup({ reads: { '103': read } })
      await autoMarkTracks(client, ['103'])
      await acceptAutoMarks(client, [target('103')], settings(flowId))
      return draftsToSave()[0]?.wanted ?? null
    }

    it('marks like the editor accept, so a new track gets what pressing Accept would give it', async () => {
      dropProposals.mockReturnValue([sure(bar(64)), doubt(bar(128))])
      const loop = { id: 'l', ms: 4000, kind: 1, color: null, loop: true }
      const read = { ...READ, cues: [loop] }
      const batch = await batchAccept(read, MIX_IN.id)
      expect(batch).not.toBeNull()
      expect(autoMarkNew(newTrack(read, MIX_IN.id))).toEqual(batch)
    })

    it('leaves a break that already has a call in its bar without the flow, as the batch accept does', async () => {
      dropProposals.mockReturnValue(found(bar(64), bar(128)))
      const call = { id: 'c', ms: bar(64) + 500, kind: 0, color: null }
      const read = { ...READ, cues: [call] }
      const batch = await batchAccept(read, MIX_IN.id)
      const marked = autoMarkNew(newTrack(read, MIX_IN.id))
      expect(marked).toEqual(batch)
      const without = autoMarkNew(newTrack({ ...READ, cues: [] }, MIX_IN.id))
      expect(marked?.length).toBeLessThan(without?.length ?? 0)
    })
  })

  it('accepts only the sure proposals when asked, leaving the doubtful ones to check by hand', async () => {
    dropProposals.mockReturnValueOnce([sure(bar(64)), doubt(bar(128))])
    dropProposals.mockReturnValueOnce([doubt(bar(32))])
    const { client } = setup()
    await autoMarkTracks(client, ['103', '104'])

    const accepted = await acceptAutoMarks(
      client,
      [target('103'), target('104')],
      settings(MIX_IN.id),
      { onlySure: true },
    )

    expect(accepted).toHaveLength(1)
    expect(draftsToSave().map((r) => r.contentId)).toEqual(['103'])
    expect(draftsToSave()[0].wanted).toEqual(editorAccept(MIX_IN.id, [bar(64)]))
    expect(accepted[0].mark).toEqual({
      kind: 'proposed',
      proposals: [doubt(bar(128))],
      grid: FOUND_ON,
    })
    expect(autoMarkOf('104')).toEqual({
      kind: 'proposed',
      proposals: [doubt(bar(32))],
      grid: FOUND_ON,
    })
  })

  // The breaks are found on the program's grid. A grid save still waiting moves the beats, and
  // the cues go on the waiting grid: snapped there without moving the break with its beat, a
  // break could land a beat off.
  it('moves the proposals onto a grid still waiting in the queue before placing them', async () => {
    dropProposals.mockReturnValue(found(bar(64)))
    const waiting: QueuedCues = {
      wanted: [],
      fingerprint: 'f0',
      grid: { bpm: 120, anchorMs: 300 },
      gridFingerprint: 'g0',
    }
    const { client } = setup({ queued: { '103': waiting } })
    await autoMarkTracks(client, ['103'])
    await acceptAutoMarks(client, [target('103')], settings(MIX_IN.id))
    const calls = draftsToSave()[0].wanted.filter((c) => c.kind === 0)
    expect(calls.map((c) => c.ms)).toContain(bar(64) + 300)
  })

  // Proposed before Surco had decoded the file; known now to sit on another audio's timeline.
  it('places nothing for a track whose program analysed another audio, whatever was proposed', async () => {
    const reads: Record<string, TrackCues> = { '104': { ...READ, contentId: '104' } }
    const { client } = setup({ reads })
    await autoMarkTracks(client, ['104'])
    reads['104'] = { ...reads['104'], analysisMs: 389_170, fileMs: 411_340 }
    await client.invalidateQueries()

    expect(await acceptAutoMarks(client, [target('104')], settings(MIX_IN.id))).toHaveLength(0)
    expect([...unsavedCueTracks()]).toEqual([])
  })

  it('places nothing for a track known since to sit a few frames off its file', async () => {
    const reads: Record<string, TrackCues> = { '104': { ...READ, contentId: '104' } }
    const { client } = setup({ reads })
    await autoMarkTracks(client, ['104'])
    reads['104'] = { ...reads['104'], ...SHIFTED }
    await client.invalidateQueries()

    expect(await acceptAutoMarks(client, [target('104')], settings(MIX_IN.id))).toHaveLength(0)
    expect([...unsavedCueTracks()]).toEqual([])
  })

  it('places the proposals of a track whose file length is not known', async () => {
    dropProposals.mockReturnValue(found(bar(64)))
    const { client } = setup({
      reads: { '104': { ...READ, contentId: '104', analysisMs: 389_170 } },
    })
    await autoMarkTracks(client, ['104'])

    expect(await acceptAutoMarks(client, [target('104')], settings(MIX_IN.id))).toHaveLength(1)
    expect([...unsavedCueTracks()]).toEqual(['104'])
  })

  it('leaves alone the tracks with nothing proposed', async () => {
    const call = (ms: number) => ({ id: `c${ms}`, ms, kind: 0, color: null })
    const { client } = setup({
      reads: { '104': { ...READ, contentId: '104', cues: [call(bar(64)), call(bar(128))] } },
    })
    await autoMarkTracks(client, ['104'])

    expect(await acceptAutoMarks(client, [target('104')], settings(MIX_IN.id))).toEqual([])
    expect([...unsavedCueTracks()]).toEqual([])
    expect(autoMarkOf('104')).toEqual({ kind: 'marked' })
  })
})

describe('Auto marcar over several Engine DJ tracks', () => {
  const ENGINE_GRID = GRID.map((b) => ({ ms: b.ms + 30, beat: ((b.beat + 1) % 4) + 1 }))
  const engineRead = (id: string): TrackCues => ({
    ...READ,
    contentId: id,
    grid: ENGINE_GRID,
    phrases: [],
  })
  const REKORDBOX_INPUT: DropInput = { grid: GRID, phrases: READ.phrases, words: WORDS }

  it('detects on the structure main gives for the Engine track, not on a rekordbox wave it does not have', async () => {
    const { client, api } = setup({
      reads: { 'engine:4': engineRead('engine:4') },
      dropInputs: { 'engine:4': REKORDBOX_INPUT },
    })
    await autoMarkTracks(client, ['engine:4'])
    expect(dropProposals).toHaveBeenCalledWith(REKORDBOX_INPUT, null)
    expect(api.cues.waveDetail).not.toHaveBeenCalled()
  })

  it('moves each proposal onto the nearest Engine beat, where the cue will be saved, even when Engine counts its bars from another beat', async () => {
    const { client } = setup({
      reads: { 'engine:4': engineRead('engine:4') },
      dropInputs: { 'engine:4': REKORDBOX_INPUT },
    })
    await autoMarkTracks(client, ['engine:4'])
    expect(autoMarkOf('engine:4')).toEqual({
      ...proposed(bar(64) + 30, bar(128) + 30),
      grid: editableGridOf(ENGINE_GRID),
    })
  })

  it('says an Engine track has no analysis when there is nothing to detect on', async () => {
    const { client } = setup({ reads: { 'engine:4': engineRead('engine:4') } })
    await autoMarkTracks(client, ['engine:4'])
    expect(autoMarkOf('engine:4')).toEqual({ kind: 'unanalysed' })
    expect(dropProposals).not.toHaveBeenCalled()
  })
})

describe('Auto marcar over a Traktor track', () => {
  it('detects on what main reads from the audio, since Traktor keeps no phrases', async () => {
    const input: DropInput = { grid: GRID, phrases: [], words: WORDS }
    const { client, api } = setup({
      reads: {
        'traktor:HD/:m/:t.wav': { ...READ, contentId: 'traktor:HD/:m/:t.wav', phrases: [] },
      },
      dropInputs: { 'traktor:HD/:m/:t.wav': input },
    })
    await autoMarkTracks(client, ['traktor:HD/:m/:t.wav'])
    expect(dropProposals).toHaveBeenCalledWith(input, null)
    expect(api.cues.waveDetail).not.toHaveBeenCalled()
  })
})

describe('clearing the cues of several tracks', () => {
  const flows = normalizeCueFlows(undefined)
  const settings = {
    cueFlows: flows,
    activeCueFlow: MIX_IN.id,
    cueQuantize: 'beat' as const,
    cueLettersByTime: false,
  }
  const target = (contentId: string) => ({
    contentId,
    path: `/m/${contentId}.wav`,
    label: contentId,
  })
  const hot = (id: string, ms: number, kind: number) => ({ id, ms, kind, color: null })
  const loop = (id: string, ms: number) => ({ ...hot(id, ms, 1), loop: true })
  const withCues = (
    contentId: string,
    cues: TrackCues['cues'],
    extra: Partial<TrackCues> = {},
  ) => ({
    ...READ,
    contentId,
    cues,
    ...extra,
  })

  it('removes hot cues and CALLs and keeps loops, so the DJ starts over without losing loops they set by hand', async () => {
    const { api, client } = setup({
      reads: {
        '103': withCues('103', [
          hot('a', 1000, 1),
          hot('b', 2000, 2),
          hot('c', 3000, 0),
          loop('l', 4000),
        ]),
      },
    })

    const cleared = await clearCueDrafts(client, [target('103')], settings)

    expect(cleared).toEqual({ hot: 2, calls: 1, loops: 1, unsaved: 0, cleared: ['103'] })
    expect(draftsToSave()[0].wanted).toEqual([{ id: 'l', ms: 4000, kind: 1, color: null }])
    expect(draftsToSave()[0]).toMatchObject({ path: '/m/103.wav', label: '103', fingerprint: 'f0' })
    expect(api.cues.save).not.toHaveBeenCalled()
  })

  it('reads every target in one batch and never track by track, so clearing many tracks does not reopen the collection for each', async () => {
    const { api, client } = setup({
      reads: {
        '103': withCues('103', [hot('a', 1000, 1)]),
        '104': withCues('104', [hot('b', 2000, 1)]),
        '105': withCues('105', [hot('c', 3000, 1)]),
      },
    })

    const cleared = await clearCueDrafts(
      client,
      [target('103'), target('104'), target('105')],
      settings,
    )

    expect(cleared.cleared).toEqual(['103', '104', '105'])
    expect(api.cues.liveCues).toHaveBeenCalledTimes(1)
    expect(api.cues.trackCues).not.toHaveBeenCalled()
  })

  it('asks for at most 500 tracks at a time, so one message never carries a whole library', async () => {
    const { api, client } = setup()
    const many = Array.from({ length: 1001 }, (_, i) => target(String(1000 + i)))

    await clearCueDrafts(client, many, settings)

    expect(vi.mocked(api.cues.liveCues).mock.calls.map(([ids]) => ids.length)).toEqual([
      500, 500, 1,
    ])
  })

  it('asks for the queued cues of the whole batch together and not one after another, since each answer waits behind a redraw of the selection', async () => {
    const { api, client } = setup({
      reads: {
        '103': withCues('103', [hot('a', 1000, 1)]),
        '104': withCues('104', [hot('b', 2000, 1)]),
        '105': withCues('105', [hot('c', 3000, 1)]),
      },
    })
    const answers: ((queued: null) => void)[] = []
    vi.mocked(api.cues.queued).mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    )

    const clearing = clearCueDrafts(client, [target('103'), target('104'), target('105')], settings)
    await vi.waitFor(() => expect(answers).toHaveLength(3))
    for (const answer of answers) answer(null)

    expect((await clearing).cleared).toEqual(['103', '104', '105'])
  })

  it('leaves a track with an unsaved draft untouched, so clearing never throws away work in progress', async () => {
    const { client } = setup({ reads: { '103': withCues('103', [hot('a', 1000, 1)]) } })
    const draft = startDraft([{ id: 'a', ms: 1000, kind: 1, color: null }], MIX_IN.id)
    keepDraft(
      '103',
      cueDraftKey('103', 'f0', null),
      draft,
      { path: '/m/103.wav', label: '103', fingerprint: 'f0' },
      null,
    )

    const cleared = await clearCueDrafts(client, [target('103')], settings)

    expect(cleared).toEqual({ hot: 0, calls: 0, loops: 0, unsaved: 1, cleared: [] })
    expect(draftsToSave()[0].wanted).toEqual([{ id: 'a', ms: 1000, kind: 1, color: null }])
  })

  it('notifies the draft listeners once for the whole clear, so thousands of tracks do not repaint the app thousands of times', async () => {
    const { client } = setup({
      reads: {
        '103': withCues('103', [hot('a', 1000, 1)]),
        '104': withCues('104', [hot('b', 1000, 1)]),
        '105': withCues('105', [hot('c', 1000, 1)]),
      },
    })
    const listener = vi.fn<() => void>()
    const stop = subscribeCueDrafts(listener)

    await clearCueDrafts(client, [target('103'), target('104'), target('105')], settings)
    stop()

    expect([...unsavedCueTracks()]).toEqual(['103', '104', '105'])
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('leaves no draft for a track with only loops or no cues, so Save does not count tracks it would not change', async () => {
    const { client } = setup({
      reads: { '103': withCues('103', [loop('l', 4000)]), '104': withCues('104', []) },
    })

    const cleared = await clearCueDrafts(client, [target('103'), target('104')], settings)

    expect(cleared).toMatchObject({ hot: 0, calls: 0, cleared: [] })
    expect([...unsavedCueTracks()]).toEqual([])
  })

  it('clears on top of a queued save that is still pending, so what is waiting to be written is not brought back', async () => {
    const queued = {
      fingerprint: 'f0',
      wanted: [
        { id: 'q1', ms: 1000, kind: 1, color: null },
        { id: 'q2', ms: 2000, kind: 0, color: null },
      ],
    }
    const { client } = setup({
      reads: { '103': withCues('103', [hot('a', 9000, 1)]) },
      queued: { '103': queued },
    })

    const cleared = await clearCueDrafts(client, [target('103')], settings)

    expect(cleared).toMatchObject({ hot: 1, calls: 1, cleared: ['103'] })
    expect(draftsToSave()[0].wanted).toEqual([])
  })

  it('works on a track that is not analysed, because clearing needs no grid', async () => {
    const { client } = setup({
      reads: { '103': withCues('103', [hot('a', 1000, 1)], { analysed: false, grid: [] }) },
    })

    const cleared = await clearCueDrafts(client, [target('103')], settings)

    expect(cleared.cleared).toEqual(['103'])
    expect(draftsToSave()[0].wanted).toEqual([])
  })
})
