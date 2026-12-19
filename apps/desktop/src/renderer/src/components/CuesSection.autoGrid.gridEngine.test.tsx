// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { DropInput, DropProposal, DropTaste } from '../../../shared/autoCue'
import { type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import type { GridFit } from '../../../shared/gridEdit'
import type { TrackCues } from '../../../shared/types'
import { resetEditorSections } from '../hooks/useEditorSections'
import '../i18n'
import { keepAutoMark, resetCueSession } from '../lib/cueSession'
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
// The whole file runs with an engine that has an opinion. Accept and Auto marcar with the engine
// the app is built with by default are in CuesSection.autoGrid.test.tsx, untouched.
vi.mock('../../../shared/gridEngine', async () => {
  const { fixtureGridEngine } = await import('../../../shared/gridEngine/fixture')
  return { gridEngine: fixtureGridEngine }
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

function setup(fit: GridFit) {
  const readOf = (id: string): TrackCues => ({ ...READ, contentId: id, clockLeadMs: 0 })
  const gridFit = vi.fn<Api['cues']['gridFit']>(async () => fit)
  installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => readOf(id)),
      dropInput: vi.fn<Api['cues']['dropInput']>(async () => ({
        grid: GRID,
        phrases: [],
        words: WORDS,
      })),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => WORDS),
      gridFit,
      gridAudit: vi.fn<Api['cues']['gridAudit']>(async (_id, beats) => auditHeard(fit, beats)),
      save: vi.fn<Api['cues']['save']>(async () => ({ skipped: [] })),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(ids.map((id) => [id, { cues: [], fingerprint: READ.fingerprint }])),
      ),
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine', cueQuantize: 'bar' }}>
        <CuesSection
          cue={{ contentId: '103', path: '/m/g.wav', label: 'Gowan' }}
          open
          onToggle={vi.fn()}
        />
      </SettingsProvider>
    </QueryClientProvider>,
  )
  return { gridFit }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-detail')).toBeInTheDocument())
const toggle = () => screen.getByTestId('cues-auto-grid')
const suggested = () => keepAutoMark('103', { kind: 'proposed', proposals: DROPS.map(sure) })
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
const askedEngine = (gridFit: ReturnType<typeof setup>['gridFit']) =>
  gridFit.mock.calls.filter(([, priority]) => priority === 'engine').length
const accepted = async (fit: GridFit) => {
  suggested()
  const { gridFit } = setup(fit)
  await ready()
  await suggest()
  await waitFor(() => expect(toggle()).toBeInTheDocument())
  fireEvent.click(screen.getByTestId('cues-auto-accept'))
  await waitFor(() => expect(placed().length).toBeGreaterThan(0))
  return gridFit
}
const autoMarked = async (fit: GridFit) => {
  const { gridFit } = setup(fit)
  await ready()
  await waitFor(() =>
    expect(screen.getByTestId('cues-fit-grid')).toHaveAttribute('data-needs-fix', 'true'),
  )
  await pressAutoMark()
  await waitFor(() => expect(placed().length).toBeGreaterThan(0))
  return gridFit
}

// Only Cuadrar lays the grid where the engine hears the beat across the program's lines: the DJ
// pressed it for the grid and sees it land. Accept and the Auto mark press were asked for marks,
// so there the grid stays where the program has it, as the batch leaves it, and no track is
// heard again for the engine.
describe('Accept and Auto marcar with a grid engine that lays on the beat it hears', () => {
  // The beat heard 210 ms past the program's lines, where the engine lays across them.
  const phases = Array.from({ length: 40 }, (_, i) => ({ ms: 9000 * (i + 1), firstMs: 210 }))
  const across: GridFit = { bpm: 120, firstMs: 210, phases, engineData: { lays: 1 } }
  const kept: GridFit = { bpm: 120, firstMs: 210, phases }

  it('places the suggestions with Accept without moving the grid across', async () => {
    const gridFit = await accepted(across)
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    expect(placed().every((ms) => ms % 500 === 0)).toBe(true)
    expect(askedEngine(gridFit)).toBe(0)
  })

  it('places the cues with the Auto mark press alone without moving the grid across', async () => {
    const gridFit = await autoMarked(across)
    expect(placed()).toEqual(expect.arrayContaining(DROPS))
    expect(placed().every((ms) => ms % 500 === 0)).toBe(true)
    expect(askedEngine(gridFit)).toBe(0)
  })

  it('hears nothing again with Accept on a fit kept without the engine’s data', async () => {
    const gridFit = await accepted(kept)
    expect(askedEngine(gridFit)).toBe(0)
  })

  it('hears nothing again with the Auto mark press on a fit kept without the engine’s data', async () => {
    const gridFit = await autoMarked(kept)
    expect(askedEngine(gridFit)).toBe(0)
  })
})
