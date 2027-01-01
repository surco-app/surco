// @vitest-environment jsdom
import { mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import { app } from 'electron'
import type React from 'react'
import { afterEach, beforeAll, describe, expect, it, type Mock, vi } from 'vitest'

vi.mock('electron', async () => (await import('../electronFake')).electronFake())
vi.mock('../../main/rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
vi.mock('../../main/engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))
vi.mock('../../main/traktorProcess', () => ({ isTraktorRunning: vi.fn(async () => false) }))
vi.mock('../../main/seratoProcess', () => ({ isSeratoRunning: vi.fn(async () => false) }))
vi.mock('../../main/virtualdjProcess', () => ({
  isVirtualdjRunning: vi.fn(async () => false),
  waitForVirtualdjExit: vi.fn(async () => true),
}))

import { isEngineDjRunning } from '../../main/engineProcess'
import { toNmlLocation } from '../../main/ffmpeg'
import { isRekordboxRunning } from '../../main/rekordboxProcess'
import { isSeratoRunning } from '../../main/seratoProcess'
import { entryStates } from '../../main/traktorNml'
import { bootVolumeName } from '../../main/traktorNmlLibrary'
import { isTraktorRunning } from '../../main/traktorProcess'
import { isVirtualdjRunning } from '../../main/virtualdjProcess'
import { CuesBatchSection } from '../../renderer/src/components/CuesBatchSection'
import { useCopyPlaylistEdits } from '../../renderer/src/hooks/useCopyPlaylistEdits'
import { useMatchingEdit } from '../../renderer/src/hooks/useMatchingEdit'
import { useRekordboxEdits } from '../../renderer/src/hooks/useRekordboxEdits'
import { useSessionWrite } from '../../renderer/src/hooks/useSessionWrite'
import { askToApply } from '../../renderer/src/lib/appliesLater'
import { cueDraftKey, keepDraft, resetCueSession } from '../../renderer/src/lib/cueSession'
import { fromDestination } from '../../renderer/src/lib/destination'
import { listReviewSource } from '../../renderer/src/lib/listReviewSource'
import { saveCueDrafts } from '../../renderer/src/lib/saveCueDrafts'
import { SettingsProvider } from '../../renderer/src/lib/settingsContext'
import { testSettings } from '../../renderer/src/test/api'
import { startDraft } from '../../shared/cueDraft'
import { MIX_IN, normalizeCueFlows } from '../../shared/cueFlows'
import { DJ_PROGRAMS, type DjProgram } from '../../shared/djProgram'
import type {
  CollectionTrack,
  DamageRepair,
  RekordboxEditResult,
  Settings,
  TrackCues,
} from '../../shared/types'
import { makeTrack, scenarioDir } from '../fixtures'
import { invokeMain, openSurco, type Scenario } from '../harness'
import { registerDoor } from './door'
import { TEST_LIBRARIES } from './libraries'
import type { BatteryTrack } from './testLibrary'

const RUNNING: Record<DjProgram, Mock<() => Promise<boolean>>> = {
  rekordbox: vi.mocked(isRekordboxRunning),
  traktor: vi.mocked(isTraktorRunning),
  engine: vi.mocked(isEngineDjRunning),
  serato: vi.mocked(isSeratoRunning),
  virtualdj: vi.mocked(isVirtualdjRunning),
}

let root = ''
let settings: Partial<Settings> = {}
let surco: Scenario
// Each program has files of its own for the saves that write them.
let converted: Record<DjProgram, BatteryTrack>
let spelled: Record<DjProgram, BatteryTrack[]>
let pair: BatteryTrack[]

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const wrapper = ({ children }: { children: React.ReactNode }): React.JSX.Element => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
)
const notify = vi.fn()

function track(dir: string, stem: string, artist: string): BatteryTrack {
  mkdirSync(dir, { recursive: true })
  const path = makeTrack(join(dir, `${stem}.wav`), { title: stem, artist, signal: 'kick' })
  return { format: 'wav', path, title: stem, artist, durationSec: 8 }
}

const perProgram = <T,>(make: (program: DjProgram) => T): Record<DjProgram, T> =>
  Object.fromEntries(DJ_PROGRAMS.map((p) => [p, make(p)])) as Record<DjProgram, T>

const contentIdOf = async (program: DjProgram, path: string): Promise<string> => {
  const tracks = await invokeMain<CollectionTrack[]>('dj:collection', program)
  const found = tracks.find((t) => t.path === path)
  if (!found) throw new Error(`${program} does not hold ${path}`)
  return found.contentId
}

// The window's own way to main, where the harness answers with stand-ins.
function wireMain(): void {
  const { dj, cues } = window.api
  Object.assign(window.api, {
    dj: {
      ...dj,
      editPlaylist: (...args: unknown[]) => invokeMain('dj:editPlaylist', ...args),
      match: (...args: unknown[]) => invokeMain('dj:match', ...args),
    },
    cues: {
      ...cues,
      ...Object.fromEntries(
        ['trackCues', 'liveCues', 'queued', 'twins', 'save', 'saveComments'].map((op) => [
          op,
          (...args: unknown[]) => invokeMain(`cues:${op}`, ...args),
        ]),
      ),
    },
    traktorCanSave: async () => true,
  })
}

async function open(program: DjProgram, extra: Partial<Settings> = {}): Promise<void> {
  surco?.close()
  RUNNING[program].mockResolvedValue(true)
  surco = await openSurco({
    settings: { ...settings, ...fromDestination('folder'), ...extra },
    djAsk: { open: [program], close: () => {} },
  })
  wireMain()
}

beforeAll(async () => {
  root = realpathSync(scenarioDir('dj-waits'))
  const music = join(root, 'Música')
  converted = perProgram((p) => track(join(music, 'Convertir'), `Convertir ${p}`, 'Surco'))
  spelled = perProgram((p) =>
    [`Kick ${p}`, `Kick ${p}`, `kick ${p}`].map((artist, i) =>
      track(join(music, `Revisar ${p}`), `Revisar ${i}`, artist),
    ),
  )
  pair = [track(music, 'Una', 'Surco'), track(music, 'Otra', 'Surco')]
  const tracks = [...pair, ...Object.values(converted), ...Object.values(spelled).flat()]
  const home = app.getPath('home')
  for (const program of DJ_PROGRAMS)
    settings = {
      ...settings,
      ...TEST_LIBRARIES[program].build({ root: join(root, program), home }, tracks, 'Lista'),
    }
  surco = await openSurco({ settings })
  registerDoor(
    () => surco.queues,
    (program) => RUNNING[program](),
  )
}, 120_000)

afterEach(() => {
  cleanup()
  resetCueSession()
  for (const program of DJ_PROGRAMS) RUNNING[program].mockResolvedValue(false)
})

async function editPlaylist(program: DjProgram): Promise<void> {
  await open(program)
  const edit = renderHook(() => useRekordboxEdits(notify, program, () => askToApply([program])), {
    wrapper,
  })
  const create = { kind: 'create', parentId: 'root', name: 'Nueva', folder: false } as const
  await act(() => edit.result.current(create, 'Nueva'))
}

async function matchPair(program: DjProgram): Promise<void> {
  await open(program)
  const [a, b] = await Promise.all(pair.map(({ path }) => contentIdOf(program, path)))
  const match = renderHook(() => useMatchingEdit(notify), { wrapper })
  await act<Promise<RekordboxEditResult>>(() => match.result.current('add', [a, b], 'Una', null))
}

async function saveCues(program: DjProgram): Promise<void> {
  await open(program)
  const { path, title } = pair[0]
  const contentId = await contentIdOf(program, path)
  const read = await invokeMain<TrackCues>('cues:trackCues', contentId)
  const draft = startDraft([{ ms: 3000, kind: 1, color: null }], MIX_IN.id)
  keepDraft(contentId, cueDraftKey(contentId, read.fingerprint, null), draft, {
    path,
    label: title,
    fingerprint: read.fingerprint,
  })
  const flows = {
    cueFlows: normalizeCueFlows(undefined),
    cueLettersByTime: false,
    cueFlowToRekordbox: false,
    cueFlowToTraktor: false,
    cueFlowToEngine: false,
    cueFlowToSerato: false,
    cueFlowToVirtualdj: false,
    cueLearnFromEdits: false,
  }
  const saved = await saveCueDrafts(
    client,
    flows,
    () => true,
    () => true,
  )
  expect(saved).toMatchObject({ ok: true, programs: [program] })
}

// The playlist ticked in the editor for the copy a library holds of the track.
async function tickPlaylist(program: DjProgram): Promise<void> {
  await open(program)
  const edit = renderHook(() => useCopyPlaylistEdits(program, undefined), { wrapper })
  const target = { name: 'Marcada' }
  await act(() => edit.result.current.toggle([pair[0].path], target, true))
}

async function saveSession(program: DjProgram): Promise<void> {
  await open(program)
  const session = renderHook(() => useSessionWrite(useRekordboxEdits(notify, program), program), {
    wrapper,
  })
  const refs = pair.map(({ path }) => ({ paths: [path] }))
  const made = await act(() => session.result.current.create('root', 'Sesión', refs))
  expect(made).toEqual({ queued: expect.any(String) })
}

async function saveComment(program: DjProgram): Promise<void> {
  await open(program)
  const { path, title } = pair[0]
  const contentId = await contentIdOf(program, path)
  const comment = { id: 'c', contentId, path, label: title, count: '4', before: '', after: '4' }
  const nothing = () => {}
  render(
    <SettingsProvider settings={{ ...testSettings, cuePhrasesShown: true }}>
      <CuesBatchSection
        targets={[{ contentId, path, label: title }]}
        onMark={nothing}
        onFlow={nothing}
        gridCheckOf={() => null}
        onShowBadGrid={nothing}
        onShowMarked={nothing}
        inReview={false}
        onPhrases={async () => ({ done: 1, skipped: 0, comments: [comment] })}
        onRestoreComments={nothing}
        onRecomposeComments={(comments) => comments}
        onCommentsSaved={nothing}
        onSaveSettings={nothing}
      />
    </SettingsProvider>,
    { wrapper },
  )
  fireEvent.click(screen.getByTestId('cues-batch-phrases'))
  fireEvent.click(await screen.findByTestId('cues-batch-comments-save'))
  await waitFor(() => expect(surco.queues[program].isEmpty()).toBe(false))
}

async function reviewTags(program: DjProgram): Promise<void> {
  await open(program)
  await surco.drop(...spelled[program].map(({ path }) => path))
  const review = await surco.openListReview()
  await waitFor(() => expect(review().spelling).toHaveLength(1))
  const [{ key }] = review().spelling
  act(() => review().choose(key, `Kick ${program}`))
  act(() => review().toggleStaged(key))
  await act(async () => review().apply())
}

const repairOf: Partial<Record<DjProgram, (path: string) => DamageRepair>> = {
  traktor: (path) => {
    const at = toNmlLocation(path)
    const place = { volume: at.volume || bootVolumeName(), dir: at.dir, file: at.file }
    const nml = readFileSync(settings.traktorNmlPath ?? '', 'utf8')
    const [entryState = ''] = entryStates(nml, [place], bootVolumeName())
    return { target: 'traktor', path, addMs: -51, entry: { ...place, entryState } }
  },
  engine: (path) => ({
    target: 'engine',
    path,
    fileBytes: statSync(path).size,
    expectTrackData: { sampleRate: 44100, sampleCount: 44100 * 8 },
    trimmedMs: 0,
  }),
}

async function repair(program: DjProgram): Promise<void> {
  await open(program)
  await surco.drop(pair[0].path)
  const source = listReviewSource({
    rows: () => [],
    mac: false,
    launchMusic: () => false,
    onRowsRemoved: () => {},
  })
  const made = repairOf[program]?.(pair[0].path)
  if (!made) throw new Error(`no repair for ${program}`)
  const outcomes = await source.repairDamage?.([{ id: 'damage', repair: made }])
  expect(outcomes).toEqual([{ id: 'damage', state: 'pending' }])
}

async function convert(program: DjProgram): Promise<void> {
  await open(program, {
    ...fromDestination('beside'),
    outputFormat: 'aiff',
    autoApplyFilename: false,
  })
  const { path } = converted[program]
  await surco.drop(path)
  surco.patchTrack(basename(path), { held: 'listed' })
  await surco.convertAll('confirm', 'aiff', 'library')
}

// Only what each program can be asked for. Pairs and the phrase comment are rekordbox's, and the
// review looks for damage in Traktor and Engine DJ. A name corrected in the review does not wait
// for rekordbox nor Engine DJ: open, they refuse it and the review says so in its result.
const SAVES: [name: string, programs: readonly DjProgram[], (p: DjProgram) => Promise<void>][] = [
  ['a playlist edit', DJ_PROGRAMS, editPlaylist],
  ['a playlist ticked in the editor', DJ_PROGRAMS, tickPlaylist],
  ['a session', DJ_PROGRAMS, saveSession],
  ['a pair', ['rekordbox'], matchPair],
  ['cues', DJ_PROGRAMS, saveCues],
  ['a comment', ['rekordbox'], saveComment],
  ['reviewed tags', ['traktor', 'serato', 'virtualdj'], reviewTags],
  ['a repair', ['traktor', 'engine'], repair],
  ['a conversion', DJ_PROGRAMS, convert],
]

// The pill of the queue is the only thing on screen that says a change waits. A save that waits
// with no entry there is a change the DJ takes for done.
describe('a save with its program open waits in the queue of that program', () => {
  it.each(
    SAVES.flatMap(([name, programs, save]) => programs.map((p) => ({ name, program: p, save }))),
  )('$name in $program', async ({ program, save }) => {
    await save(program)
    const { tracks, changes } = surco.queues[program].state()
    expect(tracks + changes).toBeGreaterThan(0)
    for (const other of DJ_PROGRAMS)
      if (other !== program) expect(surco.queues[other].isEmpty(), other).toBe(true)
  })
})
