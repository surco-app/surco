// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import { type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import { checkOfAudit } from '../../../shared/gridAudit'
import { type GridFit, gridBeats } from '../../../shared/gridEdit'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { QueuedCues, RekordboxQueueApplied, TrackCues } from '../../../shared/types'
import '../i18n'
import { resetEditorSections } from '../hooks/useEditorSections'
import { queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'
import { waveformOptions } from '../hooks/useWaveform'
import { clearActionUndo, nextStepAt, pushActionUndo } from '../lib/actionUndo'
import { ANSWER_LIMIT_MS } from '../lib/answerLimit'
import { forgetAutoSavedGrid } from '../lib/autoSavedGrid'
import {
  autoMarkAnswered,
  keepAutoMark,
  keepDraft,
  keptDraftOn,
  resetCueSession,
  unsavedCueTracks,
} from '../lib/cueSession'
import type { TagUndo } from '../lib/cueUndo'
import { releaseHeldFocus } from '../lib/focusHold'
import { judgeAuto } from '../lib/gridAdjust'
import { GRID_BEFORE_HOLD_MS } from '../lib/gridBeforeShown'
import { saveAllCueDrafts } from '../lib/saveCueDrafts'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { saveAllItem } from '../test/cueSaveAll'
import { tellsVerdict, toldBy } from '../test/gridSlot'
import { auditHeard } from '../test/heardGrid'
import { CuesSection } from './CuesSection'

vi.mock('../lib/gridAdjust', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/gridAdjust')>()
  return { ...real, judgeAuto: vi.fn(real.judgeAuto) }
})
vi.mock('../../../shared/gridAudit', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../shared/gridAudit')>()
  return { ...real, checkOfAudit: vi.fn(real.checkOfAudit) }
})

const KEPT: CueFlow[] = [MY_FLOW, ONE_AT_32]
const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const READ: TrackCues = {
  contentId: '103',
  analysed: true,
  grid: GRID,
  strong: [],
  phrases: [],
  cues: [{ id: 'c1', ms: 32000, kind: 1, color: 0 }],
  wave: null,
  durationMs: 400000,
  fingerprint: 'f0',
  gridFingerprint: 'g0',
}
const LATE: GridFit = { bpm: 120, firstMs: 46 }
const ON_BEAT: GridFit = { bpm: 120, firstMs: 0 }

afterEach(() => {
  cleanup()
  releaseHeldFocus()
  resetEditorSections()
  resetCueSession()
  forgetAutoSavedGrid()
  clearActionUndo()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.stubGlobal(
    'Audio',
    class {
      onloadedmetadata: (() => void) | null = null
      onended: (() => void) | null = null
      currentTime = 0
      play = vi.fn<() => Promise<void>>(async () => {})
      pause = vi.fn<() => void>()
      load = vi.fn<() => void>()
      removeAttribute = vi.fn<(name: string) => void>()
    },
  )
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 400,
    height: 100,
    right: 400,
    bottom: 100,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  })
})

// The tag steps App would hand over, for the tests that mind their order.
let tagUndo: TagUndo | undefined
afterEach(() => {
  tagUndo = undefined
})

function setup(
  fit: GridFit | null | Promise<GridFit | null>,
  read: TrackCues | (() => TrackCues) = READ,
  save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] })),
  queued: QueuedCues | null = null,
  gridReviews?: Api['gridReviews'],
  first = '103',
) {
  const gridFit = vi.fn<Api['cues']['gridFit']>(async () => fit)
  const gridAudit = vi.fn<Api['cues']['gridAudit']>(async (_id, beats) => {
    const heard = await fit
    return heard ? auditHeard(heard, beats) : null
  })
  installApi({
    ...(gridReviews ? { gridReviews } : {}),
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => ({
        ...(typeof read === 'function' ? read() : read),
        contentId: id,
      })),
      queued: vi.fn<Api['cues']['queued']>(async () => queued),
      waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => null),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) => {
        const now = typeof read === 'function' ? read() : read
        return Object.fromEntries(
          ids.map((id) => [id, { cues: now.cues, fingerprint: now.fingerprint }]),
        )
      }),
      gridFit,
      gridAudit,
      save,
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (contentId: string) => (
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine' }}>
        <CuesSection
          cue={{ contentId, path: '/m/g.wav', label: 'Gowan' }}
          open
          onToggle={vi.fn()}
          tagUndo={tagUndo}
        />
      </SettingsProvider>
    </QueryClientProvider>
  )
  const view = render(tree(first))
  return {
    gridFit,
    gridAudit,
    client,
    save,
    show: (id: string) => view.rerender(tree(id)),
    unmount: view.unmount,
  }
}

// The editor's first mount took over a second on a busy CI runner, late in this long file.
const ready = () =>
  waitFor(() => expect(screen.getByTestId('cue-detail')).toBeInTheDocument(), { timeout: 5000 })
const fitButton = () => screen.getByTestId('cues-fit-grid')

describe('Ajustar rejilla in the folded section', () => {
  // Cuadrar comes last in the group and says what came of it inside itself.
  it('sits in the folded header after Auto marcar, last in the group, saying it all inside', async () => {
    setup(LATE)
    await ready()
    const header = screen.getByTestId('cues-flow-menu')
    expect(header).toContainElement(fitButton())
    expect(
      fitButton().compareDocumentPosition(screen.getByTestId('cues-auto-mark')) &
        Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy()
    expect(header.lastElementChild).toBe(screen.getByTestId('cues-fit-grid-control'))
    expect(fitButton()).toContainElement(screen.getByTestId('cues-fit-grid-slot'))
    expect(fitButton()).toHaveTextContent('Align')
  })

  // The folded header keeps the lines main gave it: Cuadrar is its icon and its word at every
  // width, so the header never takes a line that main's did not.
  it('keeps Cuadrar to the state’s icon and the word in the folded header', async () => {
    setup(LATE)
    await ready()
    expect(screen.getByTestId('cues-header-room')).toHaveClass('@container')
    expect(screen.getByTestId('cues-header-room')).toContainElement(fitButton())
    expect(fitButton().className).not.toMatch(/w-\[/)
    expect(screen.queryByTestId('cues-fit-grid-slot-words')).toBeNull()
    expect(screen.getByTestId('cues-fit-grid-slot-icon')).not.toHaveClass('hidden')
  })

  it('lights up when the grid sits off the kicks and fixes it without opening full screen', async () => {
    setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    await waitFor(() => expect(fitButton()).not.toHaveAttribute('data-needs-fix'))
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'false')
  })

  // The label went bold when the button lit up and the button grew by two pixels, pushing
  // everything after it in the row. It keeps one weight lit or not.
  it.each([
    ['lit', LATE],
    ['not lit', ON_BEAT],
  ])('keeps one weight on the button %s, so its width never changes', async (_state, fit) => {
    setup(fit)
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    if (fit === LATE)
      await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    expect(fitButton()).toHaveClass('font-semibold')
    expect(fitButton().className).not.toMatch(/data-\[needs-fix=true\]:font-/)
  })

  // The reason used to be a dot in the button's corner, then words in a slot beside it. It is
  // now said inside the button, which keeps its box with or without a reason, so nothing after
  // it moves.
  it('keeps the button’s box with or without a reason', async () => {
    const { gridAudit } = setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const box = fitButton().className.replace('data-needs-fix', '')
    expect(screen.getByTestId('cues-fit-grid-slot')).toHaveAttribute('aria-hidden', 'true')
    expect(fitButton()).toContainElement(screen.getByTestId('cues-fit-grid-slot'))
    gridAudit.mockImplementation(async () => null)
    fireEvent.click(fitButton())
    await waitFor(() => expect(tellsVerdict('cues-fit-grid')).toBe(true))
    expect(fitButton().className.replace('data-needs-fix', '')).toBe(box)
  })

  // rekordbox writes each beat rounded to the millisecond. A fit that reads on the kicks only
  // with its decimals was saved, and the track went on reading off the beats on what was written.
  it('saves nothing and says why when the fit, rounded as rekordbox stores it, reads no closer', async () => {
    const { gridAudit, save } = setup({ bpm: 120, firstMs: 46.4 })
    gridAudit.mockImplementation(async (_id, beats) =>
      beats.every(Number.isInteger)
        ? auditHeard({ bpm: 120, firstMs: beats[0] + 12 }, beats)
        : auditHeard({ bpm: 120, firstMs: 46.4 }, beats),
    )
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('noBetter'))
    expect(fitButton()).toHaveAccessibleDescription('Aligning it does not improve it')
    expect(save).not.toHaveBeenCalled()
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
  })

  // Love: the grid counts 120 and Surco hears 160, so Auto leaves the grid as it is. Pressing it
  // still pulled a cue laid off the beat onto the nearest line and left a step to undo.
  it('changes nothing when Auto leaves the grid alone, so a cue off the beat stays where the DJ put it', async () => {
    setup(
      { bpm: 160, firstMs: 46 },
      { ...READ, cues: [{ id: 'c1', ms: 32130, kind: 1, color: 0 }] },
    )
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    fireEvent.click(fitButton())
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
  })

  // Whether the grid drifts or sits shifted is a property of the whole grid, read from every
  // stretch Surco measured. Moving the playhead does not change it, so dragging along the
  // strip must not measure it again at every step.
  it('judges the whole grid once, not at every step of the playhead', async () => {
    setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const before = vi.mocked(checkOfAudit).mock.calls.length
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 10 })
    for (const x of [20, 40, 60, 80, 100]) fireEvent.mouseMove(window, { clientX: x })
    fireEvent.mouseUp(window, { clientX: 100 })
    expect(screen.getByTestId('cues-position')).toHaveTextContent('1:40.0')
    expect(fitButton()).toHaveAttribute('data-needs-fix', 'true')
    expect(vi.mocked(checkOfAudit).mock.calls.length - before).toBe(0)
  })

  // Pressed on a grid that already reads on the kicks, Auto leaves it as it is, so it does not
  // ask to be pressed there: the DJ goes straight to marking.
  it('does not ask to be pressed on a track with cues whose grid already reads on the kicks', async () => {
    const checked = vi.mocked(checkOfAudit).mock.calls.length
    setup(ON_BEAT)
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    // The editor reads its check only off an audit that landed.
    await waitFor(() => expect(vi.mocked(checkOfAudit).mock.calls.length).toBeGreaterThan(checked))
    expect(fitButton()).not.toHaveAttribute('data-needs-fix')
  })

  // Seven tracks opened with Cuadrar lit and nothing beside it, and a press answered there were
  // no beats to measure. The button lights only where the reading on opening says how far off
  // the beats the grid is, so a lit Cuadrar always says why beside it.
  it('does not ask to be pressed where the reading on opening cannot say how far off the grid is', async () => {
    const { gridAudit } = setup(LATE)
    gridAudit.mockImplementation(async () => null)
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    await waitFor(() => expect(gridAudit).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(fitButton()).not.toHaveAttribute('data-needs-fix')
    expect(toldBy('cues-fit-grid')).toBe('idle')
  })

  // A grid on another tempo is the worst fault at a gig, and a press there does real work: it
  // answers with both tempos or a cue it would move, or adjusts. The reading on opening hears
  // only that the tempo is another, with no figure, so Cuadrar lights and its slot says that.
  it('asks to be pressed where the reading on opening hears another tempo, and says so beside it', async () => {
    const real = vi.mocked(checkOfAudit).getMockImplementation()
    vi.mocked(checkOfAudit).mockImplementation(() => ({ kind: 'tempo' }))
    try {
      setup(LATE)
      await ready()
      await waitFor(() => expect(fitButton()).toBeEnabled())
      await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
      expect(toldBy('cues-fit-grid')).toBe('offTempo')
      expect(screen.getByTestId('cues-fit-grid-slot')).toHaveAttribute('data-kind', 'offTempo')
      expect(fitButton()).toHaveAccessibleDescription("The grid's BPM doesn't match the audio")
    } finally {
      if (real) vi.mocked(checkOfAudit).mockImplementation(real)
    }
  })

  it('lights only beside the words saying how far off the beats the grid is', async () => {
    setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    expect(toldBy('cues-fit-grid')).toBe('off')
    expect(screen.getByTestId('cues-fit-grid-slot-icon')).toHaveAttribute('data-icon', 'grid')
  })

  // Auto leaves a grid alone when the tempo Surco hears has nothing to do with it. The button
  // stayed lit for good on those tracks, and pressing it did nothing the DJ could see. Here the
  // check reads the grid on the kicks, so it does not ask, and a press only says so.
  it('does not ask on a track whose grid Auto leaves as it is, and a press changes nothing', async () => {
    const checked = vi.mocked(checkOfAudit).mock.calls.length
    setup({ bpm: 160, firstMs: 0 })
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    // The editor reads its check only off an audit that landed.
    await waitFor(() => expect(vi.mocked(checkOfAudit).mock.calls.length).toBeGreaterThan(checked))
    expect(fitButton()).not.toHaveAttribute('data-needs-fix')
    fireEvent.click(fitButton())
    await waitFor(() => expect(tellsVerdict('cues-fit-grid')).toBe(true))
    expect(fitButton()).not.toHaveAttribute('data-needs-fix')
    expect(screen.queryByTestId('cues-unsaved')).not.toBeInTheDocument()
  })

  it('does not ask to be pressed on a track with no cues whose grid already reads on the kicks', async () => {
    const checked = vi.mocked(checkOfAudit).mock.calls.length
    setup(ON_BEAT, { ...READ, cues: [] })
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    // The editor reads its check only off an audit that landed.
    await waitFor(() => expect(vi.mocked(checkOfAudit).mock.calls.length).toBeGreaterThan(checked))
    expect(fitButton()).not.toHaveAttribute('data-needs-fix')
  })

  it('says it is measuring while Surco still reads the file, so it reads as waiting and the button never changes width', async () => {
    let finish: (fit: GridFit | null) => void = () => {}
    setup(new Promise<GridFit | null>((resolve) => (finish = resolve)))
    await ready()
    expect(fitButton()).toBeDisabled()
    expect(fitButton()).toHaveAttribute('aria-busy', 'true')
    expect(toldBy('cues-fit-grid')).toBe('measuring')
    expect(screen.getByTestId('cues-fit-grid-label')).toHaveTextContent('Align')
    expect(screen.getByTestId('cues-fit-grid-label')).toBeVisible()
    finish(LATE)
    await waitFor(() => expect(fitButton()).toBeEnabled())
    expect(toldBy('cues-fit-grid')).not.toBe('measuring')
    expect(fitButton()).not.toHaveAttribute('aria-busy')
    expect(screen.getByTestId('cues-fit-grid-label')).toBeVisible()
  })

  it('follows its own read without walking every query in the cache on each unrelated change', async () => {
    const { client } = setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    const findAll = vi.spyOn(client.getQueryCache(), 'findAll')
    for (let i = 0; i < 50; i++) client.setQueryData(['unrelated', i], i)
    await new Promise((r) => setTimeout(r, 20))
    expect(findAll).not.toHaveBeenCalled()
    expect(fitButton()).not.toHaveAttribute('aria-busy')
  })

  it('spins again while its read is fetched anew and settles when it lands', async () => {
    const { client, gridFit } = setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    let finish: (fit: GridFit | null) => void = () => {}
    gridFit.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    void client.refetchQueries({ queryKey: ['rekordbox-grid-fit', '103'] })
    await waitFor(() => expect(fitButton()).toHaveAttribute('aria-busy', 'true'))
    expect(toldBy('cues-fit-grid')).toBe('measuring')
    finish(ON_BEAT)
    await waitFor(() => expect(fitButton()).not.toHaveAttribute('aria-busy'))
    expect(toldBy('cues-fit-grid')).not.toBe('measuring')
  })

  it('stops spinning when the read finds no beats, so the wait never looks endless', async () => {
    const { gridFit } = setup(null)
    await ready()
    await waitFor(() => expect(gridFit).toHaveBeenCalledWith('103'))
    await waitFor(() => expect(toldBy('cues-fit-grid')).not.toBe('measuring'))
    expect(fitButton()).toBeDisabled()
  })

  it('stays visible but disabled when Surco finds no beats to fit, instead of vanishing', async () => {
    const { gridFit } = setup(null)
    await ready()
    await waitFor(() => expect(gridFit).toHaveBeenCalledWith('103'))
    expect(fitButton()).toBeDisabled()
  })

  // Full screen, Auto sat dimmed for seconds while the track was measured, with nothing turning:
  // it read as broken.
  it('says it is measuring beside Cuadrar in full screen while Surco still measures the track, and settles when it lands', async () => {
    let finish: (fit: GridFit | null) => void = () => {}
    setup(new Promise<GridFit | null>((resolve) => (finish = resolve)))
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeInTheDocument())
    expect(screen.getByTestId('cues-grid-auto')).toHaveAttribute('aria-busy', 'true')
    expect(toldBy('cues-grid-auto')).toBe('measuring')
    finish(LATE)
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    expect(toldBy('cues-grid-auto')).not.toBe('measuring')
  })

  it('stops spinning over Auto in full screen when the track has no beats to measure', async () => {
    const { gridFit } = setup(null)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(gridFit).toHaveBeenCalledWith('103'))
    await waitFor(() => expect(toldBy('cues-grid-auto')).not.toBe('measuring'))
    expect(screen.getByTestId('cues-grid-auto')).toBeDisabled()
  })

  it('leaves full screen with the one Auto in its grid controls, never two buttons for the same fix', async () => {
    setup(LATE)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
    )
    expect(screen.queryByTestId('cues-fit-grid')).toBeNull()
  })
})

// Auto and then Save was two presses on every track. Auto saves by itself, but only what Surco
// measured as better: a grid nobody looked at reaches rekordbox and is found out in the booth.
// The track as the program hands it back once it took the grid Auto fitted.
const FITTED: TrackCues = {
  ...READ,
  grid: GRID.map((b) => ({ ...b, ms: b.ms + 46 })),
  cues: [{ id: 'c9', ms: 32046, kind: 1, color: 0 }],
  fingerprint: 'f1',
  gridFingerprint: 'g1',
}

describe('Auto saving the grid it fitted', () => {
  const fitted = async () => {
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
  }

  it('saves the fitted grid at once when it reads on the kicks and closer than the old one', async () => {
    const { save } = setup(LATE)
    await fitted()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    const [request] = save.mock.calls[0][0]
    expect(request.contentId).toBe('103')
    expect(request.grid?.anchorMs).toBeCloseTo(46, 0)
    expect(request.wanted.map((c) => Math.round(c.ms))).toEqual([32046])
  })

  // Hearing a track again is for an engine that asks for it. The engine the app is built with by
  // default asks for nothing, so Cuadrar never decodes a track on top of its fit.
  it('never asks to hear the track again for an engine, even on a fit kept with no engine’s data', async () => {
    const phases = Array.from({ length: 40 }, (_, i) => ({ ms: 9000 * (i + 1), firstMs: 187.5 }))
    const { save, gridFit } = setup({ bpm: 120, firstMs: 187.5, phases })
    await fitted()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(gridFit).toHaveBeenCalled()
    expect(gridFit.mock.calls.filter(([, priority]) => priority === 'engine')).toEqual([])
  })

  // With the engine the app is built with by default no grid is read on its own lines, so the
  // save that waits in the program's queue is the one it always was, key for key.
  it('saves with no flag for reading the grid on its own lines, even where the fit carries an engine’s data', async () => {
    const phases = Array.from({ length: 40 }, (_, i) => ({ ms: 9000 * (i + 1), firstMs: 187.5 }))
    const { save } = setup({ bpm: 120, firstMs: 187.5, phases, engineData: { lays: 1 } })
    await fitted()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    const [request] = save.mock.calls[0][0]
    expect(request.grid).toBeDefined()
    expect(request).not.toHaveProperty('ownLines')
  })

  // The DJ needs to see that the grid changed and by how much. The save opens the editor again
  // on what the program holds, and the slot still says it while that is the grid Cuadrar left.
  it('tells the adjustment beside Cuadrar, and still once the editor opens on what rekordbox saved', async () => {
    let taken = 0
    const save = vi.fn<Api['cues']['save']>(async () => {
      taken++
      return { skipped: [] }
    })
    // The fit lands between milliseconds and rekordbox keeps each beat as a whole one, so the
    // grid the editor reads back is the fit rounded, not the fit.
    setup({ bpm: 120, firstMs: 46.4 }, () => (taken > 0 ? FITTED : READ), save)
    await fitted()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    await new Promise((r) => setTimeout(r, 50))
    expect(toldBy('cues-fit-grid')).toBe('adjusted')
    expect(screen.getByTestId('cues-fit-grid-slot-icon')).toHaveAttribute('data-icon', 'check')
    expect(fitButton()).toHaveAccessibleDescription(/^Grid aligned\. It was \d+ ms off the beats/)
  })

  // A converted track waits in To review for the DJ to look at its cues in the program. A
  // grid Auto saved by itself is not that look.
  it("leaves a converted track in To review when the save was Auto's own", async () => {
    const { save } = setup(LATE)
    const reviewReplaced = vi.fn<Api['reviewReplaced']>(async () => null)
    window.api.reviewReplaced = reviewReplaced
    await fitted()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 50))
    expect(reviewReplaced).not.toHaveBeenCalled()
  })

  // rekordbox keeps each beat as a whole millisecond. A fit that is those very beats with
  // their decimals wrote the same file again, and was told as saved with an undo to nothing.
  // «I Believe In Dreams»: the beats the program stores read off the kicks, and the fit,
  // which is those very beats with their decimals, reads on them. Nothing to save leaves the
  // DJ with the stored beats, which the list goes on reading off: taken as good, the editor
  // would say on the beats what the list and the batch say is not.
  it('takes nothing as good when the fit is the grid the program holds and that grid reads off', async () => {
    const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    const accept = vi.fn<Api['gridReviews']['accept']>(async () => true)
    const { gridAudit } = setup({ bpm: 120, firstMs: 0.4 }, READ, save, null, {
      list: async () => ({ entries: [], accepted: {} }),
      add: async () => true,
      remove: async () => true,
      accept,
      replace: async () => true,
      reviewAudio: async () => true,
      onChanged: () => () => {},
    })
    gridAudit.mockImplementation(async (_id, beats) =>
      auditHeard(beats[1] === 500 ? LATE : { bpm: 120, firstMs: 0.4 }, beats),
    )
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    fireEvent.click(fitButton())
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('noBetter'))
    expect(fitButton()).toHaveAccessibleDescription('Aligning it does not improve it')
    expect(accept).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
    expect([...unsavedCueTracks()]).toEqual([])
  })

  // Fitting the grid, finding breaks or writing cues all lean on rekordbox's grid and phrases,
  // which are of another master: each control stays where it is, off, with the one reason.
  it('closes Auto, Auto mark and Save on a track whose program analysed another audio, each saying why', async () => {
    const other = { ...READ, analysisMs: 389_170, fileMs: 411_340 }
    const target = { path: '/m/x.wav', label: 'x', fingerprint: 'f0' }
    keepDraft('103', '103|f0|null', startDraft([], 'mine'), target)
    const { gridFit, save } = setup(LATE, other)
    await ready()
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
    const why = 'rekordbox analysed other audio. Analyse it again there.'
    for (const control of ['cues-fit-grid', 'cues-auto-mark', 'cues-save']) {
      expect(screen.getByTestId(control)).toBeDisabled()
      fireEvent.focusIn(screen.getByTestId(control))
      expect(screen.getByRole('tooltip')).toHaveTextContent(why)
      fireEvent.focusOut(screen.getByTestId(control))
    }
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 's', metaKey: true })
    await new Promise((r) => setTimeout(r, 50))
    expect(save).not.toHaveBeenCalled()
    expect(gridFit).not.toHaveBeenCalled()
  })

  // Save all from this track still writes the others: only this one's changes wait.
  it('leaves out of Save all a track whose program analysed another audio', async () => {
    const other = { ...READ, analysisMs: 389_170, fileMs: 411_340 }
    const { save } = setup(LATE, other)
    await ready()
    const target = { path: '/m/x.wav', label: 'x', fingerprint: 'f0' }
    keepDraft('104', '104|f0|null', startDraft([], 'mine'), target)
    keepDraft('105', '105|f0|null', startDraft([], 'mine'), target)
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    fireEvent.click(await saveAllItem())
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0].map((r) => r.contentId).sort()).toEqual(['104', '105'])
  })

  // Surco is still reading the length that tells this track's analysis apart: its changes wait
  // as they do for its own Save, and the others are written.
  it('leaves out of Save all the track whose file length Surco is still reading', async () => {
    const { save, client } = setup(LATE, { ...READ, analysisMs: 389_170 })
    window.api.waveform = () => new Promise(() => {})
    await ready()
    act(() => {
      void client.prefetchQuery(waveformOptions('/m/g.wav', 'urgent'))
    })
    const target = { path: '/m/x.wav', label: 'x', fingerprint: 'f0' }
    keepDraft('104', '104|f0|null', startDraft([], 'mine'), target)
    keepDraft('105', '105|f0|null', startDraft([], 'mine'), target)
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    fireEvent.click(await saveAllItem())
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0].map((r) => r.contentId).sort()).toEqual(['104', '105'])
  })

  // A draft of another track kept from before it was told apart sits on that track's other
  // audio: Save all from here leaves it unsaved, told by the read the app already took.
  it('leaves out of Save all the draft of another track whose program analysed another audio', async () => {
    const { save, client } = setup(LATE)
    await ready()
    const target = { path: '/m/x.wav', label: 'x', fingerprint: 'f0' }
    client.setQueryData(trackCuesQuery('105').queryKey, {
      ...READ,
      contentId: '105',
      analysisMs: 389_170,
      fileMs: 411_340,
    })
    keepDraft('104', '104|f0|null', startDraft([], 'mine'), target)
    keepDraft('105', '105|f0|null', startDraft([], 'mine'), target)
    keepDraft('106', '106|f0|null', startDraft([], 'mine'), target)
    fireEvent.click(await saveAllItem())
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0].map((r) => r.contentId).sort()).toEqual(['104', '106'])
  })

  // Found before Surco had decoded the file, the breaks are the other audio's.
  it('accepts no suggestion kept from before on a track whose program analysed another audio', async () => {
    keepAutoMark('103', { kind: 'proposed', proposals: [{ ms: 64000, sure: true, quietBars: 8 }] })
    setup(LATE, { ...READ, analysisMs: 389_170, fileMs: 411_340 })
    await ready()
    const accept = screen.getByTestId('cues-auto-accept')
    expect(accept).toHaveAttribute('aria-disabled', 'true')
    fireEvent.keyDown(document.body, { key: 'Tab' })
    fireEvent.focusIn(accept)
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'rekordbox analysed other audio. Analyse it again there.',
    )
    fireEvent.click(accept)
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
  })

  it('saves nothing by itself on a track with other changes waiting, which are the DJ to save', async () => {
    const { save } = setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    fireEvent.click(fitButton())
    await new Promise((r) => setTimeout(r, 50))
    expect(save).not.toHaveBeenCalled()
  })

  // The program's queue keeps one save per track. Saved on top of a save of the DJ's that
  // still waits there, the two become one, and undoing the grid would take their cues too.
  it('saves nothing by itself on a track with a save of the DJ still waiting in the queue', async () => {
    const waiting = {
      wanted: [{ id: 'c1', ms: 64000, kind: 1, color: 0 }],
      fingerprint: READ.fingerprint,
    }
    const { save } = setup(LATE, READ, undefined, waiting)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    await new Promise((r) => setTimeout(r, 50))
    expect(save).not.toHaveBeenCalled()
  })

  // The batch adjusted this track and its entry in To review holds the grid the DJ had. Auto
  // saving a closer one by itself is nobody's look at the track: with the entry closed, the
  // grid and cues of before Surco could not be recovered any more.
  it('keeps the entry of a grid Surco adjusted before, on the grid it has just saved', async () => {
    const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    const entry: GridReviewEntry = {
      collection: '',
      contentId: '103',
      path: '/m/g.wav',
      label: 'Gowan',
      at: 1,
      state: {
        kind: 'adjusted',
        beforeMs: 80,
        afterMs: 46,
        zones: 1,
        was: { grid: { bpm: 120, anchorMs: 80 }, cues: [], flowId: 'mine' },
        left: { grid: { bpm: 120, anchorMs: 0 }, cues: [{ ms: 32000, kind: 1 }] },
      },
    }
    // The store as the main process keeps it: one entry a track, the last one written.
    let stored: GridReviewEntry[] = [entry]
    const accept = vi.fn<Api['gridReviews']['accept']>(async () => {
      stored = []
      return true
    })
    setup(LATE, () => (save.mock.calls.length % 2 === 1 ? FITTED : READ), save, null, {
      list: async () => ({ entries: structuredClone(stored), accepted: {} }),
      remove: async () => {
        stored = []
        return true
      },
      add: async (added) => {
        stored = added
        return true
      },
      accept,
      replace: async () => true,
      reviewAudio: async () => true,
      onChanged: () => () => {},
    })
    await screen.findByTestId('grid-review-notice')
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(stored[0]?.state).toMatchObject({
        left: { grid: { anchorMs: expect.closeTo(46, 0) } },
      }),
    )
    // The editor now holds a track that no longer reads as the entry it had said.
    await new Promise((r) => setTimeout(r, 100))
    expect(stored).toHaveLength(1)
    expect(stored[0].state).toMatchObject({ kind: 'adjusted', was: { grid: { anchorMs: 80 } } })
    expect(accept).not.toHaveBeenCalled()
    expect(save.mock.calls[0][0][0].handGridIn).toBeUndefined()
    // Undone, the track is back on the grid the batch left: the entry has to say so again,
    // or it is taken for a track changed since and the DJ's own grid has no way back.
    fireEvent.click(screen.getByTestId('cues-step-back'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(stored[0]?.state).toMatchObject({ left: { grid: { anchorMs: 0 } } }))
    await new Promise((r) => setTimeout(r, 100))
    expect(stored).toHaveLength(1)
    expect(stored[0].state).toMatchObject({ afterMs: 46, was: { grid: { anchorMs: 80 } } })
  })

  // Nobody saw the track without the grid: the program may well hold it. Told as failed, the
  // grid went back on screen as unsaved and the way back to the one it replaced was never kept.
  it('keeps the way back when it cannot tell whether the program took the grid', async () => {
    const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    setup(LATE, () => (save.mock.calls.length > 0 ? FITTED : READ), save)
    window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
      throw new Error('busy')
    })
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    expect(screen.queryByTestId('cues-save-failed')).toBeNull()
    expect([...unsavedCueTracks()]).toEqual([])
  })

  // rekordbox refuses some saves with a notice and no error (a track with more than 8 hot
  // cues). Surco said the grid was saved, and the track came back off the beats in the list.
  it('says the save failed and keeps the grid unsaved on screen when the program did not take it', async () => {
    const { save } = setup(LATE)
    await fitted()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
    // No save to take back: undo steps the grid on screen and writes nothing.
    fireEvent.click(screen.getByTestId('cues-step-back'))
    await new Promise((r) => setTimeout(r, 50))
    expect(save).toHaveBeenCalledTimes(1)
  })

  // The save empties the draft and the refusal brings it back with its steps, which are as old
  // as they were: a Reviewed pressed while the program was deciding is still the DJ's last.
  it('undoes a Reviewed pressed while the program decides before the step its refusal brought back', async () => {
    const reviewed = vi.fn()
    let waiting: QueuedCues | null = null
    const save = vi.fn<Api['cues']['save']>(async ([req]) => {
      waiting = { wanted: req.wanted, fingerprint: req.fingerprint, grid: req.grid }
      return { skipped: [] }
    })
    setup(LATE, READ, save)
    window.api.cues.queued = vi.fn<Api['cues']['queued']>(async () => waiting)
    let refuse = () => {}
    window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
      await new Promise<void>((resolve) => {
        refuse = resolve
      })
      waiting = null
    })
    await fitted()
    await waitFor(() => expect(window.api.cues.settle).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
    pushActionUndo({ undo: reviewed })
    refuse()
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(screen.getByTestId('cues-step-back')).toBeEnabled()
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    expect(reviewed).toHaveBeenCalledOnce()
    expect(screen.getByTestId('cues-step-back')).toBeEnabled()
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeDisabled())
  })

  // Turned down, the grid is on screen with nothing saved, and it is still the DJ's last step.
  it.each([
    ['the queue tells along with the refusal', async () => {}],
    // The editor is mounted by then on the track with no save waiting, and no step.
    [
      'the queue tells a while before the refusal',
      async (client: QueryClient) => {
        await client.fetchQuery({ ...queuedCuesQuery('103'), staleTime: 0 })
        await new Promise((r) => setTimeout(r, 50))
      },
    ],
  ])(
    'takes back the refused grid with a ⌘Z pressed while the program decides, never a Reviewed from before, when %s',
    async (_, told) => {
      const reviewed = vi.fn()
      let waiting: QueuedCues | null = null
      const save = vi.fn<Api['cues']['save']>(async ([req]) => {
        waiting = { wanted: req.wanted, fingerprint: req.fingerprint, grid: req.grid }
        return { skipped: [] }
      })
      const { client } = setup(LATE, READ, save)
      window.api.cues.queued = vi.fn<Api['cues']['queued']>(async () => waiting)
      let refuse = () => {}
      window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
        await new Promise<void>((resolve) => {
          refuse = resolve
        })
        waiting = null
        await told(client)
      })
      await ready()
      pushActionUndo({ undo: reviewed })
      await fitted()
      await waitFor(() => expect(window.api.cues.settle).toHaveBeenCalled())
      await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
      fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
      refuse()
      expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
      await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeDisabled())
      expect(screen.queryByTestId('cues-unsaved')).toBeNull()
      expect(save).toHaveBeenCalledOnce()
      expect(reviewed).not.toHaveBeenCalled()
      fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
      expect(reviewed).toHaveBeenCalledOnce()
    },
  )

  // The tick says the grid is in the program. While the save Cuadrar started has not ended, the
  // slot keeps the look of work under way; once it is through and taken, it says «Cuadrada».
  it('keeps the slot at work while the save of the adjusted grid runs, and ticks once it is taken', async () => {
    let release = () => {}
    let taken = 0
    const save = vi.fn<Api['cues']['save']>(
      () =>
        new Promise((done) => {
          release = () => {
            taken++
            done({ skipped: [] })
          }
        }),
    )
    setup(LATE, () => (taken > 0 ? FITTED : READ), save)
    await fitted()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    const box = screen.getByTestId('cues-fit-grid-slot').className
    const button = fitButton().className
    expect(toldBy('cues-fit-grid')).toBe('measuring')
    act(() => release())
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
    expect(screen.getByTestId('cues-fit-grid-slot').className).toBe(box)
    expect(fitButton().className).toBe(button)
  })

  // A second press while the save of the first ran judged the grid it had just laid, said
  // «Ya cuadra» over «Cuadrada» and kept the tick when rekordbox then refused the save. The
  // button is at work as its slot is until the save comes back, and takes no press.
  it.each([
    ['folded', 'cues-fit-grid'],
    ['full screen', 'cues-grid-auto'],
  ] as const)(
    'takes no second press %s while the save of the grid it adjusted runs, and tells a refusal as not saved',
    async (layout, button) => {
      let release = () => {}
      const save = vi.fn<Api['cues']['save']>(
        () =>
          new Promise((done) => {
            release = () => done({ skipped: [] })
          }),
      )
      setup(LATE, READ, save)
      await ready()
      if (layout === 'full screen') fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() =>
        expect(screen.getByTestId(button)).toHaveAttribute('data-needs-fix', 'true'),
      )
      const box = screen.getByTestId(`${button}-slot`).className
      const look = screen.getByTestId(button).className
      fireEvent.click(screen.getByTestId(button))
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
      const judged = vi.mocked(judgeAuto).mock.calls.length
      expect(screen.getByTestId(button)).toHaveAttribute('aria-busy', 'true')
      fireEvent.click(screen.getByTestId(button))
      await new Promise((r) => setTimeout(r, 50))
      expect(vi.mocked(judgeAuto).mock.calls.length).toBe(judged)
      expect(toldBy(button)).toBe('measuring')
      act(() => release())
      await waitFor(() => expect(toldBy(button)).toBe('unsaved'))
      expect(screen.getByTestId(button)).not.toHaveAttribute('aria-busy')
      expect(screen.getByTestId(`${button}-slot`).className).toBe(box)
      expect(screen.getByTestId(button).className).toBe(look)
    },
  )

  // Traktor keeps a grid as its first downbeat within the first bar and the tempo to six
  // decimals, Engine as beats in samples from the first one in the track. A fit that moved the
  // first downbeat before 0:00 reads back from another downbeat, and «Cuadrada» went with the
  // save, though the beats Traktor or Engine hold are those of the grid it squared.
  it.each([
    ['Traktor', 'traktor:HD/:m/:g.wav'],
    ['Engine', 'engine:7'],
  ] as const)(
    'keeps telling the adjustment once the editor opens on the grid %s saved',
    async (program, contentId) => {
      const late = GRID.map((b) => ({ ...b, ms: b.ms + 20 }))
      const heldBy = (anchorMs: number, bpm: number) => {
        const period = 60000 / bpm
        const bar = 4 * period
        if (program === 'Traktor') {
          const start = Number((((anchorMs % bar) + bar) % bar).toFixed(6))
          const step = 60000 / Number(bpm.toFixed(6))
          return Array.from({ length: 800 }, (_, i) => i - Math.floor(start / step))
            .map((n) => ({ ms: start + n * step, beat: (((n % 4) + 4) % 4) + 1 }))
            .filter((b) => b.ms <= READ.durationMs)
        }
        const rate = 44100
        const first = Math.ceil(-anchorMs / period)
        return Array.from({ length: 800 }, (_, i) => first + i)
          .map((k) => ({
            ms: ((((anchorMs + k * period) / 1000) * rate) / rate) * 1000,
            beat: (((k % 4) + 4) % 4) + 1,
          }))
          .filter((b) => b.ms <= READ.durationMs)
      }
      let held: TrackCues = { ...READ, grid: late, clockLeadMs: 0 }
      const save = vi.fn<Api['cues']['save']>(async ([req]) => {
        held = {
          ...held,
          cues: req.wanted.map((c, i) => ({ ...c, id: c.id ?? `s${i}` })),
          grid: req.grid ? heldBy(req.grid.anchorMs, req.grid.bpm) : held.grid,
          fingerprint: `${held.fingerprint}+`,
        }
        return { skipped: [] }
      })
      setup({ bpm: 120, firstMs: -26 }, () => held, save, null, undefined, contentId)
      await ready()
      await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
      fireEvent.click(fitButton())
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
      expect(save.mock.calls[0][0][0].grid?.anchorMs).toBeLessThan(0)
      await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
      await new Promise((r) => setTimeout(r, 50))
      expect(screen.queryByTestId('cues-save-failed')).toBeNull()
      expect(toldBy('cues-fit-grid')).toBe('adjusted')
    },
  )

  // The library queue keeps a save it could not write (the collection read-only, its backup
  // failed) and says so to the window, not to the editor: the slot said «Cuadrada» with the
  // tick over a grid still waiting in the queue. It says it is not saved, as main's notice does.
  it.each([
    ['refused', { refused: 'read-only' }],
    [
      'refused after an earlier write of the batch',
      { tracks: 1, changes: 0, notices: [], written: [], rest: 'write-failed' },
    ],
  ] as const)(
    'tells a save the library queue %s as not saved, beside Cuadrar and under the editor',
    async (_how, told) => {
      let waiting: QueuedCues | null = null
      const save = vi.fn<Api['cues']['save']>(async ([req]) => {
        waiting = {
          wanted: req.wanted,
          fingerprint: req.fingerprint,
          grid: req.grid,
          gridFingerprint: req.gridFingerprint,
        }
        return { skipped: [] }
      })
      setup(LATE, READ, save)
      window.api.cues.queued = vi.fn<Api['cues']['queued']>(async () => waiting)
      // The queue tells every window of its program, as main broadcasts it, before the save settles.
      window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
        for (const [program, cb] of vi.mocked(window.api.dj.onCueQueueApplied).mock.calls)
          if (program === 'rekordbox') act(() => cb(told as RekordboxQueueApplied))
      })
      await fitted()
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('unsaved'))
      expect(screen.getByTestId('cues-fit-grid-slot')).toHaveAttribute('data-tone', 'warn')
      expect(screen.getByTestId('cues-save-failed')).toBeInTheDocument()
      // Written once the collection can be written again, the queue says so: saved.
      const written: RekordboxQueueApplied = {
        tracks: 1,
        changes: 0,
        notices: [],
        written: [],
        cues: ['/m/g.wav'],
      }
      for (const [program, cb] of vi.mocked(window.api.dj.onCueQueueApplied).mock.calls)
        if (program === 'rekordbox') act(() => cb(written))
      await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
      expect(screen.queryByTestId('cues-save-failed')).toBeNull()
    },
  )

  // The grid the queue could not write is the one the editor shows, waiting there: a second
  // press judged it on the beats and said «already on the beats» with the tick, while the
  // program still held the grid off them.
  it('tells a grid the library queue refused as not saved when Cuadrar is pressed on it again', async () => {
    let waiting: QueuedCues | null = null
    const save = vi.fn<Api['cues']['save']>(async ([req]) => {
      waiting = {
        wanted: req.wanted,
        fingerprint: req.fingerprint,
        grid: req.grid,
        gridFingerprint: req.gridFingerprint,
      }
      return { skipped: [] }
    })
    setup(LATE, READ, save)
    window.api.cues.queued = vi.fn<Api['cues']['queued']>(async () => waiting)
    window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
      for (const [program, cb] of vi.mocked(window.api.dj.onCueQueueApplied).mock.calls)
        if (program === 'rekordbox') act(() => cb({ refused: 'read-only' }))
    })
    await fitted()
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('unsaved'))
    await waitFor(() => expect(fitButton()).toBeEnabled())
    fireEvent.click(fitButton())
    await new Promise((r) => setTimeout(r, 100))
    expect(toldBy('cues-fit-grid')).toBe('unsaved')
    expect(save).toHaveBeenCalledTimes(1)
  })

  // The queue tells every window when it could not write, whatever tracks it held. A track
  // with no save waiting there was marked anyway, and once a save of it went to the queue by
  // another way (Save all, a twin's save) it read as not saved while that save only waited.
  it.each([
    ['refused', { refused: 'read-only' }],
    [
      'refused after an earlier write of the batch',
      { tracks: 1, changes: 0, notices: [], written: [], rest: 'write-failed' },
    ],
  ] as const)(
    'tells nothing on a track with no save in the library queue when the queue %s',
    async (_how, told) => {
      let waiting: QueuedCues | null = null
      const { client } = setup(LATE)
      window.api.cues.queued = vi.fn<Api['cues']['queued']>(async () => waiting)
      await ready()
      for (const [program, cb] of vi.mocked(window.api.dj.onCueQueueApplied).mock.calls)
        if (program === 'rekordbox') act(() => cb(told as RekordboxQueueApplied))
      waiting = { wanted: [{ id: 'c1', ms: 32000, kind: 1, color: 0 }], fingerprint: 'f0' }
      await act(() => client.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] }))
      await ready()
      await waitFor(() => expect(screen.getByTestId('cues-discard')).toBeEnabled())
      expect(screen.queryByTestId('cues-save-failed')).toBeNull()
      expect(toldBy('cues-fit-grid')).not.toBe('unsaved')
    },
  )

  // rekordbox refused the save of the grid Cuadrar adjusted, and the slot went on saying
  // «Cuadrada» with a tick beside «save failed». It says the grid is not saved, and a screen
  // reader hears that once after the verdict it heard first.
  it('tells a refused save beside Cuadrar instead of the tick, and announces it once', async () => {
    const { save } = setup(LATE)
    await fitted()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await screen.findByTestId('cues-save-failed')
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('unsaved'))
    expect(screen.getByTestId('cues-fit-grid-slot')).toHaveAttribute('data-tone', 'warn')
    expect(fitButton()).toHaveAccessibleDescription('rekordbox did not save the change')
    const region = screen.getByTestId('cues-fit-grid-announce')
    await waitFor(() => expect(region).toHaveTextContent('rekordbox did not save the change'))
    const said = region.textContent
    await new Promise((r) => setTimeout(r, 50))
    expect(region.textContent).toBe(said)
  })

  // In the app the save sits in the program's queue until the program answers, and the
  // editor is mounted anew for every change of that queue. The editor that made the save is
  // gone by the time rekordbox refuses it, and with it went the notice and the unsaved grid.
  it('says the save failed and keeps the grid unsaved when the refused save passed through the queue', async () => {
    let waiting: QueuedCues | null = null
    const save = vi.fn<Api['cues']['save']>(async ([req]) => {
      waiting = {
        wanted: req.wanted,
        fingerprint: req.fingerprint,
        grid: req.grid,
        gridFingerprint: req.gridFingerprint,
      }
      return { skipped: [] }
    })
    setup(LATE, READ, save)
    window.api.cues.queued = vi.fn<Api['cues']['queued']>(async () => waiting)
    // The program is done with the save: refused, it is out of the queue and the track is as it was.
    window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
      await new Promise((r) => setTimeout(r, 30))
      waiting = null
    })
    await fitted()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
    expect([...unsavedCueTracks()]).toEqual(['103'])
    expect(screen.getByTestId('cues-step-back')).toBeEnabled()
    fireEvent.click(screen.getByTestId('cues-step-back'))
    await new Promise((r) => setTimeout(r, 50))
    expect(save).toHaveBeenCalledTimes(1)
  })

  // A DJ saved Auto's grid by hand on a track rekordbox refused (more hot cues than Surco's 8).
  // The editor took the save as done, dropped the draft and showed rekordbox's old grid, so it
  // looked as if saving had put the grid off the beats.
  it("keeps the DJ's own save unsaved and says it failed when the program did not take it", async () => {
    const { save } = setup(LATE)
    await ready()
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
    expect([...unsavedCueTracks()]).toEqual(['103'])
  })

  // «Sin guardar» beside Cuadrar is about a save of the grid it squared that did not go through.
  // A save of the cues that failed before the press said it of a grid nobody had tried to save,
  // which is on screen squared and waits for the DJ's save like any change.
  // The grid Cuadrar squared was saved and taken. A later save of the cues alone that failed
  // turned the slot to «Sin guardar», though the grid it speaks of is in the program.
  it('keeps saying squared once its grid is saved, when a later save of the cues alone fails', async () => {
    let taken = 0
    const save = vi.fn<Api['cues']['save']>(async () => {
      if (taken > 0) throw new Error('locked')
      taken++
      return { skipped: [] }
    })
    setup(LATE, () => (taken > 0 ? FITTED : READ), save)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(save.mock.calls[1][0][0].grid).toBeUndefined()
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(toldBy('cues-fit-grid')).toBe('adjusted')
  })

  it('says squared, not unsaved, after a save that failed before the press, until a save of it fails too', async () => {
    const save = vi.fn<Api['cues']['save']>(async () => {
      throw new Error('locked')
    })
    setup(LATE, READ, save)
    await ready()
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    fireEvent.click(screen.getByTestId('cues-save'))
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(['adjusted', 'unsaved']).toContain(toldBy('cues-fit-grid')))
    expect(toldBy('cues-fit-grid')).toBe('adjusted')
    expect(save).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('unsaved'))
  })

  // A program that wrote only part of a save changes the track all the same, and the editor is
  // mounted anew on it: the draft has to come back under the key the track has now.
  it("keeps the DJ's own save unsaved when the program wrote only part of it", async () => {
    let now = READ
    const save = vi.fn<Api['cues']['save']>(async () => {
      now = { ...READ, fingerprint: 'f1' }
      return { skipped: [] }
    })
    setup(LATE, () => now, save)
    await ready()
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
    expect([...unsavedCueTracks()]).toEqual(['103'])
  })

  // An edit made while the program answers is kept under the key the track had at the save:
  // moved under the one it has now, it is still there when the editor is mounted anew.
  it('keeps what the DJ edited while the program answered a save it wrote only part of', async () => {
    let now = READ
    const save = vi.fn<Api['cues']['save']>(async () => {
      now = { ...READ, fingerprint: 'f1' }
      return { skipped: [] }
    })
    setup(LATE, () => now, save)
    let answer = () => {}
    window.api.cues.settle = vi.fn<Api['cues']['settle']>(
      () => new Promise<void>((r) => (answer = r)),
    )
    await ready()
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(window.api.cues.settle).toHaveBeenCalled())
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 100 })
    fireEvent.mouseUp(window, { clientX: 100 })
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
    await waitFor(() => expect(screen.getByTestId('cue-wave-call-100000')).toBeInTheDocument())
    act(() => answer())
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(screen.getByTestId('cue-wave-call-100000')).toBeInTheDocument()
    expect([...unsavedCueTracks()]).toEqual(['103'])
  })

  // Another save of the track still waits in the queue when the check fails, and the DJ already
  // left the track. The draft rests on that save, so once it lands and the track reads as it
  // wrote, the draft is still there for the track.
  it('keeps the draft of a refused save when the save still waiting for the track lands', async () => {
    let now = READ
    let waiting: QueuedCues | null = null
    const other = [{ ms: 64000, kind: 0, color: null }]
    const save = vi.fn<Api['cues']['save']>(async () => {
      now = { ...READ, fingerprint: 'f1' }
      waiting = { wanted: other, fingerprint: 'f1' }
      return { skipped: [] }
    })
    const { unmount } = setup(LATE, () => now, save)
    window.api.cues.queued = vi.fn<Api['cues']['queued']>(async () => waiting)
    let answer = () => {}
    const settle = vi.fn<Api['cues']['settle']>(() => new Promise<void>((r) => (answer = r)))
    window.api.cues.settle = settle
    await ready()
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(settle).toHaveBeenCalled())
    unmount()
    answer()
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual(['103']))
    const landed = { ...READ, fingerprint: 'f2', cues: [{ id: 'w1', ...other[0] }] }
    expect(keptDraftOn('103', landed, null)?.cues).toEqual([])
  })

  it("takes the DJ's own save as done once the track reads as saved", async () => {
    let now = READ
    const save = vi.fn<Api['cues']['save']>(async ([req]) => {
      now = { ...READ, cues: req.wanted.map((c, i) => ({ ...c, id: `s${i}` })), fingerprint: 'f1' }
      return { skipped: [] }
    })
    setup(LATE, () => now, save)
    await ready()
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual([]))
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByTestId('cues-save-failed')).toBeNull()
  })
})

// A 140.00 BPM track whose grid was already right got a two-zone grid with a 30 ms step from
// the editor's Auto: it went on screen before it was judged, and the DJ saved it believing it
// good. In the booth a grid Auto made worse ruins the set, so a doubtful fit never reaches the
// screen, and the DJ is told why nothing changed.
describe('Auto judging the fit before it touches the grid', () => {
  const said = (kind: string, sentence: string | RegExp) => {
    expect(toldBy('cues-fit-grid')).toBe(kind)
    expect(fitButton()).toHaveAccessibleDescription(sentence)
  }
  const pressed = async () => {
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    fireEvent.click(fitButton())
  }
  const untouched = async (save: ReturnType<typeof setup>['save']) => {
    await new Promise((r) => setTimeout(r, 50))
    expect(save).not.toHaveBeenCalled()
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
    expect([...unsavedCueTracks()]).toEqual([])
  }

  it('leaves a grid that already reads on the kicks as it is, and says so', async () => {
    const { save } = setup({ bpm: 120, firstMs: 3 })
    await pressed()
    await untouched(save)
    said('on', 'The grid was already on the beats. Nothing was changed')
    // Said inside the button, in the box it keeps whatever it says.
    expect(fitButton()).toContainElement(screen.getByTestId('cues-fit-grid-slot'))
  })

  it('leaves the grid as it is when the fit does not read closer to the kicks, and says so', async () => {
    const { save, gridAudit } = setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    gridAudit.mockImplementation(async (_id, beats) =>
      auditHeard({ bpm: 120, firstMs: 120 }, beats),
    )
    fireEvent.click(fitButton())
    await untouched(save)
    said('noBetter', 'Aligning it does not improve it')
  })

  // A lit button asks for a press. Once a press on this very grid has said it does nothing
  // (no better, already on the beats, nothing to measure), the light beside that answer was a
  // promise the next press would break the same way. It comes back only with another grid.
  it.each([
    ['noBetter', (beats: number[]) => auditHeard({ bpm: 120, firstMs: 120 }, beats)],
    ['on', (beats: number[]) => auditHeard(ON_BEAT, beats)],
    ['unmeasured', () => null],
  ] as const)(
    'stops asking for a press once a press said %s on this grid, and asks again once the grid moves',
    async (kind, heard) => {
      const { gridAudit } = setup(LATE)
      await ready()
      await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
      const box = screen.getByTestId('cues-fit-grid-slot').className
      const button = fitButton().className
      gridAudit.mockImplementation(async (_id, beats) => heard(beats))
      fireEvent.click(fitButton())
      await waitFor(() => expect(toldBy('cues-fit-grid')).toBe(kind))
      expect(fitButton()).not.toHaveAttribute('data-needs-fix')
      expect(screen.getByTestId('cues-fit-grid-slot').className).toBe(box)
      expect(fitButton().className).toBe(button)
      gridAudit.mockImplementation(async (_id, beats) => auditHeard(LATE, beats))
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
      expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix')
      fireEvent.click(screen.getByTestId('cues-grid-right'))
      await waitFor(() =>
        expect(screen.getByTestId('cues-grid-auto')).toHaveAttribute('data-needs-fix', 'true'),
      )
      expect(toldBy('cues-grid-auto')).toBe('off')
    },
  )

  // A press that answers a cue would move, or another tempo, laid nothing: the next press on
  // that grid asks the same and answers the same, so the light that asked for it goes out, as
  // after «No mejora». Moving the grid asks again.
  it.each([
    ['cueJump', { bpm: 120.6, firstMs: 0 }, [{ id: 'c1', ms: 300000, kind: 1, color: 0 }]],
    ['tempo', { bpm: 160, firstMs: 46 }, []],
  ] as const)(
    'stops asking for a press once a press said %s on this grid, and asks again once the grid moves',
    async (kind, fit, cues) => {
      const { gridAudit } = setup(fit, { ...READ, cues: [...cues] })
      gridAudit.mockImplementation(async (_id, beats) => auditHeard(LATE, beats))
      await ready()
      await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
      const box = screen.getByTestId('cues-fit-grid-slot').className
      const button = fitButton().className
      fireEvent.click(fitButton())
      await waitFor(() => expect(toldBy('cues-fit-grid')).toBe(kind))
      expect(fitButton()).not.toHaveAttribute('data-needs-fix')
      expect(screen.getByTestId('cues-fit-grid-slot').className).toBe(box)
      expect(fitButton().className).toBe(button)
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
      expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix')
      fireEvent.click(screen.getByTestId('cues-grid-right'))
      await waitFor(() =>
        expect(screen.getByTestId('cues-grid-auto')).toHaveAttribute('data-needs-fix', 'true'),
      )
    },
  )

  // «Movería un cue» is said of the cues it was judged with. The DJ deleted that cue and the
  // slot went on saying it with the light out, in both layouts and on coming back to the track,
  // when a press would now square the grid. Undone, the cue is back and so is what was said.
  it('stops saying a cue would move once the DJ takes that cue away, and asks for a press again', async () => {
    const { gridAudit, show } = setup(
      { bpm: 120.6, firstMs: 0 },
      { ...READ, cues: [{ id: 'c1', ms: 300000, kind: 1, color: 0 }] },
    )
    gridAudit.mockImplementation(async (_id, beats) => auditHeard(LATE, beats))
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('cueJump'))
    fireEvent.click(screen.getByTestId('cue-wave-hot-A'), { clientX: 300 })
    fireEvent.click(screen.getByTestId('cues-delete'))
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('off'))
    expect(fitButton()).toHaveAttribute('data-needs-fix', 'true')
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    expect(toldBy('cues-grid-auto')).toBe('off')
    expect(screen.getByTestId('cues-grid-auto')).toHaveAttribute('data-needs-fix', 'true')
    fireEvent.click(screen.getByTestId('section-maximize'))
    show('104')
    await ready()
    show('103')
    await waitFor(() => expect(fitButton()).toBeEnabled())
    expect(toldBy('cues-fit-grid')).toBe('off')
    expect(fitButton()).toHaveAttribute('data-needs-fix', 'true')
    fireEvent.click(screen.getByTestId('cues-step-back'))
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('cueJump'))
    expect(fitButton()).not.toHaveAttribute('data-needs-fix')
  })

  it('leaves the grid as it is when the fit would move a cue off its beat, and says how far', async () => {
    const { save } = setup(
      { bpm: 120.6, firstMs: 0 },
      { ...READ, cues: [{ id: 'c1', ms: 300000, kind: 1, color: 0 }] },
    )
    await pressed()
    await untouched(save)
    said('cueJump', /A cue would move \d+ ms/)
  })

  // A grid moved 45 ms late by hand and saved has its first beat at 43.4 ms; the line Auto puts
  // back before it falls at -1.6 ms. rekordbox refuses the save of a cue before 0:00, and a track
  // that starts on the kick should not be left unsquared for 1.6 ms: the cue on that first beat
  // is saved at 0:00 with the fitted grid.
  const startingOnTheKick = () => {
    const period = 60000 / 128
    const grid = Array.from({ length: 760 }, (_, i) => ({
      ms: Math.round(43.4 + i * period),
      beat: (i % 4) + 1,
    }))
    return { ...READ, grid, cues: [{ id: 'c1', ms: grid[0].ms, kind: 1, color: 0 }] }
  }

  it('saves the fit with the cue at 0:00 when it would carry it a hair before the start of the track', async () => {
    const { save } = setup({ bpm: 128, firstMs: -1.6 }, startingOnTheKick())
    await pressed()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    const [request] = save.mock.calls[0][0]
    expect(request.grid?.anchorMs).toBeCloseTo(-1.6, 1)
    expect(request.wanted.map((c) => c.ms)).toEqual([0])
  })

  // Laid at 0:00 a cue carried 5.6 ms before the start would sit off its kick by more than the
  // strictest tolerance a DJ can pick, and rekordbox refuses it where the fit carries it. Nothing
  // is laid or saved, and the slot says why.
  it('leaves the grid as it is when the fit would carry a cue further before the start than a hair', async () => {
    const { save } = setup({ bpm: 128, firstMs: -5.6 }, startingOnTheKick())
    await pressed()
    await untouched(save)
    said('cueJump', /A cue would move \d+ ms/)
  })

  it('leaves the grid as it is when Surco hears another tempo, and says which', async () => {
    const { save } = setup({ bpm: 160, firstMs: 46 })
    await pressed()
    await untouched(save)
    said('tempo', 'Surco hears 160 BPM and rekordbox says 120')
  })

  it('applies nothing on a track Surco has not measured yet', async () => {
    const { save, gridAudit } = setup(LATE)
    gridAudit.mockImplementation(async () => null)
    await pressed()
    await untouched(save)
    said('unmeasured', 'No beats to measure')
  })

  // A save of the DJ's still waits in the program's queue: Auto never saves over it, and a fit
  // that is not an adjustment does not go on screen for the DJ to save with theirs.
  it('applies nothing on a grid already on the kicks while a save of the DJ waits in the queue', async () => {
    const waiting = {
      wanted: [{ id: 'c1', ms: 64000, kind: 1, color: 0 }],
      fingerprint: READ.fingerprint,
    }
    const { save } = setup({ bpm: 120, firstMs: 3 }, READ, undefined, waiting)
    await pressed()
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
    expect(save).not.toHaveBeenCalled()
    said('on', 'The grid was already on the beats. Nothing was changed')
  })

  it('leaves what the DJ did while Surco measured, and lays no fit over it', async () => {
    const { save, gridAudit } = setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const held: (() => void)[] = []
    gridAudit.mockImplementation(
      (_id, beats) => new Promise((resolve) => held.push(() => resolve(auditHeard(LATE, beats)))),
    )
    fireEvent.click(fitButton())
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    await waitFor(() => expect(held.length).toBeGreaterThan(0))
    for (const release of held) release()
    await new Promise((r) => setTimeout(r, 50))
    for (const release of held) release()
    await new Promise((r) => setTimeout(r, 50))
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    const [request] = save.mock.calls[0][0]
    expect(request.wanted).toEqual([])
    expect(request.grid?.anchorMs ?? 0).toBeCloseTo(0, 0)
  })

  it('applies nothing and saves nothing on a track with unsaved changes when the fit does not improve', async () => {
    const { save, gridAudit } = setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    gridAudit.mockImplementation(async (_id, beats) =>
      auditHeard({ bpm: 120, firstMs: 120 }, beats),
    )
    fireEvent.click(fitButton())
    await waitFor(() => said('noBetter', 'Aligning it does not improve it'))
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][0][0].grid?.anchorMs ?? 0).toBeCloseTo(0, 0)
  })

  // The grid the DJ changed while Surco measured is not the one that was judged, so it is
  // not taken as good in To review either.
  it('takes nothing as good when the DJ touched the track while Surco measured', async () => {
    const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    const accept = vi.fn<Api['gridReviews']['accept']>(async () => true)
    const { gridAudit } = setup({ bpm: 120, firstMs: 0.4 }, READ, save, null, {
      list: async () => ({ entries: [], accepted: {} }),
      add: async () => true,
      remove: async () => true,
      accept,
      replace: async () => true,
      reviewAudio: async () => true,
      onChanged: () => () => {},
    })
    const heard = (beats: number[]) =>
      auditHeard(beats[1] === 500 ? LATE : { bpm: 120, firstMs: 0.4 }, beats)
    gridAudit.mockImplementation(async (_id, beats) => heard(beats))
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const held: (() => void)[] = []
    gridAudit.mockImplementation(
      (_id, beats) => new Promise((resolve) => held.push(() => resolve(heard(beats)))),
    )
    fireEvent.click(fitButton())
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    await waitFor(() => expect(held.length).toBeGreaterThan(0))
    for (let round = 0; round < 4; round++) {
      for (const release of held.splice(0)) release()
      await new Promise((r) => setTimeout(r, 20))
    }
    await expect(vi.mocked(judgeAuto).mock.results.at(-1)?.value).resolves.toMatchObject({
      kind: 'review',
      reason: { kind: 'noBetter' },
    })
    await waitFor(() => expect(fitButton()).not.toHaveAttribute('aria-busy'))
    expect(accept).not.toHaveBeenCalled()
  })

  // Full screen's button says it inside too, in one box with or without a reason.
  it('keeps the button’s box in full screen too, with or without a reason', async () => {
    const { gridAudit } = setup(LATE)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    const button = () => screen.getByTestId('cues-grid-auto')
    const box = button().className
    expect(screen.getByTestId('cues-grid-auto-slot')).toHaveAttribute('aria-hidden', 'true')
    expect(button()).toContainElement(screen.getByTestId('cues-grid-auto-slot'))
    gridAudit.mockImplementation(async () => null)
    fireEvent.click(button())
    await waitFor(() => expect(tellsVerdict('cues-grid-auto')).toBe(true))
    expect(button().className).toBe(box)
  })

  it('says it on the Auto of full screen too, and stops once the grid changes', async () => {
    setup({ bpm: 120, firstMs: 3 })
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(toldBy('cues-grid-auto')).toBe('on'))
    expect(screen.getByTestId('cues-grid-auto')).toHaveAccessibleDescription(
      'The grid was already on the beats. Nothing was changed',
    )
    expect(screen.getByTestId('cues-grid-auto')).toContainElement(
      screen.getByTestId('cues-grid-auto-slot'),
    )
    fireEvent.click(screen.getByTestId('cues-grid-right'))
    await waitFor(() => expect(tellsVerdict('cues-grid-auto')).toBe(false))
  })
})

// After Cuadrar moves the grid the DJ sees the new lines against the old ones by eye on the
// kicks. Cuadrar saves what it lays at once, so the old grid held for good under the new one only
// read as a grid twice over: it is there to show while the slot says Cuadrar adjusted this grid,
// shown a moment when an action lays the fit and again while the DJ points at Cuadrar.
describe('The grid before Cuadrar on the zoomed wave', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
  afterEach(() => vi.useRealTimers())
  const oldLines = () => screen.queryAllByTestId('cue-detail-grid-before')
  const shiftSaid = () => screen.queryByTestId('cue-detail-grid-shift')?.textContent ?? null
  const drawn = () => oldLines().length > 0 && shiftSaid() !== null
  const gone = () => oldLines().length === 0 && shiftSaid() === null
  const shownAs = (shown: 'true' | 'false') =>
    drawn() &&
    screen.getByTestId('cue-detail-grid-before-layer').dataset.shown === shown &&
    screen.getByTestId('cue-detail-grid-shift').dataset.shown === shown
  const inView = () => shownAs('true')
  const outOfView = () => shownAs('false')
  const momentPasses = () => act(() => vi.advanceTimersByTime(GRID_BEFORE_HOLD_MS))
  // Other changes waiting keep the fit unsaved, so undo and discard step within the editor.
  const adjusted = async () => {
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    expect(gone()).toBe(true)
    fireEvent.click(fitButton())
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
  }

  it('shows the grid it had under the new one, with how far it moved, for a moment once Cuadrar has adjusted it', async () => {
    setup(LATE)
    await adjusted()
    expect(inView()).toBe(true)
    momentPasses()
    expect(outOfView()).toBe(true)
    expect(shiftSaid()).toBe('+46 ms')
    expect(oldLines().map((l) => Number(l.dataset.ms))).toContain(2000)
    expect(screen.queryAllByTestId('cue-detail-bar').map((l) => Number(l.dataset.ms))).toContain(
      2046,
    )
  })

  // A file that starts mid-kick has its first beat drawn at 0, only for the eye: the grid the
  // DJ looked at had that line, so the grid before keeps it too.
  it('keeps the first beat drawn at 0 of a file that starts mid-kick', async () => {
    const MID_KICK: TrackCues = { ...READ, grid: GRID.map((b) => ({ ...b, ms: b.ms + 495 })) }
    setup({ bpm: 120, firstMs: 541 }, MID_KICK)
    await adjusted()
    while (screen.getByTestId('cue-zoom-in').hasAttribute('disabled') === false)
      fireEvent.click(screen.getByTestId('cue-zoom-in'))
    expect(oldLines().map((l) => Number(l.dataset.ms))).toContain(0)
  })

  it('goes with an undo back to that grid and is shown another moment with the redo, as the slot comes back', async () => {
    setup(LATE)
    await adjusted()
    momentPasses()
    const editor = screen.getByTestId('cues-editor')
    fireEvent.keyDown(editor, { key: 'z', metaKey: true })
    await waitFor(() => expect(toldBy('cues-fit-grid')).not.toBe('adjusted'))
    expect(gone()).toBe(true)
    fireEvent.keyDown(editor, { key: 'Z', metaKey: true, shiftKey: true })
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
    expect(inView()).toBe(true)
    momentPasses()
    expect(outOfView()).toBe(true)
  })

  it('goes when the DJ discards the changes', async () => {
    setup(LATE)
    await adjusted()
    fireEvent.click(screen.getByTestId('cues-save-more'))
    fireEvent.click(screen.getByTestId('cues-discard'))
    await waitFor(() => expect(gone()).toBe(true))
  })

  // Saved by itself, the editor opens again on what rekordbox holds, and the slot still says
  // Cuadrar adjusted it: the moment of the press goes on there, and after it the DJ still sees
  // what moved by pointing at Cuadrar.
  it('stays to show once Cuadrar has saved the grid and the editor opens on what rekordbox holds', async () => {
    let taken = 0
    const save = vi.fn<Api['cues']['save']>(async () => {
      taken++
      return { skipped: [] }
    })
    setup(LATE, () => (taken > 0 ? FITTED : READ), save)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    await new Promise((r) => setTimeout(r, 50))
    expect(toldBy('cues-fit-grid')).toBe('adjusted')
    expect(inView()).toBe(true)
    expect(shiftSaid()).toBe('+46 ms')
    momentPasses()
    expect(outOfView()).toBe(true)
    fireEvent.pointerEnter(fitButton())
    expect(inView()).toBe(true)
    fireEvent.pointerLeave(fitButton())
    expect(outOfView()).toBe(true)
  })

  // The save mounts the editor anew twice with the pointer still on Cuadrar, and the button that
  // comes in under it hears no pointerenter, nor reads :hover in Chromium until the pointer moves.
  // The grid it replaced stays while the DJ points, through the save and through the skeleton
  // the editor waits behind when its read starts over, and goes once the pointer moves off.
  // jsdom has no PointerEvent: a mouse event of the pointer's type carries where it is. Every
  // box here is the stage's, so the pointer at 10, 10 is on Cuadrar and at 500, 500 off it.
  const pointerAt = (clientX: number, clientY: number) =>
    act(() => {
      document.body.dispatchEvent(
        new MouseEvent('pointermove', { clientX, clientY, bubbles: true }),
      )
    })
  it('stays to show past the moment while the pointer that pressed is still on Cuadrar, through its save and the skeleton', async () => {
    const { client, written } = savingLikeTheApp()
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const pressed = fitButton()
    pointerAt(10, 10)
    fireEvent.pointerEnter(pressed)
    fireEvent.click(pressed)
    await waitFor(() => expect(written()).toBe(1))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    await new Promise((r) => setTimeout(r, 50))
    expect(fitButton()).not.toBe(pressed)
    momentPasses()
    expect(inView()).toBe(true)
    const queued = window.api.cues.queued
    let answer = () => {}
    window.api.cues.queued = vi.fn<Api['cues']['queued']>(
      (id) => new Promise((r) => (answer = () => r(queued(id)))),
    )
    void client.resetQueries({ queryKey: queuedCuesQuery('103').queryKey })
    await waitFor(() => expect(screen.getByTestId('cues-skeleton')).toBeInTheDocument())
    expect(screen.queryByTestId('cues-fit-grid')).toBeNull()
    act(() => answer())
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
    expect(inView()).toBe(true)
    pointerAt(500, 500)
    expect(outOfView()).toBe(true)
  })

  // A Cuadrar taken away under the pointer hears no pointerleave: in full screen, or with another
  // track, the grid it replaced is not left shown as pointed at.
  it('is not left shown as pointed at once Cuadrar goes with full screen or another track', async () => {
    const { show } = setup(LATE)
    await adjusted()
    momentPasses()
    fireEvent.pointerEnter(fitButton())
    expect(inView()).toBe(true)
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.queryByTestId('cues-fit-grid')).toBeNull())
    await waitFor(() => expect(toldBy('cues-grid-auto')).toBe('adjusted'))
    expect(outOfView()).toBe(true)
    fireEvent.pointerEnter(screen.getByTestId('cues-grid-auto'))
    expect(inView()).toBe(true)
    show('104')
    await waitFor(() => expect(toldBy('cues-grid-auto')).not.toBe('adjusted'))
    show('103')
    await waitFor(() => expect(toldBy('cues-grid-auto')).toBe('adjusted'))
    expect(outOfView()).toBe(true)
  })

  // A fit keeps the tempo to a few decimals, and the figure never showed on a real press while
  // it needed the very same tempo. 120.0001 moves the beats 0.3 ms over this track, 120.002
  // nearly 7 ms: only the first is one figure.
  it.each([
    [120.0001, '+46 ms'],
    [120.002, null],
  ])('tells how far it moved a grid whose tempo the fit kept as %s', async (bpm, figure) => {
    setup({ bpm, firstMs: 46 })
    await adjusted()
    expect(oldLines().length).toBeGreaterThan(0)
    expect(shiftSaid()).toBe(figure)
  })

  // On another track nothing of this one is drawn; back on it, the slot still says Cuadrar
  // adjusted this grid, and the grid it replaced is there to show with it. Coming back lays
  // nothing, so it is not shown by itself, even before the moment of the press is over.
  it('goes on another track and comes back with the slot on this one, shown only when pointed at', async () => {
    const { show } = setup(LATE)
    await adjusted()
    const lines = oldLines().map((l) => l.dataset.ms)
    show('104')
    await waitFor(() => expect(toldBy('cues-fit-grid')).not.toBe('adjusted'))
    expect(gone()).toBe(true)
    show('103')
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
    expect(oldLines().map((l) => l.dataset.ms)).toEqual(lines)
    expect(shiftSaid()).toBe('+46 ms')
    expect(outOfView()).toBe(true)
    fireEvent.pointerEnter(fitButton())
    expect(inView()).toBe(true)
  })

  // Each time the grid's lines are set moving into place, counted as the attribute comes on.
  const laidCount = () => {
    const laid = { n: 0 }
    new MutationObserver((records) => {
      for (const r of records) if (r.oldValue === null) laid.n++
    }).observe(document.body, {
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['data-laid'],
    })
    return laid
  }
  const flush = () => act(async () => {})

  // The new lines slide from where the old ones stood only as an action lays the fit: the press
  // and the redo that brings it back. The undo, pointing at Cuadrar and a hand move lay none.
  it('slides the new grid into place on the press and on the redo, and on nothing else', async () => {
    setup(LATE)
    await ready()
    const laid = laidCount()
    await adjusted()
    await flush()
    expect(laid.n).toBe(1)
    expect(screen.getByTestId('cue-detail-grid-live')).toHaveAttribute('data-laid', 'slide')
    const editor = screen.getByTestId('cues-editor')
    fireEvent.keyDown(editor, { key: 'z', metaKey: true })
    await waitFor(() => expect(toldBy('cues-fit-grid')).not.toBe('adjusted'))
    await flush()
    expect(laid.n).toBe(1)
    fireEvent.keyDown(editor, { key: 'Z', metaKey: true, shiftKey: true })
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
    await flush()
    expect(laid.n).toBe(2)
    momentPasses()
    fireEvent.pointerEnter(fitButton())
    fireEvent.pointerLeave(fitButton())
    await flush()
    expect(laid.n).toBe(2)
  })

  // The DJ who moves the grid away by hand and back with ⌥→ and ⌥← lands on the very grid
  // Cuadrar laid, and it read as Cuadrar laying it again: a jump and a slide of the lines, the
  // grid it replaced shown again and Cuadrar saying it adjusted a grid the DJ moved. Only an
  // action of Cuadrar's lays its fit: the undo that brings it back does.
  it('takes a move by hand back onto the fitted grid for the DJ’s own, and only the undo that brings back the fit for Cuadrar’s', async () => {
    setup(LATE)
    await ready()
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    const laid = laidCount()
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(toldBy('cues-grid-auto')).toBe('adjusted'))
    await flush()
    momentPasses()
    expect(laid.n).toBe(1)
    const key = (k: string, mods: Record<string, boolean>) =>
      fireEvent.keyDown(document.activeElement ?? screen.getByTestId('cues-editor'), {
        key: k,
        ...mods,
      })
    key('ArrowRight', { altKey: true })
    await waitFor(() => expect(toldBy('cues-grid-auto')).not.toBe('adjusted'))
    key('ArrowLeft', { altKey: true })
    await flush()
    expect(screen.queryAllByTestId('cue-detail-bar').map((l) => Number(l.dataset.ms))).toContain(
      2046,
    )
    expect(toldBy('cues-grid-auto')).not.toBe('adjusted')
    expect(gone()).toBe(true)
    expect(laid.n).toBe(1)
    key('z', { metaKey: true })
    await flush()
    expect(toldBy('cues-grid-auto')).not.toBe('adjusted')
    key('z', { metaKey: true })
    await waitFor(() => expect(toldBy('cues-grid-auto')).toBe('adjusted'))
    await flush()
    expect(inView()).toBe(true)
    expect(laid.n).toBe(2)
  })

  // Coming back to the track lays nothing: its lines are drawn where they are.
  it('moves nothing coming back to a track Cuadrar adjusted', async () => {
    const { show } = setup(LATE)
    await adjusted()
    show('104')
    await waitFor(() => expect(toldBy('cues-fit-grid')).not.toBe('adjusted'))
    const laid = laidCount()
    show('103')
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
    await flush()
    expect(laid.n).toBe(0)
    expect(screen.getByTestId('cue-detail-grid-live')).not.toHaveAttribute('data-laid')
  })

  // At rest one grid is on the wave. The DJ who wants to see what Cuadrar moved points at it:
  // shown at once, gone as the pointer or a keyboard focus leaves.
  it('shows it while the pointer or a keyboard focus is on Cuadrar, and lets it go after', async () => {
    setup(LATE)
    await adjusted()
    momentPasses()
    expect(outOfView()).toBe(true)
    fireEvent.pointerEnter(fitButton())
    expect(inView()).toBe(true)
    fireEvent.pointerLeave(fitButton())
    expect(outOfView()).toBe(true)
    act(() => fitButton().focus())
    expect(inView()).toBe(true)
    act(() => fitButton().blur())
    expect(outOfView()).toBe(true)
  })

  // A fit that changes the tempo lays beats that drift from the old ones along the track: what
  // is drawn is the grid the DJ had, beat for beat, not the new one moved back.
  it('draws the grid it had beat for beat when the fit changed the tempo', async () => {
    setup({ bpm: 120.5, firstMs: 454 })
    await adjusted()
    const ms = oldLines().map((l) => Number(l.dataset.ms))
    expect(ms.length).toBeGreaterThan(0)
    expect(ms.some((at) => at > 8000)).toBe(true)
    for (const at of ms) expect(at % 500).toBe(0)
  })

  // A save that reads back what rekordbox holds keeps each beat as a whole millisecond: the
  // grid the DJ looked at stays the same lines, and the figure does not step by a millisecond.
  it('keeps the same lines and the same figure across its own save and the read back', async () => {
    const stored = (period: number, first: number, whole: (ms: number) => number) =>
      Array.from({ length: Math.floor((READ.durationMs - first) / period) + 1 }, (_, i) => ({
        ms: whole(first + i * period),
        beat: (i % 4) + 1,
      }))
    // rekordbox's own analysis keeps the floor of each beat; a save of Surco's rounds it.
    const AT_128: TrackCues = { ...READ, grid: stored(468.75, 0, Math.floor), cues: [] }
    const SAVED_128: TrackCues = {
      ...AT_128,
      grid: stored(468.75, 46.4, Math.round),
      fingerprint: 'f1',
      gridFingerprint: 'g1',
    }
    let release = () => {}
    let taken = 0
    const save = vi.fn<Api['cues']['save']>(
      () =>
        new Promise((done) => {
          release = () => {
            taken++
            done({ skipped: [] })
          }
        }),
    )
    setup({ bpm: 128, firstMs: 46.4 }, () => (taken > 0 ? SAVED_128 : AT_128), save)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    const lines = oldLines().map((l) => l.dataset.ms)
    const said = shiftSaid()
    expect(lines.length).toBeGreaterThan(0)
    act(() => release())
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    await new Promise((r) => setTimeout(r, 50))
    expect(toldBy('cues-fit-grid')).toBe('adjusted')
    expect(oldLines().map((l) => l.dataset.ms)).toEqual(lines)
    expect(shiftSaid()).toBe(said)
  })

  it('shows it in full screen too, a moment and under the pointer, and it goes once the DJ moves the grid by hand', async () => {
    setup(LATE)
    await ready()
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(toldBy('cues-grid-auto')).toBe('adjusted'))
    expect(inView()).toBe(true)
    momentPasses()
    expect(outOfView()).toBe(true)
    fireEvent.pointerEnter(screen.getByTestId('cues-grid-auto'))
    expect(inView()).toBe(true)
    fireEvent.pointerLeave(screen.getByTestId('cues-grid-auto'))
    expect(outOfView()).toBe(true)
    fireEvent.click(screen.getByTestId('cues-grid-right'))
    await waitFor(() => expect(toldBy('cues-grid-auto')).not.toBe('adjusted'))
    expect(gone()).toBe(true)
  })

  // Only an adjustment moved the grid. Anywhere else the grid on screen is the one it had, and
  // a second grid drawn would show a move that never happened.
  it('draws nothing where Cuadrar left the grid as it was', async () => {
    setup({ bpm: 160, firstMs: 46 })
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    fireEvent.click(fitButton())
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('tempo'))
    expect(gone()).toBe(true)
  })
})

// The live region spoke only after a «Midiendo» it had shown, and a press with the fit already
// read on opening answers with none: fourteen presses in the app announced nothing.
describe('Cuadrar telling a screen reader what a press answered', () => {
  // What the region says over time, and whether the slot ever said it was measuring.
  const listen = (button: string) => {
    const said: string[] = []
    const kinds: string[] = []
    const region = screen.getByTestId(`${button}-announce`)
    const slot = screen.getByTestId(`${button}-slot`)
    const watch = new MutationObserver(() => {
      const now = region.textContent ?? ''
      if (now.trim() && now !== said.at(-1)) said.push(now)
      kinds.push(slot.getAttribute('data-kind') ?? '')
    })
    watch.observe(region, { childList: true, characterData: true, subtree: true })
    watch.observe(slot, { attributes: true })
    return { said, kinds, stop: () => watch.disconnect() }
  }

  it.each([
    ['folded', 'cues-fit-grid', false],
    ['full screen', 'cues-grid-auto', true],
  ])(
    'announces the verdict once per press %s with the fit already in hand, and nothing on opening',
    async (_layout, button, maximize) => {
      setup({ bpm: 120, firstMs: 3 })
      await ready()
      if (maximize) fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() => expect(screen.getByTestId(button)).toBeEnabled())
      await waitFor(() => expect(vi.mocked(checkOfAudit)).toHaveBeenCalled())
      const heard = listen(button)
      await new Promise((r) => setTimeout(r, 50))
      expect(heard.said).toEqual([])
      fireEvent.click(screen.getByTestId(button))
      await waitFor(() => expect(toldBy(button)).toBe('on'))
      await new Promise((r) => setTimeout(r, 50))
      expect(heard.kinds).not.toContain('measuring')
      expect(heard.said.map((s) => s.trim())).toEqual([
        'The grid was already on the beats. Nothing was changed',
      ])
      fireEvent.click(screen.getByTestId(button))
      await waitFor(() => expect(heard.said).toHaveLength(2))
      await new Promise((r) => setTimeout(r, 50))
      expect(heard.said).toHaveLength(2)
      heard.stop()
    },
  )

  it('announces once a press that moves the grid onto the beats', async () => {
    const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    setup(LATE, () => (save.mock.calls.length > 0 ? FITTED : READ), save)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const heard = listen('cues-fit-grid')
    fireEvent.click(fitButton())
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
    await new Promise((r) => setTimeout(r, 50))
    expect(heard.said).toHaveLength(1)
    expect(heard.said[0]).toMatch(/46 ms/)
    heard.stop()
  })

  // The editor opens again on what Cuadrar said, folding or opening full screen or coming back
  // to the track: what it says beside the button is not news then.
  it('announces nothing when the editor opens again on what a press said', async () => {
    setup({ bpm: 120, firstMs: 3 })
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    fireEvent.click(fitButton())
    await waitFor(() =>
      expect(screen.getByTestId('cues-fit-grid-announce')).not.toBeEmptyDOMElement(),
    )
    cleanup()
    setup({ bpm: 120, firstMs: 3 })
    await ready()
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('on'))
    const heard = listen('cues-fit-grid')
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByTestId('cues-fit-grid-announce')).toBeEmptyDOMElement()
    expect(heard.said).toEqual([])
    heard.stop()
  })
})

// The press waits for a fresh reading of the grid: it shows it is working, and a second press
// meanwhile starts no second judgement.
describe('Auto while it judges', () => {
  const holdAudit = (gridAudit: ReturnType<typeof setup>['gridAudit']) => {
    const held: (() => void)[] = []
    gridAudit.mockImplementation(
      (_id, beats) => new Promise((resolve) => held.push(() => resolve(auditHeard(LATE, beats)))),
    )
    return async () => {
      await waitFor(() => expect(held.length).toBeGreaterThan(0))
      for (let round = 0; round < 4; round++) {
        for (const release of held.splice(0)) release()
        await new Promise((r) => setTimeout(r, 20))
      }
    }
  }

  it('says it is measuring while it judges, takes no second press, and settles on the verdict', async () => {
    const { gridAudit } = setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const judged = vi.mocked(judgeAuto).mock.calls.length
    const release = holdAudit(gridAudit)
    fireEvent.click(fitButton())
    await waitFor(() => expect(fitButton()).toHaveAttribute('aria-busy', 'true'))
    expect(toldBy('cues-fit-grid')).toBe('measuring')
    expect(screen.getByTestId('cues-fit-grid-label')).toBeVisible()
    expect(fitButton()).toBeDisabled()
    fireEvent.click(fitButton())
    await release()
    await waitFor(() => expect(fitButton()).not.toHaveAttribute('aria-busy'))
    expect(vi.mocked(judgeAuto).mock.calls.length - judged).toBe(1)
    expect(toldBy('cues-fit-grid')).not.toBe('measuring')
  })

  // A judgement from the cache lands in a frame or two: a spinner shown at once flashed over the
  // label on every press, in both views. The second press is still taken at once as the same.
  it.each([
    ['folded', 'cues-fit-grid'],
    ['full screen', 'cues-grid-auto'],
  ])(
    'shows nothing busy on a quick judgement %s, and still takes no second press',
    async (_view, button) => {
      const { gridAudit } = setup(LATE)
      await ready()
      if (button === 'cues-grid-auto') fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() => expect(screen.getByTestId(button)).toBeEnabled())
      const judged = vi.mocked(judgeAuto).mock.calls.length
      const release = holdAudit(gridAudit)
      fireEvent.click(screen.getByTestId(button))
      fireEvent.click(screen.getByTestId(button))
      await act(async () => {
        await new Promise((r) => setTimeout(r, 100))
      })
      expect(toldBy(button)).not.toBe('measuring')
      expect(screen.getByTestId(button)).not.toHaveAttribute('aria-busy')
      await waitFor(() => expect(toldBy(button)).toBe('measuring'))
      await release()
      await waitFor(() => expect(toldBy(button)).not.toBe('measuring'))
      expect(vi.mocked(judgeAuto).mock.calls.length - judged).toBe(1)
    },
  )

  it('settles when the DJ touched the track while it judged', async () => {
    const { gridAudit } = setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const release = holdAudit(gridAudit)
    fireEvent.click(fitButton())
    await waitFor(() => expect(fitButton()).toHaveAttribute('aria-busy', 'true'))
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    await release()
    await waitFor(() => expect(fitButton()).not.toHaveAttribute('aria-busy'))
  })

  it('settles, logs it and leaves the grid when the judgement throws', async () => {
    const { save } = setup(LATE)
    const logError = vi.fn<Api['logError']>()
    window.api.logError = logError
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    vi.mocked(judgeAuto).mockRejectedValueOnce(new Error('decoder gone'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(logError).toHaveBeenCalledWith('Error: decoder gone'))
    await waitFor(() => expect(fitButton()).not.toHaveAttribute('aria-busy'))
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
    expect(save).not.toHaveBeenCalled()
  })
})

// A save leaves the editor nothing to step back, and a grid saved with nobody pressing Save
// that could not be taken back would be worse than the two presses it spares.
describe('undoing the grid Auto saved', () => {
  const autoSaved = async () => {
    // The program holds what the last save it took wrote: the fit, then the way back.
    let taken = 0
    const save = vi.fn<Api['cues']['save']>(async () => {
      taken++
      return { skipped: [] }
    })
    setup(LATE, () => (taken % 2 === 1 ? FITTED : READ), save)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    return save
  }

  it('puts the grid and the cue back where they were and saves them, on the id the program gave the cue', async () => {
    const save = await autoSaved()
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-step-back'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    const [request] = save.mock.calls[1][0]
    expect(request.contentId).toBe('103')
    expect(request.grid?.anchorMs).toBeCloseTo(0, 0)
    expect(request.gridFingerprint).toBe('g1')
    expect(request.fingerprint).toBe('f1')
    expect(request.wanted).toEqual([{ id: 'c9', ms: 32000, kind: 1, color: 0 }])
  })

  it('takes it back with the undo key too', async () => {
    const save = await autoSaved()
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(save.mock.calls[1][0][0].grid?.anchorMs).toBeCloseTo(0, 0)
  })

  it('saves nothing back once the DJ has done something else, which is then the step to undo', async () => {
    const save = await autoSaved()
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    fireEvent.click(screen.getByTestId('cues-step-back'))
    await new Promise((r) => setTimeout(r, 50))
    expect(save).toHaveBeenCalledTimes(1)
  })

  // Changed in the program since, the grid Auto saved will never go back: with the way back
  // still kept, the undo button and ⌘Z went on doing nothing, and said nothing.
  it('says the grid could not go back once the track was changed, and leaves no undo that does nothing', async () => {
    const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    let inProgram = (): TrackCues => (save.mock.calls.length > 0 ? FITTED : READ)
    setup(LATE, () => inProgram(), save)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    inProgram = () => ({ ...FITTED, cues: [{ id: 'c9', ms: 64046, kind: 1, color: 0 }] })
    fireEvent.click(screen.getByTestId('cues-step-back'))
    expect(await screen.findByTestId('cues-not-back')).toHaveTextContent(
      '1 could not be put back because it changed since',
    )
    expect(save).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('cues-step-back')).toBeDisabled()
  })

  // The undo was spent before the save back was known to work, and the way back it had built
  // stayed behind as changes of the DJ's waiting to be saved.
  it('can be pressed again after the save back failed, and leaves nothing waiting to be saved', async () => {
    const save = await autoSaved()
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    save.mockRejectedValueOnce(new Error('locked'))
    fireEvent.click(screen.getByTestId('cues-step-back'))
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(save).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('cues-step-back')).toBeEnabled()
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
    expect([...unsavedCueTracks()]).toEqual([])
    fireEvent.click(screen.getByTestId('cues-step-back'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(3))
    expect(save.mock.calls[2][0][0].grid?.anchorMs).toBeCloseTo(0, 0)
    // Back where it was, there is nothing left to take back.
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeDisabled())
  })

  // A content id names another track in the next collection: the undo would write this
  // track's old grid over that one.
  it('is gone once the collection changes', async () => {
    await autoSaved()
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    act(() => resetCueSession())
    expect(screen.getByTestId('cues-step-back')).toBeDisabled()
  })

  // The DJ decided nothing about the cues when Auto saved the grid by itself, so the suggested
  // cues must still come for this track.
  it('does not count the grid Auto saved as the DJ answering the suggested cues', async () => {
    await autoSaved()
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    expect(autoMarkAnswered('103')).toBe(false)
  })
})

// Holds 120 BPM until 250 s and then speeds up: following the kicks takes a second stretch of
// tempo from there on.
const SPEEDS_UP: GridFit = {
  bpm: 120,
  firstMs: 20,
  phases: Array.from({ length: 57 }, (_, i) => {
    const ms = 6800 + i * 6757
    return { ms, firstMs: 20 + (ms < 250000 ? 0 : (-(ms - 250000) * 50) / 108000) }
  }),
}

describe('Auto splitting a grid of one tempo', () => {
  const pressed = async () => {
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(vi.mocked(judgeAuto).mock.results.length).toBeGreaterThan(0))
    await vi.mocked(judgeAuto).mock.results.at(-1)?.value
    await new Promise((r) => setTimeout(r, 50))
  }
  const reviews = () => ({
    list: vi.fn<Api['gridReviews']['list']>(async () => ({ entries: [], accepted: {} })),
    add: vi.fn<Api['gridReviews']['add']>(async () => true),
    remove: vi.fn<Api['gridReviews']['remove']>(async () => true),
    accept: vi.fn<Api['gridReviews']['accept']>(async () => true),
    replace: async () => true,
    reviewAudio: async () => true,
    onChanged: () => () => {},
  })

  // The DJ plays the track on the one tempo the program gave it. He presses Auto to see the
  // split over the wave and decides himself whether it is saved.
  it('lays the split on screen unsaved, says why, and saves it only when the DJ does', async () => {
    const gridReviews = reviews()
    const { save } = setup(SPEEDS_UP, READ, undefined, null, gridReviews)
    await pressed()
    await expect(vi.mocked(judgeAuto).mock.results.at(-1)?.value).resolves.toMatchObject({
      kind: 'adjusted',
    })
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
    expect([...unsavedCueTracks()]).toEqual(['103'])
    expect(gridReviews.add).not.toHaveBeenCalled()
    expect(gridReviews.accept).not.toHaveBeenCalled()
    expect(toldBy('cues-fit-grid')).toBe('split')
    expect(fitButton()).toHaveAccessibleDescription('Not saved. Look at it first')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][0][0].grid?.zones?.length).toBeGreaterThan(0)
    expect(save.mock.calls[0][0][0].handGridIn).toBe('')
  })

  // Cuadrar put the stretches on screen itself: the grid of one tempo it had is shown under them
  // a moment, so the DJ sees where they part from it before he decides.
  it('shows the grid of one tempo under the stretches it laid', async () => {
    setup(SPEEDS_UP)
    await pressed()
    expect(toldBy('cues-fit-grid')).toBe('split')
    // Zoomed in until the 20 ms the first stretch moved stands apart from the new lines.
    while (screen.getByTestId('cue-zoom-in').hasAttribute('disabled') === false)
      fireEvent.click(screen.getByTestId('cue-zoom-in'))
    const old = screen.getAllByTestId('cue-detail-grid-before').map((l) => Number(l.dataset.ms))
    expect(old.length).toBeGreaterThan(0)
    expect(screen.getByTestId('cue-detail-grid-before-layer')).toHaveAttribute('data-shown', 'true')
    for (const ms of old) expect(ms % 500).toBe(0)
    // The stretches move it by different amounts along the track: no one figure is true.
    expect(screen.queryByTestId('cue-detail-grid-shift')).toBeNull()
  })

  it('goes back to the grid of one tempo with one undo', async () => {
    const { save } = setup(SPEEDS_UP)
    await pressed()
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cues-step-back'))
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
    expect(tellsVerdict('cues-fit-grid')).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  // One state on the button: the split on screen reads on the kicks, so Cuadrar stops asking
  // to be pressed and only the slot, in amber, says it waits for the DJ.
  it('drops the call to press Cuadrar and keeps only the amber word over the split', async () => {
    setup(SPEEDS_UP)
    await pressed()
    await waitFor(() => expect(fitButton()).not.toHaveAttribute('data-needs-fix'))
    expect(screen.getByTestId('cues-fit-grid-slot')).toHaveAttribute('data-tone', 'warn')
  })

  // A grid the program already had in stretches is not one played at a fixed tempo.
  it('saves at once, as any fit, on a grid that already had stretches', async () => {
    const zoned = GRID.map((b, i) => (i < 200 ? b : { ...b, ms: b.ms + 20 }))
    const { save } = setup(SPEEDS_UP, { ...READ, grid: zoned })
    await pressed()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  })
})

// As the app saves: main puts the save in the program's queue and starts writing it, and the
// editor mounts anew on the save waiting there once the queue is read again. Written a moment
// later, the queue tells the window, which reads the queue and the track again together: the
// queue answers at once, the track's own read lands a moment later. Asking whether a save was
// taken waits for the write, as main's settle does. Whatever reads the track again has the
// app's grid checks read its queue again too.
// A test that needs the editor drawn on the waiting save holds the write until it is: a busy
// machine wrote first, and the save was never seen waiting.
function savingLikeTheApp(fit: GridFit = LATE, seenWaiting: () => boolean = () => true) {
  let waiting: QueuedCues | null = null
  let writes = 0
  let trackRead: Promise<void> | null = null
  let writing: Promise<void> = Promise.resolve()
  // Plain waits, in no act of their own: one still open when a test opens its own, and closed
  // before it, leaves React holding every later render back, and the next tests mount nothing.
  const write = async () => {
    do await new Promise((r) => setTimeout(r, 20))
    while (!seenWaiting())
    waiting = null
    writes++
    let landed = () => {}
    trackRead = new Promise((r) => {
      landed = r
    })
    void view.client.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] })
    void view.client.invalidateQueries({ queryKey: ['rekordbox-track-cues'] })
    await new Promise((r) => setTimeout(r, 20))
    landed()
    trackRead = null
  }
  const save = vi.fn<Api['cues']['save']>(async ([req]) => {
    waiting = {
      wanted: req.wanted,
      fingerprint: req.fingerprint,
      grid: req.grid,
      gridFingerprint: req.gridFingerprint,
    }
    writing = write()
    return { skipped: [] }
  })
  const view = setup(fit, () => (writes % 2 === 1 ? FITTED : READ), save)
  const reads = window.api.cues.trackCues
  window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async (id) => {
    await trackRead
    return reads(id)
  })
  window.api.cues.queued = vi.fn<Api['cues']['queued']>(async () => waiting)
  window.api.cues.settle = vi.fn<Api['cues']['settle']>(() => writing)
  view.client.getQueryCache().subscribe((event) => {
    const [kind, contentId] = event.query.queryKey
    if (event.type !== 'updated' || event.action.type !== 'invalidate') return
    if (kind !== 'rekordbox-track-cues' || typeof contentId !== 'string') return
    void view.client.fetchQuery({ ...queuedCuesQuery(contentId), staleTime: 0 })
  })
  return { ...view, written: () => writes }
}

// Every grid the zoomed wave drew from one commit to the next, by its second bar and where it
// stands: the grid read from rekordbox has it at 2000, the one Cuadrar fitted at 2046.
const drawnGrids = () => {
  const seen: string[] = []
  const look = () => {
    const bars = screen
      .queryAllByTestId('cue-detail-bar')
      .map((b) => Number(b.dataset.ms))
      .filter((ms) => ms === 2000 || ms === 2046)
    const now = bars.length === 0 ? 'none' : bars.includes(2046) ? 'fitted' : 'read'
    if (seen.at(-1) !== now) seen.push(now)
  }
  look()
  const watch = new MutationObserver(look)
  watch.observe(document.body, { subtree: true, childList: true, attributes: true })
  return { seen, stop: () => watch.disconnect() }
}

describe('Cuadrar saving its fit as the app saves it', () => {
  // Between the queue's answer and the track's read again the editor mounted anew on what the
  // program held before the save: the grid Cuadrar replaced came back for two frames, as solid
  // lines, with the button at rest, and the fitted grid cut in again with no slide.
  it('never draws the grid it replaced again once the fit is laid, while the save goes through the queue', async () => {
    const { save, written } = savingLikeTheApp()
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const grids = drawnGrids()
    fireEvent.click(fitButton())
    await waitFor(() => expect(written()).toBe(1))
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
    await new Promise((r) => setTimeout(r, 80))
    grids.stop()
    expect(grids.seen).toEqual(['read', 'fitted'])
    expect(toldBy('cues-fit-grid')).toBe('adjusted')
    expect(save).toHaveBeenCalledTimes(1)
  })

  // Each layer of the new lines put in the page, with the motion it took up as it came in.
  const liveLayers = () => {
    const layers: { el: HTMLElement; transition: string; laid?: string }[] = []
    const look = () => {
      for (const el of screen.queryAllByTestId('cue-detail-grid-live'))
        if (!layers.some((l) => l.el === el))
          layers.push({ el, transition: el.style.transition, laid: el.dataset.laid })
    }
    const watch = new MutationObserver(look)
    watch.observe(document.body, { subtree: true, childList: true, attributes: true })
    return { layers, stop: () => watch.disconnect() }
  }

  // The save mounts the editor anew twice a moment into the slide: once on the save waiting in
  // the queue, once on the grid read back. Each new wave goes on with the slide where it is. A
  // fit off the whole millisecond comes back from rekordbox rounded to it, and the wave the read
  // back mounted put the lines in place at once, a fraction of a pixel short of the end.
  it.each([
    ['on the whole millisecond', LATE],
    ['read back rounded to the millisecond', { bpm: 120, firstMs: 46.4 }],
  ])(
    'goes on with the slide of the new lines through each editor its save mounts anew, a fit %s',
    async (_, fit) => {
      const { save, written } = savingLikeTheApp(fit, () => live.layers.length >= 2)
      await ready()
      await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
      const pressedAt = Date.now()
      // The slide lasts 200 ms and a busy machine takes longer than that over the save, which
      // would mount each editor after the slide was over: the clock stops short of its end.
      const realNow = Date.now
      const clock = vi
        .spyOn(Date, 'now')
        .mockImplementation(() => Math.min(realNow(), pressedAt + 150))
      onTestFinished(() => clock.mockRestore())
      const live = liveLayers()
      fireEvent.click(fitButton())
      await waitFor(() => expect(written()).toBe(1))
      await waitFor(() => expect(live.layers.length).toBeGreaterThanOrEqual(3))
      await new Promise((r) => setTimeout(r, 60))
      live.stop()
      const elapsed = Date.now() - pressedAt
      expect(save).toHaveBeenCalledTimes(1)
      expect(elapsed).toBeLessThan(200)
      const anew = live.layers.slice(1)
      expect(anew.length).toBeGreaterThanOrEqual(2)
      for (const layer of anew) {
        expect(layer.laid).toBe('slide')
        const goneMs = Number(/ -(\d+)ms,/.exec(layer.transition)?.[1])
        expect(goneMs).toBeGreaterThan(0)
        expect(goneMs).toBeLessThanOrEqual(elapsed)
      }
      expect(screen.getByTestId('cue-detail-grid-live')).toHaveAttribute('data-laid', 'slide')
      fireEvent.transitionEnd(screen.getByTestId('cue-detail-grid-live'))
      expect(screen.getByTestId('cue-detail-grid-live').getAttribute('style') ?? '').toBe('')
    },
  )

  // The editor mounted anew on the save opens on the grid read back, which tells Cuadrar's by
  // value: the DJ's move by hand away and back onto it is still his own grid there.
  it('takes a move by hand back onto the saved fit for the DJ’s own in the editor its save mounted anew', async () => {
    const { written } = savingLikeTheApp()
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(written()).toBe(1))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(toldBy('cues-grid-auto')).toBe('adjusted'))
    const key = (k: string, mods: Record<string, boolean>) =>
      fireEvent.keyDown(document.activeElement ?? screen.getByTestId('cues-editor'), {
        key: k,
        ...mods,
      })
    key('ArrowRight', { altKey: true })
    await waitFor(() => expect(toldBy('cues-grid-auto')).not.toBe('adjusted'))
    key('ArrowLeft', { altKey: true })
    await act(async () => {})
    expect(screen.queryAllByTestId('cue-detail-bar').map((l) => Number(l.dataset.ms))).toContain(
      2046,
    )
    expect(toldBy('cues-grid-auto')).not.toBe('adjusted')
    expect(screen.queryAllByTestId('cue-detail-grid-before')).toHaveLength(0)
  })

  // ⌘Z right after writes the grid it replaced back through the same queue: the fitted grid
  // came back between the two for a frame or two.
  it('goes back to the grid it replaced with ⌘Z after the save, never drawing the fitted one again', async () => {
    const { save, written } = savingLikeTheApp()
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(written()).toBe(1))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    await new Promise((r) => setTimeout(r, 60))
    const grids = drawnGrids()
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(written()).toBe(2))
    await new Promise((r) => setTimeout(r, 80))
    grids.stop()
    expect(grids.seen).toEqual(['fitted', 'read'])
  })
})

// Chromium runs its focus fixup on a focused button that turns disabled: the page's focus is
// then the body, with no blur told.
const focusFixedUpAsChromium = () => {
  const real = Object.getOwnPropertyDescriptor(Document.prototype, 'activeElement')?.get
  return vi.spyOn(document, 'activeElement', 'get').mockImplementation(function (this: Document) {
    const active = real?.call(this) as Element | null
    return active instanceof HTMLButtonElement && active.disabled ? this.body : active
  })
}

describe('the focus through the editors Cuadrar’s save mounts anew', () => {
  const pressFromKeys = (button: HTMLElement) => {
    act(() => button.focus())
    fireEvent.keyDown(button, { key: 'Enter' })
    fireEvent.click(button)
    fireEvent.keyUp(button, { key: 'Enter' })
  }
  const squaredFromKeys = async (view: ReturnType<typeof savingLikeTheApp>) => {
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const pressedIn = screen.getByTestId('cues-editor')
    pressFromKeys(fitButton())
    await waitFor(() => expect(view.written()).toBe(1))
    await new Promise((r) => setTimeout(r, 80))
    expect(screen.getByTestId('cues-editor')).not.toBe(pressedIn)
  }

  // The DJ squares the folded editor from the keyboard and goes on with its keys: with the focus
  // left on the page, the editor's keys reached nobody and Tab started again from the top.
  it.each([
    ['as jsdom keeps it', () => () => {}],
    ['as Chromium fixes it up', () => focusFixedUpAsChromium().mockRestore],
  ])('gives Cuadrar its focus back once the save mounted the editor anew, %s', async (_, as) => {
    const restore = as()
    try {
      const view = savingLikeTheApp()
      await squaredFromKeys(view)
      expect(document.activeElement).toBe(fitButton())
    } finally {
      restore()
    }
  })

  // Full screen the editor's keys take Enter and Space, so Cuadrar is pressed there with the
  // pointer, which Chromium leaves focused.
  it('gives it back on full screen too', async () => {
    const view = savingLikeTheApp()
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    const pressedIn = screen.getByTestId('cues-editor')
    act(() => screen.getByTestId('cues-grid-auto').focus())
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(view.written()).toBe(1))
    await new Promise((r) => setTimeout(r, 80))
    expect(screen.getByTestId('cues-editor')).not.toBe(pressedIn)
    expect(document.activeElement).toBe(screen.getByTestId('cues-grid-auto'))
  })

  // Moved to the list or a field while the save ran, the focus is the DJ's choice.
  it.each([
    ['a row of the list', 'button'],
    ['a text field', 'input'],
  ])('leaves the focus on %s the DJ moved to while the save ran', async (_, tag) => {
    const view = savingLikeTheApp()
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const elsewhere = document.createElement(tag)
    document.body.appendChild(elsewhere)
    pressFromKeys(fitButton())
    act(() => elsewhere.focus())
    await waitFor(() => expect(view.written()).toBe(1))
    await new Promise((r) => setTimeout(r, 80))
    expect(elsewhere).toHaveFocus()
    elsewhere.remove()
  })

  it('leaves the focus on the list the DJ moved to between the editors the save mounted', async () => {
    const view = savingLikeTheApp()
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const row = document.createElement('button')
    document.body.appendChild(row)
    const pressedIn = screen.getByTestId('cues-editor')
    pressFromKeys(fitButton())
    await waitFor(() => expect(screen.getByTestId('cues-editor')).not.toBe(pressedIn))
    act(() => row.focus())
    await waitFor(() => expect(view.written()).toBe(1))
    await new Promise((r) => setTimeout(r, 80))
    expect(row).toHaveFocus()
    row.remove()
  })

  // Undo pressed on its button after Cuadrar has nothing left to undo once it wrote the old grid
  // back: the editor keeps the focus, for its keys, and not the page.
  it('hands the focus to the editor when the button it was on is off after the save', async () => {
    const view = savingLikeTheApp()
    await squaredFromKeys(view)
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    pressFromKeys(screen.getByTestId('cues-step-back'))
    await waitFor(() => expect(view.written()).toBe(2))
    await new Promise((r) => setTimeout(r, 80))
    expect(screen.getByTestId('cues-step-back')).toBeDisabled()
    expect(screen.getByTestId('cues-editor')).toHaveFocus()
  })
})

describe('redoing Cuadrar’s save after ⌘Z took it back', () => {
  const press = (key: string, mods: Record<string, boolean>) => {
    const editor = document.activeElement ?? screen.getByTestId('cues-editor')
    fireEvent.keyDown(editor, { key, ...mods })
    fireEvent.keyUp(editor, { key, ...mods })
  }
  const undoKey = () => press('z', { metaKey: true })
  const redoKey = () => press('z', { metaKey: true, shiftKey: true })
  const settled = () => new Promise((r) => setTimeout(r, 80))
  const undone = async (view: ReturnType<typeof savingLikeTheApp>) => {
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(view.written()).toBe(1))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    await new Promise((r) => setTimeout(r, 60))
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(toldBy('cues-grid-auto')).toBe('adjusted'))
    undoKey()
    await waitFor(() => expect(view.written()).toBe(2))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeDisabled())
    await settled()
  }

  // The DJ compares the grid before Cuadrar with Cuadrar's and wants Cuadrar's after all: with
  // ⌘Z gone over a save, ⌘⇧Z did nothing and he had to press Cuadrar and wait for it again.
  it('writes Cuadrar’s grid again with ⌘⇧Z, and leaves ⌘Z to take it back once more', async () => {
    const view = savingLikeTheApp()
    await undone(view)
    redoKey()
    await waitFor(() => expect(view.save).toHaveBeenCalledTimes(3))
    expect(view.save.mock.calls[2][0][0].grid?.anchorMs).toBeCloseTo(46, 0)
    await waitFor(() => expect(view.written()).toBe(3))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    expect(screen.queryByTestId('cues-not-back')).toBeNull()
    undoKey()
    await waitFor(() => expect(view.save).toHaveBeenCalledTimes(4))
    expect(view.save.mock.calls[3][0][0].grid?.anchorMs).toBeCloseTo(0, 0)
    await waitFor(() => expect(view.written()).toBe(4))
    await settled()
  })

  // Changed since in the program, the track holds the DJ's later work: the redo would write over it.
  it('writes nothing with ⌘⇧Z on a track that changed after the ⌘Z', async () => {
    const view = savingLikeTheApp()
    await undone(view)
    const reads = window.api.cues.trackCues
    window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async (id) => {
      const read = await reads(id)
      return read && { ...read, cues: [...read.cues, { id: 'm', ms: 90000, kind: 0, color: null }] }
    })
    redoKey()
    await waitFor(() => expect(screen.getByTestId('cues-not-back')).toBeInTheDocument())
    await settled()
    expect(view.save).toHaveBeenCalledTimes(2)
  })

  // An edit after the ⌘Z is newer than Cuadrar's save, as with any redo: thrown away with
  // Discard, ⌘⇧Z still wrote Cuadrar's grid back over the track.
  it('forgets the redo once the DJ edits the draft after the ⌘Z', async () => {
    const view = savingLikeTheApp()
    await undone(view)
    press('ArrowRight', { altKey: true })
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-undo'))
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
    act(() => screen.getByTestId('cues-editor').focus())
    redoKey()
    await settled()
    expect(view.save).toHaveBeenCalledTimes(2)
  })

  // Steps of the draft to redo come first, as ⌘Z takes them before the save.
  it('redoes a step of the draft with ⌘⇧Z before anything is written', async () => {
    const view = savingLikeTheApp()
    await undone(view)
    press('ArrowRight', { altKey: true })
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    undoKey()
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
    redoKey()
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    await settled()
    expect(view.save).toHaveBeenCalledTimes(2)
  })
})

describe('undoing what the DJ did after Cuadrar saved', () => {
  const squared = async (view: ReturnType<typeof savingLikeTheApp>) => {
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    fireEvent.click(fitButton())
    await waitFor(() => expect(view.written()).toBe(1))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    await new Promise((r) => setTimeout(r, 60))
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(toldBy('cues-grid-auto')).toBe('adjusted'))
  }
  const press = (key: string, mods: Record<string, boolean>) => {
    const editor = document.activeElement ?? screen.getByTestId('cues-editor')
    fireEvent.keyDown(editor, { key, ...mods })
    fireEvent.keyUp(editor, { key, ...mods })
  }
  const nudge = () => press('ArrowRight', { altKey: true })
  const undoKey = () => press('z', { metaKey: true })
  const settled = () => act(() => new Promise((r) => setTimeout(r, 80)))
  // From the DJ's own save on, the track reads as that save wrote it, so it counts as taken.
  const holdsWhatTheDjSaved = (view: ReturnType<typeof savingLikeTheApp>) => {
    const reads = window.api.cues.trackCues
    window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async (id) => {
      const read = await reads(id)
      const req = view.save.mock.calls[1]?.[0][0]
      if (!read || !req?.grid || view.written() < 2) return read
      return {
        ...read,
        grid: gridBeats(req.grid, read.durationMs),
        cues: req.wanted.map((w, i) => ({
          id: w.id ?? `c${i}`,
          ms: w.ms,
          kind: w.kind,
          color: w.color,
        })),
        fingerprint: 'f2',
        gridFingerprint: 'g2',
      }
    })
  }

  // The DJ tries the grid a step or two to the side after Cuadrar and goes back on it: that is
  // when he most wants the grid he had before Cuadrar, and the way back was gone with his first
  // step, Undo greyed out.
  it('goes on to the grid it had before Cuadrar once the steps taken after it are undone', async () => {
    const view = savingLikeTheApp()
    await squared(view)
    nudge()
    nudge()
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    undoKey()
    undoKey()
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
    expect(view.save).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('cues-step-back')).toBeEnabled()
    undoKey()
    await waitFor(() => expect(view.save).toHaveBeenCalledTimes(2))
    expect(view.save.mock.calls[1][0][0].grid?.anchorMs).toBeCloseTo(0, 0)
    await waitFor(() => expect(view.written()).toBe(2))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeDisabled())
  })

  // The save Cuadrar makes by itself is a step of the DJ's like any other, in its own turn.
  it('takes back the save of Cuadrar between a Reviewed from before it and one from after', async () => {
    const earlier = vi.fn()
    const later = vi.fn()
    const view = savingLikeTheApp()
    await ready()
    pushActionUndo({ undo: earlier })
    await squared(view)
    pushActionUndo({ undo: later })
    undoKey()
    expect(later).toHaveBeenCalledOnce()
    expect(view.save).toHaveBeenCalledTimes(1)
    undoKey()
    await waitFor(() => expect(view.save).toHaveBeenCalledTimes(2))
    expect(earlier).not.toHaveBeenCalled()
    await waitFor(() => expect(view.written()).toBe(2))
    await settled()
    undoKey()
    expect(earlier).toHaveBeenCalledOnce()
  })

  // The grid is on screen from the press on, and whether the program took it is known a while
  // later: what the DJ does in between is newer than Cuadrar.
  describe('while the program still has the save of Cuadrar to answer', () => {
    // The click leaves the focus on the page.
    const undoHere = () =>
      fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    const answering = async () => {
      let answers = false
      const view = savingLikeTheApp(LATE, () => answers)
      const earlier = vi.fn()
      await ready()
      pushActionUndo({ undo: earlier })
      await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
      fireEvent.click(fitButton())
      await waitFor(() => expect(window.api.cues.settle).toHaveBeenCalled())
      return {
        view,
        earlier,
        answer: async () => {
          answers = true
          await waitFor(() => expect(view.written()).toBe(1))
          await settled()
        },
      }
    }

    it('takes back a Reviewed pressed meanwhile before the grid, once the program took it', async () => {
      const later = vi.fn()
      const { view, answer } = await answering()
      pushActionUndo({ undo: later })
      await answer()
      undoHere()
      await settled()
      expect(later).toHaveBeenCalledOnce()
      expect(view.save).toHaveBeenCalledTimes(1)
    })

    it('takes back a Reviewed pressed meanwhile at once, with no wait for the program', async () => {
      const later = vi.fn()
      const { answer } = await answering()
      pushActionUndo({ undo: later })
      undoHere()
      expect(later).toHaveBeenCalledOnce()
      await answer()
    })

    it('waits for the program and takes back the grid it took, never the Reviewed from before', async () => {
      const { view, earlier, answer } = await answering()
      undoHere()
      await settled()
      expect(earlier).not.toHaveBeenCalled()
      await answer()
      await waitFor(() => expect(view.save).toHaveBeenCalledTimes(2))
      expect(view.save.mock.calls[1][0][0].grid?.anchorMs).toBeCloseTo(0, 0)
      await waitFor(() => expect(view.written()).toBe(2))
      await settled()
      expect(earlier).not.toHaveBeenCalled()
      undoHere()
      expect(earlier).toHaveBeenCalledOnce()
    })
  })

  // The tag edit was undone first, so it comes back last.
  it('makes the save of Cuadrar again with ⇧⌘Z before a tag edit undone ahead of it', async () => {
    let undoneAt: number | undefined
    const back = vi.fn()
    tagUndo = {
      unanswered: () => {},
      undo: () => false,
      redo: (_at, floor) => {
        if (undoneAt === undefined || undoneAt <= floor) return false
        undoneAt = undefined
        back()
        return true
      },
    }
    const view = savingLikeTheApp()
    await squared(view)
    undoneAt = nextStepAt()
    undoKey()
    await waitFor(() => expect(view.written()).toBe(2))
    await settled()
    press('z', { metaKey: true, shiftKey: true })
    await waitFor(() => expect(view.written()).toBe(3))
    expect(back).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    await settled()
    press('z', { metaKey: true, shiftKey: true })
    expect(back).toHaveBeenCalledOnce()
  })

  // Made again, that save is what the DJ did last.
  it('takes back the save of Cuadrar redone after a Reviewed before that Reviewed', async () => {
    const reviewed = vi.fn()
    const view = savingLikeTheApp()
    await squared(view)
    undoKey()
    await waitFor(() => expect(view.written()).toBe(2))
    await settled()
    pushActionUndo({ undo: reviewed })
    press('z', { metaKey: true, shiftKey: true })
    await waitFor(() => expect(view.written()).toBe(3))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeEnabled())
    await settled()
    undoKey()
    await waitFor(() => expect(view.save).toHaveBeenCalledTimes(4))
    expect(reviewed).not.toHaveBeenCalled()
    await waitFor(() => expect(view.written()).toBe(4))
    await settled()
  })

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

  // Both write to the program: together, the grid could go back over what the other one is
  // still putting in place.
  it.each([
    ['the undo key', undoKey],
    ['the undo button', () => fireEvent.click(screen.getByTestId('cues-step-back'))],
  ])(
    'writes the grid from before Cuadrar with %s only once the undo before it has ended',
    async (_, undo) => {
      const view = savingLikeTheApp()
      await squared(view)
      const finish = slowUndo()
      undoKey()
      undo()
      await settled()
      expect(view.save).toHaveBeenCalledTimes(1)
      await finish()
      await waitFor(() => expect(view.save).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(view.written()).toBe(2))
      await settled()
    },
  )

  // With the network down no read of the app starts, and every undo waits for the one before it.
  it('says the grid could not be taken back when the program does not answer, and lets the next undo go', async () => {
    const later = vi.fn()
    const view = savingLikeTheApp()
    await squared(view)
    let answer = (): void => {}
    window.api.cues.queued = vi.fn<Api['cues']['queued']>(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(null)
        }),
    )
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      undoKey()
      pushActionUndo({ undo: later })
      undoKey()
      expect(later).not.toHaveBeenCalled()
      expect(screen.queryByTestId('cues-save-failed')).toBeNull()
      await act(() => vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS))
      expect(screen.getByTestId('cues-save-failed')).toBeInTheDocument()
      expect(later).toHaveBeenCalledOnce()
      answer()
      await act(() => vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS))
      expect(view.save).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('cues-step-back')).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  // The editor on screen watches the track, and reads it again after every save.
  it('gives the editor back once the grid is written, though reading the track again hangs', async () => {
    const later = vi.fn()
    const view = savingLikeTheApp()
    await squared(view)
    const write = view.save.getMockImplementation() as Api['cues']['save']
    view.save.mockImplementationOnce(async (reqs) => {
      window.api.cues.trackCues = vi.fn(() => new Promise<never>(() => {}))
      return write(reqs)
    })
    const settle = window.api.cues.settle
    window.api.cues.settle = vi.fn<Api['cues']['settle']>(async (id) => {
      await settle(id)
      for (const [program, cb] of vi.mocked(window.api.dj.onCueQueueApplied).mock.calls)
        if (program === 'rekordbox')
          act(() => cb({ tracks: 1, changes: 0, notices: [], written: [], cues: ['/m/g.wav'] }))
    })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      undoKey()
      pushActionUndo({ undo: later })
      undoKey()
      await waitFor(() => expect(view.save).toHaveBeenCalledTimes(2))
      await act(() => vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS * 2))
      await waitFor(() => expect(later).toHaveBeenCalledOnce())
      expect(screen.queryByTestId('cues-save-failed')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  // The editor that would tell of a save the program refused is gone, and the DJ is looking at
  // another track.
  it('writes nothing on the track the DJ left before the press had its turn', async () => {
    const view = savingLikeTheApp()
    await squared(view)
    const finish = slowUndo()
    undoKey()
    undoKey()
    view.show('104')
    await ready()
    await finish()
    await settled()
    expect(view.save).toHaveBeenCalledTimes(1)
  })

  it('makes no save again on the track the DJ left before the ⇧⌘Z had its turn', async () => {
    const view = savingLikeTheApp()
    await squared(view)
    undoKey()
    await waitFor(() => expect(view.written()).toBe(2))
    await settled()
    const finish = slowUndo()
    undoKey()
    press('z', { metaKey: true, shiftKey: true })
    view.show('104')
    await ready()
    await finish()
    await settled()
    expect(view.save).toHaveBeenCalledTimes(2)
  })

  it('starts the undo after it only once the grid from before Cuadrar is written', async () => {
    const view = savingLikeTheApp()
    const earlier = vi.fn(() => {
      expect(view.written()).toBe(2)
    })
    await ready()
    pushActionUndo({ undo: earlier })
    await squared(view)
    undoKey()
    undoKey()
    await waitFor(() => expect(earlier).toHaveBeenCalledOnce())
    expect(earlier).toHaveReturned()
    await settled()
  })

  // The DJ compares both grids with quick presses: none is lost while the one before writes.
  it('goes back, forth and back again over the save of Cuadrar with three presses in a row', async () => {
    const view = savingLikeTheApp()
    await squared(view)
    undoKey()
    press('z', { metaKey: true, shiftKey: true })
    undoKey()
    await waitFor(() => expect(view.written()).toBe(4))
    await settled()
    expect(view.save.mock.calls.map(([[req]]) => Math.round(req.grid?.anchorMs ?? -1))).toEqual([
      46, 0, 46, 0,
    ])
    expect(screen.getByTestId('cues-step-back')).toBeDisabled()
  })

  it('leaves a step taken while the undo button waits, and the save of Cuadrar under it', async () => {
    const view = savingLikeTheApp()
    await squared(view)
    const finish = slowUndo()
    undoKey()
    fireEvent.click(screen.getByTestId('cues-step-back'))
    nudge()
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    await finish()
    await settled()
    expect(view.save).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
  })

  // The steps are newer than Cuadrar's save: taking the save back first would write the old
  // grid over a draft the DJ is still working, and leave his steps to undo on top of it.
  it.each([
    ['the undo key', undoKey],
    ['the undo button', () => fireEvent.click(screen.getByTestId('cues-step-back'))],
  ])('takes back a step of the draft with %s and writes nothing', async (_, undo) => {
    const view = savingLikeTheApp()
    await squared(view)
    nudge()
    nudge()
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    undo()
    await settled()
    expect(view.save).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('cues-not-back')).toBeNull()
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
    expect(screen.getByTestId('cues-step-back')).toBeEnabled()
  })

  // Saved by the DJ since, the track holds his work: Cuadrar's way back would write over it.
  it('leaves nothing of Cuadrar to undo once the DJ saved the track himself', async () => {
    const view = savingLikeTheApp()
    holdsWhatTheDjSaved(view)
    await squared(view)
    nudge()
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(view.written()).toBe(2))
    await settled()
    expect(screen.getByTestId('cues-step-back')).toBeDisabled()
    undoKey()
    await settled()
    expect(view.save).toHaveBeenCalledTimes(2)
  })

  // A save that did not write leaves the track on what Cuadrar saved, so its way back still holds.
  it.each([
    [
      'refused',
      (view: ReturnType<typeof savingLikeTheApp>) =>
        view.save.mockRejectedValueOnce(new Error('locked')),
    ],
    [
      'turned away for the track',
      (view: ReturnType<typeof savingLikeTheApp>) =>
        view.save.mockResolvedValueOnce({ skipped: ['103'] }),
    ],
  ])('keeps the way back to the grid before Cuadrar after a save %s', async (_, failing) => {
    const view = savingLikeTheApp()
    await squared(view)
    nudge()
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    failing(view)
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(view.save).toHaveBeenCalledTimes(2))
    await settled()
    undoKey()
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
    expect(screen.getByTestId('cues-step-back')).toBeEnabled()
    undoKey()
    await waitFor(() => expect(view.save).toHaveBeenCalledTimes(3))
    expect(view.save.mock.calls[2][0][0].grid?.anchorMs).toBeCloseTo(0, 0)
    await waitFor(() => expect(view.written()).toBe(2))
    await waitFor(() => expect(screen.getByTestId('cues-step-back')).toBeDisabled())
  })

  it('leaves nothing of Cuadrar to undo once the quit dialog saved the track', async () => {
    const view = savingLikeTheApp()
    await squared(view)
    nudge()
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    await act(() =>
      saveAllCueDrafts(view.client, {
        cueFlows: KEPT,
        cueLettersByTime: false,
        cueFlowToRekordbox: false,
        cueFlowToTraktor: false,
        cueFlowToEngine: false,
        cueFlowToSerato: false,
        cueFlowToVirtualdj: false,
      }),
    )
    await waitFor(() => expect(view.written()).toBe(2))
    await settled()
    expect(screen.getByTestId('cues-step-back')).toBeDisabled()
    undoKey()
    await settled()
    expect(view.save).toHaveBeenCalledTimes(2)
  })
})
