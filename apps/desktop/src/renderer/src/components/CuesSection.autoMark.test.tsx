// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { DropInput, DropProposal, DropTaste } from '../../../shared/autoCue'
import { startDraft } from '../../../shared/cueDraft'
import { type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import type { CueProfile } from '../../../shared/cueProfile'
import { type ProposalRefusal, refusalTrackOf } from '../../../shared/proposalRefusals'
import type { QueuedCues, Settings, TrackCues } from '../../../shared/types'
import { resetEditorSections } from '../hooks/useEditorSections'
import i18n from '../i18n'
import type { CueActions } from '../lib/commands'
import { autoMarkTracks } from '../lib/cueAutoMark'
import {
  autoMarkAnswered,
  autoMarkOf,
  keepAutoMark,
  keepDraft,
  resetCueSession,
  unsavedCueTracks,
} from '../lib/cueSession'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { saveAllItem } from '../test/cueSaveAll'
import { savedRead } from '../test/savedRead'
import { hoverTooltip } from '../test/tooltip'
import { turnDown } from '../test/turnDown'
import { CuesSection } from './CuesSection'
import {
  AUTO_BOX,
  FLOW_LINE,
  FLOW_PICKER,
  FLOW_PICKER_ROOM,
  FLOW_PICKER_WHOLE,
} from './flowPickerRoom'

const recordCueEdits = vi.hoisted(() => vi.fn())
vi.mock('../lib/cueTasteEdits', () => ({ recordCueEdits }))
const forgetCoveredRefusals = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../lib/proposalRefusals', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/proposalRefusals')>()),
  forgetCoveredRefusals,
}))

const dropProposals = vi.hoisted(() =>
  vi.fn<(input: DropInput, taste: DropTaste | null) => DropProposal[]>(),
)
vi.mock('../../../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/autoCue')>()
  return { ...actual, autoCue: { ...actual.autoCue, dropProposals } }
})

const sure = (ms: number, quietBars = 8): DropProposal => ({ ms, sure: true, quietBars })
const doubt = (ms: number, quietBars = 1): DropProposal => ({ ms, sure: false, quietBars })
const found = (...ms: number[]): DropProposal[] => ms.map((m) => sure(m))

const KEPT: CueFlow[] = [MY_FLOW, ONE_AT_32]
const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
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

afterEach(() => {
  cleanup()
  resetEditorSections()
  resetCueSession()
})

beforeEach(() => {
  dropProposals.mockReset().mockReturnValue(found(bar(64), bar(128)))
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

function setup({
  read = READ,
  words = WORDS,
  settings = {},
  actionsRef,
  profile = null,
  platform = 'darwin',
  queued = null,
  refusals = [],
}: {
  queued?: QueuedCues | null
  refusals?: ProposalRefusal[] | Promise<ProposalRefusal[]>
  platform?: 'darwin' | 'win32'
  profile?: CueProfile | null
  read?: TrackCues
  words?: Uint16Array | null
  settings?: Partial<Settings>
  actionsRef?: { current: CueActions | null }
} = {}) {
  // The program takes each save: the editor counts one only once the track reads as saved.
  const saved = new Map<string, TrackCues>()
  const saveRekordboxCues = vi.fn<Api['cues']['save']>(async (reqs) => {
    for (const r of reqs) saved.set(r.contentId, savedRead({ ...read, contentId: r.contentId }, r))
    return { skipped: [] }
  })
  const settle = vi.fn<Api['cues']['settle']>(async () => {})
  installApi({
    platform,
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(
        async (id) => saved.get(id) ?? { ...read, contentId: id },
      ),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(
          ids.map((id) => [id, { cues: read.cues, fingerprint: read.fingerprint }]),
        ),
      ),
      queued: vi.fn<Api['cues']['queued']>(async () => queued),
      waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => words),
      save: saveRekordboxCues,
      settle,
    },
    cueProfile: vi.fn<Api['cueProfile']>(async () => ({
      profile,
      edits: { count: 0, sinceLearn: 0, corrected: 0 },
      marked: 0,
    })),
    cueRefusals: vi.fn<Api['cueRefusals']>(async () => refusals),
    refuseProposal: vi.fn<Api['refuseProposal']>(async () => {}),
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (cue = { contentId: '103', path: '/m/g.wav', label: 'Gowan' }) => (
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine', ...settings }}>
        <CuesSection cue={cue} open onToggle={vi.fn()} actionsRef={actionsRef} />
      </SettingsProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(tree())
  return {
    saveRekordboxCues,
    settle,
    changeTrack: (cue: { contentId: string; path: string; label: string }) => rerender(tree(cue)),
  }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-detail')).toBeInTheDocument())
const autoButton = () => screen.getByTestId('cues-auto-mark')
const wordsLoaded = () =>
  waitFor(() =>
    expect(
      screen.queryByTestId('cues-auto-review') ?? screen.getByTestId('cues-auto-mark'),
    ).toBeEnabled(),
  )
const seekStrip = (ms: number) => {
  fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: ms / 1000 })
  fireEvent.mouseUp(window, { clientX: ms / 1000 })
}
const proposals = () =>
  screen.queryAllByTestId(/^cue-wave-proposal-/).map((el) => el.dataset.testid)
const realMarks = () => screen.queryAllByTestId(/^cue-wave-(hot|call)-/)
const calls = () =>
  screen
    .queryAllByTestId(/^cue-wave-call-/)
    .map((el) => el.dataset.testid)
    .sort()
const pressAutoMark = async () => {
  await wordsLoaded()
  fireEvent.click(autoButton())
}
const ghostCalls = () =>
  screen
    .queryAllByTestId(/^cue-wave-ghost-call-/)
    .map((el) => el.dataset.testid)
    .sort()
const openFull = async () => {
  fireEvent.click(screen.getByTestId('section-maximize'))
  await waitFor(() =>
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
  )
}
// Suggestions to review reach a track on their own: kept for it by a batch, or found as it
// opens in full screen. Auto mark places what it finds, so it never leaves any to review.
const suggested = (list = found(bar(64), bar(128))) =>
  keepAutoMark('103', { kind: 'proposed', proposals: list })
const reviewing = async () => {
  await wordsLoaded()
  await screen.findByTestId('cues-auto-review')
}

describe('Auto marcar', () => {
  it('proposes nothing until the DJ asks, so the wave stays clean', async () => {
    setup()
    await ready()
    await wordsLoaded()
    expect(dropProposals).not.toHaveBeenCalled()
    expect(proposals()).toEqual([])
    expect(autoButton()).toHaveTextContent('Auto mark')
  })

  it('sits in the section header next to the flow menu while folded', async () => {
    setup()
    await ready()
    expect(screen.getByTestId('cues-flow-menu')).toContainElement(autoButton())
    expect(screen.getByTestId('cues-surface')).not.toContainElement(autoButton())
  })

  it('reads the track’s grid, phrases and detailed wave, what the detector was measured on', async () => {
    setup()
    await ready()
    await pressAutoMark()
    expect(dropProposals).toHaveBeenCalledWith(
      { grid: READ.grid, phrases: READ.phrases, words: WORDS },
      null,
    )
  })

  it.each([
    ['folded', async () => {}],
    ['full screen', async () => openFull()],
  ])(
    'places what it finds at once, sure and doubtful, since pressing it is already asking for the marks, %s',
    async (_, layout) => {
      dropProposals.mockReturnValue([sure(bar(64)), doubt(bar(128))])
      const { saveRekordboxCues } = setup({ settings: { cueAutoMarkOnOpen: false } })
      await ready()
      await layout()
      await pressAutoMark()
      await waitFor(() =>
        expect(calls()).toEqual(
          expect.arrayContaining([`cue-wave-call-${bar(64)}`, `cue-wave-call-${bar(128)}`]),
        ),
      )
      expect(screen.queryByTestId('cues-auto-review')).toBeNull()
      expect(screen.queryByTestId('cues-auto-accept')).toBeNull()
      expect(saveRekordboxCues).not.toHaveBeenCalled()
      expect(autoMarkAnswered('103')).toBe(true)
    },
  )

  it('takes the whole press back with one undo', async () => {
    setup()
    await ready()
    await pressAutoMark()
    await waitFor(() => expect(realMarks().length).toBeGreaterThan(0))
    fireEvent.click(screen.getByTestId('cues-step-back'))
    expect(realMarks()).toHaveLength(0)
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
  })

  // rekordbox shows only the first 10 CALLs of a track: where Accept could not place them, the
  // press leaves them waiting for an answer rather than losing them.
  it('leaves what it finds proposed when no CALL fits, as Accept would', async () => {
    const loops = Array.from({ length: 10 }, (_, i) => ({
      id: `l${i}`,
      ms: bar(150 + i * 4),
      kind: 0,
      color: null,
      loop: true,
    }))
    setup({ read: { ...READ, cues: loops } })
    await ready()
    await pressAutoMark()
    expect(await screen.findByTestId('cues-auto-review')).toBeInTheDocument()
    expect(screen.getByTestId('cues-auto-accept')).toHaveAttribute('aria-disabled', 'true')
  })

  it('keeps what it could not place for the track when the DJ moves to another and comes back', async () => {
    const loops = Array.from({ length: 10 }, (_, i) => ({
      id: `l${i}`,
      ms: bar(150 + i * 4),
      kind: 0,
      color: null,
      loop: true,
    }))
    const { changeTrack } = setup({ read: { ...READ, cues: loops } })
    await ready()
    await pressAutoMark()
    await screen.findByTestId('cues-auto-review')
    changeTrack({ contentId: '104', path: '/m/h.wav', label: 'Other' })
    await waitFor(() => expect(proposals()).toEqual([]))
    changeTrack({ contentId: '103', path: '/m/g.wav', label: 'Gowan' })
    await waitFor(() =>
      expect(proposals()).toEqual([
        `cue-wave-proposal-${bar(64)}`,
        `cue-wave-proposal-${bar(128)}`,
      ]),
    )
  })

  it('places CALLs in Manual', async () => {
    setup({ settings: { activeCueFlow: 'manual' } })
    await ready()
    await pressAutoMark()
    await waitFor(() =>
      expect(calls()).toEqual([`cue-wave-call-${bar(64)}`, `cue-wave-call-${bar(128)}`]),
    )
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
  })

  it('detects with what Surco learned of the DJ’s marking', async () => {
    const taste = { trees: [[[0.5]]], picking: { threshold: 0, spacingBars: 16, maxDrops: 2 } }
    setup({ profile: { taste } as unknown as CueProfile })
    await ready()
    await waitFor(() => expect(window.api.cueProfile).toHaveBeenCalled())
    await pressAutoMark()
    await waitFor(() => expect(dropProposals.mock.calls.at(-1)?.[1]).toEqual(taste))
  })

  // The line says «it breaks here» already: a sure one shows its time alone, a doubtful one its
  // time between question marks, and the whole question is still what a screen reader hears.
  it('draws a sure proposal with a solid line and a doubtful one dashed, asking only about the doubtful', async () => {
    suggested([sure(bar(64)), doubt(bar(96))])
    setup()
    await ready()
    await reviewing()
    expect(screen.getByTestId(`cue-wave-proposal-${bar(64)}`)).toHaveAttribute('data-sure', 'true')
    expect(screen.getByTestId(`cue-wave-proposal-${bar(96)}`)).toHaveAttribute('data-sure', 'false')
    seekStrip(bar(64))
    expect(screen.getByTestId(`cue-proposal-${bar(64)}`)).toHaveAttribute('data-sure', 'true')
    expect(screen.getByTestId(`cue-proposal-${bar(64)}`)).not.toHaveClass('border-dashed')
    expect(screen.getByTestId(`cue-proposal-time-${bar(64)}`)).toHaveTextContent(/^2:08$/)
    expect(screen.getByTestId(`cue-proposal-${bar(64)}`)).toHaveAccessibleName('Breaks here 2:08')
    seekStrip(bar(96))
    expect(screen.getByTestId(`cue-proposal-${bar(96)}`)).toHaveClass('border-dashed')
    expect(screen.getByTestId(`cue-proposal-time-${bar(96)}`)).toHaveTextContent(/^3:12\?$/)
    expect(screen.getByTestId(`cue-proposal-${bar(96)}`)).toHaveAccessibleName(
      'Does it break here? 3:12',
    )
  })

  // Folded, the zoomed wave is short and its labels close together: the line saying what was
  // heard before a proposal hangs under the one the pointer or the keyboard is on, laid over the
  // wave, so it pushes nothing.
  it('says under the proposal pointed at what it heard before it, folded', async () => {
    suggested([sure(bar(64), 8), doubt(bar(96), 0)])
    setup()
    await ready()
    await reviewing()
    seekStrip(bar(64))
    const why = screen.getByTestId(`cue-proposal-why-${bar(64)}`)
    expect(why).toHaveTextContent(/^after 8 bars of weak bass$/)
    expect(screen.getByTestId(`cue-proposal-${bar(64)}`)).toContainElement(why)
    expect(why).toHaveClass(
      'absolute',
      'top-full',
      'invisible',
      'group-hover:visible',
      'group-focus-within:visible',
    )
    expect(screen.getByTestId(`cue-proposal-${bar(64)}`)).toHaveClass('group')
    seekStrip(bar(96))
    expect(screen.getByTestId(`cue-proposal-why-${bar(96)}`)).toHaveTextContent(
      /^no bass break before$/,
    )
  })

  // Full screen has the room, and the DJ reviewing there reads every reason at a glance, as
  // they always could: it sits in each label, after the time, and needs no pointer.
  it('says in full screen what it heard before each proposal, always, inside its label', async () => {
    dropProposals.mockReturnValue([sure(bar(64), 8), doubt(bar(96), 0)])
    setup()
    await ready()
    await openFull()
    await reviewing()
    seekStrip(bar(64))
    const why = screen.getByTestId(`cue-proposal-why-${bar(64)}`)
    expect(why).toHaveTextContent(/^· after 8 bars of weak bass$/)
    expect(screen.getByTestId(`cue-proposal-time-${bar(64)}`).nextElementSibling).toBe(why)
    expect(why.className).not.toMatch(/(^|\s)(invisible|absolute)(\s|$)/)
    seekStrip(bar(96))
    expect(screen.getByTestId(`cue-proposal-why-${bar(96)}`)).toHaveTextContent(
      /^· no bass break before$/,
    )
  })

  // An engine that never listened for the bass leaves the measure out: no line claims there
  // was no break before, in either editor, and the proposal is drawn as any other.
  it.each([
    ['folded', async () => {}],
    ['full screen', async () => openFull()],
  ])('gives no reason for a proposal whose bass was never measured, %s', async (_, layout) => {
    suggested([{ ms: bar(64), sure: false }])
    setup()
    await ready()
    await layout()
    await reviewing()
    seekStrip(bar(64))
    expect(screen.getByTestId(`cue-proposal-${bar(64)}`)).toHaveAttribute('data-sure', 'false')
    expect(screen.getByTestId(`cue-proposal-time-${bar(64)}`)).toHaveTextContent(/^2:08\?$/)
    expect(screen.queryByTestId(`cue-proposal-why-${bar(64)}`)).toBeNull()
  })

  // Removing is what the DJ does most: its ✕ comes first and is the larger target, its zone
  // reaching no higher than the lane where the DJ's own cues are pressed.
  it('puts remove before accept on each proposal and makes it the larger target', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    seekStrip(bar(64))
    const remove = screen.getByTestId(`cue-proposal-drop-${bar(64)}`)
    const accept = screen.getByTestId(`cue-proposal-accept-${bar(64)}`)
    expect(remove.compareDocumentPosition(accept) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(remove).toHaveClass('h-5', 'w-5', 'after:-inset-1')
    expect(accept).toHaveClass('h-4', 'w-4', 'after:-inset-0.5')
    expect(remove).toHaveAccessibleName('Remove')
  })

  it('draws each proposal over both waves and asks with its time where the zoomed wave shows it', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(64)}`, `cue-wave-proposal-${bar(128)}`])
    seekStrip(bar(64))
    expect(screen.getByTestId(`cue-detail-proposal-${bar(64)}`)).toBeInTheDocument()
    expect(screen.getByTestId(`cue-proposal-${bar(64)}`)).toHaveAccessibleName('Breaks here 2:08')
    expect(screen.queryByTestId(`cue-proposal-${bar(128)}`)).toBeNull()
  })

  // A grid can start beats before the music, and a CALL there starts the deck on nothing.
  it('marks no break heard before the track starts to sound', async () => {
    dropProposals.mockReturnValue(found(bar(1), bar(64)))
    setup({ read: { ...READ, soundFromMs: bar(2) } })
    await ready()
    await pressAutoMark()
    await waitFor(() => expect(calls()).toContain(`cue-wave-call-${bar(64)}`))
    expect(calls()).not.toContain(`cue-wave-call-${bar(1)}`)
  })

  it('shows what the active flow would place on every proposal as ghosts, and places nothing yet', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    expect(ghostCalls()).toEqual(
      expect.arrayContaining([`cue-wave-ghost-call-${bar(64)}`, `cue-wave-ghost-call-${bar(128)}`]),
    )
    expect(realMarks()).toHaveLength(0)
    expect(screen.getByTestId('cues-step-back')).toBeDisabled()
  })

  // Reviewing the suggestions means looking at the waves: the pointer crossing the zoomed wave
  // swapped them for the preview of placing a drop by hand there, so they seemed to show only
  // once the pointer left. While suggestions wait for an answer they stay what is drawn.
  it.each([
    ['folded', async () => {}],
    ['full screen', async () => openFull()],
  ])(
    'keeps the suggestions drawn while the pointer crosses the zoomed wave, %s',
    async (_, layout) => {
      suggested()
      setup()
      await ready()
      await layout()
      await reviewing()
      const shown = ghostCalls()
      expect(shown.length).toBeGreaterThan(0)
      fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: 300 })
      expect(ghostCalls()).toEqual(shown)
    },
  )

  // As wide as its name, picking a flow with a longer one wrapped Auto mark or Cuadrar onto
  // another line of the header and moved the wave 40 px; the menu then closed under the DJ's
  // next click as the line settled. The name that does not fit ends in an ellipsis instead.
  it.each([
    ['folded', async () => {}, FLOW_PICKER_ROOM.folded],
    ['full screen', async () => openFull(), FLOW_PICKER_ROOM.full],
  ])('keeps the flow picker at one width whatever flow is picked, %s', async (_, layout, room) => {
    setup()
    await ready()
    await layout()
    const box = () => screen.getByTestId('cues-flow-box')
    const width = box().style.getPropertyValue('--flow-picker')
    expect(box()).toHaveClass(...room.split(' '))
    expect(screen.getByTestId('cues-flow')).toHaveClass('w-full')
    fireEvent.click(screen.getByTestId('cues-flow'))
    fireEvent.click(screen.getByTestId('cues-flow-option-one-at-32'))
    expect(box().style.getPropertyValue('--flow-picker')).toBe(width)
    expect(box()).toHaveClass(...room.split(' '))
    expect(screen.getByTestId('cues-flow')).toHaveAccessibleName('Flow: One cue at 32')
  })

  // The name is said again only where the button cuts it: a tooltip over a name read whole
  // is noise.
  it('names the flow in a tooltip only when its button cuts the name', async () => {
    setup()
    await ready()
    fireEvent.click(screen.getByTestId('cues-flow'))
    fireEvent.click(screen.getByTestId('cues-flow-option-one-at-32'))
    const box = screen.getByTestId('cues-flow-box')
    expect(hoverTooltip(box)).toBeNull()
    const label = screen.getByTestId('cues-flow-label')
    Object.defineProperty(label, 'scrollWidth', { configurable: true, value: 120 })
    Object.defineProperty(label, 'clientWidth', { configurable: true, value: 40 })
    expect(hoverTooltip(box)).toBe('One cue at 32')
  })

  // Picking hands the focus back to the button before the new name is drawn, and the focus
  // asked whether the old name was cut: right after a cut one, a whole name showed its tooltip
  // until the next pick. It asks again once the new name is laid out.
  it('drops the flow’s tooltip once the name picked after a cut one shows whole', async () => {
    setup()
    await ready()
    const label = screen.getByTestId('cues-flow-label')
    Object.defineProperty(label, 'clientWidth', { configurable: true, value: 40 })
    Object.defineProperty(label, 'scrollWidth', {
      configurable: true,
      get: () => (label.textContent === 'One cue at 32' ? 120 : 40),
    })
    const pick = (value: string) => {
      fireEvent.click(screen.getByTestId('cues-flow'))
      fireEvent.click(screen.getByTestId(`cues-flow-option-${value}`))
    }
    pick('one-at-32')
    pick('mix-in-32')
    expect(label).toHaveTextContent('Mix in 32')
    expect(screen.getByTestId('cues-flow')).toHaveFocus()
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  // The other way round: right after a whole name, the focus asked about it and kept the tooltip
  // down, and the cut name picked never showed it until the next hover. Asked again once the cut
  // name is laid out, it shows as a focus on the button would show it.
  it('shows the flow’s tooltip once the name picked after a whole one shows cut', async () => {
    setup()
    await ready()
    const label = screen.getByTestId('cues-flow-label')
    Object.defineProperty(label, 'clientWidth', { configurable: true, value: 40 })
    Object.defineProperty(label, 'scrollWidth', {
      configurable: true,
      get: () => (label.textContent === 'One cue at 32' ? 120 : 40),
    })
    fireEvent.click(screen.getByTestId('cues-flow'))
    fireEvent.keyDown(screen.getByTestId('cues-flow-option-one-at-32'), { key: 'Enter' })
    fireEvent.click(screen.getByTestId('cues-flow-option-one-at-32'))
    expect(screen.getByTestId('cues-flow')).toHaveFocus()
    expect(screen.getByRole('tooltip')).toHaveTextContent(/^One cue at 32$/)
  })

  it('keeps the flow’s tooltip down when the cut name was picked with the mouse, which is no longer over the button', async () => {
    setup()
    await ready()
    const label = screen.getByTestId('cues-flow-label')
    Object.defineProperty(label, 'clientWidth', { configurable: true, value: 40 })
    Object.defineProperty(label, 'scrollWidth', {
      configurable: true,
      get: () => (label.textContent === 'One cue at 32' ? 120 : 40),
    })
    fireEvent.click(screen.getByTestId('cues-flow'))
    fireEvent.pointerDown(screen.getByTestId('cues-flow-option-one-at-32'))
    fireEvent.click(screen.getByTestId('cues-flow-option-one-at-32'))
    expect(screen.getByTestId('cues-flow')).toHaveFocus()
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  // At a 1280 px window the folded header is 393 px, and with a picker of fixed width Cuadrar
  // dropped to a second line and the wave 40 px with it. From 393 px the line holds: Auto mark's
  // box and Cuadrar keep their widths, and only the picker gives way, down to its floor.
  it('keeps the folded header on one line by letting only the flow picker give way', async () => {
    setup()
    await ready()
    const line = screen.getByTestId('cues-flow-menu')
    expect(line).toHaveClass(...FLOW_LINE.folded.split(' '))
    expect(line).not.toHaveClass('flex-nowrap')
    const picker = screen.getByTestId('cues-flow-box')
    expect(picker).toHaveClass('shrink', `min-w-[${FLOW_PICKER.floor}px]`)
    expect(picker).not.toHaveClass('shrink-0')
    expect(screen.getByTestId('cues-auto-box')).toHaveClass('shrink-0')
    expect(screen.getByTestId('cues-fit-grid-control')).toHaveClass('shrink-0')
    expect(line.children).toHaveLength(2)
    expect(screen.getByTestId('cues-flow-pair').children).toHaveLength(2)
  })

  // Under the header where the line holds, the flow and Auto marcar keep a row together and
  // only Cuadrar goes to the next one, from a header each language's Auto marcar sets.
  it('keeps the flow and Auto mark together on the folded line, by the language', async () => {
    setup()
    await ready()
    const pair = () => screen.getByTestId('cues-flow-pair')
    expect(pair()).toContainElement(screen.getByTestId('cues-flow-box'))
    expect(pair()).toContainElement(screen.getByTestId('cues-auto-box'))
    expect(pair()).not.toContainElement(screen.getByTestId('cues-fit-grid'))
    expect(pair()).toHaveClass('max-w-full', 'flex-wrap', '@[245px]:flex-nowrap')
    try {
      await act(() => i18n.changeLanguage('de'))
      expect(pair()).toHaveClass('@[251px]:flex-nowrap')
    } finally {
      await act(() => i18n.changeLanguage('en'))
    }
  })

  // Each language gets the room its own Auto marcar and Cuadrar leave on the folded line, not
  // the room Catalan's long word leaves, so Spanish shows more of a flow's name than Catalan.
  it('sizes the folded flow picker by the language, not by the widest one', async () => {
    setup()
    await ready()
    const width = () => screen.getByTestId('cues-flow-box').style.getPropertyValue('--flow-picker')
    expect(width()).toBe(`${FLOW_PICKER_WHOLE.en}px`)
    try {
      await act(() => i18n.changeLanguage('es'))
      expect(width()).toBe(`${FLOW_PICKER_WHOLE.es}px`)
      await act(() => i18n.changeLanguage('ca'))
      expect(width()).toBe(`${FLOW_PICKER_WHOLE.ca}px`)
    } finally {
      await act(() => i18n.changeLanguage('en'))
    }
  })

  it('ghosts the proposals with the flow the DJ switches to, so the preview matches what accepting does', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    expect(screen.getAllByTestId(/^cue-wave-ghost-hot-/)).toHaveLength(6)
    fireEvent.click(screen.getByTestId('cues-flow'))
    fireEvent.click(screen.getByTestId('cues-flow-option-one-at-32'))
    expect(screen.getAllByTestId(/^cue-wave-ghost-hot-/)).toHaveLength(2)
    expect(proposals()).toHaveLength(2)
  })

  // A key drawn in a box inside the button read as an emoji; the shortcut lives in the
  // tooltip, the way every other Surco button shows its keys.
  it('keeps Enter out of the accept button and names it in its tooltip where the host has no Return glyph', async () => {
    suggested()
    setup({ platform: 'win32' })
    await ready()
    await reviewing()
    const accept = screen.getByTestId('cues-auto-accept')
    expect(accept.textContent).toBe('')
    expect(accept).toHaveAccessibleName('Accept the 2 suggestions')
    expect(hoverTooltip(accept)).toContain('Enter')
  })

  // Folded, a bar of their own over the waves pushed the waves down 36 px when they came and
  // pulled them back up when they were answered. They live in Auto mark's own box instead, as
  // in full screen, and nothing above the waves comes or goes.
  it('shows the suggestions in Auto mark’s own place in the header, folded, with nothing over the waves', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    const review = screen.getByTestId('cues-auto-review')
    expect(screen.getByTestId('cues-flow-menu')).toContainElement(review)
    expect(screen.getByTestId('cues-bars-layer')).not.toContainElement(review)
    expect(screen.queryByTestId('cues-auto-mark')).toBeNull()
    expect(review).toHaveTextContent('2 suggestions')
    expect(screen.getByTestId('cues-auto-count-n')).toHaveTextContent(/^2$/)
    expect(hoverTooltip(screen.getByTestId('cues-auto-accept'))).toContain('↩')
    expect(screen.getByRole('button', { name: 'Accept the 2 suggestions' })).toBe(
      screen.getByTestId('cues-auto-accept'),
    )
    expect(screen.getByRole('button', { name: 'Remove suggestions' })).toBe(
      screen.getByTestId('cues-auto-discard'),
    )
  })

  // Remove-all cannot be undone and accept can (⌘Z), so accept comes first and is the larger
  // target, the answer Return gives; remove-all comes after it and is the smaller, and the
  // keyboard reaches them in that order, the document's.
  it.each([
    ['folded', async () => {}, ['h-6', 'w-6'], ['h-5', 'w-5']],
    ['full screen', async () => openFull(), ['h-8', 'w-8'], ['h-7', 'w-7']],
  ])(
    'puts accept before remove-all and keeps remove-all the smaller, %s',
    async (_, layout, big, small) => {
      suggested()
      setup()
      await ready()
      await layout()
      await reviewing()
      const remove = screen.getByTestId('cues-auto-discard')
      const accept = screen.getByTestId('cues-auto-accept')
      expect(accept.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(accept).toHaveClass(...big)
      expect(remove).toHaveClass(...small)
      expect(accept).not.toHaveAttribute('tabindex')
      expect(remove).not.toHaveAttribute('tabindex')
    },
  )

  // The box keeps the width of its widest state from the first paint, so neither the
  // suggestions coming, nor accepting or removing them, moves Cuadrar beside it or anything
  // below; and Auto mark fills it, idle or reading, so no empty strip is left before Cuadrar.
  it.each([
    ['folded', async () => {}, AUTO_BOX.folded, 'cues-auto-discard'],
    ['folded', async () => {}, AUTO_BOX.folded, 'cues-auto-accept'],
    ['full screen', async () => openFull(), AUTO_BOX.full, 'cues-auto-discard'],
    ['full screen', async () => openFull(), AUTO_BOX.full, 'cues-auto-accept'],
  ])(
    'keeps Auto mark’s box the same with suggestions and once they are answered, %s, %s',
    async (_, layout, least, answer) => {
      suggested()
      setup()
      await ready()
      await layout()
      await reviewing()
      const box = () => screen.getByTestId('cues-auto-box')
      expect(screen.getByTestId('cues-auto-sizer')).toHaveTextContent('Auto mark')
      expect(screen.getByTestId('cues-auto-sizer')).toHaveAttribute('aria-hidden', 'true')
      expect(screen.getByTestId('cues-auto-sizer')).toHaveClass('invisible')
      const bars = screen.queryByTestId('cues-bars-layer')?.innerHTML
      expect(box()).toContainElement(screen.getByTestId('cues-auto-review'))
      expect(box().style.minWidth).toBe(`${least}px`)
      fireEvent.click(screen.getByTestId(answer))
      expect(box()).toContainElement(autoButton())
      expect(autoButton()).toHaveClass('w-full')
      expect(box().style.minWidth).toBe(`${least}px`)
      expect(screen.queryByTestId('cues-bars-layer')?.innerHTML).toBe(bars)
    },
  )

  it('keeps Auto mark’s box the same idle, from the first paint, folded', async () => {
    setup()
    await ready()
    await wordsLoaded()
    expect(screen.getByTestId('cues-auto-box').style.minWidth).toBe(`${AUTO_BOX.folded}px`)
    expect(screen.getByTestId('cues-auto-box')).toContainElement(autoButton())
  })

  // In full screen a bar across the window held a count and two buttons far from Auto mark,
  // which made them. They take Auto mark's own place until the DJ answers, then it comes back.
  it('puts the suggestions where Auto mark was in full screen, and brings Auto mark back once answered', async () => {
    setup()
    await ready()
    await openFull()
    await reviewing()
    const review = screen.getByTestId('cues-auto-review')
    expect(screen.getByTestId('cues-toolbar')).toContainElement(review)
    expect(screen.getByTestId('cues-notices')).not.toContainElement(review)
    expect(screen.queryByTestId('cues-auto-mark')).toBeNull()
    expect(review).toHaveTextContent('2 suggestions')
    expect(screen.getByRole('button', { name: 'Accept the 2 suggestions' })).toBe(
      screen.getByTestId('cues-auto-accept'),
    )
    expect(hoverTooltip(screen.getByTestId('cues-auto-accept'))).toContain('↩')
    const remove = screen.getByRole('button', { name: 'Remove suggestions' })
    expect(remove).toBe(screen.getByTestId('cues-auto-discard'))
    expect(remove.textContent).toBe('')
    fireEvent.click(remove)
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
    expect(screen.getByTestId('cues-toolbar')).toContainElement(autoButton())
  })

  // Full screen speaks the mix decks' flat language, and Auto mark there is a word in the
  // accent: its answer takes its place the same way, with no fill behind it, its count in the
  // accent so the eye still finds it, and at Auto mark's height so the header never moves.
  it('draws the suggestions in full screen with no fill, the count in the accent, at the height of Auto mark', async () => {
    setup()
    await ready()
    await openFull()
    await reviewing()
    const review = screen.getByTestId('cues-auto-review')
    expect(review.className).not.toMatch(/(^|\s)(bg-|border)/)
    expect(review).toHaveClass('h-8')
    expect(screen.getByTestId('cues-auto-count')).toHaveClass('text-[var(--color-accent)]')
  })

  it('tells how many are sure and doubtful on the count in full screen, so the toolbar holds no more words', async () => {
    dropProposals.mockReturnValue([sure(bar(64)), doubt(bar(128))])
    setup()
    await ready()
    await openFull()
    await reviewing()
    const count = screen.getByTestId('cues-auto-count')
    expect(screen.getByTestId('cues-auto-count-n')).toHaveTextContent(/^2$/)
    expect(count).toHaveTextContent(/^22 suggestions$/)
    expect(hoverTooltip(count)).toBe('1 sure, 1 doubtful')
    expect(screen.getByTestId('cues-auto-confidence')).toHaveTextContent(/^1 sure, 1 doubtful$/)
  })

  it('keeps accept and remove together and in the singular for a single suggestion', async () => {
    suggested([sure(bar(64))])
    setup()
    await ready()
    await reviewing()
    const review = screen.getByTestId('cues-auto-review')
    const accept = screen.getByTestId('cues-auto-accept')
    const remove = screen.getByTestId('cues-auto-discard')
    expect(accept.parentElement).toBe(remove.parentElement)
    expect(accept.parentElement).not.toBe(review)
    expect(remove).toHaveAccessibleName('Remove the suggestion')
    expect(accept).toHaveAccessibleName('Accept the suggestion')
  })

  it('removes one suggestion from the overview without moving the playhead to it', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    fireEvent.mouseEnter(screen.getByTestId(`cue-wave-suggestion-hit-${bar(128)}`))
    fireEvent.click(screen.getByTestId(`cue-wave-suggestion-drop-${bar(128)}`))
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(64)}`])
    expect(screen.getByTestId('cues-auto-review')).toHaveTextContent('1 suggestion')
    expect(realMarks()).toHaveLength(0)
  })

  it('removes the suggestions and leaves the draft as it was', async () => {
    setup()
    await ready()
    await openFull()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-discard'))
    expect(proposals()).toEqual([])
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
    expect(realMarks()).toHaveLength(0)
    expect(screen.getByTestId('cues-step-back')).toBeDisabled()
  })

  it('says how many are sure and how many doubtful when both kinds are there', async () => {
    suggested([sure(bar(64)), doubt(bar(128))])
    setup()
    await ready()
    await reviewing()
    expect(screen.getByTestId('cues-auto-review')).toHaveTextContent('1 sure, 1 doubtful')
  })

  it('opens the pill toward the middle of the zoomed wave, so ✓ and ✕ never fall off its edge', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    seekStrip(bar(60))
    const right = screen.getByTestId(`cue-proposal-${bar(64)}`)
    expect(right.style.right).toBe('25%')
    expect(right.style.left).toBe('')
    seekStrip(bar(68))
    const left = screen.getByTestId(`cue-proposal-${bar(64)}`)
    expect(left.style.left).toBe('25%')
    expect(left.style.right).toBe('')
  })

  it('takes one proposal away with its ✕ and keeps the rest', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    seekStrip(bar(64))
    fireEvent.click(screen.getByTestId(`cue-proposal-drop-${bar(64)}`))
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(128)}`])
    expect(screen.getByTestId('cues-auto-accept')).toHaveAccessibleName('Accept the suggestion')
    expect(realMarks()).toHaveLength(0)
  })

  // A suggestion the DJ took away is answered for that track: moving the zoomed wave elsewhere,
  // accepting the rest, undoing that accept or pressing Auto mark again never brings it back.
  it('keeps a removed suggestion away, also when Auto mark is pressed again', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    seekStrip(bar(64))
    fireEvent.click(screen.getByTestId(`cue-proposal-drop-${bar(64)}`))
    expect(screen.getByTestId('cues-auto-count-n')).toHaveTextContent(/^1$/)
    seekStrip(bar(150))
    seekStrip(bar(64))
    expect(screen.queryByTestId(`cue-proposal-${bar(64)}`)).toBeNull()
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(128)}`])
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    expect(screen.getByTestId(`cue-wave-call-${bar(128)}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`cue-wave-call-${bar(64)}`)).toBeNull()
    expect(proposals()).toEqual([])
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    expect(screen.queryByTestId(`cue-wave-call-${bar(128)}`)).toBeNull()
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(128)}`])
    fireEvent.click(screen.getByTestId('cues-auto-discard'))
    fireEvent.click(autoButton())
    await waitFor(() => expect(calls()).toContain(`cue-wave-call-${bar(128)}`))
    expect(calls()).not.toContain(`cue-wave-call-${bar(64)}`)
    expect(proposals()).toEqual([])
    expect(window.api.refuseProposal).toHaveBeenCalledWith({
      track: refusalTrackOf('103', READ.durationMs),
      ms: bar(64),
    })
  })

  // Remove and ⌘Z answer this pass only, so the next Auto mark still offers those breaks.
  it('remembers nothing when the DJ removes all suggestions at once or undoes Auto mark', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-discard'))
    fireEvent.click(autoButton())
    await waitFor(() => expect(calls()).toContain(`cue-wave-call-${bar(64)}`))
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    await waitFor(() => expect(calls()).toEqual([]))
    expect(window.api.refuseProposal).not.toHaveBeenCalled()
    fireEvent.click(autoButton())
    await waitFor(() => expect(calls()).toContain(`cue-wave-call-${bar(64)}`))
  })

  it('proposes nothing and says nothing when every break it finds was removed with its ✕', async () => {
    setup({
      refusals: [bar(64), bar(128)].map((ms) => ({
        track: refusalTrackOf('103', READ.durationMs),
        ms,
      })),
    })
    await ready()
    await pressAutoMark()
    await new Promise((r) => setTimeout(r, 20))
    expect(calls()).toEqual([])
    expect(proposals()).toEqual([])
    expect(screen.queryByTestId('cues-auto-none')).toBeNull()
    expect(screen.queryByTestId('cues-auto-marked')).toBeNull()
  })

  // Taking a suggestion away takes its flow marks with it and nothing else: the marks of the
  // rest stay where they were, and the letters go in order to what is left, as the ✕ always did,
  // so Accept places the ghosts on screen. With «Cuadrar también la rejilla» pressed it fits the
  // grid first and the cues land on the fitted grid instead, as they always did.
  it('places what is left after a removal where it was, lettered in order, as its ghosts show', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    const hotOf = () =>
      screen
        .queryAllByTestId(/^cue-wave-ghost-hot-/)
        .map((el) => `${el.dataset.testid}@${el.style.left}`)
        .sort()
    const before = hotOf()
    seekStrip(bar(64))
    fireEvent.click(screen.getByTestId(`cue-proposal-drop-${bar(64)}`))
    const after = hotOf()
    const at = (marks: string[]) => marks.map((m) => m.split('@')[1])
    expect(at(after)).toEqual(at(before).slice(3))
    expect(after.map((m) => m.split('@')[0])).toEqual(
      ['A', 'B', 'C'].map((l) => `cue-wave-ghost-hot-${l}`),
    )
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    const placed = screen
      .queryAllByTestId(/^cue-wave-hot-/)
      .map(
        (el) =>
          `${el.dataset.testid?.replace('cue-wave-hot-', 'cue-wave-ghost-hot-')}@${el.style.left}`,
      )
      .sort()
    expect(placed).toEqual(after)
  })

  // The proposals do not arrive in a fixed order. Which point each cue lands on and which letter
  // it gets come from time alone, in the ghosts, in Accept and in a press of Auto mark.
  it('places the same cues with the same letters whatever order the proposals come in', async () => {
    const marks = (prefix: string) =>
      screen
        .queryAllByTestId(new RegExp(`^${prefix}(hot|call)-`))
        .map((el) => `${el.dataset.testid?.replace(prefix, '')}@${el.style.left}`)
        .sort()
    const placedFor = async (list: DropProposal[]) => {
      suggested(list)
      setup()
      await ready()
      await reviewing()
      const ghosts = marks('cue-wave-ghost-')
      fireEvent.click(screen.getByTestId('cues-auto-accept'))
      const accepted = marks('cue-wave-')
      cleanup()
      resetEditorSections()
      resetCueSession()
      dropProposals.mockReturnValue(list)
      setup()
      await ready()
      await pressAutoMark()
      await waitFor(() => expect(marks('cue-wave-').length).toBeGreaterThan(0))
      const pressed = marks('cue-wave-')
      cleanup()
      resetEditorSections()
      resetCueSession()
      return { ghosts, accepted, pressed }
    }
    const inOrder = await placedFor(found(bar(64), bar(128)))
    expect(inOrder.ghosts.some((m) => m.startsWith('hot-A@'))).toBe(true)
    expect(inOrder.accepted).toEqual(inOrder.ghosts)
    expect(inOrder.pressed).toEqual(inOrder.ghosts)
    expect(await placedFor(found(bar(128), bar(64)))).toEqual(inOrder)
  })

  it('leaves out a proposal in the bar of a CALL already there, so it never moves or doubles a point', async () => {
    suggested()
    setup({ read: { ...READ, cues: [{ id: 'c1', ms: bar(64) + 1000, kind: 0, color: null }] } })
    await ready()
    await reviewing()
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(128)}`])
    expect(screen.getByTestId(`cue-wave-call-${bar(64) + 1000}`)).toBeInTheDocument()
  })

  it('drops a proposal once the DJ puts a CALL in its bar', async () => {
    setup()
    await ready()
    await openFull()
    await reviewing()
    seekStrip(bar(128))
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'm' })
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(64)}`])
  })

  it('is there but off without the detailed wave, and says rekordbox has not analysed the track', async () => {
    setup({ words: null })
    await ready()
    await waitFor(() => expect(autoButton()).toBeDisabled())
    expect(hoverTooltip(autoButton())).toEqual('No rekordbox analysis')
  })

  it('says so when the detector finds nothing, instead of proposing anything', async () => {
    dropProposals.mockReturnValue(found())
    setup()
    await ready()
    await pressAutoMark()
    expect(screen.getByTestId('cues-auto-none')).toHaveTextContent(
      'Surco can’t find where this track breaks',
    )
    expect(proposals()).toEqual([])
    expect(autoButton()).toBeInTheDocument()
  })

  it('says every break it finds already has a CALL, instead of seeming to do nothing on a marked track', async () => {
    setup({
      read: {
        ...READ,
        cues: [
          { id: 'c1', ms: bar(64), kind: 0, color: null },
          { id: 'c2', ms: bar(128) + 500, kind: 0, color: null },
        ],
      },
    })
    await ready()
    await pressAutoMark()
    expect(screen.getByTestId('cues-auto-marked')).toHaveTextContent(
      'You already have a CALL everywhere Surco thinks the track breaks',
    )
    expect(screen.queryByTestId('cues-auto-none')).toBeNull()
    expect(proposals()).toEqual([])
  })

  it('forgets the proposals on another track, since they belong to the track they were made for', async () => {
    suggested()
    const { changeTrack } = setup()
    await ready()
    await reviewing()
    changeTrack({ contentId: '104', path: '/m/h.wav', label: 'Other' })
    expect(await screen.findByTestId('cues-auto-mark')).toBeInTheDocument()
    expect(proposals()).toEqual([])
  })
})

describe('Auto marcar on its own in full screen', () => {
  const reviewBar = () => screen.queryByTestId('cues-auto-review')

  it('brings the suggestions when a track without cues opens, so marking starts at Return', async () => {
    setup()
    await ready()
    await openFull()
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(64)}`, `cue-wave-proposal-${bar(128)}`])
  })

  it('does not bring back on another day what the DJ removed with its ✕', async () => {
    setup({ refusals: [{ track: refusalTrackOf('103', READ.durationMs), ms: bar(64) }] })
    await ready()
    await openFull()
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(128)}`])
  })

  // Proposing before the refusals are read would bring back, on opening, what the DJ removed.
  it('waits for the refused suggestions before proposing on its own', async () => {
    let answer: (r: ProposalRefusal[]) => void = () => {}
    setup({
      refusals: new Promise<ProposalRefusal[]>((r) => {
        answer = r
      }),
    })
    await ready()
    await openFull()
    await waitFor(() => expect(window.api.cues.waveDetail).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(reviewBar()).toBeNull()
    answer([{ track: refusalTrackOf('103', READ.durationMs), ms: bar(64) }])
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(128)}`])
  })

  // Pressed before the ✕ given on this track are read, Auto mark would place what the DJ removed.
  it('lets Auto mark be pressed only once the refused suggestions are read', async () => {
    let answer: (r: ProposalRefusal[]) => void = () => {}
    setup({
      refusals: new Promise<ProposalRefusal[]>((r) => {
        answer = r
      }),
    })
    await ready()
    await waitFor(() => expect(window.api.cues.waveDetail).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    fireEvent.click(autoButton())
    await new Promise((r) => setTimeout(r, 20))
    expect(calls()).toEqual([])
    answer([{ track: refusalTrackOf('103', READ.durationMs), ms: bar(64) }])
    await pressAutoMark()
    await waitFor(() => expect(calls()).toContain(`cue-wave-call-${bar(128)}`))
    expect(calls()).not.toContain(`cue-wave-call-${bar(64)}`)
  })

  it('does not make the track unsaved, since suggestions are not the DJ’s work until Accept', async () => {
    setup()
    await ready()
    await openFull()
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    expect(unsavedCueTracks().size).toBe(0)
  })

  it('leaves a track that already has cues alone', async () => {
    setup({ read: { ...READ, cues: [{ id: 'c1', ms: bar(10), kind: 0, color: null }] } })
    await ready()
    await openFull()
    await wordsLoaded()
    expect(reviewBar()).toBeNull()
    expect(dropProposals).not.toHaveBeenCalled()
  })

  it('leaves a track the DJ cleared alone, since their draft is not an untouched track', async () => {
    keepDraft('103', '103|f0|null', startDraft([], 'mine'), {
      path: '/m/g.wav',
      label: 'Gowan',
      fingerprint: 'f0',
    })
    setup({ read: { ...READ, cues: [{ id: 'c1', ms: bar(10), kind: 0, color: null }] } })
    await ready()
    await openFull()
    await wordsLoaded()
    expect(reviewBar()).toBeNull()
    expect(dropProposals).not.toHaveBeenCalled()
  })

  it('leaves the Manual flow alone, where the DJ places the points', async () => {
    setup({ settings: { activeCueFlow: 'manual' } })
    await ready()
    await openFull()
    await wordsLoaded()
    expect(reviewBar()).toBeNull()
    expect(dropProposals).not.toHaveBeenCalled()
  })

  it('brings nothing on its own for a DJ who turned it off, so Return keeps placing at the playhead', async () => {
    setup({ settings: { cueAutoMarkOnOpen: false } })
    await ready()
    await openFull()
    await wordsLoaded()
    expect(reviewBar()).toBeNull()
    expect(dropProposals).not.toHaveBeenCalled()
  })

  it('still marks with the Auto mark button when the suggestions on their own are off', async () => {
    setup({ settings: { cueAutoMarkOnOpen: false } })
    await ready()
    await openFull()
    await pressAutoMark()
    await waitFor(() => expect(realMarks().length).toBeGreaterThan(0))
    expect(reviewBar()).toBeNull()
  })

  it('proposes nothing while folded', async () => {
    setup()
    await ready()
    await wordsLoaded()
    expect(reviewBar()).toBeNull()
    expect(dropProposals).not.toHaveBeenCalled()
  })

  it('does not bring them back once the DJ removed them', async () => {
    setup()
    await ready()
    await openFull()
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-discard'))
    expect(reviewBar()).toBeNull()
    await new Promise((r) => setTimeout(r, 50))
    expect(reviewBar()).toBeNull()
    expect(dropProposals).toHaveBeenCalledTimes(1)
  })

  it('does not bring them back when the track is opened again after the DJ removed them', async () => {
    setup()
    await ready()
    await openFull()
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-discard'))
    cleanup()
    resetEditorSections()
    dropProposals.mockClear()
    setup()
    await ready()
    await openFull()
    await wordsLoaded()
    expect(reviewBar()).toBeNull()
    expect(dropProposals).not.toHaveBeenCalled()
  })

  it('does not run again when the DJ clears what they placed', async () => {
    setup()
    await ready()
    await openFull()
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    await new Promise((r) => setTimeout(r, 50))
    expect(dropProposals).toHaveBeenCalledTimes(1)
  })

  it('does not bring them back when the track is opened again after the DJ took each away with its ✕', async () => {
    setup()
    await ready()
    await openFull()
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    for (const ms of [bar(64), bar(128)]) {
      fireEvent.mouseEnter(screen.getByTestId(`cue-wave-suggestion-hit-${ms}`))
      fireEvent.click(screen.getByTestId(`cue-wave-suggestion-drop-${ms}`))
    }
    expect(reviewBar()).toBeNull()
    cleanup()
    resetEditorSections()
    dropProposals.mockClear()
    setup()
    await ready()
    await openFull()
    await wordsLoaded()
    await new Promise((r) => setTimeout(r, 20))
    expect(reviewBar()).toBeNull()
    expect(dropProposals).not.toHaveBeenCalled()
  })

  // Accepting and undoing is the DJ having seen the suggestions and taken them back, the same
  // answer as removing them; only a press of Auto mark marks again.
  it.each([
    [
      'all with Return',
      1,
      () => fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' }),
    ],
    [
      'one by one with ✓',
      2,
      () => {
        for (const ms of [bar(64), bar(128)]) {
          seekStrip(ms)
          fireEvent.click(screen.getByTestId(`cue-proposal-accept-${ms}`))
        }
      },
    ],
  ])(
    'does not bring them back when the track is opened again after the DJ accepted them %s and undid',
    async (_, undos, accept) => {
      setup()
      await ready()
      await openFull()
      await waitFor(() => expect(reviewBar()).toBeInTheDocument())
      accept()
      for (let i = 0; i < undos; i++)
        fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
      expect(realMarks()).toHaveLength(0)
      cleanup()
      resetEditorSections()
      dropProposals.mockClear()
      setup()
      await ready()
      await openFull()
      await wordsLoaded()
      await new Promise((r) => setTimeout(r, 20))
      expect(reviewBar()).toBeNull()
      expect(dropProposals).not.toHaveBeenCalled()
      fireEvent.click(autoButton())
      await waitFor(() => expect(realMarks().length).toBeGreaterThan(0))
    },
  )

  // A track the DJ emptied and saved is their answer for it: the save opens the editor again
  // on a track with no cues, which is not an untouched track.
  it('does not propose on a track the DJ emptied and saved, then or when it is opened again', async () => {
    const track = { ...READ, cues: [{ id: 'c1', ms: bar(10), kind: 0, color: null }] }
    const { saveRekordboxCues } = setup({ read: track })
    saveRekordboxCues.mockImplementation(async () => {
      track.cues = []
      return { skipped: [] }
    })
    await ready()
    await openFull()
    await wordsLoaded()
    fireEvent.click(screen.getByTestId('cues-memory-next'))
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Backspace' })
    expect(realMarks()).toHaveLength(0)
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 's', metaKey: true })
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await waitFor(() => expect(unsavedCueTracks().size).toBe(0))
    await new Promise((r) => setTimeout(r, 50))
    expect(reviewBar()).toBeNull()
    cleanup()
    resetEditorSections()
    setup({ read: track })
    await ready()
    await openFull()
    await wordsLoaded()
    await new Promise((r) => setTimeout(r, 20))
    expect(reviewBar()).toBeNull()
    expect(dropProposals).not.toHaveBeenCalled()
  })

  // The decision is taken when the editor opens: picking a flow after opening in Manual is
  // not an untouched track opening.
  it('does not run when the DJ opened the track in Manual and then picks a flow', async () => {
    setup({ settings: { activeCueFlow: 'manual' } })
    await ready()
    await openFull()
    await wordsLoaded()
    fireEvent.click(screen.getByTestId('cues-flow'))
    fireEvent.click(screen.getByTestId('cues-flow-option-mine'))
    await new Promise((r) => setTimeout(r, 50))
    expect(reviewBar()).toBeNull()
    expect(dropProposals).not.toHaveBeenCalled()
  })

  it('does not run when the DJ clears the cues of a draft they had kept on a track without cues', async () => {
    keepDraft('103', '103|f0|null', startDraft([{ ms: bar(10), kind: 0, color: null }], 'mine'), {
      path: '/m/g.wav',
      label: 'Gowan',
      fingerprint: 'f0',
    })
    setup()
    await ready()
    await openFull()
    await wordsLoaded()
    fireEvent.click(screen.getByTestId('cues-memory-next'))
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Backspace' })
    expect(realMarks()).toHaveLength(0)
    await new Promise((r) => setTimeout(r, 50))
    expect(reviewBar()).toBeNull()
    expect(dropProposals).not.toHaveBeenCalled()
  })

  // A profile that cannot be read is an answer too: the suggestions come without a learned
  // taste, as Auto mark gives them then, instead of never coming.
  it('proposes on its own without a learned taste when the profile cannot be read', async () => {
    setup()
    window.api.cueProfile = vi.fn<Api['cueProfile']>(async () => {
      throw new Error('unreadable')
    })
    await ready()
    await openFull()
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    expect(dropProposals.mock.calls[0][1]).toBeNull()
  })

  // A save makes main read the profile again; a read that fails then is not a profile that was
  // never there, and dropping what was learned gave both the automatic and the button's
  // suggestions without the DJ's taste until the next good read.
  it('keeps proposing with what Surco learned when reading the profile again fails', async () => {
    const taste = { trees: [[[0.5]]], picking: { threshold: 0, spacingBars: 16, maxDrops: 2 } }
    let changed = () => {}
    setup({ profile: { taste } as unknown as CueProfile })
    window.api.onCueProfileChanged = (listener) => {
      changed = listener
      return () => {}
    }
    await ready()
    await openFull()
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    window.api.cueProfile = vi.fn<Api['cueProfile']>(async () => {
      throw new Error('unreadable')
    })
    changed()
    await waitFor(() => expect(window.api.cueProfile).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    fireEvent.click(screen.getByTestId('cues-auto-discard'))
    fireEvent.click(autoButton())
    await waitFor(() => expect(dropProposals).toHaveBeenCalledTimes(2))
    expect(dropProposals.mock.calls[1][1]).toEqual(taste)
  })

  // Suggestions a batch or the folded editor left are the decision for this opening: once the
  // DJ accepts and undoes them, the draft is empty again, yet that is not an untouched track.
  it('does not run when the track opened with suggestions the DJ then accepted and undid', async () => {
    keepAutoMark('103', { kind: 'proposed', proposals: found(bar(64), bar(128)) })
    setup()
    await ready()
    await openFull()
    await wordsLoaded()
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
    expect(reviewBar()).toBeNull()
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    await new Promise((r) => setTimeout(r, 50))
    expect(dropProposals).not.toHaveBeenCalled()
  })

  // The profile is read on its own while the track opens; proposing before it arrives gave
  // suggestions other than the ones Auto mark gives for the same track.
  it('waits for what Surco learned of the DJ’s marking before proposing on its own', async () => {
    const taste = { trees: [[[0.5]]], picking: { threshold: 0, spacingBars: 16, maxDrops: 2 } }
    let answer: (read: Awaited<ReturnType<Api['cueProfile']>>) => void = () => {}
    setup()
    window.api.cueProfile = vi.fn<Api['cueProfile']>(() => new Promise((done) => (answer = done)))
    await ready()
    await wordsLoaded()
    await openFull()
    await new Promise((r) => setTimeout(r, 20))
    answer({
      profile: { taste } as unknown as CueProfile,
      edits: { count: 0, sinceLearn: 0, corrected: 0 },
      marked: 0,
    })
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    expect(dropProposals).toHaveBeenCalledTimes(1)
    expect(dropProposals.mock.calls[0][1]).toEqual(taste)
  })

  // Kept, they badged every row a DJ stepped past in full screen and entered the batch's Accept,
  // which placed cues nobody had looked at. They are the DJ's to keep once they change them.
  it('keeps nothing for the list or the batch until the DJ changes the suggestions that came on their own', async () => {
    setup()
    await ready()
    await openFull()
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    expect(autoMarkOf('103')).toBeUndefined()
    fireEvent.mouseEnter(screen.getByTestId(`cue-wave-suggestion-hit-${bar(128)}`))
    fireEvent.click(screen.getByTestId(`cue-wave-suggestion-drop-${bar(128)}`))
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: found(bar(64)),
      grid: expect.anything(),
    })
  })

  // A CALL in a suggestion's bar takes it off the bar too; the draft is kept then, and the
  // track will not propose on its own again, so what is left must be kept with it.
  it('keeps what is left of the suggestions that came on their own once the DJ marks in the bar of one', async () => {
    setup()
    await ready()
    await openFull()
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    seekStrip(bar(128))
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'm' })
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: found(bar(64)),
      grid: expect.anything(),
    })
  })

  it('proposes again on its own when the DJ left the track without answering and comes back', async () => {
    const { changeTrack } = setup()
    await ready()
    await openFull()
    await waitFor(() => expect(reviewBar()).toBeInTheDocument())
    changeTrack({ contentId: '104', path: '/m/h.wav', label: 'Other' })
    await waitFor(() => expect(dropProposals).toHaveBeenCalledTimes(2))
    changeTrack({ contentId: '103', path: '/m/g.wav', label: 'Gowan' })
    await waitFor(() => expect(dropProposals).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(proposals()).toHaveLength(2))
  })

  it('says nothing and keeps nothing when it finds nothing, so the button still answers', async () => {
    dropProposals.mockReturnValue(found())
    setup()
    await ready()
    await openFull()
    await waitFor(() => expect(dropProposals).toHaveBeenCalled())
    expect(screen.queryByTestId('cues-auto-none')).toBeNull()
    expect(autoMarkOf('103')).toBeUndefined()
    fireEvent.click(autoButton())
    expect(await screen.findByTestId('cues-auto-none')).toBeInTheDocument()
  })
})

describe('accepting Auto marcar', () => {
  const hots = () => screen.queryAllByTestId(/^cue-wave-hot-/)
  const undo = () => fireEvent.click(screen.getByTestId('cues-step-back'))
  const press = (testId: string) => {
    const button = screen.getByTestId(testId)
    button.focus()
    fireEvent.click(button)
  }

  it('gives the focus back to the editor after ✓ or ✕, so Return still accepts what is left', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    seekStrip(bar(64))
    press(`cue-proposal-drop-${bar(64)}`)
    expect(screen.getByTestId('cues-editor')).toHaveFocus()
    seekStrip(bar(128))
    press(`cue-proposal-accept-${bar(128)}`)
    expect(screen.getByTestId('cues-editor')).toHaveFocus()
  })

  // Clicked with the mouse, Auto mark kept the focus, so Return pressed it again instead of
  // reaching the editor.
  it('gives the focus back to the editor after Auto mark, so Return does not press it again', async () => {
    setup()
    await ready()
    await wordsLoaded()
    press('cues-auto-mark')
    expect(screen.getByTestId('cues-editor')).toHaveFocus()
  })

  // rekordbox shows only the first 10 CALLs of a track, and an accepted drop needs its own:
  // with no room the suggestions stay waiting for an answer rather than vanishing unplaced.
  it('greys out accepting at ten CALLs and keeps the suggestions when it is tried', async () => {
    const loops = Array.from({ length: 10 }, (_, i) => ({
      id: `l${i}`,
      ms: bar(150 + i * 4),
      kind: 0,
      color: null,
      loop: true,
    }))
    suggested()
    setup({ read: { ...READ, cues: loops } })
    await ready()
    await reviewing()
    expect(screen.getByTestId('cues-auto-accept')).toHaveAttribute('aria-disabled', 'true')
    seekStrip(bar(128))
    expect(screen.getByTestId(`cue-proposal-accept-${bar(128)}`)).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    press(`cue-proposal-accept-${bar(128)}`)
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(64)}`, `cue-wave-proposal-${bar(128)}`])
    expect(hots()).toHaveLength(0)
  })

  it('keeps the other suggestions of a press that placed none when the DJ accepts one of them', async () => {
    const calls10 = Array.from({ length: 10 }, (_, i) => ({
      id: `l${i}`,
      ms: bar(150 + i * 4),
      kind: 0,
      color: null,
      loop: i > 0,
    }))
    setup({ read: { ...READ, cues: calls10 } })
    await ready()
    await openFull()
    await pressAutoMark()
    await waitFor(() => expect(proposals()).toHaveLength(2))
    fireEvent.click(screen.getByTestId('cues-memory-next'))
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Backspace' })
    seekStrip(bar(64))
    press(`cue-proposal-accept-${bar(64)}`)
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(128)}`])
  })

  it('keeps Return working after ✕ in full screen', async () => {
    setup()
    await ready()
    await openFull()
    await reviewing()
    seekStrip(bar(64))
    press(`cue-proposal-drop-${bar(64)}`)
    fireEvent.keyDown(document.activeElement as Element, { key: 'Enter' })
    expect(calls()).toContain(`cue-wave-call-${bar(128)}`)
    expect(proposals()).toEqual([])
  })

  it('places one proposal with its ✓ as a point placed by hand, and keeps the others proposed', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    seekStrip(bar(64))
    fireEvent.click(screen.getByTestId(`cue-proposal-accept-${bar(64)}`))
    expect(screen.getByTestId(`cue-wave-call-${bar(64)}`)).toHaveAttribute('data-pending', 'true')
    expect(hots()).toHaveLength(3)
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(128)}`])
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
  })

  // Accepting answers the suggestions; saving is the Save button's, with the way it remembers
  // (stay or move on). Accepting used to save too, a second Save that skipped that choice.
  it.each([
    ['folded', async () => {}, () => fireEvent.click(screen.getByTestId('cues-auto-accept'))],
    [
      'in full screen',
      async () => openFull(),
      () => fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' }),
    ],
  ])(
    'places the suggestions on Accept, %s, and leaves saving to Save',
    async (_, layout, accept) => {
      suggested()
      const { saveRekordboxCues } = setup()
      await ready()
      await layout()
      await reviewing()
      accept()
      await waitFor(() => expect(realMarks().length).toBeGreaterThan(0))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(saveRekordboxCues).not.toHaveBeenCalled()
      expect(screen.getByTestId('cues-save')).toBeEnabled()
    },
  )

  it('leaves Save to the DJ after accepting one suggestion on its own, since the rest are still being weighed', async () => {
    suggested()
    const { saveRekordboxCues } = setup()
    await ready()
    await reviewing()
    seekStrip(bar(64))
    fireEvent.click(screen.getByTestId(`cue-proposal-accept-${bar(64)}`))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(saveRekordboxCues).not.toHaveBeenCalled()
  })

  it('places every proposal with Aceptar and takes them all back with one undo', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    expect(calls()).toEqual(
      expect.arrayContaining([`cue-wave-call-${bar(128)}`, `cue-wave-call-${bar(64)}`]),
    )
    expect(hots()).toHaveLength(6)
    expect(proposals()).toEqual([])
    expect(autoButton()).toBeInTheDocument()
    undo()
    expect(realMarks()).toHaveLength(0)
    expect(screen.getByTestId('cues-step-back')).toBeDisabled()
  })

  it.each([
    ['folded', async () => {}],
    ['in full screen', async () => openFull()],
  ])('accepts them all with Return while they are shown, %s', async (_, layout) => {
    suggested()
    setup()
    await ready()
    await layout()
    await reviewing()
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
    expect(hots()).toHaveLength(6)
    expect(proposals()).toEqual([])
  })

  it('keeps Return placing at the playhead once the proposals are discarded', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-discard'))
    seekStrip(bar(32))
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
    expect(calls()).toContain(`cue-wave-call-${bar(32)}`)
    expect(calls()).not.toContain(`cue-wave-call-${bar(64)}`)
  })

  it('places a CALL on each proposal in Manual, as placing by hand does there', async () => {
    suggested()
    setup({ settings: { activeCueFlow: 'manual' } })
    await ready()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    expect(calls()).toEqual([`cue-wave-call-${bar(64)}`, `cue-wave-call-${bar(128)}`])
    expect(hots()).toHaveLength(0)
  })

  it('teaches Auto from what the DJ saves, the proposals they kept and the ones they left', async () => {
    recordCueEdits.mockClear()
    suggested()
    const { saveRekordboxCues } = setup()
    await ready()
    await reviewing()
    seekStrip(bar(64))
    fireEvent.click(screen.getByTestId(`cue-proposal-accept-${bar(64)}`))
    expect(recordCueEdits).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await waitFor(() => expect(recordCueEdits).toHaveBeenCalledTimes(1))
    const [, saved] = recordCueEdits.mock.calls[0]
    expect(saved.map((s: { contentId: string }) => s.contentId)).toEqual(['103'])
    expect(
      saved[0].draft.cues.some(
        (c: { ms: number; kind: number }) => c.kind === 0 && c.ms === bar(64),
      ),
    ).toBe(true)
  })

  // The drop saved where the DJ once removed a suggestion is their answer now, so the ✕ there
  // is let go of with the same tracks the save teaches from.
  it('lets the saved track forget the suggestions removed where a drop now sits', async () => {
    forgetCoveredRefusals.mockClear()
    suggested()
    const { saveRekordboxCues } = setup()
    await ready()
    await reviewing()
    seekStrip(bar(64))
    fireEvent.click(screen.getByTestId(`cue-proposal-accept-${bar(64)}`))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await waitFor(() => expect(forgetCoveredRefusals).toHaveBeenCalledTimes(1))
    const [, saved] = forgetCoveredRefusals.mock.calls[0] as unknown as [
      unknown,
      { contentId: string; draft: { cues: { ms: number; kind: number }[] } }[],
    ]
    expect(saved).toEqual([{ contentId: '103', draft: recordCueEdits.mock.calls[0][1][0].draft }])
    expect(saved[0].draft.cues.some((c) => c.kind === 0 && c.ms === bar(64))).toBe(true)
  })

  it('forgets what is still proposed once the cues are saved', async () => {
    suggested()
    const { saveRekordboxCues } = setup()
    await ready()
    await reviewing()
    seekStrip(bar(64))
    fireEvent.click(screen.getByTestId(`cue-proposal-accept-${bar(64)}`))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(proposals()).toEqual([])
  })
})

describe('pending proposals', () => {
  // A batch finds the breaks on the program's grid; the editor opens on a grid save still
  // waiting, and a suggestion left where it was found could sit a beat off its break there.
  it('shows the proposals a batch found on the program grid moved onto a grid still waiting', async () => {
    const waiting: QueuedCues = {
      wanted: [],
      fingerprint: READ.fingerprint,
      grid: { bpm: 120, anchorMs: 300 },
      gridFingerprint: 'g0',
    }
    setup({ queued: waiting })
    await ready()
    await autoMarkTracks(new QueryClient({ defaultOptions: { queries: { retry: false } } }), [
      '103',
    ])
    cleanup()
    resetEditorSections()
    setup({ queued: waiting })
    await ready()
    await waitFor(() =>
      expect(proposals()).toEqual([
        `cue-wave-proposal-${bar(64) + 300}`,
        `cue-wave-proposal-${bar(128) + 300}`,
      ]),
    )
  })

  it('shows the proposals a batch left for the track as soon as it opens, so the DJ only reviews', async () => {
    keepAutoMark('103', { kind: 'proposed', proposals: found(bar(64), bar(128)) })
    setup()
    await ready()
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(64)}`, `cue-wave-proposal-${bar(128)}`])
    expect(screen.getByTestId('cues-auto-accept')).toBeInTheDocument()
    expect(dropProposals).not.toHaveBeenCalled()
  })

  it('keeps them when the DJ moves to another track and comes back, until they are answered', async () => {
    suggested()
    const { changeTrack } = setup()
    await ready()
    await reviewing()
    changeTrack({ contentId: '104', path: '/m/h.wav', label: 'Other' })
    expect(await screen.findByTestId('cues-auto-mark')).toBeInTheDocument()
    changeTrack({ contentId: '103', path: '/m/g.wav', label: 'Gowan' })
    await waitFor(() => expect(proposals()).toHaveLength(2))
  })

  it('leaves only what is still unanswered pending, so the row counts what is left to review', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: found(bar(64), bar(128)),
      grid: expect.anything(),
    })
    seekStrip(bar(64))
    fireEvent.click(screen.getByTestId(`cue-proposal-accept-${bar(64)}`))
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: found(bar(128)),
      grid: expect.anything(),
    })
  })

  // «Ya marcada» says every break has its CALL in the program. Accepted but unsaved, the CALLs
  // are only in the draft, as they are after a refused save over a selection.
  it('leaves the track as already marked once its accepted suggestions are saved, and not before', async () => {
    suggested()
    const { saveRekordboxCues } = setup()
    await ready()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    expect(autoMarkOf('103')?.kind).not.toBe('marked')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await waitFor(() => expect(autoMarkOf('103')).toEqual({ kind: 'marked' }))
    expect(screen.queryByTestId('cues-auto-marked')).toBeNull()
  })

  it('leaves the track as already marked once its suggestions accepted one by one are saved', async () => {
    suggested()
    const { saveRekordboxCues } = setup()
    await ready()
    await reviewing()
    seekStrip(bar(64))
    fireEvent.click(screen.getByTestId(`cue-proposal-accept-${bar(64)}`))
    expect(autoMarkOf('103')?.kind).toBe('proposed')
    seekStrip(bar(128))
    fireEvent.click(screen.getByTestId(`cue-proposal-accept-${bar(128)}`))
    expect(autoMarkOf('103')?.kind).not.toBe('marked')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await waitFor(() => expect(autoMarkOf('103')).toEqual({ kind: 'marked' }))
  })

  it('keeps the track unmarked when the program refuses the save of the accepted suggestions', async () => {
    suggested()
    const { saveRekordboxCues } = setup()
    saveRekordboxCues.mockRejectedValueOnce(new Error('locked'))
    await ready()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(autoMarkOf('103')?.kind).not.toBe('marked')
  })

  // rekordbox takes the save and refuses it only once it applies it, such as with too many
  // cues: the track does not hold the CALLs, so it is not marked.
  it('keeps the track unmarked when the program refuses the accepted suggestions once it applies them', async () => {
    suggested()
    const { saveRekordboxCues, settle } = setup()
    saveRekordboxCues.mockImplementationOnce(async () => ({ skipped: [] }))
    await ready()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(settle).toHaveBeenCalledWith('103'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(autoMarkOf('103')?.kind).not.toBe('marked')
  })

  // The program confirms the save after it returned, and the DJ may go on editing meanwhile:
  // their new cues are not saved, so the track is not yet «Ya marcada».
  it('leaves the track unmarked when the DJ edits its cues while the program confirms the save', async () => {
    suggested()
    const { saveRekordboxCues, settle } = setup()
    let confirm = () => {}
    settle.mockImplementationOnce(() => new Promise<void>((done) => (confirm = done)))
    await ready()
    await openFull()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await waitFor(() => expect(settle).toHaveBeenCalledWith('103'))
    await waitFor(() => expect(unsavedCueTracks().size).toBe(0))
    seekStrip(bar(40))
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'm' })
    await waitFor(() => expect(unsavedCueTracks().has('103')).toBe(true))
    await act(async () => confirm())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(autoMarkOf('103')?.kind).not.toBe('marked')
  })

  // Undoing the accept is the editor's Deshacer: the suggestions come back, for the editor and
  // for the selection, as the batch's Deshacer gives them back.
  it('gives the suggestions back when the accept is undone', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    expect(proposals()).toEqual([])
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    expect(proposals()).toEqual([`cue-wave-proposal-${bar(64)}`, `cue-wave-proposal-${bar(128)}`])
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: found(bar(64), bar(128)),
      grid: expect.anything(),
    })
  })

  // Deleting a placed CALL is the DJ's own edit: asked again, the next mark key would accept a
  // suggestion at the old place instead of marking where they are.
  it('does not bring back an accepted suggestion when the DJ deletes its cues, until the accept is undone', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    expect(proposals()).toEqual([])
    expect(realMarks().length).toBeGreaterThan(0)
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    expect(realMarks()).toHaveLength(0)
    expect(proposals()).toEqual([])
    const undo = () =>
      fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    undo()
    expect(realMarks().length).toBeGreaterThan(0)
    expect(proposals()).toEqual([])
    undo()
    expect(proposals()).toHaveLength(2)
  })

  it('gives the suggestions back when the accepted cues are discarded', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    fireEvent.click(await screen.findByTestId('cues-discard'))
    await waitFor(() =>
      expect(proposals()).toEqual([
        `cue-wave-proposal-${bar(64)}`,
        `cue-wave-proposal-${bar(128)}`,
      ]),
    )
    expect(autoMarkOf('103')).toMatchObject({
      kind: 'proposed',
      proposals: found(bar(64), bar(128)),
    })
  })

  it('leaves nothing pending once Descartar throws them away', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    fireEvent.click(screen.getByTestId('cues-auto-discard'))
    expect(autoMarkOf('103')).toBeUndefined()
  })

  it('records when the detector finds nothing or only marked breaks, so the row can say so', async () => {
    dropProposals.mockReturnValue(found())
    setup()
    await ready()
    await pressAutoMark()
    expect(autoMarkOf('103')).toEqual({ kind: 'none' })
  })

  it('says again what the detector found when the track opens after a batch', async () => {
    keepAutoMark('103', { kind: 'marked' })
    setup()
    await ready()
    expect(screen.getByTestId('cues-auto-marked')).toBeInTheDocument()
  })
})

describe('saving several tracks', () => {
  const acceptOne = () => {
    seekStrip(bar(64))
    fireEvent.click(screen.getByTestId(`cue-proposal-accept-${bar(64)}`))
  }

  const other = () =>
    keepDraft('104', '104|f0|null', startDraft([{ ms: bar(32), kind: 0, color: null }], 'mine'), {
      path: '/m/h.wav',
      label: 'Other',
      fingerprint: 'f0',
    })

  // Two buttons that both said Save, one on a line of its own, left the user guessing which
  // one saved what. The folded row keeps one Save for this track; saving every pending track
  // sits in its menu, under the ways to save this one, each saying what it saves. The folded
  // chevron carries no count, since the row has no room for it and the menu line says it.
  it('keeps one Save in the folded row and offers every pending track from its menu', async () => {
    other()
    suggested()
    setup()
    await ready()
    await reviewing()
    acceptOne()
    const more = await screen.findByTestId('cues-save-more')
    expect(more.textContent).toBe('')
    expect(screen.queryByTestId('cues-save-all')).toBeNull()
    fireEvent.click(more)
    expect(screen.getByTestId('cues-save-mode-stay').textContent).toBe('Save')
    expect((await saveAllItem()).textContent).toBe('Save 2 tracks')
    expect((await saveAllItem()).closest('[data-testid="cues-folded-row"]')).not.toBeNull()
  })

  it('offers only the ways to save this track, with no track count, when this is the only track with unsaved cues', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    acceptOne()
    await screen.findByTestId('cues-unsaved')
    expect(screen.getByTestId('cues-save')).toBeEnabled()
    const more = screen.getByTestId('cues-save-more')
    expect(more.textContent).toBe('')
    fireEvent.click(more)
    expect(screen.queryByTestId('cues-save-all')).toBeNull()
    expect(screen.getByRole('menu')).toContainElement(screen.getByTestId('cues-save-mode-stay'))
    expect(screen.getByRole('menu')).toContainElement(screen.getByTestId('cues-save-mode-next'))
    expect(screen.getByRole('menu')).not.toContainElement(screen.getByTestId('cues-discard'))
  })

  it('saves every reviewed track to rekordbox in one go, so the collection is written once', async () => {
    other()
    suggested()
    const { saveRekordboxCues } = setup()
    await ready()
    await reviewing()
    acceptOne()
    const all = await saveAllItem()
    expect(all.textContent).toBe('Save 2 tracks')
    fireEvent.click(all)
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    expect(saveRekordboxCues.mock.calls[0][0]).toEqual(
      expect.arrayContaining([
        {
          contentId: '104',
          path: '/m/h.wav',
          label: 'Other',
          fingerprint: 'f0',
          wanted: [{ ms: bar(32), kind: 0, color: null }],
        },
        expect.objectContaining({ contentId: '103', path: '/m/g.wav', label: 'Gowan' }),
      ]),
    )
    expect(saveRekordboxCues.mock.calls[0][0]).toHaveLength(2)
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual([]))
  })

  it('leaves out and forgets a draft built on a queued save that was discarded since, so its cues never come back', async () => {
    other()
    const queued = { wanted: [{ ms: bar(16), kind: 0, color: null }], fingerprint: 'f0' }
    keepDraft('105', `105|f0|${JSON.stringify(queued)}`, startDraft([], 'mine'), {
      path: '/m/s.wav',
      label: 'Stale',
      fingerprint: 'f0',
    })
    suggested()
    const { saveRekordboxCues } = setup()
    await ready()
    await reviewing()
    acceptOne()
    fireEvent.click(await saveAllItem())
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual([]))
    const saved = saveRekordboxCues.mock.calls.flatMap(([reqs]) => reqs.map((r) => r.contentId))
    expect(saved.sort()).toEqual(['103', '104'])
  })

  // With the files on a volume that is gone nothing on a track tells it was turned down: counted as
  // saved, its cues would be neither in the program nor in Surco.
  it('keeps unsaved the tracks of a Save all the program turned down when they cannot be read', async () => {
    other()
    suggested()
    const { saveRekordboxCues, settle } = setup()
    await ready()
    await reviewing()
    acceptOne()
    saveRekordboxCues.mockResolvedValue({ skipped: [] })
    settle.mockImplementation(async () => {
      window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async () => null)
      turnDown('Other')
    })
    fireEvent.click(await saveAllItem())
    await waitFor(() => expect(settle).toHaveBeenCalled())
    await waitFor(() => expect([...unsavedCueTracks()].sort()).toEqual(['103', '104']))
  })

  it('takes no second click while it saves, so a double click never queues the tracks twice', async () => {
    other()
    suggested()
    const { saveRekordboxCues } = setup()
    saveRekordboxCues.mockImplementation(() => new Promise(() => {}))
    await ready()
    await reviewing()
    acceptOne()
    fireEvent.click(await saveAllItem())
    const more = screen.getByTestId('cues-save-more')
    await waitFor(() => expect(more).toBeDisabled())
    fireEvent.click(more)
    expect(screen.queryByTestId('cues-save-all')).toBeNull()
    await new Promise((r) => setTimeout(r, 20))
    expect(saveRekordboxCues).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the save fails', () => Promise.reject(new Error('ipc')), 'Could not save to rekordbox'],
  ])('keeps every track unsaved and says why when %s', async (_, answer, said) => {
    other()
    suggested()
    const { saveRekordboxCues } = setup()
    saveRekordboxCues.mockImplementation(answer)
    await ready()
    await reviewing()
    acceptOne()
    fireEvent.click(await saveAllItem())
    expect(await screen.findByTestId('cues-save-failed')).toHaveTextContent(said)
    expect([...unsavedCueTracks()].sort()).toEqual(['103', '104'])
    expect(await saveAllItem()).toBeEnabled()
  })

  it.each([
    ['the save fails', () => Promise.reject(new Error('ipc')), 'Could not save to rekordbox'],
  ])('keeps a single Guardar unsaved and says why when %s', async (_, answer, said) => {
    suggested()
    const { saveRekordboxCues } = setup()
    saveRekordboxCues.mockImplementation(answer)
    await ready()
    await reviewing()
    acceptOne()
    fireEvent.click(screen.getByTestId('cues-save'))
    expect(await screen.findByTestId('cues-save-failed')).toHaveTextContent(said)
    expect([...unsavedCueTracks()]).toEqual(['103'])
  })

  // The palette has no Save body beside it to say the program, so it keeps the long name
  // while the menu line, under a body that already names rekordbox, can stay short.
  it('hands the command palette this same save, naming the program the menu line leaves out', async () => {
    other()
    const actionsRef: { current: CueActions | null } = { current: null }
    suggested()
    const { saveRekordboxCues } = setup({ actionsRef })
    await ready()
    await reviewing()
    expect(actionsRef.current?.saveAll).toBeUndefined()
    acceptOne()
    const all = await saveAllItem()
    expect(all.textContent).toBe('Save 2 tracks')
    expect(actionsRef.current?.saveAll).toMatchObject({
      label: 'Save 2 tracks to rekordbox',
      saving: false,
    })
    actionsRef.current?.saveAll?.run()
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    expect(saveRekordboxCues.mock.calls[0][0]).toHaveLength(2)
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual([]))
    expect(actionsRef.current?.saveAll).toBeUndefined()
  })

  it('takes the save back from the palette when the cue editor goes away', async () => {
    other()
    const actionsRef: { current: CueActions | null } = { current: null }
    suggested()
    setup({ actionsRef })
    await ready()
    await reviewing()
    acceptOne()
    await saveAllItem()
    cleanup()
    expect(actionsRef.current).toBeNull()
  })

  it('is not offered while only this track is unsaved, where its own Guardar does it', async () => {
    suggested()
    setup()
    await ready()
    await reviewing()
    acceptOne()
    expect(screen.queryByTestId('cues-save-all')).toBeNull()
  })

  it('never saves what is still only proposed, on this track or another', async () => {
    other()
    keepAutoMark('105', { kind: 'proposed', proposals: found(bar(16)) })
    suggested()
    const { saveRekordboxCues } = setup()
    await ready()
    await reviewing()
    seekStrip(bar(64))
    fireEvent.click(screen.getByTestId(`cue-proposal-accept-${bar(64)}`))
    fireEvent.click(await saveAllItem())
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    const [reqs] = saveRekordboxCues.mock.calls[0]
    expect(reqs.map((r) => r.contentId).sort()).toEqual(['103', '104'])
    const mine = reqs.find((r) => r.contentId === '103')
    expect(mine?.wanted.some((c) => c.ms === bar(128))).toBe(false)
    expect(autoMarkOf('105')).toEqual({ kind: 'proposed', proposals: found(bar(16)) })
  })

  it('says nothing under the track about what Auto learns, since DJs do not care while they mark', async () => {
    setup()
    await ready()
    await wordsLoaded()
    expect(screen.queryByText(/Auto learns/)).toBeNull()
  })
})
