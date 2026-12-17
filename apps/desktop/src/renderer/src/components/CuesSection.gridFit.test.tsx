// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import { type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import { checkOfAudit } from '../../../shared/gridAudit'
import type { GridFit } from '../../../shared/gridEdit'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { QueuedCues, TrackCues } from '../../../shared/types'
import '../i18n'
import { resetEditorSections } from '../hooks/useEditorSections'
import { trackCuesQuery } from '../hooks/useTrackCues'
import { waveformOptions } from '../hooks/useWaveform'
import { forgetAutoSavedGrid } from '../lib/autoSavedGrid'
import {
  autoMarkAnswered,
  keepAutoMark,
  keepDraft,
  keptDraftOn,
  resetCueSession,
  unsavedCueTracks,
} from '../lib/cueSession'
import { judgeAuto } from '../lib/gridAdjust'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { saveAllItem } from '../test/cueSaveAll'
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
  resetEditorSections()
  resetCueSession()
  forgetAutoSavedGrid()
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

function setup(
  fit: GridFit | null | Promise<GridFit | null>,
  read: TrackCues | (() => TrackCues) = READ,
  save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] })),
  queued: QueuedCues | null = null,
  gridReviews?: Api['gridReviews'],
) {
  const gridFit = vi.fn<Api['cues']['gridFit']>(async () => fit)
  const gridAudit = vi.fn<Api['cues']['gridAudit']>(async (_id, beats) => {
    const heard = await fit
    return heard ? auditHeard(heard, beats) : null
  })
  installApi({
    ...(gridReviews ? { gridReviews } : {}),
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async () =>
        typeof read === 'function' ? read() : read,
      ),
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
  const view = render(
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine' }}>
        <CuesSection
          cue={{ contentId: '103', path: '/m/g.wav', label: 'Gowan' }}
          open
          onToggle={vi.fn()}
        />
      </SettingsProvider>
    </QueryClientProvider>,
  )
  return { gridFit, gridAudit, client, save, unmount: view.unmount }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-detail')).toBeInTheDocument())
const fitButton = () => screen.getByTestId('cues-fit-grid')

describe('Ajustar rejilla in the folded section', () => {
  it('sits in the folded header before Auto marcar, since a grid fix comes before placing cues', async () => {
    setup(LATE)
    await ready()
    const header = screen.getByTestId('cues-flow-menu')
    expect(header).toContainElement(fitButton())
    expect(
      fitButton().compareDocumentPosition(screen.getByTestId('cues-auto-mark')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(fitButton()).toHaveTextContent('Fit grid')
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

  // The label goes bold when the button lights up: without the bold width kept, the button
  // grew by two pixels and pushed everything after it in the row.
  it.each([
    ['lit', LATE],
    ['not lit', ON_BEAT],
  ])('keeps the width of the bold label on the button %s', async (_state, fit) => {
    setup(fit)
    await ready()
    await waitFor(() => expect(fitButton()).toBeEnabled())
    if (fit === LATE)
      await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const sizer = screen.getByTestId('cues-fit-grid-sizer')
    expect(sizer).toHaveTextContent('Fit grid')
    expect(sizer).toHaveAttribute('aria-hidden', 'true')
    expect(fitButton()).toContainElement(sizer)
  })

  // The reason's dot sits in the button's corner. Laid over the label it covered the end of
  // its last letter, so the room for it is kept in every state, dot or no dot.
  it('keeps room for the reason dot after the label, with or without a reason', async () => {
    const { gridAudit } = setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const room = () => screen.getByTestId('cues-fit-grid-said-room')
    expect(room()).toHaveAttribute('aria-hidden', 'true')
    expect(
      screen.getByTestId('cues-fit-grid-label').compareDocumentPosition(room()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    gridAudit.mockImplementation(async () => null)
    fireEvent.click(fitButton())
    await waitFor(() => expect(screen.getByTestId('cues-fit-grid-said')).toBeInTheDocument())
    expect(room()).toBeInTheDocument()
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
    await waitFor(() =>
      expect(screen.getByTestId('cues-fit-grid-said')).toHaveTextContent(
        'The adjustment does not improve it',
      ),
    )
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

  // Not measured yet, Surco cannot tell the grid is fine: Auto still asks to come first.
  it('asks to be pressed first while the grid is not measured yet', async () => {
    const { gridAudit } = setup(ON_BEAT)
    gridAudit.mockImplementation(async () => null)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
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
    await waitFor(() => expect(screen.getByTestId('cues-fit-grid-said')).toBeInTheDocument())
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

  it('keeps its word and marks its corner as working while Surco still reads the file, so it reads as waiting and the button never changes width', async () => {
    let finish: (fit: GridFit | null) => void = () => {}
    setup(new Promise<GridFit | null>((resolve) => (finish = resolve)))
    await ready()
    expect(fitButton()).toBeDisabled()
    expect(fitButton()).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('cues-fit-grid-working')).toBeInTheDocument()
    expect(screen.getByTestId('cues-fit-grid-label')).toHaveTextContent('Fit grid')
    expect(screen.getByTestId('cues-fit-grid-label')).toBeVisible()
    finish(LATE)
    await waitFor(() => expect(fitButton()).toBeEnabled())
    expect(screen.queryByTestId('cues-fit-grid-working')).toBeNull()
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
    expect(screen.getByTestId('cues-fit-grid-working')).toBeInTheDocument()
    finish(ON_BEAT)
    await waitFor(() => expect(fitButton()).not.toHaveAttribute('aria-busy'))
    expect(screen.queryByTestId('cues-fit-grid-working')).toBeNull()
  })

  it('stops spinning when the read finds no beats, so the wait never looks endless', async () => {
    const { gridFit } = setup(null)
    await ready()
    await waitFor(() => expect(gridFit).toHaveBeenCalledWith('103'))
    await waitFor(() => expect(screen.queryByTestId('cues-fit-grid-working')).toBeNull())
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
  it('spins over Auto in full screen while Surco still measures the track, and settles when it lands', async () => {
    let finish: (fit: GridFit | null) => void = () => {}
    setup(new Promise<GridFit | null>((resolve) => (finish = resolve)))
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeInTheDocument())
    expect(screen.getByTestId('cues-grid-auto')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('cues-grid-auto-working')).toBeInTheDocument()
    finish(LATE)
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    expect(screen.queryByTestId('cues-grid-auto-working')).toBeNull()
  })

  it('stops spinning over Auto in full screen when the track has no beats to measure', async () => {
    const { gridFit } = setup(null)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(gridFit).toHaveBeenCalledWith('103'))
    await waitFor(() => expect(screen.queryByTestId('cues-grid-auto-working')).toBeNull())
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
    await waitFor(() =>
      expect(screen.getByTestId('cues-fit-grid-said')).toHaveTextContent(
        'The adjustment does not improve it',
      ),
    )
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
  const said = () => screen.getByTestId('cues-fit-grid-said')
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
    expect(said()).toHaveTextContent('On the beats')
    // Laid over the button and out of its flow, so the gap between its items never widens it.
    expect(said().parentElement).toBe(fitButton())
    expect(said()).toHaveClass('absolute')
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
    expect(said()).toHaveTextContent('The adjustment does not improve it')
  })

  it('leaves the grid as it is when the fit would move a cue off its beat, and says how far', async () => {
    const { save } = setup(
      { bpm: 120.6, firstMs: 0 },
      { ...READ, cues: [{ id: 'c1', ms: 300000, kind: 1, color: 0 }] },
    )
    await pressed()
    await untouched(save)
    expect(said()).toHaveTextContent(/A cue would move \d+ ms/)
  })

  it('leaves the grid as it is when Surco hears another tempo, and says which', async () => {
    const { save } = setup({ bpm: 160, firstMs: 46 })
    await pressed()
    await untouched(save)
    expect(said()).toHaveTextContent('Surco hears 160 BPM and rekordbox says 120')
  })

  it('applies nothing on a track Surco has not measured yet', async () => {
    const { save, gridAudit } = setup(LATE)
    gridAudit.mockImplementation(async () => null)
    await pressed()
    await untouched(save)
    expect(said()).toHaveTextContent('No beats to measure')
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
    expect(said()).toHaveTextContent('On the beats')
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
    await waitFor(() => expect(said()).toHaveTextContent('The adjustment does not improve it'))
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

  // The full screen's Auto draws its reason dot in the same corner: laid over the label it
  // covered its last glyph, as it did on the folded button.
  it('keeps room for the reason dot after the label on the Auto of full screen too', async () => {
    const { gridAudit } = setup(LATE)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    const room = () => screen.getByTestId('cues-grid-auto-said-room')
    expect(room()).toHaveAttribute('aria-hidden', 'true')
    expect(room().parentElement).toBe(screen.getByTestId('cues-grid-auto'))
    expect(
      screen.getByTestId('cues-grid-auto-label').compareDocumentPosition(room()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    gridAudit.mockImplementation(async () => null)
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto-said')).toBeInTheDocument())
    expect(room()).toBeInTheDocument()
  })

  it('says it on the Auto of full screen too, and stops once the grid changes', async () => {
    setup({ bpm: 120, firstMs: 3 })
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-grid-auto-said')).toHaveTextContent('On the beats'),
    )
    expect(screen.getByTestId('cues-grid-auto-said').parentElement).toBe(
      screen.getByTestId('cues-grid-auto'),
    )
    expect(screen.getByTestId('cues-grid-auto-said')).toHaveClass('absolute')
    fireEvent.click(screen.getByTestId('cues-grid-right'))
    await waitFor(() => expect(screen.queryByTestId('cues-grid-auto-said')).toBeNull())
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

  it('keeps its word and marks its corner while it judges, takes no second press, and settles on the verdict', async () => {
    const { gridAudit } = setup(LATE)
    await ready()
    await waitFor(() => expect(fitButton()).toHaveAttribute('data-needs-fix', 'true'))
    const judged = vi.mocked(judgeAuto).mock.calls.length
    const release = holdAudit(gridAudit)
    fireEvent.click(fitButton())
    await waitFor(() => expect(fitButton()).toHaveAttribute('aria-busy', 'true'))
    expect(screen.getByTestId('cues-fit-grid-working')).toBeInTheDocument()
    expect(screen.getByTestId('cues-fit-grid-label')).toBeVisible()
    expect(fitButton()).toBeDisabled()
    fireEvent.click(fitButton())
    await release()
    await waitFor(() => expect(fitButton()).not.toHaveAttribute('aria-busy'))
    expect(vi.mocked(judgeAuto).mock.calls.length - judged).toBe(1)
    expect(screen.queryByTestId('cues-fit-grid-working')).toBeNull()
  })

  // A judgement from the cache lands in a frame or two: a spinner shown at once flashed over the
  // label on every press, in both views. The second press is still taken at once as the same.
  it.each([
    ['folded', 'cues-fit-grid', 'cues-fit-grid-working'],
    ['full screen', 'cues-grid-auto', 'cues-grid-auto-working'],
  ])(
    'shows nothing busy on a quick judgement %s, and still takes no second press',
    async (_view, button, spinner) => {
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
      expect(screen.queryByTestId(spinner)).toBeNull()
      expect(screen.getByTestId(button)).not.toHaveAttribute('aria-busy')
      await waitFor(() => expect(screen.getByTestId(spinner)).toBeInTheDocument())
      await release()
      await waitFor(() => expect(screen.queryByTestId(spinner)).toBeNull())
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
    expect(screen.getByTestId('cues-fit-grid-said')).toHaveTextContent(
      'The adjustment splits it into stretches',
    )
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][0][0].grid?.zones?.length).toBeGreaterThan(0)
    expect(save.mock.calls[0][0][0].handGridIn).toBe('')
  })

  it('goes back to the grid of one tempo with one undo', async () => {
    const { save } = setup(SPEEDS_UP)
    await pressed()
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cues-step-back'))
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
    expect(screen.queryByTestId('cues-fit-grid-said')).toBeNull()
    expect(save).not.toHaveBeenCalled()
  })

  // One state on the button: the split on screen reads on the kicks, so Auto stops asking to
  // be pressed and only the amber dot says it waits for the DJ.
  it('drops the call to press Auto and keeps only the amber dot over the split', async () => {
    setup(SPEEDS_UP)
    await pressed()
    await waitFor(() => expect(fitButton()).not.toHaveAttribute('data-needs-fix'))
    expect(screen.getByTestId('cues-fit-grid-said')).toHaveAttribute('data-tone', 'aside')
  })

  // A grid the program already had in stretches is not one played at a fixed tempo.
  it('saves at once, as any fit, on a grid that already had stretches', async () => {
    const zoned = GRID.map((b, i) => (i < 200 ? b : { ...b, ms: b.ms + 20 }))
    const { save } = setup(SPEEDS_UP, { ...READ, grid: zoned })
    await pressed()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  })
})
