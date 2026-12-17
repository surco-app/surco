// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { DropInput, DropProposal, DropTaste } from '../../../shared/autoCue'
import { CALLS_ONLY, type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import { hotCueColor } from '../../../shared/rekordboxCueColors'
import { TRAKTOR_CUE_COLOR } from '../../../shared/traktorContent'
import type { TrackCues } from '../../../shared/types'
import '../i18n'
import { startDraft } from '../../../shared/cueDraft'
import { resetEditorSections } from '../hooks/useEditorSections'
import { cueDraftKey, keepDraft, resetCueSession } from '../lib/cueSession'
import { SettingsProvider } from '../lib/settingsContext'
import { type ApiOverrides, installApi } from '../test/api'
import { saveAllItem } from '../test/cueSaveAll'
import { auditHeard } from '../test/heardGrid'
import { hoverTooltip } from '../test/tooltip'
import { CuesSection } from './CuesSection'

const dropProposals = vi.hoisted(() =>
  vi.fn<(input: DropInput, taste: DropTaste | null) => DropProposal[]>(),
)
vi.mock('../../../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/autoCue')>()
  return { ...actual, autoCue: { ...actual.autoCue, dropProposals } }
})

afterEach(cleanup)
afterEach(resetCueSession)
afterEach(resetEditorSections)

const KEPT: CueFlow[] = [MY_FLOW, ONE_AT_32, CALLS_ONLY]
const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const bar = (n: number) => n * 2000
const READ: TrackCues = {
  contentId: 'traktor:HD/:m/:e.wav',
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
  contentId = 'traktor:HD/:m/:e.wav',
  dropInput: Api['cues']['dropInput'] = async () => null,
  canSave = true,
  over: ApiOverrides = {},
  path = '/m/e.wav',
) {
  const saveRekordboxCues = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
  installApi({
    traktorCanSave: async () => canSave,
    ...over,
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async () => {
        if (read instanceof Error) throw read
        return read
      }),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) => {
        if (read instanceof Error) throw read
        return read
          ? Object.fromEntries(
              ids.map((id) => [id, { cues: read.cues, fingerprint: read.fingerprint }]),
            )
          : {}
      }),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      dropInput: vi.fn(dropInput),
      save: saveRekordboxCues,
      ...over.cues,
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine' }}>
        <CuesSection cue={{ contentId, path, label: 'Tengo' }} open onToggle={vi.fn()} />
      </SettingsProvider>
    </QueryClientProvider>,
  )
  return { saveRekordboxCues }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-wave')).toBeInTheDocument())
const markAt = (ms: number) => {
  fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: ms / 1000 })
  fireEvent.mouseUp(window, { clientX: ms / 1000 })
  fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
}

describe('CuesSection on a Traktor track', () => {
  it("measures Surco's own grid when Traktor has not analysed the track, as it does for rekordbox", async () => {
    const rekordboxSurcoGrid = vi.fn<Api['cues']['surcoGrid']>(async () => null)
    setup({ ...READ, analysed: false, grid: [] }, 'traktor:HD/:m/:e.wav', async () => null, true, {
      cues: {
        surcoGrid: rekordboxSurcoGrid,
      },
    })
    await waitFor(() => expect(rekordboxSurcoGrid).toHaveBeenCalledWith('traktor:HD/:m/:e.wav'))
  })

  it("never measures Surco's grid for an Engine DJ track Engine has not analysed", async () => {
    const rekordboxSurcoGrid = vi.fn<Api['cues']['surcoGrid']>(async () => null)
    setup(
      { ...READ, contentId: 'engine:4', analysed: false, grid: [] },
      'engine:4',
      async () => null,
      true,
      { cues: { surcoGrid: rekordboxSurcoGrid } },
    )
    await waitFor(() => expect(screen.getByTestId('cues-unanalysed')).toBeInTheDocument())
    expect(rekordboxSurcoGrid).not.toHaveBeenCalled()
  })

  it('saves to Traktor', async () => {
    setup()
    await ready()
    expect(screen.getByTestId('cues-save')).toHaveAccessibleName('Save to Traktor')
  })

  it('asks main for what to detect on, since Traktor keeps no phrases', async () => {
    const dropInput = vi.fn<Api['cues']['dropInput']>(async () => null)
    setup(READ, 'traktor:HD/:m/:e.wav', dropInput)
    await ready()
    fireEvent.click(screen.getByTestId('cues-auto-mark'))
    await waitFor(() => expect(dropInput).toHaveBeenCalledWith('traktor:HD/:m/:e.wav'))
  })

  it('says once, in the section help, how Traktor colours cues', async () => {
    setup()
    await ready()
    expect(screen.getByTestId('section-help')).toHaveTextContent(
      "Traktor colours each cue by its type. Surco saves them as normal cues, in blue, and leaves button 1 to Traktor's AutoGrid",
    )
  })

  it('keeps Auto mark and Save off until the collection is confirmed, saying where to set it', async () => {
    setup(READ, 'traktor:HD/:m/:e.wav', async () => null, false)
    await ready()
    await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeDisabled())
    expect(screen.getByTestId('cues-traktor-no-collection')).toHaveTextContent(
      'Choose your collection.nml in Settings → DJ software → Traktor so Surco can save',
    )
    markAt(bar(8))
    expect(screen.getByTestId('cues-save')).toBeDisabled()
  })

  // Where the DJ is when a save goes nowhere: a Traktor 4.4.0 reading the 4.0.2 folder never
  // saw one cue, and the editor said nothing. It names the collection Traktor uses.
  it('says when Traktor uses another collection than the one Surco saves to', async () => {
    const chosen = '/Users/dj/Traktor 4.4.0/collection.nml'
    const other = '/Users/dj/Traktor 4.0.2/collection.nml'
    const asked = vi.fn(async (path: string) => (path === chosen ? other : null))
    installApi({
      cues: {
        trackCues: vi.fn<Api['cues']['trackCues']>(async () => READ),
        queued: vi.fn<Api['cues']['queued']>(async () => null),
      },
      traktorCanSave: async () => true,
      traktorCollectionInUse: asked,
    })
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <SettingsProvider
          settings={{ cueFlows: KEPT, activeCueFlow: 'mine', traktorNmlPath: chosen }}
        >
          <CuesSection
            cue={{ contentId: 'traktor:HD/:m/:e.wav', path: '/m/e.wav', label: 'Tengo' }}
            open
            onToggle={vi.fn()}
          />
        </SettingsProvider>
      </QueryClientProvider>,
    )
    expect(await screen.findByTestId('cues-traktor-other-collection')).toHaveTextContent(other)
  })

  it('lets the DJ save as soon as the collection is confirmed in Settings, without restarting', async () => {
    let confirmed = false
    installApi({
      cues: {
        trackCues: vi.fn<Api['cues']['trackCues']>(async () => READ),
        queued: vi.fn<Api['cues']['queued']>(async () => null),
      },
      traktorCanSave: vi.fn(async () => confirmed),
    })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
    })
    const view = (traktorNmlPath: string) => (
      <QueryClientProvider client={client}>
        <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine', traktorNmlPath }}>
          <CuesSection
            cue={{ contentId: 'traktor:HD/:m/:e.wav', path: '/m/e.wav', label: 'Tengo' }}
            open
            onToggle={vi.fn()}
          />
        </SettingsProvider>
      </QueryClientProvider>
    )
    const { rerender } = render(view(''))
    await ready()
    await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeDisabled())
    confirmed = true
    rerender(view('/Users/dj/collection.nml'))
    await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeEnabled())
    expect(screen.queryByTestId('cues-traktor-no-collection')).not.toBeInTheDocument()
  })

  it('keeps Save disabled while the collection is unconfirmed, even with changes waiting', async () => {
    setup(READ, 'traktor:HD/:m/:e.wav', async () => null, false)
    await ready()
    markAt(bar(8))
    const save = screen.getByTestId('cues-save')
    expect(save).toBeDisabled()
    expect(save).toHaveAttribute('data-filled', 'true')
  })

  it('keeps the maximized Save disabled while the collection is unconfirmed, even with changes waiting', async () => {
    setup(READ, 'traktor:HD/:m/:e.wav', async () => null, false)
    await ready()
    markAt(bar(8))
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
    )
    const save = screen.getByTestId('cues-save')
    expect(save).toBeDisabled()
    expect(save).toHaveAttribute('data-filled', 'true')
  })

  it('saves the other libraries’ tracks from Save all but keeps a Traktor track back until the collection is confirmed', async () => {
    for (const id of ['103', '104'])
      keepDraft(
        id,
        cueDraftKey(id, 'f0', null),
        startDraft([{ ms: bar(16), kind: 1, color: 1 }], 'mine'),
        {
          path: `/m/${id}.wav`,
          label: id,
          fingerprint: 'f0',
        },
      )
    const { saveRekordboxCues } = setup(READ, 'traktor:HD/:m/:e.wav', async () => null, false)
    await ready()
    markAt(bar(8))
    const all = await saveAllItem()
    await waitFor(() => expect(all).not.toHaveAttribute('aria-disabled'))
    fireEvent.click(all)
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    const saved = saveRekordboxCues.mock.calls.flatMap(([reqs]) => reqs.map((r) => r.contentId))
    expect(saved.sort()).toEqual(['103', '104'])
  })

  // Traktor colours each cue by its type and keeps no colour of its own, so a colour
  // picked in Surco would never reach Traktor: the editor offers none and paints every
  // cue it adds, proposals included, in the blue Traktor shows a plain cue in.
  const traktorBlue = (() => {
    const probe = document.createElement('div')
    probe.style.backgroundColor = hotCueColor(TRAKTOR_CUE_COLOR)
    return probe.style.backgroundColor
  })()

  it('previews Auto mark in Traktor blue, not in the flow colours', async () => {
    dropProposals.mockReset().mockReturnValue([{ ms: bar(64), sure: true, quietBars: 8 }])
    const input: DropInput = { grid: GRID, phrases: [], words: new Uint16Array(3000) }
    setup(READ, 'traktor:HD/:m/:e.wav', async () => input)
    await ready()
    fireEvent.click(screen.getByTestId('cues-auto-mark'))
    await waitFor(() =>
      expect(screen.getAllByTestId(/^cue-wave-ghost-hot-/).length).toBeGreaterThan(0),
    )
    for (const mark of screen.getAllByTestId(/^cue-wave-ghost-hot-/))
      expect(mark.style.borderColor).toBe(traktorBlue)
  })

  it('offers no colour for a Traktor hot cue, from its button or its marker', async () => {
    setup()
    await ready()
    markAt(bar(64))
    const hot = await screen.findAllByTestId(/^cue-wave-hot-/)
    expect(hot[0].style.backgroundColor).toBe(traktorBlue)
    fireEvent.click(hot[0])
    await waitFor(() => expect(screen.getByTestId('cues-delete')).toBeInTheDocument())
    expect(screen.queryByTestId('cues-colour')).not.toBeInTheDocument()
    fireEvent.contextMenu(hot[0])
    expect(screen.queryByTestId('cues-menu-colour')).not.toBeInTheDocument()
  })

  it('offers no hot cue in the menu once the seven buttons Traktor has are taken', async () => {
    const seven = [1, 2, 3, 5, 6, 7, 8].map((kind, i) => ({
      id: `h${kind}`,
      ms: bar(10 + i * 10),
      kind,
      color: 1,
    }))
    setup({ ...READ, cues: seven })
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
    )
    fireEvent.contextMenu(screen.getByTestId('cue-wave'), { clientX: bar(5) / 1000, clientY: 30 })
    expect(screen.getByTestId('cues-menu-add-hot')).toHaveAttribute('aria-disabled', 'true')
  })

  it('says the CALLs stay in Surco, since Traktor has none', async () => {
    setup()
    await ready()
    markAt(bar(64))
    expect(await screen.findByTestId('cues-traktor-calls')).toHaveTextContent(
      'Traktor has no CALLs, so they are not saved. Only the hot cues reach Traktor',
    )
  })
  it('keeps the CALL note to Traktor’s own, never Engine DJ’s', async () => {
    setup()
    await ready()
    markAt(bar(64))
    await screen.findByTestId('cues-traktor-calls')
    expect(screen.queryByTestId('cues-engine-calls')).toBeNull()
  })

  it('opens no colour palette on a Traktor pad when maximized', async () => {
    setup({ ...READ, cues: [{ id: 'h1', ms: bar(10), kind: 1, color: 1 }] })
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
    )
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    expect(screen.queryByTestId('cues-pad-colours')).toBeNull()
  })

  it('edits the grid of a WAV, whose clock is the one Surco draws, but opens no zones here', async () => {
    setup({ ...READ, clockLeadMs: 0 })
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid')).toBeInTheDocument())
    expect(screen.getByTestId('cues-grid')).toHaveAttribute('aria-disabled', 'false')
    expect(screen.getByTestId('cues-grid-right')).toBeEnabled()
    expect(screen.getByTestId('cues-grid-anchor')).toBeDisabled()
  })

  it('greys out the grid row of a file whose clock in this program is not measured yet', async () => {
    const getGridFit = vi.fn<Api['cues']['gridFit']>(async () => ({ bpm: 120, firstMs: 0 }))
    setup(READ, undefined, undefined, true, {}, '/m/e.mp3')
    window.api.cues.gridFit = getGridFit
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid')).toBeInTheDocument())
    expect(screen.getByTestId('cues-grid')).toHaveAttribute('aria-disabled', 'true')
    expect(hoverTooltip(screen.getByTestId('cues-grid'))).toEqual(expect.stringMatching(/Surco/))
    expect(getGridFit).not.toHaveBeenCalled()
  })

  it('saves to Traktor the cues Auto carried onto the fitted beats, as in rekordbox', async () => {
    const cues = [{ id: 'h1', ms: bar(16), kind: 1, color: 1 }]
    const rekordboxGridFit = vi.fn<Api['cues']['gridFit']>(async () => ({
      bpm: 120,
      firstMs: 454,
    }))
    const { saveRekordboxCues } = setup(
      { ...READ, clockLeadMs: 0, cues },
      READ.contentId,
      async () => null,
      true,
      {
        cues: {
          gridFit: rekordboxGridFit,
          gridAudit: async (_id, beats) => auditHeard({ bpm: 120, firstMs: 454 }, beats),
        },
      },
    )
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    const [[req]] = saveRekordboxCues.mock.calls[0]
    expect(req.wanted?.map((c) => c.ms)).toEqual([bar(16) - 46])
  })
})
