// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { CALLS_ONLY, type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import type { GridFit } from '../../../shared/gridEdit'
import type { QueuedCues, TrackCues } from '../../../shared/types'
import { resetEditorSections } from '../hooks/useEditorSections'
import '../i18n'
import { resetCueSession } from '../lib/cueSession'
import { SettingsProvider } from '../lib/settingsContext'
import { takeShortcutUndo } from '../lib/shortcutUndo'
import { installApi } from '../test/api'
import { auditHeard } from '../test/heardGrid'
import { CuesSection } from './CuesSection'

// The whole file runs with an engine that has an opinion. Full screen with the engine the app
// is built with by default is in CuesSection.maximized.test.tsx, untouched.
vi.mock('../../../shared/gridEngine', async () => {
  const { fixtureGridEngine } = await import('../../../shared/gridEngine/fixture')
  return { gridEngine: fixtureGridEngine }
})

const KEPT: CueFlow[] = [MY_FLOW, ONE_AT_32, CALLS_ONLY]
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
const TRACK = { title: 'Pray', artist: 'Gowan', bpm: '120', key: '6A' }
// The beat heard 3/8 of a beat past the program's lines at 120 BPM.
const PHASES = Array.from({ length: 40 }, (_, i) => ({ ms: 9000 * (i + 1), firstMs: 187.5 }))
const KEPT_FIT: GridFit = { bpm: 120, firstMs: 187.5, phases: PHASES }
const LAYS: GridFit = { ...KEPT_FIT, engineData: { lays: 1 } }

afterEach(() => {
  cleanup()
  takeShortcutUndo()
  resetEditorSections()
  resetCueSession()
  vi.unstubAllGlobals()
})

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
  gridFit: Api['cues']['gridFit'],
  queued: QueuedCues | null = null,
  read: TrackCues = READ,
) {
  installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async () => read),
      queued: vi.fn<Api['cues']['queued']>(async () => queued),
      waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => null),
      gridAudit: vi.fn<Api['cues']['gridAudit']>(async (id, beats) => {
        const fit = await gridFit(id)
        return fit ? auditHeard(fit, beats) : null
      }),
      gridFit,
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine' }}>
        <CuesSection
          cue={{ contentId: '103', path: '/m/g.wav', label: 'Gowan' }}
          open
          onToggle={vi.fn()}
          track={TRACK}
        />
      </SettingsProvider>
    </QueryClientProvider>,
  )
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-wave')).toBeInTheDocument())
const maximize = async () => {
  await ready()
  fireEvent.click(screen.getByTestId('section-maximize'))
  await waitFor(() =>
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
  )
}
const editor = () => screen.getByTestId('cues-editor')
const key = (k: string, mods: Record<string, boolean> = {}) =>
  fireEvent.keyDown(document.activeElement ?? editor(), { key: k, ...mods })
const bars = () => screen.getAllByTestId('cue-detail-bar').map((b) => Number(b.dataset.ms))
const windows = () => screen.queryAllByTestId(/^cues-grid-window-/)
const warned = (el: HTMLElement) => el.style.color === 'var(--color-warn)'
const askedEngine = (gridFit: ReturnType<typeof vi.fn<Api['cues']['gridFit']>>) =>
  gridFit.mock.calls.filter(([, priority]) => priority === 'engine').length

describe('full screen Cuadrar with a grid engine that lays on the beat it hears', () => {
  // The grid Cuadrar laid on the beat the engine laid is read on its own lines. The magnet read
  // on the program's lines would pull a nudged line away from that beat.
  it('keeps the magnet on the beat the engine laid the grid on, and ⌘Z takes it all back', async () => {
    const gridFit = vi.fn<Api['cues']['gridFit']>(async () => LAYS)
    setup(gridFit)
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-magnet')).toBeEnabled())
    key('m')
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(bars()[0] % 500).toBeCloseTo(187.5, 3))
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseMove(window, { clientX: 110 })
    expect(screen.getByTestId('cue-detail-grid-delta')).toHaveAttribute('data-snapped', 'true')
    fireEvent.mouseUp(window)
    expect(bars()[0] % 500).toBeCloseTo(187.5, 3)
    key('z', { metaKey: true })
    key('z', { metaKey: true })
    expect(bars().every((ms) => ms % 2000 === 0)).toBe(true)
    expect(askedEngine(gridFit)).toBe(0)
  })

  // The windows under the wave read the grid as the button does: on its own lines, so a grid
  // the button tells as squared is not painted off the beat.
  it('paints the windows under the wave on the beat once the grid sits where the engine laid it', async () => {
    const gridFit = vi.fn<Api['cues']['gridFit']>(async () => LAYS)
    setup(gridFit)
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    await waitFor(() => expect(windows().length).toBeGreaterThan(0))
    expect(windows().some(warned)).toBe(true)
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(bars()[0] % 500).toBeCloseTo(187.5, 3))
    await new Promise((r) => setTimeout(r, 600))
    expect(windows().length).toBeGreaterThan(0)
    expect(windows().filter(warned)).toEqual([])
    expect(askedEngine(gridFit)).toBe(0)
  })

  // A nudge keeps the lines the grid was read on, so it is still read on them: Cuadrar stays
  // dark, the windows on the beat, and the magnet of every drag after it pulls onto that beat.
  it('reads the grid as squared after the DJ nudges it, and drag after drag the magnet keeps to that beat', async () => {
    const gridFit = vi.fn<Api['cues']['gridFit']>(async () => LAYS)
    setup(gridFit)
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-magnet')).toBeEnabled())
    key('m')
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(bars()[0] % 500).toBeCloseTo(187.5, 3))
    key('ArrowRight', { altKey: true })
    expect(bars()[0] % 500).toBeCloseTo(192.5, 3)
    await new Promise((r) => setTimeout(r, 600))
    expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix')
    expect(windows().length).toBeGreaterThan(0)
    expect(windows().filter(warned)).toEqual([])
    for (const _drag of [1, 2]) {
      fireEvent.mouseDown(screen.getByTestId('cue-detail'), {
        button: 0,
        clientX: 100,
        altKey: true,
      })
      fireEvent.mouseMove(window, { clientX: 110 })
      expect(screen.getByTestId('cue-detail-grid-delta')).toHaveAttribute('data-snapped', 'true')
      fireEvent.mouseUp(window)
      expect(bars()[0] % 500).toBeCloseTo(187.5, 3)
    }
    expect(askedEngine(gridFit)).toBe(0)
  })

  // The beat heard 3 ms into the track, 3/8 of a beat past the program's lines: nudged back, the
  // grid's first line falls before 0, and the grid is still the one Cuadrar laid.
  it('reads the grid as squared after the DJ nudges its first line back past the start of the track', async () => {
    const early: GridFit = {
      bpm: 120,
      firstMs: 3,
      phases: PHASES.map((p) => ({ ...p, firstMs: 3 })),
      engineData: { lays: 1 },
    }
    const gridFit = vi.fn<Api['cues']['gridFit']>(async () => early)
    setup(gridFit, null, { ...READ, grid: GRID.map((b) => ({ ...b, ms: b.ms + 315.5 })) })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(bars()[0] % 500).toBeCloseTo(3, 3))
    key('ArrowLeft', { altKey: true })
    key('ArrowLeft', { altKey: true })
    expect(bars()[0] % 500).toBeCloseTo(493, 3)
    await new Promise((r) => setTimeout(r, 600))
    expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix')
    expect(askedEngine(gridFit)).toBe(0)
  })

  it('keeps the magnet on that beat when Cuadrar laid the grid folded and the DJ opens full screen', async () => {
    const gridFit = vi.fn<Api['cues']['gridFit']>(async () => LAYS)
    setup(gridFit)
    await ready()
    await waitFor(() =>
      expect(screen.getByTestId('cues-fit-grid')).toHaveAttribute('data-needs-fix', 'true'),
    )
    key('m')
    fireEvent.click(screen.getByTestId('cues-fit-grid'))
    await maximize()
    await waitFor(() => expect(bars()[0] % 500).toBeCloseTo(187.5, 3))
    await waitFor(() => expect(screen.getByTestId('cues-grid-magnet')).toBeEnabled())
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseMove(window, { clientX: 110 })
    fireEvent.mouseUp(window)
    expect(bars()[0] % 500).toBeCloseTo(187.5, 3)
    expect(askedEngine(gridFit)).toBe(0)
  })

  it('hears the track again for the data its kept fit lacks when Cuadrar is pressed in full screen', async () => {
    const gridFit = vi.fn<Api['cues']['gridFit']>(async (_id, priority) =>
      priority === 'engine' ? LAYS : KEPT_FIT,
    )
    setup(gridFit)
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    key('m')
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(bars()[0] % 500).toBeCloseTo(187.5, 3))
    expect(askedEngine(gridFit)).toBe(1)
  })

  describe('while Cuadrar hears the track again for the engine', () => {
    const hearing = () => {
      let heard: () => void = () => {}
      const gridFit = vi.fn<Api['cues']['gridFit']>((_id, priority) =>
        priority === 'engine'
          ? new Promise((resolve) => {
              heard = () => resolve(LAYS)
            })
          : Promise.resolve(KEPT_FIT),
      )
      setup(gridFit)
      return { gridFit, heard: () => heard() }
    }

    it('keeps the grid the DJ moved meanwhile', async () => {
      const { gridFit, heard } = hearing()
      await maximize()
      await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
      key('m')
      fireEvent.click(screen.getByTestId('cues-grid-auto'))
      await waitFor(() => expect(askedEngine(gridFit)).toBe(1))
      key('ArrowRight', { altKey: true })
      expect(bars()[0] % 500).toBe(5)
      heard()
      await new Promise((r) => setTimeout(r, 300))
      expect(bars()[0] % 500).toBe(5)
      expect(askedEngine(gridFit)).toBe(1)
    })

    // Opening full screen mounts the editor anew, which drops the press as any other step of the
    // DJ's would. What was heard stays, so the next press squares at once with no hearing.
    it('lays nothing when the DJ opened full screen meanwhile, and the next press squares with what was heard', async () => {
      const { gridFit, heard } = hearing()
      await ready()
      await waitFor(() =>
        expect(screen.getByTestId('cues-fit-grid')).toHaveAttribute('data-needs-fix', 'true'),
      )
      key('m')
      fireEvent.click(screen.getByTestId('cues-fit-grid'))
      await waitFor(() => expect(askedEngine(gridFit)).toBe(1))
      await maximize()
      heard()
      await new Promise((r) => setTimeout(r, 300))
      expect(bars()[0] % 500).toBe(0)
      await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
      fireEvent.click(screen.getByTestId('cues-grid-auto'))
      await waitFor(() => expect(bars()[0] % 500).toBeCloseTo(187.5, 3))
      expect(askedEngine(gridFit)).toBe(1)
    })
  })

  // With the program open the save waits in its queue, and the editor opens again on the grid it
  // sent, back as data: over IPC, or after a restart, never the object Cuadrar laid. Read on the
  // program's lines, which have not moved yet, it would look off again.
  describe('the grid Cuadrar laid, waiting in the program’s queue', () => {
    const waiting = (flag: { ownLines?: true }): QueuedCues =>
      JSON.parse(
        JSON.stringify({
          wanted: [],
          fingerprint: READ.fingerprint,
          grid: { bpm: 120, anchorMs: 187.5 },
          gridFingerprint: '',
          ...flag,
        }),
      )
    const settled = () => new Promise((r) => setTimeout(r, 600))

    it('is read on its own lines again: Cuadrar dark, the windows on the beat and the magnet on it', async () => {
      const gridFit = vi.fn<Api['cues']['gridFit']>(async () => LAYS)
      setup(gridFit, waiting({ ownLines: true }))
      await ready()
      await waitFor(() => expect(bars()[0] % 500).toBeCloseTo(187.5, 3))
      await settled()
      expect(screen.getByTestId('cues-fit-grid')).not.toHaveAttribute('data-needs-fix')
      await maximize()
      await waitFor(() => expect(windows().length).toBeGreaterThan(0))
      await settled()
      expect(windows().filter(warned)).toEqual([])
      expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix')
      key('m')
      fireEvent.mouseDown(screen.getByTestId('cue-detail'), {
        button: 0,
        clientX: 100,
        altKey: true,
      })
      fireEvent.mouseMove(window, { clientX: 110 })
      expect(screen.getByTestId('cue-detail-grid-delta')).toHaveAttribute('data-snapped', 'true')
      fireEvent.mouseUp(window)
      expect(bars()[0] % 500).toBeCloseTo(187.5, 3)
      expect(askedEngine(gridFit)).toBe(0)
    })

    // The same grid saved with no flag is one the DJ placed there by hand, read on the program's
    // lines as always.
    it('is read on the program’s lines when it was saved with no flag', async () => {
      const gridFit = vi.fn<Api['cues']['gridFit']>(async () => LAYS)
      setup(gridFit, waiting({}))
      await ready()
      await waitFor(() =>
        expect(screen.getByTestId('cues-fit-grid')).toHaveAttribute('data-needs-fix', 'true'),
      )
    })
  })
})
