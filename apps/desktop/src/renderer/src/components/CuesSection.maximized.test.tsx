// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import type React from 'react'
import { Profiler, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { DropInput, DropProposal, DropTaste } from '../../../shared/autoCue'
import { reduceDraft, startDraft } from '../../../shared/cueDraft'
import { CALLS_ONLY, type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import type { CueJumpBars } from '../../../shared/cueJump'
import type { CueQuantize } from '../../../shared/cueQuantize'
import { refusalTrackOf } from '../../../shared/proposalRefusals'
import { resolveBindings } from '../../../shared/shortcutDefaults'
import type { ReplacedEntry } from '../../../shared/toReview'
import type { Settings, SurcoGrid, TrackCues } from '../../../shared/types'
import { resetEditorSections, useMaximizedSection } from '../hooks/useEditorSections'
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts'
import i18n from '../i18n'
import { clearActionUndo } from '../lib/actionUndo'
import type { Command, CueActions } from '../lib/commands'
import { detailSourceOf } from '../lib/cueDetail'
import { claimCueSave } from '../lib/cueSaveEcho'
import {
  autoMarkOf,
  keepAutoMark,
  keepDraft,
  keptDrafts,
  resetCueSession,
  subscribeCueDrafts,
  unsavedCueTracks,
} from '../lib/cueSession'
import { recordCueEdits } from '../lib/cueTasteEdits'
import { gridGate } from '../lib/gridGate'
import type { SavedCues } from '../lib/phraseCountBatch'
import { cueRefusalsQuery } from '../lib/proposalRefusals'
import { SettingsProvider } from '../lib/settingsContext'
import { claimKeys, runKeyClaim } from '../lib/spaceClaim'
import { ToastProvider } from '../lib/toastContext'
import { type ApiOverrides, installApi } from '../test/api'
import { auditHeard } from '../test/heardGrid'
import { savedRead } from '../test/savedRead'
import { hoverTooltip } from '../test/tooltip'
import { UNDO_REPORTER } from '../test/undoReporter'
import { CuesSection } from './CuesSection'
import { MAXIMIZED_TITLE_ID } from './SectionHeader'

const { gridRenders, stripHeads, sectionCommits } = vi.hoisted(() => ({
  gridRenders: vi.fn(),
  sectionCommits: vi.fn(),
  stripHeads: vi.fn<(ms: number) => void>(),
}))
vi.mock('./CueGridStrip', async (importOriginal) => {
  const real = await importOriginal<typeof import('./CueGridStrip')>()
  const { createElement, Profiler } = await import('react')
  return {
    ...real,
    CueGridStrip: (props: Parameters<typeof real.CueGridStrip>[0]) => {
      stripHeads(props.playheadMs)
      return createElement(
        Profiler,
        { id: 'grid-strip', onRender: gridRenders },
        createElement(real.CueGridStrip, props),
      )
    },
  }
})
vi.mock('./CueGridControls', async (importOriginal) => {
  const real = await importOriginal<typeof import('./CueGridControls')>()
  const { createElement, Profiler } = await import('react')
  return {
    ...real,
    CueGridControls: (props: Parameters<typeof real.CueGridControls>[0]) =>
      createElement(
        Profiler,
        { id: 'grid-controls', onRender: gridRenders },
        createElement(real.CueGridControls, props),
      ),
  }
})
vi.mock('../../../shared/cueDraft', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../shared/cueDraft')>()
  return { ...real, reduceDraft: vi.fn(real.reduceDraft) }
})

vi.mock('../lib/cueTasteEdits', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/cueTasteEdits')>()
  return { ...real, recordCueEdits: vi.fn(real.recordCueEdits) }
})

vi.mock('../lib/gridGate', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/gridGate')>()
  return { ...real, gridGate: vi.fn(real.gridGate) }
})

vi.mock('../lib/cueDetail', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/cueDetail')>()
  return { ...real, detailSourceOf: vi.fn(real.detailSourceOf) }
})

const dropProposals = vi.hoisted(() =>
  vi.fn<(input: DropInput, taste: DropTaste | null) => DropProposal[]>(),
)
vi.mock('../../../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/autoCue')>()
  dropProposals.mockImplementation(actual.autoCue.dropProposals)
  return { ...actual, autoCue: { ...actual.autoCue, dropProposals } }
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

afterEach(() => {
  cleanup()
  clearActionUndo()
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
  settings: Partial<Settings> | null = null,
  read: TrackCues = READ,
  api: ApiOverrides = {},
  actionsRef?: { current: CueActions | null },
  props: Partial<React.ComponentProps<typeof CuesSection>> = {},
) {
  const rekordboxCueWaveDetail = vi.fn<Api['cues']['waveDetail']>(async () => null)
  const gridFit = api.cues?.gridFit
  const save = api.cues?.save
  let taken: TrackCues | null = null
  installApi({
    ...api,
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async () => taken ?? read),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      waveDetail: rekordboxCueWaveDetail,
      gridAudit: vi.fn<Api['cues']['gridAudit']>(async (id, beats) => {
        const fit = gridFit ? await gridFit(id) : null
        return fit ? auditHeard(fit, beats) : null
      }),
      ...api.cues,
      ...(save && {
        save: async (reqs, opts) => {
          const result = await save(reqs, opts)
          const mine = reqs.find((r) => r.contentId === '103')
          if (mine) taken = savedRead(read, mine)
          return result
        },
      }),
    },
  })
  const onJumpBars = vi.fn<(bars: CueJumpBars) => void>()
  const onQuantize = vi.fn<(unit: CueQuantize) => void>()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (shown: Partial<React.ComponentProps<typeof CuesSection>>) => (
    <QueryClientProvider client={client}>
      <ToastProvider value={UNDO_REPORTER}>
        <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine', ...settings }}>
          <Profiler id="section" onRender={sectionCommits}>
            <CuesSection
              cue={{ contentId: '103', path: '/m/g.wav', label: 'Gowan' }}
              open
              onToggle={vi.fn()}
              track={TRACK}
              onJumpBars={onJumpBars}
              onQuantize={onQuantize}
              actionsRef={actionsRef}
              {...shown}
            />
          </Profiler>
        </SettingsProvider>
      </ToastProvider>
    </QueryClientProvider>
  )
  const view = render(tree(props))
  const rerender = (more: Partial<React.ComponentProps<typeof CuesSection>>) =>
    view.rerender(tree({ ...props, ...more }))
  return { rekordboxCueWaveDetail, onJumpBars, onQuantize, client, rerender }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-wave')).toBeInTheDocument())
const maximize = async () => {
  await ready()
  fireEvent.click(screen.getByTestId('section-maximize'))
  await waitFor(() =>
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
  )
}
const seek = (ms: number) => {
  fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: ms / 1000 + 10 })
  fireEvent.mouseMove(window, { clientX: ms / 1000 })
  fireEvent.mouseUp(window, { clientX: ms / 1000 })
}
const position = () => screen.getByTestId('cues-position').textContent

describe('CuesSection maximized', () => {
  it('keeps the deck and the full-size zoomed wave for full screen, the folded section showing its short one', async () => {
    setup()
    await ready()
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'false')
    expect(screen.getByTestId('cue-detail').style.height).toBe('96px')
    expect(screen.queryByTestId('cues-deck')).toBeNull()
  })

  it('offers no right-click menu on the folded strip, since corrections belong to the full editor', async () => {
    setup()
    await ready()
    fireEvent.contextMenu(screen.getByTestId('cue-wave'), { clientX: 100 })
    expect(screen.queryByTestId('cues-menu')).toBeNull()
    fireEvent.contextMenu(screen.getByTestId('cue-detail'), { clientX: 200, clientY: 40 })
    expect(screen.queryByTestId('cues-menu')).toBeNull()
  })

  // Full screen swaps the section header for the cue editor's own, and the overlay dialog
  // takes its name from the title the header used to carry.
  it('keeps the section title as the name of the full screen it opens', async () => {
    setup()
    await maximize()
    expect(document.getElementById(MAXIMIZED_TITLE_ID)).toHaveTextContent(
      i18n.t('editor.cues.title'),
    )
  })

  it('opens the full editor with the track header, the zoomed wave and the deck', async () => {
    setup()
    await maximize()
    expect(screen.getByTestId('cues-header')).toHaveTextContent('Pray')
    expect(screen.getByTestId('cues-header')).toHaveTextContent('Gowan')
    expect(screen.getByTestId('cues-duration')).toHaveTextContent('6:40')
    expect(screen.getByTestId('cues-bpm')).toHaveTextContent('120 BPM')
    expect(screen.getByTestId('cues-key')).toHaveTextContent('6A')
    expect(position()).toBe('0:00.0')
    expect(screen.queryByTestId('cues-remaining')).toBeNull()
    expect(screen.getByTestId('cue-detail')).toBeInTheDocument()
    expect(screen.getByTestId('cues-deck')).toBeInTheDocument()
    expect(screen.getByTestId('cues-save')).toBeInTheDocument()
  })

  it('puts the length, BPM and key in grey beside the title, and Guardar, the keys and restore on the same bar', async () => {
    setup()
    await maximize()
    const header = screen.getByTestId('cues-header')
    const meta = within(header).getByTestId('cues-meta')
    for (const id of ['cues-duration', 'cues-bpm', 'cues-key'])
      expect(meta).toContainElement(screen.getByTestId(id))
    for (const id of ['cues-save', 'cues-step-back', 'cues-keys', 'section-maximize'])
      expect(header).toContainElement(screen.getByTestId(id))
    expect(screen.getAllByTestId('section-maximize')).toHaveLength(1)
    expect(screen.getByTestId('section-maximize')).toHaveAccessibleName('Restore the section')
    expect(screen.getByTestId('section-maximize')).not.toHaveAttribute('aria-pressed')
    expect(screen.getByTestId('cues-save')).toHaveTextContent('Save to rekordbox')
  })

  it('gathers what acts on the marks in one bar over the waves, the flow and Auto mark on the left and the time and the bars to the CALL on the right', async () => {
    setup()
    await maximize()
    const toolbar = screen.getByTestId('cues-toolbar')
    for (const id of ['cues-flow', 'cues-auto-mark', 'cues-position'])
      expect(toolbar).toContainElement(screen.getByTestId(id))
    expect(screen.getByTestId('cues-header')).not.toContainElement(screen.getByTestId('cues-flow'))
    expect(
      toolbar.compareDocumentPosition(screen.getByTestId('cue-wave')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('puts Jump and Q in the toolbar, so the deck fits one line', async () => {
    setup()
    await maximize()
    const toolbar = screen.getByTestId('cues-toolbar')
    const deck = screen.getByTestId('cues-deck')
    for (const id of ['cues-jump', 'cues-quantize-bar']) {
      expect(toolbar).toContainElement(screen.getByTestId(id))
      expect(deck).not.toContainElement(screen.getByTestId(id))
    }
  })

  it('puts the zoom on the deck line right after Auto, so checking a grid fix up close never sends the hand up to the toolbar', async () => {
    setup()
    await maximize()
    const toolbar = screen.getByTestId('cues-toolbar')
    const deckGrid = screen.getByTestId('cues-deck-grid')
    for (const id of ['cue-zoom-out', 'cue-zoom-reset', 'cue-zoom-in']) {
      expect(deckGrid).toContainElement(screen.getByTestId(id))
      expect(toolbar).not.toContainElement(screen.getByTestId(id))
    }
    expect(
      screen
        .getByTestId('cues-grid-auto')
        .compareDocumentPosition(screen.getByTestId('cue-zoom-out')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('hands the command palette Clear all only while the editor is full screen', async () => {
    const actionsRef: { current: CueActions | null } = { current: null }
    setup(null, { ...READ, cues: [{ id: 'h', ms: 64000, kind: 2, color: 1 }] }, {}, actionsRef)
    await ready()
    expect(actionsRef.current?.clearAll).toBeUndefined()
    await maximize()
    expect(actionsRef.current?.clearAll?.enabled).toBe(true)
    act(() => actionsRef.current?.clearAll?.run())
    expect(screen.queryByTestId('cue-wave-hot-B')).toBeNull()
    expect(document.activeElement).toBe(editor())
    expect(actionsRef.current?.clearAll?.enabled).toBe(false)
    expect(screen.getByTestId('cues-clear-all')).toBeDisabled()
  })

  it('puts Clear all alone at the far end of the deck line, after the zoom, so neither the ✕ of a CALL nor Auto mark sits beside it', async () => {
    setup(null, { ...READ, cues: [{ id: 'h', ms: 64000, kind: 2, color: 1 }] })
    await maximize()
    const clear = screen.getByTestId('cues-clear-all')
    expect(screen.getByTestId('cues-toolbar')).not.toContainElement(clear)
    expect(screen.queryByTestId('cues-more')).toBeNull()
    expect(screen.getByTestId('cues-deck')).toContainElement(clear)
    expect(clear).toHaveAccessibleName('Clear all cues')
    expect(
      screen.getByTestId('cue-zoom-in').compareDocumentPosition(clear) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.getByTestId('cues-memory-remove').nextElementSibling).toBeNull()
  })

  it('splits the deck line into play, pads, CALL, grid with its zoom, and Clear all with a divider between each', async () => {
    setup()
    await maximize()
    const deck = screen.getByTestId('cues-deck')
    const marks = ['cues-play', 'cues-pad-A', 'cues-memory', 'cues-grid-bpm', 'cues-clear-all'].map(
      (id) => screen.getByTestId(id),
    )
    const dividers = within(deck).getAllByTestId('cues-deck-divider')
    expect(dividers).toHaveLength(4)
    dividers.forEach((divider, i) => {
      expect(
        marks[i].compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(
        divider.compareDocumentPosition(marks[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })
  })

  it('clears every hot cue and CALL but the loops from Clear all on the deck, and ⌘Z brings them back', async () => {
    const loop = { id: 'l', ms: 32000, kind: 1, color: 1, loop: true }
    setup(null, {
      ...READ,
      cues: [
        loop,
        { id: 'h', ms: 64000, kind: 2, color: 1 },
        { id: 'c', ms: 96000, kind: 0, color: 0 },
      ],
    })
    await maximize()
    const clear = screen.getByTestId('cues-clear-all')
    clear.focus()
    fireEvent.click(clear)
    expect(screen.queryByTestId('cue-wave-hot-B')).toBeNull()
    expect(screen.queryByTestId('cue-wave-call-96000')).toBeNull()
    expect(screen.getByTestId('cue-wave-hot-A')).toBeInTheDocument()
    expect(document.activeElement).toBe(editor())
    key('z', { metaKey: true })
    expect(screen.getByTestId('cue-wave-hot-B')).toBeInTheDocument()
    expect(screen.getByTestId('cue-wave-call-96000')).toBeInTheDocument()
  })

  it('starts the work right under the track header, so the eye reads down from the title without a gap', async () => {
    setup()
    await maximize()
    expect(screen.getByTestId('cues-deck').parentElement).toBe(screen.getByTestId('cues-editor'))
  })

  // A rule can ask for a cue only on a breakdown, so the DJ needs rekordbox's phrases in sight
  // to tell why a cue came out, with how far the grid is from the kick right under them.
  it('lays rekordbox phrases right under the overview and how the grid sits across the track under them', async () => {
    setup(
      null,
      {
        ...READ,
        sections: [
          { ms: 0, label: 'Intro', kind: 'intro' },
          { ms: 32000, label: 'Chorus', kind: 'chorus' },
        ],
      },
      { cues: { gridFit: vi.fn<Api['cues']['gridFit']>(async () => ({ bpm: 120, firstMs: 46 })) } },
    )
    await maximize()
    const checks = await screen.findByTestId('cues-grid-windows')
    const phrases = screen.getByTestId('cue-phrases')
    expect(screen.getByTestId('cue-wave').nextElementSibling).toContainElement(phrases)
    expect(phrases.parentElement?.nextElementSibling).toContainElement(checks)
    expect(screen.getAllByTestId('cue-phrase').map((l) => l.textContent)).toEqual([
      'Intro',
      'Chorus',
    ])
  })

  // The grid is measured after the editor opens; a row that only came in with the figures
  // pushed the wave down a step under the DJ's eyes. The row holds its place from the start.
  it('holds the row for how the grid sits before it is measured, so the wave never moves down', async () => {
    let landFit: (grid: { bpm: number; firstMs: number }) => void = () => {}
    setup(null, READ, {
      cues: {
        gridFit: vi.fn<Api['cues']['gridFit']>(
          () =>
            new Promise((resolve) => {
              landFit = resolve
            }),
        ),
      },
    })
    await maximize()
    const row = screen.getByTestId('cues-grid-row')
    expect(screen.queryByTestId('cues-grid-windows')).toBeNull()
    expect(row.style.height).toBe('20px')
    await act(async () => landFit({ bpm: 120, firstMs: 46 }))
    expect(row).toContainElement(await screen.findByTestId('cues-grid-windows'))
    expect(screen.getByTestId('cues-grid-row')).toBe(row)
  })

  it('keeps the phrases out of the folded section, which has no room for another row', async () => {
    setup(null, {
      ...READ,
      sections: [
        { ms: 0, label: 'Intro', kind: 'intro' },
        { ms: 32000, label: 'Chorus', kind: 'chorus' },
      ],
    })
    await ready()
    expect(screen.queryByTestId('cue-phrases')).toBeNull()
  })

  // Measuring the fine wave decodes the whole file, so it waits for the view where the DJ zooms.
  it('asks for the fine wave once maximized, where the zoom needs it, and not in the folded section', async () => {
    const fine = vi.fn<Api['cues']['waveFine']>(async () => null)
    setup(null, READ, { cues: { waveFine: fine } })
    await ready()
    expect(fine).not.toHaveBeenCalled()
    await maximize()
    await waitFor(() => expect(fine).toHaveBeenCalledWith('103'))
  })

  it('asks for the grid fit only once the fine wave is in, so the two never read the whole file off the NAS at once', async () => {
    let release: (wave: null) => void = () => {}
    const fine = vi.fn<Api['cues']['waveFine']>(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    const gridFit = vi.fn<Api['cues']['gridFit']>(async () => null)
    const gridAudit = vi.fn<Api['cues']['gridAudit']>(async () => null)
    setup(null, READ, { cues: { waveFine: fine, gridFit, gridAudit } })
    await waitFor(() => expect(gridFit).toHaveBeenCalledTimes(1))
    await maximize()
    await waitFor(() => expect(fine).toHaveBeenCalledWith('103'))
    act(() => release(null))
    await waitFor(() => expect(screen.getByTestId('cues-editor')).toBeInTheDocument())
    expect(gridFit).toHaveBeenCalledTimes(1)
  })

  it('holds the fine wave while the folded view still measures the grid, so full screen never reads the file twice at once', async () => {
    let finish: (fit: null) => void = () => {}
    const gridFit = vi.fn<Api['cues']['gridFit']>(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const fine = vi.fn<Api['cues']['waveFine']>(async () => null)
    const gridAudit = vi.fn<Api['cues']['gridAudit']>(async () => null)
    setup(null, READ, { cues: { waveFine: fine, gridFit, gridAudit } })
    await waitFor(() => expect(gridFit).toHaveBeenCalledWith('103'))
    await maximize()
    expect(fine).not.toHaveBeenCalled()
    act(() => finish(null))
    await waitFor(() => expect(fine).toHaveBeenCalledWith('103'))
  })

  it('holds the fine wave and the fit while the grid is measured against the audio, so the file is read once', async () => {
    let finish: (audit: null) => void = () => {}
    const gridAudit = vi.fn<Api['cues']['gridAudit']>(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const gridFit = vi.fn<Api['cues']['gridFit']>(async () => null)
    const fine = vi.fn<Api['cues']['waveFine']>(async () => null)
    setup(null, READ, { cues: { waveFine: fine, gridFit, gridAudit } })
    await waitFor(() => expect(gridAudit).toHaveBeenCalled())
    await maximize()
    expect(fine).not.toHaveBeenCalled()
    expect(gridFit).not.toHaveBeenCalled()
    act(() => finish(null))
    await waitFor(() => expect(fine).toHaveBeenCalledWith('103'))
    await waitFor(() => expect(gridFit).toHaveBeenCalledWith('103'))
  })

  // The fine wave decodes the whole file off the NAS, up to 16 s on a real collection, and the
  // grid's offsets were hidden all that time though the folded view had already measured them.
  it('shows the grid offsets on going full screen while the fine wave is still decoding', async () => {
    const fine = vi.fn<Api['cues']['waveFine']>(() => new Promise(() => {}))
    const gridAudit = vi.fn<Api['cues']['gridAudit']>(async (_id, beats) =>
      auditHeard({ bpm: 120, firstMs: 46 }, beats),
    )
    setup(null, READ, { cues: { waveFine: fine, gridAudit } })
    await waitFor(() => expect(gridAudit).toHaveBeenCalled())
    await maximize()
    await waitFor(() => expect(fine).toHaveBeenCalledWith('103'))
    expect(screen.getAllByTestId(/^cues-grid-window-/).length).toBeGreaterThan(0)
  })

  it('measures the next track grid in full screen first, then decodes its fine wave, and fits it only after', async () => {
    let fineDone: () => void = () => {}
    const fine = vi.fn<Api['cues']['waveFine']>(async (id) => {
      if (id === '104') await new Promise<void>((resolve) => (fineDone = resolve))
      return null
    })
    const gridFit = vi.fn<Api['cues']['gridFit']>(async () => ({ bpm: 120, firstMs: 46 }))
    let release: () => void = () => {}
    const gridAudit = vi.fn<Api['cues']['gridAudit']>(async (id, beats) => {
      if (id === '104') await new Promise<void>((resolve) => (release = resolve))
      return auditHeard({ bpm: 120, firstMs: 46 }, beats)
    })
    const { rerender } = setup(null, READ, { cues: { waveFine: fine, gridAudit, gridFit } })
    await maximize()
    rerender({ cue: { contentId: '104', path: '/m/h.wav', label: 'Next' } })
    await waitFor(() => expect(gridAudit).toHaveBeenCalledWith('104', expect.any(Array), 'high'))
    await new Promise((r) => setTimeout(r, 100))
    expect(fine).not.toHaveBeenCalledWith('104')
    act(() => release())
    await waitFor(() =>
      expect(screen.getAllByTestId(/^cues-grid-window-/).length).toBeGreaterThan(0),
    )
    await waitFor(() => expect(fine).toHaveBeenCalledWith('104'))
    await new Promise((r) => setTimeout(r, 100))
    expect(gridFit).not.toHaveBeenCalledWith('104')
    act(() => fineDone())
    await waitFor(() => expect(gridFit).toHaveBeenCalledWith('104'))
  })

  // A grid step disables the fine query while it is measured, and the disabled hook reads as
  // a wave that is in, so the fit used to decode the file beside the fine wave still running.
  it('keeps the next track fit waiting for its fine wave while a grid step is measured', async () => {
    const fine = vi.fn<Api['cues']['waveFine']>(async (id) =>
      id === '104' ? new Promise<null>(() => {}) : null,
    )
    const gridFit = vi.fn<Api['cues']['gridFit']>(async () => ({ bpm: 120, firstMs: 46 }))
    let audits = 0
    const gridAudit = vi.fn<Api['cues']['gridAudit']>(async (id, beats) => {
      if (id === '104' && ++audits > 1) await new Promise(() => {})
      return auditHeard({ bpm: 120, firstMs: 46 }, beats)
    })
    const { rerender } = setup(null, READ, { cues: { waveFine: fine, gridAudit, gridFit } })
    await maximize()
    rerender({ cue: { contentId: '104', path: '/m/h.wav', label: 'Next' } })
    await waitFor(() => expect(fine).toHaveBeenCalledWith('104'))
    fireEvent.click(screen.getByTestId('cues-grid-right'))
    await waitFor(() => expect(gridAudit.mock.calls.filter(([id]) => id === '104')).toHaveLength(2))
    await new Promise((r) => setTimeout(r, 100))
    expect(gridFit).not.toHaveBeenCalledWith('104')
  })

  it('still decodes the fine wave in full screen when the grid cannot be measured', async () => {
    const fine = vi.fn<Api['cues']['waveFine']>(async () => null)
    const gridAudit = vi.fn<Api['cues']['gridAudit']>(async () => {
      throw new Error('share dropped')
    })
    setup(null, READ, { cues: { waveFine: fine, gridAudit } })
    await maximize()
    await waitFor(() => expect(fine).toHaveBeenCalledWith('103'))
  })

  it('starts below the macOS window controls, so the cover and title never sit under the traffic lights', async () => {
    setup()
    await maximize()
    expect(screen.getByTestId('cues-titlebar-inset')).toBeInTheDocument()
  })

  it('keeps the top bar at the top on Windows, where no traffic lights sit over it', async () => {
    setup(null, READ, { platform: 'win32' })
    await maximize()
    expect(screen.queryByTestId('cues-titlebar-inset')).toBeNull()
  })

  it('keeps the restore button when the track cannot be edited, so the full editor is never a dead end', async () => {
    setup(null, { ...READ, analysed: false, grid: [] })
    await waitFor(() => expect(screen.getByTestId('cues-unanalysed')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('section-maximize'))
    expect(screen.getByTestId('section-maximize')).toHaveAccessibleName('Restore the section')
    fireEvent.click(screen.getByTestId('section-maximize'))
    expect(screen.getByTestId('section-maximize')).toHaveAccessibleName('Maximize the section')
  })

  it('shows no selection row in the full editor, where the pads and ⌫ do its work', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    expect(screen.queryByTestId('cues-selection')).toBeNull()
    editor().focus()
    key('Backspace')
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
  })

  it('asks main for the full colour wave as soon as the section is open, folded or full, since both draw the zoomed wave', async () => {
    const { rekordboxCueWaveDetail } = setup()
    await ready()
    await waitFor(() => expect(rekordboxCueWaveDetail).toHaveBeenCalledWith('103'))
  })

  it('moves the playhead with a click on the overview in Manual', async () => {
    setup({ activeCueFlow: 'manual' })
    await maximize()
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 100 })
    fireEvent.mouseUp(window, { clientX: 100 })
    expect(position()).toBe('1:40.0')
    expect(screen.queryByTestId('cue-wave-call-100000')).toBeNull()
  })

  it('moves the playhead to the beat with a click on the overview with a flow chosen and places nothing, so the strip always navigates', async () => {
    setup()
    await maximize()
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 128.3 })
    fireEvent.mouseUp(window, { clientX: 128.3 })
    fireEvent.click(screen.getByTestId('cue-wave'), { clientX: 128.3 })
    expect(screen.queryAllByTestId(/^cue-wave-(hot|call)-/)).toHaveLength(0)
    expect(position()).toBe('2:08.5')
    seek(100000)
    expect(position()).toBe('1:40.0')
  })

  // The rectangle slides by transform, a percentage of its own width, so where it starts on the strip is that times its width.
  const viewStart = () => {
    const view = screen.getByTestId('cue-wave-view')
    const slid = Number(/translateX\((-?[\d.]+)%\)/.exec(view.style.transform)?.[1])
    return (slid * Number.parseFloat(view.style.width)) / 100
  }

  it('shows on the overview the part the zoomed wave shows, and follows the zoom', async () => {
    setup()
    await maximize()
    seek(56000)
    expect(viewStart()).toBeCloseTo(10, 3)
    expect(screen.getByTestId('cue-wave-view').style.width).toBe('8%')
    editor().focus()
    key('+')
    expect(viewStart()).toBeCloseTo(12, 3)
    expect(screen.getByTestId('cue-wave-view').style.width).toBe('4%')
  })

  it('slides the overview rectangle with the playhead by transform, so a frame of playing asks for no layout', async () => {
    setup()
    await maximize()
    seek(56000)
    const view = screen.getByTestId('cue-wave-view')
    const width = view.style.width
    seek(60000)
    expect(view.style.left).toBe('0px')
    expect(view.style.width).toBe(width)
    expect(view.style.transform).toMatch(/^translateX\(/)
  })

  it('zooms with the buttons beside the zoomed wave as with the keys, and goes back to 16 bars with reset', async () => {
    setup()
    await maximize()
    seek(56000)
    fireEvent.click(screen.getByTestId('cue-zoom-in'))
    expect(screen.getByTestId('cue-wave-view').style.width).toBe('4%')
    fireEvent.click(screen.getByTestId('cue-zoom-out'))
    fireEvent.click(screen.getByTestId('cue-zoom-out'))
    expect(screen.getByTestId('cue-wave-view').style.width).toBe('16%')
    fireEvent.click(screen.getByTestId('cue-zoom-reset'))
    expect(screen.getByTestId('cue-wave-view').style.width).toBe('8%')
    expect(screen.getByTestId('cue-zoom-reset')).toBeDisabled()
  })

  it('recolours a placed hot cue from its pad and puts the default colour back', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    fireEvent.click(within(screen.getByTestId('cues-pad-colours')).getByTestId('cue-palette-42'))
    expect(screen.getByTestId('cue-wave-hot-A')).toHaveStyle({ backgroundColor: '#e62828' })
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    fireEvent.click(within(screen.getByTestId('cues-pad-colours')).getByTestId('cue-palette-reset'))
    expect(screen.getByTestId('cue-wave-hot-A')).toHaveStyle({ backgroundColor: '#28e214' })
  })

  it('gives the keys back to the editor after a pad colour, Restablecer or Escape, so Space plays and not the pad', async () => {
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    const colours = () => within(screen.getByTestId('cues-pad-colours'))
    const pickFrom = (id: string) => {
      const button = colours().getByTestId(id)
      button.focus()
      fireEvent.click(button)
    }
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    pickFrom('cue-palette-42')
    expect(document.activeElement).toBe(editor())
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    pickFrom('cue-palette-reset')
    expect(document.activeElement).toBe(editor())
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    colours().getByTestId('cue-palette-42').focus()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(screen.queryByTestId('cues-pad-colours')).toBeNull()
    expect(document.activeElement).toBe(editor())
  })

  it('places a hot cue with a pad, and the pad of a placed cue jumps back to it and selects it', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain('16%')
    seek(200000)
    fireEvent.click(screen.getByTestId('cues-pad-B'))
    expect(screen.getByTestId('cues-pad-B')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    expect(position()).toBe('1:04.0')
    expect(screen.getByTestId('cues-pad-A')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('cues-pad-B')).toHaveAttribute('aria-pressed', 'false')
  })

  it('puts one CALL at the playhead with + CALL, walks the CALLs selecting each and deletes the selected one with ⌫', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-memory'))
    fireEvent.click(screen.getByTestId('cues-memory'))
    expect(screen.getAllByTestId('cue-wave-call-64000')).toHaveLength(1)
    seek(120000)
    fireEvent.click(screen.getByTestId('cues-memory'))
    fireEvent.click(screen.getByTestId('cues-memory-prev'))
    expect(position()).toBe('1:04.0')
    expect(screen.getByTestId('cue-wave-call-64000')).toHaveAttribute('data-selected', 'true')
    fireEvent.click(screen.getByTestId('cues-memory-next'))
    expect(position()).toBe('2:00.0')
    expect(screen.getByTestId('cue-wave-call-120000')).toHaveAttribute('data-selected', 'true')
    editor().focus()
    key('Backspace')
    expect(screen.queryByTestId('cue-wave-call-120000')).toBeNull()
    expect(screen.getByTestId('cue-wave-call-64000')).toBeInTheDocument()
  })

  it('deletes with ⌫ the CALL + CALL just put on the beat when the playhead sat off the grid', async () => {
    setup()
    await maximize()
    seek(64200)
    fireEvent.click(screen.getByTestId('cues-memory'))
    expect(screen.getByTestId('cue-wave-call-64000')).toBeInTheDocument()
    editor().focus()
    key('Backspace')
    expect(screen.queryByTestId('cue-wave-call-64000')).toBeNull()
  })

  it('walks to a CALL from rekordbox off the grid with › and deletes it with ⌫', async () => {
    setup(null, { ...READ, cues: [{ id: 'r', ms: 64230, kind: 0, color: null }] })
    await maximize()
    fireEvent.click(screen.getByTestId('cues-memory-next'))
    expect(position()).toBe('1:04.2')
    editor().focus()
    key('Backspace')
    expect(screen.queryByTestId('cue-wave-call-64230')).toBeNull()
  })

  it('deletes with the ✕ the CALL reached with ›, brings the focus back to the editor and restores it with ⌘Z', async () => {
    setup(null, { ...READ, cues: [{ id: 'r', ms: 64000, kind: 0, color: null }] })
    await maximize()
    seek(0)
    fireEvent.click(screen.getByTestId('cues-memory-next'))
    fireEvent.click(screen.getByTestId('cues-memory-remove'))
    expect(screen.queryByTestId('cue-wave-call-64000')).toBeNull()
    expect(document.activeElement).toBe(editor())
    key('z', { metaKey: true })
    expect(screen.getByTestId('cue-wave-call-64000')).toBeInTheDocument()
  })

  it('deletes with the ✕ the CALL under the playhead when nothing is selected', async () => {
    setup(null, { ...READ, cues: [{ id: 'r', ms: 64000, kind: 0, color: null }] })
    await maximize()
    seek(64000)
    expect(screen.getByTestId('cue-wave-call-64000')).not.toHaveAttribute('data-selected', 'true')
    fireEvent.click(screen.getByTestId('cues-memory-remove'))
    expect(screen.queryByTestId('cue-wave-call-64000')).toBeNull()
  })

  it('greys out the ✕ with no CALL there and leaves a hot cue alone', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    expect(screen.getByTestId('cues-memory-remove')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByTestId('cues-memory-remove'))
    expect(screen.getByTestId('cue-wave-hot-A')).toBeInTheDocument()
  })

  it('changes the jump from its menu and hands it on to be saved', async () => {
    const { onJumpBars } = setup()
    await maximize()
    expect(screen.getByTestId('cues-jump')).toHaveTextContent('16 bars')
    fireEvent.click(screen.getByTestId('cues-jump'))
    fireEvent.click(screen.getByTestId('cues-jump-option-32'))
    expect(onJumpBars).toHaveBeenCalledWith(32)
  })

  it('gives the keys back to the editor after picking a jump size, so the arrows work without a click', async () => {
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-jump'))
    fireEvent.click(screen.getByTestId('cues-jump-option-32'))
    expect(document.activeElement).toBe(editor())
    key('ArrowRight')
    expect(position()).toBe('0:32.0')
  })

  it('gives the keys back to the editor when the jump menu is closed with Escape', async () => {
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-jump'))
    fireEvent.keyDown(screen.getByTestId('cues-jump-listbox'), { key: 'Escape' })
    expect(document.activeElement).toBe(editor())
  })

  it('changes the quantize with one click, hands it on to be saved and gives the keys back to the editor', async () => {
    const { onQuantize } = setup()
    await maximize()
    expect(screen.getByTestId('cues-quantize-bar')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('cues-quantize-beat'))
    expect(onQuantize).toHaveBeenCalledWith('beat')
    expect(document.activeElement).toBe(editor())
  })

  it('shows the quantize set in Settings', async () => {
    setup({ cueQuantize: 'beat' })
    await maximize()
    expect(screen.getByTestId('cues-quantize-beat')).toHaveAttribute('aria-pressed', 'true')
  })

  // Surco measured the beats of this grid but only guessed which one is the 1, so a cue must
  // stay on its beat instead of jumping to a bar line that may be one beat off.
  it('keeps Bar in view but off on a track Surco analysed itself, whatever Settings say', async () => {
    setup({ cueQuantize: 'bar' }, { ...READ, ownAnalysed: true })
    await maximize()
    expect(screen.getByTestId('cues-quantize-beat')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('cues-quantize-bar')).toHaveAttribute('aria-disabled', 'true')
  })

  it('shows the jump set in Settings', async () => {
    setup({ cueJumpBars: 64 })
    await maximize()
    expect(screen.getByTestId('cues-jump')).toHaveTextContent('64 bars')
  })

  it('keeps the playhead when the section is mounted again on maximize or restore', async () => {
    setup()
    await maximize()
    seek(64000)
    cleanup()
    setup()
    await ready()
    expect(position()).toBe('1:04.0')
  })

  it('keeps the key list out of the way until its keyboard button asks for it, so the editor stays compact', async () => {
    setup()
    await maximize()
    expect(screen.queryByTestId('cues-legend')).toBeNull()
    fireEvent.click(screen.getByTestId('cues-keys'))
    expect(screen.getByTestId('cues-legend')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cues-keys'))
    expect(screen.queryByTestId('cues-legend')).toBeNull()
    fireEvent.click(screen.getByTestId('cues-keys'))
    fireEvent.mouseDown(screen.getByTestId('cue-detail'))
    expect(screen.queryByTestId('cues-legend')).toBeNull()
  })

  // Enter is the key that places the flow and accepts the suggestions, and the list left it
  // out with redo and Esc; a key that does something and is not listed is never found.
  it('lists Enter, redo and Esc with the other keys', async () => {
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-keys'))
    const legend = screen.getByTestId('cues-legend')
    expect(legend).toHaveTextContent('place the flow at the playhead, or accept the suggestions')
    expect(legend).toHaveTextContent('redo')
    expect(legend).toHaveTextContent('close the open menu')
  })

  // ⌘ and the glyphs are mac-only: the list and the undo hint must spell the keys a Windows
  // user actually has, with Ctrl first in the redo chord.
  it('spells the key list and the undo hint for the host platform', async () => {
    setup(null, READ, { platform: 'win32' })
    await maximize()
    fireEvent.click(screen.getByTestId('cues-keys'))
    const legend = screen.getByTestId('cues-legend')
    expect(legend).toHaveTextContent('Enter')
    expect(legend).toHaveTextContent('Ctrl+Z')
    expect(legend).toHaveTextContent('Ctrl+Shift+Z')
    expect(legend).not.toHaveTextContent('⌘')
    expect(legend).not.toHaveTextContent('↩')
    expect(hoverTooltip(screen.getByTestId('cues-step-back'))).toMatch(/Ctrl\+Z$/)
  })

  it('writes the key list and the undo hint in Apple order on macOS', async () => {
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-keys'))
    const legend = screen.getByTestId('cues-legend')
    expect(legend).toHaveTextContent('⇧⌘Z')
    expect(legend).toHaveTextContent('↩')
    expect(hoverTooltip(screen.getByTestId('cues-step-back'))).toMatch(/⌘Z$/)
  })

  it('closes the key list on Escape without restoring the full editor and gives the keys back to it', async () => {
    setup()
    await maximize()
    const windowKeys = vi.fn<(e: KeyboardEvent) => void>()
    window.addEventListener('keydown', windowKeys)
    fireEvent.click(screen.getByTestId('cues-keys'))
    fireEvent.keyDown(screen.getByTestId('cues-legend'), { key: 'Escape' })
    window.removeEventListener('keydown', windowKeys)
    expect(screen.queryByTestId('cues-legend')).toBeNull()
    expect(windowKeys).not.toHaveBeenCalled()
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true')
    expect(document.activeElement).toBe(screen.getByTestId('cues-editor'))
  })

  it('closes the cue menu on Escape without restoring the full editor under it', async () => {
    setup()
    await maximize()
    const windowKeys = vi.fn<(e: KeyboardEvent) => void>()
    window.addEventListener('keydown', windowKeys)
    fireEvent.contextMenu(screen.getByTestId('cue-wave'), { clientX: 100 })
    fireEvent.keyDown(screen.getByTestId('cues-menu'), { key: 'Escape' })
    window.removeEventListener('keydown', windowKeys)
    expect(screen.queryByTestId('cues-menu')).toBeNull()
    expect(windowKeys).not.toHaveBeenCalled()
  })
})

const play = vi.fn<() => Promise<void>>()
const pause = vi.fn<() => void>()
const audios: {
  onloadedmetadata: (() => void) | null
  currentTime: number
  removeAttribute: (name: string) => void
}[] = []

function stubSound() {
  play.mockReset().mockResolvedValue(undefined)
  pause.mockReset()
  audios.length = 0
  vi.stubGlobal(
    'Audio',
    class {
      onloadedmetadata: (() => void) | null = null
      onended: (() => void) | null = null
      currentTime = 0
      play = play
      pause = pause
      load = vi.fn<() => void>()
      removeAttribute = vi.fn<(name: string) => void>()
      constructor() {
        audios.push(this)
      }
    },
  )
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
}

const editor = () => screen.getByTestId('cues-editor')
const key = (k: string, mods: Record<string, boolean> = {}) =>
  fireEvent.keyDown(document.activeElement ?? editor(), { key: k, ...mods })

describe('CuesSection maximized keys', () => {
  it('takes the focus when maximized so the keys work at once', async () => {
    setup()
    await maximize()
    expect(document.activeElement).toBe(editor())
  })

  it('adds a hot cue at the playhead from an empty pad and letters it by its place in the track, while a pad whose letter is taken jumps to that cue, with the order on', async () => {
    setup()
    await maximize()
    seek(64000)
    key('2')
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain('16%')
    expect(screen.queryByTestId('cue-wave-hot-B')).toBeNull()
    seek(20000)
    key('1')
    expect(position()).toBe('1:04.0')
    expect(screen.getAllByTestId(/^cue-wave-hot-/)).toHaveLength(1)
    seek(20000)
    key('2')
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain('5%')
    expect(screen.getByTestId('cue-wave-hot-B').style.left).toContain('16%')
    key('2')
    expect(position()).toBe('1:04.0')
  })

  it('says on an empty pad which letter its cue will take, since with the letters in track order a cue placed before C becomes C and not the pad pressed', async () => {
    setup(
      { cueLettersByTime: true },
      {
        ...READ,
        cues: [
          { id: 'a', ms: 16000, kind: 1, color: 1 },
          { id: 'b', ms: 32000, kind: 2, color: 1 },
          { id: 'c', ms: 96000, kind: 3, color: 1 },
        ],
      },
    )
    await maximize()
    seek(64000)
    expect(hoverTooltip(screen.getByTestId('cues-pad-E'))).toBe('Places a cue here · it becomes C')
    seek(128000)
    expect(hoverTooltip(screen.getByTestId('cues-pad-E'))).toBe('Places a cue here · it becomes D')
  })

  // Each empty pad works out its letter by running the whole draft reducer. The answer only
  // changes when the playhead reaches another beat, so the playing preview must not pay for
  // it on every frame.
  it('works out which letter each empty pad would take once per beat while playing, not on every frame', async () => {
    stubSound()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    setup(
      { cueLettersByTime: true },
      {
        ...READ,
        cues: [
          { id: 'a', ms: 16000, kind: 1, color: 1 },
          { id: 'b', ms: 32000, kind: 2, color: 1 },
          { id: 'c', ms: 96000, kind: 3, color: 1 },
        ],
      },
    )
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-play'))
    await act(async () => audios[0].onloadedmetadata?.())
    const landings = () =>
      vi.mocked(reduceDraft).mock.calls.filter(([, action]) => action.type === 'add-hot').length
    const before = landings()
    for (const sec of [64.01, 64.05, 64.1, 64.15, 64.2]) {
      audios[0].currentTime = sec
      await act(async () => frames.shift()?.(0))
    }
    expect(position()).toBe('1:04.2')
    expect(landings() - before).toBe(0)
    expect(hoverTooltip(screen.getByTestId('cues-pad-E'))).toBe('Places a cue here · it becomes C')
  })

  it('keeps the letters the empty pads would take while the pointer moves over the wave', async () => {
    setup(
      { cueLettersByTime: true },
      { ...READ, cues: [{ id: 'a', ms: 16000, kind: 1, color: 1 }] },
    )
    await maximize()
    seek(64000)
    const landings = () =>
      vi.mocked(reduceDraft).mock.calls.filter(([, action]) => action.type === 'add-hot').length
    const before = landings()
    for (const x of [100, 150, 200, 250]) {
      fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: x })
    }
    expect(screen.getAllByTestId(/^cue-detail-ghost-/).length).toBeGreaterThan(0)
    expect(landings() - before).toBe(0)
    expect(hoverTooltip(screen.getByTestId('cues-pad-C'))).toBe('Places a cue here · it becomes B')
  })

  it('leaves the empty pads unexplained when each letter is a fixed pad', async () => {
    setup({ cueLettersByTime: false })
    await maximize()
    expect(hoverTooltip(screen.getByTestId('cues-pad-E'))).toBeNull()
  })

  it('marks a track with the keyboard only', async () => {
    setup({ cueLettersByTime: false })
    await maximize()
    key('ArrowRight')
    expect(position()).toBe('0:32.0')
    key('m')
    expect(screen.getByTestId('cue-wave-call-32000')).toBeInTheDocument()
    key('ArrowRight')
    key('2')
    expect(screen.getByTestId('cue-wave-hot-B').style.left).toContain('16%')
    key('ArrowLeft', { shiftKey: true })
    expect(position()).toBe('1:03.5')
    key('ArrowRight', { shiftKey: true })
    key('ArrowLeft')
    key('2')
    expect(position()).toBe('1:04.0')
    key('Backspace')
    expect(screen.queryByTestId('cue-wave-hot-B')).toBeNull()
    key('z', { metaKey: true })
    expect(screen.getByTestId('cue-wave-hot-B')).toBeInTheDocument()
  })

  it('puts a CALL with M on the bar line by default, where the countdowns and drops of the flow sit', async () => {
    setup()
    await maximize()
    seek(64600)
    editor().focus()
    key('m')
    expect(screen.getByTestId('cue-wave-call-64000')).toBeInTheDocument()
    seek(129400)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain('32.5%')
  })

  it('puts a CALL with M on the beat when the quantize is the beat', async () => {
    setup({ cueQuantize: 'beat' })
    await maximize()
    seek(64600)
    editor().focus()
    key('m')
    expect(screen.getByTestId('cue-wave-call-64500')).toBeInTheDocument()
  })

  it('centres the playhead with C on the nearest bar line by default', async () => {
    setup()
    await maximize()
    seek(65500)
    editor().focus()
    key('c')
    expect(position()).toBe('1:06.0')
  })

  it('centres the playhead with C on the nearest beat when the quantize is the beat', async () => {
    setup({ cueQuantize: 'beat' })
    await maximize()
    seek(65500)
    editor().focus()
    key('c')
    expect(position()).toBe('1:05.5')
  })

  it('jumps the bars set in Settings', async () => {
    setup({ cueJumpBars: 32 })
    await maximize()
    key('ArrowRight')
    expect(position()).toBe('1:04.0')
  })

  it('zooms the detail with + and −', async () => {
    setup()
    await maximize()
    seek(64000)
    editor().focus()
    key('+')
    expect(screen.getAllByTestId('cue-detail-bar')).toHaveLength(9)
    key('-')
    expect(screen.getAllByTestId('cue-detail-bar')).toHaveLength(17)
  })

  it('zooms the zoomed wave with a pinch or ⌘ and the wheel', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.wheel(screen.getByTestId('cue-detail'), { deltaY: -60, ctrlKey: true })
    expect(screen.getAllByTestId('cue-detail-bar')).toHaveLength(9)
    fireEvent.wheel(screen.getByTestId('cue-detail'), { deltaY: 60, metaKey: true })
    expect(screen.getAllByTestId('cue-detail-bar')).toHaveLength(17)
  })

  it('shows the playhead time in the bar over the waves instead of in the top bar', async () => {
    setup()
    await maximize()
    expect(screen.getByTestId('cues-header')).not.toContainElement(
      screen.getByTestId('cues-position'),
    )
    expect(screen.getByTestId('cues-toolbar')).toContainElement(screen.getByTestId('cues-position'))
  })

  it('never acts while a field of the editor has the focus', async () => {
    setup()
    await maximize()
    const flow = screen.getByTestId('cues-flow')
    flow.focus()
    fireEvent.keyDown(flow, { key: 'm' })
    fireEvent.keyDown(flow, { key: 'ArrowRight' })
    expect(screen.queryByTestId('cue-wave-call-0')).toBeNull()
    expect(position()).toBe('0:00.0')
  })

  it('never acts while the flow list is open and an option has the focus', async () => {
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-flow'))
    const option = screen.getByTestId('cues-flow-option-mine')
    option.focus()
    fireEvent.keyDown(option, { key: 'm' })
    fireEvent.keyDown(option, { key: 'ArrowRight' })
    expect(screen.queryByTestId('cue-wave-call-0')).toBeNull()
    expect(position()).toBe('0:00.0')
  })

  it('swallows other single keys so a hidden section never acts under the full editor', async () => {
    setup()
    await maximize()
    expect(fireEvent.keyDown(editor(), { key: 'q' })).toBe(false)
    expect(fireEvent.keyDown(editor(), { key: 'a' })).toBe(false)
    expect(fireEvent.keyDown(editor(), { key: 'Escape' })).toBe(true)
    expect(fireEvent.keyDown(editor(), { key: 'k', metaKey: true })).toBe(true)
  })

  it('keeps today’s keys only while folded', async () => {
    setup()
    await ready()
    expect(fireEvent.keyDown(editor(), { key: 'm' })).toBe(true)
    expect(screen.queryByTestId('cue-wave-call-0')).toBeNull()
  })

  it('Space plays the track from the playhead and never reaches the floating player', async () => {
    stubSound()
    const shared = document.body.appendChild(document.createElement('audio'))
    const pauseShared = vi.fn()
    shared.pause = pauseShared
    setup()
    await maximize()
    seek(64000)
    editor().focus()
    expect(key(' ')).toBe(false)
    await act(async () => {
      audios[0].onloadedmetadata?.()
    })
    expect(audios[0].currentTime).toBe(64)
    expect(play).toHaveBeenCalled()
    expect(pauseShared).toHaveBeenCalled()
    key(' ')
    expect(pause).toHaveBeenCalled()
    shared.remove()
  })

  it('plays a LAME MP3 from the sound rekordbox places under the playhead, not one frame later', async () => {
    stubSound()
    const rekordboxAuditionLead = vi.fn<Api['cues']['auditionLead']>(async () => 26)
    setup(null, READ, { cues: { auditionLead: rekordboxAuditionLead } })
    await maximize()
    await waitFor(() => expect(rekordboxAuditionLead).toHaveBeenCalledWith('103'))
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-play'))
    await act(async () => {
      audios[0].onloadedmetadata?.()
    })
    expect(audios[0].currentTime).toBeCloseTo(63.974, 6)
  })

  it('plays and pauses with the Play button for whoever does not use the keyboard', async () => {
    stubSound()
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-play'))
    expect(audios).toHaveLength(1)
    expect(screen.getByTestId('cues-play')).toHaveAccessibleName('Pause')
    fireEvent.click(screen.getByTestId('cues-play'))
    expect(pause).toHaveBeenCalled()
    expect(screen.getByTestId('cues-play')).toHaveAccessibleName('Play')
  })

  it('lands the playhead on the beat when the overview is clicked, and restarts the audio from that beat while playing', async () => {
    stubSound()
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-play'))
    seek(65300)
    expect(position()).toBe('1:05.5')
    expect(audios[0].currentTime).toBe(65.5)
  })

  it('lets the playhead follow the playing audio freely instead of snapping it to a beat', async () => {
    stubSound()
    const frames: (() => void)[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb))
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-play'))
    await act(async () => {
      audios[0].onloadedmetadata?.()
    })
    audios[0].currentTime = 70.123
    act(() => frames[frames.length - 1]())
    expect(position()).toBe('1:10.1')
  })

  it('plays with Space after a click left the focus on a pad, instead of pressing the pad again', async () => {
    stubSound()
    setup()
    await maximize()
    const pad = screen.getByTestId('cues-pad-A')
    pad.focus()
    fireEvent.click(pad)
    expect(key(' ')).toBe(false)
    expect(audios).toHaveLength(1)
  })

  it('answers the global Space while maximized even with the focus elsewhere', async () => {
    stubSound()
    setup()
    await maximize()
    let handled = false
    act(() => {
      handled = runKeyClaim('play')
    })
    expect(handled).toBe(true)
    expect(audios).toHaveLength(1)
  })

  it('keeps Space and Trim’s keys when Click repair or Trim claim again under the full editor', async () => {
    stubSound()
    setup()
    await maximize()
    const declickPlay = vi.fn<() => void>()
    const trimBack = vi.fn<() => void>()
    const release = claimKeys({ play: declickPlay, 'trim-start-back': trimBack })
    act(() => {
      runKeyClaim('play')
      runKeyClaim('trim-start-back')
    })
    release()
    expect(audios).toHaveLength(1)
    expect(declickPlay).not.toHaveBeenCalled()
    expect(trimBack).not.toHaveBeenCalled()
  })

  it('stops the sound when the section is restored to its place', async () => {
    stubSound()
    setup()
    await maximize()
    key(' ')
    await act(async () => {
      audios[0].onloadedmetadata?.()
    })
    fireEvent.click(screen.getByTestId('section-maximize'))
    expect(pause).toHaveBeenCalled()
  })

  it('stops the sound on restore even when the section stays mounted where it was, and keeps the track loaded for the next Play', async () => {
    stubSound()
    setup()
    await maximize()
    const section = screen.getByTestId('cues-section')
    key(' ')
    await act(async () => {
      audios[0].onloadedmetadata?.()
    })
    pause.mockClear()
    fireEvent.click(screen.getByTestId('section-maximize'))
    expect(screen.getByTestId('cues-section')).toBe(section)
    expect(pause).toHaveBeenCalledTimes(1)
    expect(audios[0].removeAttribute).not.toHaveBeenCalled()
  })

  it('lists the keys with the jump in use', async () => {
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-keys'))
    expect(screen.getByTestId('cues-legend')).toHaveTextContent('jump 16 bars')
    expect(screen.getByTestId('cues-legend')).toHaveTextContent('⌘Z')
  })

  it('places the flow on the bar under a click on the zoomed wave without moving the playhead', async () => {
    setup()
    await maximize()
    seek(128000)
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 300 })
    fireEvent.mouseUp(window, { clientX: 300 })
    expect(screen.getByTestId('cue-wave-call-136000')).toBeInTheDocument()
    expect(position()).toBe('2:08.0')
  })

  it('draws the flow only at the pointer while it hovers the zoomed wave, nothing at rest, and Enter places it at the playhead', async () => {
    setup()
    await maximize()
    seek(128000)
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/)).toHaveLength(0)
    fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: 300 })
    expect(screen.getByTestId('cue-detail-ghost-call-136000')).toBeInTheDocument()
    expect(screen.queryByTestId('cue-wave-ghost-call-136000')).toBeNull()
    expect(screen.getByTestId('cue-wave-cursor')).toBeInTheDocument()
    fireEvent.mouseLeave(screen.getByTestId('cue-detail'))
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/)).toHaveLength(0)
    editor().focus()
    key('Enter')
    expect(screen.getByTestId('cue-wave-call-128000')).toBeInTheDocument()
    expect(screen.getByTestId('cue-wave-hot-C')).toBeInTheDocument()
  })

  it('draws no ghost while the strip is dragged, since the pointer is not where a click would place', async () => {
    setup()
    await maximize()
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 128 })
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/)).toHaveLength(0)
    fireEvent.mouseMove(window, { clientX: 200 })
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/)).toHaveLength(0)
    fireEvent.mouseUp(window, { clientX: 200 })
    expect(screen.queryAllByTestId(/^cue-wave-(hot|call)-/)).toHaveLength(0)
  })

  it('still plays with Space after a plain click on the zoomed wave, with a flow or in Manual', async () => {
    for (const mode of ['mine', 'manual']) {
      stubSound()
      setup({ activeCueFlow: mode })
      await maximize()
      seek(128000)
      fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: 200 })
      fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 200 })
      fireEvent.mouseUp(window, { clientX: 200 })
      fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: 220 })
      expect(key(' ')).toBe(false)
      expect(audios).toHaveLength(1)
      cleanup()
      resetEditorSections()
      resetCueSession()
    }
  })

  it('leaves the zoomed wave to the grab hand in Manual and places nothing with a click', async () => {
    setup({ activeCueFlow: 'manual' })
    await maximize()
    seek(128000)
    expect(screen.getByTestId('cue-detail').style.cursor).toBe('grab')
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 200 })
    fireEvent.mouseUp(window, { clientX: 200 })
    expect(screen.queryByTestId('cue-wave-call-128000')).toBeNull()
  })

  it('gives the keys back to the editor after Manual is picked from the mode list, so M puts a CALL without a click', async () => {
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-flow'))
    fireEvent.click(screen.getByTestId('cues-flow-option-manual'))
    expect(document.activeElement).toBe(editor())
    key('m')
    expect(screen.getByTestId('cue-wave-call-0')).toBeInTheDocument()
  })
})

const LIST_COMMANDS = [
  'next',
  'prev',
  'list-top',
  'list-bottom',
  'list-page-down',
  'list-page-up',
  'remove',
  'process-current',
  'clear-meta',
  'process-all',
  'derive-tags',
]

function app() {
  const ran = vi.fn<(id: string) => void>()
  const commands: Command[] = LIST_COMMANDS.map((id) => ({
    id,
    title: id,
    enabled: true,
    group: 'navigate',
    run: () => ran(id),
  }))
  const trim = {
    'trim-start-back': vi.fn<() => void>(),
    'trim-start-clear': vi.fn<() => void>(),
    'trim-end-clear': vi.fn<() => void>(),
    'trim-end-zoom-out': vi.fn<() => void>(),
  }
  const release = claimKeys(trim)
  const onStepTrack = vi.fn<(dir: -1 | 1) => void>()
  renderHook(() =>
    useKeyboardShortcuts({
      isMac: true,
      overlayOpen: false,
      paletteOpen: false,
      bindings: resolveBindings(),
      getCommands: () => commands,
      onTogglePalette: () => {},
      onEscape: () => {},
      onStepTrack,
    }),
  )
  return { ran, trim, release, onStepTrack }
}

describe('CuesSection maximized over the rest of the editor', () => {
  it('keeps . and , from moving Trim’s end cut hidden under the full editor', async () => {
    const { trim, release } = app()
    setup()
    await maximize()
    expect(key('.')).toBe(false)
    expect(key(',')).toBe(false)
    release()
    expect(trim['trim-end-clear']).not.toHaveBeenCalled()
    expect(trim['trim-end-zoom-out']).not.toHaveBeenCalled()
  })

  it('changes track with ↑ ↓ Home End PageUp PageDown from the full editor, since each track keeps its draft', async () => {
    const { ran, release } = app()
    setup()
    await maximize()
    for (const k of ['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']) key(k)
    release()
    expect(ran.mock.calls.map(([id]) => id)).toEqual([
      'prev',
      'next',
      'list-top',
      'list-bottom',
      'list-page-up',
      'list-page-down',
    ])
  })

  it('keeps the draft and the full editor when ↓ goes to the next track and ↑ comes back', async () => {
    const tracks = ['103', '104']
    installApi({
      cues: {
        trackCues: vi.fn<Api['cues']['trackCues']>(async (contentId) => ({
          ...READ,
          contentId,
        })),
        queued: vi.fn<Api['cues']['queued']>(async () => null),
        waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => null),
      },
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    function Player(): React.JSX.Element {
      const [at, setAt] = useState(0)
      useKeyboardShortcuts({
        isMac: true,
        overlayOpen: false,
        paletteOpen: false,
        bindings: resolveBindings(),
        getCommands: () => [
          { id: 'next', title: 'next', enabled: true, group: 'navigate', run: () => setAt(1) },
          { id: 'prev', title: 'prev', enabled: true, group: 'navigate', run: () => setAt(0) },
        ],
        onTogglePalette: () => {},
        onEscape: () => {},
        onStepTrack: () => {},
      })
      const contentId = tracks[at]
      return (
        <QueryClientProvider client={client}>
          <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine' }}>
            <CuesSection
              cue={{ contentId, path: `/m/${contentId}.wav`, label: contentId }}
              open
              onToggle={vi.fn()}
              track={TRACK}
            />
          </SettingsProvider>
        </QueryClientProvider>
      )
    }
    render(<Player />)
    await maximize()
    key('m')
    expect(screen.getByTestId('cue-wave-call-0')).toBeInTheDocument()
    key('ArrowDown')
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeDisabled())
    expect(screen.queryByTestId('cue-wave-call-0')).toBeNull()
    expect(editor()).toHaveAttribute('data-maximized', 'true')
    key('ArrowUp')
    await waitFor(() => expect(screen.getByTestId('cue-wave-call-0')).toBeInTheDocument())
    expect(editor()).toHaveAttribute('data-maximized', 'true')
    expect(document.activeElement).toBe(editor())
  })

  it('leaves ↓ to the track list while folded, as today', async () => {
    const { ran, release } = app()
    setup()
    await ready()
    editor().focus()
    fireEvent.keyDown(editor(), { key: 'ArrowDown' })
    release()
    expect(ran).toHaveBeenCalledWith('next')
  })

  it('changes track with Ctrl+↑ ↓ but never runs ⌘⌫ ⌘↵ ⌘E on the list hidden under the editor', async () => {
    const { ran, release, onStepTrack } = app()
    setup()
    await maximize()
    key('m')
    key('ArrowDown', { ctrlKey: true })
    key('ArrowUp', { ctrlKey: true })
    expect(key('ArrowLeft', { metaKey: true })).toBe(false)
    expect(key('Backspace', { metaKey: true })).toBe(false)
    expect(key('Enter', { metaKey: true })).toBe(false)
    expect(key('e', { metaKey: true })).toBe(false)
    expect(key('Enter', { metaKey: true, shiftKey: true })).toBe(false)
    expect(key('t', { metaKey: true })).toBe(false)
    release()
    expect(onStepTrack.mock.calls).toEqual([[1], [-1]])
    expect(ran).not.toHaveBeenCalled()
    expect(screen.getByTestId('cue-wave-call-0')).toBeInTheDocument()
  })

  it('changes track but never removes or processes it with the focus outside the full editor', async () => {
    const { ran, release, onStepTrack } = app()
    setup()
    await maximize()
    key('m')
    editor().blur()
    expect(document.activeElement).toBe(document.body)
    for (const k of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageUp', 'PageDown', 'j'])
      fireEvent.keyDown(document.body, { key: k })
    fireEvent.keyDown(document.body, { key: 'ArrowDown', ctrlKey: true })
    fireEvent.keyDown(document.body, { key: 'Backspace', metaKey: true })
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true })
    fireEvent.keyDown(document.body, { key: 'e', metaKey: true })
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true, shiftKey: true })
    fireEvent.keyDown(document.body, { key: 't', metaKey: true })
    release()
    expect(onStepTrack).toHaveBeenCalledWith(1)
    expect(new Set(ran.mock.calls.map(([id]) => id))).toEqual(
      new Set(['next', 'prev', 'list-top', 'list-bottom', 'list-page-up', 'list-page-down']),
    )
    expect(screen.getByTestId('cue-wave-call-0')).toBeInTheDocument()
  })

  it('leaves Ctrl+↓ and ⌘⌫ to the track list while folded, as today', async () => {
    const { ran, release, onStepTrack } = app()
    setup()
    await ready()
    fireEvent.keyDown(document.body, { key: 'ArrowDown', ctrlKey: true })
    fireEvent.keyDown(document.body, { key: 'ArrowDown' })
    fireEvent.keyDown(document.body, { key: 'Backspace', metaKey: true })
    release()
    expect(onStepTrack).toHaveBeenCalledWith(1)
    expect(ran).toHaveBeenCalledWith('next')
    expect(ran).toHaveBeenCalledWith('remove')
  })

  it('keeps Trim’s keys from a hidden cut even with the focus outside the full editor', async () => {
    const { trim, release } = app()
    setup()
    await maximize()
    editor().blur()
    expect(document.activeElement).toBe(document.body)
    fireEvent.keyDown(document.body, { key: 'q' })
    fireEvent.keyDown(document.body, { key: 'z' })
    fireEvent.keyDown(document.body, { key: '.' })
    fireEvent.keyDown(document.body, { key: ',' })
    release()
    for (const handler of Object.values(trim)) expect(handler).not.toHaveBeenCalled()
  })
  it('shows a small ✕ on a set pad only while the pointer is over it, and it deletes that hot cue without selecting or playing the pad', async () => {
    setup({ cueLettersByTime: false })
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    seek(120000)
    fireEvent.click(screen.getByTestId('cues-pad-B'))
    expect(screen.queryByTestId('cues-pad-A-delete')).toBeNull()
    expect(screen.queryByTestId('cues-pad-C-delete')).toBeNull()
    fireEvent.mouseEnter(screen.getByTestId('cues-pad-A'))
    expect(screen.getByTestId('cues-pad-A-delete')).toHaveAccessibleName('Delete hot cue A')
    expect(screen.queryByTestId('cues-pad-B-delete')).toBeNull()
    fireEvent.click(screen.getByTestId('cues-pad-A-delete'))
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
    expect(screen.getByTestId('cue-wave-hot-B')).toBeInTheDocument()
    expect(position()).toBe('2:00.0')
    fireEvent.mouseLeave(screen.getByTestId('cues-pad-B'))
  })

  it('removes the CALL behind a hot cue with its ✕ as ⌫ does', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-memory'))
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.mouseEnter(screen.getByTestId('cues-pad-A'))
    fireEvent.click(screen.getByTestId('cues-pad-A-delete'))
    expect(screen.queryByTestId('cue-wave-call-64000')).toBeNull()
  })

  it('shows no ✕ on the pad of a loop', async () => {
    setup(null, {
      ...READ,
      cues: [{ id: 'l', ms: 64000, kind: 1, color: 42, loop: true }],
    })
    await maximize()
    fireEvent.mouseEnter(screen.getByTestId('cues-pad-A'))
    expect(screen.queryByTestId('cues-pad-A-delete')).toBeNull()
  })

  it('deletes the focused pad with ⌫ or Supr and not the selected cue', async () => {
    setup({ cueLettersByTime: false })
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    seek(120000)
    fireEvent.click(screen.getByTestId('cues-pad-B'))
    screen.getByTestId('cues-pad-A').focus()
    fireEvent.keyDown(screen.getByTestId('cues-pad-A'), { key: 'Delete' })
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
    expect(screen.getByTestId('cue-wave-hot-B')).toBeInTheDocument()
    screen.getByTestId('cues-pad-B').focus()
    fireEvent.keyDown(screen.getByTestId('cues-pad-B'), { key: 'Backspace' })
    expect(screen.queryByTestId('cue-wave-hot-B')).toBeNull()
  })

  it('deletes only the right-clicked mark of the zoomed wave from its menu, with no ✕ over the wave', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    seek(120000)
    fireEvent.click(screen.getByTestId('cues-memory'))
    fireEvent.mouseEnter(screen.getByTestId('cue-detail-call-120000'))
    expect(screen.queryByTestId('cue-detail-delete')).toBeNull()
    fireEvent.contextMenu(screen.getByTestId('cue-detail-call-120000'), {
      clientX: 200,
      clientY: 5,
    })
    fireEvent.click(screen.getByTestId('cues-menu-delete'))
    expect(screen.queryByTestId('cue-wave-call-120000')).toBeNull()
    expect(screen.getByTestId('cue-wave-hot-A')).toBeInTheDocument()
  })

  it('deletes a hot cue from its right-click menu without starting a drag, and returns the focus', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.mouseDown(screen.getByTestId('cue-wave-hot-A'), { button: 2, clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 200 })
    fireEvent.mouseUp(window)
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain('16%')
    expect(screen.queryByTestId('cues-menu-add-hot')).toBeNull()
    fireEvent.click(screen.getByTestId('cues-menu-delete'))
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
    expect(screen.queryByTestId('cues-menu')).toBeNull()
    expect(document.activeElement).toBe(editor())
  })

  it('deletes the CALL under a hot cue from the menu and keeps the hot cue', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-memory'))
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    fireEvent.click(screen.getByTestId('cues-menu-delete-call'))
    expect(screen.queryByTestId('cue-wave-call-64000')).toBeNull()
    expect(screen.getByTestId('cue-wave-hot-A')).toBeInTheDocument()
  })

  it('offers no CALL deletion when no CALL sits under the hot cue', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    expect(screen.queryByTestId('cues-menu-delete-call')).toBeNull()
  })

  it('recolours a hot cue from the menu', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    fireEvent.click(screen.getByTestId('cues-menu-colour'))
    fireEvent.click(within(screen.getByTestId('cues-menu')).getByTestId('cue-palette-42'))
    expect(screen.getByTestId('cue-wave-hot-A')).toHaveStyle({ backgroundColor: '#e62828' })
    expect(screen.queryByTestId('cues-menu')).toBeNull()
  })

  it('offers only Borrar on a CALL', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-memory'))
    fireEvent.contextMenu(screen.getByTestId('cue-wave-call-64000'), { clientX: 100, clientY: 5 })
    expect(screen.queryByTestId('cues-menu-colour')).toBeNull()
    fireEvent.click(screen.getByTestId('cues-menu-delete'))
    expect(screen.queryByTestId('cue-wave-call-64000')).toBeNull()
  })

  it('opens the mark menu from the zoomed wave too', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.contextMenu(screen.getByTestId('cue-detail-hot-A'), { clientX: 200, clientY: 5 })
    fireEvent.click(screen.getByTestId('cues-menu-delete'))
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
  })

  it('puts a hot cue on the beat nearest the right-click on the zoomed wave, so a cue goes in without leaving the wave for the pads', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.contextMenu(screen.getByTestId('cue-detail'), { clientX: 203, clientY: 40 })
    expect(screen.queryByTestId('cues-menu-delete')).toBeNull()
    fireEvent.click(screen.getByTestId('cues-menu-add-hot'))
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain('16%')
    expect(screen.queryByTestId('cues-menu')).toBeNull()
  })

  it('puts a CALL on the beat nearest the right-click on the zoomed wave', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.contextMenu(screen.getByTestId('cue-detail'), { clientX: 203, clientY: 40 })
    fireEvent.click(screen.getByTestId('cues-menu-add-call'))
    expect(screen.getByTestId('cue-wave-call-64000')).toBeInTheDocument()
  })

  it('keeps the preview on the right-clicked point while its menu is open, so moving to the options does not lose where they apply', async () => {
    setup()
    await maximize()
    seek(128000)
    fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: 300 })
    fireEvent.contextMenu(screen.getByTestId('cue-detail'), { clientX: 300, clientY: 40 })
    fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: 100 })
    fireEvent.mouseLeave(screen.getByTestId('cue-detail'))
    expect(screen.getByTestId('cue-detail-ghost-call-136000')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByTestId('cues-menu'), { key: 'Escape' })
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/)).toHaveLength(0)
  })

  it('marks the right-clicked point on both waves while its menu is open in manual mode, where no flow preview shows it', async () => {
    setup({ activeCueFlow: 'manual' })
    await maximize()
    seek(64000)
    expect(screen.queryByTestId('cue-detail-cursor')).toBeNull()
    fireEvent.contextMenu(screen.getByTestId('cue-detail'), { clientX: 300, clientY: 40 })
    fireEvent.mouseLeave(screen.getByTestId('cue-detail'))
    expect(screen.getByTestId('cue-detail-cursor').style.left).toBe('75%')
    expect(screen.getByTestId('cue-wave-cursor').style.left).toContain('18%')
    fireEvent.keyDown(screen.getByTestId('cues-menu'), { key: 'Escape' })
    expect(screen.queryByTestId('cue-detail-cursor')).toBeNull()
    expect(screen.queryByTestId('cue-wave-cursor')).toBeNull()
  })

  it('opens the cue menu, not the add menu, when the right-click on the zoomed wave lands on a cue', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.contextMenu(screen.getByTestId('cue-detail-hot-A'), { clientX: 200, clientY: 5 })
    expect(screen.getByTestId('cues-menu-delete')).toBeInTheDocument()
    expect(screen.queryByTestId('cues-menu-add-hot')).toBeNull()
  })

  it('turns a hot cue into a CALL in place from its menu, so changing kind needs no delete and re-add', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    fireEvent.click(screen.getByTestId('cues-menu-to-call'))
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
    expect(screen.getByTestId('cue-wave-call-64000')).toBeInTheDocument()
    expect(screen.queryByTestId('cues-menu')).toBeNull()
  })

  it('turns a CALL into a hot cue in place from its menu', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-memory'))
    fireEvent.contextMenu(screen.getByTestId('cue-wave-call-64000'), { clientX: 100, clientY: 5 })
    fireEvent.click(screen.getByTestId('cues-menu-to-hot'))
    expect(screen.queryByTestId('cue-wave-call-64000')).toBeNull()
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain('16%')
  })

  it('undoes a conversion in one step, since it is one edit to the DJ', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-memory'))
    fireEvent.contextMenu(screen.getByTestId('cue-wave-call-64000'), { clientX: 100, clientY: 5 })
    fireEvent.click(screen.getByTestId('cues-menu-to-hot'))
    editor().focus()
    key('z', { metaKey: true })
    expect(screen.getByTestId('cue-wave-call-64000')).toBeInTheDocument()
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
  })

  it('cannot turn a CALL into a hot cue once the 8 letters are taken, so the CALL is never lost', async () => {
    setup(null, {
      ...READ,
      cues: [
        ...[1, 2, 3, 5, 6, 7, 8, 9].map((kind, i) => ({
          id: `h${kind}`,
          ms: 8000 * (i + 1),
          kind,
          color: 1,
        })),
        { id: 'c1', ms: 120000, kind: 0, color: null },
      ],
    })
    await maximize()
    seek(120000)
    fireEvent.contextMenu(screen.getByTestId('cue-wave-call-120000'), { clientX: 100, clientY: 5 })
    expect(screen.getByTestId('cues-menu-to-hot')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByTestId('cues-menu-to-hot'))
    expect(screen.getByTestId('cue-wave-call-120000')).toBeInTheDocument()
  })

  // rekordbox shows only the first 10 CALLs of a track and hides the rest. The twin under each
  // hot cue counts though the editor draws it behind the letter, so the DJ cannot see the count.
  describe("rekordbox's ten CALLs", () => {
    const withCalls = (hot: number, loose: number): TrackCues => ({
      ...READ,
      cues: [
        ...[1, 2, 3, 5, 6, 7, 8, 9].slice(0, hot).flatMap((kind, i) => [
          { id: `h${kind}`, ms: 8000 * (i + 1), kind, color: 1 },
          { id: `t${kind}`, ms: 8000 * (i + 1), kind: 0, color: null },
        ]),
        ...Array.from({ length: loose }, (_, i) => ({
          id: `c${i}`,
          ms: 200000 + i * 8000,
          kind: 0,
          color: null,
        })),
      ],
    })
    const callsShown = () => screen.queryAllByTestId(/^cue-wave-call-/).length

    it('greys out + CALL and the menu CALL once the twins and the loose CALLs make ten', async () => {
      setup(null, withCalls(6, 4))
      await maximize()
      seek(120000)
      expect(screen.getByTestId('cues-memory')).toHaveAttribute('aria-disabled', 'true')
      fireEvent.contextMenu(screen.getByTestId('cue-wave'), { clientX: 120, clientY: 30 })
      expect(screen.getByTestId('cues-menu-add-call')).toHaveAttribute('aria-disabled', 'true')
    })

    it('adds no 11th CALL from + CALL, the menu or M', async () => {
      setup(null, withCalls(6, 4))
      await maximize()
      const before = callsShown()
      seek(120000)
      fireEvent.click(screen.getByTestId('cues-memory'))
      editor().focus()
      key('m')
      fireEvent.contextMenu(screen.getByTestId('cue-wave'), { clientX: 120, clientY: 30 })
      fireEvent.click(screen.getByTestId('cues-menu-add-call'))
      expect(callsShown()).toBe(before)
      expect(screen.queryByTestId('cue-wave-call-120000')).toBeNull()
    })

    it('cannot turn a hot cue without a twin into a CALL at ten, so the hot cue is never lost', async () => {
      setup(null, {
        ...READ,
        cues: [
          { id: 'h', ms: 120000, kind: 1, color: 1 },
          ...Array.from({ length: 10 }, (_, i) => ({
            id: `c${i}`,
            ms: 200000 + i * 8000,
            kind: 0,
            color: null,
          })),
        ],
      })
      await maximize()
      fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
      expect(screen.getByTestId('cues-menu-to-call')).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(screen.getByTestId('cues-menu-to-call'))
      expect(screen.getByTestId('cue-wave-hot-A')).toBeInTheDocument()
    })

    // The drop's own CALL is what keeps the drop, so with no room for it the flow is not
    // placed at all rather than leaving a countdown that points at a forgotten break.
    it('greys out placing the flow at ten and places nothing from the menu or Enter', async () => {
      setup(null, withCalls(0, 10))
      await maximize()
      seek(120000)
      fireEvent.contextMenu(screen.getByTestId('cue-wave'), { clientX: 120, clientY: 30 })
      expect(screen.getByTestId('cues-menu-mark-drop')).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(screen.getByTestId('cues-menu-mark-drop'))
      editor().focus()
      key('Enter')
      expect(screen.queryAllByTestId(/^cue-wave-hot-/)).toHaveLength(0)
      expect(callsShown()).toBe(10)
    })

    it('still adds the 10th CALL', async () => {
      setup(null, withCalls(6, 3))
      await maximize()
      seek(120000)
      expect(screen.getByTestId('cues-memory')).not.toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(screen.getByTestId('cues-memory'))
      expect(screen.getByTestId('cue-wave-call-120000')).toBeInTheDocument()
    })
  })

  it('cannot convert a hot cue sitting on its CALL, since the two would collapse into one', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-memory'))
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    expect(screen.getByTestId('cues-menu-to-call')).toHaveAttribute('aria-disabled', 'true')
  })

  it('takes an off-grid cue to its beat from its menu, the one cue and not the rest', async () => {
    setup(null, {
      ...READ,
      cues: [
        { id: 'h1', ms: 31986, kind: 1, color: 42 },
        { id: 'c1', ms: 48014, kind: 0, color: null },
      ],
    })
    await maximize()
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    fireEvent.click(screen.getByTestId('cues-menu-snap'))
    expect(screen.getByTestId('cue-wave-hot-A')).toHaveAttribute('data-off-grid', 'false')
    expect(screen.getByTestId('cue-wave-call-48014')).toHaveAttribute('data-off-grid', 'true')
  })

  it('offers no snap for a cue already on its beat', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    expect(screen.queryByTestId('cues-menu-snap')).toBeNull()
  })

  it('swaps two hot cues letters from the menu when each letter is a fixed pad', async () => {
    setup(
      { cueLettersByTime: false },
      {
        ...READ,
        cues: [
          { id: 'a', ms: 64000, kind: 1, color: 1 },
          { id: 'b', ms: 120000, kind: 2, color: 1 },
        ],
      },
    )
    await maximize()
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    expect(screen.getByTestId('cues-menu-letter-A')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('cues-menu-letter-B'))
    expect(screen.getByTestId('cue-wave-hot-B').style.left).toContain('16%')
    expect(screen.getByTestId('cue-wave-hot-A').style.left).toContain('30%')
    expect(screen.queryByTestId('cues-menu')).toBeNull()
  })

  it('offers no letters in the menu while the letters follow the track order, since a swap would not last', async () => {
    setup({ cueLettersByTime: true })
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    expect(screen.queryByTestId('cues-menu-letter-B')).toBeNull()
  })

  it('cannot take the letter of a loop from the menu', async () => {
    setup(
      { cueLettersByTime: false },
      {
        ...READ,
        cues: [
          { id: 'a', ms: 64000, kind: 1, color: 1 },
          { id: 'l', ms: 120000, kind: 2, color: 1, loop: true },
        ],
      },
    )
    await maximize()
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    expect(screen.getByTestId('cues-menu-letter-B')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('cues-menu-letter-C')).not.toHaveAttribute('aria-disabled')
  })

  it('closes the mark menu with Escape without restoring the maximized section', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    fireEvent.keyDown(screen.getByTestId('cues-menu'), { key: 'Escape' })
    expect(screen.queryByTestId('cues-menu')).toBeNull()
    expect(editor()).toHaveAttribute('data-maximized', 'true')
    expect(document.activeElement).toBe(editor())
  })

  it('deletes the selected cue with the Delete key as with Backspace', async () => {
    setup()
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    editor().focus()
    key('Delete')
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
  })
})

describe('CuesSection maximized placing', () => {
  it('places with a click on the zoomed wave but never with the strip, offers no Marcar aquí button and still marks at the playhead with Enter', async () => {
    setup()
    await maximize()
    seek(128000)
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 100 })
    fireEvent.mouseUp(window, { clientX: 100 })
    expect(screen.queryAllByTestId(/^cue-wave-(hot|call)-/)).toHaveLength(0)
    expect(screen.queryByTestId('cues-mark-here')).toBeNull()
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 200 })
    fireEvent.mouseUp(window, { clientX: 200 })
    expect(screen.getByTestId('cue-wave-call-100000')).toBeInTheDocument()
    seek(160000)
    editor().focus()
    key('Enter')
    expect(screen.getByTestId('cue-wave-call-160000')).toBeInTheDocument()
  })
})

describe('CuesSection maximized undo', () => {
  it('offers the same undo button in the header, past the room of Descartar before Guardar en rekordbox, undoing one step', async () => {
    setup()
    await maximize()
    const undo = screen.getByTestId('cues-step-back')
    expect(screen.getByTestId('cues-actions')).toContainElement(undo)
    // Only the room Discard will take stands between them.
    expect(undo.nextElementSibling).toBeEmptyDOMElement()
    expect(undo.nextElementSibling?.nextElementSibling).toContainElement(
      screen.getByTestId('cues-save'),
    )
    expect(hoverTooltip(undo)).toEqual('Undo⌘Z')
    expect(undo).toBeDisabled()
    seek(128000)
    editor().focus()
    key('Enter')
    expect(screen.getByTestId('cue-wave-call-128000')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cues-step-back'))
    expect(screen.queryByTestId('cue-wave-call-128000')).toBeNull()
    editor().focus()
    key('z', { metaKey: true, shiftKey: true })
    expect(screen.getByTestId('cue-wave-call-128000')).toBeInTheDocument()
  })

  it('fills Save to rekordbox once there is something to save, so the edits are not left unsaved by a button that looks off', async () => {
    setup()
    await maximize()
    const save = screen.getByTestId('cues-save')
    expect(save).toHaveAttribute('data-filled', 'false')
    seek(128000)
    editor().focus()
    key('Enter')
    expect(save).toBeEnabled()
    expect(save).toHaveAttribute('data-filled', 'true')
  })

  // Full screen speaks the mix decks' flat language: a control is a word, and the hover and the
  // press say it is a button. A box around Save and a fill behind Auto mark were the last boxes
  // in a header of bare controls. Save still says whether there is anything to save, by its
  // colour: faint with nothing, the accent once there is, as a deck's Cue is.
  it('draws Save and Auto mark as words with no box or fill, Save in the accent once there is something to save', async () => {
    setup()
    await maximize()
    const boxed = /(^|\s)(bg-|border)/
    const save = screen.getByTestId('cues-save')
    const more = screen.getByTestId('cues-save-more')
    for (const el of [save, more, screen.getByTestId('cues-auto-mark')])
      expect(el.className).not.toMatch(boxed)
    // With no box left, a faint Save beside its live arrow read as one enabled word: it dims
    // as every disabled control does, so the arrow alone reads as the part that answers.
    expect(save).toBeDisabled()
    expect(save).toHaveClass('text-fg-dim', 'opacity-40')
    expect(screen.getByTestId('cues-auto-mark')).toHaveClass('text-[var(--color-accent)]')
    seek(128000)
    editor().focus()
    key('Enter')
    for (const el of [save, more]) {
      expect(el.className).not.toMatch(boxed)
      expect(el).toHaveClass('text-[var(--color-accent)]', 'hover:bg-[var(--color-hover)]')
    }
  })
})

describe('CuesSection maximized point corrections', () => {
  const placeAtPlayhead = () => {
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 200 })
    fireEvent.mouseUp(window, { clientX: 200 })
  }
  const marks = () =>
    screen
      .queryAllByTestId(/^cue-wave-(hot|call)-/)
      .map((el) => `${el.dataset.testid} ${el.style.left}`)
      .sort()

  it('moves the point by dragging its CALL on the zoomed wave and redraws its flow there, undone in one step', async () => {
    setup()
    await maximize()
    seek(136000)
    placeAtPlayhead()
    const clean = marks()
    key('z', { metaKey: true })
    seek(128000)
    placeAtPlayhead()
    const before = marks()
    const call = screen.getByTestId('cue-detail-call-128000')
    fireEvent.mouseDown(call, { button: 0, clientX: 200 })
    fireEvent.mouseMove(window, { clientX: 300 })
    fireEvent.mouseUp(window, { clientX: 300 })
    expect(marks()).toEqual(clean)
    expect(position()).toBe('2:08.0')
    key('z', { metaKey: true })
    expect(marks()).toEqual(before)
  })

  it('counts to the point and lets only the point be dragged, not the countdown CALLs its flow generated', async () => {
    const calls: CueFlow = {
      id: 'calls16',
      name: 'CALLs',
      markPoint: true,
      rules: [
        {
          from: 'drop',
          direction: 'back',
          bars: 16,
          repeat: 2,
          when: 'always',
          place: 'call',
          color: { fixed: 1 },
        },
      ],
    }
    setup({ cueFlows: [...KEPT, calls], activeCueFlow: 'calls16' })
    await maximize()
    seek(128000)
    placeAtPlayhead()
    seek(80000)
    expect(screen.getByTestId('cue-detail-to-call')).toHaveTextContent(/^24 to CALL$/)
    expect(screen.getByTestId('cue-detail-call-96000').style.cursor).not.toBe('ew-resize')
    seek(120000)
    expect(screen.getByTestId('cue-detail-call-128000').style.cursor).toBe('ew-resize')
  })

  // Read as "where am I, how far to the CALL": the clock first, then the bars to the CALL that
  // count from it, in the folded editor's short words.
  it('puts the bars to the CALL, in short, after the time', async () => {
    const calls: CueFlow = {
      id: 'calls16',
      name: 'CALLs',
      markPoint: true,
      rules: [
        {
          from: 'drop',
          direction: 'back',
          bars: 16,
          repeat: 2,
          when: 'always',
          place: 'call',
          color: { fixed: 1 },
        },
      ],
    }
    setup({ cueFlows: [...KEPT, calls], activeCueFlow: 'calls16' })
    await maximize()
    seek(128000)
    placeAtPlayhead()
    seek(80000)
    expect(screen.getByTestId('cue-detail-to-call')).toHaveTextContent(/^24 to CALL$/)
    expect(
      screen
        .getByTestId('cues-position')
        .compareDocumentPosition(screen.getByTestId('cue-to-call-slot')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('keeps the countdown slot as wide as three digits of bars so what follows it never shifts while playing', async () => {
    const calls: CueFlow = {
      id: 'calls16',
      name: 'CALLs',
      markPoint: true,
      rules: [
        {
          from: 'drop',
          direction: 'back',
          bars: 16,
          repeat: 2,
          when: 'always',
          place: 'call',
          color: { fixed: 1 },
        },
      ],
    }
    setup({ cueFlows: [...KEPT, calls], activeCueFlow: 'calls16' })
    await maximize()
    seek(128000)
    placeAtPlayhead()
    seek(80000)
    const slot = screen.getByTestId('cue-to-call-slot')
    expect(slot).toContainElement(screen.getByTestId('cue-detail-to-call'))
    expect(screen.getByTestId('cue-to-call-sizer')).toHaveTextContent(/^888 to CALL$/)
    expect(slot.style.textAlign).toBe('left')
    expect(slot.style.fontVariantNumeric).toBe('tabular-nums')
    seek(140000)
    expect(screen.queryByTestId('cue-detail-to-call')).not.toBeInTheDocument()
    expect(screen.getByTestId('cue-to-call-sizer')).toHaveTextContent(/^888 to CALL$/)
  })

  it('moves a hot cue with its CALL by dragging it on the zoomed wave, on the Quantize grid, undone in one step', async () => {
    setup()
    await maximize()
    seek(128000)
    placeAtPlayhead()
    const placed = marks()
    seek(96000)
    fireEvent.mouseDown(screen.getByTestId('cue-detail-hot-C'), { button: 0, clientX: 200 })
    fireEvent.mouseMove(window, { clientX: 252 })
    fireEvent.mouseUp(window, { clientX: 252 })
    expect(screen.getByTestId('cue-wave-hot-C').style.left).toContain('25%')
    expect(screen.getByTestId('cue-wave-call-100000')).toBeInTheDocument()
    expect(screen.queryByTestId('cue-wave-call-96000')).toBeNull()
    expect(screen.getByTestId('cue-wave-call-128000')).toBeInTheDocument()
    expect(position()).toBe('1:36.0')
    key('z', { metaKey: true })
    expect(marks()).toEqual(placed)
  })

  it('hides the flow ghost while a point’s CALL is dragged and brings it back after', async () => {
    setup()
    await maximize()
    seek(128000)
    placeAtPlayhead()
    seek(120000)
    fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: 100 })
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/).length).toBeGreaterThan(0)
    fireEvent.mouseDown(screen.getByTestId('cue-detail-call-128000'), { button: 0, clientX: 300 })
    fireEvent.mouseMove(window, { clientX: 350 })
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/)).toHaveLength(0)
    fireEvent.mouseUp(window, { clientX: 350 })
    fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: 100 })
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/).length).toBeGreaterThan(0)
  })

  it('moves only the playhead when a drag on the strip starts on a mark, since the strip only navigates', async () => {
    setup()
    await maximize()
    seek(128000)
    placeAtPlayhead()
    const placed = marks()
    fireEvent.mouseDown(screen.getByTestId('cue-wave-call-128000'), { button: 0, clientX: 128 })
    fireEvent.mouseMove(window, { clientX: 200 })
    fireEvent.mouseUp(window, { clientX: 200 })
    expect(marks()).toEqual(placed)
    expect(position()).toBe('3:20.0')
  })

  it('takes the point’s flow away with its CALL from ⌫ and from the menu, leaving nothing behind', async () => {
    setup()
    await maximize()
    seek(128000)
    const remove = [
      () => {
        fireEvent.click(screen.getByTestId('cue-wave-call-128000'))
        editor().focus()
        key('Backspace')
      },
      () => {
        fireEvent.contextMenu(screen.getByTestId('cue-detail-call-128000'))
        fireEvent.click(screen.getByTestId('cues-menu-delete'))
      },
    ]
    for (const run of remove) {
      placeAtPlayhead()
      expect(marks().length).toBeGreaterThan(1)
      run()
      expect(marks()).toEqual([])
    }
  })
})

describe("CuesSection maximized on Surco's grid", () => {
  const SURCO: SurcoGrid = {
    bpm: 140,
    grid: Array.from({ length: 800 }, (_, i) => ({ ms: 37 + i * 500, beat: 0 })),
    words: Uint16Array.from({ length: 60000 }, () => 31 << 2),
  }
  const onSurcoGrid = (settings: Partial<Settings> | null = null) =>
    setup(
      settings,
      { ...READ, analysed: false, grid: [] },
      { cues: { surcoGrid: vi.fn<Api['cues']['surcoGrid']>(async () => SURCO) } },
    )

  // Whether a track gets phrases or grid figures is only known once they arrive, if ever;
  // rows that came and went with them moved the wave. Every track holds both.
  it('holds the phrase and grid rows on a track that has neither, so the wave stands where it does on any other', async () => {
    onSurcoGrid()
    await maximize()
    expect(screen.getByTestId('cue-phrases-row').style.height).toBe('20px')
    expect(screen.getByTestId('cues-grid-row').style.height).toBe('20px')
    expect(screen.queryByTestId('cue-phrases')).toBeNull()
    expect(screen.queryByTestId('cues-grid-windows')).toBeNull()
  })

  it('keeps Bar in view but off, since only rekordbox can tell where a bar starts', async () => {
    onSurcoGrid({ cueQuantize: 'bar' })
    await maximize()
    expect(screen.getByTestId('cues-quantize-beat')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('cues-quantize-bar')).toHaveAttribute('aria-disabled', 'true')
  })

  it("proposes drops on the beats of Surco's grid from what Surco hears, so Auto mark works before rekordbox analyses the track", async () => {
    const beatAt = (i: number) => 37 + i * 500
    const words = Uint16Array.from({ length: 60000 }, (_, k) => k % 8)
    dropProposals.mockReturnValueOnce([{ ms: beatAt(130) + 120, sure: true, quietBars: 8 }])
    setup(
      null,
      {
        ...READ,
        analysed: false,
        grid: [],
        cues: [{ id: 'c1', ms: 1000, kind: 0, color: null }],
      },
      { cues: { surcoGrid: vi.fn<Api['cues']['surcoGrid']>(async () => ({ ...SURCO, words })) } },
    )
    await maximize()
    expect(screen.getByTestId('cues-auto-mark')).toBeEnabled()
    expect(screen.getByTestId('cues-auto-mark')).not.toHaveAttribute('title')
    fireEvent.click(screen.getByTestId('cues-auto-mark'))
    expect(await screen.findByTestId(`cue-wave-call-${beatAt(130)}`)).toBeInTheDocument()
    const [input] = dropProposals.mock.lastCall ?? []
    expect(input?.grid.map((b) => b.ms)).toEqual(SURCO.grid.map((b) => b.ms))
    expect(input?.words).toEqual(words)
  })

  // A dash read as an unknown tempo, yet Surco measured it: the field shows that tempo, off
  // like every other grid control, since only rekordbox's grid can be adjusted.
  it("shows the tempo Surco measured in the grid's BPM field, off", async () => {
    onSurcoGrid()
    await maximize()
    expect(screen.getByTestId('cues-grid-bpm')).toHaveTextContent(/^140.00$/)
    expect(screen.getByTestId('cues-grid-bpm')).toBeDisabled()
  })

  // The header already lists the tempo: the tag says only whose grid it is, and the tempo
  // listed is the one Surco measured, so the header names one BPM instead of two.
  it("names Surco's grid in the editor header with the tempo it measured, said once", async () => {
    onSurcoGrid()
    await maximize()
    const header = screen.getByTestId('cues-header')
    expect(within(header).getByTestId('cues-provisional')).toHaveTextContent(/^Surco grid$/)
    expect(within(header).getByTestId('cues-bpm')).toHaveTextContent(/^140.00 BPM$/)
    expect(header.textContent?.match(/BPM/g)).toHaveLength(1)
  })
})

describe('CuesSection maximized grid', () => {
  const bars = () => screen.getAllByTestId('cue-detail-bar').map((b) => Number(b.dataset.ms))
  const fitAt = (firstMs: number, bpm = 120) =>
    vi.fn<Api['cues']['gridFit']>(async () => ({ bpm, firstMs }))
  const MARKED: TrackCues = { ...READ, cues: [{ id: 'c1', ms: 32000, kind: 1, color: 0 }] }
  const DROPS = [128000, 256000]
  const toggle = () => screen.getByTestId('cues-auto-grid')
  const placed = () =>
    screen
      .queryAllByTestId(/^cue-wave-call-/)
      .map((el) => Number(el.dataset.testid?.replace('cue-wave-call-', '')))
      .sort((a, b) => a - b)
  // Suggestions arrive on their own when the track opens without cues, and a kick at 121 BPM
  // keeps a 120 BPM grid off the kicks wherever a hand move puts it, so the toggle stays.
  const suggested = async (
    settings: Partial<Settings> | null = null,
    fit = fitAt(46, 121),
    drops = DROPS,
  ) => {
    // A track opened with suggestions kept for it gets none on its own: queued anyway, they
    // would be what the next detection in another test finds.
    if (autoMarkOf('103') === undefined)
      dropProposals.mockReturnValueOnce(drops.map((ms) => ({ ms, sure: true, quietBars: 8 })))
    const words = new Uint16Array(3000).fill((7 << 13) | (20 << 2))
    // A save the program took reads back with its cues: the editor looks there for whether the
    // accepted suggestions entered.
    let written: TrackCues['cues'] | null = null
    const save = vi.fn<Api['cues']['save']>(async ([req]) => {
      written = req.wanted.map(({ id, ms, kind, color }, at) => ({
        id: id ?? `w${at}`,
        ms,
        kind,
        color,
      }))
      return { skipped: [] }
    })
    const view = setup(settings, READ, {
      cues: {
        trackCues: vi.fn<Api['cues']['trackCues']>(async () => ({
          ...READ,
          cues: written ?? READ.cues,
        })),
        gridFit: fit,
        save,
        waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => words),
      },
    })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-magnet')).toBeEnabled())
    if (drops.length > 0) await screen.findByTestId('cues-auto-review')
    return { ...view, save }
  }
  // Left for the track by a batch, the suggestions are kept in the session, unlike the ones that
  // came on their own, so they are still on the bar after the editor mounts anew.
  const keptFor = (drops = DROPS) =>
    keepAutoMark('103', {
      kind: 'proposed',
      proposals: drops.map((ms) => ({ ms, sure: true, quietBars: 8 })),
    })

  it('moves the drawn grid with the grid row and carries the cues on its beats along', async () => {
    setup({ cueLettersByTime: false })
    await maximize()
    key('ArrowRight')
    key('m')
    expect(bars()).toContain(32000)
    fireEvent.click(screen.getByTestId('cues-grid-right'))
    expect(bars()).toContain(32005)
    expect(bars()).not.toContain(32000)
    expect(screen.getByTestId('cue-wave-call-32005')).toBeInTheDocument()
    expect(screen.queryByTestId('cue-wave-call-32000')).not.toBeInTheDocument()
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
  })

  it('moves the grid with option and the arrows, like the buttons', async () => {
    setup()
    await maximize()
    key('ArrowRight', { altKey: true })
    expect(bars()).toContain(2005)
    key('ArrowLeft', { altKey: true, shiftKey: true })
    expect(bars()).toContain(2004)
  })

  it('undoes a held option and arrow burst in one step, as one press of the key is many repeats', async () => {
    setup()
    await maximize()
    const before = bars()
    key('ArrowRight', { altKey: true })
    key('ArrowRight', { altKey: true, repeat: true })
    key('ArrowRight', { altKey: true, repeat: true })
    expect(bars()).toContain(2015)
    key('z', { metaKey: true })
    expect(bars()).toEqual(before)
  })

  it('undoes two quick taps of option and arrow one at a time, since each tap is its own move', async () => {
    setup()
    await maximize()
    key('ArrowRight', { altKey: true })
    key('ArrowRight', { altKey: true })
    expect(bars()).toContain(2010)
    key('z', { metaKey: true })
    expect(bars()).toContain(2005)
  })

  describe('pinning', () => {
    const pinned = async () => {
      setup(null, READ, { cues: { gridFit: fitAt(46) } })
      await maximize()
      await screen.findByTestId('cues-grid-windows')
      seek(30000)
    }

    // Aiming at the kick by eye was the slow part of fixing a grid: G puts the grid on the
    // kick the detector heard nearest the playhead.
    it('puts the grid on the kick nearest the playhead with G', async () => {
      await pinned()
      key('g')
      expect(bars()).toContain(30046)
      expect(bars()).not.toContain(30000)
      expect(screen.getByTestId('cues-grid-pin-30046')).toBeInTheDocument()
      expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
    })

    it('pins with the button too, for whoever does not use the keyboard', async () => {
      await pinned()
      fireEvent.click(screen.getByTestId('cues-grid-pin'))
      expect(bars()).toContain(30046)
    })

    it('pins right at the playhead with shift, for a beat the detector misheard', async () => {
      await pinned()
      key('G', { shiftKey: true })
      expect(bars()).toContain(30000)
      expect(screen.getByTestId('cues-grid-pin-30000')).toBeInTheDocument()
    })

    it('leaves ⌘G alone', async () => {
      await pinned()
      key('g', { metaKey: true })
      expect(bars()).toContain(30000)
      expect(screen.queryAllByTestId(/^cues-grid-pin-\d/)).toHaveLength(0)
    })

    // A pin left over from a grid that ⌘Z took back would pull the next pin's tempo
    // from a beat that is no longer on the grid.
    it('forgets the pins once the grid they made is undone', async () => {
      await pinned()
      key('g')
      key('z', { metaKey: true })
      expect(bars()).toContain(30000)
      expect(screen.queryAllByTestId(/^cues-grid-pin-\d/)).toHaveLength(0)
    })
  })

  describe('stepping the grid while it is measured', () => {
    const FINE = { levels: new Uint8Array(64), perSecond: 150, startMs: 0 }
    const stepped = async () => {
      let measuring = false
      const gridAudit = vi.fn<Api['cues']['gridAudit']>(() =>
        measuring ? new Promise(() => {}) : Promise.resolve(null),
      )
      const waveFine = vi.fn<Api['cues']['waveFine']>(async () => FINE)
      setup(null, READ, { cues: { waveFine, gridAudit, gridFit: fitAt(0) } })
      await maximize()
      await waitFor(() => expect(vi.mocked(detailSourceOf).mock.lastCall?.[0].fine).toBe(FINE))
      await waitFor(() => expect(gridAudit).toHaveBeenCalled())
      measuring = true
      return gridAudit
    }

    // Each step used to swap the fine wave for rekordbox's and back while the audit ran,
    // which showed as a flicker on the wave the DJ was lining the grid up against.
    it('keeps the fine wave drawn while a grid step is being measured', async () => {
      await stepped()
      vi.mocked(detailSourceOf).mockClear()
      fireEvent.click(screen.getByTestId('cues-grid-right'))
      await waitFor(() => expect(vi.mocked(detailSourceOf)).toHaveBeenCalled())
      for (const [input] of vi.mocked(detailSourceOf).mock.calls) expect(input.fine).toBe(FINE)
    })

    it('measures the grid once after a burst of steps', async () => {
      const gridAudit = await stepped()
      const before = gridAudit.mock.calls.length
      // Fake timers only start here: the maximize and waitFor above need real ones, and the
      // clicks must land inside one 250 ms window.
      vi.useFakeTimers()
      try {
        for (let i = 0; i < 5; i++)
          act(() => {
            fireEvent.click(screen.getByTestId('cues-grid-right'))
          })
        await act(async () => {
          await vi.advanceTimersByTimeAsync(300)
        })
      } finally {
        vi.useRealTimers()
      }
      expect(gridAudit.mock.calls.length - before).toBe(1)
    })
    it('draws the folded view without the fine wave even when it is cached', async () => {
      await stepped()
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() =>
        expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'false'),
      )
      await waitFor(() => expect(vi.mocked(detailSourceOf).mock.lastCall?.[0].fine).toBeNull())
    })
  })

  describe('offsets while a stepped grid is measured', () => {
    const FIT = { bpm: 120, firstMs: 46 }
    const label = (id: string) => screen.getByTestId(id).textContent
    const firstCheck = () => screen.getAllByTestId(/^cues-grid-window-/)[0].textContent
    const measured = async () => {
      let hold = false
      let finish: (beats: number[]) => void = () => {}
      const gridAudit = vi.fn<Api['cues']['gridAudit']>(async (_id, beats) => {
        if (!hold) return auditHeard(FIT, beats)
        await new Promise<void>((resolve) => {
          finish = () => resolve()
        })
        return auditHeard(FIT, beats)
      })
      setup(null, READ, { cues: { gridAudit, gridFit: fitAt(46) } })
      await maximize()
      await screen.findByTestId('cues-grid-windows')
      expect(firstCheck()).toContain('−46 ms')
      hold = true
      return { release: () => finish([]) }
    }

    // The audit on screen belongs to the grid before the step until the new fetch lands, so
    // the shift has to survive the 250 ms settle and must not be added twice afterwards.
    it('keeps the shift on the strip and the header until the new measurement lands, then shows it with no shift added twice', async () => {
      const { release } = await measured()
      fireEvent.click(screen.getByTestId('cues-grid-right'))
      await new Promise((r) => setTimeout(r, 400))
      expect(firstCheck()).toContain('−41 ms')
      expect(label('cues-grid-here')).toContain('−41')
      act(() => release())
      await waitFor(() => expect(firstCheck()).toContain('−41 ms'))
      await new Promise((r) => setTimeout(r, 50))
      expect(firstCheck()).toContain('−41 ms')
      expect(label('cues-grid-here')).toContain('−41')
    })

    it('shows no shift for the first beat of the bar moved onto another beat, since no line moved', async () => {
      await measured()
      seek(32000)
      fireEvent.click(screen.getByTestId('cues-grid-downbeat'))
      expect(firstCheck()).toContain('−46 ms')
      expect(label('cues-grid-here')).toContain('−46')
    })
  })

  // The clock shows tenths of a second and the bars to the next CALL whole bars: drawn on every
  // frame they changed six times out of seven for nothing.
  it('draws nothing of the editor on a frame of playing that changes nothing it shows', async () => {
    stubSound()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    setup(null, READ, { cues: { gridFit: fitAt(46) } })
    await maximize()
    await screen.findByTestId('cues-grid-windows')
    fireEvent.click(screen.getByTestId('cues-play'))
    await act(async () => audios[0].onloadedmetadata?.())
    const playTo = async (sec: number, at: number) => {
      audios[0].currentTime = sec
      await act(async () => frames.shift()?.(at))
    }
    await playTo(64, 0)
    await act(async () => new Promise((r) => setTimeout(r, 400)))
    sectionCommits.mockClear()
    for (let i = 1; i <= 30; i++) await playTo(64 + i / 60, i * (1000 / 60))
    expect(sectionCommits.mock.calls.length).toBeLessThanOrEqual(7)
    expect(screen.getAllByTestId('cues-position')[0]).toHaveTextContent(/1:04\.[45]/)
  })

  // The strip is no longer drawn on each frame of playing, so a window it marked as the one under
  // the playhead as Play was pressed would stay marked while the track moved on from it.
  it('marks no window of the grid strip while it plays, even one the playhead stood on at Play', async () => {
    stubSound()
    vi.stubGlobal('requestAnimationFrame', () => 0)
    setup(null, READ, { cues: { gridFit: fitAt(46) } })
    await maximize()
    const windows = await screen.findByTestId('cues-grid-windows')
    fireEvent.click(windows.querySelector('button') as HTMLButtonElement)
    stripHeads.mockClear()
    fireEvent.click(screen.getByTestId('cues-play'))
    await act(async () => audios[0].onloadedmetadata?.())
    expect(stripHeads).toHaveBeenCalled()
    for (const [ms] of stripHeads.mock.calls) expect(ms).toBe(-1)
  })

  // The maximized editor drew its grid strip and grid controls again on every frame of playing:
  // with the zoomed wave they made it five times the decks' script time, half the main thread
  // on a slow machine. They change with the window, the tempo zone and the anchor under the
  // playhead, not with every millisecond.
  it('draws the grid strip and controls again only when what they show changes, not on every frame of playing', async () => {
    stubSound()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    setup(null, READ, { cues: { gridFit: fitAt(46) } })
    await maximize()
    await screen.findByTestId('cues-grid-windows')
    fireEvent.click(screen.getByTestId('cues-play'))
    await act(async () => audios[0].onloadedmetadata?.())
    const playTo = async (sec: number) => {
      audios[0].currentTime = sec
      await act(async () => frames.shift()?.(0))
    }
    await playTo(64)
    await act(async () => new Promise((r) => setTimeout(r, 400)))
    gridRenders.mockClear()
    for (let i = 1; i <= 30; i++) await playTo(64 + i * 0.016)
    expect(gridRenders.mock.calls.length).toBeLessThanOrEqual(4)
  })

  it('puts a moved grid back with ⌘Z', async () => {
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-grid-right'))
    key('z', { metaKey: true })
    expect(bars()).toContain(2000)
  })

  describe('dragging the grid on the wave', () => {
    const stage = () => screen.getByTestId('cue-detail')
    const label = () => screen.getByTestId('cue-detail-grid-delta')

    it('takes a whole drag back with one ⌘Z, since the DJ thinks of it as one move', async () => {
      setup()
      await maximize()
      const before = bars()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100, altKey: true })
      for (const x of [110, 120, 135]) fireEvent.mouseMove(window, { clientX: x })
      const dragged = bars()
      expect(dragged).not.toEqual(before)
      expect(label()).toHaveTextContent(/^\+/)
      fireEvent.mouseUp(window)
      key('z', { metaKey: true })
      expect(bars()).toEqual(before)
    })

    it('tells the app about a dragged grid once it rests, not on every mouse move, and keeps the last grid all along', async () => {
      setup()
      await maximize()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100, altKey: true })
      fireEvent.mouseMove(window, { clientX: 110 })
      const told = vi.fn<() => void>()
      const stop = subscribeCueDrafts(told)
      for (let x = 111; x <= 140; x++) fireEvent.mouseMove(window, { clientX: x })
      expect(told).not.toHaveBeenCalled()
      expect(((keptDrafts()[0].draft.grid?.anchorMs ?? 0) - bars()[0]) % 2000).toBe(0)
      fireEvent.mouseUp(window)
      await waitFor(() => expect(told).toHaveBeenCalledTimes(1))
      stop()
    })

    it('keeps the last dragged grid when the editor goes away mid drag', async () => {
      setup()
      await maximize()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100, altKey: true })
      for (const x of [110, 120, 135]) fireEvent.mouseMove(window, { clientX: x })
      const shown = bars()[0]
      cleanup()
      expect(((keptDrafts()[0].draft.grid?.anchorMs ?? 0) - shown) % 2000).toBe(0)
    })

    const dragged = async (settings: Partial<Settings> | null, fit = true) => {
      const view = setup(settings, READ, fit ? { cues: { gridFit: fitAt(46) } } : {}, undefined, {
        onGridMagnet,
      })
      await maximize()
      if (fit) await waitFor(() => expect(screen.getByTestId('cues-grid-magnet')).toBeEnabled())
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100, altKey: true })
      fireEvent.mouseMove(window, { clientX: 110 })
      return view
    }
    const onGridMagnet = vi.fn<(on: boolean) => void>()

    it('sticks the grabbed line to a detected kick, so the grid lands on what is heard without measuring by eye', async () => {
      await dragged(null)
      expect(label()).toHaveAttribute('data-snapped', 'true')
      expect((bars()[0] - 46) % 500).toBe(0)
    })

    it('leaves the line where the mouse put it when the DJ turned the magnet off', async () => {
      await dragged({ cueGridMagnet: false })
      expect(label()).not.toHaveAttribute('data-snapped')
    })

    it('has no magnet for a grid that was not measured, and says why on the dimmed button', async () => {
      await dragged(null, false)
      expect(label()).not.toHaveAttribute('data-snapped')
      expect(screen.getByTestId('cues-grid-magnet')).toBeDisabled()
    })

    it('gives the reason on the dimmed magnet only once the kicks were measured and none were found, not while they are measured', async () => {
      const waiting: ((fit: null) => void)[] = []
      const found = () => {
        for (const resolve of waiting.splice(0)) resolve(null)
      }
      const gridFit = vi.fn<Api['cues']['gridFit']>(
        () =>
          new Promise((resolve) => {
            waiting.push(resolve)
          }),
      )
      setup(null, READ, { cues: { gridFit } })
      await maximize()
      await waitFor(() => expect(gridFit).toHaveBeenCalled())
      const slot = () => screen.getByTestId('cues-grid-magnet').parentElement as HTMLElement
      expect(screen.getByTestId('cues-grid-magnet')).toBeDisabled()
      expect(hoverTooltip(slot())).toBeNull()
      await act(async () => found())
      await waitFor(() => expect(gridFit.mock.calls.length).toBe(2))
      await act(async () => found())
      await waitFor(() => expect(hoverTooltip(slot())).toEqual(expect.stringMatching(/beats/i)))
      expect(screen.getByTestId('cues-grid-magnet')).toBeDisabled()
    })

    it('saves the choice from the magnet button', async () => {
      setup(null, READ, { cues: { gridFit: fitAt(46) } }, undefined, { onGridMagnet })
      await maximize()
      const button = screen.getByTestId('cues-grid-magnet')
      await waitFor(() => expect(button).toBeEnabled())
      expect(button).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(button)
      expect(onGridMagnet).toHaveBeenCalledWith(false)
    })

    it('puts the grid back when Escape cancels the drag, and keeps the editor open', async () => {
      setup()
      await maximize()
      const before = bars()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100, altKey: true })
      fireEvent.mouseMove(window, { clientX: 135 })
      expect(bars()).not.toEqual(before)
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(bars()).toEqual(before)
      expect(editor()).toHaveAttribute('data-maximized', 'true')
    })

    // A cue key pressed mid-drag splits the drag into two undo steps; Escape still has to
    // leave the grid where the drag found it, not only undo the part after the key.
    it('puts the grid back where the drag found it when Escape follows a cue key pressed mid drag', async () => {
      setup()
      await maximize()
      const before = bars()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100, altKey: true })
      fireEvent.mouseMove(window, { clientX: 120 })
      key('m')
      fireEvent.mouseMove(window, { clientX: 135 })
      expect(bars()).not.toEqual(before)
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(bars()).toEqual(before)
    })

    it('leaves nothing to redo after Escape cancels a drag, so ⌘⇧Z never brings the cancelled move back', async () => {
      setup()
      await maximize()
      fireEvent.click(screen.getByTestId('cues-grid-right'))
      const before = bars()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100, altKey: true })
      fireEvent.mouseMove(window, { clientX: 135 })
      fireEvent.keyDown(document.body, { key: 'Escape' })
      key('z', { metaKey: true, shiftKey: true })
      expect(bars()).toEqual(before)
      key('z', { metaKey: true })
      expect(bars()).toContain(2000)
    })

    it('cancels only the drag with Escape, leaving the mode armed and the editor open', async () => {
      setup()
      await maximize()
      const button = screen.getByTestId('cues-grid-drag')
      fireEvent.click(button)
      const before = bars()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100 })
      fireEvent.mouseMove(window, { clientX: 135 })
      expect(bars()).not.toEqual(before)
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(bars()).toEqual(before)
      expect(button).toHaveAttribute('aria-pressed', 'true')
      expect(editor()).toHaveAttribute('data-maximized', 'true')
    })

    it('lets an open BPM menu take its Escape first, and disarms the mode with the next one', async () => {
      setup()
      await maximize()
      const button = screen.getByTestId('cues-grid-drag')
      fireEvent.click(button)
      fireEvent.click(screen.getByTestId('cues-grid-bpm'))
      expect(screen.getByTestId('cues-grid-bpm-menu')).toBeInTheDocument()
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(screen.queryByTestId('cues-grid-bpm-menu')).toBeNull()
      expect(button).toHaveAttribute('aria-pressed', 'true')
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(button).toHaveAttribute('aria-pressed', 'false')
      expect(editor()).toHaveAttribute('data-maximized', 'true')
    })

    it('lets an open flow list take its Escape first, and disarms the mode with the next one', async () => {
      setup()
      await maximize()
      const button = screen.getByTestId('cues-grid-drag')
      fireEvent.click(button)
      fireEvent.click(screen.getByTestId('cues-flow'))
      fireEvent.keyDown(screen.getByTestId('cues-flow-listbox'), { key: 'Escape' })
      expect(screen.queryByTestId('cues-flow-listbox')).toBeNull()
      expect(button).toHaveAttribute('aria-pressed', 'true')
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(button).toHaveAttribute('aria-pressed', 'false')
    })

    it('disarms the mode with the first Escape although a list that is always on the page sits beside the editor', async () => {
      const list = document.createElement('div')
      list.setAttribute('role', 'listbox')
      document.body.append(list)
      try {
        setup()
        await maximize()
        const button = screen.getByTestId('cues-grid-drag')
        fireEvent.click(button)
        fireEvent.keyDown(document.body, { key: 'Escape' })
        expect(button).toHaveAttribute('aria-pressed', 'false')
        expect(editor()).toHaveAttribute('data-maximized', 'true')
      } finally {
        list.remove()
      }
    })

    it('lets the open key legend take its Escape first, and disarms the mode with the next one', async () => {
      setup()
      await maximize()
      const button = screen.getByTestId('cues-grid-drag')
      fireEvent.click(button)
      fireEvent.click(screen.getByTestId('cues-keys'))
      expect(screen.getByTestId('cues-legend')).toBeInTheDocument()
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(screen.queryByTestId('cues-legend')).toBeNull()
      expect(button).toHaveAttribute('aria-pressed', 'true')
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(button).toHaveAttribute('aria-pressed', 'false')
    })

    it('places no cue with a click while armed, since the wave belongs to the grid', async () => {
      setup()
      await maximize()
      seek(128000)
      fireEvent.click(screen.getByTestId('cues-grid-drag'))
      const before = bars()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 200 })
      fireEvent.mouseUp(window, { clientX: 200 })
      expect(screen.queryAllByTestId(/^cue-wave-call-/)).toHaveLength(0)
      expect(bars()).toEqual(before)
    })

    // The lines sit where a click places a CALL, so a line taken by proximity turned the click
    // into a grid move (02/12): only ⌥ or the mode move the grid.
    it('scrubs a drag near a line under a flow and leaves the grid where it was', async () => {
      setup()
      await maximize()
      seek(128000)
      fireEvent.click(screen.getByTestId('cue-zoom-in'))
      fireEvent.click(screen.getByTestId('cue-zoom-in'))
      const before = bars()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 203 })
      fireEvent.mouseMove(window, { clientX: 213 })
      fireEvent.mouseUp(window, { clientX: 213 })
      expect(bars()).toEqual(before)
      expect(screen.queryByTestId('cues-unsaved')).not.toBeInTheDocument()
    })

    it('places the cue on a click near a line that does not move, under a flow', async () => {
      setup()
      await maximize()
      seek(128000)
      const before = bars()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 203 })
      fireEvent.mouseUp(window, { clientX: 203 })
      expect(screen.getByTestId('cue-wave-call-128000')).toBeInTheDocument()
      expect(bars()).toEqual(before)
    })

    it('comes back disarmed after the grid was uneditable, so a button that is off never shows as pressed', async () => {
      const real = await vi.importActual<typeof import('../lib/gridGate')>('../lib/gridGate')
      const { rerender } = setup()
      await maximize()
      fireEvent.click(screen.getByTestId('cues-grid-drag'))
      try {
        vi.mocked(gridGate).mockReturnValue('editor.cues.grid.varying')
        rerender({})
        expect(screen.getByTestId('cues-grid-drag')).toBeDisabled()
        expect(screen.getByTestId('cues-grid-drag')).toHaveAttribute('aria-pressed', 'false')
      } finally {
        vi.mocked(gridGate).mockImplementation(real.gridGate)
      }
      rerender({})
      expect(screen.getByTestId('cues-grid-drag')).toBeEnabled()
      expect(screen.getByTestId('cues-grid-drag')).toHaveAttribute('aria-pressed', 'false')
    })

    it('starts the next drag from the grid as it is, not from where an interrupted one began', async () => {
      const real = await vi.importActual<typeof import('../lib/gridGate')>('../lib/gridGate')
      const { rerender } = setup()
      await maximize()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100, altKey: true })
      fireEvent.mouseMove(window, { clientX: 110 })
      const first = bars()[0]
      try {
        vi.mocked(gridGate).mockReturnValue('editor.cues.grid.varying')
        rerender({})
      } finally {
        vi.mocked(gridGate).mockImplementation(real.gridGate)
      }
      rerender({})
      expect(bars()[0]).toBe(first)
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100, altKey: true })
      fireEvent.mouseMove(window, { clientX: 105 })
      expect(bars()[0]).toBe(first + 5 * 80)
    })

    it('drags only the tempo zone of the grabbed line, so the other tempo is left as the DJ made it', async () => {
      const twoTempos = [
        ...Array.from({ length: 400 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 })),
        ...Array.from({ length: 400 }, (_, i) => ({ ms: 200000 + i * 450, beat: (i % 4) + 1 })),
      ]
      setup(null, { ...READ, grid: twoTempos })
      await maximize()
      seek(199000)
      const before = bars()
      const left = before.filter((ms) => ms < 201000)
      const right = before.filter((ms) => ms >= 201000)
      expect(left.length).toBeGreaterThan(0)
      expect(right.length).toBeGreaterThan(0)
      fireEvent.mouseDown(stage(), { button: 0, clientX: 150, altKey: true })
      fireEvent.mouseMove(window, { clientX: 165 })
      const afterLeft = bars()
      expect(afterLeft.filter((ms) => ms >= 201000)).toEqual(right)
      expect(afterLeft.filter((ms) => ms < 201000)).not.toEqual(left)
      fireEvent.mouseUp(window)
      key('z', { metaKey: true })
      fireEvent.mouseDown(stage(), { button: 0, clientX: 280, altKey: true })
      fireEvent.mouseMove(window, { clientX: 295 })
      const afterRight = bars()
      expect(afterRight.filter((ms) => ms < 201000)).toEqual(left)
      expect(afterRight.filter((ms) => ms >= 201000)).not.toEqual(right)
    })

    it('arms the drag with its button and disarms it with Escape, which does not close the editor', async () => {
      setup()
      await maximize()
      const button = screen.getByTestId('cues-grid-drag')
      fireEvent.click(button)
      expect(button).toHaveAttribute('aria-pressed', 'true')
      const before = bars()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100 })
      fireEvent.mouseMove(window, { clientX: 135 })
      fireEvent.mouseUp(window)
      expect(bars()).not.toEqual(before)
      key('Escape')
      expect(button).toHaveAttribute('aria-pressed', 'false')
      expect(editor()).toHaveAttribute('data-maximized', 'true')
    })
  })

  describe('double click on a kick', () => {
    const stage = () => screen.getByTestId('cue-detail')
    const offset = () => bars()[0] - 2000 * Math.round(bars()[0] / 2000)
    const frames: FrameRequestCallback[] = []
    let now = 0
    const runFrames = (count: number) => {
      for (let i = 0; i < count && frames.length > 0; i += 1) {
        const frame = frames.shift() as FrameRequestCallback
        now += 1000 / 60
        act(() => frame(now))
      }
    }
    const settle = () => runFrames(400)
    const doubleClick = (clientX = 200, altKey = false) => {
      fireEvent.mouseDown(stage(), { button: 0, clientX, altKey })
      fireEvent.mouseUp(window, { clientX })
      fireEvent.mouseDown(stage(), { button: 0, clientX, altKey })
      fireEvent.mouseUp(window, { clientX })
      fireEvent.doubleClick(stage(), { clientX, altKey })
    }
    const opened = async (settings: Partial<Settings> | null = null, firstMs = 46) => {
      setup({ activeCueFlow: 'manual', ...settings }, READ, {
        cues: { gridFit: fitAt(firstMs) },
      })
      await maximize()
      await waitFor(() => expect(screen.getByTestId('cues-grid-magnet')).toBeEnabled())
    }

    beforeEach(() => {
      frames.length = 0
      now = 0
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    })

    it('slides the nearest line onto the kick and takes the whole move back with one ⌘Z', async () => {
      await opened()
      const before = bars()
      doubleClick()
      expect(offset()).toBe(0)
      settle()
      expect(offset()).toBe(46)
      key('z', { metaKey: true })
      expect(bars()).toEqual(before)
    })

    it('moves a little on each frame instead of jumping, and never past the kick', async () => {
      await opened()
      doubleClick()
      runFrames(3)
      expect(offset()).toBeGreaterThan(0)
      expect(offset()).toBeLessThan(46)
      settle()
      expect(offset()).toBe(46)
    })

    it('works with the magnet switched off, since the kicks are detected either way', async () => {
      await opened({ cueGridMagnet: false })
      doubleClick()
      settle()
      expect(offset()).toBe(46)
    })

    it('lands on the kick before a save mid jump, so the save writes the grid the DJ asked for and nothing moves after it', async () => {
      const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
      setup(
        { activeCueFlow: 'manual' },
        { ...READ, gridFingerprint: 'g0' },
        {
          cues: { gridFit: fitAt(46), save },
        },
      )
      await maximize()
      await waitFor(() => expect(screen.getByTestId('cues-grid-magnet')).toBeEnabled())
      doubleClick()
      runFrames(3)
      expect(offset()).toBeLessThan(46)
      fireEvent.click(screen.getByTestId('cues-save'))
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
      expect(save.mock.calls[0][0][0]).toMatchObject({ grid: { bpm: 120, anchorMs: 46 } })
      expect(offset()).toBe(46)
      settle()
      expect(offset()).toBe(46)
    })

    // The landed draft is another object than the one the editor holds after the jump, and a
    // refused save took it out of the list for good.
    it('keeps the landed draft unsaved in the list when the program refuses a save mid jump', async () => {
      const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
      const read = { ...READ, gridFingerprint: 'g0' }
      setup({ activeCueFlow: 'manual' }, read, {
        cues: {
          gridFit: fitAt(46),
          save,
          trackCues: vi.fn<Api['cues']['trackCues']>(async () => read),
        },
      })
      await maximize()
      await waitFor(() => expect(screen.getByTestId('cues-grid-magnet')).toBeEnabled())
      doubleClick()
      runFrames(3)
      fireEvent.click(screen.getByTestId('cues-save'))
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
      expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
      expect([...unsavedCueTracks()]).toEqual(['103'])
    })

    // The phrases put after a save and the taste learnt from it must follow the grid that was
    // written, not the one drawn part way when Save was pressed.
    it('hands the landed grid and draft to what follows a save mid jump', async () => {
      const onSaved = vi.fn<(saved: SavedCues[]) => void>()
      setup({ activeCueFlow: 'manual' }, READ, { cues: { gridFit: fitAt(46) } }, undefined, {
        onSaved,
      })
      await maximize()
      await waitFor(() => expect(screen.getByTestId('cues-grid-magnet')).toBeEnabled())
      vi.mocked(recordCueEdits).mockClear()
      doubleClick()
      runFrames(3)
      expect(offset()).toBeLessThan(46)
      fireEvent.click(screen.getByTestId('cues-save'))
      await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
      const beats = onSaved.mock.calls[0][0][0].grid.map((b) => b.ms)
      expect(beats).toContain(546)
      expect(beats).not.toContain(500)
      expect(vi.mocked(recordCueEdits).mock.calls[0][1][0].draft.grid).toMatchObject({
        anchorMs: 46,
      })
    })

    it('stays where it is when the DJ presses the wave, and that is still one step back', async () => {
      await opened()
      const before = bars()
      doubleClick()
      runFrames(3)
      const midway = bars()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100 })
      fireEvent.mouseUp(window)
      settle()
      expect(bars()).toEqual(midway)
      key('z', { metaKey: true })
      expect(bars()).toEqual(before)
    })

    it('keeps the grid where the DJ stopped it when the editor goes away after a press on the wave', async () => {
      await opened()
      doubleClick()
      runFrames(3)
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100 })
      fireEvent.mouseUp(window)
      const midway = bars()[0]
      cleanup()
      expect(((keptDrafts()[0].draft.grid?.anchorMs ?? 0) - midway) % 500).toBeCloseTo(0)
    })

    it('stays where it is when a grid button is pressed', async () => {
      await opened()
      doubleClick()
      runFrames(3)
      fireEvent.click(screen.getByTestId('cues-grid-right'))
      const pressed = bars()
      settle()
      expect(bars()).toEqual(pressed)
    })

    it('stays where it is on a grid key', async () => {
      await opened()
      doubleClick()
      runFrames(3)
      key('ArrowRight', { altKey: true })
      const pressed = bars()
      settle()
      expect(bars()).toEqual(pressed)
    })

    it('stops on undo instead of pushing the grid back onto the kick', async () => {
      await opened()
      const before = bars()
      doubleClick()
      runFrames(3)
      key('z', { metaKey: true })
      settle()
      expect(bars()).toEqual(before)
    })

    // The DJ asked for the kick; a grid left part way would be saved later by Save all as a
    // grid nobody chose.
    it('lands on the kick when the grid becomes uneditable mid jump, and does not move once it is editable again', async () => {
      const real = await vi.importActual<typeof import('../lib/gridGate')>('../lib/gridGate')
      const view = setup({ activeCueFlow: 'manual' }, READ, { cues: { gridFit: fitAt(46) } })
      await maximize()
      await waitFor(() => expect(screen.getByTestId('cues-grid-magnet')).toBeEnabled())
      doubleClick()
      runFrames(3)
      expect(offset()).toBeGreaterThan(0)
      expect(offset()).toBeLessThan(46)
      try {
        vi.mocked(gridGate).mockReturnValue('editor.cues.grid.varying')
        view.rerender({})
      } finally {
        vi.mocked(gridGate).mockImplementation(real.gridGate)
      }
      view.rerender({})
      expect(offset()).toBe(46)
      settle()
      expect(offset()).toBe(46)
    })

    it('does not carry on over the editor of another track', async () => {
      const cancel = vi.fn<(id: number) => void>()
      vi.stubGlobal('cancelAnimationFrame', cancel)
      const view = setup({ activeCueFlow: 'manual' }, READ, { cues: { gridFit: fitAt(46) } })
      await maximize()
      await waitFor(() => expect(screen.getByTestId('cues-grid-magnet')).toBeEnabled())
      doubleClick()
      runFrames(3)
      cancel.mockClear()
      view.rerender({ cue: { contentId: '104', path: '/m/h.wav', label: 'Other' } })
      expect(cancel).toHaveBeenCalled()
    })

    it('lands on the kick when the editor is minimized mid jump', async () => {
      await opened()
      doubleClick()
      runFrames(3)
      expect(offset()).toBeLessThan(46)
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() =>
        expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'false'),
      )
      settle()
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() =>
        expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
      )
      expect(offset()).toBe(46)
    })

    it('keeps the grid landed on the kick when the editor goes away mid jump, so a later Save all writes what the DJ asked for', async () => {
      await opened()
      doubleClick()
      runFrames(3)
      expect(offset()).toBeLessThan(46)
      cleanup()
      expect(keptDrafts()[0].draft.grid).toMatchObject({ bpm: 120, anchorMs: 46 })
    })

    it('keeps nothing when the DJ discards the changes mid jump', async () => {
      await opened()
      doubleClick()
      runFrames(3)
      fireEvent.click(screen.getByTestId('cues-undo'))
      settle()
      expect(keptDrafts()).toEqual([])
    })

    it('stops its frame when the editor goes away', async () => {
      const cancel = vi.fn<(id: number) => void>()
      vi.stubGlobal('cancelAnimationFrame', cancel)
      await opened()
      doubleClick()
      runFrames(1)
      cleanup()
      expect(cancel).toHaveBeenCalled()
    })

    it('jumps in one step when the system asks for reduced motion', async () => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('reduce'),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
      await opened()
      const before = bars()
      doubleClick()
      expect(offset()).toBe(46)
      expect(frames).toHaveLength(0)
      key('z', { metaKey: true })
      expect(bars()).toEqual(before)
    })

    it('does nothing, and leaves no step to undo, when the line is already on the kick', async () => {
      await opened(null, 0)
      doubleClick()
      expect(frames).toHaveLength(0)
      expect(screen.queryByTestId('cues-unsaved')).not.toBeInTheDocument()
    })

    it('leaves a plain double click to the cues while a flow places them', async () => {
      await opened({ activeCueFlow: 'mine' })
      const before = bars()
      doubleClick()
      settle()
      expect(bars()).toEqual(before)
    })

    it('jumps on a ⌥ double click under a flow and places no cue', async () => {
      await opened({ activeCueFlow: 'mine' })
      doubleClick(200, true)
      settle()
      expect(offset()).toBe(46)
      expect(screen.queryAllByTestId(/^cue-wave-call-/)).toHaveLength(0)
    })

    it('jumps on a double click while armed under a flow and places no cue', async () => {
      await opened({ activeCueFlow: 'mine' })
      fireEvent.click(screen.getByTestId('cues-grid-drag'))
      doubleClick()
      settle()
      expect(offset()).toBe(46)
      expect(screen.queryAllByTestId(/^cue-wave-call-/)).toHaveLength(0)
    })

    it('moves no playhead with a press and release that does not move, in Manual', async () => {
      await opened()
      const at = position()
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100 })
      fireEvent.mouseUp(window, { clientX: 100 })
      expect(position()).toBe(at)
    })

    it('does nothing without a measured grid, since there are no kicks to go to', async () => {
      setup({ activeCueFlow: 'manual' })
      await maximize()
      const before = bars()
      doubleClick()
      settle()
      expect(bars()).toEqual(before)
    })

    // The kick the DJ sent the line to is their choice: a Return to accept the suggestions must
    // not replace it with the automatic fit.
    it('unpresses Align the grid too once a double click has sent the grid to a kick', async () => {
      await suggested()
      await waitFor(() => expect(toggle()).toHaveAttribute('aria-pressed', 'true'))
      doubleClick(200, true)
      settle()
      const jumped = bars()
      expect(toggle()).toHaveAttribute('aria-pressed', 'false')
      key('Enter')
      expect(placed().length).toBeGreaterThan(0)
      expect(bars()).toEqual(jumped)
    })

    // Any step stops a jump where it is: accepting mid jump froze the grid part way to the kick
    // and placed the cues on that grid nobody chose.
    it('lands a jump in flight before accepting, and places the suggestions on the kick', async () => {
      await suggested(null, fitAt(46))
      doubleClick(200, true)
      runFrames(3)
      expect(offset()).toBeGreaterThan(0)
      expect(offset()).toBeLessThan(46)
      key('Enter')
      await waitFor(() => expect(placed()).toEqual(expect.arrayContaining([128046, 256046])))
      expect(offset()).toBe(46)
      settle()
      expect(offset()).toBe(46)
    })

    it('leaves the track as already marked once the cues placed on the grid a jump landed on are saved', async () => {
      const { save } = await suggested(null, fitAt(46))
      doubleClick(200, true)
      runFrames(3)
      key('Enter')
      await waitFor(() => expect(placed().length).toBeGreaterThan(0))
      expect(autoMarkOf('103')?.kind).not.toBe('marked')
      fireEvent.click(screen.getByTestId('cues-save'))
      await waitFor(() => expect(save).toHaveBeenCalled())
      await waitFor(() => expect(autoMarkOf('103')).toEqual({ kind: 'marked' }))
    })

    // A jump moves the grid as a hand move does, and a hand move leaves what is off its beats
    // where it is: only a fit puts it on the nearest beat. Snapped to the beat that starts the
    // second half of its bar, a suggestion found on rekordbox's grid while the draft's grid was
    // already moved went to the bar before instead of the one it is nearest to.
    it('carries a suggestion off the grid as the jump moves the grid, not as a fit would', async () => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: 129150, sure: true, quietBars: 8 }],
      })
      await opened()
      await screen.findByTestId('cues-auto-review')
      doubleClick(200, true)
      runFrames(3)
      key('Enter')
      await waitFor(() => expect(placed()).toEqual([130046]))
    })

    it('snaps the same suggestion to the nearest beat when Accept fits the grid', async () => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: 129150, sure: true, quietBars: 8 }],
      })
      await opened()
      await waitFor(() => expect(toggle()).toHaveAttribute('aria-pressed', 'true'))
      key('Enter')
      await waitFor(() => expect(placed()).toEqual([128046]))
    })
  })

  describe('Align the grid too after the DJ moved the grid by hand', () => {
    const offered = async () => {
      const view = await suggested({ cueGridMagnet: false })
      await waitFor(() => expect(toggle()).toHaveAttribute('aria-pressed', 'true'))
      return view
    }

    // Accepting the suggestions with the toggle still pressed fitted the grid over the hand
    // work, and in rekordbox dropped its zones, until two ⌘Z brought it back.
    it.each([
      ['a grid button', () => fireEvent.click(screen.getByTestId('cues-grid-right'))],
      ['⌥→', () => key('ArrowRight', { altKey: true })],
      [
        'a drag',
        () => {
          fireEvent.mouseDown(screen.getByTestId('cue-detail'), {
            button: 0,
            clientX: 100,
            altKey: true,
          })
          fireEvent.mouseMove(window, { clientX: 105 })
          fireEvent.mouseUp(window)
        },
      ],
      [
        'a pin',
        () => {
          seek(30000)
          key('g')
        },
      ],
    ])('unpresses it after %s, so Return keeps the grid the DJ made', async (_, move) => {
      await offered()
      const before = bars()
      move()
      const moved = bars()
      expect(moved).not.toEqual(before)
      expect(toggle()).toHaveAttribute('aria-pressed', 'false')
      key('Enter')
      expect(placed().length).toBeGreaterThan(0)
      expect(bars()).toEqual(moved)
    })

    it('presses it again once Fit by hand is undone, since the draft is back as opened', async () => {
      await offered()
      fireEvent.click(screen.getByTestId('cues-grid-auto'))
      await waitFor(() => expect(screen.queryByTestId('cues-auto-grid')).toBeNull())
      key('z', { metaKey: true })
      await waitFor(() => expect(toggle()).toBeInTheDocument())
      expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    })

    // With every hand move undone nothing of the DJ's is on the grid to keep, and the editor
    // opened anew shows it pressed: unpressed here, folding the editor changed what Return does.
    it('presses it again once every hand move is undone, as the editor opened anew shows it', async () => {
      await askedFor()
      key('ArrowRight', { altKey: true })
      expect(toggle()).toHaveAttribute('aria-pressed', 'false')
      key('z', { metaKey: true })
      expect(toggle()).toHaveAttribute('aria-pressed', 'true')
      await foldAndOpen()
      expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    })

    it('stays unpressed while an undo leaves another hand move on the grid', async () => {
      await askedFor()
      key('ArrowRight', { altKey: true })
      fireEvent.click(screen.getByTestId('cues-grid-right'))
      key('z', { metaKey: true })
      expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
      expect(toggle()).toHaveAttribute('aria-pressed', 'false')
      await foldAndOpen()
      expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    })

    // Escape puts the grid back where the drag found it: nothing of the DJ's is on it to keep.
    it('stays pressed when Escape cancels the drag', async () => {
      await offered()
      fireEvent.mouseDown(screen.getByTestId('cue-detail'), {
        button: 0,
        clientX: 100,
        altKey: true,
      })
      fireEvent.mouseMove(window, { clientX: 105 })
      expect(toggle()).toHaveAttribute('aria-pressed', 'false')
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    })

    const askedFor = async () => {
      keptFor()
      await suggested({ cueGridMagnet: false }, fitAt(46, 121), [])
      await screen.findByTestId('cues-auto-review')
      await waitFor(() => expect(toggle()).toHaveAttribute('aria-pressed', 'true'))
    }
    const foldAndOpen = async () => {
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() => expect(editor()).toHaveAttribute('data-maximized', 'false'))
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() => expect(editor()).toHaveAttribute('data-maximized', 'true'))
      await waitFor(() => expect(toggle()).toBeInTheDocument())
    }

    // Leaving full screen mounts the editor anew: pressed again, the next Return fitted the grid
    // over the hand work the draft still holds.
    it('stays unpressed when the editor is folded and opened again after a hand move', async () => {
      await askedFor()
      key('ArrowRight', { altKey: true })
      const moved = bars()
      await foldAndOpen()
      expect(toggle()).toHaveAttribute('aria-pressed', 'false')
      key('Enter')
      expect(placed().length).toBeGreaterThan(0)
      expect(bars()).toEqual(moved)
    })

    it('stays pressed again across folding when the DJ pressed it back on', async () => {
      await askedFor()
      key('ArrowRight', { altKey: true })
      fireEvent.click(toggle())
      await foldAndOpen()
      expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    })

    // Saved or discarded, the hand-moved grid is written or gone: nothing of it is left to keep.
    it('starts pressed again once the draft is discarded', async () => {
      await askedFor()
      key('ArrowRight', { altKey: true })
      fireEvent.click(screen.getByTestId('cues-undo'))
      await waitFor(() => expect(toggle()).toBeInTheDocument())
      await foldAndOpen()
      expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    })

    it('fits again when the DJ presses it after a hand move', async () => {
      await offered()
      key('ArrowRight', { altKey: true })
      const moved = bars()
      fireEvent.click(toggle())
      key('Enter')
      await waitFor(() => expect(placed().length).toBeGreaterThan(0))
      expect(bars()).not.toEqual(moved)
    })
  })

  // Suggestions that came on their own were left out of the session while untouched, and once
  // the grid was moved under them the track was no longer untouched either: opened again, the
  // bar was gone with nothing to bring it back but asking anew.
  describe('suggestions that came on their own after the DJ moved the grid by hand', () => {
    const carriedChips = async () => {
      await screen.findByTestId('cues-auto-review')
      for (const ms of DROPS)
        expect(screen.getByTestId(`cue-wave-suggestion-hit-${ms + 5}`)).toBeInTheDocument()
      expect(screen.queryByTestId(`cue-wave-suggestion-hit-${DROPS[0]}`)).toBeNull()
    }

    it('are kept, as the button’s are, only from the hand move on', async () => {
      await suggested({ cueGridMagnet: false })
      expect(autoMarkOf('103')).toBeUndefined()
      key('ArrowRight', { altKey: true })
      expect(autoMarkOf('103')).toMatchObject({ kind: 'proposed' })
    })

    it('are back on the bar, carried, after folding and opening full screen again', async () => {
      await suggested({ cueGridMagnet: false })
      key('ArrowRight', { altKey: true })
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() =>
        expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'false'),
      )
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() =>
        expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
      )
      await carriedChips()
    })

    it('are back on the bar, carried, after stepping to another track and back', async () => {
      const { rerender } = await suggested({ cueGridMagnet: false })
      key('ArrowRight', { altKey: true })
      rerender({ cue: { contentId: '104', path: '/m/h.wav', label: 'Other' } })
      await waitFor(() => expect(screen.queryByTestId('cues-auto-review')).toBeNull())
      rerender({ cue: { contentId: '103', path: '/m/g.wav', label: 'Gowan' } })
      await carriedChips()
    })

    it('go back out of the session once the hand move is undone', async () => {
      await suggested({ cueGridMagnet: false })
      key('ArrowRight', { altKey: true })
      key('z', { metaKey: true })
      expect(autoMarkOf('103')).toBeUndefined()
    })
  })

  describe('in the middle of a grid drag', () => {
    const grab = () => {
      fireEvent.mouseDown(screen.getByTestId('cue-detail'), {
        button: 0,
        clientX: 100,
        altKey: true,
      })
      fireEvent.mouseMove(window, { clientX: 105 })
    }

    // Escape restores the draft from before the drag, so cues accepted mid drag went with it,
    // with no redo, and the suggestions they came from were gone for the session.
    it.each([
      ['Return', () => key('Enter')],
      ['the Accept button', () => fireEvent.click(screen.getByTestId('cues-auto-accept'))],
    ])('accepts nothing with %s, so Escape cannot wipe what was accepted', async (_, accept) => {
      await suggested({ cueGridMagnet: false })
      grab()
      accept()
      expect(placed()).toEqual([])
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(screen.getByTestId('cues-auto-review')).toBeInTheDocument()
      key('Enter')
      await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    })

    // A save mid drag wrote the grid as it stood at that instant, and with save and next it
    // moved on to the next track with the mouse still down on this one.
    it('saves nothing with ⌘S until the drag ends', async () => {
      const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
      const onStepTrack = vi.fn()
      setup(null, READ, { cues: { save } }, undefined, { saveThen: 'next', onStepTrack })
      await maximize()
      grab()
      key('s', { metaKey: true })
      await act(() => new Promise((r) => setTimeout(r, 20)))
      expect(save).not.toHaveBeenCalled()
      expect(onStepTrack).not.toHaveBeenCalled()
      fireEvent.mouseUp(window)
      key('s', { metaKey: true })
      await waitFor(() => expect(onStepTrack).toHaveBeenCalledTimes(1))
      expect(save).toHaveBeenCalledTimes(1)
    })
  })

  // The ghost of where the cues land is drawn on the draft's grid: a suggestion left at the old
  // millisecond after a hand move showed its chip and line apart from the cues it would place.
  describe('suggestions after the grid moved by hand', () => {
    const chip = (ms: number) => screen.queryByTestId(`cue-wave-suggestion-hit-${ms}`)

    it('follow the grid onto the same beat, where their ghost already is', async () => {
      await suggested()
      key('ArrowRight', { altKey: true })
      expect(chip(128005)).toBeInTheDocument()
      expect(chip(128000)).toBeNull()
      expect(screen.getByTestId('cue-wave-ghost-call-128005')).toBeInTheDocument()
    })

    it('follow the grid while it is dragged', async () => {
      await suggested({ cueGridMagnet: false })
      fireEvent.mouseDown(screen.getByTestId('cue-detail'), {
        button: 0,
        clientX: 100,
        altKey: true,
      })
      fireEvent.mouseMove(window, { clientX: 105 })
      expect(chip(128400)).toBeInTheDocument()
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(chip(128000)).toBeInTheDocument()
    })

    it('go back with the grid on ⌘Z', async () => {
      await suggested()
      key('ArrowRight', { altKey: true })
      key('z', { metaKey: true })
      expect(chip(128000)).toBeInTheDocument()
    })

    // Only the suggestions kept for the track are there for the next mount; those that came on
    // their own are worked out again on the grid the track then has.
    it('stay on the moved grid when the editor is restored and maximized again', async () => {
      keptFor()
      await suggested(null, fitAt(46, 121), [])
      await screen.findByTestId('cues-auto-review')
      key('ArrowRight', { altKey: true })
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() => expect(editor()).toHaveAttribute('data-maximized', 'false'))
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() => expect(editor()).toHaveAttribute('data-maximized', 'true'))
      expect(chip(128005)).toBeInTheDocument()
      expect(chip(128000)).toBeNull()
    })

    it('places what Auto mark finds on the grid already moved, and the cues then follow it', async () => {
      await suggested({ cueGridMagnet: false }, fitAt(46, 121), [])
      fireEvent.mouseDown(screen.getByTestId('cue-detail'), {
        button: 0,
        clientX: 100,
        altKey: true,
      })
      fireEvent.mouseMove(window, { clientX: 105 })
      fireEvent.mouseUp(window)
      dropProposals.mockReturnValueOnce(DROPS.map((ms) => ({ ms, sure: true, quietBars: 8 })))
      fireEvent.click(screen.getByTestId('cues-auto-mark'))
      await waitFor(() => expect(placed().length).toBeGreaterThan(0))
      const onMoved = placed()
      expect(onMoved.every((ms) => ms % 500 === 400)).toBe(true)
      key('ArrowRight', { altKey: true })
      expect(placed()).toEqual(onMoved.map((ms) => ms + 5))
    })

    it('can still be removed one by one with their ✕', async () => {
      await suggested()
      key('ArrowRight', { altKey: true })
      fireEvent.mouseEnter(screen.getByTestId('cue-wave-suggestion-hit-128005'))
      fireEvent.click(screen.getByTestId('cue-wave-suggestion-drop-128005'))
      expect(chip(128005)).toBeNull()
      expect(chip(256005)).toBeInTheDocument()
    })

    // The ✕ is kept where the suggestion sits on the program's grid, where the batch and the
    // next day's opening look for it: kept on a grid moved a bar by hand and then thrown away,
    // the suggestion came back a bar from its ✕.
    it('stay away after a ✕ given on a grid moved a bar, the move discarded', async () => {
      const { rerender } = await suggested({ cueGridMagnet: false })
      const refuse = vi.spyOn(window.api, 'refuseProposal')
      fireEvent.mouseDown(screen.getByTestId('cue-detail'), {
        button: 0,
        clientX: 100,
        altKey: true,
      })
      fireEvent.mouseMove(window, { clientX: 125 })
      fireEvent.mouseUp(window)
      fireEvent.mouseEnter(screen.getByTestId('cue-wave-suggestion-hit-130000'))
      fireEvent.click(screen.getByTestId('cue-wave-suggestion-drop-130000'))
      expect(refuse).toHaveBeenCalledWith({
        track: refusalTrackOf('103', READ.durationMs),
        ms: 128000,
      })
      fireEvent.click(screen.getByTestId('cues-undo'))
      rerender({ cue: { contentId: '104', path: '/m/h.wav', label: 'Other' } })
      act(() => resetCueSession())
      dropProposals.mockReturnValueOnce(DROPS.map((ms) => ({ ms, sure: true, quietBars: 8 })))
      rerender({ cue: { contentId: '103', path: '/m/g.wav', label: 'Gowan' } })
      await waitFor(() => expect(chip(256000)).toBeInTheDocument())
      expect(chip(128000)).toBeNull()
    })

    it('leave out what Auto mark finds on a grid moved a bar where a ✕ stands on the program grid', async () => {
      const { client } = await suggested({ cueGridMagnet: false }, fitAt(46, 121), [])
      client.setQueryData(cueRefusalsQuery.queryKey, [
        { track: refusalTrackOf('103', READ.durationMs), ms: 128000 },
      ])
      fireEvent.mouseDown(screen.getByTestId('cue-detail'), {
        button: 0,
        clientX: 100,
        altKey: true,
      })
      fireEvent.mouseMove(window, { clientX: 125 })
      fireEvent.mouseUp(window)
      dropProposals.mockReturnValueOnce(
        [130000, 258000].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      )
      fireEvent.click(screen.getByTestId('cues-auto-mark'))
      await waitFor(() => expect(placed()).toContain(258000))
      expect(placed()).not.toContain(130000)
    })

    // Align the grid too carries the suggestions onto the fitted grid itself: carried once more
    // they would land a beat or a few ms off.
    it('are carried once when Accept fits the grid after a hand move', async () => {
      await suggested(null, fitAt(46))
      await waitFor(() => expect(toggle()).toBeInTheDocument())
      key('ArrowRight', { altKey: true })
      fireEvent.click(toggle())
      key('Enter')
      await waitFor(() => expect(placed()).toEqual(expect.arrayContaining([128046, 256046])))
      expect(placed()).not.toContain(128051)
      expect(placed()).not.toContain(128005)
    })

    // Following the grid must cost the drag no render of its own on top of the ones the grid
    // already causes on every mouse move, nor tell the whole app on every move.
    it('add no render to a drag and tell the app nothing more while it moves', async () => {
      const rendersOver = async (drops: number[]) => {
        if (drops.length > 0) keptFor(drops)
        await suggested({ cueGridMagnet: false }, fitAt(46, 121), [])
        if (drops.length > 0) await screen.findByTestId('cues-auto-review')
        fireEvent.mouseDown(screen.getByTestId('cue-detail'), {
          button: 0,
          clientX: 100,
          altKey: true,
        })
        fireEvent.mouseMove(window, { clientX: 101 })
        vi.mocked(gridGate).mockClear()
        const told = vi.fn<() => void>()
        const stop = subscribeCueDrafts(told)
        for (let x = 102; x <= 121; x++) fireEvent.mouseMove(window, { clientX: x })
        const renders = vi.mocked(gridGate).mock.calls.length
        stop()
        fireEvent.mouseUp(window)
        cleanup()
        resetEditorSections()
        resetCueSession()
        return { renders, told: told.mock.calls.length }
      }
      const without = await rendersOver([])
      const withSuggestions = await rendersOver(DROPS)
      expect(withSuggestions).toEqual(without)
    })
  })

  it('opens a grid with two tempos as two zones, with no line drawn where the second begins, so the DJ work is kept', async () => {
    const twoTempos = [
      ...Array.from({ length: 400 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 })),
      ...Array.from({ length: 400 }, (_, i) => ({ ms: 200000 + i * 450, beat: (i % 4) + 1 })),
    ]
    setup(null, { ...READ, grid: twoTempos })
    await maximize()
    expect(screen.getByTestId('cues-grid')).toHaveAttribute('aria-disabled', 'false')
    expect(document.querySelector('[data-testid^="cue-wave-anchor"]')).toBeNull()
    expect(document.querySelector('[data-testid^="cue-detail-anchor"]')).toBeNull()
  })

  it('greys out the grid row with its reason on a grid too irregular for zones', async () => {
    const drifting = Array.from({ length: 800 }, (_, i) => ({
      ms: i * 500 + (i % 2) * 9,
      beat: (i % 4) + 1,
    }))
    setup(null, { ...READ, grid: drifting })
    await maximize()
    expect(screen.getByTestId('cues-grid')).toHaveAttribute('aria-disabled', 'true')
    expect(hoverTooltip(screen.getByTestId('cues-grid'))).toEqual(expect.stringMatching(/tempo/i))
  })

  it('greys out the grid row on a track rekordbox has not analysed, since there is no grid to write yet', async () => {
    setup(
      null,
      { ...READ, analysed: false, grid: [] },
      {
        cues: {
          surcoGrid: vi.fn<Api['cues']['surcoGrid']>(async () => ({
            bpm: 120,
            grid: GRID.map((b) => ({ ...b, beat: 0 })),
            words: null,
          })),
        },
      },
    )
    await maximize()
    expect(screen.getByTestId('cues-grid')).toHaveAttribute('aria-disabled', 'true')
    expect(hoverTooltip(screen.getByTestId('cues-grid'))).toEqual(expect.stringMatching(/analy/i))
  })

  // The width is held by an invisible widest value in the number's own semibold type, with the
  // dot inside: a minimum width in the regular type let −123 grow the row while playing, and a
  // width held by the number alone left a short value like +1 far from its own dot.
  it('holds each grid offset as wide as −888 with its dot, so the digits change in place and the dot stays beside them', async () => {
    setup(null, READ, { cues: { gridFit: fitAt(454) } })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toBeInTheDocument())
    for (const id of ['cues-grid-here', 'cues-grid-end']) {
      const slot = screen.getByTestId(`${id}-slot`)
      expect(screen.getByTestId(`${id}-sizer`)).toHaveTextContent(/^−888$/)
      expect(slot).toContainElement(screen.getByTestId(`${id}-sizer`))
      expect(screen.getByTestId(id)).toContainElement(screen.getByTestId(`${id}-dot`))
    }
  })

  // The place is said once, in one sentence per offset; the hover label sits on what screen
  // readers skip, or VoiceOver read the place twice.
  it('reads each grid offset to screen readers as one sentence, its place said once', async () => {
    setup(null, READ, { cues: { gridFit: fitAt(454) } })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toBeInTheDocument())
    expect(screen.getByTestId('cues-grid-offsets')).toHaveTextContent('Grid here +46 ms')
    for (const id of ['cues-grid-here', 'cues-grid-end'])
      expect(screen.getByTestId(id)).toHaveAttribute('aria-hidden', 'true')
  })

  it('keeps the clock as wide past ten minutes as before, so a long set does not shove the row when it gets there', async () => {
    setup()
    await maximize()
    const clock = screen.getByTestId('cues-position')
    expect(clock.style.minWidth).toBe('6ch')
    expect(clock.style.display).toBe('inline-block')
    expect(clock.style.textAlign).toBe('right')
  })

  // Two labels and two units made each number read as the start of the next label. One
  // label, a dot and a number for each place, and one unit after the last read as one thing.
  it('shows the grid offsets as one piece, one label and one unit, naming each place on hover and to screen readers', async () => {
    setup(null, READ, { cues: { gridFit: fitAt(454) } })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toBeInTheDocument())
    const chip = screen.getByTestId('cues-grid-offsets')
    expect(screen.getByTestId('cues-grid-offsets-label')).toHaveTextContent(/^Grid$/)
    expect(screen.getByTestId('cues-grid-offsets-unit')).toHaveTextContent(/^ms$/)
    expect(chip).toHaveTextContent('Grid here')
    expect(chip).toHaveTextContent('Grid at the end')
    expect(hoverTooltip(screen.getByTestId('cues-grid-here'))).toBe('Grid here')
    expect(hoverTooltip(screen.getByTestId('cues-grid-end'))).toBe('Grid at the end')
  })

  // The deck is drawn flat, as the mix decks are: the readout is a loose group set off by space,
  // not a tray, and it keeps the reserve's padding, so its arrival never moves BPM and Auto.
  it('draws the grid offsets with no tray, padded as the room held for them', async () => {
    const gridFit = fitAt(454)
    const held: (() => void)[] = []
    const gridAudit = vi.fn<Api['cues']['gridAudit']>(async (id, beats) => {
      await new Promise<void>((go) => held.push(go))
      const fit = await gridFit(id)
      return fit ? auditHeard(fit, beats) : null
    })
    setup(null, READ, { cues: { gridFit, gridAudit } })
    await maximize()
    await waitFor(() => expect(gridAudit).toHaveBeenCalled())
    const padding = (el: HTMLElement) => el.className.match(/(^|\s)px-\S+/)?.[0].trim()
    const room = padding(screen.getByTestId('cues-grid-offsets-reserve'))
    await act(async () => {
      for (const go of held) go()
    })
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toBeInTheDocument())
    const chip = screen.getByTestId('cues-grid-offsets')
    expect(chip.className).not.toMatch(/(^|\s)(bg-|border|rounded)/)
    expect(room).toBeDefined()
    expect(padding(chip)).toBe(room)
  })

  it('shows how far the grid is from the beats here and at the end, and Auto fits it', async () => {
    setup(null, READ, { cues: { gridFit: fitAt(454) } })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toHaveTextContent(/^\+46$/))
    expect(screen.getByTestId('cues-grid-end')).toHaveTextContent(/^\+46$/)
    expect(screen.getByTestId('cues-grid-auto')).toHaveAttribute('data-needs-fix', 'true')
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix'),
    )
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toHaveTextContent(/^0$/))
  })

  // The numbers on screen follow a moved grid at once, so the Auto highlight must too: a
  // verdict from the grid before the move would say the opposite of the numbers beside it.
  it('asks for Auto the moment the grid it fitted is moved off the kicks', async () => {
    setup(null, MARKED, { cues: { gridFit: fitAt(0) } })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toHaveTextContent(/^0$/))
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix'),
    )
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByTestId('cues-grid-right'))
    expect(screen.getByTestId('cues-grid-here')).toHaveTextContent(/^\+30$/)
    expect(screen.getByTestId('cues-grid-auto')).toHaveAttribute('data-needs-fix', 'true')
  })

  it('carries the cues onto the beats Auto fits, since cues set on a late grid fire late in the booth', async () => {
    setup({ cueLettersByTime: false }, READ, { cues: { gridFit: fitAt(454) } })
    await maximize()
    key('ArrowRight')
    key('m')
    expect(screen.getByTestId('cue-wave-call-32000')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(bars()).toContain(31954))
    expect(screen.getByTestId('cue-wave-call-31954')).toBeInTheDocument()
    expect(screen.queryByTestId('cues-offgrid')).not.toBeInTheDocument()
    key('z', { metaKey: true })
    expect(bars()).toContain(32000)
    expect(screen.getByTestId('cue-wave-call-32000')).toBeInTheDocument()
  })

  it('reads the grid offsets in whole milliseconds, never a raw float with a decimal point the language does not use', async () => {
    setup(null, READ, { cues: { gridFit: fitAt(453.166015625) } })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toHaveTextContent(/^\+47$/))
    expect(screen.getByTestId('cues-grid-end')).toHaveTextContent(/^\+47$/)
    expect(screen.getByTestId('cues-grid-here').textContent).not.toMatch(/[.,]/)
  })

  // Pressed on a grid that reads within the tolerance, Auto leaves it as it is: a button that
  // asks to be pressed and then does nothing is wrong, so it does not ask, with cues or without.
  it('does not ask for Auto on a track with cues whose grid reads within the tolerance', async () => {
    setup(null, MARKED, { cues: { gridFit: fitAt(5) } })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toHaveTextContent(/^−5$/))
    expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix')
  })

  it('does not ask for Auto on a track with no cues whose grid reads within the tolerance, so the DJ marks straight away', async () => {
    setup({ cueLettersByTime: false }, READ, { cues: { gridFit: fitAt(5) } })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toHaveTextContent(/^−5$/))
    expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix')
    key('ArrowRight')
    key('m')
    expect(screen.getByTestId('cue-wave-call-32000')).toBeInTheDocument()
  })

  it('stops asking for Auto once the DJ moves the grid onto the kicks by hand', async () => {
    setup(null, READ, { cues: { gridFit: fitAt(485) } })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toHaveTextContent(/^\+15$/))
    expect(screen.getByTestId('cues-grid-auto')).toHaveAttribute('data-needs-fix', 'true')
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByTestId('cues-grid-left'))
    expect(screen.getByTestId('cues-grid-here')).toHaveTextContent(/^0$/)
    expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix')
  })

  // Cues marked by hand before Auto are not a reason to stop asking: Auto carries them onto
  // the beats it fits, which is where they should fire.
  it('keeps asking for Auto on a grid off the kicks after a cue is marked by hand', async () => {
    setup({ cueLettersByTime: false }, READ, { cues: { gridFit: fitAt(485) } })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toHaveTextContent(/^\+15$/))
    key('ArrowRight')
    key('m')
    expect(screen.getByTestId('cue-wave-call-32000')).toBeInTheDocument()
    expect(screen.getByTestId('cues-grid-auto')).toHaveAttribute('data-needs-fix', 'true')
  })

  it('stops asking for Auto once Auto marcar has fitted the grid on accepting', async () => {
    await suggested(null, fitAt(46))
    expect(screen.getByTestId('cues-grid-auto')).toHaveAttribute('data-needs-fix', 'true')
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix')
  })

  it('keeps a moved grid while another track is open and undoes it on return', async () => {
    installApi({
      cues: {
        trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => ({
          ...READ,
          contentId: id,
        })),
        queued: vi.fn<Api['cues']['queued']>(async () => null),
        waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => null),
      },
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const tree = (contentId: string) => (
      <QueryClientProvider client={client}>
        <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine' }}>
          <CuesSection
            cue={{ contentId, path: `/m/${contentId}.wav`, label: contentId }}
            open
            onToggle={vi.fn()}
            track={TRACK}
          />
        </SettingsProvider>
      </QueryClientProvider>
    )
    const { rerender } = render(tree('103'))
    await maximize()
    fireEvent.click(screen.getByTestId('cues-grid-right'))
    rerender(tree('104'))
    await waitFor(() => expect(bars()).toContain(2000))
    rerender(tree('103'))
    await waitFor(() => expect(bars()).toContain(2005))
    key('z', { metaKey: true })
    expect(bars()).toContain(2000)
  })

  // What says how far the grid sits from the beats goes beside what fixes it: read and Auto
  // in one glance, without the eye going up to the toolbar and back down.
  it('keeps the grid on the deck line beside the pads and how far it sits from the beats right before its BPM and Auto', async () => {
    setup(null, READ, { cues: { gridFit: fitAt(454) } })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-grid-here')).toBeInTheDocument())
    const deck = screen.getByTestId('cues-deck')
    for (const id of [
      'cues-grid',
      'cues-grid-bpm',
      'cues-pad-A',
      'cues-grid-here',
      'cues-grid-end',
    ])
      expect(deck).toContainElement(screen.getByTestId(id))
    expect(screen.getByTestId('cues-toolbar')).not.toContainElement(
      screen.getByTestId('cues-grid-offsets'),
    )
    expect(
      screen
        .getByTestId('cues-grid-offsets')
        .compareDocumentPosition(screen.getByTestId('cues-grid-bpm')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.queryByTestId('cues-grid-strip')).toBeNull()
  })

  // The readout sits right before BPM and Auto, so it holds its room while the grid is still
  // measured: its arrival must not push Auto from under the pointer.
  it('holds the room of the grid readout before the audit lands', async () => {
    const gridAudit = vi.fn<Api['cues']['gridAudit']>(() => new Promise(() => {}))
    setup(null, READ, { cues: { gridFit: fitAt(454), gridAudit } })
    await maximize()
    await waitFor(() => expect(gridAudit).toHaveBeenCalled())
    expect(screen.queryByTestId('cues-grid-offsets')).toBeNull()
    const reserve = screen.getByTestId('cues-grid-offsets-reserve')
    expect(screen.getByTestId('cues-deck')).toContainElement(reserve)
    expect(reserve).toHaveAttribute('aria-hidden', 'true')
    expect(
      reserve.compareDocumentPosition(screen.getByTestId('cues-grid-bpm')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('has no grid row in the small editor', async () => {
    setup()
    await ready()
    expect(screen.queryByTestId('cues-grid')).toBeNull()
  })

  it('draws the program grid exactly as it is on a track nobody touched, not one rebuilt from its tempo', async () => {
    const jittered = GRID.map((b) => (b.ms === 2000 ? { ...b, ms: 2001 } : b))
    setup(null, { ...READ, grid: jittered })
    await maximize()
    expect(bars()).toContain(2001)
    expect(bars()).not.toContain(2000)
  })

  it('shows the grid rekordbox has now when the DJ comes back to a track with only cue changes, never the old one', async () => {
    const rekordboxTrackCues = vi.fn<Api['cues']['trackCues']>(async (id) => ({
      ...READ,
      contentId: id,
    }))
    installApi({
      cues: {
        trackCues: rekordboxTrackCues,
        queued: vi.fn<Api['cues']['queued']>(async () => null),
        waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => null),
      },
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const tree = (contentId: string) => (
      <QueryClientProvider client={client}>
        <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine' }}>
          <CuesSection
            cue={{ contentId, path: `/m/${contentId}.wav`, label: contentId }}
            open
            onToggle={vi.fn()}
            track={TRACK}
          />
        </SettingsProvider>
      </QueryClientProvider>
    )
    const { rerender } = render(tree('103'))
    await maximize()
    key('m')
    rerender(tree('104'))
    await waitFor(() => expect(screen.getByTestId('cues-grid')).toBeInTheDocument())
    rekordboxTrackCues.mockImplementation(async (id) => ({
      ...READ,
      contentId: id,
      grid: GRID.map((b) => ({ ...b, ms: b.ms + 100 })),
    }))
    client.removeQueries({ queryKey: ['rekordbox-track-cues', '103'] })
    rerender(tree('103'))
    await waitFor(() => expect(bars()).toContain(2100))
    expect(bars()).not.toContain(2000)
  })

  it('gives the keys back to the editor when the BPM menu closes, so Space plays at once', async () => {
    setup()
    await maximize()
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    const input = screen.getByTestId('cues-grid-bpm-input')
    input.focus()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(document.activeElement).toBe(editor())
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true')
  })

  it('saves the moved grid with the fingerprint of the grid it was read from', async () => {
    const saveRekordboxCues = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    setup(null, { ...READ, gridFingerprint: 'g0' }, { cues: { save: saveRekordboxCues } })
    await maximize()
    fireEvent.click(screen.getByTestId('cues-grid-right'))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(saveRekordboxCues.mock.calls[0][0][0]).toMatchObject({
      grid: { bpm: 120, anchorMs: 5 },
      gridFingerprint: 'g0',
    })
  })

  it('saves a cue-only change without any grid', async () => {
    const saveRekordboxCues = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    setup(null, { ...READ, gridFingerprint: 'g0' }, { cues: { save: saveRekordboxCues } })
    await maximize()
    key('m')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(saveRekordboxCues.mock.calls[0][0][0].grid).toBeUndefined()
  })

  it('keeps saving every unsaved track inside the save menu in full screen, the count said once in its line and not on the chevron', async () => {
    keepDraft('104', '104|f0|null', startDraft([{ ms: 64000, kind: 0, color: null }], 'mine'), {
      path: '/m/h.wav',
      label: 'Other',
      fingerprint: 'f0',
    })
    setup(null, READ, { cues: { save: vi.fn<Api['cues']['save']>(async () => ({ skipped: [] })) } })
    await maximize()
    key('m')
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeEnabled())
    expect(screen.queryByTestId('cues-save-all')).toBeNull()
    expect(screen.getByTestId('cues-save-more').textContent).toBe('')
    fireEvent.click(screen.getByTestId('cues-save-more'))
    expect(screen.getByRole('menu')).toContainElement(screen.getByTestId('cues-save-all'))
    expect(screen.getByTestId('cues-save-all')).toHaveTextContent('2')
  })

  // The full-screen body names the program in both ways, since that is where the cues land,
  // and reads the same in both ways, so switching the way never resizes the button. Its name
  // still says both where it saves and that it moves on.
  it('keeps the program on the full-screen Save in both ways with no arrow', async () => {
    setup(null, READ, undefined, undefined, { saveThen: 'next' })
    await maximize()
    const body = screen.getByTestId('cues-save')
    expect(screen.getByTestId('cues-save-label').textContent).toBe('Save to rekordbox')
    expect(screen.queryByTestId('cues-save-next-mark')).toBeNull()
    expect(body).toHaveAccessibleName('Save to rekordbox and go to next track')
    cleanup()
    resetEditorSections()
    setup(null, READ)
    await maximize()
    expect(screen.getByTestId('cues-save-label').textContent).toBe('Save to rekordbox')
    expect(screen.queryByTestId('cues-save-next-mark')).toBeNull()
    expect(screen.getByTestId('cues-save')).toHaveAccessibleName('Save to rekordbox')
  })

  // The body already says where the cues go, so the menu lines only say how, the same short
  // words in full screen as folded, with no arrow: the words already say it moves on.
  it('reads the ways to save as short words in full screen, as folded', async () => {
    setup(null, READ)
    await maximize()
    fireEvent.click(screen.getByTestId('cues-save-more'))
    expect(screen.getByTestId('cues-save-mode-stay').textContent).toBe('Save')
    expect(screen.getByTestId('cues-save-mode-next').textContent).toBe('Save and next')
    expect(screen.queryByTestId('cues-save-mode-next-mark')).toBeNull()
  })

  // Only when every pending track lands in the program the body names can the line drop the
  // program; with tracks in another program it must still say where each one goes.
  it('shortens saving every track only when they all go to the program on the body', async () => {
    const save = { cues: { save: vi.fn<Api['cues']['save']>(async () => ({ skipped: [] })) } }
    const target = { path: '/m/h.wav', label: 'Other', fingerprint: 'f0' }
    keepDraft(
      '104',
      '104|f0|null',
      startDraft([{ ms: 64000, kind: 0, color: null }], 'mine'),
      target,
    )
    setup(null, READ, save)
    await maximize()
    key('m')
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-save-more'))
    expect(screen.getByTestId('cues-save-all').textContent).toBe('Save 2 tracks')
    cleanup()
    resetEditorSections()
    resetCueSession()
    keepDraft(
      'engine:9',
      'engine:9|f0|null',
      startDraft([{ ms: 64000, kind: 0, color: null }], 'mine'),
      target,
    )
    setup(null, READ, save)
    await maximize()
    key('m')
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-save-more'))
    expect(screen.getByTestId('cues-save-all').textContent).toBe(
      'Save 2 tracks to rekordbox and Engine DJ',
    )
  })

  it('stays full screen after saving and moving to the next track', async () => {
    const saveRekordboxCues = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    const onStepTrack = vi.fn()
    setup(null, READ, { cues: { save: saveRekordboxCues } }, undefined, {
      saveThen: 'next',
      onStepTrack,
    })
    await maximize()
    key('m')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(onStepTrack).toHaveBeenCalledTimes(1))
    const { result } = renderHook(() => useMaximizedSection())
    expect(result.current.maximized).toBe('cues')
  })

  describe('⌘S saves the open track', () => {
    const saveApi = () => vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))

    it('saves with ⌘S exactly as the button does in full screen', async () => {
      const save = saveApi()
      setup(null, READ, { cues: { save } })
      await maximize()
      key('m')
      await waitFor(() => expect(screen.getByTestId('cues-save')).toBeEnabled())
      expect(key('s', { metaKey: true })).toBe(false)
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    })

    it('saves with Ctrl+S exactly as the button does while folded', async () => {
      const save = saveApi()
      setup(null, READ, { cues: { save } })
      await ready()
      fireEvent.keyDown(editor(), { key: 'Enter' })
      await waitFor(() => expect(screen.getByTestId('cues-save')).toBeEnabled())
      fireEvent.keyDown(editor(), { key: 's', ctrlKey: true })
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    })

    // The full-screen body already names the program, so its tooltip carries only the way it
    // saves and the shortcut: the long sentence wrapped over the grid readouts.
    it.each([
      ['stay', 'Save⌘S', 'Save to rekordbox'],
      ['next', 'Save and next⌘S', 'Save to rekordbox and go to next track'],
    ] as const)(
      'shows the way it saves and the shortcut on the full-screen Save tooltip, %s',
      async (saveThen, tip, name) => {
        setup(null, READ, {}, undefined, { saveThen })
        await maximize()
        expect(hoverTooltip(screen.getByTestId('cues-save'))).toBe(tip)
        expect(screen.getByTestId('cues-save')).toHaveAccessibleName(name)
      },
    )

    it('leaves ⌘S to a field being typed in while folded', async () => {
      const save = saveApi()
      setup(null, READ, { cues: { save } })
      await ready()
      fireEvent.keyDown(editor(), { key: 'Enter' })
      await waitFor(() => expect(screen.getByTestId('cues-save')).toBeEnabled())
      const field = document.createElement('input')
      editor().append(field)
      field.focus()
      fireEvent.keyDown(field, { key: 's', metaKey: true })
      await act(() => new Promise((r) => setTimeout(r, 20)))
      expect(save).not.toHaveBeenCalled()
      field.remove()
    })

    it('does nothing with ⌘S when there is nothing to save, as the disabled button', async () => {
      const save = saveApi()
      setup(null, READ, { cues: { save } })
      await maximize()
      expect(screen.getByTestId('cues-save')).toBeDisabled()
      key('s', { metaKey: true })
      await Promise.resolve()
      expect(save).not.toHaveBeenCalled()
    })

    it('goes on to the next track with ⌘S when the button does', async () => {
      const save = saveApi()
      const onStepTrack = vi.fn()
      setup(null, READ, { cues: { save } }, undefined, { saveThen: 'next', onStepTrack })
      await maximize()
      key('m')
      key('s', { metaKey: true })
      await waitFor(() => expect(onStepTrack).toHaveBeenCalledTimes(1))
      expect(save).toHaveBeenCalledTimes(1)
    })

    // A held ⌘S repeats its keydown: with save and next every repeat reached the next track
    // and saved it before the DJ had looked at it.
    it('saves nothing on the repeats of a held ⌘S in full screen', async () => {
      const save = saveApi()
      setup(null, READ, { cues: { save } })
      await maximize()
      key('m')
      await waitFor(() => expect(screen.getByTestId('cues-save')).toBeEnabled())
      key('s', { metaKey: true, repeat: true })
      await act(() => new Promise((r) => setTimeout(r, 20)))
      expect(save).not.toHaveBeenCalled()
    })

    it('saves nothing on the repeats of a held Ctrl+S while folded', async () => {
      const save = saveApi()
      setup(null, READ, { cues: { save } })
      await ready()
      fireEvent.keyDown(editor(), { key: 'Enter' })
      await waitFor(() => expect(screen.getByTestId('cues-save')).toBeEnabled())
      fireEvent.keyDown(editor(), { key: 's', ctrlKey: true, repeat: true })
      await act(() => new Promise((r) => setTimeout(r, 20)))
      expect(save).not.toHaveBeenCalled()
    })

    it('leaves ⌘S to a field being typed in, as the other chords there', async () => {
      const save = saveApi()
      setup(null, READ, { cues: { save } })
      await maximize()
      key('m')
      await waitFor(() => expect(screen.getByTestId('cues-save')).toBeEnabled())
      const field = document.createElement('input')
      screen.getByTestId('cues-editor').append(field)
      field.focus()
      key('s', { metaKey: true })
      await Promise.resolve()
      expect(save).not.toHaveBeenCalled()
      field.remove()
    })
  })

  // On the last row the list has nowhere to go, yet stepping still focuses its row behind the
  // full editor, which would leave m, ⌘Z and Enter acting on a list the DJ cannot see.
  it('gives the keys back to the full editor after saving and moving on', async () => {
    const listRow = document.createElement('button')
    document.body.append(listRow)
    const onStepTrack = vi.fn(() => listRow.focus())
    setup(
      null,
      READ,
      { cues: { save: vi.fn<Api['cues']['save']>(async () => ({ skipped: [] })) } },
      undefined,
      {
        saveThen: 'next',
        onStepTrack,
      },
    )
    await maximize()
    key('m')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(onStepTrack).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('cues-editor')))
    listRow.remove()
  })

  const LANDED = { tracks: 1, changes: 0, cues: ['/m/g.wav'] }
  const saveOneMark = async (refused = false) => {
    let waiting: Awaited<ReturnType<Api['cues']['queued']>> = null
    const saveRekordboxCues = vi.fn<Api['cues']['save']>(async (reqs) => {
      if (refused) throw new Error('refused')
      waiting = { wanted: reqs[0].wanted, fingerprint: READ.fingerprint }
      return { skipped: [] }
    })
    setup(null, READ, {
      cues: { save: saveRekordboxCues, queued: vi.fn<Api['cues']['queued']>(async () => waiting) },
    })
    await maximize()
    key('m')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
  }

  // Undo, the title and the line of the last thing done stand beside these: each has its box from
  // the start, so the first mark of a track moves nothing in the heading.
  it('holds the room of the unsaved dot and of Discard while there is nothing to discard', async () => {
    setup()
    await maximize()
    const sizer = screen.getByTestId('cues-actions-sizer')
    expect(sizer).toHaveClass('invisible')
    expect([...sizer.children].slice(0, 3).map((c) => c.className)).toEqual([
      expect.stringContaining('h-1.5 w-1.5'),
      expect.stringContaining('h-8 w-8'),
      expect.stringContaining('h-8 w-8'),
    ])
    const boxes = () => [...screen.getByTestId('cues-actions').children]
    const before = boxes()
    const discardAt = before.length - 2
    expect(screen.queryByTestId('cues-undo')).toBeNull()
    expect(before[discardAt]).toHaveClass('h-8', 'w-8', 'shrink-0')
    key('m')
    const discard = screen.getByTestId('cues-undo')
    expect(discard).toHaveClass('h-8', 'w-8', 'shrink-0')
    expect(boxes()).toHaveLength(before.length)
    expect(boxes()[discardAt]).toBe(discard)
  })

  it('says Saved beside the Save button once rekordbox wrote the cues it sent and takes it away again, so the save is confirmed where it was asked and leaves no label behind', async () => {
    await saveOneMark()
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeDisabled())
    expect(screen.queryByTestId('cues-saved')).toBeNull()
    vi.useFakeTimers()
    try {
      act(() => {
        expect(claimCueSave('rekordbox', LANDED)).toBe(true)
      })
      expect(screen.getByTestId('cues-saved')).toHaveTextContent('Saved')
      expect(screen.getByTestId('cues-actions')).toContainElement(screen.getByTestId('cues-saved'))
      act(() => {
        vi.advanceTimersByTime(2000)
      })
      expect(screen.queryByTestId('cues-saved')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops answering for a save once the editor is closed, so cues that land later are announced instead of confirmed on a screen nobody sees', async () => {
    await saveOneMark()
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeDisabled())
    cleanup()
    expect(claimCueSave('rekordbox', LANDED)).toBe(false)
  })

  it('does not answer for a save that was refused, since nothing of it will land', async () => {
    await saveOneMark(true)
    await screen.findByTestId('cues-save-failed')
    expect(claimCueSave('rekordbox', LANDED)).toBe(false)
  })

  it('shows the grid waiting in the queue for rekordbox to close, as the grid it will write, without calling it unsaved', async () => {
    setup(null, READ, {
      cues: {
        queued: vi.fn<Api['cues']['queued']>(async () => ({
          wanted: [],
          fingerprint: READ.fingerprint,
          grid: { bpm: 120, anchorMs: 1 },
        })),
      },
    })
    await maximize()
    await waitFor(() => expect(bars()).toContain(2001))
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
  })

  it('re-sends a queued grid with the fingerprint it was queued on, so a grid moved in rekordbox since is still refused', async () => {
    const saveRekordboxCues = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    setup(
      null,
      { ...READ, gridFingerprint: 'g-now' },
      {
        cues: {
          save: saveRekordboxCues,
          queued: vi.fn<Api['cues']['queued']>(async () => ({
            wanted: [],
            fingerprint: READ.fingerprint,
            grid: { bpm: 120, anchorMs: 1 },
            gridFingerprint: 'g-queued',
          })),
        },
      },
    )
    await maximize()
    await waitFor(() => expect(bars()).toContain(2001))
    key('m')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(saveRekordboxCues.mock.calls[0][0][0]).toMatchObject({
      grid: { bpm: 120, anchorMs: 1 },
      gridFingerprint: 'g-queued',
    })
  })

  it('keeps a fixed slot over the overview for the off-grid bar, so it showing or going never shoves the waves', async () => {
    const offBeat = { ...READ, cues: [{ id: 'c1', ms: 31986, kind: 0, color: null }] }
    setup(null, offBeat)
    await maximize()
    const slot = screen.getByTestId('cues-notices')
    expect(slot.style.height).toBe('36px')
    expect(slot).toContainElement(screen.getByTestId('cues-offgrid'))
    fireEvent.click(screen.getByTestId('cues-offgrid-snap'))
    expect(screen.queryByTestId('cues-offgrid')).toBeNull()
    expect(screen.getByTestId('cues-notices').style.height).toBe('36px')
  })

  // The Auto mark suggestions arrive on every track opened without cues; in the toolbar, where
  // Auto mark was, they leave the slot over the waves alone, so nothing below them moves.
  it('brings the Auto mark suggestions into the toolbar, outside the slot over the waves', async () => {
    dropProposals.mockReturnValueOnce([{ ms: 64000, sure: true, quietBars: 8 }])
    const words = new Uint16Array(3000).fill((7 << 13) | (20 << 2))
    setup(null, READ, { cues: { waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => words) } })
    await maximize()
    const review = await screen.findByTestId('cues-auto-review')
    expect(screen.getByTestId('cues-toolbar')).toContainElement(review)
    expect(screen.getByTestId('cues-notices')).not.toContainElement(review)
    expect(screen.getByTestId('cues-notices').style.height).toBe('36px')
  })

  it('names the cue that misses its beat, jumps to it and brings it onto the beat', async () => {
    const offBeat = { ...READ, cues: [{ id: 'c1', ms: 31986, kind: 0, color: null }] }
    setup(null, offBeat)
    await maximize()
    expect(screen.getByTestId('cues-offgrid')).toHaveTextContent('14 ms')
    fireEvent.click(screen.getByTestId('cues-offgrid-go-31986'))
    expect(position()).toBe('0:31.9')
    fireEvent.click(screen.getByTestId('cues-offgrid-snap'))
    expect(screen.getByTestId('cue-wave-call-32000')).toBeInTheDocument()
    expect(screen.queryByTestId('cues-offgrid')).toBeNull()
    key('z', { metaKey: true })
    expect(screen.getByTestId('cue-wave-call-31986')).toBeInTheDocument()
  })

  it('also names it in the small editor, where the filter sends the DJ first', async () => {
    setup(null, { ...READ, cues: [{ id: 'c1', ms: 31986, kind: 0, color: null }] })
    await ready()
    expect(screen.getByTestId('cues-offgrid')).toBeInTheDocument()
  })

  it('says nothing for a cue inside the tolerance', async () => {
    setup(null, { ...READ, cues: [{ id: 'c1', ms: 31994, kind: 0, color: null }] })
    await ready()
    expect(screen.queryByTestId('cues-offgrid')).toBeNull()
  })

  it('paints the cues that miss their beat apart on both waves, so they are found at a glance', async () => {
    setup(null, {
      ...READ,
      cues: [
        { id: 'c1', ms: 31986, kind: 0, color: null },
        { id: 'h1', ms: 31986, kind: 1, color: 42 },
        { id: 'c2', ms: 64000, kind: 0, color: null },
      ],
    })
    await maximize()
    fireEvent.click(screen.getByTestId('cues-offgrid-go-31986'))
    expect(screen.getByTestId('cue-wave-call-31986')).toHaveAttribute('data-off-grid', 'true')
    expect(screen.getByTestId('cue-wave-hot-A')).toHaveAttribute('data-off-grid', 'true')
    expect(screen.getByTestId('cue-wave-call-64000')).toHaveAttribute('data-off-grid', 'false')
    expect(screen.getByTestId('cue-detail-call-31986')).toHaveAttribute('data-off-grid', 'true')
    expect(screen.getByTestId('cue-detail-hot-A')).toHaveAttribute('data-off-grid', 'true')
  })

  it('moves the grid instead of the cues when they all miss their beat by the same amount', async () => {
    setup(null, {
      ...READ,
      cues: [
        { id: 'c1', ms: 32108, kind: 0, color: null },
        { id: 'c2', ms: 64105, kind: 0, color: null },
      ],
    })
    await maximize()
    fireEvent.click(screen.getByTestId('cues-offgrid-shift-grid'))
    expect(screen.queryByTestId('cues-offgrid')).toBeNull()
    expect(screen.getByTestId('cue-wave-call-32108')).toBeInTheDocument()
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
  })

  it('offers only to move the cues in the small editor, where the grid is not edited', async () => {
    setup(null, {
      ...READ,
      cues: [
        { id: 'c1', ms: 32108, kind: 0, color: null },
        { id: 'c2', ms: 64105, kind: 0, color: null },
      ],
    })
    await ready()
    expect(screen.getByTestId('cues-offgrid')).toBeInTheDocument()
    expect(screen.queryByTestId('cues-offgrid-shift-grid')).toBeNull()
  })

  it('opens a zone at the playhead and moves only that zone', async () => {
    setup()
    await maximize()
    key('ArrowRight')
    fireEvent.click(screen.getByTestId('cues-grid-anchor'))
    key('ArrowRight', { altKey: true })
    expect(bars()).toContain(32005)
    key('ArrowLeft')
    expect(bars()).toContain(2000)
    expect(bars()).not.toContain(2005)
  })
})

describe('CuesSection while the track loads', () => {
  const never = <T,>() => vi.fn(() => new Promise<T>(() => {}))
  const reading: ApiOverrides = { cues: { trackCues: never<TrackCues>() } }
  const measuring: ApiOverrides = { cues: { surcoGrid: never<SurcoGrid | null>() } }
  const UNANALYSED: TrackCues = { ...READ, analysed: false, grid: [] }
  const blowUp = () => {
    const { result } = renderHook(() => useMaximizedSection())
    act(() => result.current.setMaximized('cues'))
  }

  it('opens full screen straight away, so the editor never drops to a folded header and then jumps into place', async () => {
    blowUp()
    setup(null, READ, reading)
    const skeleton = await screen.findByTestId('cues-skeleton')
    expect(skeleton).toHaveAttribute('data-maximized', 'true')
    expect(screen.queryByTestId('section-title')).toBeNull()
    expect(screen.getByTestId('cues-skeleton-strip')).toBeInTheDocument()
    expect(screen.getByTestId('cues-skeleton-detail')).toBeInTheDocument()
  })

  // The editor cuts in over the skeleton; rows the skeleton lacked dropped the wave there.
  it('holds the phrase and grid rows the editor has, so the wave stays put when the editor cuts in', async () => {
    blowUp()
    setup(null, READ, reading)
    await screen.findByTestId('cues-skeleton')
    expect(screen.getByTestId('cues-skeleton-phrases-row').style.height).toBe('20px')
    expect(screen.getByTestId('cues-skeleton-grid-row').style.height).toBe('20px')
  })

  it('shows the title and artist it already knows from the list instead of greying them out', async () => {
    blowUp()
    setup(null, READ, reading)
    expect(await screen.findByTestId('cues-skeleton-title')).toHaveTextContent('Pray')
    expect(screen.getByTestId('cues-skeleton-artist')).toHaveTextContent('Gowan')
  })

  it('keeps the restore button while it loads, so a slow track never traps the window full screen', async () => {
    blowUp()
    setup(null, READ, reading)
    await screen.findByTestId('cues-skeleton')
    const restore = screen.getByTestId('section-maximize')
    expect(restore).toHaveAccessibleName('Restore the section')
    fireEvent.click(restore)
    expect(screen.getByTestId('cues-skeleton')).toHaveAttribute('data-maximized', 'false')
  })

  it('stays silent while it only reads the track, the skeleton alone says it is on its way', async () => {
    blowUp()
    setup(null, READ, reading)
    await screen.findByTestId('cues-skeleton')
    expect(screen.queryByTestId('cues-measuring')).toBeNull()
  })

  it('says it is measuring the grid inside the full-screen skeleton, since that can take a few seconds', async () => {
    blowUp()
    setup(null, UNANALYSED, measuring)
    const note = await screen.findByTestId('cues-measuring')
    expect(screen.getByTestId('cues-skeleton')).toContainElement(note)
    expect(screen.getByTestId('cues-skeleton')).toHaveAttribute('data-maximized', 'true')
  })

  it('draws the folded editor in grey too, where the section used to stay empty', async () => {
    setup(null, READ, reading)
    const skeleton = await screen.findByTestId('cues-skeleton')
    expect(skeleton).toHaveAttribute('data-maximized', 'false')
    expect(screen.getByTestId('section-title')).toBeInTheDocument()
    expect(within(skeleton).getByTestId('cues-skeleton-strip')).toBeInTheDocument()
    expect(within(skeleton).getByTestId('cues-skeleton-detail')).toBeInTheDocument()
  })

  // In a narrow panel the editor's row breaks in two, and a skeleton drawn on one line dropped
  // every section below as the track was read. The save's word is what makes it break.
  it('draws the row under the folded wave with the room of the editor’s actions, so both break alike', async () => {
    setup(null, READ, reading)
    await screen.findByTestId('cues-skeleton')
    const actions = within(screen.getByTestId('cues-skeleton-row')).getByTestId(
      'cues-skeleton-actions',
    )
    expect(actions).toHaveTextContent('Save')
  })

  // The flow, Auto mark and Cuadrar take a line or two of the folded header: held only by a
  // short block, they pushed the wave and every section under it down as the track was read.
  it('holds the line of the folded header its controls will take, word for word', async () => {
    setup(null, READ, reading)
    await screen.findByTestId('cues-skeleton')
    const line = within(screen.getByTestId('cues-header-room')).getByTestId('cues-skeleton-line')
    expect(line).toHaveTextContent('Auto mark')
    expect(line).toHaveTextContent('Align')
    expect(line).toHaveAttribute('aria-hidden', 'true')
  })

  it('gives way to the real editor the moment the track arrives', async () => {
    let arrive: (read: TrackCues) => void = () => {}
    blowUp()
    setup(null, READ, {
      cues: {
        trackCues: vi.fn(
          () =>
            new Promise<TrackCues>((r) => {
              arrive = r
            }),
        ),
      },
    })
    await screen.findByTestId('cues-skeleton')
    act(() => arrive(READ))
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
    )
    expect(screen.queryByTestId('cues-skeleton')).toBeNull()
  })
})

describe('CuesSection skeleton handoff', () => {
  it('fades the waves and controls in while the surface stays put, so the box the skeleton already showed does not blink', async () => {
    let arrive: (read: TrackCues) => void = () => {}
    setup(null, READ, {
      cues: {
        trackCues: vi.fn(
          () =>
            new Promise<TrackCues>((r) => {
              arrive = r
            }),
        ),
      },
    })
    await screen.findByTestId('cues-skeleton')
    act(() => arrive(READ))
    await screen.findByTestId('cues-editor')
    for (const layer of [
      'cues-bars-layer',
      'cues-strip-layer',
      'cues-detail-layer',
      'cues-controls-layer',
    ])
      expect(screen.getByTestId(layer)).toHaveAttribute('data-arriving')
    expect(screen.getByTestId('cues-surface')).not.toHaveAttribute('data-arriving')
    expect(screen.getByTestId('cues-editor')).not.toHaveAttribute('data-arriving')
  })

  // Maximized, the skeleton already draws the cover, the title and the strip's box the
  // editor keeps, so a fade there would blink them: the editor cuts in as it always did.
  it('cuts the maximized editor in without a fade, and keeps it still once restored, so nothing blinks that the skeleton showed', async () => {
    let arrive: (read: TrackCues) => void = () => {}
    setup(null, READ, {
      cues: {
        trackCues: vi.fn(
          () =>
            new Promise<TrackCues>((r) => {
              arrive = r
            }),
        ),
      },
    })
    await screen.findByTestId('cues-skeleton')
    fireEvent.click(screen.getByTestId('section-maximize'))
    act(() => arrive(READ))
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
    )
    expect(document.querySelector('[data-arriving]')).toBeNull()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'false'),
    )
    expect(screen.getByTestId('cues-detail-layer')).not.toHaveAttribute('data-arriving')
  })

  // The cues are read while the section is folded, so opening it afterwards shows no
  // skeleton and the editor must not fade in as if it had just arrived.
  it('shows cues read while folded at once on opening, since no skeleton stood in for them', async () => {
    const { client, rerender } = setup(null, READ, {}, undefined, { open: false })
    await waitFor(() => expect(client.getQueryData(['rekordbox-track-cues', '103'])).toBeDefined())
    await waitFor(() =>
      expect(client.getQueryData(['rekordbox-queued-cues', '103'])).not.toBeUndefined(),
    )
    rerender({ open: true })
    await screen.findByTestId('cues-editor')
    expect(screen.getByTestId('cues-detail-layer')).not.toHaveAttribute('data-arriving')
  })
})

describe('CuesSection maximized replaced track', () => {
  it('a marked entry has no moved-cues notice, yet Reviewed stays in the notices', async () => {
    setup(null, READ, {
      replacedTracks: async () => [
        { newPath: '/m/g.wav', marked: true, replacedAt: 1, pending: ['rekordbox'] },
      ],
    })
    await maximize()
    await waitFor(() => within(screen.getByTestId('cues-notices')).getByTestId('cues-reviewed'))
    expect(screen.queryByTestId('cues-replaced-notice')).toBeNull()
    expect(screen.queryByTestId('cues-replaced-pill')).toBeNull()
  })

  it('a replaced track Surco marked in this program has no moved-cues notice, yet Reviewed stays in the notices', async () => {
    setup(null, READ, {
      replacedTracks: async () => [
        {
          newPath: '/m/g.wav',
          oldPath: '/m/g.mp3',
          replacedAt: 1,
          shift: { unmoved: 'noMatch' },
          pending: ['rekordbox'],
          markedIn: ['rekordbox'],
        },
      ],
    })
    await maximize()
    await waitFor(() => within(screen.getByTestId('cues-notices')).getByTestId('cues-reviewed'))
    expect(screen.queryByTestId('cues-replaced-notice')).toBeNull()
    expect(screen.queryByTestId('cues-replaced-pill')).toBeNull()
  })

  // A replaced track with a cue off its beat showed both notices one under the other, and
  // the slot grew under the DJ's hand, pushing the waves down. They share its one line.
  it('keeps the replaced notice and the off-grid bar on one line in the fixed slot', async () => {
    setup(
      null,
      { ...READ, cues: [{ id: 'c1', ms: 31986, kind: 0, color: null }] },
      {
        replacedTracks: async () => [
          {
            newPath: '/m/g.wav',
            oldPath: '/m/g.mp3',
            replacedAt: 1,
            shift: { unmoved: 'noMatch' },
            pending: ['rekordbox'],
          },
        ],
      },
    )
    await maximize()
    const slot = screen.getByTestId('cues-notices')
    await waitFor(() => within(slot).getByTestId('cues-replaced-notice'))
    expect(slot).toContainElement(screen.getByTestId('cues-offgrid'))
    expect(slot.style.height).toBe('36px')
  })

  // The why of an unmoved track is a warning the DJ acts on, so it reads as one: the same
  // amber notice as off-grid cues, above the wave, and not a grey line that passes for help.
  // The header's pill would only repeat it.
  it('warns of an unmoved track in the notices above the wave, not in the header', async () => {
    setup(null, READ, {
      replacedTracks: async () => [
        {
          newPath: '/m/g.wav',
          oldPath: '/m/g.mp3',
          replacedAt: 1,
          shift: { unmoved: 'noMatch' },
          pending: ['rekordbox'],
        },
      ],
    })
    await maximize()
    const notice = await waitFor(() =>
      within(screen.getByTestId('cues-notices')).getByTestId('cues-replaced-notice'),
    )
    expect(notice).toHaveAttribute('data-state', 'unmoved')
    expect(notice).toHaveTextContent("Surco couldn't compare the two files.")
    expect(screen.queryByTestId('cues-replaced-pill')).toBeNull()
  })

  // A moved track still waits for the DJ's ear, so it gets the same notice with what Surco
  // measured, and Reviewed is always found in the same place.
  it('tells a moved track by how far its cues went, in the same notice', async () => {
    setup(null, READ, {
      replacedTracks: async () => [
        {
          newPath: '/m/g.wav',
          oldPath: '/m/g.mp3',
          replacedAt: 1,
          shift: { moved: 12 },
          pending: ['rekordbox'],
        },
      ],
    })
    await maximize()
    const notice = await waitFor(() =>
      within(screen.getByTestId('cues-notices')).getByTestId('cues-replaced-notice'),
    )
    expect(notice).toHaveAttribute('data-state', 'moved')
    expect(notice).toHaveTextContent('+12 ms')
    expect(notice).toHaveTextContent('Cues moved to the new file.')
  })

  it('says in the notice that a lined file lines up, not just the pill word', async () => {
    setup(null, READ, {
      replacedTracks: async () => [
        {
          newPath: '/m/g.wav',
          oldPath: '/m/g.mp3',
          replacedAt: 1,
          shift: { lined: true },
          pending: ['rekordbox'],
        },
      ],
    })
    await maximize()
    const notice = await waitFor(() =>
      within(screen.getByTestId('cues-notices')).getByTestId('cues-replaced-notice'),
    )
    expect(notice).toHaveAttribute('data-state', 'lined')
    expect(notice).toHaveTextContent('The new file lines up with the old one.')
  })

  // The maximized editor is where the DJ checks the cues by ear; making them fold it back
  // just to close the review would break the flow at the very moment they are done.
  it('offers Reviewed in the maximized editor, so the DJ can close the review without leaving it', async () => {
    const reviewReplaced = vi.fn<Api['reviewReplaced']>(async () => null)
    setup(null, READ, {
      replacedTracks: async () => [
        {
          newPath: '/m/g.wav',
          oldPath: '/m/g.mp3',
          replacedAt: 1,
          shift: { moved: 0 },
          pending: ['rekordbox'],
        },
      ],
      reviewReplaced,
    })
    await maximize()
    const button = await waitFor(() =>
      within(screen.getByTestId('cues-replaced-notice')).getByTestId('cues-reviewed'),
    )
    fireEvent.click(button)
    await waitFor(() => expect(reviewReplaced).toHaveBeenCalledWith('/m/g.wav', undefined))
  })

  // A row of its own made the wave jump up the moment Reviewed was pressed. The notices
  // keep their height when the notice goes, so the editor below stays still.
  it('gives a replaced track no row above the toolbar, so Reviewed leaves the wave where it is', async () => {
    setup(null, READ, {
      replacedTracks: async () => [
        {
          newPath: '/m/g.wav',
          oldPath: '/m/g.mp3',
          replacedAt: 1,
          shift: { moved: 0 },
          pending: ['rekordbox'],
        },
      ],
    })
    await maximize()
    await waitFor(() => screen.getByTestId('cues-reviewed'))
    expect(screen.queryByTestId('cues-replaced-row')).toBeNull()
  })

  // Reviewed removes its own row, and with it the focused button. The keys must stay with the
  // open track: ⌘Z first takes back Reviewed, as its notice says, and once that is spent it
  // goes back to stepping the cue draft, never to the list behind the editor.
  it('keeps the keys in the maximized editor after Reviewed, so ⌘Z undoes Reviewed and then the cues', async () => {
    const entry: ReplacedEntry = {
      newPath: '/m/g.wav',
      oldPath: '/m/g.mp3',
      replacedAt: 1,
      shift: { moved: 0 },
      pending: ['rekordbox'],
    }
    let listed: ReplacedEntry[] = [entry]
    const restoreReplaced = vi.fn<Api['restoreReplaced']>(async () => {})
    setup(
      null,
      {
        ...READ,
        cues: [
          { id: 'l', ms: 32000, kind: 1, color: 1, loop: true },
          { id: 'h', ms: 64000, kind: 2, color: 1 },
        ],
      },
      {
        replacedTracks: async () => listed,
        reviewReplaced: async () => {
          listed = []
          return entry
        },
        restoreReplaced,
      },
    )
    await maximize()
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    expect(screen.queryByTestId('cue-wave-hot-B')).toBeNull()
    const reviewed = await waitFor(() => screen.getByTestId('cues-reviewed'))
    reviewed.focus()
    fireEvent.click(reviewed)
    await waitFor(() => expect(screen.queryByTestId('cues-reviewed')).toBeNull())
    expect(document.activeElement).toBe(editor())

    key('z', { metaKey: true })
    await waitFor(() => expect(restoreReplaced).toHaveBeenCalledWith(entry))
    expect(screen.queryByTestId('cue-wave-hot-B')).toBeNull()

    key('z', { metaKey: true })
    expect(screen.getByTestId('cue-wave-hot-B')).toBeInTheDocument()
    expect(restoreReplaced).toHaveBeenCalledOnce()
  })

  // ⌘Z takes back the DJ's last step. A cue edit made after Reviewed is that step, so ⌘Z
  // must undo the edit and leave the review closed, not reopen it behind their back.
  it('undoes a cue edit made after Reviewed with ⌘Z, leaving the review closed', async () => {
    const entry: ReplacedEntry = {
      newPath: '/m/g.wav',
      oldPath: '/m/g.mp3',
      replacedAt: 1,
      shift: { moved: 0 },
      pending: ['rekordbox'],
    }
    let listed: ReplacedEntry[] = [entry]
    const restoreReplaced = vi.fn<Api['restoreReplaced']>(async () => {})
    setup(
      null,
      {
        ...READ,
        cues: [
          { id: 'l', ms: 32000, kind: 1, color: 1, loop: true },
          { id: 'h', ms: 64000, kind: 2, color: 1 },
        ],
      },
      {
        replacedTracks: async () => listed,
        reviewReplaced: async () => {
          listed = []
          return entry
        },
        restoreReplaced,
      },
    )
    await maximize()
    const reviewed = await waitFor(() => screen.getByTestId('cues-reviewed'))
    fireEvent.click(reviewed)
    await waitFor(() => expect(screen.queryByTestId('cues-reviewed')).toBeNull())
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    expect(screen.queryByTestId('cue-wave-hot-B')).toBeNull()

    key('z', { metaKey: true })
    expect(screen.getByTestId('cue-wave-hot-B')).toBeInTheDocument()
    await act(async () => {})
    expect(restoreReplaced).not.toHaveBeenCalled()
  })
})

describe('CuesSection cue menus from the keyboard', () => {
  // The focus stayed on the wave while the menu opened, so a keyboard user saw the menu and
  // could reach none of it. It now takes the focus, the arrows walk it like every other menu
  // and keep away from the wave's own keys, and a disabled entry is not a stop.
  it('moves the focus into the mark menu and walks it with the arrows, Home and End', async () => {
    setup({ cueLettersByTime: true })
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    const mark = screen.getByTestId('cue-wave-hot-A')
    mark.focus()
    fireEvent.contextMenu(mark, { clientX: 100, clientY: 5 })
    const menu = screen.getByTestId('cues-menu')
    const windowKeys = vi.fn<(e: KeyboardEvent) => void>()
    window.addEventListener('keydown', windowKeys)
    expect(screen.getByTestId('cues-menu-delete')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('cues-menu-colour')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'End' })
    expect(screen.getByTestId('cues-menu-to-call')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('cues-menu-delete')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowUp' })
    expect(screen.getByTestId('cues-menu-to-call')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'Home' })
    expect(screen.getByTestId('cues-menu-delete')).toHaveFocus()
    window.removeEventListener('keydown', windowKeys)
    expect(windowKeys).not.toHaveBeenCalled()
    expect(screen.getByTestId('cue-wave-hot-A')).toBeInTheDocument()
  })

  // Like a macOS menu, the menu opens on its first entry even when the letters are full
  // and it is greyed: the keyboard user reads it is there, and picking it adds nothing.
  it('opens on the first entry even when it is disabled, which does nothing when picked', async () => {
    setup(null, {
      ...READ,
      cues: [1, 2, 3, 5, 6, 7, 8, 9].map((kind, i) => ({
        id: `h${kind}`,
        ms: 8000 * (i + 1),
        kind,
        color: 1,
      })),
    })
    await maximize()
    fireEvent.contextMenu(screen.getByTestId('cue-detail'), { clientX: 203, clientY: 40 })
    const marks = screen.getAllByTestId(/^cue-wave-hot-/).length
    const add = screen.getByTestId('cues-menu-add-hot')
    expect(add).toHaveAttribute('aria-disabled', 'true')
    expect(add).toHaveFocus()
    // jsdom does not turn Enter into a click: this checks no menu key handler acts, and the click below is what guards activation.
    fireEvent.keyDown(add, { key: 'Enter' })
    fireEvent.click(add)
    expect(screen.getByTestId('cues-menu')).toBeInTheDocument()
    expect(screen.getAllByTestId(/^cue-wave-hot-/)).toHaveLength(marks)
    const menu = screen.getByTestId('cues-menu')
    fireEvent.keyDown(menu, { key: 'End' })
    expect(screen.getByTestId('cues-menu-mark-drop')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(add).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('cues-menu-add-call')).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowUp' })
    expect(add).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'Home' })
    expect(add).toHaveFocus()
  })

  // The letter of a loop is locked: the arrows stop on it, but picking it moves nothing.
  it('stops the arrows on the letter of a loop, which does nothing when picked', async () => {
    setup(
      { cueLettersByTime: false },
      {
        ...READ,
        cues: [
          { id: 'a', ms: 64000, kind: 1, color: 1 },
          { id: 'l', ms: 120000, kind: 2, color: 1, loop: true },
        ],
      },
    )
    await maximize()
    fireEvent.contextMenu(screen.getByTestId('cue-wave-hot-A'), { clientX: 100, clientY: 5 })
    const menu = screen.getByTestId('cues-menu')
    const letterB = screen.getByTestId('cues-menu-letter-B')
    screen.getByTestId('cues-menu-letter-A').focus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(letterB).toHaveFocus()
    fireEvent.click(letterB)
    expect(screen.getByTestId('cues-menu')).toBeInTheDocument()
    expect(screen.getByTestId('cues-menu-letter-A')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByTestId('cues-menu-letter-C')).toHaveFocus()
  })

  // Opened over the wave, the menus have no place in the Tab order: Tab and Shift+Tab close
  // them without moving on, back on the mark or the wave they were opened from.
  it.each([
    ['Tab', false],
    ['Shift+Tab', true],
  ])('closes the mark menu on %s back on the mark', async (_name, shiftKey) => {
    setup({ cueLettersByTime: true })
    await maximize()
    seek(64000)
    fireEvent.click(screen.getByTestId('cues-pad-A'))
    const mark = screen.getByTestId('cue-wave-hot-A')
    mark.focus()
    fireEvent.contextMenu(mark, { clientX: 100, clientY: 5 })
    const carriedOn = fireEvent.keyDown(screen.getByTestId('cues-menu-delete'), {
      key: 'Tab',
      shiftKey,
    })
    expect(carriedOn).toBe(false)
    expect(screen.queryByTestId('cues-menu')).toBeNull()
    expect(screen.getByTestId('cue-wave-hot-A')).toHaveFocus()
  })

  it.each([
    ['Tab', false],
    ['Shift+Tab', true],
  ])('closes the add menu on %s back on the wave', async (_name, shiftKey) => {
    setup()
    await maximize()
    const wave = screen.getByTestId('cue-detail')
    wave.focus()
    const opener = document.activeElement
    fireEvent.contextMenu(wave, { clientX: 203, clientY: 40 })
    expect(screen.getByTestId('cues-menu-add-hot')).toHaveFocus()
    const carriedOn = fireEvent.keyDown(screen.getByTestId('cues-menu-add-hot'), {
      key: 'Tab',
      shiftKey,
    })
    expect(carriedOn).toBe(false)
    expect(screen.queryByTestId('cues-menu')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})

// A keystroke gets its menu on the next frame; a click keeps the pop.
describe('CuesSection list of keys menu entrance', () => {
  it('opens without the pop when a key opened it', async () => {
    setup()
    await maximize()
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('cues-keys'))
    expect(screen.getByTestId('cues-legend')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click opened it', async () => {
    setup()
    await maximize()
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('cues-keys'))
    expect(screen.getByTestId('cues-legend')).toHaveAttribute('data-bare', 'false')
  })
})
