// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { MY_FLOW } from '../../../shared/cueFlows'
import { ALL_SLOTS } from '../../../shared/cueRules'
import type { LibraryTracks, Settings, TrackCues } from '../../../shared/types'
import '../i18n'
import { reduceDraft, startDraft } from '../../../shared/cueDraft'
import { resetEditorSections } from '../hooks/useEditorSections'
import {
  cueDraftKey,
  keepDraft,
  resetCueSession,
  subscribeCueDrafts,
  unsavedCueTracks,
} from '../lib/cueSession'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { saveAllItem } from '../test/cueSaveAll'
import { savedRead } from '../test/savedRead'
import { CuesSection } from './CuesSection'

afterEach(cleanup)
afterEach(resetCueSession)
afterEach(resetEditorSections)

const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const bar = (n: number) => n * 2000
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
const TRAKTOR = 'traktor:M/:Music/:g.wav'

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
  settings: Partial<Settings> = {},
  twins: Record<string, LibraryTracks> = { '/m/g.wav': { traktor: TRAKTOR } },
  reads: Record<string, Partial<TrackCues>> = {},
  gridReviews?: Api['gridReviews'],
) {
  const calls: string[] = []
  const askToApply = vi.fn<Api['dj']['askToApply']>(async () => {
    calls.push('askToApply')
    return {}
  })
  // The program takes each save: the editor counts one only once the track reads as saved.
  const saved = new Map<string, TrackCues>()
  const saveRekordboxCues = vi.fn<Api['cues']['save']>(async (reqs) => {
    calls.push('save')
    for (const r of reqs)
      saved.set(
        r.contentId,
        savedRead({ ...READ, contentId: r.contentId, ...reads[r.contentId] }, r),
      )
    return { skipped: [] }
  })
  const rekordboxCueTwins = vi.fn<Api['cues']['twins']>(async (file) => twins[file] ?? {})
  const api = installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(
        async (id) => saved.get(id) ?? { ...READ, contentId: id, ...reads[id] },
      ),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(
          ids.map((id) => [
            id,
            {
              cues: reads[id]?.cues ?? READ.cues,
              fingerprint: reads[id]?.fingerprint ?? READ.fingerprint,
            },
          ]),
        ),
      ),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      twins: rekordboxCueTwins,
      save: saveRekordboxCues,
    },
  })
  api.dj.askToApply = askToApply
  if (gridReviews) api.gridReviews = gridReviews
  const reviewReplaced = vi.fn<Api['reviewReplaced']>(async () => null)
  api.reviewReplaced = reviewReplaced
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (over: Partial<Settings>) => (
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: [MY_FLOW], activeCueFlow: 'mine', ...over }}>
        <CuesSection
          cue={{ contentId: '103', path: '/m/g.wav', label: 'Gowan' }}
          open
          onToggle={vi.fn()}
        />
      </SettingsProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(tree(settings))
  const changeSettings = (over: Partial<Settings>) => rerender(tree({ ...settings, ...over }))
  return {
    saveRekordboxCues,
    rekordboxCueTwins,
    changeSettings,
    askToApply,
    calls,
    reviewReplaced,
  }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-wave')).toBeInTheDocument())
const markAt = (ms: number) => {
  fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: ms / 1000 })
  fireEvent.mouseUp(window, { clientX: ms / 1000 })
  fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
}
const savedIds = (save: ReturnType<typeof setup>['saveRekordboxCues']) =>
  save.mock.calls[0][0].map((r) => r.contentId)

describe('a flow placed in the cue editor reaches the other DJ programs', () => {
  // The DJ marks a break once in rekordbox and the same file in Traktor gets the flow too,
  // in the one save, so there is no second program to open and mark by hand.
  it('says what the flow will put in the other program and saves it there with the track', async () => {
    const { saveRekordboxCues } = setup()
    await ready()
    markAt(bar(64))
    const row = await screen.findByTestId('cues-twin-traktor')
    expect(row).toHaveTextContent('Traktor')
    expect(row).toHaveTextContent('3')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(savedIds(saveRekordboxCues)).toEqual(['103', TRAKTOR])
    const traktor = saveRekordboxCues.mock.calls[0][0][1]
    expect(traktor).toMatchObject({ path: '/m/g.wav', label: 'Gowan', fingerprint: 'f0' })
    expect(traktor.wanted.filter((c) => c.kind !== 0)).toHaveLength(3)
  })

  // The same file in another program whose analysis is of another master: the flow's cues
  // would sit on that audio's breaks, so the save writes only the track the DJ marked.
  it('leaves out of the save a twin whose program analysed another audio', async () => {
    const { saveRekordboxCues } = setup({}, undefined, {
      [TRAKTOR]: { analysisMs: 389_170, fileMs: 411_340 },
    })
    await ready()
    markAt(bar(64))
    await screen.findByTestId('cues-twin-traktor')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(savedIds(saveRekordboxCues)).toEqual(['103'])
  })

  // Saving works the other program's cues out again with the flows as they are now, so the
  // row must too: a row still counting with the old rules promises cues the save won't write.
  it('takes the track out of To review in the twin programs the same save wrote to, so none keeps asking about a track already fixed', async () => {
    const { saveRekordboxCues, reviewReplaced } = setup()
    await ready()
    markAt(bar(64))
    await screen.findByTestId('cues-twin-traktor')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await waitFor(() =>
      expect(reviewReplaced).toHaveBeenCalledWith('/m/g.wav', ['rekordbox', 'traktor']),
    )
  })

  // The save carries the flow to the twin in Traktor, whose grid nobody has looked at: the
  // entry of a grid Surco adjusted there holds the only way back to the one it had.
  it('answers what Surco said about the grid of the track saved, and not about its twin in another program', async () => {
    const aside = (contentId: string) => ({
      collection: '',
      contentId,
      path: '/m/g.wav',
      label: 'Gowan',
      at: 1,
      state: { kind: 'aside' as const, reason: { kind: 'unsaved' as const } },
    })
    const remove = vi.fn<Api['gridReviews']['remove']>(async () => true)
    const { saveRekordboxCues } = setup(
      {},
      undefined,
      {},
      {
        list: async () => ({ entries: [aside('103'), aside(TRAKTOR)], accepted: {} }),
        add: async () => true,
        remove,
        accept: async () => true,
        replace: async () => true,
        reviewAudio: async () => true,
        onChanged: () => () => {},
      },
    )
    await ready()
    markAt(bar(64))
    await screen.findByTestId('cues-twin-traktor')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(savedIds(saveRekordboxCues)).toEqual(['103', TRAKTOR])
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1))
    expect(remove).toHaveBeenCalledWith([{ collection: '', contentId: '103' }])
  })

  it('counts again with the new rules when the DJ changes the flow', async () => {
    const { saveRekordboxCues, changeSettings } = setup()
    await ready()
    markAt(bar(64))
    expect(await screen.findByTestId('cues-twin-traktor')).toHaveTextContent('3 hot cues')
    const [drop, first] = MY_FLOW.rules
    changeSettings({ cueFlows: [{ ...MY_FLOW, rules: [{ ...drop, repeat: 2 }, first] }] })
    await waitFor(() =>
      expect(screen.getByTestId('cues-twin-traktor')).toHaveTextContent('2 hot cues'),
    )
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    const traktor = saveRekordboxCues.mock.calls[0][0][1]
    expect(traktor.wanted.filter((c) => c.kind !== 0)).toHaveLength(2)
  })

  it('asks to close each program a save reaches before saving, once per Save', async () => {
    const { askToApply, calls } = setup()
    await ready()
    markAt(bar(64))
    await screen.findByTestId('cues-twin-traktor')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(calls).toEqual(['askToApply', 'save']))
    expect(askToApply).toHaveBeenCalledOnce()
    expect(askToApply).toHaveBeenCalledWith(['rekordbox', 'traktor'])
  })

  // Reported 29/10/2026: "of the 5 I marked, Traktor got 2 or 3 at most, or none". The flow
  // only fills the buttons the DJ left free in Traktor, and the rest used to vanish without a
  // word, which reads as Surco failing to write them.
  const taken = (n: number) =>
    ALL_SLOTS.kinds
      .slice(0, n)
      .map((kind, i) => ({ id: `t${i}`, ms: bar(150 + i), kind, color: 1 }))

  it('says how many hot cues find no free button in the other program', async () => {
    const { saveRekordboxCues } = setup({}, undefined, { [TRAKTOR]: { cues: taken(5) } })
    await ready()
    markAt(bar(64))
    const row = await screen.findByTestId('cues-twin-traktor')
    expect(row).toHaveTextContent('2')
    expect(screen.getByTestId('cues-twin-traktor-left')).toHaveTextContent('1')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(savedIds(saveRekordboxCues)).toEqual(['103', TRAKTOR])
  })

  it('tells the DJ when no hot cue fits there and saves nothing in that program', async () => {
    const { saveRekordboxCues } = setup({}, undefined, { [TRAKTOR]: { cues: taken(7) } })
    await ready()
    markAt(bar(64))
    expect(await screen.findByTestId('cues-twin-traktor-full')).toHaveTextContent('3')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(savedIds(saveRekordboxCues)).toEqual(['103'])
  })

  it('shows and saves nothing elsewhere until a break is marked with the flow', async () => {
    const { rekordboxCueTwins } = setup()
    await ready()
    expect(screen.queryByTestId('cues-twins')).toBeNull()
    expect(rekordboxCueTwins).not.toHaveBeenCalled()
  })

  it('keeps the flow in this program when the DJ took the other out of the flows', async () => {
    const { saveRekordboxCues } = setup({ cueFlowToTraktor: false })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(savedIds(saveRekordboxCues)).toEqual(['103'])
    expect(screen.queryByTestId('cues-twins')).toBeNull()
  })

  it('leaves the other program’s unsaved changes alone unless the DJ chooses to lose them', async () => {
    keepDraft(TRAKTOR, 'k', startDraft([{ ms: bar(8), kind: 1, color: 1 }], 'mine'), {
      path: '/m/g.wav',
      label: 'Gowan',
      fingerprint: 'f0',
    })
    const { saveRekordboxCues } = setup()
    await ready()
    markAt(bar(64))
    expect(await screen.findByTestId('cues-twin-traktor-unsaved')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cues-twin-traktor-overwrite'))
    await screen.findByTestId('cues-twin-traktor')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(savedIds(saveRekordboxCues)).toEqual(['103', TRAKTOR])
    expect(saveRekordboxCues.mock.calls[0][0][1].wanted).not.toContainEqual(
      expect.objectContaining({ ms: bar(8) }),
    )
  })

  it('saves only this track while the other program’s changes are kept', async () => {
    keepDraft(TRAKTOR, 'k', startDraft([{ ms: bar(8), kind: 1, color: 1 }], 'mine'), {
      path: '/m/g.wav',
      label: 'Gowan',
      fingerprint: 'f0',
    })
    const { saveRekordboxCues } = setup()
    await ready()
    markAt(bar(64))
    await screen.findByTestId('cues-twin-traktor-unsaved')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(savedIds(saveRekordboxCues)).toEqual(['103'])
  })
  it('places each track’s flow in the other programs when every unsaved track is saved', async () => {
    const other = reduceDraft(
      startDraft([], 'mine'),
      { type: 'mark-drop', ms: bar(96) },
      {
        beats: GRID.map((b) => b.ms),
        snapTo: GRID.map((b) => b.ms),
        strong: [],
        phrases: [],
        flows: [MY_FLOW],
        slots: ALL_SLOTS,
      },
    )
    keepDraft('104', cueDraftKey('104', 'f0', null), other, {
      path: '/m/h.wav',
      label: 'Hold',
      fingerprint: 'f0',
    })
    const { saveRekordboxCues } = setup(
      {},
      { '/m/g.wav': { traktor: TRAKTOR }, '/m/h.wav': { traktor: 'traktor:M/:Music/:h.wav' } },
    )
    await ready()
    markAt(bar(64))
    await screen.findByTestId('cues-twin-traktor')
    fireEvent.click(await saveAllItem())
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(savedIds(saveRekordboxCues).sort()).toEqual(
      ['103', '104', TRAKTOR, 'traktor:M/:Music/:h.wav'].sort(),
    )
  })
  it('forgets every saved draft with one notification, so saving many tracks does not repaint the app once per track', async () => {
    keepDraft(
      '104',
      cueDraftKey('104', 'f0', null),
      startDraft([{ ms: bar(64), kind: 0, color: null }], 'mine'),
      { path: '/m/h.wav', label: 'Hold', fingerprint: 'f0' },
    )
    const { saveRekordboxCues } = setup()
    await ready()
    markAt(bar(64))
    await screen.findByTestId('cues-twin-traktor')
    const item = await saveAllItem()
    const listener = vi.fn<() => void>()
    const stop = subscribeCueDrafts(listener)
    fireEvent.click(item)
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual([]))
    stop()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  // Full screen the twins came in under the wave after the first change and took its height
  // from under the DJ's hand; floating over it they hid its foot and took its clicks. A chip
  // in the fixed line of notices names the programs and opens the detail on demand.
  it('names the other programs in a chip in the notices of the full editor and opens the detail from it', async () => {
    setup()
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-right')).toBeEnabled())
    markAt(bar(64))
    const chip = await screen.findByTestId('cues-twins-chip')
    expect(screen.getByTestId('cues-notices')).toContainElement(chip)
    expect(chip).toHaveTextContent('Traktor')
    expect(screen.queryByTestId('cues-twins')).toBeNull()
    fireEvent.click(chip)
    expect(screen.getByTestId('cues-twin-traktor')).toBeInTheDocument()
    const onWindowKey = vi.fn<(e: KeyboardEvent) => void>()
    window.addEventListener('keydown', onWindowKey)
    fireEvent.keyDown(document, { key: 'Escape' })
    window.removeEventListener('keydown', onWindowKey)
    expect(screen.queryByTestId('cues-twins')).toBeNull()
    expect(onWindowKey).not.toHaveBeenCalled()
  })

  it('keeps the moved grid to the track it was moved on and never sends it to the other program', async () => {
    const { saveRekordboxCues } = setup()
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-right')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-grid-right'))
    markAt(bar(64))
    await screen.findByTestId('cues-twins-chip')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    const [own, twin] = saveRekordboxCues.mock.calls[0][0]
    expect(own.grid).toBeDefined()
    expect(twin.contentId).toBe(TRAKTOR)
    expect(twin.grid).toBeUndefined()
  })
})

describe('a flow placed in the cue editor reaches Serato', () => {
  const SERATO = 'serato:/m/g.wav'
  const SERATO_GRID = GRID.map((b) => ({ ...b, ms: b.ms + 20 }))
  const withSerato = (settings: Partial<Settings> = {}) =>
    setup(settings, { '/m/g.wav': { serato: SERATO } }, { [SERATO]: { grid: SERATO_GRID } })

  it('saves the flow to the same file in Serato, on Serato’s beats', async () => {
    const { saveRekordboxCues } = withSerato()
    await ready()
    markAt(bar(64))
    expect(await screen.findByTestId('cues-twin-serato')).toHaveTextContent('Serato')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(savedIds(saveRekordboxCues)).toEqual(['103', SERATO])
    const hot = saveRekordboxCues.mock.calls[0][0][1].wanted.filter((c) => c.kind !== 0)
    expect(hot).toHaveLength(3)
    expect(hot.every((c) => c.ms % 500 === 20)).toBe(true)
  })

  it('stops showing Serato as soon as the DJ takes it out of the flows', async () => {
    const { changeSettings } = withSerato()
    await ready()
    markAt(bar(64))
    await screen.findByTestId('cues-twin-serato')
    changeSettings({ cueFlowToSerato: false })
    await waitFor(() => expect(screen.queryByTestId('cues-twins')).toBeNull())
  })

  it('keeps the flow out of Serato when the DJ took Serato out of the flows', async () => {
    const { saveRekordboxCues } = withSerato({ cueFlowToSerato: false })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(savedIds(saveRekordboxCues)).toEqual(['103'])
    expect(screen.queryByTestId('cues-twins')).toBeNull()
  })
})

describe('a flow placed in the cue editor reaches VirtualDJ', () => {
  const VDJ = 'virtualdj:/m/g.wav'
  const VDJ_GRID = GRID.map((b) => ({ ...b, ms: b.ms + 20 }))
  const withVirtualdj = (settings: Partial<Settings> = {}) =>
    setup(settings, { '/m/g.wav': { virtualdj: VDJ } }, { [VDJ]: { grid: VDJ_GRID } })

  it('saves the flow to the same file in VirtualDJ in the one save, on VirtualDJ’s beats', async () => {
    const { saveRekordboxCues } = withVirtualdj()
    await ready()
    markAt(bar(64))
    expect(await screen.findByTestId('cues-twin-virtualdj')).toHaveTextContent('VirtualDJ')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(saveRekordboxCues).toHaveBeenCalledTimes(1)
    expect(savedIds(saveRekordboxCues)).toEqual(['103', VDJ])
    const twin = saveRekordboxCues.mock.calls[0][0][1]
    expect(twin).toMatchObject({ path: '/m/g.wav', label: 'Gowan', fingerprint: 'f0' })
    const hot = twin.wanted.filter((c) => c.kind !== 0)
    expect(hot).toHaveLength(3)
    expect(hot.every((c) => c.ms % 500 === 20)).toBe(true)
  })

  it('keeps the flow out of VirtualDJ when the DJ took VirtualDJ out of the flows', async () => {
    const { saveRekordboxCues } = withVirtualdj({ cueFlowToVirtualdj: false })
    await ready()
    markAt(bar(64))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(savedIds(saveRekordboxCues)).toEqual(['103'])
    expect(screen.queryByTestId('cues-twins')).toBeNull()
  })
})

// A keystroke gets its menu on the next frame; a click keeps the pop.
describe('CuesSection other programs menu entrance', () => {
  it('opens without the pop when a key opened it', async () => {
    setup()
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-right')).toBeEnabled())
    markAt(bar(64))
    const chip = await screen.findByTestId('cues-twins-chip')
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(chip)
    expect(screen.getByTestId('cues-twins-menu')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click opened it', async () => {
    setup()
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() => expect(screen.getByTestId('cues-grid-right')).toBeEnabled())
    markAt(bar(64))
    const chip = await screen.findByTestId('cues-twins-chip')
    fireEvent.pointerDown(window)
    fireEvent.click(chip)
    expect(screen.getByTestId('cues-twins-menu')).toHaveAttribute('data-bare', 'false')
  })
})
