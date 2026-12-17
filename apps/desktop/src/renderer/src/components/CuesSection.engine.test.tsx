// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ComponentProps, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { DropInput, DropProposal, DropTaste } from '../../../shared/autoCue'
import { startDraft } from '../../../shared/cueDraft'
import { CALLS_ONLY, type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import { hotCueColor } from '../../../shared/rekordboxCueColors'
import { TRAKTOR_CUE_COLOR } from '../../../shared/traktorContent'
import type { Settings, TrackCues } from '../../../shared/types'
import { resetEditorSections } from '../hooks/useEditorSections'
import { trackCuesQuery } from '../hooks/useTrackCues'
import i18n from '../i18n'
import { autoMarkOf, keepDraft, resetCueSession, unsavedCueTracks } from '../lib/cueSession'
import { SettingsProvider } from '../lib/settingsContext'
import { type ApiOverrides, installApi } from '../test/api'
import { saveAllItem } from '../test/cueSaveAll'
import { auditHeard } from '../test/heardGrid'
import { hoverTooltip } from '../test/tooltip'
import { CuesSection } from './CuesSection'
import { AUTO_BOX } from './flowPickerRoom'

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
  contentId: 'engine:4',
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
  contentId = 'engine:4',
  dropInput: Api['cues']['dropInput'] = async () => null,
  over: ApiOverrides = {},
  traktorNmlPath = '',
  path = '/m/e.wav',
  strict = false,
  settings: Partial<Settings> = {},
  props: Partial<ComponentProps<typeof CuesSection>> = {},
) {
  const saveRekordboxCues = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
  installApi({
    ...over,
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async () => {
        if (read instanceof Error) throw read
        return read
      }),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      dropInput: vi.fn(dropInput),
      save: saveRekordboxCues,
      ...over.cues,
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (over: Partial<Settings> = settings) => (
    <QueryClientProvider client={client}>
      <SettingsProvider
        settings={{ cueFlows: KEPT, activeCueFlow: 'mine', traktorNmlPath, ...over }}
      >
        <CuesSection cue={{ contentId, path, label: 'Tengo' }} open onToggle={vi.fn()} {...props} />
      </SettingsProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(strict ? <StrictMode>{tree()}</StrictMode> : tree())
  return {
    client,
    saveRekordboxCues,
    rerenderWith: (over: Partial<Settings>) => rerender(tree(over)),
  }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-wave')).toBeInTheDocument())
const markAt = (ms: number) => {
  fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: ms / 1000 })
  fireEvent.mouseUp(window, { clientX: ms / 1000 })
  fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
}

describe('CuesSection on an Engine DJ track', () => {
  // Engine DJ keeps hot cues only and drops the CALLs Mi flujo places beside them, so the
  // track reads back without them. Compared whole, every save there read as refused.
  it('takes a save as done when Engine DJ reads it back without the CALLs it does not keep', async () => {
    let now = READ
    const save = vi.fn<Api['cues']['save']>(async ([req]) => {
      now = {
        ...READ,
        cues: req.wanted.filter((c) => c.kind !== 0).map((c, i) => ({ ...c, id: `s${i}` })),
        fingerprint: 'f1',
      }
      return { skipped: [] }
    })
    const onStepTrack = vi.fn()
    setup(
      READ,
      'engine:4',
      async () => null,
      { cues: { save, trackCues: vi.fn<Api['cues']['trackCues']>(async () => now) } },
      '',
      '/m/e.wav',
      false,
      {},
      { saveThen: 'next', onStepTrack },
    )
    await ready()
    markAt(bar(64))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][0][0].wanted.some((c) => c.kind === 0)).toBe(true)
    await waitFor(() => expect(onStepTrack).toHaveBeenCalledTimes(1))
    expect([...unsavedCueTracks()]).toEqual([])
  })

  it('saves to Engine DJ, not rekordbox', async () => {
    setup()
    await ready()
    expect(screen.getByTestId('cues-save')).toHaveAccessibleName('Save to Engine DJ')
  })

  it('reads nothing for Auto marcar until the DJ asks, so opening an Engine track never decodes it', async () => {
    const dropInput = vi.fn<Api['cues']['dropInput']>(async () => null)
    setup(READ, 'engine:4', dropInput)
    await ready()
    expect(screen.getByTestId('cues-auto-mark')).toBeEnabled()
    expect(dropInput).not.toHaveBeenCalled()
  })

  it('marks on Engine’s own beats, where the cues get saved, from what main gives it to detect on', async () => {
    const input: DropInput = {
      grid: GRID.map((b) => ({ ms: b.ms - 30, beat: b.beat })),
      phrases: [{ ms: bar(56) - 30, kind: 'up' }],
      words: new Uint16Array(3000),
    }
    dropProposals.mockReset().mockReturnValue([{ ms: bar(64) - 30, sure: true, quietBars: 8 }])
    setup(READ, 'engine:4', async () => input)
    await ready()
    fireEvent.click(screen.getByTestId('cues-auto-mark'))
    expect(await screen.findByTestId(`cue-wave-call-${bar(64)}`)).toBeInTheDocument()
    expect(dropProposals).toHaveBeenCalledWith(input, null)
  })

  it('proposes by itself in full screen once main gives it the audio', async () => {
    const input: DropInput = {
      grid: GRID,
      phrases: [],
      words: new Uint16Array(3000),
    }
    dropProposals.mockReset().mockReturnValue([{ ms: bar(64), sure: true, quietBars: 8 }])
    setup(READ, 'engine:4', async () => input)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    // The proposal waits AUTO_MARK_SETTLE_MS before reading the audio; under a full suite the
    // default 1 s left too little after it.
    expect(await screen.findByTestId('cues-auto-review', {}, { timeout: 3000 })).toBeInTheDocument()
  })

  it('says nothing in full screen when the audio cannot be read, leaving the button to answer', async () => {
    const dropInput = vi.fn<Api['cues']['dropInput']>(async () => null)
    setup(READ, 'engine:4', dropInput)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(dropInput).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeEnabled())
    expect(screen.queryByTestId('cues-auto-unreadable')).toBeNull()
    expect(autoMarkOf('engine:4')).toBeUndefined()
  })

  // A DJ stepping through tracks in full screen passes each one in a moment; reading the audio
  // of every cue-less track on the way queued a decode per track nobody looked at.
  it('reads the audio on its own only once the track has stayed open a moment', async () => {
    const dropInput = vi.fn<Api['cues']['dropInput']>(async () => null)
    setup(READ, 'engine:4', dropInput)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await new Promise((r) => setTimeout(r, 200))
    expect(dropInput).not.toHaveBeenCalled()
    await waitFor(() => expect(dropInput).toHaveBeenCalledTimes(1))
  })

  it('reads nothing for a track the DJ steps past before it settles', async () => {
    const dropInput = vi.fn<Api['cues']['dropInput']>(async () => null)
    setup(READ, 'engine:4', dropInput)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await new Promise((r) => setTimeout(r, 100))
    cleanup()
    await new Promise((r) => setTimeout(r, 500))
    expect(dropInput).not.toHaveBeenCalled()
  })

  // A dev build mounts every effect twice: cancelling the wait on the first unmount must not
  // leave the track decided, or the suggestions never arrive while the app is developed.
  it('still proposes on its own once, after the wait, when the effects are mounted twice', async () => {
    const dropInput = vi.fn<Api['cues']['dropInput']>(async () => ({
      grid: GRID,
      phrases: [],
      words: new Uint16Array(3000),
    }))
    dropProposals.mockReset().mockReturnValue([{ ms: bar(64), sure: true, quietBars: 8 }])
    setup(READ, 'engine:4', dropInput, {}, '', '/m/e.wav', true)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    expect(await screen.findByTestId('cues-auto-review')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 500))
    expect(dropInput).toHaveBeenCalledTimes(1)
  })

  // The DJ's own answer wins over a run still waiting: marks they asked for and took back
  // must not come back as suggestions from the wait, and leaving full screen leaves nothing to read.
  it('brings nothing on its own once the DJ asked for the marks and undid them while it waited', async () => {
    const input: DropInput = { grid: GRID, phrases: [], words: new Uint16Array(3000) }
    dropProposals.mockReset().mockReturnValue([{ ms: bar(64), sure: true, quietBars: 8 }])
    setup(READ, 'engine:4', async () => input)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-auto-mark'))
    await screen.findByTestId(`cue-wave-call-${bar(64)}`)
    fireEvent.click(screen.getByTestId('cues-step-back'))
    await new Promise((r) => setTimeout(r, 600))
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
  })

  // Pressed before the wait for suggestions on their own ends, the press reads the audio and
  // the wait must not read it again and land its suggestions over what the press found.
  it('places what the press finds when the wait for suggestions on their own would end during its read', async () => {
    const input: DropInput = { grid: GRID, phrases: [], words: new Uint16Array(3000) }
    dropProposals.mockReset().mockReturnValue([{ ms: bar(64), sure: true, quietBars: 8 }])
    const dropInput = vi.fn<Api['cues']['dropInput']>(
      () => new Promise((done) => setTimeout(() => done(input), 700)),
    )
    setup(READ, 'engine:4', dropInput)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-auto-mark'))
    expect(
      await screen.findByTestId(`cue-wave-call-${bar(64)}`, {}, { timeout: 2000 }),
    ).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 100))
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
    expect(dropInput).toHaveBeenCalledTimes(1)
  })

  it('leaves the marks the DJ asked for while it waited, with no suggestions over them', async () => {
    const input: DropInput = { grid: GRID, phrases: [], words: new Uint16Array(3000) }
    dropProposals.mockReset().mockReturnValue([
      { ms: bar(64), sure: true, quietBars: 8 },
      { ms: bar(128), sure: true, quietBars: 8 },
    ])
    setup(READ, 'engine:4', async () => input)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-auto-mark'))
    await screen.findByTestId(`cue-wave-call-${bar(128)}`)
    await new Promise((r) => setTimeout(r, 600))
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
    expect(screen.getByTestId(`cue-wave-call-${bar(64)}`)).toBeInTheDocument()
    expect(screen.getByTestId(`cue-wave-call-${bar(128)}`)).toBeInTheDocument()
  })

  it('reads nothing when the DJ turns the suggestions on their own off while it waits', async () => {
    const dropInput = vi.fn<Api['cues']['dropInput']>(async () => null)
    const view = setup(READ, 'engine:4', dropInput)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await new Promise((r) => setTimeout(r, 100))
    view.rerenderWith({ cueAutoMarkOnOpen: false })
    await new Promise((r) => setTimeout(r, 500))
    expect(dropInput).not.toHaveBeenCalled()
  })

  it('drops the suggestions it found on its own when the DJ turns them off while the audio was read', async () => {
    const input: DropInput = { grid: GRID, phrases: [], words: new Uint16Array(3000) }
    let land: (input: DropInput) => void = () => {}
    const dropInput = vi.fn<Api['cues']['dropInput']>(() => new Promise((done) => (land = done)))
    dropProposals.mockReset().mockReturnValue([{ ms: bar(64), sure: true, quietBars: 8 }])
    const view = setup(READ, 'engine:4', dropInput)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(dropInput).toHaveBeenCalledTimes(1))
    view.rerenderWith({ cueAutoMarkOnOpen: false })
    land(input)
    await new Promise((r) => setTimeout(r, 100))
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
  })

  it('reads nothing at all for a DJ who has them off, until they press Auto mark', async () => {
    const dropInput = vi.fn<Api['cues']['dropInput']>(async () => null)
    setup(READ, 'engine:4', dropInput, {}, '', '/m/e.wav', false, { cueAutoMarkOnOpen: false })
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await new Promise((r) => setTimeout(r, 600))
    expect(dropInput).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('cues-auto-mark'))
    await waitFor(() => expect(dropInput).toHaveBeenCalledTimes(1))
  })

  it('reads nothing when the DJ leaves full screen while it waits', async () => {
    const dropInput = vi.fn<Api['cues']['dropInput']>(async () => null)
    setup(READ, 'engine:4', dropInput)
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await new Promise((r) => setTimeout(r, 100))
    fireEvent.click(screen.getByTestId('section-maximize'))
    await new Promise((r) => setTimeout(r, 500))
    expect(dropInput).not.toHaveBeenCalled()
  })

  // The audio takes a while to decode and the DJ does not wait for it: once they marked by hand
  // or went Manual, suggestions landing late would turn their next Return into accepting them.
  it.each([
    ['marks a point by hand', () => markAt(bar(10))],
    [
      'marks a point and takes it back',
      () => {
        markAt(bar(10))
        fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
        expect(screen.queryAllByTestId(/^cue-wave-(hot|call)-/)).toHaveLength(0)
      },
    ],
    [
      'switches to Manual',
      () => {
        fireEvent.click(screen.getByTestId('cues-flow'))
        fireEvent.click(screen.getByTestId('cues-flow-option-manual'))
      },
    ],
  ])(
    'drops the suggestions it found on its own when the DJ %s while the audio was read',
    async (_, during) => {
      let answer: (input: DropInput | null) => void = () => {}
      dropProposals.mockReset().mockReturnValue([{ ms: bar(64), sure: true, quietBars: 8 }])
      setup(READ, 'engine:4', () => new Promise((done) => (answer = done)))
      await ready()
      fireEvent.click(screen.getByTestId('section-maximize'))
      await waitFor(() =>
        expect(screen.getByTestId('cues-auto-mark')).toHaveAttribute('aria-busy', 'true'),
      )
      during()
      answer({ grid: GRID, phrases: [], words: new Uint16Array(3000) })
      await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeEnabled())
      await new Promise((r) => setTimeout(r, 20))
      expect(screen.queryByTestId('cues-auto-review')).toBeNull()
      expect(autoMarkOf('engine:4')).toBeUndefined()
    },
  )

  // The audio takes a while to decode and the grid can change meanwhile; suggestions snapped to
  // the beats of the grid the read began on were a beat off once Accept placed them on the new.
  it('puts the suggestions it found on its own on the beats the track has when the audio lands', async () => {
    let answer: (input: DropInput | null) => void = () => {}
    dropProposals.mockReset().mockReturnValue([{ ms: bar(64) + 40, sure: true, quietBars: 8 }])
    const { client } = setup(READ, 'engine:4', () => new Promise((done) => (answer = done)))
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-auto-mark')).toHaveAttribute('aria-busy', 'true'),
    )
    await act(async () => {
      client.setQueryData(trackCuesQuery('engine:4').queryKey, {
        ...READ,
        grid: GRID.map((b) => ({ ...b, ms: b.ms + 40 })),
      })
      await new Promise((r) => setTimeout(r, 20))
    })
    answer({ grid: GRID, phrases: [], words: new Uint16Array(3000) })
    expect(await screen.findByTestId(`cue-wave-proposal-${bar(64) + 40}`)).toBeInTheDocument()
  })

  // A spinner over a hidden word, as it was, left a box that said nothing of what it was busy
  // with. The word stays and the spark breathes, as Cuadrar's bars do while it measures, and
  // the button is not dimmed for it: dim says it cannot be used.
  it('keeps its word and its weight and breathes its spark while the audio is decoded, without the button changing width', async () => {
    let answer: (input: DropInput | null) => void = () => {}
    setup(READ, 'engine:4', () => new Promise((done) => (answer = done)))
    await ready()
    const box = screen.getByTestId('cues-auto-box').style.minWidth
    expect(box).toBe(`${AUTO_BOX.folded}px`)
    fireEvent.click(screen.getByTestId('cues-auto-mark'))
    await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeDisabled())
    expect(screen.getByTestId('cues-auto-mark')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('cues-auto-mark')).toHaveClass(
      '[&:disabled:not([aria-busy=true])]:opacity-40',
    )
    expect(screen.getByTestId('cues-auto-mark').className).not.toMatch(/(^|\s)disabled:opacity/)
    expect(screen.getByTestId('cues-auto-glyph')).toHaveClass('auto-working')
    expect(screen.getByTestId('cues-auto-mark-label')).toHaveTextContent('Auto mark')
    expect(screen.getByTestId('cues-auto-mark-label')).toBeVisible()
    expect(screen.getByTestId('cues-auto-box').style.minWidth).toBe(box)
    expect(screen.getByTestId('cues-auto-mark')).toHaveClass('w-full')
    expect(hoverTooltip(screen.getByTestId('cues-auto-mark'))).toBe('Reading the track…')
    answer(null)
    await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeEnabled())
    expect(screen.getByTestId('cues-auto-glyph')).not.toHaveClass('auto-working')
    expect(screen.getByTestId('cues-auto-mark-label')).toBeVisible()
  })

  it('says Surco could not read the audio when there is nothing to detect on, rather than proposing nothing as if it had looked', async () => {
    setup()
    await ready()
    fireEvent.click(screen.getByTestId('cues-auto-mark'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-auto-unreadable')).toHaveTextContent(
        'Surco could not read the audio of this track',
      ),
    )
    expect(autoMarkOf('engine:4')).toEqual({ kind: 'unanalysed' })
  })

  it('says Engine DJ has not analysed the track, and offers nothing to save', async () => {
    setup({ ...READ, analysed: false, grid: [] })
    await waitFor(() =>
      expect(screen.getByTestId('cues-unanalysed')).toHaveTextContent(
        'Engine DJ has not analysed this track yet',
      ),
    )
    expect(screen.queryByTestId('cues-save')).toBeNull()
  })

  it('says it could not read Engine DJ when the read fails', async () => {
    setup(new Error('boom'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-unreadable')).toHaveTextContent(
        'Could not read the cues from Engine DJ',
      ),
    )
  })

  it('warns while the draft holds CALLs that Engine DJ will not keep them, before the DJ saves', async () => {
    setup()
    await ready()
    expect(screen.queryByTestId('cues-engine-calls')).toBeNull()
    markAt(bar(64))
    await waitFor(() => expect(screen.getByTestId(`cue-wave-call-${bar(64)}`)).toBeInTheDocument())
    expect(screen.getByTestId('cues-engine-calls')).toHaveTextContent(
      'Engine DJ only keeps hot cues. The CALLs will not be saved',
    )
  })

  it('never warns about CALLs on a rekordbox track, which keeps them', async () => {
    setup({ ...READ, contentId: '103' }, '103')
    await ready()
    markAt(bar(64))
    await waitFor(() => expect(screen.getByTestId(`cue-wave-call-${bar(64)}`)).toBeInTheDocument())
    expect(screen.queryByTestId('cues-engine-calls')).toBeNull()
  })

  it('names both apps on Save all when the unsaved tracks are in rekordbox and in Engine DJ', async () => {
    setup()
    await ready()
    const target = { path: '/m/x.wav', label: 'x', fingerprint: 'f0' }
    keepDraft('103', '103|f0|null', startDraft([], 'mine'), target)
    keepDraft('engine:9', 'engine:9|f0|null', startDraft([], 'mine'), target)
    expect(await saveAllItem()).toHaveTextContent('Save 2 tracks to rekordbox and Engine DJ')
  })

  // From a rekordbox track the body names rekordbox, so the line must say the tracks go to Engine DJ.
  it('says Save all to Engine DJ when every unsaved track is Engine’s', async () => {
    setup({ ...READ, contentId: '103' }, '103')
    await ready()
    const target = { path: '/m/x.wav', label: 'x', fingerprint: 'f0' }
    keepDraft('engine:8', 'engine:8|f0|null', startDraft([], 'mine'), target)
    keepDraft('engine:9', 'engine:9|f0|null', startDraft([], 'mine'), target)
    expect(await saveAllItem()).toHaveTextContent('Save 2 tracks to Engine DJ')
  })
  it('keeps the CALL note to Engine DJ’s own, never Traktor’s, while the draft holds CALLs', async () => {
    setup()
    await ready()
    markAt(bar(64))
    await waitFor(() => expect(screen.getByTestId('cues-engine-calls')).toBeInTheDocument())
    expect(screen.queryByTestId('cues-traktor-calls')).toBeNull()
  })

  it('says nothing about CALLs on a rekordbox track, neither Engine’s note nor Traktor’s', async () => {
    setup({ ...READ, contentId: '103' }, '103')
    await ready()
    markAt(bar(64))
    await waitFor(() => expect(screen.getByTestId(`cue-wave-call-${bar(64)}`)).toBeInTheDocument())
    expect(screen.queryByTestId('cues-traktor-calls')).toBeNull()
    expect(screen.queryByTestId('cues-engine-calls')).toBeNull()
  })

  it('offers a colour for an Engine DJ hot cue, from its button and its marker', async () => {
    setup()
    await ready()
    markAt(bar(64))
    const hot = await screen.findAllByTestId(/^cue-wave-hot-/)
    const traktorBlue = (() => {
      const probe = document.createElement('div')
      probe.style.backgroundColor = hotCueColor(TRAKTOR_CUE_COLOR)
      return probe.style.backgroundColor
    })()
    expect(hot[0].style.backgroundColor).not.toBe(traktorBlue)
    fireEvent.click(hot[0])
    await waitFor(() => expect(screen.getByTestId('cues-colour')).toBeInTheDocument())
    fireEvent.contextMenu(hot[0])
    expect(screen.getByTestId('cues-menu-colour')).toBeInTheDocument()
    const help = screen.getByTestId('section-help')
    expect(help).toHaveTextContent(i18n.t('editor.cues.help'))
    expect(help).not.toHaveTextContent(i18n.t('editor.cues.traktor.colours'))
  })

  it('opens the colour palette on an Engine DJ pad when maximized', async () => {
    setup({ ...READ, cues: [{ id: 'h1', ms: bar(10), kind: 1, color: 1 }] })
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
    )
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    expect(screen.getByTestId('cues-pad-colours')).toBeInTheDocument()
  })

  it('never holds an Engine DJ track back on the Traktor collection', async () => {
    const traktorCollectionInUse = vi.fn<Api['traktorCollectionInUse']>(async () => '/x.nml')
    setup(
      READ,
      'engine:4',
      async () => null,
      { traktorCanSave: async () => false, traktorCollectionInUse },
      '/Users/dj/collection.nml',
    )
    await ready()
    expect(screen.getByTestId('cues-auto-mark')).toBeEnabled()
    markAt(bar(64))
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeEnabled())
    expect(screen.queryByTestId('cues-traktor-no-collection')).toBeNull()
    expect(screen.queryByTestId('cues-traktor-other-collection')).toBeNull()
    expect(traktorCollectionInUse).not.toHaveBeenCalled()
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
    setup(READ, undefined, undefined, {}, '', '/m/e.mp3')
    window.api.cues.gridFit = getGridFit
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid')).toBeInTheDocument())
    expect(screen.getByTestId('cues-grid')).toHaveAttribute('aria-disabled', 'true')
    expect(hoverTooltip(screen.getByTestId('cues-grid'))).toEqual(expect.stringMatching(/Surco/))
    expect(getGridFit).not.toHaveBeenCalled()
  })

  it('saves to Engine DJ the cues Auto carried onto the fitted beats, as in rekordbox', async () => {
    const cues = [{ id: 'h1', ms: bar(16), kind: 1, color: 1 }]
    const rekordboxGridFit = vi.fn<Api['cues']['gridFit']>(async () => ({
      bpm: 120,
      firstMs: 454,
    }))
    const { saveRekordboxCues } = setup(
      { ...READ, clockLeadMs: 0, cues },
      READ.contentId,
      async () => null,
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
