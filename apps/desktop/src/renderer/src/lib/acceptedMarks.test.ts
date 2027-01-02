// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { DropInput, DropProposal, DropTaste } from '../../../shared/autoCue'
import { startDraft } from '../../../shared/cueDraft'
import { MIX_IN, normalizeCueFlows } from '../../../shared/cueFlows'
import { HOT_KINDS, type WantedCue } from '../../../shared/cueRules'
import { programOf } from '../../../shared/djProgram'
import { editableGridOf } from '../../../shared/gridEdit'
import { TRAKTOR_CUE_COLOR } from '../../../shared/traktorContent'
import type {
  LibraryTracks,
  QueuedCues,
  SaveCuesRequest,
  TrackCueRow,
  TrackCues,
} from '../../../shared/types'
import { installApi } from '../test/api'
import { turnDown } from '../test/turnDown'
import {
  joinMarksDone,
  keepMarksDone,
  type MarksBefore,
  type MarksDone,
  saveAcceptedMarks,
  undoAcceptedMarks,
  useMarksDone,
} from './acceptedMarks'
import { acceptAutoMarks, autoMarkTracks } from './cueAutoMark'
import {
  autoMarkAnswered,
  autoMarkOf,
  cueDraftKey,
  keepAutoMark,
  keepDraft,
  keptDraft,
  resetCueSession,
  unsavedCueTracks,
} from './cueSession'
import { saveCueDrafts } from './saveCueDrafts'

const dropProposals = vi.hoisted(() =>
  vi.fn<(input: DropInput, taste: DropTaste | null) => DropProposal[]>(),
)
vi.mock('../../../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/autoCue')>()
  return { ...actual, autoCue: { ...actual.autoCue, dropProposals } }
})
vi.mock('./cueTasteEdits', () => ({ recordCueEdits: vi.fn() }))

const found = (...ms: number[]): DropProposal[] =>
  ms.map((m) => ({ ms: m, sure: true, quietBars: 8 }))
const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const FOUND_ON = editableGridOf(GRID)
const bar = (n: number) => n * 2000
const WORDS = new Uint16Array(3000).fill((7 << 13) | (20 << 2))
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
const hot = (id: string, ms: number, kind = 1): TrackCueRow => ({ id, ms, kind, color: null })
const settings = {
  cueFlows: normalizeCueFlows(undefined),
  activeCueFlow: MIX_IN.id,
  cueQuantize: 'beat' as const,
  cueLettersByTime: true,
  cueFlowToRekordbox: true,
  cueFlowToTraktor: true,
  cueFlowToEngine: true,
  cueFlowToSerato: true,
  cueFlowToVirtualdj: true,
}
const target = (contentId: string, path = `/m/${contentId}.wav`) => ({
  contentId,
  path,
  label: contentId,
})

const TRAKTOR_KEPT = 2

// The ids each program gives the cues it holds after a write, as its reader names them. Only
// rekordbox keeps a database id per cue; the rest name a cue by where it sits or by its slot.
function programRows(contentId: string, wanted: WantedCue[], fresh: () => string): TrackCueRow[] {
  const row = (w: WantedCue, id: string): TrackCueRow => ({
    id,
    ms: w.ms,
    kind: w.kind,
    color: w.color,
  })
  const hotOnly = wanted.filter((w) => w.kind !== 0)
  switch (programOf(contentId)) {
    case 'rekordbox':
      return wanted.map((w) => row(w, w.id ?? fresh()))
    // withTraktorCues writes first the elements it keeps as they were, here the grid marker
    // and a cue of the DJ's without a button, and then the wanted cues in order, without CALLs
    // or H. traktorCueRows names each cue by its place in the ENTRY, and Traktor keeps no
    // colour, so every hot cue reads back in its one fixed colour.
    case 'traktor':
      return hotOnly
        .filter((w) => w.kind !== HOT_KINDS[HOT_KINDS.length - 1])
        .map((w, i) => ({ ...row(w, String(i + TRAKTOR_KEPT)), color: TRAKTOR_CUE_COLOR }))
    // engineHotCues and seratoCueRows name a cue by its slot, the slot of its letter.
    case 'engine':
    case 'serato':
      return hotOnly.map((w) => row(w, String(HOT_KINDS.indexOf(w.kind))))
    // virtualdjCueRows names a cue by its num, one above its slot.
    case 'virtualdj':
      return hotOnly.map((w) => row(w, String(HOT_KINDS.indexOf(w.kind) + 1)))
  }
}

afterEach(() => {
  resetCueSession()
  keepMarksDone(null)
})

beforeEach(() => {
  dropProposals.mockReset().mockReturnValue(found(bar(64), bar(128)))
})

// The programs as a save leaves them: a written track reads back with the ids its program
// gives, and a track whose program is open keeps the save waiting in its queue instead. A
// program that refuses a save, such as rekordbox with too many cues, takes it into its queue
// and drops it there only once its apply ends.
function setup({
  reads = {},
  queued = {},
  open = [],
  twins = {},
  refused = [],
  duringSave = () => {},
}: {
  reads?: Record<string, TrackCues>
  queued?: Record<string, QueuedCues>
  open?: string[]
  twins?: Record<string, LibraryTracks>
  refused?: string[]
  duringSave?: (client: QueryClient) => void
} = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const library = new Map(Object.entries(reads))
  const queue = new Map(Object.entries(queued))
  const waiting = new Set(open)
  const refusing = new Set(refused)
  let seq = 0
  let fingerprints = 0
  const readOf = (id: string): TrackCues => library.get(id) ?? { ...READ, contentId: id }
  const write = (id: string, wanted: WantedCue[]) => {
    const rows = programRows(id, wanted, () => `n${++seq}`)
    library.set(id, { ...readOf(id), cues: rows, fingerprint: `w${++fingerprints}` })
  }
  const api = installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => readOf(id)),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(
          ids.map((id) => [id, { cues: readOf(id).cues, fingerprint: readOf(id).fingerprint }]),
        ),
      ),
      queued: vi.fn<Api['cues']['queued']>(async (id) => queue.get(id) ?? null),
      waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => WORDS),
      dropInput: vi.fn<Api['cues']['dropInput']>(async () => ({
        grid: GRID,
        phrases: [],
        words: WORDS,
      })),
      twins: vi.fn<Api['cues']['twins']>(async (file) => twins[file] ?? {}),
      undo: vi.fn<Api['cues']['undo']>(async (id) => {
        queue.delete(id)
      }),
      save: vi.fn<Api['cues']['save']>(async (reqs) => {
        duringSave(client)
        for (const r of reqs)
          if (waiting.has(r.contentId) || refusing.has(r.contentId))
            queue.set(r.contentId, {
              wanted: r.wanted,
              fingerprint: r.fingerprint,
              ...(r.grid && { grid: r.grid, gridFingerprint: r.gridFingerprint }),
            })
          else write(r.contentId, r.wanted)
        return { skipped: [] }
      }),
      settle: vi.fn<Api['cues']['settle']>(async (id) => {
        if (refusing.has(id)) queue.delete(id)
      }),
    },
  })
  const savedOf = (call: number, id: string): SaveCuesRequest | undefined =>
    vi.mocked(api.cues.save).mock.calls[call]?.[0].find((r) => r.contentId === id)
  const applyQueue = (id: string) => {
    const op = queue.get(id)
    if (!op) return
    queue.delete(id)
    waiting.delete(id)
    write(id, op.wanted)
  }
  return { api, client, library, queue, waiting, refusing, savedOf, applyQueue, write }
}

const acceptAndSave = async (
  client: QueryClient,
  ids: string[],
  savable: (contentId: string) => boolean = () => true,
) => {
  await autoMarkTracks(client, ids)
  const accepted = await acceptAutoMarks(
    client,
    ids.map((id) => target(id)),
    settings,
  )
  return { accepted, result: await saveAcceptedMarks(client, accepted, settings, savable) }
}

const beforesOf = (result: Awaited<ReturnType<typeof saveAcceptedMarks>>) =>
  result?.ok ? result.befores : []

describe('saving the marks accepted over a selection', () => {
  it('saves the accepted cues in one write and keeps what each track had, so undo can put it back', async () => {
    const { api, client } = setup({ reads: { '103': { ...READ, cues: [hot('a', bar(8))] } } })
    const { accepted, result } = await acceptAndSave(client, ['103', '104'])
    expect(api.cues.save).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ ok: true, pending: 0, programs: ['rekordbox'] })
    expect(result?.ok && result.saved.map((a) => a.contentId)).toEqual(['103', '104'])
    expect(accepted[0].before?.cues).toEqual([{ id: 'a', ms: bar(8), kind: 1, color: null }])
    expect([...unsavedCueTracks()]).toEqual([])
  })

  // Accept only adds to a draft the DJ already had going; saving it would write their own
  // unfinished changes behind their back.
  it("leaves a track that already had changes waiting as a pending draft, since those changes are the DJ's to save", async () => {
    keepDraft(
      '103',
      cueDraftKey('103', 'f0', null),
      startDraft([{ ms: bar(16), kind: 0, color: null }], MIX_IN.id),
      { path: '/m/103.wav', label: '103', fingerprint: 'f0' },
    )
    const { client, savedOf } = setup()
    const { accepted, result } = await acceptAndSave(client, ['103', '104'])
    expect(accepted.find((a) => a.contentId === '103')?.before).toBeNull()
    expect(result).toMatchObject({ ok: true, pending: 1 })
    expect(result?.ok && result.saved.map((a) => a.contentId)).toEqual(['104'])
    expect(savedOf(0, '103')).toBeUndefined()
    expect([...unsavedCueTracks()]).toEqual(['103'])
  })

  it('holds back a track its program cannot take now and counts it pending', async () => {
    const { client, savedOf } = setup()
    const { result } = await acceptAndSave(client, ['103', '104'], (id) => id !== '104')
    expect(result).toMatchObject({ ok: true, pending: 1 })
    expect(savedOf(0, '103')).toBeDefined()
    expect(savedOf(0, '104')).toBeUndefined()
    expect([...unsavedCueTracks()]).toEqual(['104'])
  })

  it('says the save failed and keeps the accepted cues as drafts when the program refuses it', async () => {
    const { api, client } = setup()
    vi.mocked(api.cues.save).mockRejectedValueOnce(new Error('locked'))
    const { result } = await acceptAndSave(client, ['103'])
    expect(result).toEqual({ ok: false, program: 'rekordbox' })
    expect([...unsavedCueTracks()]).toEqual(['103'])
  })

  // «Ya marcada» says the track has a CALL on every break. Cues only in a draft are not there
  // yet: the track keeps its proposals until the program has them.
  it('marks a track only once the program has its cues, so a refused save leaves the proposals', async () => {
    const { api, client } = setup()
    vi.mocked(api.cues.save).mockRejectedValueOnce(new Error('locked'))
    await acceptAndSave(client, ['103'])
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: found(bar(64), bar(128)),
      grid: FOUND_ON,
    })
  })

  it('saves on a retry the draft a refused accept left, and undo still puts back what the track had', async () => {
    const { api, client, savedOf } = setup({
      reads: { '103': { ...READ, cues: [hot('a', bar(8))] } },
    })
    vi.mocked(api.cues.save).mockRejectedValueOnce(new Error('locked'))
    await acceptAndSave(client, ['103'])
    const accepted = await acceptAutoMarks(client, [target('103')], settings)
    expect(accepted[0].cues).toBe(2)
    const result = await saveAcceptedMarks(client, accepted, settings, () => true)
    expect(result).toMatchObject({ ok: true, pending: 0 })
    expect(autoMarkOf('103')).toEqual({ kind: 'marked' })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toMatchObject({ ok: true, skipped: 0 })
    expect(savedOf(2, '103')?.wanted).toEqual([{ id: 'a', ms: bar(8), kind: 1, color: null }])
  })

  // cues.save resolves once the program has the save, before it applies it: only what the
  // program holds, or still has waiting, once it is done tells whether the accept entered.
  it('marks only the tracks whose save the program took, and keeps a refused one proposed and pending', async () => {
    const { client } = setup({ refused: ['104'] })
    const { result } = await acceptAndSave(client, ['103', '104'])
    expect(result).toMatchObject({ ok: true, pending: 1, refused: 'rekordbox' })
    expect(result?.ok && result.saved.map((a) => a.contentId)).toEqual(['103'])
    expect(result?.ok && result.done.mine.map((r) => r.contentId)).toEqual(['103'])
    expect(beforesOf(result).map((b) => b.contentId)).toEqual(['103'])
    expect(autoMarkOf('103')).toEqual({ kind: 'marked' })
    expect(autoMarkOf('104')).toEqual({
      kind: 'proposed',
      proposals: found(bar(64), bar(128)),
      grid: FOUND_ON,
    })
    expect([...unsavedCueTracks()]).toEqual(['104'])
  })

  it('says the save failed and keeps the drafts when the program refuses every accepted track', async () => {
    const { client } = setup({ refused: ['103'] })
    const { result } = await acceptAndSave(client, ['103'])
    expect(result).toEqual({ ok: false, program: 'rekordbox' })
    expect([...unsavedCueTracks()]).toEqual(['103'])
    expect(autoMarkOf('103')).toMatchObject({ kind: 'proposed' })
  })

  // Nothing on the track tells it, as with its volume gone: told as saved, the accepted cues would
  // be in no place at all.
  it('says the save failed and keeps the drafts when the program turned it down and the track cannot be read', async () => {
    const { api, client } = setup({ refused: ['103'] })
    vi.mocked(api.cues.settle).mockImplementation(async () => {
      api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async () => null)
      api.cues.queued = vi.fn<Api['cues']['queued']>(async () => null)
      turnDown('103')
    })
    const { result } = await acceptAndSave(client, ['103'])
    expect(result).toEqual({ ok: false, program: 'rekordbox' })
    expect([...unsavedCueTracks()]).toEqual(['103'])
    expect(autoMarkOf('103')).toMatchObject({ kind: 'proposed' })
  })

  it('keeps the way back of a twin its own program wrote when the track was refused', async () => {
    const TWIN = 'traktor:M/:m/:103.wav'
    const { client, library } = setup({
      twins: { '/m/103.wav': { traktor: TWIN } },
      reads: { [TWIN]: { ...READ, contentId: TWIN, cues: [hot('1', bar(8))] } },
      refused: ['103'],
    })
    const { result } = await acceptAndSave(client, ['103'])
    expect(result).toMatchObject({ ok: true, saved: [], pending: 1, programs: ['traktor'] })
    expect(result?.ok && result.refused).toBe('rekordbox')
    expect(beforesOf(result).map((b) => b.contentId)).toEqual([TWIN])
    await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(library.get(TWIN)?.cues.map((c) => c.ms)).toEqual([bar(8)])
  })

  // Accepted over the DJ's own changes, the cues wait for Guardar. Once saved, still listing the
  // track as proposed offered to accept what the program already had.
  it('marks a track whose accepted cues went on a draft of the DJ once that draft is saved', async () => {
    const { client } = setup()
    await autoMarkTracks(client, ['103'])
    keepDraft(
      '103',
      cueDraftKey('103', 'f0', null),
      startDraft([{ ms: bar(8), kind: 1, color: null }], MIX_IN.id),
      { path: '/m/103.wav', label: '103', fingerprint: 'f0' },
    )
    const accepted = await acceptAutoMarks(client, [target('103')], settings)
    expect(await saveAcceptedMarks(client, accepted, settings, () => true)).toBeNull()
    expect(autoMarkOf('103')).toMatchObject({ kind: 'proposed' })
    await saveCueDrafts(
      client,
      settings,
      () => true,
      () => true,
    )
    await vi.waitFor(() => expect(autoMarkOf('103')).toEqual({ kind: 'marked' }))
  })

  it('leaves the answer the DJ gave while the program was still taking the save', async () => {
    const { client, api } = setup()
    await autoMarkTracks(client, ['103'])
    keepDraft(
      '103',
      cueDraftKey('103', 'f0', null),
      startDraft([{ ms: bar(8), kind: 1, color: null }], MIX_IN.id),
      { path: '/m/103.wav', label: '103', fingerprint: 'f0' },
    )
    const accepted = await acceptAutoMarks(client, [target('103')], settings)
    await saveAcceptedMarks(client, accepted, settings, () => true)
    let settle = (): void => {}
    vi.mocked(api.cues.settle).mockReturnValue(new Promise<void>((r) => (settle = r)))
    await saveCueDrafts(
      client,
      settings,
      () => true,
      () => true,
    )
    keepAutoMark('103', { kind: 'discarded' })
    settle()
    await new Promise((r) => setTimeout(r, 20))
    expect(autoMarkOf('103')).toEqual({ kind: 'discarded' })
  })

  it('keeps the proposals of a track whose program refuses the draft again on Guardar', async () => {
    const { client, api } = setup({ refused: ['103'] })
    await acceptAndSave(client, ['103'])
    vi.mocked(api.cues.settle).mockClear()
    await saveCueDrafts(
      client,
      settings,
      () => true,
      () => true,
    )
    await vi.waitFor(() => expect(api.cues.settle).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(autoMarkOf('103')).toMatchObject({ kind: 'proposed' })
  })

  it('finds the breaks of a track the program analysed after it was told as not analysed', async () => {
    const { client, library } = setup({ reads: { '103': { ...READ, analysed: false } } })
    await autoMarkTracks(client, ['103'])
    expect(autoMarkOf('103')).toEqual({ kind: 'unanalysed' })
    library.set('103', READ)
    await autoMarkTracks(client, ['103'])
    expect(autoMarkOf('103')).toMatchObject({ kind: 'proposed' })
  })

  it("saves on a retry the drafts a save the program refused left, with that accept's way back", async () => {
    const { client, refusing, savedOf } = setup({
      reads: { '103': { ...READ, cues: [hot('a', bar(8))] } },
      refused: ['103'],
    })
    await acceptAndSave(client, ['103'])
    refusing.clear()
    const accepted = await acceptAutoMarks(client, [target('103')], settings)
    expect(accepted[0].cues).toBe(2)
    const result = await saveAcceptedMarks(client, accepted, settings, () => true)
    expect(result).toMatchObject({ ok: true, pending: 0 })
    expect(autoMarkOf('103')).toEqual({ kind: 'marked' })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toMatchObject({ ok: true, skipped: 0 })
    expect(savedOf(2, '103')?.wanted).toEqual([{ id: 'a', ms: bar(8), kind: 1, color: null }])
  })

  it('counts as saved a track whose save still waits for its open program once it settled', async () => {
    const { api, client } = setup({ open: ['103'] })
    const { result } = await acceptAndSave(client, ['103'])
    expect(api.cues.settle).toHaveBeenCalledWith('103')
    expect(result).toMatchObject({ ok: true, pending: 0 })
    expect(autoMarkOf('103')).toEqual({ kind: 'marked' })
  })

  it('marks the saved tracks and leaves the proposals on one held back for its program', async () => {
    const { client } = setup()
    await acceptAndSave(client, ['103', '104'], (id) => id !== '104')
    expect(autoMarkOf('103')).toEqual({ kind: 'marked' })
    expect(autoMarkOf('104')).toEqual({
      kind: 'proposed',
      proposals: found(bar(64), bar(128)),
      grid: FOUND_ON,
    })
  })

  // rekordbox shows only the first ten CALLs: a proposal with no room for its CALL is not a cue
  // saved, and stays waiting as it does in the editor.
  it('counts only the cues it could place and leaves waiting the proposal the track had no room for', async () => {
    const loops = Array.from({ length: 9 }, (_, i) => ({
      ...hot(`l${i}`, bar(150 + i * 4), 0),
      loop: true,
    }))
    const { client } = setup({ reads: { '103': { ...READ, cues: loops } } })
    const { accepted, result } = await acceptAndSave(client, ['103'])
    expect(accepted[0].cues).toBe(1)
    expect(result).toMatchObject({ ok: true })
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: found(bar(128)),
      grid: FOUND_ON,
    })
  })

  // Accept cannot build on a draft left on an older version of the track, and replacing it
  // would lose the DJ's unsaved work: the track is left as it was, proposals included.
  it('leaves untouched and pending a track with a draft of the DJ that accept could not build on', async () => {
    const theirs = startDraft([{ ms: bar(16), kind: 0, color: null }], MIX_IN.id)
    keepDraft('103', cueDraftKey('103', 'old', null), theirs, {
      path: '/m/103.wav',
      label: '103',
      fingerprint: 'old',
    })
    const { client, savedOf } = setup()
    await autoMarkTracks(client, ['103', '104'])
    const accepted = await acceptAutoMarks(client, [target('103'), target('104')], settings)
    expect(accepted.find((a) => a.contentId === '103')).toMatchObject({ cues: 0, before: null })
    expect(keptDraft('103', cueDraftKey('103', 'old', null))).toBe(theirs)
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: found(bar(64), bar(128)),
      grid: FOUND_ON,
    })
    expect(autoMarkAnswered('103')).toBe(false)
    const result = await saveAcceptedMarks(client, accepted, settings, () => true)
    expect(result).toMatchObject({ ok: true, pending: 1 })
    expect(savedOf(0, '103')).toBeUndefined()
  })

  // The line names the program that did not take the cues, such as a Traktor not confirmed.
  it('names the program it could not save to when none of the tracks can be saved now', async () => {
    const { api, client } = setup()
    const { result } = await acceptAndSave(client, ['traktor:M/:m/:a.wav'], () => false)
    expect(result).toEqual({ ok: false, program: 'traktor' })
    expect(api.cues.save).not.toHaveBeenCalled()
  })

  it('leaves pending a track the DJ edited while its save ran, and undo leaves it alone', async () => {
    const { client } = setup({
      duringSave: () =>
        keepDraft('103', 'theirs', startDraft([], MIX_IN.id), {
          path: '/m/103.wav',
          label: '103',
          fingerprint: 'f0',
        }),
    })
    const { result } = await acceptAndSave(client, ['103', '104'])
    expect(result).toMatchObject({ ok: true, pending: 1 })
    expect(result?.ok && result.saved.map((a) => a.contentId)).toEqual(['104'])
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone.tracks).toEqual([
      { contentId: '103', outcome: 'changed' },
      { contentId: '104', outcome: 'back' },
    ])
  })

  // Their edit is newer than the accepted cues: a refusal must not put ours back over it.
  it('keeps the draft the DJ edited while a save the program then refused ran', async () => {
    const theirs = startDraft([], MIX_IN.id)
    const { client } = setup({
      refused: ['103'],
      duringSave: () =>
        keepDraft('103', 'theirs', theirs, { path: '/m/103.wav', label: '103', fingerprint: 'f0' }),
    })
    await acceptAndSave(client, ['103'])
    expect(keptDraft('103', 'theirs')).toBe(theirs)
  })

  it('has nothing to save when the DJ changed every accepted draft since', async () => {
    const { client } = setup()
    await autoMarkTracks(client, ['103'])
    const accepted = await acceptAutoMarks(client, [target('103')], settings)
    keepDraft('103', cueDraftKey('103', 'f0', null), startDraft([], MIX_IN.id), {
      path: '/m/103.wav',
      label: '103',
      fingerprint: 'f0',
    })
    expect(await saveAcceptedMarks(client, accepted, settings, () => true)).toBeNull()
  })
})

describe('undoing the marks accepted over a selection', () => {
  it('puts the cues back as they were, saves them and gives the proposals back', async () => {
    const { client, savedOf } = setup({ reads: { '103': { ...READ, cues: [hot('a', bar(8))] } } })
    const { result } = await acceptAndSave(client, ['103'])
    expect(autoMarkOf('103')).toEqual({ kind: 'marked' })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toEqual({
      ok: true,
      skipped: 0,
      tracks: [{ contentId: '103', outcome: 'back' }],
    })
    expect(savedOf(1, '103')?.wanted).toEqual([{ id: 'a', ms: bar(8), kind: 1, color: null }])
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: found(bar(64), bar(128)),
      grid: FOUND_ON,
    })
    expect([...unsavedCueTracks()]).toEqual([])
  })

  // The drop takes out the whole queued save of the track: right when it is only ours.
  it('takes a save still waiting for rekordbox out of the queue instead of writing over it', async () => {
    const { api, client } = setup({ open: ['103'] })
    const { result } = await acceptAndSave(client, ['103'])
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(api.cues.undo).toHaveBeenCalledWith('103')
    expect(api.cues.save).toHaveBeenCalledTimes(1)
    expect(undone).toEqual({
      ok: true,
      skipped: 0,
      tracks: [{ contentId: '103', outcome: 'dropped' }],
    })
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: found(bar(64), bar(128)),
      grid: FOUND_ON,
    })
  })

  // The earlier save and ours both wait while the program is open, and the DJ can still edit
  // the track there: writing the earlier save back over that would lose the edit.
  it('leaves a track the DJ edited in the open program after an accept built on a waiting save', async () => {
    const earlier: QueuedCues = {
      wanted: [{ ms: bar(8), kind: 0, color: null }],
      fingerprint: 'f0',
    }
    const { api, client, library } = setup({ open: ['103'], queued: { '103': earlier } })
    const { result } = await acceptAndSave(client, ['103'])
    library.set('103', { ...READ, cues: [hot('dj', bar(150), 9)], fingerprint: 'dj' })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(api.cues.save).toHaveBeenCalledTimes(1)
    expect(undone).toMatchObject({ skipped: 1, tracks: [{ contentId: '103', outcome: 'changed' }] })
  })

  it('puts back a save that was already waiting before the accept, instead of dropping it', async () => {
    const earlier: QueuedCues = {
      wanted: [{ ms: bar(8), kind: 0, color: null }],
      fingerprint: 'f0',
    }
    const { api, client, savedOf } = setup({ open: ['103'], queued: { '103': earlier } })
    const { accepted, result } = await acceptAndSave(client, ['103'])
    expect(accepted[0].before?.fromQueue).toEqual(earlier)
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(api.cues.undo).not.toHaveBeenCalled()
    expect(savedOf(1, '103')?.wanted).toEqual(earlier.wanted)
    expect(undone).toMatchObject({ ok: true, skipped: 0 })
  })

  // A save the DJ made after ours is theirs: taking the queue out would drop it with ours.
  it('leaves alone a newer save of the DJ waiting in the queue', async () => {
    const { api, client, waiting, queue } = setup()
    const { result } = await acceptAndSave(client, ['103'])
    waiting.add('103')
    queue.set('103', { wanted: [], fingerprint: 'w1' })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(api.cues.undo).not.toHaveBeenCalled()
    expect(api.cues.save).toHaveBeenCalledTimes(1)
    expect(undone).toEqual({
      ok: true,
      skipped: 1,
      tracks: [{ contentId: '103', outcome: 'changed' }],
    })
  })

  // The Rejilla block below, or the editor, saves the grid with the cues it found waiting: that
  // save replaces ours in the queue though its cues are ours, and dropping it loses the grid.
  it('leaves alone a newer waiting save that kept our cues but moved the grid', async () => {
    const { api, client, queue } = setup({ open: ['103'] })
    const { result } = await acceptAndSave(client, ['103'])
    const ours = queue.get('103') as QueuedCues
    queue.set('103', { ...ours, grid: { bpm: 120, anchorMs: 20 }, gridFingerprint: 'g0' })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(api.cues.undo).not.toHaveBeenCalled()
    expect(api.cues.save).toHaveBeenCalledTimes(1)
    expect(undone).toEqual({
      ok: true,
      skipped: 1,
      tracks: [{ contentId: '103', outcome: 'changed' }],
    })
  })

  it('keeps the grid of a save already waiting when accepting on it, and puts it back with it', async () => {
    const earlier: QueuedCues = {
      wanted: [{ ms: bar(8), kind: 0, color: null }],
      fingerprint: 'f0',
      grid: { bpm: 120, anchorMs: 20 },
      gridFingerprint: 'g0',
    }
    const { client, savedOf } = setup({ open: ['103'], queued: { '103': earlier } })
    const { result } = await acceptAndSave(client, ['103'])
    expect(savedOf(0, '103')).toMatchObject({ grid: earlier.grid, gridFingerprint: 'g0' })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toMatchObject({ ok: true, skipped: 0 })
    expect(savedOf(1, '103')).toMatchObject({
      wanted: earlier.wanted,
      grid: earlier.grid,
      gridFingerprint: 'g0',
    })
  })

  it('puts back an earlier waiting save once rekordbox wrote it, telling a CALL from a hot cue on the same spot', async () => {
    const earlier: QueuedCues = {
      wanted: [
        { ms: bar(8), kind: 1, color: null },
        { ms: bar(8), kind: 0, color: null },
      ],
      fingerprint: 'f0',
    }
    const { client, library, savedOf, applyQueue } = setup({
      open: ['103'],
      queued: { '103': earlier },
    })
    const { result } = await acceptAndSave(client, ['103'])
    applyQueue('103')
    // rekordbox reads a track's cues in no set order, so the CALL may come before its hot cue.
    const now = library.get('103') as TrackCues
    library.set('103', { ...now, cues: [...now.cues].reverse() })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toMatchObject({ ok: true, skipped: 0 })
    const back = savedOf(1, '103')?.wanted ?? []
    const written = savedOf(0, '103')?.wanted ?? []
    const idOf = (kind: number) => {
      const at = written.findIndex((w) => w.ms === bar(8) && w.kind === kind)
      return `n${at + 1}`
    }
    expect(back).toEqual([
      { id: idOf(1), ms: bar(8), kind: 1, color: null },
      { id: idOf(0), ms: bar(8), kind: 0, color: null },
    ])
  })

  it('skips a track whose cues changed since, so a later edit is never written over', async () => {
    const { client, library, savedOf } = setup({
      reads: { '103': { ...READ, cues: [hot('a', bar(8))] } },
    })
    const { result } = await acceptAndSave(client, ['103', '104'])
    const now = library.get('103') as TrackCues
    library.set('103', { ...now, cues: now.cues.filter((c) => c.id !== 'a'), fingerprint: 'dj' })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toEqual({
      ok: true,
      skipped: 1,
      tracks: [
        { contentId: '103', outcome: 'changed' },
        { contentId: '104', outcome: 'back' },
      ],
    })
    expect(savedOf(1, '103')).toBeUndefined()
    expect(savedOf(1, '104')).toBeDefined()
  })

  it('skips a track whose cue the DJ moved in rekordbox since, though it keeps its id', async () => {
    const { client, library } = setup({ reads: { '103': { ...READ, cues: [hot('a', bar(8))] } } })
    const { result } = await acceptAndSave(client, ['103'])
    const now = library.get('103') as TrackCues
    const moved = now.cues.map((c) => (c.id === 'a' ? { ...c, ms: bar(12) } : c))
    library.set('103', { ...now, cues: moved, fingerprint: 'dj' })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toMatchObject({ skipped: 1, tracks: [{ contentId: '103', outcome: 'changed' }] })
  })

  it('keeps the colour the DJ gave since to a cue the track already had, since accept never touched it', async () => {
    const { client, library, savedOf } = setup({
      reads: { '103': { ...READ, cues: [hot('a', bar(8))] } },
    })
    const { result } = await acceptAndSave(client, ['103'])
    const now = library.get('103') as TrackCues
    const recoloured = now.cues.map((c) => (c.id === 'a' ? { ...c, color: 5 } : c))
    library.set('103', { ...now, cues: recoloured, fingerprint: 'dj' })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toMatchObject({ ok: true, skipped: 0 })
    expect(savedOf(1, '103')?.wanted).toEqual([{ id: 'a', ms: bar(8), kind: 1, color: 5 }])
  })

  // Undo takes back the colour accept gave a cue, but not one the DJ gave it after that.
  it.each([
    ['puts back the colour the accept gave a cue', 3, null],
    ['keeps a colour the DJ gave later to a cue the accept recoloured', 7, 7],
  ])('%s', async (_, now, back) => {
    const { client, savedOf } = setup({
      reads: { '103': { ...READ, cues: [{ ...hot('a', bar(8)), color: now }], fingerprint: 'w' } },
    })
    const before: MarksBefore = {
      contentId: '103',
      path: '/m/103.wav',
      label: '103',
      flowId: MIX_IN.id,
      cues: [{ id: 'a', ms: bar(8), kind: 1, color: null }],
      loopIds: [],
      fromQueue: null,
      mark: null,
      wrote: { wanted: [{ id: 'a', ms: bar(8), kind: 1, color: 3 }], fingerprint: 'f0' },
    }
    const undone = await undoAcceptedMarks(client, [before], settings, () => true)
    expect(undone).toMatchObject({ ok: true, skipped: 0 })
    expect(savedOf(0, '103')?.wanted).toEqual([{ id: 'a', ms: bar(8), kind: 1, color: back }])
  })

  // A nudge too small to tell the cue from another is still the DJ's fine work in the program.
  it("keeps where the DJ nudged one of the track's cues in the program since the accept", async () => {
    const nudged = bar(8) + 20
    const { client, savedOf } = setup({
      reads: { '103': { ...READ, cues: [{ ...hot('a', nudged), color: 3 }], fingerprint: 'w' } },
    })
    const before: MarksBefore = {
      contentId: '103',
      path: '/m/103.wav',
      label: '103',
      flowId: MIX_IN.id,
      cues: [{ id: 'a', ms: bar(8), kind: 1, color: null }],
      loopIds: [],
      fromQueue: null,
      mark: null,
      wrote: { wanted: [{ id: 'a', ms: bar(8), kind: 1, color: 3 }], fingerprint: 'f0' },
    }
    const undone = await undoAcceptedMarks(client, [before], settings, () => true)
    expect(undone).toMatchObject({ ok: true, skipped: 0 })
    expect(savedOf(0, '103')?.wanted).toEqual([{ id: 'a', ms: nudged, kind: 1, color: null }])
  })

  it('skips a track the DJ added a cue to since, so undo does not delete it', async () => {
    const { client, library } = setup({ reads: { '103': { ...READ, cues: [hot('a', bar(8))] } } })
    const { result } = await acceptAndSave(client, ['103'])
    const now = library.get('103') as TrackCues
    library.set('103', { ...now, cues: [...now.cues, hot('dj', bar(150), 9)], fingerprint: 'dj' })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toMatchObject({ skipped: 1, tracks: [{ contentId: '103', outcome: 'changed' }] })
  })

  // We wrote a CALL there, not a hot cue: one of another kind on that spot is the DJ's.
  it('skips a track the DJ added a cue to on a spot where we wrote one of another kind', async () => {
    const { client, library, savedOf } = setup()
    const { result } = await acceptAndSave(client, ['103'])
    const call = savedOf(0, '103')?.wanted.find((w) => w.kind === 0)
    expect(call).toBeDefined()
    const now = library.get('103') as TrackCues
    library.set('103', {
      ...now,
      cues: [...now.cues, hot('dj', call?.ms ?? 0, 9)],
      fingerprint: 'dj',
    })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toMatchObject({ skipped: 1, tracks: [{ contentId: '103', outcome: 'changed' }] })
  })

  it('reads the tracks a few at a time, so a large selection neither waits track by track nor floods the program', async () => {
    const { api, client } = setup()
    const { result } = await acceptAndSave(client, ['103', '104'])
    const asked = new Set<string>()
    let all = (): void => {}
    const together = new Promise<void>((r) => (all = r))
    vi.mocked(api.cues.queued).mockImplementation(async (id) => {
      asked.add(id)
      if (asked.size === 2) all()
      await together
      return null
    })
    const undone = await Promise.race([
      undoAcceptedMarks(client, beforesOf(result), settings, () => true),
      new Promise((r) => setTimeout(() => r('waited'), 200)),
    ])
    expect(undone).toMatchObject({ ok: true, skipped: 0 })
  })

  it('never checks more than a few tracks of a large selection at once, on accept or on undo', async () => {
    const { api, client } = setup()
    const ids = Array.from({ length: 30 }, (_, i) => String(200 + i))
    let running = 0
    let most = 0
    const slow =
      <T>(answer: T) =>
      async (): Promise<T> => {
        most = Math.max(most, ++running)
        await new Promise((r) => setTimeout(r, 1))
        running--
        return answer
      }
    vi.mocked(api.cues.settle).mockImplementation(slow(undefined))
    const { result } = await acceptAndSave(client, ids)
    expect(most).toBeGreaterThan(1)
    expect(most).toBeLessThanOrEqual(4)
    most = 0
    // The whole track, wave and grid, is what weighs on the main process.
    const read = vi.mocked(api.cues.trackCues).getMockImplementation() as Api['cues']['trackCues']
    vi.mocked(api.cues.trackCues).mockImplementation(async (id) => {
      await slow(undefined)()
      return read(id)
    })
    await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(most).toBeGreaterThan(1)
    expect(most).toBeLessThanOrEqual(4)
  })

  // rekordbox closed between the read and the drop: the save has gone from the queue into the
  // library, and dropping it there does nothing.
  it('puts back a waiting save the program wrote just before it was dropped, instead of calling it undone', async () => {
    const { api, client, applyQueue, library } = setup({
      reads: { '103': { ...READ, cues: [hot('a', bar(8))] } },
      open: ['103'],
    })
    const { result } = await acceptAndSave(client, ['103'])
    vi.mocked(api.cues.undo).mockImplementationOnce(async (id) => applyQueue(id))
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone.tracks).toEqual([{ contentId: '103', outcome: 'back' }])
    expect(library.get('103')?.cues.map((c) => c.ms)).toEqual([bar(8)])
    expect(autoMarkOf('103')).toMatchObject({ kind: 'proposed' })
  })

  it('skips a track the DJ started editing again, so their draft is not written over', async () => {
    const { api, client } = setup()
    const { result } = await acceptAndSave(client, ['103'])
    keepDraft('103', 'theirs', startDraft([], MIX_IN.id), {
      path: '/m/103.wav',
      label: '103',
      fingerprint: 'w1',
    })
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toMatchObject({ skipped: 1, tracks: [{ contentId: '103', outcome: 'changed' }] })
    expect(api.cues.save).toHaveBeenCalledTimes(1)
  })

  it.each([
    [
      'traktor:M/:m/:a.wav',
      'Traktor names a cue by its place in the entry, after the elements a save keeps',
      // Grid marker, A, the DJ's cue without a button, B.
      ['1', '3'],
    ],
    ['engine:4', 'Engine DJ names a cue by its slot', ['0', '1']],
    ['serato:/m/a.wav', 'Serato names a cue by its slot', ['0', '1']],
    ['virtualdj:/m/a.wav', 'VirtualDJ names a cue by its num', ['1', '2']],
  ])(
    'puts the cues of %s back by where they sit, since %s and a save renumbers them',
    async (contentId, _why, ids) => {
      dropProposals.mockReturnValue(found(bar(40)))
      const had = [hot(ids[0], bar(8), 1), hot(ids[1], bar(40), 2)]
      const { client, library, savedOf } = setup({
        reads: { [contentId]: { ...READ, contentId, cues: had } },
      })
      const { result } = await acceptAndSave(client, [contentId])
      const now = (library.get(contentId) as TrackCues).cues
      const idAt = (ms: number) => now.find((c) => c.ms === ms)?.id
      expect(now.some((c) => c.ms === bar(24))).toBe(true)
      expect(had.some((c) => idAt(c.ms) !== c.id)).toBe(true)
      const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
      expect(undone).toMatchObject({ ok: true, skipped: 0 })
      expect(savedOf(1, contentId)?.wanted).toEqual([
        { id: idAt(bar(8)), ms: bar(8), kind: 1, color: null },
        { id: idAt(bar(40)), ms: bar(40), kind: 2, color: null },
      ])
    },
  )

  it('puts back the twin in another library through the same save, so undo reaches what accept reached', async () => {
    const TWIN = 'traktor:M/:m/:103.wav'
    const twinHad = [hot('1', bar(8))]
    const { client, library, savedOf } = setup({
      twins: { '/m/103.wav': { traktor: TWIN } },
      reads: { [TWIN]: { ...READ, contentId: TWIN, cues: twinHad } },
    })
    const { result } = await acceptAndSave(client, ['103'])
    const twinNow = (library.get(TWIN) as TrackCues).cues
    expect(result).toMatchObject({ ok: true, programs: ['rekordbox', 'traktor'] })
    expect(savedOf(0, TWIN)?.wanted.length).toBeGreaterThan(1)
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toMatchObject({ ok: true, skipped: 0 })
    const idAt = twinNow.find((c) => c.ms === bar(8))?.id
    expect(idAt).not.toBe('1')
    expect(savedOf(1, TWIN)?.wanted).toEqual([{ id: idAt, ms: bar(8), kind: 1, color: null }])
    expect(savedOf(1, '103')?.wanted).toEqual([])
  })

  // What the twin had is known only from the reads its plan made; when they are gone, undo must
  // still say that track was not put back rather than leave it out.
  it('reports a twin whose earlier cues it cannot know as not put back, instead of leaving it out', async () => {
    const TWIN = 'traktor:M/:m/:103.wav'
    const { client, savedOf } = setup({
      twins: { '/m/103.wav': { traktor: TWIN } },
      reads: { [TWIN]: { ...READ, contentId: TWIN, cues: [hot('1', bar(8))] } },
      duringSave: (c) => c.removeQueries({ queryKey: ['rekordbox-track-cues', TWIN] }),
    })
    const { result } = await acceptAndSave(client, ['103'])
    expect(savedOf(0, TWIN)).toBeDefined()
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toEqual({
      ok: true,
      skipped: 1,
      tracks: [
        { contentId: '103', outcome: 'back' },
        { contentId: TWIN, outcome: 'unknown' },
      ],
    })
    expect(savedOf(1, TWIN)).toBeUndefined()
  })

  it('says the undo failed when the program refuses the save back', async () => {
    const { api, client } = setup()
    const { result } = await acceptAndSave(client, ['103'])
    vi.mocked(api.cues.save).mockRejectedValueOnce(new Error('locked'))
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => true)
    expect(undone).toMatchObject({ ok: false, tracks: [{ contentId: '103', outcome: 'failed' }] })
    expect(autoMarkOf('103')).toEqual({ kind: 'marked' })
    expect([...unsavedCueTracks()]).toEqual([])
  })

  it('leaves a track its program cannot take now as it is, and says so', async () => {
    const { api, client } = setup()
    const { result } = await acceptAndSave(client, ['103'])
    const undone = await undoAcceptedMarks(client, beforesOf(result), settings, () => false)
    expect(undone).toEqual({
      ok: true,
      skipped: 1,
      tracks: [{ contentId: '103', outcome: 'locked' }],
    })
    expect(api.cues.save).toHaveBeenCalledTimes(1)
    expect([...unsavedCueTracks()]).toEqual([])
  })
})

describe('undoing two accepts joined on the same selection', () => {
  const doneOf = (result: Awaited<ReturnType<typeof saveAcceptedMarks>>): MarksDone => ({
    forIds: '103',
    saved: {},
    pending: 0,
    programs: ['rekordbox'],
    befores: beforesOf(result),
  })
  const acceptTwice = async (
    between: (s: ReturnType<typeof setup>) => void = () => {},
    { id = '103', reads = {}, next = found(bar(64), bar(128), bar(192)) } = {} as {
      id?: string
      reads?: Record<string, TrackCues>
      next?: DropProposal[]
    },
  ) => {
    const s = setup({ reads })
    const first = await acceptAndSave(s.client, [id])
    between(s)
    dropProposals.mockReturnValue(next)
    s.waiting.add(id)
    const second = await acceptAndSave(s.client, [id])
    return { ...s, joined: joinMarksDone(doneOf(first.result), doneOf(second.result)) }
  }

  // The second save waits in the queue of an open program, where the DJ can still edit the
  // track: writing back what it had would throw that edit away.
  it('leaves a track the DJ took a cue from in the program after the second accept queued, and says so', async () => {
    const { api, client, joined, library } = await acceptTwice()
    const now = library.get('103') as TrackCues
    library.set('103', { ...now, cues: now.cues.slice(0, -1), fingerprint: 'dj' })
    const undone = await undoAcceptedMarks(client, joined.befores, settings, () => true)
    expect(api.cues.undo).not.toHaveBeenCalled()
    expect(api.cues.save).toHaveBeenCalledTimes(2)
    expect(undone).toMatchObject({ skipped: 1, tracks: [{ contentId: '103', outcome: 'changed' }] })
  })

  // A colour the DJ gave between the two accepts is theirs: the join cannot treat the second
  // as built on the first, or undo would put the colour from before both back.
  it('leaves a track the DJ recoloured between the two accepts, and says so', async () => {
    const { api, client, joined } = await acceptTwice(
      ({ library }) => {
        const now = library.get('103') as TrackCues
        const recoloured = now.cues.map((c) => (c.id === 'a' ? { ...c, color: 7 } : c))
        library.set('103', { ...now, cues: recoloured, fingerprint: 'dj' })
      },
      { reads: { '103': { ...READ, cues: [hot('a', bar(8))] } } },
    )
    const undone = await undoAcceptedMarks(client, joined.befores, settings, () => true)
    expect(api.cues.save).toHaveBeenCalledTimes(2)
    expect(undone).toMatchObject({ skipped: 1, tracks: [{ contentId: '103', outcome: 'changed' }] })
  })

  // Serato names a cue by its slot: a cue the DJ took away must not come back as one the
  // first accept moved to another slot.
  it('leaves a track the DJ took a cue from between the two accepts, and says so', async () => {
    const id = 'serato:/m/a.wav'
    const { api, client, joined } = await acceptTwice(
      ({ library }) => {
        const now = library.get(id) as TrackCues
        library.set(id, {
          ...now,
          cues: now.cues.filter((c) => c.ms !== bar(300)),
          fingerprint: 'dj',
        })
      },
      {
        id,
        reads: {
          [id]: { ...READ, contentId: id, cues: [hot('0', bar(8)), hot('1', bar(300), 2)] },
        },
      },
    )
    const undone = await undoAcceptedMarks(client, joined.befores, settings, () => true)
    expect(api.cues.save).toHaveBeenCalledTimes(2)
    expect(undone).toMatchObject({ skipped: 1, tracks: [{ contentId: id, outcome: 'changed' }] })
  })

  it.each([
    ['traktor:M/:m/:a.wav', ['1', '3']],
    ['engine:4', ['0', '1']],
    ['serato:/m/a.wav', ['0', '1']],
    ['virtualdj:/m/a.wav', ['1', '2']],
  ])(
    'puts the cues of %s back on the slots they sit in now, when the first accept renumbered them',
    async (contentId, ids) => {
      dropProposals.mockReturnValue(found(bar(40)))
      const had = [hot(ids[0], bar(8), 1), hot(ids[1], bar(40), 2)]
      const { client, library, joined, savedOf } = await acceptTwice(() => {}, {
        id: contentId,
        reads: { [contentId]: { ...READ, contentId, cues: had } },
        next: found(bar(40), bar(100)),
      })
      const now = (library.get(contentId) as TrackCues).cues
      const idAt = (ms: number) => now.find((c) => c.ms === ms)?.id
      expect(had.some((c) => idAt(c.ms) !== c.id)).toBe(true)
      const undone = await undoAcceptedMarks(client, joined.befores, settings, () => true)
      expect(undone).toMatchObject({ ok: true, skipped: 0 })
      expect(savedOf(2, contentId)?.wanted).toEqual([
        { id: idAt(bar(8)), ms: bar(8), kind: 1, color: null },
        { id: idAt(bar(40)), ms: bar(40), kind: 2, color: null },
      ])
    },
  )

  // The first save is in the program and only the second waits: dropping the queue would undo
  // the second alone and still say the track is back.
  it('writes back what the track had over the waiting second save when the first is already written', async () => {
    const { api, client, joined, savedOf } = await acceptTwice()
    const undone = await undoAcceptedMarks(client, joined.befores, settings, () => true)
    expect(api.cues.undo).not.toHaveBeenCalled()
    expect(undone).toEqual({
      ok: true,
      skipped: 0,
      tracks: [{ contentId: '103', outcome: 'back' }],
    })
    expect(savedOf(2, '103')?.wanted).toEqual([])
  })

  it('leaves a track changed between the two accepts and says so, instead of undoing past the change', async () => {
    const { api, client, joined } = await acceptTwice(({ library }) => {
      const now = library.get('103') as TrackCues
      library.set('103', { ...now, cues: [...now.cues, hot('dj', bar(150), 9)], fingerprint: 'dj' })
    })
    const undone = await undoAcceptedMarks(client, joined.befores, settings, () => true)
    expect(api.cues.undo).not.toHaveBeenCalled()
    expect(api.cues.save).toHaveBeenCalledTimes(2)
    expect(undone).toMatchObject({ skipped: 1, tracks: [{ contentId: '103', outcome: 'changed' }] })
  })
})

describe('the last result of accepting over a selection', () => {
  const done: MarksDone = {
    forIds: '103,104',
    saved: { '103': 2, '104': 1 },
    pending: 0,
    programs: ['rekordbox'],
    befores: [],
  }

  it('belongs to the selection it was made for only, and comes back with it', () => {
    const { result, rerender } = renderHook(({ ids }) => useMarksDone(ids), {
      initialProps: { ids: '103,104' },
    })
    act(() => keepMarksDone(done))
    expect(result.current).toEqual(done)
    rerender({ ids: '105' })
    expect(result.current).toBeNull()
    rerender({ ids: '103,104' })
    expect(result.current).toEqual(done)
  })

  it('goes with the collection, whose ids name other tracks in the next one', () => {
    const { result } = renderHook(() => useMarksDone('103,104'))
    act(() => keepMarksDone(done))
    act(() => resetCueSession())
    expect(result.current).toBeNull()
  })
})
