// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import {
  BUNDLED_FLOWS,
  CALLS_ONLY,
  type CueFlow,
  MY_FLOW,
  ONE_AT_32,
} from '../../../shared/cueFlows'

const KEPT: CueFlow[] = [MY_FLOW, ONE_AT_32, CALLS_ONLY]

import type React from 'react'
import { flowOutcome, validWantedSet, type WantedCue } from '../../../shared/cueRules'
import { CUE_SLOTS } from '../../../shared/cueSlots'
import type { DjProgram } from '../../../shared/djProgram'
import { type EditableGrid, gridBeats } from '../../../shared/gridEdit'
import { hotCueColor, MEMORY_CUE_COLOR } from '../../../shared/rekordboxCueColors'
import type { ReplacedEntry } from '../../../shared/toReview'
import type { QueuedCues, Settings, SurcoGrid, TrackCues } from '../../../shared/types'
import '../i18n'
import { withCutFirstBeat } from '../../../shared/cueBeats'
import { startDraft } from '../../../shared/cueDraft'
import { resetEditorSections } from '../hooks/useEditorSections'
import { clearActionUndo, nextStepAt, pushActionUndo } from '../lib/actionUndo'
import { claimCueSave } from '../lib/cueSaveEcho'
import {
  draftsToSave,
  focusCue,
  forgetAutoMark,
  keepAutoMark,
  keepDraft,
  keepGridAdjust,
  keepSavingAll,
  keptDrafts,
  resetCueSession,
  savingAllNow,
  undoGridAdjusts,
  unsavedCueTracks,
} from '../lib/cueSession'
import { recordCueEdits } from '../lib/cueTasteEdits'
import { flowTimeline } from '../lib/flowTimeline'
import { cueLetter } from '../lib/rowCues'
import { SettingsProvider } from '../lib/settingsContext'
import { ToastProvider } from '../lib/toastContext'
import { type ApiOverrides, installApi } from '../test/api'
import { saveAllItem } from '../test/cueSaveAll'
import { savedRead } from '../test/savedRead'
import { hoverTooltip } from '../test/tooltip'
import { turnDown } from '../test/turnDown'
import { UNDO_REPORTER } from '../test/undoReporter'
import { CuesSection } from './CuesSection'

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
afterEach(() => {
  engine.canLearn = false
})

vi.mock('../lib/cueTasteEdits', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/cueTasteEdits')>()
  return { ...real, recordCueEdits: vi.fn(real.recordCueEdits) }
})

afterEach(cleanup)
afterEach(clearActionUndo)
afterEach(resetCueSession)
afterEach(resetEditorSections)

const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const bar = (n: number) => n * 2000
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

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 400,
    height: 80,
    right: 400,
    bottom: 80,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  })
})

function setup(
  read: TrackCues | null | Error = READ,
  queued: QueuedCues | null | Error = null,
  settings?: Partial<Settings>,
  api: ApiOverrides = {},
  props: Partial<React.ComponentProps<typeof CuesSection>> = {},
) {
  const logError = vi.fn<Api['logError']>()
  const onFlow = vi.fn<(id: string) => void>()
  // rekordbox takes each save, but for the tracks a test has it refuse: the editor counts a
  // save only once the track reads as saved.
  const saved = new Map<string, TrackCues>()
  const refusing = new Set<string>()
  const saveRekordboxCues = vi.fn<Api['cues']['save']>(async (reqs) => {
    for (const r of reqs)
      if (read && !(read instanceof Error) && !refusing.has(r.contentId))
        saved.set(r.contentId, savedRead({ ...read, contentId: r.contentId }, r))
    return { skipped: [] }
  })
  const undoRekordboxCues = vi.fn<Api['cues']['undo']>(async () => {})
  const rekordboxTrackCues = vi.fn<Api['cues']['trackCues']>(async (id) => {
    if (read instanceof Error) throw read
    return saved.get(id) ?? (read && { ...read, contentId: id })
  })
  const rekordboxQueuedCues = vi.fn<Api['cues']['queued']>(async () => {
    if (queued instanceof Error) throw queued
    return queued
  })
  installApi({
    ...api,
    cues: {
      ...api.cues,
      trackCues: rekordboxTrackCues,
      queued: rekordboxQueuedCues,
      save: saveRekordboxCues,
      undo: undoRekordboxCues,
    },
    logError,
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (
    current: Partial<Settings> | null,
    cue: { contentId: string; path: string; label: string; programPath?: string } = {
      contentId: '103',
      path: '/m/g.wav',
      label: 'Gowan',
    },
    mounted = 0,
    open = true,
  ) => (
    <QueryClientProvider client={client}>
      <ToastProvider value={UNDO_REPORTER}>
        <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine', ...current }}>
          <CuesSection
            key={mounted}
            cue={cue}
            open={open}
            onToggle={vi.fn()}
            onFlow={onFlow}
            {...props}
          />
        </SettingsProvider>
      </ToastProvider>
    </QueryClientProvider>
  )
  const { rerender, unmount } = render(tree(settings ?? null))
  return {
    unmount,
    mountAnew: () => rerender(tree(settings ?? null, undefined, 1)),
    fold: () => rerender(tree(settings ?? null, undefined, 0, false)),
    unfold: () => rerender(tree(settings ?? null)),
    changeSettings: (next: Partial<Settings>) => rerender(tree(next)),
    changeTrack: (cue: { contentId: string; path: string; label: string; programPath?: string }) =>
      rerender(tree(settings ?? null, cue)),
    logError,
    onFlow,
    saveRekordboxCues,
    undoRekordboxCues,
    rekordboxTrackCues,
    rekordboxQueuedCues,
    client,
    refuse: (contentId: string) => refusing.add(contentId),
    take: (contentId: string) => refusing.delete(contentId),
  }
}

const playheadAt = (ms: number) => {
  fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: ms / 1000 })
  fireEvent.mouseUp(window, { clientX: ms / 1000 })
}
const markAt = (ms: number) => {
  playheadAt(ms)
  fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
}
const discardButton = () =>
  screen.queryByTestId('cues-undo') ?? screen.queryByTestId('cues-discard')
const discard = () => fireEvent.click(discardButton() as HTMLElement)
const discardOffered = () => discardButton() !== null
const openFull = async () => {
  fireEvent.click(screen.getByTestId('section-maximize'))
  await waitFor(() =>
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
  )
}
// jsdom runs no transition, so the folded body would never leave the page. After a key it folds
// with none, and is gone already.
const foldEnds = () => {
  const body = screen.queryByTestId('section-body')
  if (!body) return
  const ended = createEvent.transitionEnd(body)
  Object.defineProperty(ended, 'propertyName', { value: 'max-height' })
  fireEvent(body, ended)
}
const ready = () => waitFor(() => expect(screen.getByTestId('cue-wave')).toBeInTheDocument())
const pick = (testId: string, ms: number) =>
  fireEvent.click(screen.getByTestId(testId), { clientX: ms / 1000 })

const writtenPlan = (): WantedCue[] => {
  const outcome = flowOutcome({
    existing: [],
    drops: [bar(64)],
    previousDrops: [],
    beats: GRID.map((g) => g.ms),
    strong: [],
    phrases: [],
    flow: MY_FLOW,
  })
  if (outcome.status !== 'plan') throw new Error('expected a plan')
  return outcome.wanted
}

// A flow row says more than its name, which it keeps apart; Manual is a name alone.
const optionName = (o: HTMLElement) =>
  within(o).queryByTestId(/-name$/)?.textContent ?? o.textContent

function chooseFlow(id: string): void {
  fireEvent.click(screen.getByTestId('cues-flow'))
  fireEvent.click(screen.getByTestId(`cues-flow-option-${id}`))
}

describe('CuesSection', () => {
  it('opens the flow list outside the section so the editor column never cuts it off', async () => {
    setup()
    await ready()
    fireEvent.click(screen.getByTestId('cues-flow'))
    expect(screen.getByTestId('cues-section')).not.toContainElement(
      screen.getByTestId('cues-flow-listbox'),
    )
  })

  describe('what the folded section says', () => {
    const cue = { id: 'c', ms: 1000, kind: 0, color: null }
    const summary = () => screen.queryByTestId('cues-summary')

    it('says the track has no cues, and nothing once it is open', async () => {
      const { fold, unfold } = setup()
      await screen.findByTestId('cues-editor')
      expect(summary()).toBeNull()
      fold()
      expect(summary()).toHaveTextContent(/^No cues$/)
      unfold()
      expect(summary()).toBeNull()
    })

    // How many there are would be one more counter.
    it('says nothing of a track with cues or with a saved loop', async () => {
      const { client } = setup({ ...READ, cues: [cue] }, null, undefined, {}, { open: false })
      await waitFor(() => expect(client.isFetching()).toBe(0))
      expect(summary()).toBeNull()
      cleanup()
      const looped = { ...READ, loops: [{ id: 'l', startMs: 0, endMs: 2000 }] }
      const second = setup(looped, null, undefined, {}, { open: false })
      await waitFor(() => expect(second.client.isFetching()).toBe(0))
      expect(summary()).toBeNull()
    })

    it('does not deny the marks the program holds and Surco cannot show', async () => {
      const { client } = setup(
        { ...READ, marksLeftOut: true },
        null,
        undefined,
        {},
        { open: false },
      )
      await waitFor(() => expect(client.isFetching()).toBe(0))
      expect(summary()).toBeNull()
    })

    it('does not deny cues that are waiting to be saved or for the program', async () => {
      const { client } = setup(
        READ,
        { wanted: [{ ms: 1000, kind: 0, color: null }], fingerprint: 'f0' },
        undefined,
        {},
        { open: false },
      )
      await waitFor(() => expect(client.isFetching()).toBe(0))
      expect(summary()).toBeNull()
      cleanup()
      keepDraft('103', '103|f0|null', startDraft([{ ms: bar(32), kind: 0, color: null }], 'mine'), {
        path: '/m/g.wav',
        label: 'Gowan',
        fingerprint: 'f0',
      })
      const second = setup(READ, null, undefined, {}, { open: false })
      await waitFor(() => expect(second.client.isFetching()).toBe(0))
      expect(summary()).toBeNull()
    })
  })

  it('keeps the unsaved cues when the section is mounted again in another place, as maximizing does', async () => {
    setup()
    await ready()
    markAt(bar(64))
    cleanup()
    setup()
    await ready()
    expect(screen.getByTestId('cue-wave-hot-A')).toHaveAttribute('data-pending', 'true')
  })

  it('starts from rekordbox again after Descartar cambios, even once the section is mounted again', async () => {
    setup()
    await ready()
    markAt(bar(64))
    discard()
    await waitFor(() => expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull())
    cleanup()
    setup()
    await ready()
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
  })

  it('draws the countdown of the active flow live after marking a drop', async () => {
    setup()
    await ready()
    markAt(bar(64))
    expect(screen.getByTestId('cue-wave-hot-A')).toHaveAttribute('data-pending', 'true')
    expect(screen.getByTestId('cue-wave-hot-C')).toBeInTheDocument()
  })

  it('uses the flow chosen in Settings, one cue at 32 bars with no CALL under it', async () => {
    setup(READ, null, { activeCueFlow: 'one-at-32' })
    await ready()
    markAt(bar(64))
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain(
      `${(bar(32) / 400000) * 100}%`,
    )
    expect(screen.queryByTestId('cue-wave-hot-B')).toBeNull()
    expect(screen.queryByTestId(`cue-wave-call-${bar(32)}`)).toBeNull()
  })

  it('saves the whole wanted set with the fingerprint it read', async () => {
    const { saveRekordboxCues } = setup()
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    const req = saveRekordboxCues.mock.calls[0][0][0]
    expect(req).toMatchObject({
      contentId: '103',
      path: '/m/g.wav',
      label: 'Gowan',
      fingerprint: 'f0',
    })
    expect(req.wanted.filter((c) => c.kind !== 0).map((c) => [c.ms, c.kind, c.color])).toEqual([
      [bar(16), 1, 42],
      [bar(32), 2, 22],
      [bar(48), 3, 1],
    ])
  })

  it('hands over what it saved before stepping to the next track, so what follows a save lands on the track that was saved', async () => {
    const onStepTrack = vi.fn()
    const onSaved = vi.fn()
    const { saveRekordboxCues } = setup(
      READ,
      null,
      undefined,
      {},
      {
        saveThen: 'next',
        onStepTrack,
        onSaved,
      },
    )
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(onStepTrack).toHaveBeenCalledTimes(1))
    expect(onSaved).toHaveBeenCalledExactlyOnceWith([
      { contentId: '103', cues: saveRekordboxCues.mock.calls[0][0][0].wanted, grid: READ.grid },
    ])
    expect(onSaved.mock.invocationCallOrder[0]).toBeLessThan(
      onStepTrack.mock.invocationCallOrder[0],
    )
  })

  it('hands nothing over when the save failed, because nothing reached the library', async () => {
    const onSaved = vi.fn()
    const { saveRekordboxCues } = setup(READ, null, undefined, {}, { onSaved })
    saveRekordboxCues.mockRejectedValueOnce(new Error('locked'))
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
  })

  // Save all forgot every draft it sent as written, and a track the program refused lost its
  // cues for good, as the DJ's own save did on a track rekordbox would not take. The open track
  // was taken, so telling it its cues were not saved would be false.
  it('keeps unsaved the track of Save all the program refused and forgets the one it took, without a word on the one taken', async () => {
    keepDraft('104', '104|f0|null', startDraft([{ ms: bar(32), kind: 0, color: null }], 'mine'), {
      path: '/m/h.wav',
      label: 'Other',
      fingerprint: 'f0',
    })
    const { saveRekordboxCues, client, refuse } = setup(READ, null, undefined, {
      cues: {
        liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
          Object.fromEntries(
            ids.map((id) => [id, { cues: READ.cues, fingerprint: READ.fingerprint }]),
          ),
        ),
      },
    })
    refuse('104')
    client.setQueryData(['rekordbox-track-cues', '104'], { ...READ, contentId: '104' })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save-more'))
    fireEvent.click(screen.getByTestId('cues-save-all'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    expect(saveRekordboxCues.mock.calls[0][0].map((r) => r.contentId).sort()).toEqual([
      '103',
      '104',
    ])
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual(['104']))
    await waitFor(() => expect(screen.getByTestId('cues-save-more')).toBeEnabled())
    expect(screen.queryByTestId('cues-save-failed')).toBeNull()
    expect(keptDrafts().find((d) => d.contentId === '104')?.draft.cues).toEqual([
      expect.objectContaining({ ms: bar(32), kind: 0 }),
    ])
  })

  // The refused draft was kept with the whole request it went out in, grid included, and with
  // the grid put back from To review the next save still wrote the one undone.
  it('keeps of a refused track of Save all only where it goes, so a grid put back since is not written', async () => {
    const BASE: EditableGrid = { bpm: 120, anchorMs: 0 }
    const before = startDraft([{ ms: bar(32), kind: 0, color: null }], 'mine', [], BASE, 'g0', BASE)
    const after = { ...before, grid: { bpm: 120, anchorMs: 5 } }
    keepDraft('104', '104|f0|null', after, { path: '/m/h.wav', label: 'Other', fingerprint: 'f0' })
    keepGridAdjust('104', { kind: 'adjusted', before, after })
    const { client, refuse } = setup(READ, null, undefined, {
      cues: {
        liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
          Object.fromEntries(
            ids.map((id) => [id, { cues: READ.cues, fingerprint: READ.fingerprint }]),
          ),
        ),
      },
    })
    refuse('104')
    client.setQueryData(['rekordbox-track-cues', '104'], { ...READ, contentId: '104' })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save-more'))
    fireEvent.click(screen.getByTestId('cues-save-all'))
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual(['104']))
    await waitFor(() => expect(screen.getByTestId('cues-save-more')).toBeEnabled())
    expect(draftsToSave().find((r) => r.contentId === '104')?.grid).toEqual(after.grid)
    undoGridAdjusts(['104'])
    const next = draftsToSave().find((r) => r.contentId === '104')
    expect(next).not.toHaveProperty('grid')
    expect(next).not.toHaveProperty('gridFingerprint')
  })

  it('tells the open track when the program refused it in Save all and took the others', async () => {
    keepDraft('104', '104|f0|null', startDraft([{ ms: bar(32), kind: 0, color: null }], 'mine'), {
      path: '/m/h.wav',
      label: 'Other',
      fingerprint: 'f0',
    })
    const { client, refuse } = setup(READ, null, undefined, {
      cues: {
        liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
          Object.fromEntries(
            ids.map((id) => [id, { cues: READ.cues, fingerprint: READ.fingerprint }]),
          ),
        ),
      },
    })
    refuse('103')
    client.setQueryData(['rekordbox-track-cues', '104'], { ...READ, contentId: '104' })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save-more'))
    fireEvent.click(screen.getByTestId('cues-save-all'))
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual(['103']))
  })

  // The list only marked the refused track unsaved, and opened, it read as cues not yet saved
  // with no word that the program had turned them down.
  it('tells a track of Save all the program refused once the DJ opens it, until it is saved', async () => {
    keepDraft('104', '104|f0|null', startDraft([{ ms: bar(32), kind: 0, color: null }], 'mine'), {
      path: '/m/h.wav',
      label: 'Other',
      fingerprint: 'f0',
    })
    const { saveRekordboxCues, client, refuse, take, changeTrack } = setup(READ, null, undefined, {
      cues: {
        liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
          Object.fromEntries(
            ids.map((id) => [id, { cues: READ.cues, fingerprint: READ.fingerprint }]),
          ),
        ),
      },
    })
    refuse('104')
    client.setQueryData(['rekordbox-track-cues', '104'], { ...READ, contentId: '104' })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save-more'))
    fireEvent.click(screen.getByTestId('cues-save-all'))
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual(['104']))
    await waitFor(() => expect(screen.getByTestId('cues-save-more')).toBeEnabled())
    changeTrack({ contentId: '104', path: '/m/h.wav', label: 'Other' })
    await ready()
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    take('104')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByTestId('cues-save-failed')).toBeNull())
    expect([...unsavedCueTracks()]).toEqual([])
  })

  it('hands over every track of Save all that it has read, so none of the lot is left behind', async () => {
    const onSaved = vi.fn()
    keepDraft('104', '104|f0|null', startDraft([{ ms: bar(32), kind: 0, color: null }], 'mine'), {
      path: '/m/h.wav',
      label: 'Other',
      fingerprint: 'f0',
    })
    const { saveRekordboxCues, client } = setup(
      READ,
      null,
      undefined,
      {
        cues: {
          liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
            Object.fromEntries(
              ids.map((id) => [id, { cues: READ.cues, fingerprint: READ.fingerprint }]),
            ),
          ),
        },
      },
      { onSaved },
    )
    client.setQueryData(['rekordbox-track-cues', '104'], { ...READ, contentId: '104' })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save-more'))
    fireEvent.click(screen.getByTestId('cues-save-all'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    const reqs = saveRekordboxCues.mock.calls[0][0]
    expect(reqs.map((r) => r.contentId).sort()).toEqual(['103', '104'])
    expect(onSaved.mock.calls[0][0]).toEqual(
      reqs.map((r) => ({ contentId: r.contentId, cues: r.wanted, grid: READ.grid })),
    )
  })

  const liveCuesOfRead = () => ({
    cues: {
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(
          ids.map((id) => [id, { cues: READ.cues, fingerprint: READ.fingerprint }]),
        ),
      ),
    },
  })
  // Hot cues only: a draft with CALLs also has its read taken for the taste of Auto marcar,
  // which would hide whether the phrase hand-over read the grid itself.
  const keepUnopened = (ids: string[], kind = 1) => {
    for (const id of ids)
      keepDraft(id, `${id}|f0|null`, startDraft([{ ms: bar(32), kind, color: 1 }], 'mine'), {
        path: `/m/${id}.wav`,
        label: id,
        fingerprint: 'f0',
      })
  }
  const saveAll = () => {
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save-more'))
    fireEvent.click(screen.getByTestId('cues-save-all'))
  }

  it('hands over the tracks of Save all that were never opened, on the grid read for each and in the order saved, so their comments get a count too', async () => {
    keepUnopened(['104', '105'])
    const onSaved = vi.fn()
    const { saveRekordboxCues, rekordboxTrackCues } = setup(
      READ,
      null,
      undefined,
      liveCuesOfRead(),
      { onSaved },
    )
    await ready()
    const gridOf = (id: string) => READ.grid.slice(0, Number(id) - 100)
    rekordboxTrackCues.mockImplementation(async (id) => ({
      ...READ,
      contentId: id,
      grid: id === '103' ? READ.grid : gridOf(id),
    }))
    saveAll()
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    const reqs = saveRekordboxCues.mock.calls[0][0]
    expect(reqs.map((r) => r.contentId).sort()).toEqual(['103', '104', '105'])
    expect(onSaved.mock.calls[0][0]).toEqual(
      reqs.map((r) => ({
        contentId: r.contentId,
        cues: r.wanted,
        grid: r.contentId === '103' ? READ.grid : gridOf(r.contentId),
      })),
    )
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('counts a track of Save all on the grid its kept draft moved, so its comment gets the count the DJ will hear', async () => {
    const base = { bpm: 120, anchorMs: 0 }
    const shifted = { bpm: 120, anchorMs: 250 }
    for (const id of ['104', '105'])
      keepDraft(
        id,
        `${id}|f0|null`,
        startDraft([{ ms: bar(32), kind: 1, color: 1 }], 'mine', [], shifted, '', base),
        { path: `/m/${id}.wav`, label: id, fingerprint: 'f0' },
      )
    const onSaved = vi.fn()
    const { client } = setup(READ, null, undefined, liveCuesOfRead(), { onSaved })
    client.setQueryData(['rekordbox-track-cues', '104'], { ...READ, contentId: '104' })
    await ready()
    saveAll()
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    const moved = withCutFirstBeat(gridBeats(shifted, READ.durationMs))
    const gridOf = new Map(
      onSaved.mock.calls.flatMap(([saved]) =>
        saved.map((x: { contentId: string; grid: unknown }) => [x.contentId, x.grid]),
      ),
    )
    expect(gridOf.get('104')).toEqual(moved)
    expect(gridOf.get('105')).toEqual(moved)
  })

  it('hands over no twin of another library, whose comment no row of the open list can take', async () => {
    const twin = 'traktor:M/:m/:104.wav'
    const flowed = startDraft([{ ms: bar(64), kind: 0, color: null }], 'mine')
    keepDraft(
      '104',
      '104|f0|null',
      { ...flowed, origin: { n0: 'mine' } },
      { path: '/m/104.wav', label: '104', fingerprint: 'f0' },
    )
    const onSaved = vi.fn()
    const { saveRekordboxCues, rekordboxTrackCues } = setup(
      READ,
      null,
      undefined,
      {
        cues: {
          ...liveCuesOfRead().cues,
          twins: vi.fn<Api['cues']['twins']>(async (file) =>
            file === '/m/104.wav' ? { traktor: twin } : {},
          ),
        },
      },
      { onSaved },
    )
    await ready()
    saveAll()
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    expect(saveRekordboxCues.mock.calls[0][0].map((r) => r.contentId)).toContain(twin)
    await act(() => new Promise((r) => setTimeout(r, 20)))
    const handed = onSaved.mock.calls.flatMap(([saved]) =>
      saved.map((x: { contentId: string }) => x.contentId),
    )
    expect(handed.sort()).toEqual(['103', '104'])
    expect(rekordboxTrackCues.mock.calls.filter(([id]) => id === twin)).toHaveLength(1)
  })

  it('refreshes the queued cues before reading the grid of a track never opened, so the phrases row is current while the counts wait', async () => {
    keepUnopened(['104'])
    const { rekordboxTrackCues, client } = setup(READ, null, undefined, liveCuesOfRead(), {
      onSaved: vi.fn(),
    })
    await ready()
    let release = () => {}
    rekordboxTrackCues.mockImplementation(async (id) =>
      id === '104'
        ? new Promise((resolve) => {
            release = () => resolve({ ...READ, contentId: id })
          })
        : READ,
    )
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    saveAll()
    await waitFor(() => expect(rekordboxTrackCues).toHaveBeenCalledWith('104'))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-queued-cues'] })
    await act(async () => release())
  })

  it('keeps the save busy until the counts of a track never opened are handed over, so a second save cannot be overtaken by counts of older cues', async () => {
    keepUnopened(['104'])
    const onSaved = vi.fn()
    const { rekordboxTrackCues } = setup(READ, null, undefined, liveCuesOfRead(), { onSaved })
    await ready()
    let release = () => {}
    rekordboxTrackCues.mockImplementation(async (id) =>
      id === '104'
        ? new Promise((resolve) => {
            release = () => resolve({ ...READ, contentId: id })
          })
        : READ,
    )
    saveAll()
    await waitFor(() => expect(rekordboxTrackCues).toHaveBeenCalledWith('104'))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(screen.getByTestId('cues-save-more')).toBeDisabled()
    expect(onSaved).not.toHaveBeenCalled()
    await act(async () => release())
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(rekordboxTrackCues.mock.calls.filter(([id]) => id === '104')).toHaveLength(2),
    )
    await act(async () => release())
    await waitFor(() => expect(screen.getByTestId('cues-save-more')).toBeEnabled())
    expect(onSaved.mock.calls[0][0].map((x: { contentId: string }) => x.contentId).sort()).toEqual([
      '103',
      '104',
    ])
  })

  // Opening full screen mounts the editor anew, which knew nothing of the Save all still handing
  // over: its own save handed over first and Save all's older counts landed after it. It cannot
  // save until Save all is done, and its save then hands over after the lot's.
  it('holds a save from the editor mounted anew until the Save all before it has handed over', async () => {
    keepUnopened(['104'])
    const onSaved = vi.fn()
    const { saveRekordboxCues, rekordboxTrackCues } = setup(
      READ,
      null,
      undefined,
      liveCuesOfRead(),
      { onSaved },
    )
    await ready()
    let release = () => {}
    rekordboxTrackCues.mockImplementation(async (id) =>
      id === '104'
        ? new Promise((resolve) => {
            release = () => resolve({ ...READ, contentId: id })
          })
        : READ,
    )
    saveAll()
    await waitFor(() => expect(rekordboxTrackCues).toHaveBeenCalledWith('104'))
    await openFull()
    await ready()
    markAt(bar(96))
    expect(screen.getByTestId('cues-save')).toBeDisabled()
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 's', metaKey: true })
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(saveRekordboxCues).toHaveBeenCalledTimes(1)
    expect(onSaved).not.toHaveBeenCalled()
    await act(async () => release())
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(rekordboxTrackCues.mock.calls.filter(([id]) => id === '104')).toHaveLength(2),
    )
    await act(async () => release())
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2))
    const handedOver = onSaved.mock.calls.map(([saved]) =>
      saved.map((x: { contentId: string }) => x.contentId).sort(),
    )
    expect(handedOver).toEqual([['103', '104'], ['103']])
  })

  it('reads the grids of unopened tracks one after another, so a large Save all does not flood the library with reads', async () => {
    keepUnopened(['104', '105'])
    const onSaved = vi.fn()
    const { rekordboxTrackCues } = setup(READ, null, undefined, liveCuesOfRead(), { onSaved })
    await ready()
    const release = new Map<string, () => void>()
    rekordboxTrackCues.mockImplementation(async (id) =>
      id === '103'
        ? READ
        : new Promise((resolve) => release.set(id, () => resolve({ ...READ, contentId: id }))),
    )
    const reads = () => rekordboxTrackCues.mock.calls.map(([id]) => id).filter((id) => id !== '103')
    saveAll()
    await waitFor(() => expect(reads()).toHaveLength(1))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(reads()).toHaveLength(1)
    release.get(reads()[0])?.()
    await waitFor(() => expect(reads()).toHaveLength(2))
    release.get(reads()[1])?.()
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
  })

  // Forgetting the lesson of a track saved without drops reads nothing: with an engine that
  // learns, a Save all of many such tracks would read each one at once in the main process, and
  // cross the reads Save all takes one after another.
  it('reads nothing more of the tracks Save all leaves without drops, with an engine that learns', async () => {
    engine.canLearn = true
    keepUnopened(['104', '105'])
    const onSaved = vi.fn()
    const waveDetail = vi.fn<Api['cues']['waveDetail']>(async () => null)
    const dropInput = vi.fn<Api['cues']['dropInput']>(async () => null)
    const { rekordboxTrackCues } = setup(
      READ,
      null,
      undefined,
      { cues: { ...liveCuesOfRead().cues, waveDetail, dropInput } },
      { onSaved },
    )
    await ready()
    saveAll()
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    await Promise.all(vi.mocked(recordCueEdits).mock.results.map((r) => r.value))
    const unopened = (calls: [string][]) => calls.filter(([id]) => id !== '103')
    expect(unopened(rekordboxTrackCues.mock.calls).sort()).toEqual([
      ['104'],
      ['104'],
      ['105'],
      ['105'],
    ])
    expect(unopened(waveDetail.mock.calls)).toEqual([])
    expect(dropInput).not.toHaveBeenCalled()
  })

  // A track the batch half answered still holds suggestions nobody looked at: Save all writes
  // it, but learning from it would teach a «no» where the DJ said nothing.
  it('teaches Auto nothing from a track of Save all whose suggestions wait for an answer', async () => {
    keepUnopened(['104', '105'], 0)
    keepAutoMark('104', {
      kind: 'proposed',
      proposals: [{ ms: bar(96), sure: false, quietBars: 1 }],
    })
    const onSaved = vi.fn()
    setup(READ, null, undefined, liveCuesOfRead(), { onSaved })
    await ready()
    vi.mocked(recordCueEdits).mockClear()
    saveAll()
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    const learned = vi
      .mocked(recordCueEdits)
      .mock.calls.flatMap(([, saved]) => saved.map((s) => s.contentId))
    expect(learned.sort()).toEqual(['103', '105'])
  })

  // What was left unanswered is told by when the DJ pressed Save all: suggestions forgotten while
  // it read the tracks were still waiting when he chose to save.
  it('decides what waited by the moment Save all was pressed', async () => {
    keepUnopened(['104'], 0)
    keepAutoMark('104', {
      kind: 'proposed',
      proposals: [{ ms: bar(96), sure: false, quietBars: 1 }],
    })
    const onSaved = vi.fn()
    setup(
      READ,
      null,
      undefined,
      {
        cues: {
          liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) => {
            forgetAutoMark('104')
            return Object.fromEntries(
              ids.map((id) => [id, { cues: READ.cues, fingerprint: READ.fingerprint }]),
            )
          }),
        },
      },
      { onSaved },
    )
    await ready()
    vi.mocked(recordCueEdits).mockClear()
    saveAll()
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    const learned = vi
      .mocked(recordCueEdits)
      .mock.calls.flatMap(([, saved]) => saved.map((s) => s.contentId))
    expect(learned).toEqual(['103'])
  })

  it('still hands over the others when one grid cannot be read, so one bad read does not cost the lot its counts', async () => {
    keepUnopened(['104', '105'])
    const onSaved = vi.fn()
    const { saveRekordboxCues, rekordboxTrackCues } = setup(
      READ,
      null,
      undefined,
      liveCuesOfRead(),
      { onSaved },
    )
    await ready()
    rekordboxTrackCues.mockImplementation(async (id) => {
      if (id === '104') throw new Error('gone')
      return { ...READ, contentId: id }
    })
    saveAll()
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    const reqs = saveRekordboxCues.mock.calls[0][0]
    expect(onSaved.mock.calls[0][0]).toEqual(
      reqs
        .filter((r) => r.contentId !== '104')
        .map((r) => ({ contentId: r.contentId, cues: r.wanted, grid: READ.grid })),
    )
  })

  it('hands over no track whose grid rekordbox has not analysed, cached or read, since its beats are not the ones the cues will sit on', async () => {
    keepUnopened(['104', '105'])
    const onSaved = vi.fn()
    const { client, rekordboxTrackCues } = setup(READ, null, undefined, liveCuesOfRead(), {
      onSaved,
    })
    client.setQueryData(['rekordbox-track-cues', '104'], {
      ...READ,
      contentId: '104',
      analysed: false,
    })
    await ready()
    rekordboxTrackCues.mockImplementation(async (id) =>
      id === '105' ? { ...READ, contentId: id, analysed: false } : READ,
    )
    saveAll()
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(onSaved.mock.calls[0][0].map((x: { contentId: string }) => x.contentId)).toEqual(['103'])
  })

  // The session resets when the DJ points Surco at another collection, and a Save all of the
  // old one still checking would put its refused drafts and its end into the new one.
  it('lands nothing of a Save all in a session reset while it was checking', async () => {
    keepUnopened(['104'])
    let release = () => {}
    const settle = vi.fn<Api['cues']['settle']>((id) =>
      id === '104'
        ? new Promise<void>((resolve) => {
            release = resolve
          })
        : Promise.resolve(),
    )
    const { refuse } = setup(READ, null, undefined, {
      cues: { ...liveCuesOfRead().cues, settle },
    })
    refuse('104')
    await ready()
    saveAll()
    await waitFor(() => expect(settle).toHaveBeenCalledWith('104'))
    act(() => resetCueSession())
    act(() => keepSavingAll(true))
    await act(async () => release())
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect([...unsavedCueTracks()]).toEqual([])
    expect(keptDrafts()).toEqual([])
    expect(savingAllNow()).toBe(true)
  })

  // Each check reads the whole track in the main process, rekordbox's database and analysis
  // files included, so a large lot checked all at once would stall the app.
  it('checks at most four tracks of Save all at a time', async () => {
    keepUnopened(['104', '105', '106', '107', '108'])
    const held: (() => void)[] = []
    const settle = vi.fn<Api['cues']['settle']>(
      () =>
        new Promise<void>((resolve) => {
          held.push(resolve)
        }),
    )
    setup(READ, null, undefined, { cues: { ...liveCuesOfRead().cues, settle } })
    await ready()
    saveAll()
    await waitFor(() => expect(settle).toHaveBeenCalledTimes(4))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(settle).toHaveBeenCalledTimes(4)
    await act(async () => held[0]())
    await waitFor(() => expect(settle).toHaveBeenCalledTimes(5))
    await act(async () => {
      for (const resolve of held) resolve()
    })
    await waitFor(() => expect(settle).toHaveBeenCalledTimes(6))
    await act(async () => {
      for (const resolve of held) resolve()
    })
    await waitFor(() => expect(screen.getByTestId('cues-save-more')).toBeEnabled())
  })

  // The open track is mounted anew once its read shows the save, and that editor knew nothing
  // of the checks still running: Save all opened again there and wrote the lot a second time.
  it('keeps Save all busy until every track is checked, even in the editor mounted anew on the saved track', async () => {
    keepUnopened(['105'])
    let release = () => {}
    const settle = vi.fn<Api['cues']['settle']>((id) =>
      id === '105'
        ? new Promise<void>((resolve) => {
            release = resolve
          })
        : Promise.resolve(),
    )
    const { saveRekordboxCues, rekordboxTrackCues } = setup(READ, null, undefined, {
      cues: { ...liveCuesOfRead().cues, settle },
    })
    await ready()
    saveAll()
    await waitFor(() => expect(settle).toHaveBeenCalledWith('105'))
    await waitFor(() => expect(rekordboxTrackCues).toHaveBeenCalledWith('103'))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(screen.getByTestId('cues-save-more')).toBeDisabled()
    await act(async () => release())
    await waitFor(() => expect(screen.getByTestId('cues-save-more')).toBeEnabled())
    expect(saveRekordboxCues).toHaveBeenCalledTimes(1)
  })

  // Each track's check waits for that track's own writes only, so one still being written does
  // not keep the DJ from hearing that another was turned down.
  it('tells a refused track of Save all while another is still being checked, so one slow track does not hold the verdict of the rest', async () => {
    keepUnopened(['105', '104'])
    let release = () => {}
    const settle = vi.fn<Api['cues']['settle']>((id) =>
      id === '105'
        ? new Promise<void>((resolve) => {
            release = resolve
          })
        : Promise.resolve(),
    )
    const { refuse } = setup(READ, null, undefined, {
      cues: { ...liveCuesOfRead().cues, settle },
    })
    refuse('104')
    await ready()
    saveAll()
    await waitFor(() => expect(settle).toHaveBeenCalledWith('105'))
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual(['104']))
    await act(async () => release())
    await waitFor(() => expect(screen.getByTestId('cues-save-more')).toBeEnabled())
    expect([...unsavedCueTracks()]).toEqual(['104'])
  })

  // The one read left is the check that the program took the save, which a refused track
  // needs so its cues are not forgotten as written.
  it('reads each track of Save all only to check its save when nobody asked for the phrases, so a DJ who does not use them pays nothing more', async () => {
    keepUnopened(['104'])
    const { rekordboxTrackCues, saveRekordboxCues } = setup(READ, null, undefined, liveCuesOfRead())
    await ready()
    saveAll()
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(saveRekordboxCues.mock.calls[0][0].map((r) => r.contentId).sort()).toEqual([
      '103',
      '104',
    ])
    expect(rekordboxTrackCues.mock.calls.filter(([id]) => id === '104')).toHaveLength(1)
  })

  it('saves and stays on the track by default, so editing cue by cue never jumps away', async () => {
    const onStepTrack = vi.fn()
    const { saveRekordboxCues } = setup(READ, null, undefined, {}, { onStepTrack })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(onStepTrack).not.toHaveBeenCalled()
  })

  // The folded row has about 200 px at the narrowest window, so the body keeps the one short
  // word in both ways with no arrow beside it; the menu's check and the body's name say which.
  it('keeps the folded Save one word wide in both ways and names the full action', async () => {
    setup(READ, null, undefined, {}, { saveThen: 'next' })
    await ready()
    const body = screen.getByTestId('cues-save')
    expect(screen.getByTestId('cues-save-label').textContent).toBe('Save')
    expect(screen.queryByTestId('cues-save-next-mark')).toBeNull()
    expect(body).toHaveAccessibleName('Save to rekordbox and go to next track')
    expect(hoverTooltip(body)).toEqual('Save to rekordbox and go to next track⌘S')
    cleanup()
    setup()
    await ready()
    expect(screen.getByTestId('cues-save-label').textContent).toBe('Save')
    expect(screen.queryByTestId('cues-save-next-mark')).toBeNull()
    expect(screen.getByTestId('cues-save')).toHaveAccessibleName('Save to rekordbox')
    expect(hoverTooltip(screen.getByTestId('cues-save'))).toEqual('Save to rekordbox⌘S')
  })

  it('folds Discard into an icon between undo and Save, so the whole row fits on one line', async () => {
    setup()
    await ready()
    markAt(bar(64))
    const discardIcon = screen.getByRole('button', { name: 'Discard changes' })
    expect(discardIcon).toHaveAttribute('data-testid', 'cues-discard')
    expect(discardIcon.textContent).toBe('')
    expect(hoverTooltip(discardIcon)).toEqual('Discard changes')
    expect(screen.getByTestId('cues-step-back').nextElementSibling).toBe(discardIcon)
    expect(discardIcon.nextElementSibling).toContainElement(screen.getByTestId('cues-save'))
  })

  it('saves and moves to the next track when that is the remembered way', async () => {
    const onStepTrack = vi.fn()
    const { saveRekordboxCues } = setup(
      READ,
      null,
      undefined,
      {},
      { saveThen: 'next', onStepTrack },
    )
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(onStepTrack).toHaveBeenCalledTimes(1))
    expect(saveRekordboxCues).toHaveBeenCalledTimes(1)
  })

  it('does not move on when the save fails, so the unsaved cues stay in sight', async () => {
    const onStepTrack = vi.fn()
    const { saveRekordboxCues } = setup(
      READ,
      null,
      undefined,
      {},
      { saveThen: 'next', onStepTrack },
    )
    saveRekordboxCues.mockRejectedValue(new Error('locked'))
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(onStepTrack).not.toHaveBeenCalled()
  })

  // The program turns one save down with only a notice, and with the file on a volume that is gone
  // nothing on the track tells it either.
  it('says the save failed when the program turned it down and the track cannot be read, so the cues are not lost', async () => {
    const onStepTrack = vi.fn()
    const { saveRekordboxCues } = setup(
      READ,
      null,
      undefined,
      {},
      { saveThen: 'next', onStepTrack },
    )
    await ready()
    saveRekordboxCues.mockResolvedValue({ skipped: [] })
    window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
      window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async () => null)
      turnDown('Track 103')
    })
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(window.api.cues.settle).toHaveBeenCalled())
    await waitFor(() => expect(keptDrafts().map((d) => d.contentId)).toEqual(['103']))
    expect(onStepTrack).not.toHaveBeenCalled()
  })

  // The DJ may move on by hand while the program writes. Stepping again from wherever the list
  // now sits would skip a track they never saw.
  it('does not move on when another track is open by the time the save lands', async () => {
    const onStepTrack = vi.fn()
    let land: () => void = () => {}
    const { saveRekordboxCues, changeTrack } = setup(
      READ,
      null,
      undefined,
      {},
      { saveThen: 'next', onStepTrack },
    )
    saveRekordboxCues.mockImplementation(
      () => new Promise((r) => (land = () => r({ skipped: [] }))),
    )
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    changeTrack({ contentId: '104', path: '/m/h.wav', label: 'Other' })
    await act(async () => land())
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(onStepTrack).not.toHaveBeenCalled()
  })

  // In "next" a held Enter or a double click would otherwise send a second save of the same
  // track, and step twice once both land.
  it('takes no second save while one is still running', async () => {
    const onStepTrack = vi.fn()
    const { saveRekordboxCues } = setup(
      READ,
      null,
      undefined,
      {},
      { saveThen: 'next', onStepTrack },
    )
    saveRekordboxCues.mockImplementation(() => new Promise(() => {}))
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeDisabled())
    fireEvent.click(screen.getByTestId('cues-save-more'))
    fireEvent.click(screen.getByTestId('cues-save-mode-next'))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(saveRekordboxCues).toHaveBeenCalledTimes(1)
  })

  // A check that only the picked line draws would widen the menu or shift its text when the
  // way changes, so every line keeps the check's room.
  it('keeps the room of the check on both ways, showing it only on the remembered one', async () => {
    setup(READ, null, undefined, {}, { saveThen: 'next' })
    await ready()
    fireEvent.click(screen.getByTestId('cues-save-more'))
    expect(screen.getByTestId('cues-save-mode-next-check')).toBeVisible()
    expect(screen.getByTestId('cues-save-mode-stay-check')).not.toBeVisible()
  })

  // The full program name sits in the body's name and tooltip, so the folded menu only says
  // how to save, in the same short words as in full screen and with no arrow beside them.
  it('reads the ways to save as short words in the folded menu', async () => {
    setup()
    await ready()
    fireEvent.click(screen.getByTestId('cues-save-more'))
    expect(screen.getByTestId('cues-save-mode-stay').textContent).toBe('Save')
    expect(screen.getByTestId('cues-save-mode-next').textContent).toBe('Save and next')
    expect(screen.queryByTestId('cues-save-mode-next-mark')).toBeNull()
  })

  it('remembers the way picked from the menu and saves with it', async () => {
    const onStepTrack = vi.fn()
    const onSaveThen = vi.fn()
    const { saveRekordboxCues } = setup(READ, null, undefined, {}, { onStepTrack, onSaveThen })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save-more'))
    fireEvent.click(screen.getByTestId('cues-save-mode-next'))
    expect(onSaveThen).toHaveBeenCalledWith('next')
    expect(screen.queryByRole('menu')).toBeNull()
    await waitFor(() => expect(onStepTrack).toHaveBeenCalledTimes(1))
    expect(saveRekordboxCues).toHaveBeenCalledTimes(1)
  })

  it('changes the way without saving when nothing changed', async () => {
    const onSaveThen = vi.fn()
    const onStepTrack = vi.fn()
    const { saveRekordboxCues } = setup(READ, null, undefined, {}, { onSaveThen, onStepTrack })
    await ready()
    fireEvent.click(screen.getByTestId('cues-save-more'))
    expect(screen.getByTestId('cues-save-mode-stay')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('cues-save-mode-next')).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(screen.getByTestId('cues-save-mode-next'))
    expect(onSaveThen).toHaveBeenCalledWith('next')
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(saveRekordboxCues).not.toHaveBeenCalled()
    expect(onStepTrack).not.toHaveBeenCalled()
  })

  it('keeps Discard out of the save menu, since throwing changes away is not a way to save', async () => {
    setup()
    await ready()
    markAt(bar(64))
    const discardButton = screen.getByTestId('cues-discard')
    expect(screen.getByTestId('cues-section')).toContainElement(discardButton)
    fireEvent.click(screen.getByTestId('cues-save-more'))
    expect(screen.getByRole('menu')).not.toContainElement(screen.getByTestId('cues-discard'))
  })

  it('offers saving every unsaved track in the save menu only when more than one is unsaved', async () => {
    setup()
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save-more'))
    expect(screen.queryByTestId('cues-save-all')).toBeNull()
    cleanup()
    resetCueSession()
    keepDraft('104', '104|f0|null', startDraft([{ ms: bar(32), kind: 0, color: null }], 'mine'), {
      path: '/m/h.wav',
      label: 'Other',
      fingerprint: 'f0',
    })
    setup()
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save-more'))
    expect(screen.getByRole('menu')).toContainElement(screen.getByTestId('cues-save-all'))
    expect(screen.getByRole('menu')).toContainElement(screen.getByRole('separator'))
  })

  it('takes a track out of To review in the program its cues were saved to, since the DJ has now fixed them there', async () => {
    const reviewReplaced = vi.fn<Api['reviewReplaced']>(async () => null)
    const { saveRekordboxCues } = setup(READ, null, undefined, { reviewReplaced })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await waitFor(() => expect(reviewReplaced).toHaveBeenCalledWith('/m/g.wav', ['rekordbox']))
  })

  // Right after Update the open track is the Tracks item that made the new file: its own path
  // is the download, which To review does not know, so the save must name the program's file.
  it('takes a track replaced in this session out of To review under the file its program lists', async () => {
    const reviewReplaced = vi.fn<Api['reviewReplaced']>(async () => null)
    const { saveRekordboxCues, changeTrack } = setup(READ, null, undefined, { reviewReplaced })
    changeTrack({ contentId: '103', path: '/dl/g.wav', label: 'Gowan', programPath: '/m/g.aiff' })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await waitFor(() => expect(reviewReplaced).toHaveBeenCalledWith('/m/g.aiff', ['rekordbox']))
  })

  it('keeps the track in To review when the save failed, since nothing reached the program', async () => {
    const reviewReplaced = vi.fn<Api['reviewReplaced']>(async () => null)
    const { saveRekordboxCues } = setup(READ, null, undefined, { reviewReplaced })
    saveRekordboxCues.mockRejectedValue(new Error('locked'))
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeInTheDocument())
    expect(reviewReplaced).not.toHaveBeenCalled()
  })

  it('letters a cue placed before A as the new A and saves the old A as B with its CALL untouched, or keeps the pads as they were with the order off', async () => {
    const saved = {
      ...READ,
      cues: [
        { id: 'h', ms: bar(32), kind: 1, color: 5 },
        { id: 'hc', ms: bar(32), kind: 0, color: null },
      ],
    }
    for (const [lettersByTime, newKind, oldKind] of [
      [true, 1, 2],
      [false, 2, 1],
    ] as const) {
      const { saveRekordboxCues } = setup(saved, null, {
        activeCueFlow: 'manual',
        cueLettersByTime: lettersByTime,
      })
      await ready()
      await openFull()
      fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: bar(16) / 1000 })
      fireEvent.mouseUp(window, { clientX: bar(16) / 1000 })
      fireEvent.click(screen.getByTestId('cues-pad-B'))
      fireEvent.click(screen.getByTestId('cues-save'))
      await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
      const { wanted } = saveRekordboxCues.mock.calls[0][0][0]
      expect(wanted).toEqual(
        expect.arrayContaining([
          { id: 'h', ms: bar(32), kind: oldKind, color: 5 },
          { id: 'hc', ms: bar(32), kind: 0, color: null },
          expect.objectContaining({ ms: bar(16), kind: newKind }),
        ]),
      )
      expect(wanted).toHaveLength(3)
      expect(validWantedSet(wanted, saved.cues)).toEqual({ ok: true })
      cleanup()
      resetEditorSections()
      resetCueSession()
    }
  })

  it('keeps Save off while the draft is what rekordbox or the queued save already holds', async () => {
    setup({ ...READ, cues: [{ id: 'd', ms: bar(64), kind: 0, color: null }] })
    await ready()
    expect(screen.getByTestId('cues-save')).toBeDisabled()
  })

  it('deletes the selected hot cue and its CALL with the button or the backspace key', async () => {
    setup()
    await ready()
    markAt(bar(64))
    pick('cue-wave-hot-C', bar(48))
    fireEvent.click(screen.getByTestId('cues-delete'))
    expect(screen.queryByTestId('cue-wave-hot-C')).toBeNull()
    expect(screen.queryByTestId(`cue-wave-call-${bar(48)}`)).toBeNull()
    pick('cue-wave-hot-B', bar(32))
    fireEvent.keyDown(screen.getByTestId('cue-wave'), { key: 'Backspace' })
    expect(screen.queryByTestId('cue-wave-hot-B')).toBeNull()
  })

  it('undoes the last change with cmd Z without letting the metadata undo see the key', async () => {
    setup()
    await ready()
    markAt(bar(64))
    const event = new KeyboardEvent('keydown', {
      key: 'z',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    })
    screen.getByTestId('cue-wave').dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    await waitFor(() => expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull())
  })

  // A Reviewed pressed in the folded editor offers its Undo to ⌘Z. With the keys still on
  // the wave, ⌘Z must take that back first, as in the maximized editor, and only then step
  // the cue draft.
  it('gives cmd Z to a live Reviewed before the cue draft in the folded editor', async () => {
    setup()
    await ready()
    markAt(bar(64))
    const undoReviewed = vi.fn()
    pushActionUndo({ undo: undoReviewed })
    fireEvent.keyDown(screen.getByTestId('cue-wave'), { key: 'z', metaKey: true })
    expect(undoReviewed).toHaveBeenCalledOnce()
    expect(screen.getByTestId('cue-wave-hot-A')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByTestId('cue-wave'), { key: 'z', metaKey: true })
    await waitFor(() => expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull())
    expect(undoReviewed).toHaveBeenCalledOnce()
  })

  it('starts what cmd Z takes back only once the undo before it has ended', async () => {
    setup()
    await ready()
    let finish = (): void => {}
    const older = vi.fn()
    pushActionUndo({ undo: older })
    pushActionUndo({
      undo: () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    })
    fireEvent.keyDown(screen.getByTestId('cue-wave'), { key: 'z', metaKey: true })
    fireEvent.keyDown(screen.getByTestId('cue-wave'), { key: 'z', metaKey: true })
    expect(older).not.toHaveBeenCalled()
    finish()
    await waitFor(() => expect(older).toHaveBeenCalledOnce())
  })

  const undoKey = () =>
    fireEvent.keyDown(screen.getByTestId('cue-wave'), { key: 'z', metaKey: true })
  const redoKey = () =>
    fireEvent.keyDown(screen.getByTestId('cue-wave'), { key: 'z', metaKey: true, shiftKey: true })
  // Each mark is one hot cue with this flow, so the cues on the wave count the steps left.
  const setupOneByOne = () => setup(READ, null, { activeCueFlow: ONE_AT_32.id })
  const hots = () => screen.queryAllByTestId(/^cue-wave-hot-/).length

  // The pile remembers steps for as long as the app is open: a track the DJ removed long ago
  // would come back while they place cues.
  it('⌘Z in the editor never brings back what was done before it opened', async () => {
    const removedBefore = vi.fn()
    pushActionUndo({ undo: removedBefore })
    setupOneByOne()
    await ready()
    undoKey()
    markAt(bar(64))
    undoKey()
    undoKey()
    expect(hots()).toBe(0)
    expect(removedBefore).not.toHaveBeenCalled()
  })

  it('a cue added after Reviewed is undone before it, and Reviewed right after', async () => {
    const reviewed = vi.fn()
    setupOneByOne()
    await ready()
    pushActionUndo({ undo: reviewed })
    markAt(bar(64))
    undoKey()
    expect(hots()).toBe(0)
    expect(reviewed).not.toHaveBeenCalled()
    undoKey()
    expect(reviewed).toHaveBeenCalledOnce()
  })

  it('Reviewed pressed between two cues is undone between them', async () => {
    const reviewed = vi.fn()
    setupOneByOne()
    await ready()
    markAt(bar(64))
    pushActionUndo({ undo: reviewed })
    markAt(bar(120))
    expect(hots()).toBe(2)
    undoKey()
    expect(hots()).toBe(1)
    expect(reviewed).not.toHaveBeenCalled()
    undoKey()
    expect(reviewed).toHaveBeenCalledOnce()
    expect(hots()).toBe(1)
    undoKey()
    expect(hots()).toBe(0)
  })

  // A redone cue is what the DJ did last, wherever it stood before it was undone.
  it('a cue brought back with ⇧⌘Z after Reviewed is undone before it', async () => {
    const reviewed = vi.fn()
    setupOneByOne()
    await ready()
    markAt(bar(64))
    undoKey()
    pushActionUndo({ undo: reviewed })
    redoKey()
    expect(hots()).toBe(1)
    undoKey()
    expect(hots()).toBe(0)
    expect(reviewed).not.toHaveBeenCalled()
  })

  // Full screen is drawn elsewhere on the page, so the whole section mounts anew there with the
  // draft kept: the DJ is still on the same track and nothing of the order may change.
  it('keeps the order of ⌘Z when the section mounts anew on full screen', async () => {
    const before = vi.fn()
    const reviewed = vi.fn()
    pushActionUndo({ undo: before })
    const { mountAnew } = setupOneByOne()
    await ready()
    markAt(bar(64))
    pushActionUndo({ undo: reviewed })
    await waitFor(() => expect(unsavedCueTracks().has('103')).toBe(true))
    mountAnew()
    await ready()
    expect(hots()).toBe(1)
    undoKey()
    expect(reviewed).toHaveBeenCalledOnce()
    expect(hots()).toBe(1)
    undoKey()
    expect(hots()).toBe(0)
    undoKey()
    expect(before).not.toHaveBeenCalled()
  })

  it('leaves alone what was done on another track, even once the DJ is back on the first', async () => {
    const elsewhere = vi.fn()
    const { changeTrack } = setupOneByOne()
    await ready()
    changeTrack({ contentId: '104', path: '/m/h.wav', label: 'Hollow' })
    await ready()
    pushActionUndo({ undo: elsewhere })
    changeTrack({ contentId: '103', path: '/m/g.wav', label: 'Gowan' })
    await ready()
    undoKey()
    expect(elsewhere).not.toHaveBeenCalled()
  })

  it('leaves alone what was done with the editor closed, once the same track opens again', async () => {
    const meanwhile = vi.fn()
    const { unmount } = setupOneByOne()
    await ready()
    unmount()
    await act(async () => {})
    pushActionUndo({ undo: meanwhile })
    setupOneByOne()
    await ready()
    undoKey()
    expect(meanwhile).not.toHaveBeenCalled()
  })

  // Folded there is no cue editor, though the section stays with the track: what the DJ does
  // meanwhile was done outside it.
  it('leaves alone what was done with the section folded, once it is unfolded', async () => {
    const removedMeanwhile = vi.fn()
    const { fold, unfold } = setupOneByOne()
    await ready()
    fold()
    foldEnds()
    expect(screen.queryByTestId('cue-wave')).toBeNull()
    pushActionUndo({ undo: removedMeanwhile })
    unfold()
    await ready()
    undoKey()
    expect(removedMeanwhile).not.toHaveBeenCalled()
  })

  it('leaves alone a tag edited while the section was folded, and takes back one edited since', async () => {
    let editedAt = 0
    const undone = vi.fn()
    const undoTags = (floor: number) => {
      if (editedAt <= floor) return false
      undone()
      return true
    }
    const { fold, unfold } = setup(
      READ,
      null,
      undefined,
      {},
      { tagUndo: { undo: undoTags, redo: () => false, unanswered: () => {} } },
    )
    await ready()
    fold()
    foldEnds()
    expect(screen.queryByTestId('cue-wave')).toBeNull()
    editedAt = nextStepAt()
    unfold()
    await ready()
    undoKey()
    expect(undone).not.toHaveBeenCalled()
    editedAt = nextStepAt()
    undoKey()
    expect(undone).toHaveBeenCalledOnce()
  })

  // A save leaves the draft no step to go back and mounts the editor anew. What the DJ did in
  // here before saving is still theirs to take back.
  it('still reaches a Reviewed from before a save, and nothing from before the editor opened', async () => {
    const before = vi.fn()
    const reviewed = vi.fn()
    pushActionUndo({ undo: before })
    const { saveRekordboxCues } = setupOneByOne()
    await ready()
    pushActionUndo({ undo: reviewed })
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledOnce())
    await waitFor(() => expect(unsavedCueTracks().size).toBe(0))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeDisabled())
    undoKey()
    expect(reviewed).toHaveBeenCalledOnce()
    expect(hots()).toBe(1)
    undoKey()
    expect(before).not.toHaveBeenCalled()
  })

  describe('⌘Z pressed while an undo is still writing', () => {
    const slowUndo = () => {
      let finish = (): void => {}
      pushActionUndo({
        undo: () =>
          new Promise<void>((resolve) => {
            finish = resolve
          }),
      })
      return () => act(async () => finish())
    }

    it('takes one cue a press once its turn comes', async () => {
      setupOneByOne()
      await ready()
      markAt(bar(64))
      markAt(bar(120))
      markAt(bar(160))
      expect(hots()).toBe(3)
      const finish = slowUndo()
      undoKey()
      undoKey()
      undoKey()
      expect(hots()).toBe(3)
      await finish()
      expect(hots()).toBe(1)
    })

    it('leaves alone a cue placed after the press', async () => {
      setupOneByOne()
      await ready()
      markAt(bar(64))
      const finish = slowUndo()
      undoKey()
      undoKey()
      markAt(bar(120))
      await finish()
      expect(hots()).toBe(2)
    })

    it('goes before a ⇧⌘Z pressed after it, and the next ⌘Z takes back what that one brought', async () => {
      setupOneByOne()
      await ready()
      markAt(bar(64))
      const finish = slowUndo()
      undoKey()
      undoKey()
      redoKey()
      await finish()
      expect(hots()).toBe(1)
      const finishAgain = slowUndo()
      undoKey()
      undoKey()
      redoKey()
      undoKey()
      await finishAgain()
      expect(hots()).toBe(0)
    })

    // The save leaves the draft no step, and the Reviewed under that cue is not what the DJ asked
    // for.
    it.each([
      ['saved', () => fireEvent.click(screen.getByTestId('cues-save'))],
      ['discarded', discard],
    ])(
      'takes back nothing older when the cue it was for is %s meanwhile, and the next press goes on',
      async (_, leaveNoStep) => {
        const reviewed = vi.fn()
        setupOneByOne()
        await ready()
        const finish = slowUndo()
        undoKey()
        pushActionUndo({ undo: reviewed })
        markAt(bar(64))
        undoKey()
        leaveNoStep()
        await waitFor(() => expect(unsavedCueTracks().size).toBe(0))
        await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeDisabled())
        await finish()
        expect(reviewed).not.toHaveBeenCalled()
        undoKey()
        expect(reviewed).toHaveBeenCalledOnce()
      },
    )

    it('takes back the Reviewed with a press from after the save, whatever the save left undone', async () => {
      const reviewed = vi.fn()
      setupOneByOne()
      await ready()
      const finish = slowUndo()
      undoKey()
      pushActionUndo({ undo: reviewed })
      markAt(bar(64))
      markAt(bar(120))
      undoKey()
      fireEvent.click(screen.getByTestId('cues-save'))
      await waitFor(() => expect(unsavedCueTracks().size).toBe(0))
      await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeDisabled())
      undoKey()
      await finish()
      expect(reviewed).toHaveBeenCalledOnce()
    })

    it('changes no cue of the track the DJ moved to meanwhile', async () => {
      const { changeTrack } = setupOneByOne()
      await ready()
      markAt(bar(64))
      const finish = slowUndo()
      undoKey()
      undoKey()
      changeTrack({ contentId: '104', path: '/m/h.wav', label: 'Hollow' })
      await ready()
      markAt(bar(64))
      expect(hots()).toBe(1)
      await finish()
      expect(hots()).toBe(1)
    })
  })

  // Clearing every cue sat among the flows in the flow menu, where a pick meant to change
  // the mode could wipe the track. It is a button of its own in the row beside undo.
  it('clears every cue but the loops from the trash button in the row, keeps the flow, and cmd Z restores', async () => {
    const loop = { id: 'l', ms: bar(32), kind: 1, color: 1, loop: true }
    setup({ ...READ, cues: [loop, { id: 'h', ms: bar(64), kind: 2, color: 1 }] })
    await ready()
    expect(screen.getByTestId('cue-wave-hot-B')).toBeInTheDocument()
    const clear = within(screen.getByTestId('cues-folded-row')).getByTestId('cues-clear-all')
    expect(clear).toHaveAccessibleName('Clear all cues')
    fireEvent.click(clear)
    expect(screen.queryByTestId('cue-wave-hot-B')).toBeNull()
    expect(screen.getByTestId('cue-wave-hot-A')).toBeInTheDocument()
    expect(screen.getByTestId('cues-flow')).toHaveAccessibleName('Flow: My flow')
    expect(discardOffered()).toBe(true)
    fireEvent.keyDown(screen.getByTestId('cue-wave'), { key: 'z', metaKey: true })
    await waitFor(() => expect(screen.getByTestId('cue-wave-hot-B')).toBeInTheDocument())
  })

  it('disables the clear button when the draft has no cue to remove', async () => {
    setup({ ...READ, cues: [{ id: 'l', ms: bar(32), kind: 1, color: 1, loop: true }] })
    await ready()
    expect(screen.getByTestId('cues-clear-all')).toBeDisabled()
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    expect(discardOffered()).toBe(false)
  })

  it('recolours a hot cue from rekordbox picker', async () => {
    setup()
    await ready()
    markAt(bar(64))
    pick('cue-wave-hot-A', bar(16))
    expect(screen.queryByTestId('cue-palette')).toBeNull()
    fireEvent.click(screen.getByTestId('cues-colour'))
    fireEvent.click(screen.getByTestId('cue-palette-5'))
    expect(screen.queryByTestId('cue-palette')).toBeNull()
    expect(screen.getByTestId('cue-wave-hot-A')).toHaveStyle({ backgroundColor: '#50b4ff' })
    expect(screen.queryByTestId('cues-letter')).toBeNull()
  })

  it('shows no colour for a selected CALL, since rekordbox lets neither change', async () => {
    setup()
    await ready()
    markAt(bar(64))
    pick(`cue-wave-call-${bar(64)}`, bar(64))
    expect(screen.getByTestId('cues-delete')).toBeInTheDocument()
    expect(screen.queryByTestId('cues-colour')).toBeNull()
  })

  it('floats the colour picker over the editor and closes it with Escape without leaving the section', async () => {
    setup()
    await ready()
    markAt(bar(64))
    pick('cue-wave-hot-A', bar(16))
    fireEvent.click(screen.getByTestId('cues-colour'))
    const reachedWindow = vi.fn()
    window.addEventListener('keydown', reachedWindow)
    fireEvent.keyDown(document, { key: 'Escape' })
    window.removeEventListener('keydown', reachedWindow)
    expect(screen.queryByTestId('cue-palette')).toBeNull()
    expect(reachedWindow).not.toHaveBeenCalled()
  })

  it('closes the floating colour picker on a click outside it', async () => {
    setup()
    await ready()
    markAt(bar(64))
    pick('cue-wave-hot-A', bar(16))
    fireEvent.click(screen.getByTestId('cues-colour'))
    fireEvent.mouseDown(screen.getByTestId('cues-delete'))
    expect(screen.queryByTestId('cues-colour-popover')).toBeNull()
  })

  it('adds a hot cue from the right-click menu on the first free letter in the default colour', async () => {
    setup()
    await ready()
    await openFull()
    fireEvent.contextMenu(screen.getByTestId('cue-wave'), { clientX: bar(10) / 1000, clientY: 30 })
    fireEvent.click(screen.getByTestId('cues-menu-add-hot'))
    expect(screen.getByTestId('cue-wave-hot-A')).toHaveStyle({ backgroundColor: '#28e214' })
    expect(screen.queryByTestId('cues-menu')).toBeNull()
  })

  // A file that starts a few ms into its first kick shows that kick's line at 0, but a cue
  // put there jumped to the second line: the line was only drawn, never offered to snap to.
  // A DJ could neither place the A on the first downbeat by hand nor have a flow put it there.
  it('places a cue on the line drawn at 0 for a first kick the file cut off', async () => {
    const cut = Array.from({ length: 900 }, (_, i) => ({
      ms: 397 + i * 403,
      beat: ((i + 1) % 4) + 1,
    }))
    setup({ ...READ, grid: cut }, null, { cueQuantize: 'bar' })
    await ready()
    await openFull()
    fireEvent.contextMenu(screen.getByTestId('cue-wave'), { clientX: 0, clientY: 30 })
    fireEvent.click(screen.getByTestId('cues-menu-add-call'))
    expect(screen.getByTestId('cue-wave-call-0')).toBeInTheDocument()
  })

  it('marks a drop from the menu and adds a lone CALL from the menu', async () => {
    setup()
    await ready()
    await openFull()
    fireEvent.contextMenu(screen.getByTestId('cue-wave'), { clientX: bar(64) / 1000, clientY: 30 })
    expect(screen.getByTestId('cues-menu-mark-drop')).toHaveTextContent('Place the flow here')
    fireEvent.click(screen.getByTestId('cues-menu-mark-drop'))
    expect(screen.getByTestId('cue-wave-hot-C')).toBeInTheDocument()
    fireEvent.contextMenu(screen.getByTestId('cue-wave'), {
      clientX: bar(100) / 1000,
      clientY: 30,
    })
    fireEvent.click(screen.getByTestId('cues-menu-add-call'))
    expect(screen.getByTestId(`cue-wave-call-${bar(100)}`)).toBeInTheDocument()
    expect(screen.queryByTestId('cue-wave-hot-D')).toBeNull()
  })

  it('closes the menu with Escape or a click elsewhere without adding anything', async () => {
    setup()
    await ready()
    await openFull()
    fireEvent.contextMenu(screen.getByTestId('cue-wave'), { clientX: bar(10) / 1000, clientY: 30 })
    expect(screen.getByTestId('cues-menu')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('cues-menu')).toBeNull()
    fireEvent.contextMenu(screen.getByTestId('cue-wave'), { clientX: bar(10) / 1000, clientY: 30 })
    expect(screen.getByTestId('cues-menu')).toBeInTheDocument()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByTestId('cues-menu')).toBeNull()
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
  })

  it('offers no hot cue in the menu once the 8 letters are taken', async () => {
    const full = [1, 2, 3, 5, 6, 7, 8, 9].map((kind, i) => ({
      id: `h${kind}`,
      ms: bar(10 + i * 10),
      kind,
      color: 1,
    }))
    setup({ ...READ, cues: full })
    await ready()
    await openFull()
    fireEvent.contextMenu(screen.getByTestId('cue-wave'), { clientX: bar(5) / 1000, clientY: 30 })
    expect(screen.getByTestId('cues-menu-add-hot')).toHaveAttribute('aria-disabled', 'true')
  })

  // The folded row's Play shows the track is coming while the file is still on its way (a NAS
  // can take seconds), and a second press still cancels it.
  it('turns the folded Play into a spinner while the track has not sounded yet', async () => {
    setup()
    await ready()
    const play = within(screen.getByTestId('cues-folded-row')).getByTestId('cues-play')
    fireEvent.click(play)
    expect(screen.queryByTestId('cues-play-spinner')).toBeNull()
    await waitFor(() => expect(play).toHaveAttribute('aria-busy', 'true'))
    expect(within(play).getByTestId('cues-play-spinner')).toBeInTheDocument()
    fireEvent.click(play)
    expect(play).toHaveAccessibleName('Play')
    expect(play).not.toHaveAttribute('aria-busy')
    expect(screen.queryByTestId('cues-play-spinner')).toBeNull()
  })

  it('puts the waves first and the row with a short Guardar under them while folded, the flow up in the header', async () => {
    setup()
    await ready()
    const order = screen
      .getByTestId('cue-wave')
      .compareDocumentPosition(screen.getByTestId('cues-folded-row'))
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByTestId('cues-folded-row')).not.toContainElement(
      screen.getByTestId('cues-flow'),
    )
    expect(screen.getByTestId('cues-folded-row')).toContainElement(screen.getByTestId('cues-save'))
    expect(screen.getByTestId('cues-save-label').textContent).toBe('Save')
    expect(screen.getByTestId('cues-save')).toHaveAccessibleName('Save to rekordbox')
  })

  it('offers Descartar only once there is something to discard', async () => {
    setup()
    await ready()
    expect(discardOffered()).toBe(false)
    markAt(bar(64))
    expect(discardOffered()).toBe(true)
    discard()
    await waitFor(() => expect(discardOffered()).toBe(false))
  })

  it('does not take the drop away when the click that adds another lands on it', async () => {
    setup()
    await ready()
    markAt(bar(64))
    markAt(bar(64))
    expect(screen.getByTestId(`cue-wave-call-${bar(64)}`)).toBeInTheDocument()
  })

  it('places with the flow picked from the list before anything is placed', async () => {
    setup()
    await ready()
    await openFull()
    chooseFlow('one-at-32')
    markAt(bar(64))
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain(
      `${(bar(32) / 400000) * 100}%`,
    )
    expect(screen.queryByTestId('cue-wave-hot-B')).toBeNull()
  })

  it('follows a flow chosen in Settings while the editor is open, keeping the draft and using it for the next drop', async () => {
    const { changeSettings } = setup(READ, null, { activeCueFlow: 'mine' })
    await ready()
    markAt(bar(64))
    expect(screen.getByTestId('cue-wave-hot-C')).toBeInTheDocument()
    changeSettings({ activeCueFlow: 'one-at-32' })
    await waitFor(() =>
      expect(screen.getByTestId('cues-flow')).toHaveAccessibleName('Flow: One cue at 32'),
    )
    expect(screen.getByTestId('cue-wave-hot-C')).toBeInTheDocument()
    markAt(bar(160))
    expect(
      screen
        .getAllByTestId(/^cue-wave-hot-/)
        .some((el) => el.style.left.includes(`${(bar(128) / 400000) * 100}%`)),
    ).toBe(true)
  })

  it('shows the bundled flow in the flow list once the flow picked there is deleted in Settings', async () => {
    const { changeSettings } = setup()
    await ready()
    chooseFlow('calls-only')
    changeSettings({ cueFlows: [MY_FLOW, ONE_AT_32] })
    await waitFor(() =>
      expect(screen.getByTestId('cues-flow')).toHaveAttribute('aria-label', 'Flow: Mix in 64'),
    )
  })

  it('lists only the bundled flows for a new DJ, Entrada y drop already chosen', async () => {
    setup(READ, null, { cueFlows: undefined, activeCueFlow: undefined })
    await ready()
    expect(screen.getByTestId('cues-flow')).toHaveAccessibleName('Flow: Start and drop')
    fireEvent.click(screen.getByTestId('cues-flow'))
    const names = within(screen.getByTestId('cues-flow-listbox'))
      .getAllByRole('option')
      .map(optionName)
    expect(names).toEqual([
      'Drops only',
      'rekordbox phrases',
      'Mix in 32',
      'Mix in 64',
      'After the drop',
      'Start and drop',
      'Start and way out',
      'Mix in 64 ×3',
      'Manual',
    ])
  })

  it('lists two flows that share a name apart and picks the one chosen, since flows are told apart by id', async () => {
    const twin: CueFlow = { ...ONE_AT_32, id: 'twin', name: 'Subidón' }
    const { onFlow } = setup(READ, null, {
      cueFlows: [{ ...MY_FLOW, name: 'Subidón' }, twin],
      activeCueFlow: 'mine',
    })
    await ready()
    await openFull()
    fireEvent.click(screen.getByTestId('cues-flow'))
    const names = within(screen.getByTestId('cues-flow-listbox'))
      .getAllByRole('option')
      .map(optionName)
    expect(names.filter((n) => n === 'Subidón')).toHaveLength(2)
    fireEvent.click(screen.getByTestId('cues-flow-option-twin'))
    expect(onFlow).toHaveBeenLastCalledWith('twin')
    markAt(bar(64))
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain(
      `${(bar(32) / 400000) * 100}%`,
    )
  })

  // A DJ tells the flows apart by what they place, not by reading their rules: each row draws
  // what its flow places on one example track, from the same plan Auto marcar runs.
  describe('the flow picker', () => {
    const openBundled = async (full = false) => {
      const out = setup(READ, null, { cueFlows: undefined, activeCueFlow: undefined })
      await ready()
      if (full) await openFull()
      fireEvent.click(screen.getByTestId('cues-flow'))
      return out
    }
    const row = (id: string) => screen.getByTestId(`cues-flow-option-${id}`)
    const at = (els: HTMLElement[]) => els.map((el) => Number(el.getAttribute('data-ms')))
    const hots = (id: string) =>
      within(row(id))
        .queryAllByTestId(new RegExp(`^cues-flow-option-${id}-hot-`))
        .map((el) => [el.textContent, Number(el.getAttribute('data-ms')), el.getAttribute('fill')])
    const BAR = 1875

    it.each([false, true])(
      'draws on the example track what each shipped flow places, maximized %s',
      async (full) => {
        await openBundled(full)
        const calls = (id: string) =>
          at(within(row(id)).queryAllByTestId(`cues-flow-option-${id}-call`))
        expect(calls('solo-drops')).toEqual([120000, 255000])
        expect(hots('solo-drops')).toEqual([])
        expect(hots('frases-rekordbox')).toEqual([['A', 300000, hotCueColor(42)]])
        expect(hots('entrada-y-salida')).toEqual([
          ['A', 0, hotCueColor(32)],
          ['B', 120000 - 16 * BAR, hotCueColor(22)],
          ['C', 255000 - 16 * BAR, hotCueColor(22)],
          ['D', 300000, hotCueColor(42)],
        ])
        for (const f of BUNDLED_FLOWS) {
          const plan = flowTimeline(f, CUE_SLOTS.rekordbox)
          expect(calls(f.id), f.id).toEqual(plan.calls)
          expect(
            hots(f.id).map(([letter, ms]) => [letter, ms]),
            f.id,
          ).toEqual(plan.hots.map((h) => [cueLetter(h.kind), h.ms]))
        }
      },
    )

    it('draws the CALLs in the colour of a CALL whatever the flow', async () => {
      await openBundled()
      const fills = within(row('mix-in-3x64'))
        .getAllByTestId('cues-flow-option-mix-in-3x64-call')
        .map((el) => el.getAttribute('fill'))
      expect(new Set(fills)).toEqual(new Set([MEMORY_CUE_COLOR]))
    })

    it('says how many CALLs and hot cues each flow places', async () => {
      await openBundled()
      expect(screen.getByTestId('cues-flow-option-mix-in-3x64-calls')).toHaveTextContent('8')
      expect(screen.getByTestId('cues-flow-option-mix-in-3x64-hots')).toHaveTextContent('6')
      expect(screen.getByTestId('cues-flow-option-solo-drops-hots')).toHaveTextContent('0')
    })

    // The drawing is for the eye: a screen reader hears the name, the line and the two
    // counts, never thirteen marks one after another.
    it('names each row by the flow, its line and its counts in words, and hides the drawing', async () => {
      await openBundled()
      expect(row('entrada-y-salida')).toHaveAccessibleName(
        'Start and way out. Start, before the drop and where the outro starts. 2 CALLs, 4 hot cues',
      )
      expect(row('solo-drops')).toHaveAccessibleName(
        'Drops only. A CALL on each drop. 2 CALLs, 0 hot cues',
      )
      expect(screen.getByTestId('cues-flow-option-entrada-y-salida-timeline')).toHaveAttribute(
        'aria-hidden',
        'true',
      )
    })

    // Serato takes no CALL beside a hot cue: the countdown of Mix in 64 ×3 places its six hot
    // cues and only the CALLs on the drops there, and the picker says so.
    it('draws and counts what the flow places in the program of the track being edited', async () => {
      const SERATO = 'serato:/m/g.wav'
      setup(
        { ...READ, contentId: SERATO },
        null,
        { cueFlows: undefined, activeCueFlow: undefined },
        {},
        { cue: { contentId: SERATO, path: '/m/g.wav', label: 'Gowan' } },
      )
      await ready()
      fireEvent.click(screen.getByTestId('cues-flow'))
      expect(screen.getByTestId('cues-flow-option-mix-in-3x64-calls')).toHaveTextContent('2')
      expect(screen.getByTestId('cues-flow-option-mix-in-3x64-hots')).toHaveTextContent('6')
      expect(row('mix-in-3x64')).toHaveAccessibleName(
        'Mix in 64 ×3. 16, 32 and 48 bars before. 2 CALLs, 6 hot cues',
      )
    })

    // Traktor has seven hot cue letters: a flow asking for eight places seven there, and the
    // row draws and counts the seven, never the eight it asked for.
    it('counts only the hot cues the program holds for a flow that asks for more', async () => {
      const TRAKTOR = 'traktor:HD/:m/:e.wav'
      const eight: CueFlow = {
        ...ONE_AT_32,
        id: 'eight',
        name: 'Ocho',
        rules: [{ ...ONE_AT_32.rules[0], bars: 8, repeat: 4, when: 'always' }],
      }
      setup(
        { ...READ, contentId: TRAKTOR },
        null,
        { cueFlows: [eight], activeCueFlow: 'eight' },
        {},
        { cue: { contentId: TRAKTOR, path: '/m/e.wav', label: 'Gowan' } },
      )
      await ready()
      fireEvent.click(screen.getByTestId('cues-flow'))
      expect(screen.getByTestId('cues-flow-option-eight-hots')).toHaveTextContent('7')
      expect(screen.getAllByTestId(/^cues-flow-option-eight-hot-/)).toHaveLength(7)
      expect(row('eight')).toHaveAccessibleName('Ocho. 2 CALLs, 7 hot cues')
    })

    it('names a flow of the DJ by its name and counts, with no line it could not keep', async () => {
      setup(READ, null, {
        cueFlows: [{ ...ONE_AT_32, id: 'own', name: 'Subidón' }],
        activeCueFlow: 'own',
      })
      await ready()
      fireEvent.click(screen.getByTestId('cues-flow'))
      expect(row('own')).toHaveAccessibleName('Subidón. 2 CALLs, 2 hot cues')
      expect(at(screen.getAllByTestId(/^cues-flow-option-own-hot-/))).toEqual([
        120000 - 32 * BAR,
        255000 - 32 * BAR,
      ])
    })

    // Outside rekordbox no program analyses phrases, so the outro mark never comes there.
    it('tags the flows whose outro mark needs rekordbox’s phrases, and only those', async () => {
      await openBundled()
      const tagged = BUNDLED_FLOWS.filter(
        (f) => screen.queryByTestId(`cues-flow-option-${f.id}-tag-rekordbox`) !== null,
      ).map((f) => f.id)
      expect(tagged).toEqual(['frases-rekordbox', 'entrada-y-salida'])
      expect(row('frases-rekordbox')).toHaveAccessibleDescription(
        "Marks on phrases, like the outro's, need rekordbox's phrase analysis",
      )
      expect(row('mix-in')).not.toHaveAccessibleDescription(/rekordbox/)
    })

    it('opens on the flow in use, walks the rows with the arrows and picks the one clicked', async () => {
      const { onFlow } = setup(READ, null, { cueFlows: undefined, activeCueFlow: undefined })
      await ready()
      fireEvent.keyDown(screen.getByTestId('cues-flow'), { key: 'ArrowDown' })
      expect(row('entrada-y-drop')).toHaveFocus()
      fireEvent.keyDown(screen.getByTestId('cues-flow-listbox'), { key: 'ArrowDown' })
      expect(row('entrada-y-salida')).toHaveFocus()
      fireEvent.keyDown(screen.getByTestId('cues-flow-listbox'), { key: 'ArrowUp' })
      fireEvent.keyDown(screen.getByTestId('cues-flow-listbox'), { key: 'ArrowUp' })
      expect(row('despues-del-drop')).toHaveFocus()
      fireEvent.click(row('despues-del-drop'))
      expect(onFlow).toHaveBeenLastCalledWith('despues-del-drop')
      expect(screen.getByTestId('cues-flow')).toHaveAccessibleName('Flow: After the drop')
    })
  })

  it('names the bundled flows in the flow list instead of showing them blank', async () => {
    setup()
    await ready()
    fireEvent.click(screen.getByTestId('cues-flow'))
    const names = within(screen.getByTestId('cues-flow-listbox'))
      .getAllByRole('option')
      .map(optionName)
    expect(names).toEqual([
      'Drops only',
      'rekordbox phrases',
      'Mix in 32',
      'Mix in 64',
      'After the drop',
      'Start and drop',
      'Start and way out',
      'Mix in 64 ×3',
      'My flow',
      'One cue at 32',
      'CALL only',
      'Manual',
    ])
  })

  it('reads Flujo and the flow name on the full-screen selector, lists Manual apart after the flows and saves the pick', async () => {
    const { onFlow } = setup()
    await ready()
    await openFull()
    const trigger = screen.getByTestId('cues-flow')
    expect(within(trigger).getByText('Flow')).toBeInTheDocument()
    expect(trigger).toHaveAccessibleName('Flow: My flow')
    fireEvent.click(trigger)
    expect(screen.getAllByTestId('cues-flow-separator')[0].nextElementSibling).toBe(
      screen.getByTestId('cues-flow-option-manual'),
    )
    fireEvent.click(screen.getByTestId('cues-flow-option-manual'))
    expect(onFlow).toHaveBeenCalledWith('manual')
    expect(screen.getByTestId('cues-flow')).toHaveAccessibleName('Flow: Manual')
  })

  it('says no click hint in full screen either, where Marcar aquí places the flow at the playhead', async () => {
    setup()
    await ready()
    await openFull()
    expect(screen.queryByTestId('cues-place-hint')).toBeNull()
    expect(screen.queryAllByTestId(/^cue-wave-(hot|call)-/)).toHaveLength(0)
    markAt(bar(64))
    expect(screen.getByTestId(`cue-wave-call-${bar(64)}`)).toBeInTheDocument()
    expect(screen.getByTestId('cue-wave-hot-C')).toBeInTheDocument()
  })

  it('takes the whole placement away with one ⌘Z', async () => {
    setup()
    await ready()
    markAt(bar(64))
    fireEvent.keyDown(screen.getByTestId('cue-wave'), { key: 'z', metaKey: true })
    expect(screen.queryAllByTestId(/^cue-wave-(hot|call)-/)).toHaveLength(0)
  })

  it('moves the playhead with a folded click in Manual and places nothing, with no hint', async () => {
    setup(READ, null, { activeCueFlow: 'manual' })
    await ready()
    expect(screen.queryByTestId('cues-place-hint')).toBeNull()
    playheadAt(bar(64))
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'false')
    expect(screen.getByTestId('cues-position')).toHaveTextContent('2:08.0')
    expect(screen.queryAllByTestId(/^cue-wave-(hot|call)-/)).toHaveLength(0)
  })

  it('puts the playhead on a cue a notice sends the DJ to, once that track is the one open', async () => {
    const { changeTrack } = setup()
    await ready()
    act(() => focusCue({ contentId: '104', ms: bar(64) }))
    expect(screen.getByTestId('cues-position')).toHaveTextContent('0:00.0')
    changeTrack({ contentId: '104', path: '/m/h.wav', label: 'Hold' })
    await waitFor(() => expect(screen.getByTestId('cues-position')).toHaveTextContent('2:08.0'))
  })

  it('places a second point with a second click, each with its own cues', async () => {
    setup(READ, null, { activeCueFlow: 'one-at-32' })
    await ready()
    markAt(bar(64))
    markAt(bar(160))
    expect(screen.getByTestId(`cue-wave-call-${bar(64)}`)).toBeInTheDocument()
    expect(screen.getByTestId(`cue-wave-call-${bar(160)}`)).toBeInTheDocument()
    expect(screen.getAllByTestId(/^cue-wave-hot-/)).toHaveLength(2)
  })

  it('places a flow that leaves the point unmarked without a CALL there, and a second click places again', async () => {
    const quiet: CueFlow = { ...ONE_AT_32, id: 'quiet', markPoint: false }
    setup(READ, null, { cueFlows: [MY_FLOW, quiet], activeCueFlow: 'quiet' })
    await ready()
    markAt(bar(64))
    markAt(bar(160))
    expect(screen.queryByTestId(`cue-wave-call-${bar(64)}`)).toBeNull()
    expect(screen.getAllByTestId(/^cue-wave-hot-/)).toHaveLength(2)
  })

  it('draws the whole result of a flow that does not depend on the point at the playhead and places it all with one mark, as no Aplicar exists any more', async () => {
    const chorus: CueFlow = {
      id: 'chorus',
      name: 'Estribillos',
      markPoint: false,
      rules: [
        {
          from: 'chorus',
          direction: 'back',
          bars: 0,
          repeat: 1,
          when: 'always',
          place: 'hot',
          color: { fixed: 5 },
        },
      ],
    }
    setup(
      {
        ...READ,
        phrases: [
          { ms: bar(64), kind: 'chorus' },
          { ms: bar(128), kind: 'chorus' },
        ],
      },
      null,
      { cueFlows: [MY_FLOW, chorus], activeCueFlow: 'chorus' },
    )
    await ready()
    expect(screen.queryAllByTestId(/^cue-wave-hot-/)).toHaveLength(0)
    hoverAt(bar(200))
    expect(screen.getAllByTestId(/^cue-wave-ghost-hot-/)).toHaveLength(2)
    markAt(bar(200))
    expect(screen.getAllByTestId(/^cue-wave-hot-/)).toHaveLength(2)
    expect(screen.queryByTestId(`cue-wave-call-${bar(200)}`)).toBeNull()
  })

  const previewed = () =>
    [
      ...new Set(
        screen
          .queryAllByTestId(/^cue-(wave|detail)-ghost-(hot|call)-/)
          .map((el) => el.dataset.testid?.replace(/^cue-(wave|detail)-ghost-/, '')),
      ),
    ].sort()
  const placed = () =>
    screen
      .queryAllByTestId(/^cue-wave-(hot|call)-/)
      .map((el) => el.dataset.testid?.replace(/^cue-wave-/, ''))
      .sort()
  const marks = (re: RegExp) =>
    screen
      .queryAllByTestId(re)
      .map((el) => `${el.dataset.testid?.replace('ghost-', '')} ${el.style.left}`)
      .sort()
  const hoverAt = (ms: number) => {
    playheadAt(ms)
    fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: 200 })
  }

  it('draws on hover what a click would place with Mi flujo, see-through, and the click places exactly that', async () => {
    setup()
    await ready()
    hoverAt(bar(64))
    const shown = previewed()
    expect(shown).toHaveLength(7)
    expect(placed()).toEqual([])
    markAt(bar(64))
    expect(placed()).toEqual(shown)
    expect(previewed()).toEqual([])
  })

  it('draws only the CALL of the point and the hot cue 32 bars before with Una cue a 32', async () => {
    setup(READ, null, { activeCueFlow: 'one-at-32' })
    await ready()
    hoverAt(bar(64))
    expect(previewed()).toEqual([`call-${bar(64)}`, 'hot-A'])
  })

  // At the window's minimum width "Raster anpassen" and "Auto-Markieren" side by side are
  // wider than the folded header, and Auto-Markieren ran past the panel's edge. They wrap
  // onto a second line instead, in every language.
  it('lets the folded header controls wrap instead of running past the panel edge', async () => {
    setup()
    await ready()
    expect(screen.getByTestId('cues-flow-menu')).toHaveAttribute('data-wrap', 'true')
  })

  // Two points leave two letters. The ghost drew the third point's three hot cues, the ones that
  // would not fit dimmed and dashed, and read as an offer to place three.
  it('offers at the playhead only the hot cues the letters left can take, with none drawn as dropped and no count, folded or full screen', async () => {
    setup()
    await ready()
    markAt(bar(64))
    markAt(bar(128))
    const hots = (ids: (string | undefined)[]) => ids.filter((id) => id?.startsWith('hot-')).length
    const taken = hots(placed())
    expect(taken).toBeLessThan(8)
    hoverAt(bar(192))
    expect(hots(previewed())).toBe(8 - taken)
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-dropped-/)).toHaveLength(0)
    expect(screen.queryByTestId('cues-rejected')).toBeNull()
    expect(screen.queryByTestId('cues-rejected-slot')).toBeNull()
    expect(screen.getByTestId('cues-flow-menu').previousElementSibling).toBeNull()
    await openFull()
    hoverAt(bar(192))
    expect(hots(previewed())).toBe(8 - taken)
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-dropped-/)).toHaveLength(0)
    expect(screen.queryByTestId('cues-rejected')).toBeNull()
    expect(screen.queryByTestId('cues-rejected-slot')).toBeNull()
  })

  it('places every cue of a point marked by hand inside a chorus, since the DJ chose it and only Auto mark judges whether it fits', async () => {
    setup({ ...READ, strong: [{ start: bar(30), end: bar(40) }] })
    await ready()
    hoverAt(bar(64))
    expect(screen.queryAllByTestId(/^cue-wave-ghost-dropped-/)).toHaveLength(0)
    markAt(bar(64))
    for (const letter of ['A', 'B', 'C'])
      expect(screen.getByTestId(`cue-wave-hot-${letter}`)).toBeInTheDocument()
  })

  it('draws no flow and no cursor in Manual', async () => {
    setup(READ, null, { activeCueFlow: 'manual' })
    await ready()
    hoverAt(bar(64))
    expect(screen.queryAllByTestId(/^cue-wave-ghost-/)).toHaveLength(0)
    expect(screen.queryByTestId('cue-wave-cursor')).toBeNull()
  })

  it('changes nothing on the track when another flow is picked, offers no Aplicar, and the next mark places the new flow beside the points already marked', async () => {
    setup()
    await ready()
    markAt(bar(64))
    const before = marks(/^cue-wave-(hot|call)-/)
    chooseFlow('one-at-32')
    expect(marks(/^cue-wave-(hot|call)-/)).toEqual(before)
    expect(screen.queryAllByTestId(/^cue-wave-/).some((el) => el.dataset.gone === 'true')).toBe(
      false,
    )
    expect(screen.queryByTestId('cues-apply-track')).toBeNull()
    const placedBefore = placed()
    hoverAt(bar(160))
    const shown = previewed()
    markAt(bar(160))
    expect(placed()).toEqual([...placedBefore, ...shown].sort())
    expect(screen.getByTestId('cue-wave-hot-B')).toBeInTheDocument()
    expect(screen.getByTestId(`cue-wave-call-${bar(32)}`)).toBeInTheDocument()
  })

  it('explains only what a selected cue still lets the user do, since its letter is no longer changed here', async () => {
    setup()
    await ready()
    expect(screen.getByTestId('section-help')).toHaveTextContent(
      'Select a cue to move it, delete it or change its colour.',
    )
  })

  it('draws no ghost in Manual and draws it again under the pointer once a flow is chosen', async () => {
    const { changeSettings } = setup()
    await ready()
    hoverAt(bar(64))
    expect(screen.queryAllByTestId(/^cue-wave-ghost-/).length).toBeGreaterThan(0)
    changeSettings({ activeCueFlow: 'manual' })
    expect(screen.queryAllByTestId(/^cue-wave-ghost-/)).toHaveLength(0)
    changeSettings({ activeCueFlow: 'mine' })
    hoverAt(bar(64))
    expect(screen.queryAllByTestId(/^cue-wave-ghost-/).length).toBeGreaterThan(0)
  })

  // The user reads the preview where the pointer is. On the strip above, the same preview
  // mixed with the real cues there; it keeps only what the zoomed wave cannot show, plus a
  // line where the pointer is, so the strip still says where and what lands off screen.
  it('keeps on the strip only the ghost that falls outside the zoomed wave, and a line at the pointer', async () => {
    setup()
    await ready()
    hoverAt(bar(64))
    expect(screen.getByTestId(`cue-detail-ghost-call-${bar(64)}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`cue-wave-ghost-call-${bar(64)}`)).toBeNull()
    expect(screen.queryAllByTestId(/^cue-wave-ghost-hot-/).length).toBeGreaterThan(0)
    expect(screen.queryAllByTestId(/^cue-wave-ghost-dropped-/)).toHaveLength(0)
    expect(screen.getByTestId('cue-wave-cursor').style.left).toBe(
      `${(bar(64) / READ.durationMs) * 100}%`,
    )
    fireEvent.mouseLeave(screen.getByTestId('cue-detail'))
    expect(screen.queryByTestId('cue-wave-cursor')).toBeNull()
  })

  // A preview drawn while the user is not about to place anything sits among the real cues
  // and reads as cues that are already there; it shows only while the pointer is on the wave.
  it('draws no ghost at rest and takes it away when the pointer leaves the wave', async () => {
    setup()
    await ready()
    playheadAt(bar(64))
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/)).toHaveLength(0)
    hoverAt(bar(64))
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/).length).toBeGreaterThan(0)
    fireEvent.mouseLeave(screen.getByTestId('cue-detail'))
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/)).toHaveLength(0)
  })

  it('draws the whole result of a flow that does not depend on the point as soon as the pointer is on the wave', async () => {
    const chorus: CueFlow = {
      id: 'chorus',
      name: 'Estribillos',
      markPoint: false,
      rules: [
        {
          from: 'chorus',
          direction: 'back',
          bars: 0,
          repeat: 1,
          when: 'always',
          place: 'hot',
          color: { fixed: 5 },
        },
      ],
    }
    setup(
      {
        ...READ,
        phrases: [
          { ms: bar(64), kind: 'chorus' },
          { ms: bar(128), kind: 'chorus' },
        ],
      },
      null,
      { cueFlows: [MY_FLOW, chorus], activeCueFlow: 'chorus' },
    )
    await ready()
    hoverAt(bar(10))
    expect(screen.queryAllByTestId(/^cue-wave-ghost-hot-/)).toHaveLength(2)
    expect(screen.queryAllByTestId(/^cue-wave-hot-/)).toHaveLength(0)
  })

  it('saves only sets main accepts after clearing a written countdown and marking again with CALLs only', async () => {
    const read: TrackCues = {
      ...READ,
      cues: writtenPlan().map((c, i) => ({ id: `w${i}`, ...c })),
    }
    const { saveRekordboxCues } = setup(read)
    await ready()
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    chooseFlow('calls-only')
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    const { wanted } = saveRekordboxCues.mock.calls[0][0][0]
    expect(wanted.every((c) => c.kind === 0 && c.color === null)).toBe(true)
    expect(validWantedSet(wanted, read.cues)).toEqual({ ok: true })
  })

  for (const lettersByTime of [false, true])
    it(`saves the flow’s missing hot cues beside a hand-placed one and leaves that one where it is with its colour, its letter in track order only with that setting ${lettersByTime ? 'on' : 'off'}`, async () => {
      const { saveRekordboxCues } = setup(
        { ...READ, cues: [{ id: 'm', ms: bar(40), kind: 2, color: 1 }] },
        null,
        { cueLettersByTime: lettersByTime },
      )
      await ready()
      markAt(bar(64))
      fireEvent.click(screen.getByTestId('cues-save'))
      await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
      const { wanted } = saveRekordboxCues.mock.calls[0][0][0]
      const hot = wanted.filter((c) => c.kind !== 0).sort((a, b) => a.ms - b.ms)
      expect(hot.map((c) => c.ms)).toEqual([bar(16), bar(32), bar(40), bar(48)])
      expect(hot.find((c) => c.id === 'm')).toEqual({
        id: 'm',
        ms: bar(40),
        kind: lettersByTime ? 3 : 2,
        color: 1,
      })
      expect(new Set(hot.map((c) => c.kind)).size).toBe(4)
      expect(wanted).toEqual(expect.arrayContaining([{ ms: bar(64), kind: 0, color: null }]))
      expect(validWantedSet(wanted, [{ id: 'm', ms: bar(40), kind: 2, color: 1 }])).toEqual({
        ok: true,
      })
    })

  it('keeps every CALL already on a track with hand-placed hot cues when a new point is marked and saved, even one the new point’s CALL rule would land on, since that CALL was lost', async () => {
    const callBack: CueFlow = {
      id: 'call-back',
      name: 'Call back',
      markPoint: true,
      rules: [
        {
          from: 'drop',
          direction: 'back',
          bars: 32,
          repeat: 1,
          when: 'always',
          place: 'call',
          color: { fixed: 22 },
        },
      ],
    }
    const read = {
      ...READ,
      cues: [
        { id: 'm', ms: bar(40), kind: 2, color: 1 },
        { id: 'p', ms: bar(32), kind: 0, color: null },
      ],
    }
    const { saveRekordboxCues } = setup(read, null, {
      cueFlows: [...KEPT, callBack],
      activeCueFlow: 'call-back',
    })
    await ready()
    markAt(bar(64))
    expect(screen.getByTestId(`cue-wave-call-${bar(32)}`)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    const { wanted } = saveRekordboxCues.mock.calls[0][0][0]
    expect(wanted).toEqual(
      expect.arrayContaining([
        { id: 'p', ms: bar(32), kind: 0, color: null },
        { ms: bar(64), kind: 0, color: null },
      ]),
    )
  })

  it('says which hot cues the 8 limit leaves out when a new point regenerates a track with many points', async () => {
    setup({
      ...READ,
      cues: [48, 96, 144, 192].map((n) => ({ id: `d${n}`, ms: bar(n), kind: 0, color: null })),
    })
    await ready()
    markAt(bar(240))
    expect(screen.getByTestId('cues-trimmed')).toBeInTheDocument()
    expect(screen.getByTestId(`cue-wave-trimmed-${bar(0)}`)).toBeInTheDocument()
  })

  it('goes back to what rekordbox holds with Descartar cambios', async () => {
    const { undoRekordboxCues } = setup()
    await ready()
    markAt(bar(64))
    discard()
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
    expect(screen.getByTestId('cues-save')).toBeDisabled()
    expect(undoRekordboxCues).not.toHaveBeenCalled()
  })

  it('starts from a queued save and drops it with Descartar cambios', async () => {
    const queued = { wanted: [{ ms: bar(64), kind: 0, color: null }], fingerprint: 'f0' }
    const { undoRekordboxCues, rekordboxQueuedCues } = setup(READ, queued)
    await ready()
    expect(screen.getByTestId(`cue-wave-call-${bar(64)}`)).toBeInTheDocument()
    rekordboxQueuedCues.mockResolvedValue(null)
    discard()
    await waitFor(() => expect(undoRekordboxCues).toHaveBeenCalledWith('103'))
    await waitFor(() => expect(screen.queryByTestId(`cue-wave-call-${bar(64)}`)).toBeNull())
  })

  it('starts from what rekordbox holds when the queued save was built on an older read, so a cue added in rekordbox since is never deleted', async () => {
    const extra = { id: 'x', ms: bar(100), kind: 1, color: 1 }
    const { saveRekordboxCues } = setup(
      { ...READ, fingerprint: 'f2', cues: [extra] },
      { wanted: [{ ms: bar(64), kind: 0, color: null }], fingerprint: 'f1' },
    )
    await ready()
    expect(screen.getByTestId('cues-queued-stale')).toBeInTheDocument()
    expect(screen.getByTestId('cue-wave-hot-A')).toHaveAttribute('data-pending', 'false')
    expect(screen.queryByTestId(`cue-wave-call-${bar(64)}`)).toBeNull()
    markAt(bar(32))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    const req = saveRekordboxCues.mock.calls[0][0][0]
    expect(req.fingerprint).toBe('f2')
    expect(req.wanted).toContainEqual({ ...extra, kind: expect.any(Number) })
  })

  it('reopens a relocated queued save as relocated, so a later save still carries it and nothing moves twice', async () => {
    const relocated = [{ fromMs: 0, shiftMs: -75 }]
    const { saveRekordboxCues } = setup(READ, {
      wanted: [{ ms: bar(64), kind: 0, color: null }],
      fingerprint: 'f0',
      grid: { bpm: 120, anchorMs: 5 },
      gridFingerprint: READ.gridFingerprint,
      relocated,
    })
    await ready()
    markAt(bar(32))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(saveRekordboxCues.mock.calls[0][0][0].relocated).toEqual(relocated)
  })

  it('says nothing about an old save when the queued one was built on the read it shows', async () => {
    setup(READ, { wanted: [{ ms: bar(64), kind: 0, color: null }], fingerprint: 'f0' })
    await ready()
    expect(screen.queryByTestId('cues-queued-stale')).toBeNull()
  })

  it('shows a loop read-only, with no drag, delete or colour', async () => {
    setup({ ...READ, cues: [{ id: 'l', ms: bar(32), kind: 1, color: 1, loop: true }] })
    await ready()
    fireEvent.mouseDown(screen.getByTestId('cue-wave-hot-A'), { clientX: bar(32) / 1000 })
    fireEvent.mouseMove(window, { clientX: bar(36) / 1000 })
    fireEvent.mouseUp(window, { clientX: bar(36) / 1000 })
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain(
      `${(bar(32) / 400000) * 100}%`,
    )
    fireEvent.click(screen.getByTestId('cue-wave-hot-A'))
    expect(screen.getByTestId('cues-loop')).toBeInTheDocument()
    expect(screen.queryByTestId('cues-delete')).toBeNull()
    expect(screen.queryByTestId('cues-colour')).toBeNull()
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Backspace' })
    expect(screen.getByTestId('cue-wave-hot-A')).toBeInTheDocument()
  })

  it('starts afresh on another track whose read looks the same, so a draft never saves onto the wrong track', async () => {
    const empty = { ...READ, fingerprint: '' }
    const { changeTrack, client, saveRekordboxCues } = setup(empty)
    client.setQueryData(['rekordbox-track-cues', '104'], { ...empty, contentId: '104' })
    client.setQueryData(['rekordbox-queued-cues', '104'], null)
    await ready()
    markAt(bar(64))
    expect(screen.getByTestId('cues-save')).toBeEnabled()
    changeTrack({ contentId: '104', path: '/m/b.wav', label: 'Other' })
    fireEvent.click(screen.getByTestId('cues-save'))
    expect(screen.getByTestId('cues-save')).toBeDisabled()
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
    expect(saveRekordboxCues).not.toHaveBeenCalled()
  })

  it('keeps the unsaved cues of a track while another track is open, so a forgotten Guardar loses nothing', async () => {
    const { changeTrack, client } = setup()
    client.setQueryData(['rekordbox-track-cues', '104'], { ...READ, contentId: '104' })
    client.setQueryData(['rekordbox-queued-cues', '104'], null)
    await ready()
    markAt(bar(64))
    changeTrack({ contentId: '104', path: '/m/b.wav', label: 'Other' })
    await waitFor(() => expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull())
    markAt(bar(32))
    changeTrack({ contentId: '103', path: '/m/g.wav', label: 'Gowan' })
    await waitFor(() =>
      expect(screen.getByTestId('cue-wave-hot-A')).toHaveAttribute('data-pending', 'true'),
    )
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain(
      `${(bar(16) / 400000) * 100}%`,
    )
    changeTrack({ contentId: '104', path: '/m/b.wav', label: 'Other' })
    await waitFor(() => expect(screen.getByTestId(`cue-wave-call-${bar(32)}`)).toBeInTheDocument())
  })

  it('never brings back a draft once rekordbox changed the cues of the track, even if the old read comes back', async () => {
    const { changeTrack, client } = setup()
    client.setQueryData(['rekordbox-track-cues', '104'], { ...READ, contentId: '104' })
    client.setQueryData(['rekordbox-queued-cues', '104'], null)
    await ready()
    markAt(bar(64))
    changeTrack({ contentId: '104', path: '/m/b.wav', label: 'Other' })
    await waitFor(() => expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull())
    const extra = { id: 'x', ms: bar(100), kind: 1, color: 1 }
    client.setQueryData(['rekordbox-track-cues', '103'], {
      ...READ,
      fingerprint: 'f1',
      cues: [extra],
    })
    changeTrack({ contentId: '103', path: '/m/g.wav', label: 'Gowan' })
    await waitFor(() =>
      expect(screen.getByTestId('cue-wave-hot-A')).toHaveAttribute('data-pending', 'false'),
    )
    expect(screen.queryByTestId(`cue-wave-call-${bar(64)}`)).toBeNull()
    changeTrack({ contentId: '104', path: '/m/b.wav', label: 'Other' })
    client.setQueryData(['rekordbox-track-cues', '103'], READ)
    changeTrack({ contentId: '103', path: '/m/g.wav', label: 'Gowan' })
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeDisabled())
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
  })

  it('never brings back a draft once the queued save of the track changed', async () => {
    const { changeTrack, client } = setup()
    client.setQueryData(['rekordbox-track-cues', '104'], { ...READ, contentId: '104' })
    client.setQueryData(['rekordbox-queued-cues', '104'], null)
    await ready()
    markAt(bar(64))
    changeTrack({ contentId: '104', path: '/m/b.wav', label: 'Other' })
    await waitFor(() => expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull())
    client.setQueryData(['rekordbox-queued-cues', '103'], {
      wanted: [{ ms: bar(80), kind: 0, color: null }],
      fingerprint: 'f0',
    })
    changeTrack({ contentId: '103', path: '/m/g.wav', label: 'Gowan' })
    await waitFor(() => expect(screen.getByTestId(`cue-wave-call-${bar(80)}`)).toBeInTheDocument())
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
  })

  // A save the program takes always changes the track's fingerprint, and the editor mounted
  // anew on it drops a draft equal to what it reads: for the open track that, and not the
  // save's forgetDrafts, is what keeps the draft from coming back. forgetDrafts is what Save
  // all relies on for the tracks not open, and its tests pin it there.
  it('forgets the draft of a track once it is saved', async () => {
    const { changeTrack, client, saveRekordboxCues } = setup()
    client.setQueryData(['rekordbox-track-cues', '104'], { ...READ, contentId: '104' })
    client.setQueryData(['rekordbox-queued-cues', '104'], null)
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    changeTrack({ contentId: '104', path: '/m/b.wav', label: 'Other' })
    await waitFor(() => expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull())
    changeTrack({ contentId: '103', path: '/m/g.wav', label: 'Gowan' })
    await ready()
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
    expect([...unsavedCueTracks()]).toEqual([])
  })

  it('says Sin guardar in the header while the track has changes, folded or full, and stops after Descartar', async () => {
    setup()
    await ready()
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
    markAt(bar(64))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toHaveTextContent('Not saved'))
    await openFull()
    expect(screen.getByTestId('cues-header')).toContainElement(screen.getByTestId('cues-unsaved'))
    fireEvent.click(screen.getByTestId('cues-undo'))
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
  })

  // Auto saves or leaves a change in one press, and the words that said so sat in the folded
  // header's row before the flow and Auto: their arrival pushed them along and wrapped them
  // onto a second line, the button jumping away under the pointer that had just pressed it.
  // Laid after them, the words dropped onto a line of their own and the header grew. Over the
  // title's corner the mark takes no room in the row at all.
  it('marks Sin guardar over the folded header title, out of the row of the flow and Auto', async () => {
    setup()
    await ready()
    markAt(bar(64))
    const unsaved = await screen.findByTestId('cues-unsaved')
    expect(screen.getByTestId('section-title-mark')).toContainElement(unsaved)
    expect(screen.getByTestId('cues-flow-menu')).not.toContainElement(unsaved)
  })

  // A live region mounted with its words is often not read: the place that says it is there
  // from the start, empty, and only its content changes.
  it('keeps the folded header mark in the place it held before there was anything to say', async () => {
    setup()
    await ready()
    const place = screen.getByTestId('cues-save-mark')
    expect(place).toBeEmptyDOMElement()
    markAt(bar(64))
    const unsaved = await screen.findByTestId('cues-unsaved')
    expect(screen.getByTestId('cues-save-mark')).toBe(place)
    expect(place).toContainElement(unsaved)
    expect(place).toHaveTextContent('Not saved')
  })

  it('offers no marking on a track rekordbox has not analysed', async () => {
    setup({ ...READ, analysed: false, grid: [] })
    await waitFor(() => expect(screen.getByTestId('cues-unanalysed')).toBeInTheDocument())
    expect(screen.queryByTestId('cue-wave')).toBeNull()
    expect(screen.queryByTestId('cues-save')).toBeNull()
  })

  it('offers no plan on a track without a grid even if rekordbox calls it analysed', async () => {
    setup({ ...READ, grid: [] })
    await waitFor(() => expect(screen.getByTestId('cues-unanalysed')).toBeInTheDocument())
    expect(screen.queryByTestId('cues-save')).toBeNull()
  })

  it('explains it could not read rekordbox when the read fails', async () => {
    setup(new Error('boom'))
    await waitFor(() => expect(screen.getByTestId('cues-unreadable')).toBeInTheDocument())
    expect(screen.queryByTestId('cues-save')).toBeNull()
  })

  it('explains it could not read rekordbox when there is no collection', async () => {
    setup(null)
    await waitFor(() => expect(screen.getByTestId('cues-unreadable')).toBeInTheDocument())
  })

  it('draws what rekordbox now holds as written once the queue landed and the cues were re-read', async () => {
    const { rekordboxTrackCues, rekordboxQueuedCues, client } = setup(READ, {
      wanted: writtenPlan(),
      fingerprint: 'f0',
    })
    await waitFor(() =>
      expect(screen.getByTestId('cue-wave-hot-A')).toHaveAttribute('data-pending', 'true'),
    )
    rekordboxTrackCues.mockResolvedValue({
      ...READ,
      fingerprint: 'f1',
      cues: writtenPlan().map((c, i) => ({ id: `w${i}`, ...c })),
    })
    rekordboxQueuedCues.mockResolvedValue(null)
    await client.invalidateQueries({ queryKey: ['rekordbox-track-cues'] })
    await client.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] })
    await waitFor(() =>
      expect(screen.getByTestId('cue-wave-hot-A')).toHaveAttribute('data-pending', 'false'),
    )
    expect(screen.getByTestId('cues-save')).toBeDisabled()
  })

  it('shows what rekordbox says and logs when the queued save cannot be read', async () => {
    const { logError } = setup(READ, new Error('ipc down'))
    await ready()
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('ipc down'))
  })
})

describe('CuesSection on a track rekordbox has not analysed', () => {
  const UNANALYSED: TrackCues = { ...READ, analysed: false, grid: [] }
  const SURCO: SurcoGrid = {
    bpm: 140,
    grid: Array.from({ length: 800 }, (_, i) => ({ ms: 37 + i * 500, beat: 0 })),
    words: null,
  }
  const surcoGrid = (grid: SurcoGrid | null = SURCO) =>
    vi.fn<Api['cues']['surcoGrid']>(async () => grid)

  it("lets the cues go on Surco's own grid, so they can be set without opening rekordbox", async () => {
    const { saveRekordboxCues } = setup(UNANALYSED, null, undefined, {
      cues: {
        surcoGrid: surcoGrid(),
      },
    })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    const [[reqs]] = saveRekordboxCues.mock.calls
    expect(reqs[0].wanted?.some((c) => c.kind === 0 && c.ms === 128037)).toBe(true)
    expect(reqs[0].provisional).toBe(true)
  })

  it("hands nothing over for cues saved on Surco's own grid, because rekordbox will move them onto its beats", async () => {
    const onSaved = vi.fn()
    const { saveRekordboxCues } = setup(
      UNANALYSED,
      null,
      undefined,
      { cues: { surcoGrid: surcoGrid() } },
      { onSaved },
    )
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(onSaved).not.toHaveBeenCalled()
  })

  // Its reading says nothing there, as rekordbox moves the cues, so the word of the program is all
  // there is: taken as saved, the cues would be in no place at all.
  it("keeps the cues unsaved when the program turned down a save on Surco's own grid", async () => {
    const onStepTrack = vi.fn()
    const { saveRekordboxCues } = setup(
      UNANALYSED,
      null,
      undefined,
      { cues: { surcoGrid: surcoGrid() } },
      { saveThen: 'next', onStepTrack },
    )
    await ready()
    saveRekordboxCues.mockResolvedValue({ skipped: [] })
    window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => turnDown('Track 103'))
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(keptDrafts().map((d) => d.contentId)).toEqual(['103'])
    expect(onStepTrack).not.toHaveBeenCalled()
  })

  it("keeps the cues of Surco's own grid unsaved when the program turned down a Save all with them", async () => {
    keepDraft('104', '104|f0|null', startDraft([{ ms: bar(32), kind: 0, color: null }], 'mine'), {
      path: '/m/h.wav',
      label: 'Other',
      fingerprint: 'f0',
      provisional: true,
    })
    const { saveRekordboxCues } = setup(UNANALYSED, null, undefined, {
      cues: {
        surcoGrid: surcoGrid(),
        liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
          Object.fromEntries(ids.map((id) => [id, { cues: [], fingerprint: 'f0' }])),
        ),
      },
    })
    await ready()
    saveRekordboxCues.mockResolvedValue({ skipped: [] })
    window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => turnDown('Other'))
    markAt(bar(64))
    fireEvent.click(await saveAllItem())
    await waitFor(() => expect(window.api.cues.settle).toHaveBeenCalledWith('104'))
    await waitFor(() =>
      expect(
        keptDrafts()
          .map((d) => d.contentId)
          .sort(),
      ).toEqual(['103', '104']),
    )
  })

  // rekordbox analysing the track changes its grid, not its cues, so the draft the DJ set on
  // Surco's grid stays open. Its save must still ask for the move onto rekordbox's beats, or
  // the cues would stay off rekordbox's grid without a word.
  it("still moves the cues onto rekordbox's grid when rekordbox analyses the track before the save", async () => {
    const { saveRekordboxCues, rekordboxTrackCues, client } = setup(UNANALYSED, null, undefined, {
      cues: {
        surcoGrid: surcoGrid(),
      },
    })
    await ready()
    markAt(bar(64))
    rekordboxTrackCues.mockResolvedValue(READ)
    await client.invalidateQueries({ queryKey: ['rekordbox-track-cues'] })
    await waitFor(() => expect(screen.queryByTestId('cues-provisional')).toBeNull())
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    const [[reqs]] = saveRekordboxCues.mock.calls
    expect(reqs[0].wanted?.some((c) => c.kind === 0 && c.ms === 128037)).toBe(true)
    expect(reqs[0].provisional).toBe(true)
  })

  it('still moves them when the DJ comes back to the track after rekordbox analysed it', async () => {
    const { saveRekordboxCues, rekordboxTrackCues, changeTrack, client } = setup(
      UNANALYSED,
      null,
      undefined,
      { cues: { surcoGrid: surcoGrid() } },
    )
    await ready()
    markAt(bar(64))
    rekordboxTrackCues.mockResolvedValue(READ)
    changeTrack({ contentId: '104', path: '/m/h.wav', label: 'Other' })
    await ready()
    client.removeQueries({ queryKey: ['rekordbox-track-cues', '103'] })
    changeTrack({ contentId: '103', path: '/m/g.wav', label: 'Gowan' })
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    const [[reqs]] = saveRekordboxCues.mock.calls
    expect(reqs[0].wanted?.some((c) => c.kind === 0 && c.ms === 128037)).toBe(true)
    expect(reqs[0].provisional).toBe(true)
  })

  it("keeps the grid row off on a draft marked on Surco's grid after rekordbox analysed the track, and says why", async () => {
    const { rekordboxTrackCues, changeTrack, client } = setup(UNANALYSED, null, undefined, {
      cues: {
        surcoGrid: surcoGrid(),
      },
    })
    await ready()
    markAt(bar(64))
    rekordboxTrackCues.mockResolvedValue(READ)
    changeTrack({ contentId: '104', path: '/m/h.wav', label: 'Other' })
    await ready()
    client.removeQueries({ queryKey: ['rekordbox-track-cues', '103'] })
    changeTrack({ contentId: '103', path: '/m/g.wav', label: 'Gowan' })
    await ready()
    await openFull()
    expect(screen.getByTestId('cues-grid')).toHaveAttribute('aria-disabled', 'true')
    expect(hoverTooltip(screen.getByTestId('cues-grid'))).toEqual(
      expect.stringMatching(/Surco grid/),
    )
  })

  it("says the grid is Surco's and shows the tempo it measured", async () => {
    setup(UNANALYSED, null, undefined, { cues: { surcoGrid: surcoGrid() } })
    await ready()
    expect(screen.getByTestId('cues-provisional')).toHaveTextContent('Surco grid · 140.00 BPM')
  })

  it("explains once, in the section help, that the cues will move onto rekordbox's grid when it analyses the track", async () => {
    setup(UNANALYSED, null, undefined, { cues: { surcoGrid: surcoGrid() } })
    await ready()
    expect(screen.getByTestId('section-help')).toHaveTextContent(/rekordbox has not analysed/)
  })

  it('says Surco is measuring while it decodes, instead of claiming nothing can be done', async () => {
    setup(UNANALYSED, null, undefined, {
      cues: {
        surcoGrid: vi.fn<Api['cues']['surcoGrid']>(() => new Promise(() => {})),
      },
    })
    await waitFor(() => expect(screen.getByTestId('cues-measuring')).toBeInTheDocument())
    expect(screen.queryByTestId('cues-unanalysed')).toBeNull()
  })

  // Surco's grid is measured after the section opens: a chip that appeared from nothing in the
  // header could push its controls onto a second line. Its place is held while Surco measures.
  it("holds the Surco grid chip's place in the header while Surco measures", async () => {
    setup(UNANALYSED, null, undefined, {
      cues: {
        surcoGrid: vi.fn<Api['cues']['surcoGrid']>(() => new Promise(() => {})),
      },
    })
    await waitFor(() => expect(screen.getByTestId('cues-measuring')).toBeInTheDocument())
    const place = within(screen.getByTestId('cues-header-room')).getByTestId(
      'cues-provisional-place',
    )
    expect(place).toHaveAttribute('aria-hidden', 'true')
    expect(screen.queryByTestId('cues-provisional')).toBeNull()
  })

  it('gives the Surco grid chip its held place once the grid is measured', async () => {
    setup(UNANALYSED, null, undefined, { cues: { surcoGrid: surcoGrid() } })
    await ready()
    expect(screen.getByTestId('cues-provisional')).toBeInTheDocument()
    expect(screen.queryByTestId('cues-provisional-place')).toBeNull()
  })

  it('falls back to saying rekordbox has not analysed it when Surco hears no beat either', async () => {
    setup(UNANALYSED, null, undefined, { cues: { surcoGrid: surcoGrid(null) } })
    await waitFor(() => expect(screen.getByTestId('cues-unanalysed')).toBeInTheDocument())
    expect(screen.queryByTestId('cue-wave')).toBeNull()
  })

  it('never decodes a track rekordbox already analysed', async () => {
    const rekordboxSurcoGrid = surcoGrid()
    setup(READ, null, undefined, { cues: { surcoGrid: rekordboxSurcoGrid } })
    await ready()
    expect(rekordboxSurcoGrid).not.toHaveBeenCalled()
    expect(screen.queryByTestId('cues-provisional')).toBeNull()
  })
})

describe('CuesSection replaced track', () => {
  const entry = (pending: DjProgram[]): ReplacedEntry => ({
    newPath: '/m/g.wav',
    oldPath: '/m/g.mp3',
    replacedAt: 1,
    shift: { moved: 120 },
    pending,
  })

  it('a marked entry shows no shift pill but keeps Reviewed, since Surco measured nothing to report', async () => {
    setup(READ, null, undefined, {
      replacedTracks: async () => [
        { newPath: '/m/g.wav', marked: true, replacedAt: 1, pending: ['rekordbox'] },
      ],
    })
    await ready()
    expect(await screen.findByTestId('cues-reviewed')).toBeInTheDocument()
    expect(screen.queryByTestId('cues-replaced-pill')).toBeNull()
    expect(screen.queryByTestId('cues-replaced-reason')).toBeNull()
  })

  it('a replaced track Surco marked in this program shows no shift pill or reason, since the cues there are Surco’s on the new file', async () => {
    setup(READ, null, undefined, {
      replacedTracks: async () => [{ ...entry(['rekordbox']), markedIn: ['rekordbox'] }],
    })
    await ready()
    expect(await screen.findByTestId('cues-reviewed')).toBeInTheDocument()
    expect(screen.queryByTestId('cues-replaced-pill')).toBeNull()
    expect(screen.queryByTestId('cues-replaced-reason')).toBeNull()
    cleanup()
    setup(READ, null, undefined, {
      replacedTracks: async () => [{ ...entry(['rekordbox', 'engine']), markedIn: ['engine'] }],
    })
    await ready()
    expect(await screen.findByTestId('cues-replaced-pill')).toHaveTextContent('+120 ms')
  })

  it('shows the pill on a replaced track only while this program still has it to review', async () => {
    setup(READ, null, undefined, { replacedTracks: async () => [entry(['rekordbox'])] })
    await ready()
    expect(await screen.findByTestId('cues-replaced-pill')).toHaveTextContent('+120 ms')
    cleanup()
    setup(READ, null, undefined, { replacedTracks: async () => [entry(['traktor'])] })
    await ready()
    expect(screen.queryByTestId('cues-replaced-pill')).toBeNull()
  })

  // The editor stays on a track whose save took it out of To review (option B), so the save
  // must read as done there: the pill goes with the review and the Saved mark shows.
  it('drops the pill and shows Saved once a save takes the track out of To review', async () => {
    let listed = [entry(['rekordbox'])]
    setup(READ, null, undefined, {
      replacedTracks: async () => listed,
      reviewReplaced: async () => {
        const [was] = listed
        listed = []
        return was
      },
    })
    await ready()
    expect(await screen.findByTestId('cues-replaced-pill')).toBeInTheDocument()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(screen.queryByTestId('cues-replaced-pill')).toBeNull())
    act(() => {
      claimCueSave('rekordbox', { tracks: 1, changes: 0, cues: ['/m/g.wav'] })
    })
    expect(screen.getByTestId('cues-saved')).toBeInTheDocument()
  })

  // Reviewed removes itself with its row. Keyboard and VoiceOver users must land back on
  // the cue editor, not on the page, so ⌘Z there still takes Reviewed back.
  it('returns the focus to the cue editor after Reviewed, so the DJ keeps their place', async () => {
    let listed = [entry(['rekordbox'])]
    const restoreReplaced = vi.fn<Api['restoreReplaced']>(async () => {})
    setup(READ, null, undefined, {
      replacedTracks: async () => listed,
      reviewReplaced: async () => {
        const [was] = listed
        listed = []
        return was
      },
      restoreReplaced,
    })
    await ready()
    const reviewed = await screen.findByTestId('cues-reviewed')
    reviewed.focus()
    fireEvent.click(reviewed)
    await waitFor(() => expect(screen.queryByTestId('cues-reviewed')).toBeNull())
    expect(document.activeElement).toBe(screen.getByTestId('cues-editor'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'z', metaKey: true })
    await waitFor(() => expect(restoreReplaced).toHaveBeenCalledOnce())
  })

  // A track moved to another file with a shift, on Surco's grid while rekordbox has not
  // analysed it, carries both the grid chip and the pill in its header, and opening it from
  // To review crashed the app (React #185). The chip takes the header button's semibold beside
  // the title and the plain weight under it, about 6 px narrower: measured where it sat, at a
  // panel width between the two it was too wide beside and fit under, so each place sent it to
  // the other, forever.
  // jsdom lays nothing out, so the widths follow the weight the chip inherits, and the status's
  // resize report, which set the first move off in the app, is fired by hand.
  it('keeps the header of a moved track on a provisional grid from bouncing its status between lines', async () => {
    const statusResized: (() => void)[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private cb: ResizeObserverCallback) {}
        observe(target: Element): void {
          if (target.parentElement?.dataset.testid === 'section-status')
            statusResized.push(() => this.cb([], this as unknown as ResizeObserver))
        }
        unobserve(): void {}
        disconnect(): void {}
      },
    )
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const chip = this.querySelector('[data-testid="cues-provisional"]')
      const bold = chip
        ?.closest('.font-semibold, .font-normal')
        ?.classList.contains('font-semibold')
      const width =
        this instanceof HTMLElement && this.dataset.testid === 'section-header-lead'
          ? 300
          : this instanceof HTMLElement && this.dataset.testid === 'section-title'
            ? 40
            : this.parentElement?.dataset.testid === 'section-status'
              ? 245 + (bold ? 6 : 0)
              : 0
      return { width, height: 0, x: 0, y: 0, top: 0, left: 0, right: width, bottom: 0 } as DOMRect
    })
    setup({ ...READ, analysed: false, grid: [] }, null, undefined, {
      cues: {
        surcoGrid: async () => ({
          bpm: 140,
          grid: Array.from({ length: 800 }, (_, i) => ({ ms: 37 + i * 500, beat: 0 })),
          words: null,
        }),
      },
      replacedTracks: async () => [
        { ...entry(['rekordbox']), shift: { moved: -120, master: 'other' } },
      ],
    })
    await ready()
    expect(await screen.findByTestId('cues-replaced-pill')).toHaveTextContent('−120 ms')
    expect(screen.getByTestId('cues-provisional')).toBeInTheDocument()
    act(() => {
      for (const fire of statusResized) fire()
    })
    const status = screen.getByTestId('section-status')
    expect(screen.getByRole('heading', { level: 3 })).not.toContainElement(status)
    expect(status).toHaveAttribute('data-under', 'controls')
    expect(status.firstElementChild).toHaveAttribute(
      'class',
      'flex w-max items-center gap-x-4 max-w-full flex-wrap gap-y-1',
    )
  })
})

// A keystroke gets its menu on the next frame; a click keeps the pop.
describe('CuesSection colour menu entrance', () => {
  it('opens without the pop when a key opened it', async () => {
    setup()
    await ready()
    markAt(bar(64))
    pick('cue-wave-hot-A', bar(16))
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('cues-colour'))
    expect(screen.getByTestId('cues-colour-popover')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click opened it', async () => {
    setup()
    await ready()
    markAt(bar(64))
    pick('cue-wave-hot-A', bar(16))
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('cues-colour'))
    expect(screen.getByTestId('cues-colour-popover')).toHaveAttribute('data-bare', 'false')
  })
})
