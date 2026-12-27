// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import { autoFitGrid, editableGridOf, type GridFit } from '../../../shared/gridEdit'
import { fixtureGridEngine } from '../../../shared/gridEngine/fixture'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { TrackCues } from '../../../shared/types'
import '../i18n'
import { resetEditorSections } from '../hooks/useEditorSections'
import { forgetAutoSavedGrid } from '../lib/autoSavedGrid'
import { keptDraftOn, resetCueSession } from '../lib/cueSession'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { findInNotice } from '../test/gridReviewNotice'
import { auditHeard } from '../test/heardGrid'
import { CuesSection } from './CuesSection'

// The whole file runs with an engine that has an opinion. The editor's Cuadrar with the engine
// the app is built with by default is in CuesSection.gridFit.test.tsx, untouched.
vi.mock('../../../shared/gridEngine', async () => {
  const { fixtureGridEngine } = await import('../../../shared/gridEngine/fixture')
  return { gridEngine: fixtureGridEngine }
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
// The program's lines 3/8 of a beat past the beat heard at 120 BPM.
const OFF = 187.5
const SHIFTED: TrackCues = {
  ...READ,
  grid: GRID.map((b) => ({ ...b, ms: b.ms + OFF })),
  cues: [{ id: 'c1', ms: 32000 + OFF, kind: 1, color: 0 }],
}
const PHASES = Array.from({ length: 40 }, (_, i) => ({ ms: 9000 * (i + 1), firstMs: 0 }))
const LAYS: GridFit = { bpm: 120, firstMs: 0, phases: PHASES, engineData: { lays: 1 } }
const KEPT_FIT: GridFit = { bpm: 120, firstMs: 0, phases: PHASES }

afterEach(() => {
  cleanup()
  resetEditorSections()
  resetCueSession()
  forgetAutoSavedGrid()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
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
  fit: GridFit,
  read: TrackCues | (() => TrackCues) = SHIFTED,
  save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] })),
  first = '103',
  reviews: Partial<Api['gridReviews']> = {},
) {
  const gridFit = vi.fn<Api['cues']['gridFit']>(async () => fit)
  const api = installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => ({
        ...(typeof read === 'function' ? read() : read),
        contentId: id,
      })),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => null),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) => {
        const now = typeof read === 'function' ? read() : read
        return Object.fromEntries(
          ids.map((id) => [id, { cues: now.cues, fingerprint: now.fingerprint }]),
        )
      }),
      gridFit,
      gridAudit: vi.fn<Api['cues']['gridAudit']>(async (_id, beats) => auditHeard(fit, beats)),
      save,
    },
  })
  Object.assign(api.gridReviews, reviews)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (contentId: string) => (
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine' }}>
        <CuesSection
          cue={{ contentId, path: '/m/g.wav', label: 'Gowan' }}
          open
          onToggle={vi.fn()}
        />
      </SettingsProvider>
    </QueryClientProvider>
  )
  const view = render(tree(first))
  return { gridFit, save, show: (id: string) => view.rerender(tree(id)) }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-detail')).toBeInTheDocument())
const fitButton = () => screen.getByTestId('cues-fit-grid')
const lit = () => fitButton().getAttribute('data-needs-fix') === 'true'
const askedEngine = (gridFit: ReturnType<typeof setup>['gridFit']) =>
  gridFit.mock.calls.filter(([, priority]) => priority === 'engine').length
const fitted = async () => {
  await ready()
  await waitFor(() => expect(lit()).toBe(true))
  fireEvent.click(fitButton())
}
const offLine = (anchorMs: number) => anchorMs - Math.round(anchorMs / 500) * 500
// Told against the lines it was really off, 3/8 of a beat, and not the 1/8 the program's lines
// would make of it.
const TOLD = /^Grid aligned\. It was 188 ms off the beats and is now 0 ms/

describe('Cuadrar with a grid engine that lays on the beat it hears', () => {
  // The DJ is told how far off the grid really was, and the grid lands on the beat the engine
  // laid.
  it('saves a grid 3/8 of a beat off onto the beat the engine lays, telling how far off it really was', async () => {
    let taken = 0
    const save = vi.fn<Api['cues']['save']>(async () => {
      taken++
      return { skipped: [] }
    })
    const laidRead = { ...READ, fingerprint: 'f1', gridFingerprint: 'g1' }
    const { gridFit } = setup(LAYS, () => (taken > 0 ? laidRead : SHIFTED), save)
    await fitted()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    const [request] = save.mock.calls[0][0]
    expect(offLine(request.grid?.anchorMs ?? -1)).toBeCloseTo(0, 3)
    expect(request.wanted.map((c) => Math.round(c.ms))).toEqual([32000])
    await waitFor(() => expect(fitButton()).toHaveAccessibleDescription(TOLD))
    expect(askedEngine(gridFit)).toBe(0)
  })

  // The save waits in the program's queue as data, so the flag goes with it for the editor to
  // read that grid on its own lines again when it opens over the queue.
  it('saves the grid it laid across the program’s lines with the flag that reads it on its own lines', async () => {
    const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    setup(LAYS, SHIFTED, save)
    await fitted()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][0][0]).toMatchObject({ ownLines: true })
  })

  // The batch sent the track here to be squared: once Cuadrar squares and saves it, the notice
  // that asked for it, and the track's place in To review, would ask for what is done.
  it('takes away the notice of a track the batch left for the editor once Cuadrar squares and saves it', async () => {
    let stored: GridReviewEntry[] = [
      {
        collection: '',
        contentId: '103',
        path: '/m/g.wav',
        label: 'Gowan',
        at: 1,
        state: { kind: 'aside', reason: { kind: 'editor', beforeMs: 63 } },
      },
    ]
    const remove = vi.fn<Api['gridReviews']['remove']>(async () => {
      stored = []
      return true
    })
    const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    setup(LAYS, SHIFTED, save, '103', {
      list: async () => ({ entries: structuredClone(stored), accepted: {} }),
      remove,
    })
    const pill = await screen.findByTestId('grid-review-open')
    expect(pill).toHaveTextContent('63 ms')
    expect(pill).toHaveAccessibleName(/^63 ms · Align it in the editor/)
    expect(await findInNotice('grid-review-line')).toHaveTextContent('Align it in the editor')
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await fitted()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(remove).toHaveBeenCalledWith([{ collection: '', contentId: '103' }]))
    await waitFor(() => expect(screen.queryByTestId('grid-review-notice')).toBeNull())
    expect(screen.queryByTestId('grid-review-open')).toBeNull()
  })

  // With other changes waiting nothing is saved, and the grid laid across the program's lines
  // waits on screen. Read on the program's lines it would look off again: Cuadrar lit for a
  // second press that only says it cannot do better.
  describe('the grid it laid across the program’s lines, waiting unsaved', () => {
    const editor = () => screen.getByTestId('cues-editor')
    const settled = () => new Promise((r) => setTimeout(r, 600))
    const laid = async () => {
      const view = setup(LAYS)
      await ready()
      await waitFor(() => expect(lit()).toBe(true))
      fireEvent.click(screen.getByTestId('cues-clear-all'))
      await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
      fireEvent.click(fitButton())
      await waitFor(() => expect(fitButton()).toHaveAccessibleDescription(TOLD))
      await settled()
      return view
    }

    it('keeps it as squared', async () => {
      const { save, gridFit } = await laid()
      expect(lit()).toBe(false)
      expect(fitButton()).toHaveAccessibleDescription(TOLD)
      expect(save).not.toHaveBeenCalled()
      expect(askedEngine(gridFit)).toBe(0)
    })

    it('reads it as squared again when a redo brings it back after an undo', async () => {
      const { gridFit } = await laid()
      fireEvent.keyDown(editor(), { key: 'z', metaKey: true })
      await waitFor(() => expect(lit()).toBe(true))
      fireEvent.keyDown(editor(), { key: 'z', metaKey: true, shiftKey: true })
      await settled()
      expect(lit()).toBe(false)
      expect(askedEngine(gridFit)).toBe(0)
    })

    it('reads it as squared again after the DJ looks at another track and comes back', async () => {
      const { show, gridFit } = await laid()
      show('104')
      await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
      show('103')
      await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
      await settled()
      expect(lit()).toBe(false)
      expect(askedEngine(gridFit)).toBe(0)
    })
  })

  // A track measured before the engine had its say has a fit without its data. Pressed where
  // the engine asks for it, Cuadrar hears that one track again, once, and squares with it.
  describe('on a fit kept without the engine’s data', () => {
    const hearingOn = (gridFit: ReturnType<typeof setup>['gridFit'], fit: GridFit) => {
      let heard: (fit: GridFit) => void = () => {}
      gridFit.mockImplementation((_id, priority) =>
        priority === 'engine'
          ? new Promise<GridFit>((resolve) => {
              heard = resolve
            })
          : Promise.resolve(fit),
      )
      return (with_: GridFit) => heard(with_)
    }

    it('hears the track again for it when Cuadrar is pressed, and squares where the engine lays with it', async () => {
      let taken = 0
      const save = vi.fn<Api['cues']['save']>(async () => {
        taken++
        return { skipped: [] }
      })
      const laidRead = { ...READ, fingerprint: 'f1', gridFingerprint: 'g1' }
      const { gridFit } = setup(KEPT_FIT, () => (taken > 0 ? laidRead : SHIFTED), save)
      gridFit.mockImplementation(async (_id, priority) => (priority === 'engine' ? LAYS : KEPT_FIT))
      await fitted()
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
      expect(offLine(save.mock.calls[0][0][0].grid?.anchorMs ?? -1)).toBeCloseTo(0, 3)
      expect(askedEngine(gridFit)).toBe(1)
    })

    // The button's working state is the one it already has, so it keeps its box while it hears.
    it('stays at work while it hears, and a second press does nothing', async () => {
      const { gridFit } = setup(KEPT_FIT)
      const heard = hearingOn(gridFit, KEPT_FIT)
      await fitted()
      await waitFor(() => expect(fitButton()).toHaveAttribute('aria-busy', 'true'))
      fireEvent.click(fitButton())
      expect(askedEngine(gridFit)).toBe(1)
      heard(LAYS)
      await waitFor(() => expect(fitButton()).not.toHaveAttribute('aria-busy'))
      expect(askedEngine(gridFit)).toBe(1)
    })

    it('squares as it does today when hearing again brings no data', async () => {
      const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
      const { gridFit } = setup(KEPT_FIT, SHIFTED, save)
      await fitted()
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
      expect(Math.abs(offLine(save.mock.calls[0][0][0].grid?.anchorMs ?? -1))).toBeCloseTo(250, 3)
      expect(askedEngine(gridFit)).toBe(1)
    })

    // Playing, the playhead runs on while the track is heard again. Without zones Cuadrar lays
    // the grid off the beat heard at the playhead, so it is laid at the press, as the DJ pressed
    // it, not where the playhead got to by the time the hearing ended.
    it('squares off the beat heard where the DJ pressed, wherever the playhead has gone while it hears', async () => {
      const id = 'traktor:HD/:m/:z.wav'
      const read: TrackCues = { ...SHIFTED, contentId: id, cues: [], clockLeadMs: 0 }
      const moving: GridFit = {
        bpm: 120,
        firstMs: 0,
        phases: PHASES.map((p) => ({ ...p, firstMs: p.ms < 200000 ? 0 : 10 })),
      }
      const { gridFit } = setup(moving, read, undefined, id)
      const heard = hearingOn(gridFit, moving)
      await ready()
      await waitFor(() => expect(lit()).toBe(true))
      fireEvent.click(screen.getByTestId('cues-clear-all'))
      fireEvent.click(fitButton())
      await waitFor(() => expect(askedEngine(gridFit)).toBe(1))
      fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 300 })
      fireEvent.mouseUp(window, { clientX: 300 })
      await waitFor(() =>
        expect(screen.getByTestId('cues-position')).not.toHaveTextContent(/^0:00/),
      )
      const withData = { ...moving, engineData: { lays: 1 } }
      heard(withData)
      const program = editableGridOf(read.grid)
      if (!program) throw new Error('the read has a grid')
      const pressed = autoFitGrid(
        program,
        withData,
        0,
        read.grid.map((b) => b.ms),
        false,
        program,
        { watched: true },
      )
      await waitFor(() => expect(keptDraftOn(id, read, null)?.grid?.anchorMs).not.toBe(OFF))
      expect(keptDraftOn(id, read, null)?.grid).toEqual(pressed)
      expect(askedEngine(gridFit)).toBe(1)
    })

    // What the DJ does while the track is heard again is newer than the press, as it is while
    // Surco judges: the press lays nothing over it.
    describe('while it hears', () => {
      const hearing = async () => {
        const view = setup(KEPT_FIT)
        const heard = hearingOn(view.gridFit, KEPT_FIT)
        await ready()
        await waitFor(() => expect(lit()).toBe(true))
        fireEvent.click(screen.getByTestId('cues-clear-all'))
        await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
        fireEvent.click(fitButton())
        await waitFor(() => expect(askedEngine(view.gridFit)).toBe(1))
        return { ...view, heard: () => heard(LAYS) }
      }
      const gridOn = (id: string) => keptDraftOn(id, SHIFTED, null)?.grid
      const settled = () => new Promise((r) => setTimeout(r, 300))

      it('lays nothing on the track the DJ went to, nor on the one he left', async () => {
        const { show, heard, gridFit } = await hearing()
        show('104')
        await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
        heard()
        await settled()
        expect(gridOn('104')).toBeUndefined()
        expect(gridOn('103')?.anchorMs).toBeCloseTo(OFF, 3)
        expect(askedEngine(gridFit)).toBe(1)
      })

      it('keeps the cue the DJ marked meanwhile, and the grid where it was', async () => {
        const { heard, gridFit } = await hearing()
        fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 100 })
        fireEvent.mouseUp(window, { clientX: 100 })
        fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
        await waitFor(() =>
          expect(screen.getByTestId('cue-wave-call-100187.5')).toBeInTheDocument(),
        )
        heard()
        await settled()
        expect(screen.getByTestId('cue-wave-call-100187.5')).toBeInTheDocument()
        expect(gridOn('103')?.anchorMs).toBeCloseTo(OFF, 3)
        expect(askedEngine(gridFit)).toBe(1)
      })
    })

    it('hears nothing again where the engine does not ask', async () => {
      vi.spyOn(fixtureGridEngine, 'wantsMeasure').mockReturnValue(false)
      const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
      const { gridFit } = setup(KEPT_FIT, SHIFTED, save)
      await fitted()
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
      expect(fixtureGridEngine.wantsMeasure).toHaveBeenCalled()
      expect(askedEngine(gridFit)).toBe(0)
    })

    // The engine is another module, out of the public tests' reach: one that fails asks for
    // nothing, and Cuadrar squares as it does with the basic engine.
    it('hears nothing again where the engine fails, and squares as it does today', async () => {
      vi.spyOn(fixtureGridEngine, 'wantsMeasure').mockImplementation(() => {
        throw new Error('engine')
      })
      const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
      const { gridFit } = setup(KEPT_FIT, SHIFTED, save)
      await fitted()
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
      expect(Math.abs(offLine(save.mock.calls[0][0][0].grid?.anchorMs ?? -1))).toBeCloseTo(250, 3)
      expect(askedEngine(gridFit)).toBe(0)
    })

    it('hears nothing again on opening the track', async () => {
      const { gridFit } = setup(KEPT_FIT)
      await ready()
      await waitFor(() => expect(lit()).toBe(true))
      await new Promise((r) => setTimeout(r, 200))
      expect(gridFit).toHaveBeenCalled()
      expect(askedEngine(gridFit)).toBe(0)
    })
  })
})
