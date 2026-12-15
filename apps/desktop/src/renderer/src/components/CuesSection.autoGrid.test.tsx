// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { DropInput, DropProposal, DropTaste } from '../../../shared/autoCue'
import { type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import type { CueQuantize } from '../../../shared/cueQuantize'
import type { GridFit } from '../../../shared/gridEdit'
import type { TrackCues } from '../../../shared/types'
import '../i18n'
import { resetEditorSections } from '../hooks/useEditorSections'
import { acceptAutoMarks } from '../lib/cueAutoMark'
import { resetCueSession } from '../lib/cueSession'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { auditHeard } from '../test/heardGrid'
import { CuesSection } from './CuesSection'

const dropProposals = vi.hoisted(() =>
  vi.fn<(input: DropInput, taste: DropTaste | null) => DropProposal[]>(),
)
vi.mock('../../../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/autoCue')>()
  return { ...actual, autoCue: { ...actual.autoCue, dropProposals } }
})

const KEPT: CueFlow[] = [MY_FLOW, ONE_AT_32]
const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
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
const LATE: GridFit = { bpm: 120, firstMs: 46 }
const STRETCHED: GridFit = { bpm: 121, firstMs: 46 }
const ON_BEAT: GridFit = { bpm: 120, firstMs: 0 }
const DROPS = [128000, 256000]

afterEach(() => {
  cleanup()
  resetEditorSections()
  resetCueSession()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  dropProposals.mockReset().mockReturnValue(DROPS.map((ms) => ({ ms, sure: true, quietBars: 8 })))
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
  contentId = '103',
  heard: GridFit = fit,
  grid = GRID,
  cueQuantize: CueQuantize = 'bar',
  cues: TrackCues['cues'] = [],
) {
  const dropInput = vi.fn<Api['cues']['dropInput']>(async () => ({
    grid,
    phrases: [],
    words: WORDS,
  }))
  const save = vi.fn<Api['cues']['save']>(async () => {})
  installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async () => ({
        ...READ,
        grid,
        cues,
        contentId,
        clockLeadMs: 0,
      })),
      dropInput,
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => WORDS),
      gridFit: vi.fn<Api['cues']['gridFit']>(async () => fit),
      gridAudit: vi.fn<Api['cues']['gridAudit']>(async (_id, beats) => auditHeard(heard, beats)),
      save,
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine', cueQuantize }}>
        <CuesSection
          cue={{ contentId, path: '/m/g.wav', label: 'Gowan' }}
          open
          onToggle={vi.fn()}
        />
      </SettingsProvider>
    </QueryClientProvider>,
  )
  return {
    save,
    dropInput,
    gridAudit: window.api.cues.gridAudit as ReturnType<typeof vi.fn<Api['cues']['gridAudit']>>,
  }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-detail')).toBeInTheDocument())
const toggle = () => screen.getByTestId('cues-auto-grid')
const suggest = async () => {
  await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeEnabled())
  fireEvent.click(screen.getByTestId('cues-auto-mark'))
  await screen.findByTestId('cues-auto-review')
}
const placed = () =>
  screen
    .queryAllByTestId(/^cue-wave-call-/)
    .map((el) => Number(el.dataset.testid?.replace('cue-wave-call-', '')))
    .sort((a, b) => a - b)
const undo = () => fireEvent.click(screen.getByTestId('cues-step-back'))

describe('the grid fix inside the Auto mark suggestions', () => {
  it('is offered, pressed, when the grid is off the kicks while suggestions wait', async () => {
    setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    expect(toggle()).toHaveAccessibleName('Fit the grid too')
    expect(screen.getByTestId('cues-auto-review')).toContainElement(toggle())
  })

  // The header is drawn flat: a toggle is a loose icon whose state is its colour, so a border
  // made it the last box in the row. Pressed it takes the warning colour, off it is faint.
  it('draws the toggle as a loose icon, its state in its colour alone', async () => {
    setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    expect(toggle().className).not.toMatch(/(^|\s)(bg-|border)/)
    expect(toggle()).toHaveClass('text-[var(--color-warn)]')
    fireEvent.click(toggle())
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    expect(toggle()).toHaveClass('text-fg-dim')
    expect(toggle().className).not.toMatch(/(^|\s)(bg-|border)/)
  })

  it('stays out of the bar when the grid is already on the kicks', async () => {
    setup(ON_BEAT)
    await ready()
    await suggest()
    await waitFor(() => expect(screen.getByTestId('cues-fit-grid')).toBeEnabled())
    expect(screen.queryByTestId('cues-auto-grid')).toBeNull()
  })

  it('fits the grid and then places the cues on the beats of the fitted grid with Accept', async () => {
    const { save } = setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).not.toContain(128000)
    const offset = placed()[0] % 500
    expect(offset).not.toBe(0)
    expect(placed().every((ms) => ms % 500 === offset)).toBe(true)
    expect(placed()).toEqual(expect.arrayContaining(DROPS.map((ms) => ms + offset)))
    expect(screen.getByTestId('cues-fit-grid')).not.toHaveAttribute('data-needs-fix')
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
    expect(save).not.toHaveBeenCalled()
  })

  it('takes two undos to go back, the cues first and then the grid', async () => {
    setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    undo()
    expect(placed()).toEqual([])
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
    undo()
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
  })

  it('does the same with Return', async () => {
    setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).not.toContain(128000)
  })

  // The audit and the fit are two measurements: when the audit hears the grid off but fitting
  // lands on the grid already there, Accept places the suggestions as a plain accept, with no
  // grid step in the undo history that changes nothing.
  it('places the suggestions in one step when fitting would leave the grid as it is', async () => {
    setup(ON_BEAT, '103', LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed()).toEqual(expect.arrayContaining(DROPS)))
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
    undo()
    expect(placed()).toEqual([])
    expect(screen.getByTestId('cues-step-back')).toBeDisabled()
  })

  it('leaves the grid alone when the DJ unpressed it', async () => {
    setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.click(toggle())
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    expect(placed().every((ms) => ms % 500 === 0)).toBe(true)
    expect(screen.getByTestId('cues-fit-grid')).toHaveAttribute('data-needs-fix', 'true')
  })

  it('places only the suggestions still on the bar, so one the DJ removed does not come back', async () => {
    setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.mouseEnter(screen.getByTestId('cue-wave-suggestion-hit-128000'))
    fireEvent.click(screen.getByTestId('cue-wave-suggestion-drop-128000'))
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toContain(256046)
    expect(placed()).not.toContain(128046)
    expect(placed()).not.toContain(128000)
  })

  it('carries the suggestions of a program that reads the audio without reading it again', async () => {
    const { dropInput } = setup(LATE, 'engine:4')
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    const reads = dropInput.mock.calls.length
    const proposed = dropProposals.mock.calls.length
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toEqual(expect.arrayContaining(DROPS.map((ms) => ms + 46)))
    expect(dropInput.mock.calls.length).toBe(reads)
    expect(dropProposals.mock.calls.length).toBe(proposed)
  })

  // A fit that moves the grid earlier carries a suggestion on the first beat to 0:00.000, a
  // position that reads as false: it must still be placed there, not dropped or moved.
  it('places a suggestion on the first beat at 0:00.000 when the fit moves the grid there', async () => {
    dropProposals.mockReturnValue([{ ms: 40, sure: true, quietBars: 8 }])
    setup(
      ON_BEAT,
      '103',
      ON_BEAT,
      GRID.map((b) => ({ ...b, ms: b.ms + 40 })),
    )
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toEqual([0])
  })

  it('keeps each suggestion on the same beat of the song when the fit changes the tempo', async () => {
    setup(STRETCHED)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    const beatOf = (n: number) => 46 + n * (60000 / 121)
    for (const n of [256, 512])
      expect(placed().some((ms) => Math.abs(ms - beatOf(n)) < 1)).toBe(true)
  })
})

describe('accepting from several tracks after the DJ moved the grid by hand', () => {
  // Over half a beat with the cues on beats, so the nearest beat of the moved grid is not the beat
  // the suggestion was found on.
  const MOVED_MS = 300
  const onBeats = () => setup(ON_BEAT, '103', ON_BEAT, GRID, 'beat')
  const batch = (onlySure = false) =>
    acceptAutoMarks(
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
      [{ contentId: '103', path: '/m/g.wav', label: 'Gowan' }],
      { cueFlows: KEPT, activeCueFlow: 'mine', cueQuantize: 'beat', cueLettersByTime: true },
      { onlySure },
    )
  const movedByHand = async () => {
    onBeats()
    await ready()
    await suggest()
    fireEvent.click(screen.getByTestId('section-maximize'))
    const right = await screen.findByTestId('cues-grid-right')
    for (let i = 0; i < MOVED_MS / 5; i++) fireEvent.click(right)
  }
  const leave = () => {
    cleanup()
    resetEditorSections()
  }

  // The list's Accept placed the suggestions on the beats of the grid as rekordbox had it, while
  // the editor puts them on the grid the DJ moved: the same track came out two different ways.
  // It mounts the editor twice and nudges the grid 60 times in each, 5 ms per click, to move it
  // past half a beat; that takes about 6 s on its own, over the default limit.
  it('places the cues where the editor would have placed them', async () => {
    await movedByHand()
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    const inTheEditor = placed()
    expect(inTheEditor).toEqual(expect.arrayContaining(DROPS.map((ms) => ms + MOVED_MS)))
    leave()
    resetCueSession()

    await movedByHand()
    leave()
    await batch()
    onBeats()
    await ready()
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toEqual(inTheEditor)
  }, 20_000)

  it('keeps the doubtful ones it leaves behind carried onto the moved grid', async () => {
    dropProposals.mockReturnValue([
      { ms: DROPS[0], sure: true, quietBars: 8 },
      { ms: DROPS[1], sure: false, quietBars: 1 },
    ])
    await movedByHand()
    leave()
    await batch(true)
    onBeats()
    await ready()
    await screen.findByTestId(`cue-wave-suggestion-hit-${DROPS[1] + MOVED_MS}`)
    expect(screen.queryByTestId(`cue-wave-suggestion-hit-${DROPS[1]}`)).toBeNull()
  })
})

// Accept with the grid toggle pressed fits the grid first. That fit goes through the very
// judgement of Auto: the suggestions land on the fitted grid only when it is an adjustment,
// and on the grid as it is otherwise, with the reason on the Auto button. Accept still accepts.
describe('Accept judging the grid fit it lays first', () => {
  const said = () => screen.getByTestId('cues-fit-grid-said')
  const accepted = async () => {
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
  }

  it('places the suggestions on the grid as it is when the fit does not read closer', async () => {
    const { save } = setup(LATE, '103', { bpm: 120, firstMs: 120 })
    await accepted()
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    expect(said()).toHaveTextContent('The adjustment does not improve it')
    expect(save).not.toHaveBeenCalled()
  })

  it('places the suggestions on the grid as it is when the fit would move a cue off its beat', async () => {
    const { save } = setup({ bpm: 120.6, firstMs: 46 }, '103', LATE, GRID, 'bar', [
      { id: 'c1', ms: 300000, kind: 1, color: 0 },
    ])
    await accepted()
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    expect(said()).toHaveTextContent(/A cue would move \d+ ms/)
    expect(save).not.toHaveBeenCalled()
  })

  it('places the suggestions on the grid as it is when Surco hears another tempo', async () => {
    const { save } = setup({ bpm: 121.5, firstMs: 46 }, '103', LATE, GRID, 'bar', [
      { id: 'c1', ms: 300000, kind: 1, color: 0 },
    ])
    await accepted()
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    expect(said()).toHaveTextContent('Surco hears 121.5 BPM and rekordbox says 120')
    expect(save).not.toHaveBeenCalled()
  })

  it('places the suggestions on the grid as it is when the fresh reading measures nothing', async () => {
    const { save, gridAudit } = setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    gridAudit.mockImplementation(async () => null)
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    expect(said()).toHaveTextContent('No beats to measure')
    expect(save).not.toHaveBeenCalled()
  })
})

// Suggestions on screen wait for the grid: Auto never saves over them, and a fit it does not
// back stays off the screen.
describe('Auto with suggestions on screen', () => {
  it('fits the grid without saving it when the fit is an adjustment', async () => {
    const { save } = setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(screen.getByTestId('cues-fit-grid')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-fit-grid'))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    await new Promise((r) => setTimeout(r, 50))
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByTestId('cues-auto-review')).toBeInTheDocument()
  })

  it('leaves the grid off the screen and saves nothing when the fit does not read closer', async () => {
    const { save } = setup(LATE, '103', { bpm: 120, firstMs: 120 })
    await ready()
    await suggest()
    await waitFor(() => expect(screen.getByTestId('cues-fit-grid')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-fit-grid'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-fit-grid-said')).toHaveTextContent(
        'The adjustment does not improve it',
      ),
    )
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByTestId('cues-auto-review')).toBeInTheDocument()
  })
})
