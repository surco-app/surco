// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { DropInput, DropProposal, DropTaste } from '../../../shared/autoCue'
import { type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import type { CueQuantize } from '../../../shared/cueQuantize'
import { checkOfAudit } from '../../../shared/gridAudit'
import type { GridFit } from '../../../shared/gridEdit'
import type { TrackCues } from '../../../shared/types'
import { resetEditorSections } from '../hooks/useEditorSections'
import i18n from '../i18n'
import { acceptAutoMarks } from '../lib/cueAutoMark'
import {
  autoMarkAnswered,
  autoMarkOf,
  keepAutoMark,
  keepSavingAll,
  resetCueSession,
} from '../lib/cueSession'
import { judgeAuto } from '../lib/gridAdjust'
import { gridNote } from '../lib/gridNote'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { saveAllItem } from '../test/cueSaveAll'
import { tellsVerdict, toldBy } from '../test/gridSlot'
import { auditHeard } from '../test/heardGrid'
import { savedRead } from '../test/savedRead'
import { CuesSection } from './CuesSection'

const dropProposals = vi.hoisted(() =>
  vi.fn<(input: DropInput, taste: DropTaste | null) => DropProposal[]>(),
)
vi.mock('../../../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/autoCue')>()
  return { ...actual, autoCue: { ...actual.autoCue, dropProposals } }
})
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
const sure = (ms: number): DropProposal => ({ ms, sure: true, quietBars: 8 })

afterEach(() => {
  cleanup()
  resetEditorSections()
  resetCueSession()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  dropProposals.mockReset().mockReturnValue(DROPS.map(sure))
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
  const readOf = (id: string): TrackCues => ({
    ...READ,
    grid,
    cues,
    contentId: id,
    clockLeadMs: 0,
  })
  const taken = new Map<string, TrackCues>()
  const save = vi.fn<Api['cues']['save']>(async (reqs) => {
    for (const r of reqs) taken.set(r.contentId, savedRead(readOf(r.contentId), r))
    return { skipped: [] }
  })
  installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => taken.get(id) ?? readOf(id)),
      dropInput,
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => WORDS),
      gridFit: vi.fn<Api['cues']['gridFit']>(async () => fit),
      gridAudit: vi.fn<Api['cues']['gridAudit']>(async (_id, beats) => auditHeard(heard, beats)),
      save,
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(ids.map((id) => [id, { cues, fingerprint: READ.fingerprint }])),
      ),
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (id: string) => (
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine', cueQuantize }}>
        <CuesSection
          cue={{ contentId: id, path: '/m/g.wav', label: 'Gowan' }}
          open
          onToggle={vi.fn()}
        />
      </SettingsProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(tree(contentId))
  return {
    save,
    dropInput,
    show: (id: string) => rerender(tree(id)),
    gridAudit: window.api.cues.gridAudit as ReturnType<typeof vi.fn<Api['cues']['gridAudit']>>,
  }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-detail')).toBeInTheDocument())
const toggle = () => screen.getByTestId('cues-auto-grid')
// Suggestions to review reach a track on their own, here kept for it as a batch leaves them:
// Auto mark places what it finds, so it never leaves any to review unless Accept is busy.
const suggested = (proposals = DROPS.map(sure), contentId = '103') =>
  keepAutoMark(contentId, { kind: 'proposed', proposals })
const suggest = () => screen.findByTestId('cues-auto-review')
const pressAutoMark = async () => {
  await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeEnabled())
  fireEvent.click(screen.getByTestId('cues-auto-mark'))
}
const placed = () =>
  screen
    .queryAllByTestId(/^cue-wave-call-/)
    .map((el) => Number(el.dataset.testid?.replace('cue-wave-call-', '')))
    .sort((a, b) => a - b)
const undo = () => fireEvent.click(screen.getByTestId('cues-step-back'))

describe('the grid fix inside the Auto mark suggestions', () => {
  it('is offered, pressed, when the grid is off the kicks while suggestions wait', async () => {
    suggested()
    setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    expect(toggle()).toHaveAccessibleName('Align the grid too')
    expect(screen.getByTestId('cues-auto-review')).toContainElement(toggle())
  })

  // The header is drawn flat: a toggle is a loose icon whose state is its colour, so a border
  // made it the last box in the row. Pressed it takes the warning colour, off it is faint.
  it('draws the toggle as a loose icon, its state in its colour alone', async () => {
    suggested()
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

  // The list flags a grid on another tempo and Accept offers to fit it, so Cuadrar beside them
  // asks for the press too and says the same thing, never a dark button on a flagged track.
  it('is offered on a grid the reading hears at another tempo, as the list and Cuadrar tell it', async () => {
    const real = vi.mocked(checkOfAudit).getMockImplementation()
    vi.mocked(checkOfAudit).mockImplementation(() => ({ kind: 'tempo' }))
    try {
      suggested()
      setup(LATE)
      await ready()
      await suggest()
      await waitFor(() => expect(toggle()).toBeInTheDocument())
      const fit = screen.getByTestId('cues-fit-grid')
      expect(fit).toHaveAttribute('data-needs-fix', 'true')
      expect(toldBy('cues-fit-grid')).toBe('offTempo')
      const listed = gridNote({ kind: 'tempo' }, 20, i18n.t, 'en', 'rekordbox')
      expect(listed?.title).toBe("The grid's BPM doesn't match the audio")
      expect(fit).toHaveAccessibleDescription(listed?.title ?? '')
    } finally {
      if (real) vi.mocked(checkOfAudit).mockImplementation(real)
    }
  })

  it('stays out of the bar when the grid is already on the kicks', async () => {
    suggested()
    setup(ON_BEAT)
    await ready()
    await suggest()
    await waitFor(() => expect(screen.getByTestId('cues-fit-grid')).toBeEnabled())
    expect(screen.queryByTestId('cues-auto-grid')).toBeNull()
  })

  it('fits the grid and then places the cues on the beats of the fitted grid with Accept', async () => {
    suggested()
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
    expect(autoMarkAnswered('103')).toBe(true)
  })

  it('leaves the track as already marked once the cues placed on the fitted grid are saved', async () => {
    suggested()
    const { save } = setup(LATE)
    await ready()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(autoMarkOf('103')?.kind).not.toBe('marked')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalled())
    await waitFor(() => expect(autoMarkOf('103')).toEqual({ kind: 'marked' }))
    expect(screen.queryByTestId('cues-auto-marked')).toBeNull()
  })

  it('fits the grid and places the cues on its beats with the Auto mark press alone', async () => {
    const { save } = setup(LATE)
    await ready()
    await waitFor(() =>
      expect(screen.getByTestId('cues-fit-grid')).toHaveAttribute('data-needs-fix', 'true'),
    )
    await pressAutoMark()
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).not.toContain(128000)
    const offset = placed()[0] % 500
    expect(offset).not.toBe(0)
    expect(placed().every((ms) => ms % 500 === offset)).toBe(true)
    expect(placed()).toEqual(expect.arrayContaining(DROPS.map((ms) => ms + offset)))
    expect(screen.getByTestId('cues-fit-grid')).not.toHaveAttribute('data-needs-fix')
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
    expect(save).not.toHaveBeenCalled()
    expect(autoMarkAnswered('103')).toBe(true)
    undo()
    expect(placed()).toEqual([])
    expect(screen.getByTestId('cues-fit-grid')).toHaveAttribute('data-needs-fix', 'true')
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
  })

  // Auto mark's grid step squares the grid as Cuadrar would, and Cuadrar's slot went on saying
  // how far off the grid it replaced was. It says what a press of Cuadrar that leaves the grid
  // unsaved says, with nothing beside the button changing size; the single undo takes it back
  // with the grid and the cues, and the redo brings it again.
  it('says beside Cuadrar that the grid was squared when the Auto mark press squares it', async () => {
    const { save } = setup(LATE)
    await ready()
    const button = () => screen.getByTestId('cues-fit-grid')
    const slot = () => screen.getByTestId('cues-fit-grid-slot')
    await waitFor(() => expect(button()).toHaveAttribute('data-needs-fix', 'true'))
    const before = toldBy('cues-fit-grid')
    const boxes = [button().className, slot().className]
    await pressAutoMark()
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
    expect(button()).toHaveAccessibleDescription(
      /^Grid aligned\. It was \d+ ms off the beats and is now \d+ ms/,
    )
    expect([button().className, slot().className]).toEqual(boxes)
    expect(screen.queryAllByTestId('cue-detail-grid-before')).toEqual([])
    const editor = screen.getByTestId('cues-editor')
    fireEvent.keyDown(editor, { key: 'z', metaKey: true })
    await waitFor(() => expect(placed()).toEqual([]))
    expect(toldBy('cues-fit-grid')).toBe(before)
    expect([button().className, slot().className]).toEqual(boxes)
    fireEvent.keyDown(editor, { key: 'Z', metaKey: true, shiftKey: true })
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(toldBy('cues-fit-grid')).toBe('adjusted')
    expect(save).not.toHaveBeenCalled()
  })

  // The undo that takes Auto mark's press back takes «Cuadrada» with it. Saving leaves no undo:
  // the editor opens again on what the program holds, and «Cuadrada» went with the save though
  // the grid saved was the one squared, as it stays after a press of Cuadrar that saved.
  it('keeps saying the grid was squared once the DJ saves what the Auto mark press placed', async () => {
    const { save } = setup(LATE)
    await ready()
    await waitFor(() =>
      expect(screen.getByTestId('cues-fit-grid')).toHaveAttribute('data-needs-fix', 'true'),
    )
    await pressAutoMark()
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('adjusted'))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
    await new Promise((r) => setTimeout(r, 50))
    expect(toldBy('cues-fit-grid')).toBe('adjusted')
  })

  // The audio of a program that reads it lands after the press: by then the DJ may be on
  // another track, which never asked for those marks.
  it('places nothing on the track opened next when the read ends after leaving', async () => {
    const { dropInput, show } = setup(LATE, 'engine:4')
    let land = () => {}
    dropInput.mockImplementation(
      () =>
        new Promise((resolve) => {
          land = () => resolve({ grid: GRID, phrases: [], words: WORDS })
        }),
    )
    await ready()
    await pressAutoMark()
    await waitFor(() => expect(dropInput).toHaveBeenCalled())
    show('engine:5')
    await ready()
    land()
    await new Promise((r) => setTimeout(r, 50))
    expect(placed()).toEqual([])
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
  })

  // The editor takes a track's kept suggestions as it opens: a batch that keeps some while the
  // press reads the audio never puts them on its bar, and only what the press found is placed.
  it('places only what the press found, as a batch’s suggestions kept while it reads never reach the open editor', async () => {
    const { dropInput } = setup(ON_BEAT, 'engine:4')
    let land = () => {}
    dropInput.mockImplementation(
      () =>
        new Promise((resolve) => {
          land = () => resolve({ grid: GRID, phrases: [], words: WORDS })
        }),
    )
    dropProposals.mockReturnValue([sure(64000)])
    await ready()
    await pressAutoMark()
    await waitFor(() => expect(dropInput).toHaveBeenCalled())
    act(() => suggested(undefined, 'engine:4'))
    act(() => suggested([sure(256000)], 'engine:4'))
    await new Promise((r) => setTimeout(r, 20))
    expect(placed()).toEqual([])
    land()
    await waitFor(() => expect(placed()).toContain(64000))
    expect(placed()).not.toContain(128000)
    expect(placed()).not.toContain(256000)
  })

  it('takes one undo to go back, cues and grid together, as one Accept laid both', async () => {
    suggested()
    setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    undo()
    expect(placed()).toEqual([])
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
  })

  it('does the same with Return', async () => {
    suggested()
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
    suggested()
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
    suggested()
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
    expect(autoMarkAnswered('103')).toBe(true)
  })

  it('places only the suggestions still on the bar, so one the DJ removed does not come back', async () => {
    suggested()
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

  it('places on the fitted grid what it reads of a program that reads the audio, reading it once', async () => {
    const { dropInput } = setup(LATE, 'engine:4')
    await ready()
    await waitFor(() =>
      expect(screen.getByTestId('cues-fit-grid')).toHaveAttribute('data-needs-fix', 'true'),
    )
    await pressAutoMark()
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toEqual(expect.arrayContaining(DROPS.map((ms) => ms + 46)))
    expect(dropInput).toHaveBeenCalledTimes(1)
    expect(dropProposals).toHaveBeenCalledTimes(1)
  })

  // A fit that moves the grid earlier carries a suggestion on the first beat to 0:00.000, a
  // position that reads as false: it must still be placed there, not dropped or moved.
  it('places a suggestion on the first beat at 0:00.000 when the fit moves the grid there', async () => {
    suggested([sure(40)])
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
    suggested()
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
  const movedByHand = async (proposals?: DropProposal[]) => {
    suggested(proposals)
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
    await movedByHand([sure(DROPS[0]), { ms: DROPS[1], sure: false, quietBars: 1 }])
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
  const said = (kind: string, sentence: string | RegExp) => {
    expect(toldBy('cues-fit-grid')).toBe(kind)
    expect(screen.getByTestId('cues-fit-grid')).toHaveAccessibleDescription(sentence)
  }
  const accepted = async () => {
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
  }

  it('places the suggestions on the grid as it is when the fit does not read closer', async () => {
    suggested()
    const { save } = setup(LATE, '103', { bpm: 120, firstMs: 120 })
    await accepted()
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    said('noBetter', 'Aligning it does not improve it')
    expect(save).not.toHaveBeenCalled()
  })

  it('places the suggestions on the grid as it is when the fit would move a cue off its beat', async () => {
    suggested()
    const { save } = setup({ bpm: 120.6, firstMs: 46 }, '103', LATE, GRID, 'bar', [
      { id: 'c1', ms: 300000, kind: 1, color: 0 },
    ])
    await accepted()
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    said('cueJump', /A cue would move \d+ ms/)
    expect(save).not.toHaveBeenCalled()
  })

  // Auto mark placed its CALLs on the grid as it was and the slot said why the grid stayed. ⌘Z
  // took the CALLs back and the slot went on saying the press's verdict over a track as it
  // opened, with the light off, as if a press of Cuadrar had said it. Undone, the press is gone
  // and the slot says what it said before it; redone, the verdict comes back with the CALLs.
  it('says again what it said before the press once its single undo takes the press back', async () => {
    const { save } = setup({ bpm: 120.6, firstMs: 46 }, '103', LATE, GRID, 'bar', [
      { id: 'c1', ms: 300000, kind: 1, color: 0 },
    ])
    await ready()
    await waitFor(() =>
      expect(screen.getByTestId('cues-fit-grid')).toHaveAttribute('data-needs-fix', 'true'),
    )
    const before = toldBy('cues-fit-grid')
    await pressAutoMark()
    await waitFor(() => expect(placed()).toEqual(expect.arrayContaining(DROPS)))
    said('cueJump', /A cue would move \d+ ms/)
    const editor = screen.getByTestId('cues-editor')
    fireEvent.keyDown(editor, { key: 'z', metaKey: true })
    await waitFor(() => expect(placed()).toEqual([]))
    expect(toldBy('cues-fit-grid')).toBe(before)
    expect(screen.getByTestId('cues-fit-grid')).toHaveAttribute('data-needs-fix', 'true')
    fireEvent.keyDown(editor, { key: 'Z', metaKey: true, shiftKey: true })
    await waitFor(() => expect(placed()).toEqual(expect.arrayContaining(DROPS)))
    expect(toldBy('cues-fit-grid')).toBe('cueJump')
    expect(save).not.toHaveBeenCalled()
  })

  // A tempo heard that has nothing to do with the grid's leaves Auto nothing to lay, so Accept
  // places the suggestions at once on the grid as it is, and says why the toggle did nothing.
  it('places the suggestions on the grid as it is when Surco hears another tempo', async () => {
    suggested()
    const { save } = setup({ bpm: 121.5, firstMs: 46 }, '103', LATE, GRID, 'bar', [
      { id: 'c1', ms: 300000, kind: 1, color: 0 },
    ])
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    const judged = vi.mocked(judgeAuto).mock.calls.length
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    expect(vi.mocked(judgeAuto).mock.calls.length).toBe(judged)
    said('tempo', 'Surco hears 121.5 BPM and rekordbox says 120')
    expect(save).not.toHaveBeenCalled()
  })

  it('says again what it said before Accept once the undo takes back what it placed on another tempo', async () => {
    suggested()
    setup({ bpm: 121.5, firstMs: 46 }, '103', LATE, GRID, 'bar', [
      { id: 'c1', ms: 300000, kind: 1, color: 0 },
    ])
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    const before = toldBy('cues-fit-grid')
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    said('tempo', 'Surco hears 121.5 BPM and rekordbox says 120')
    undo()
    await waitFor(() => expect(placed()).toEqual([]))
    expect(toldBy('cues-fit-grid')).toBe(before)
  })

  it('places the suggestions on the grid as it is when the fresh reading measures nothing', async () => {
    suggested()
    const { save, gridAudit } = setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    gridAudit.mockImplementation(async () => null)
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    said('unmeasured', 'No beats to measure')
    expect(save).not.toHaveBeenCalled()
  })

  // The file cannot be heard now, and main hands back what an older detector read of it.
  it('places the suggestions on the grid as it is when the only reading is an older detector’s', async () => {
    suggested()
    const { save, gridAudit } = setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    const heard = gridAudit.getMockImplementation()
    gridAudit.mockImplementation(async (...args) => {
      const audit = (await heard?.(...args)) ?? null
      return audit && { ...audit, stale: true }
    })
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    said('unmeasured', 'No beats to measure')
    expect(save).not.toHaveBeenCalled()
  })

  it('places the suggestions on the grid as it is when the only fit is an older detector’s', async () => {
    suggested()
    const { save } = setup({ ...LATE, stale: true }, '103', LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    said('unmeasured', 'No beats to measure')
    expect(save).not.toHaveBeenCalled()
  })

  it('places the suggestions on the grid as it is when the fresh reading hears it on the beats', async () => {
    suggested()
    const { save, gridAudit } = setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    gridAudit.mockImplementation(async (_id, beats) => auditHeard(ON_BEAT, beats))
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    said('on', 'The grid was already on the beats. Nothing was changed')
    expect(save).not.toHaveBeenCalled()
  })

  // Fitting that lands on the grid already there tries nothing, so there is nothing to judge
  // and nothing to say: the suggestions go down at once, as a plain accept.
  it('places at once with no judgement and no reason when the fit is the grid as it is', async () => {
    suggested()
    setup(ON_BEAT, '103', LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    const judged = vi.mocked(judgeAuto).mock.calls.length
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    expect(vi.mocked(judgeAuto).mock.calls.length).toBe(judged)
    expect(tellsVerdict('cues-fit-grid')).toBe(false)
  })
})

// The judgement waits for a fresh reading of the grid, and the DJ goes on meanwhile. What
// Accept places is what is on the bar once the verdict is in: a suggestion they removed, a
// Discard or a save in between are answers given after the press, and they stand.
describe('Accept while it judges', () => {
  const holdAudit = (gridAudit: ReturnType<typeof setup>['gridAudit'], heard = LATE) => {
    const held: (() => void)[] = []
    gridAudit.mockImplementation(
      (_id, beats) => new Promise((resolve) => held.push(() => resolve(auditHeard(heard, beats)))),
    )
    return async () => {
      await waitFor(() => expect(held.length).toBeGreaterThan(0))
      for (let round = 0; round < 4; round++) {
        for (const release of held.splice(0)) release()
        await new Promise((r) => setTimeout(r, 20))
      }
    }
  }
  const accept = () => screen.getByTestId('cues-auto-accept')
  const judgedOnce = async (judged: number) => {
    await waitFor(() => expect(vi.mocked(judgeAuto).mock.calls.length).toBe(judged + 1))
    await vi.mocked(judgeAuto).mock.results.at(-1)?.value
    await waitFor(() =>
      expect(
        screen.queryByTestId('cues-fit-grid') ?? screen.getByTestId('cues-grid-auto'),
      ).not.toHaveAttribute('aria-busy'),
    )
  }
  const pressed = async (
    cues: TrackCues['cues'] = [],
    full = false,
    fit = LATE,
    heard = LATE,
    proposals?: DropProposal[],
  ) => {
    suggested(proposals)
    const api = setup(fit, '103', heard, GRID, 'bar', cues)
    await ready()
    await suggest()
    if (full) fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    const judged = vi.mocked(judgeAuto).mock.calls.length
    const release = holdAudit(api.gridAudit, heard)
    fireEvent.click(accept())
    await waitFor(() => expect(vi.mocked(judgeAuto).mock.calls.length).toBe(judged + 1))
    return { ...api, judged, release }
  }

  it('spins over its hidden label while it judges, holding its width, and takes the next Accept', async () => {
    const { release, gridAudit } = await pressed()
    await waitFor(() => expect(accept()).toHaveAttribute('aria-busy', 'true'))
    const spinner = screen.getByTestId('cues-auto-accept-spinner')
    expect(spinner.parentElement).toBe(accept())
    expect(spinner).toHaveClass('absolute')
    expect(screen.getByTestId('cues-auto-accept-label')).not.toBeVisible()
    await release()
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    undo()
    undo()
    gridAudit.mockImplementation(async (_id, beats) => auditHeard(LATE, beats))
    suggested()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await suggest()
    expect(accept()).not.toHaveAttribute('aria-busy')
    expect(screen.queryByTestId('cues-auto-accept-spinner')).toBeNull()
    expect(screen.getByTestId('cues-auto-accept-label')).toBeVisible()
    fireEvent.click(accept())
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
  })

  it('does not bring back a suggestion the DJ removed meanwhile, and places the rest', async () => {
    const { release } = await pressed()
    fireEvent.mouseEnter(screen.getByTestId('cue-wave-suggestion-hit-128000'))
    fireEvent.click(screen.getByTestId('cue-wave-suggestion-drop-128000'))
    await release()
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toContain(256046)
    expect(placed()).not.toContain(128046)
    expect(placed()).not.toContain(128000)
  })

  it('places nothing once the DJ discarded the suggestions meanwhile', async () => {
    const { release, judged } = await pressed()
    fireEvent.click(screen.getByTestId('cues-auto-discard'))
    await release()
    await judgedOnce(judged)
    await new Promise((r) => setTimeout(r, 20))
    expect(placed()).toEqual([])
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
  })

  // A Save right after Accept is the DJ saving what he accepted: it waits for the verdict and
  // writes the cues Accept places, never the draft without them.
  const wantedMs = (save: ReturnType<typeof setup>['save'], id = '103') =>
    (save.mock.calls[0]?.[0].find((r) => r.contentId === id)?.wanted ?? [])
      .map((w) => w.ms)
      .sort((a, b) => a - b)

  it('saves what the DJ accepted along with the draft he saved meanwhile', async () => {
    const { release, save } = await pressed([{ id: 'c1', ms: 300000, kind: 1, color: 0 }])
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    fireEvent.click(screen.getByTestId('cues-save'))
    await new Promise((r) => setTimeout(r, 20))
    expect(save).not.toHaveBeenCalled()
    await release()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(wantedMs(save)).toEqual(expect.arrayContaining(DROPS))
    expect(wantedMs(save)).not.toContain(300000)
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
  })

  it('saves the cues Accept places on the fitted grid when ⌘S comes before the verdict', async () => {
    const { release, save } = await pressed()
    expect(screen.getByTestId('cues-save')).toBeEnabled()
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 's', metaKey: true })
    await new Promise((r) => setTimeout(r, 20))
    expect(save).not.toHaveBeenCalled()
    await release()
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(wantedMs(save)).toEqual(expect.arrayContaining(DROPS.map((ms) => ms + 46)))
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
  })

  // The verdict landing while a Save all still checked its tracks dropped the save waiting on
  // it, since no save starts meanwhile, and the DJ's ⌘S was lost without a word.
  it('keeps a save pressed before the verdict while a Save all runs, and makes it once that is done', async () => {
    const { release, save } = await pressed()
    act(() => keepSavingAll(true))
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 's', metaKey: true })
    await release()
    await new Promise((r) => setTimeout(r, 20))
    expect(save).not.toHaveBeenCalled()
    act(() => keepSavingAll(false))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(wantedMs(save)).toEqual(expect.arrayContaining(DROPS.map((ms) => ms + 46)))
  })

  it('saves what the DJ accepted with Save all pressed before the verdict', async () => {
    const api = setup(LATE, '104', LATE, GRID, 'bar', [{ id: 'c1', ms: 300000, kind: 0, color: 0 }])
    await ready()
    await waitFor(() => expect(placed()).toEqual([300000]))
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    suggested()
    api.show('103')
    await waitFor(() => expect(placed()).toEqual([300000]))
    fireEvent.click(screen.getByTestId('cues-clear-all'))
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    const judged = vi.mocked(judgeAuto).mock.calls.length
    const release = holdAudit(api.gridAudit)
    fireEvent.click(accept())
    await waitFor(() => expect(vi.mocked(judgeAuto).mock.calls.length).toBe(judged + 1))
    fireEvent.click(await saveAllItem())
    await new Promise((r) => setTimeout(r, 20))
    expect(api.save).not.toHaveBeenCalled()
    await release()
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1))
    expect(wantedMs(api.save)).toEqual(expect.arrayContaining(DROPS.map((ms) => ms + 46)))
    expect(api.save.mock.calls[0]?.[0].map((r) => r.contentId)).toContain('104')
  })

  it('places nothing and says nothing once the DJ moved to another track', async () => {
    const { release, judged, show } = await pressed()
    suggested(undefined, '104')
    show('104')
    await suggest()
    await release()
    await vi.mocked(judgeAuto).mock.results[judged]?.value
    await waitFor(() =>
      expect(screen.getByTestId('cues-fit-grid')).not.toHaveAttribute('aria-busy'),
    )
    await new Promise((r) => setTimeout(r, 20))
    expect(placed()).toEqual([])
    expect(screen.getByTestId('cues-auto-review')).toBeInTheDocument()
    expect(tellsVerdict('cues-fit-grid')).toBe(false)
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
  })

  // What the DJ accepted is his answer even when he leaves before the verdict: it waits for him
  // in the track's draft on the grid as it is, as Accept placed it before it judged the fit.
  it('keeps what the DJ accepted in the draft of the track he left before the verdict, on the grid as it is', async () => {
    const { release, judged, show, save } = await pressed()
    expect(autoMarkAnswered('103')).toBe(false)
    show('104')
    await release()
    await vi.mocked(judgeAuto).mock.results[judged]?.value
    await new Promise((r) => setTimeout(r, 20))
    expect(autoMarkAnswered('103')).toBe(true)
    show('103')
    await waitFor(() => expect(placed()).toEqual(expect.arrayContaining(DROPS)))
    expect(placed().every((ms) => ms % 500 === 0)).toBe(true)
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
    expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
  })

  // A suggestion he removed after the press is an answer too: it does not come back in the draft.
  it('keeps in the draft of the track he left only the suggestions still on the bar', async () => {
    const { release, judged, show } = await pressed([], false, LATE, LATE, [
      sure(128000),
      sure(256000),
      sure(384000),
    ])
    fireEvent.mouseEnter(screen.getByTestId('cue-wave-suggestion-hit-256000'))
    fireEvent.click(screen.getByTestId('cue-wave-suggestion-drop-256000'))
    show('104')
    await release()
    await vi.mocked(judgeAuto).mock.results[judged]?.value
    await new Promise((r) => setTimeout(r, 20))
    expect(autoMarkAnswered('103')).toBe(true)
    show('103')
    await waitFor(() => expect(placed()).toEqual(expect.arrayContaining([128000, 384000])))
    expect(placed()).not.toContain(256000)
  })

  it('places what the DJ accepted on the grid as it is when he leaves full screen before the verdict', async () => {
    const { release } = await pressed([], true)
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(placed()).toEqual(expect.arrayContaining(DROPS)))
    const asItIs = placed()
    expect(asItIs.every((ms) => ms % 500 === 0)).toBe(true)
    await release()
    await new Promise((r) => setTimeout(r, 20))
    expect(placed()).toEqual(asItIs)
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
    expect(autoMarkAnswered('103')).toBe(true)
  })

  it('places the suggestions on the fitted grid after a cue marked by hand and undone', async () => {
    suggested()
    const api = setup(LATE)
    await ready()
    await suggest()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    const judged = vi.mocked(judgeAuto).mock.calls.length
    const release = holdAudit(api.gridAudit)
    fireEvent.click(accept())
    await waitFor(() => expect(vi.mocked(judgeAuto).mock.calls.length).toBe(judged + 1))
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'm' })
    await waitFor(() => expect(placed()).toEqual([0]))
    undo()
    expect(placed()).toEqual([])
    await release()
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toEqual(expect.arrayContaining(DROPS.map((ms) => ms + 46)))
    expect(placed().every((ms) => ms % 500 === 46)).toBe(true)
  })

  // Between the verdict and the render that places the suggestions, a Return still runs the
  // Accept of the last render, which knew of no judgement under way.
  it('places once and judges once when Return comes again right as the verdict lands', async () => {
    suggested()
    setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    const judged = vi.mocked(judgeAuto).mock.calls.length
    const real = vi.mocked(judgeAuto).getMockImplementation()
    const editor = screen.getByTestId('cues-editor')
    vi.mocked(judgeAuto).mockImplementationOnce(async (input) => {
      const verdict = await real?.(input)
      let after = Promise.resolve()
      for (let i = 0; i < 6; i++) after = after.then(() => {})
      void after.then(() => fireEvent.keyDown(editor, { key: 'Enter' }))
      return verdict as Awaited<ReturnType<typeof judgeAuto>>
    })
    fireEvent.keyDown(editor, { key: 'Enter' })
    fireEvent.keyDown(editor, { key: 'Enter' })
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    await new Promise((r) => setTimeout(r, 50))
    expect(vi.mocked(judgeAuto).mock.calls.length - judged).toBe(1)
    expect(placed()).toEqual(expect.arrayContaining(DROPS.map((ms) => ms + 46)))
    undo()
    expect(placed()).toEqual([])
  })

  // The verdict here throws on its second read, which is the one placing makes.
  it('logs a throw while placing and lets Accept go', async () => {
    suggested()
    setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    const logError = vi.fn<Api['logError']>()
    window.api.logError = logError
    const real = vi.mocked(judgeAuto).getMockImplementation()
    let reads = 0
    vi.mocked(judgeAuto).mockImplementationOnce(async (input) => {
      const verdict = (await real?.(input)) as Awaited<ReturnType<typeof judgeAuto>>
      return {
        ...verdict,
        get kind() {
          reads++
          if (reads > 1) throw new Error('placing failed')
          return 'adjusted'
        },
      } as Awaited<ReturnType<typeof judgeAuto>>
    })
    fireEvent.click(accept())
    await waitFor(() => expect(logError).toHaveBeenCalledWith('Error: placing failed'))
    await waitFor(() => expect(accept()).not.toHaveAttribute('aria-busy'))
    expect(placed()).toEqual([])
  })

  // Suggestions found after the press were never pressed: Accept answers only the ones it saw.
  it('places nothing found after the press, leaving the new suggestions on the bar', async () => {
    const { release, judged } = await pressed()
    fireEvent.click(screen.getByTestId('cues-auto-discard'))
    await pressAutoMark()
    await suggest()
    await release()
    await judgedOnce(judged)
    await new Promise((r) => setTimeout(r, 20))
    expect(placed()).toEqual([])
    expect(screen.getByTestId('cues-auto-review')).toBeInTheDocument()
    expect(accept()).not.toHaveAttribute('aria-busy')
  })

  // A drag under way is the DJ setting the grid: the fit judged before it is void, and the
  // suggestions wait for the grid the drag leaves.
  describe('with the grid moved by hand as the verdict lands', () => {
    const stage = () => screen.getByTestId('cue-detail')
    const bars = () => screen.getAllByTestId('cue-detail-bar').map((b) => Number(b.dataset.ms))
    const dragging = async () => {
      const run = await pressed([], true, STRETCHED)
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100, altKey: true })
      fireEvent.mouseMove(window, { clientX: 120 })
      fireEvent.mouseMove(window, { clientX: 135 })
      await run.release()
      await judgedOnce(run.judged)
      return run
    }

    it('places the suggestions on the dragged grid once the drag ends, and lets Accept go', async () => {
      await dragging()
      expect(placed()).toEqual([])
      fireEvent.mouseUp(window, { clientX: 135 })
      await waitFor(() => expect(placed().length).toBeGreaterThan(0))
      const first = bars()[0]
      expect(first % 500).not.toBe(0)
      expect(bars()[1] - first).toBe(2000)
      expect(placed().every((ms) => Math.abs((ms - first) % 2000) < 1)).toBe(true)
      expect(screen.queryByTestId('cues-auto-accept')).toBeNull()
    })

    it('takes the cues back with the first undo and leaves the grid where the DJ dragged it, since Accept did not set that grid', async () => {
      await dragging()
      fireEvent.mouseUp(window, { clientX: 135 })
      await waitFor(() => expect(placed().length).toBeGreaterThan(0))
      const dragged = bars()[0]
      undo()
      expect(placed()).toEqual([])
      expect(bars()[0]).toBe(dragged)
    })

    // The drag is the DJ setting the grid by hand: Accept waits for it, so what the button
    // finds then is left to answer once the grid is where they want it.
    it('leaves what the button found proposed when it lands mid drag', async () => {
      setup(LATE)
      await ready()
      fireEvent.click(screen.getByTestId('section-maximize'))
      fireEvent.click(await screen.findByTestId('cues-auto-discard'))
      await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeEnabled())
      fireEvent.mouseDown(stage(), { button: 0, clientX: 100, altKey: true })
      fireEvent.mouseMove(window, { clientX: 120 })
      fireEvent.click(screen.getByTestId('cues-auto-mark'))
      fireEvent.mouseUp(window, { clientX: 120 })
      await new Promise((r) => setTimeout(r, 20))
      expect(screen.getByTestId('cues-auto-review')).toBeInTheDocument()
      expect(placed()).toEqual([])
    })

    it('leaves the suggestions on the bar and lets Accept go when Escape cancels the drag', async () => {
      await dragging()
      fireEvent.keyDown(document.body, { key: 'Escape' })
      await new Promise((r) => setTimeout(r, 20))
      expect(placed()).toEqual([])
      expect(screen.getByTestId('cues-auto-review')).toBeInTheDocument()
      expect(accept()).not.toHaveAttribute('aria-busy')
      expect(autoMarkAnswered('103')).toBe(false)
    })

    // Leaving full screen mid drag mounts the editor anew, so the waiting Accept goes with it:
    // the folded one is free and the suggestions are still on the bar.
    it('lets Accept go and leaves the suggestions on the bar when the drag goes with full screen', async () => {
      await dragging()
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() => expect(accept()).not.toHaveAttribute('aria-busy'))
      expect(placed()).toEqual([])
      expect(screen.getByTestId('cues-auto-review')).toBeInTheDocument()
      fireEvent.click(accept())
      await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    })

    // jsdom has no matchMedia and requestAnimationFrame never calls back here, so a jump stays
    // in flight at its start for as long as the test needs. The fit at 121 BPM reads on the
    // kicks, so it is an adjustment the jump makes void; the jump keeps the grid at 120.
    it('lands a jump in flight and places the suggestions on the grid it lands on', async () => {
      const run = await pressed([], true, STRETCHED, STRETCHED)
      for (let i = 0; i < 2; i++) {
        fireEvent.mouseDown(stage(), { button: 0, clientX: 200, altKey: true })
        fireEvent.mouseUp(window, { clientX: 200 })
      }
      fireEvent.doubleClick(stage(), { clientX: 200, altKey: true })
      expect(bars()[0] % 500).toBe(0)
      await run.release()
      await waitFor(() => expect(placed().length).toBeGreaterThan(0))
      const first = bars()[0]
      expect(first % 500).not.toBe(0)
      expect(bars()[1] - first).toBe(2000)
      expect(placed().every((ms) => Math.abs((ms - first) % 2000) < 1)).toBe(true)
      expect(screen.queryByTestId('cues-auto-accept')).toBeNull()
    })
  })
})

// Suggestions on screen wait for the grid: Auto never saves over them, and a fit it does not
// back stays off the screen.
describe('Auto with suggestions on screen', () => {
  it('fits the grid without saving it when the fit is an adjustment', async () => {
    suggested()
    const { save } = setup(LATE)
    await ready()
    await suggest()
    await waitFor(() => expect(screen.getByTestId('cues-fit-grid')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-fit-grid'))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    await waitFor(() =>
      expect(screen.getByTestId('cues-fit-grid')).not.toHaveAttribute('aria-busy'),
    )
    expect(screen.getByTestId('cues-save')).toBeEnabled()
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByTestId('cues-auto-review')).toBeInTheDocument()
  })

  it('leaves the grid off the screen and saves nothing when the fit does not read closer', async () => {
    suggested()
    const { save } = setup(LATE, '103', { bpm: 120, firstMs: 120 })
    await ready()
    await suggest()
    await waitFor(() => expect(screen.getByTestId('cues-fit-grid')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-fit-grid'))
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('noBetter'))
    expect(screen.getByTestId('cues-fit-grid')).toHaveAccessibleDescription(
      'Aligning it does not improve it',
    )
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByTestId('cues-auto-review')).toBeInTheDocument()
  })
})

// Suggestions that land while Auto judges are work the DJ has in hand by the verdict, as much
// as ones there at the press: an unasked save would take them away as his answer.
describe('Auto with suggestions arriving while it judges', () => {
  const judging = async (gridAudit: ReturnType<typeof setup>['gridAudit']) => {
    await waitFor(() => expect(screen.getByTestId('cues-fit-grid')).toBeEnabled())
    const held: (() => void)[] = []
    gridAudit.mockImplementation(
      (_id, beats) => new Promise((resolve) => held.push(() => resolve(auditHeard(LATE, beats)))),
    )
    const judged = vi.mocked(judgeAuto).mock.calls.length
    fireEvent.click(screen.getByTestId('cues-fit-grid'))
    await waitFor(() => expect(vi.mocked(judgeAuto).mock.calls.length).toBe(judged + 1))
    return async () => {
      gridAudit.mockImplementation(async (_id, beats) => auditHeard(LATE, beats))
      for (const release of held.splice(0)) release()
      await vi.mocked(judgeAuto).mock.results[judged]?.value
    }
  }

  it('leaves the fit on screen unsaved and the suggestions on the bar', async () => {
    const { save, gridAudit } = setup(LATE)
    await ready()
    const verdict = await judging(gridAudit)
    await pressAutoMark()
    await suggest()
    await verdict()
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    await new Promise((r) => setTimeout(r, 50))
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByTestId('cues-auto-review')).toBeInTheDocument()
  })

  // Discarded meanwhile, the suggestions were still work in hand when the DJ pressed Auto.
  it('saves nothing unasked when suggestions on screen at the press are discarded meanwhile', async () => {
    suggested()
    const { save, gridAudit } = setup(LATE)
    await ready()
    await suggest()
    const verdict = await judging(gridAudit)
    fireEvent.click(screen.getByTestId('cues-auto-discard'))
    await verdict()
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    await new Promise((r) => setTimeout(r, 50))
    expect(save).not.toHaveBeenCalled()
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

describe('Accept with a fit that splits a grid of one tempo', () => {
  // Accept never lays the split, so the grid on screen is the one it had: a second grid drawn
  // under it would show a move that never happened.
  it('draws no grid before on the wave, as nothing replaced the one on screen', async () => {
    suggested()
    setup(SPEEDS_UP)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    await vi.mocked(judgeAuto).mock.results.at(-1)?.value
    await waitFor(() => expect(toldBy('cues-fit-grid')).toBe('split'))
    expect(screen.queryAllByTestId('cue-detail-grid-before')).toHaveLength(0)
    expect(screen.queryByTestId('cue-detail-grid-shift')).toBeNull()
  })

  // A split saved by his routine Save would be written as his own reviewed grid, so Accept
  // never lays it: the suggestions go on the grid as it is, and only Auto puts the split on
  // screen, where he sees it and decides.
  it('places the suggestions on the grid as it is and says the fit would split it', async () => {
    suggested()
    const { save } = setup(SPEEDS_UP)
    await ready()
    await suggest()
    await waitFor(() => expect(toggle()).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-auto-accept'))
    await waitFor(() => expect(placed().length).toBeGreaterThan(0))
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    expect(placed().every((ms) => ms % 500 === 0)).toBe(true)
    const verdict = await vi.mocked(judgeAuto).mock.results.at(-1)?.value
    expect(verdict?.kind === 'adjusted' && verdict.draft.grid?.zones?.length).toBeGreaterThan(0)
    expect(save).not.toHaveBeenCalled()
    expect(toldBy('cues-fit-grid')).toBe('split')
    expect(screen.getByTestId('cues-fit-grid')).toHaveAccessibleDescription(
      'Align it in the editor',
    )
    undo()
    expect(placed()).toEqual([])
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
  })
})
