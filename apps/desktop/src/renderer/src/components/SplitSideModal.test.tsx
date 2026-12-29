// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { errorWithKey } from '../../../shared/errorKeys'
import { SIDE_LEVEL_STEP_SEC, trackRanges } from '../../../shared/sideCuts'
import type { Side } from '../../../shared/sides'
import type { Release, SearchResult, Settings, SplitPiece } from '../../../shared/types'
import i18n from '../i18n'
import { resetAudioOutput } from '../lib/audioOutput'
import { createQueryClient } from '../lib/queryClient'
import { SettingsProvider } from '../lib/settingsContext'
import { drawWaveform } from '../lib/waveform'
import { hoverTooltip } from '../test/tooltip'
import type { TrackItem } from '../types'

vi.hoisted(() => {
  ;(globalThis.window as unknown as { api: unknown }).api = { platform: 'darwin' }
})

import { SplitSideModal } from './SplitSideModal'

vi.mock('../lib/waveform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/waveform')>()),
  drawWaveform: vi.fn(),
}))

const PATH = '/m/Side A.wav'
const side = (...parts: [sec: number, db: number][]): number[] =>
  parts.flatMap(([sec, db]) => new Array<number>(Math.round(sec / SIDE_LEVEL_STEP_SEC)).fill(db))

// 3 s of needle, then songs of 200, 180, 160 and 60 s apart by gaps of 4, 3 and 2 s.
const LEVELS = side(
  [3, -55],
  [200, -15],
  [4, -55],
  [180, -15],
  [3, -55],
  [160, -15],
  [2, -55],
  [60, -15],
)
const LENGTH = 612

const RECORDING = {
  id: 't',
  inputPath: PATH,
  fileName: 'Side A',
  query: 'Ana Side A',
  meta: { title: 'Side A', artist: 'Ana', album: 'Luz de costa' },
} as TrackItem
const result = (id: number): SearchResult => ({
  provider: 'discogs',
  id,
  title: `Luz de costa ${id}`,
  year: '1998',
})
const RECORD: Release = {
  provider: 'discogs',
  id: 1,
  title: 'Luz de costa EP',
  artists: [],
  tracklist: [
    { position: 'A1', title: 'Marea baja', duration: '3:20' },
    { position: 'A2', title: 'Neon', duration: '3:00' },
    { position: 'A3', title: 'Metro', duration: '2:40' },
    { position: 'A4', title: 'Costa sur', duration: '1:00' },
    { position: 'B1', title: 'Faro', duration: '20:00' },
  ],
}

const play = vi.fn<() => Promise<void>>()
class FakeAudio {
  onloadedmetadata: (() => void) | null = null
  onplaying: (() => void) | null = null
  ontimeupdate: (() => void) | null = null
  currentTime = 0
  playbackRate = 1
  paused = true
  play = play
  pause = vi.fn<() => void>()
  load = vi.fn<() => void>()
  removeAttribute = vi.fn<(name: string) => void>()
  setSinkId = vi.fn(async (_id: string) => {})
  constructor() {
    audios.push(this)
  }
}
const audios: FakeAudio[] = []
let frames: FrameRequestCallback[] = []
const nextFrame = (): void =>
  act(() => {
    for (const frame of frames.splice(0)) frame(0)
  })

const api = {
  platform: 'darwin',
  sideLevels: vi.fn<(path: string) => Promise<number[] | null>>(),
  waveform: vi.fn(),
  waveformWindow: vi.fn(),
  cancelAnalysis: vi.fn(),
  splitSide: vi.fn<(path: string, pieces: SplitPiece[]) => Promise<string[]>>(),
  cancelSplitSide: vi.fn(),
  search: vi.fn<Api['search']>(),
  getRelease: vi.fn<Api['getRelease']>(),
}

beforeEach(() => {
  play.mockReset().mockResolvedValue(undefined)
  audios.length = 0
  frames = []
  resetAudioOutput()
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.mocked(drawWaveform).mockClear()
  const peaks = new Array<number>(1000).fill(0.4)
  api.sideLevels.mockReset().mockResolvedValue(LEVELS)
  api.waveform.mockReset().mockResolvedValue({ peaks, rms: peaks, durationSec: LENGTH })
  api.waveformWindow.mockReset().mockResolvedValue(null)
  api.splitSide.mockReset().mockResolvedValue([])
  api.cancelSplitSide.mockReset().mockResolvedValue(undefined)
  api.search.mockReset().mockResolvedValue([result(1), result(2)])
  api.getRelease.mockReset().mockResolvedValue(RECORD)
  ;(window as unknown as { api: unknown }).api = api
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function open(settings: Partial<Settings> = {}, recording = RECORDING) {
  const onClose = vi.fn<() => void>()
  const onSplit = vi.fn<React.ComponentProps<typeof SplitSideModal>['onSplit']>()
  render(
    <QueryClientProvider client={createQueryClient()}>
      <SettingsProvider settings={settings}>
        <SplitSideModal track={recording} onClose={onClose} onSplit={onSplit} />
      </SettingsProvider>
    </QueryClientProvider>,
  )
  return { onClose, onSplit }
}
async function opened(settings?: Partial<Settings>, recording?: TrackItem) {
  const spies = open(settings, recording)
  await screen.findByTestId('split-side-track-0')
  await waitFor(() => expect(screen.queryByTestId('split-side-wave-loading')).toBeNull())
  return spies
}

const rows = (): HTMLElement[] => screen.queryAllByTestId(/^split-side-track-\d+$/)
const lengths = (): string[] =>
  screen.getAllByTestId('split-side-length').map((el) => el.textContent ?? '')
const cut = (i: number): HTMLElement => screen.getByTestId(`split-side-cut-${i}`)
const cutSec = (i: number): number => Number(cut(i).getAttribute('aria-valuenow'))
const more = (): void => void fireEvent.click(screen.getByTestId('split-side-more'))
const fewer = (): void => void fireEvent.click(screen.getByTestId('split-side-fewer'))
const splitButton = (): HTMLElement => screen.getByTestId('split-side-split')
const word = (): HTMLElement => screen.getByTestId('split-side-release')
const field = (): HTMLElement => screen.getByTestId('split-side-query')
const results = (): HTMLElement[] => screen.getAllByTestId('split-side-result')
const titles = (): string[] =>
  screen.getAllByTestId(/^split-side-entry-\d+-label$/).map((el) => el.textContent ?? '')
async function searched(settings?: Partial<Settings>) {
  const spies = await opened(settings)
  fireEvent.click(word())
  await screen.findAllByTestId('split-side-result')
  return spies
}
async function matched(record = RECORD) {
  api.getRelease.mockResolvedValue(record)
  const spies = await searched()
  fireEvent.click(results()[0])
  await screen.findByTestId('split-side-track-0')
  return spies
}
function correct(row: number, option: string): void {
  fireEvent.click(screen.getByTestId(`split-side-entry-${row}`))
  fireEvent.click(screen.getByTestId(`split-side-entry-${row}-option-${option}`))
}
const pressKey = (key: string): void => void fireEvent.keyDown(document.body, { key })

describe('SplitSideModal cuts', () => {
  it('opens with the tracks the side suggests', async () => {
    await opened()
    expect(screen.getByTestId('split-side-modal')).toHaveTextContent('Side A.wav')
    expect(rows()).toHaveLength(4)
    expect(screen.getByTestId('split-side-count')).toHaveTextContent('4')
    expect(rows()[0]).toHaveTextContent(/^1\D/)
    expect(rows()[3]).toHaveTextContent(/^4\D/)
    expect(lengths()).toEqual(['3:20', '3:00', '2:40', '1:00'])
    expect(splitButton()).toBeEnabled()
  })

  it('takes the least clear cut out and puts it back as the number changes', async () => {
    await opened()
    fewer()
    expect(rows()).toHaveLength(3)
    expect(lengths()).toEqual(['3:20', '3:00', '3:42'])
    more()
    expect(lengths()).toEqual(['3:20', '3:00', '2:40', '1:00'])
  })

  // Songs run together leave no gap to offer, and a + that is off leaves nothing to move.
  it('goes on past the gaps of the side with the +, and stops the − at one track', async () => {
    await opened()
    const gaps = [0, 1, 2].map(cutSec)
    more()
    expect(rows()).toHaveLength(5)
    expect([0, 1, 2, 3].map(cutSec)).toEqual(expect.arrayContaining(gaps))
    for (let i = 0; i < 6; i++) fewer()
    expect(rows()).toHaveLength(1)
    expect(screen.getByTestId('split-side-fewer')).toHaveAttribute('aria-disabled', 'true')
    expect(splitButton()).toBeDisabled()
  })

  it('shows the cut the + adds from close up, ready to be moved', async () => {
    api.sideLevels.mockResolvedValue(side([600, -15]))
    await opened()
    more()
    more()
    expect(rows()).toHaveLength(3)
    const chosen = [0, 1].filter((i) => cut(i).hasAttribute('data-selected'))
    expect(chosen.map(cutSec)).not.toContain(300)
  })

  it('moves the focused cut a tenth with the arrows and a second with Shift', async () => {
    await opened()
    const from = cutSec(1)
    fireEvent.keyDown(cut(1), { key: 'ArrowRight' })
    expect(cutSec(1)).toBeCloseTo(from + 0.1)
    fireEvent.keyDown(cut(1), { key: 'ArrowLeft', shiftKey: true })
    expect(cutSec(1)).toBeCloseTo(from - 0.9)
  })

  it('leaves a cut moved by hand in its place when the number changes', async () => {
    await opened()
    for (let i = 0; i < 20; i++) fireEvent.keyDown(cut(0), { key: 'ArrowRight', shiftKey: true })
    const byHand = cutSec(0)
    fewer()
    expect(cutSec(0)).toBe(byHand)
    more()
    expect(cutSec(0)).toBe(byHand)
    expect(rows()).toHaveLength(4)
  })

  it('warns on the track after a cut with no silence, and on no other', async () => {
    await opened()
    expect(screen.queryByTestId('split-side-no-gap')).toBeNull()
    for (let i = 0; i < 20; i++) fireEvent.keyDown(cut(0), { key: 'ArrowRight', shiftKey: true })
    expect(screen.getAllByTestId('split-side-no-gap')).toHaveLength(1)
    expect(within(rows()[1]).getByTestId('split-side-no-gap')).toBeInTheDocument()
  })

  // Two cuts inside one gap leave nothing between them, which cannot be written.
  it('does not split while a track has no music in it', async () => {
    api.sideLevels.mockResolvedValue(side([200, -15], [7, -55], [200, -15], [4, -55], [200, -15]))
    await opened()
    for (let i = 0; i < 2; i++) fireEvent.keyDown(cut(0), { key: 'ArrowLeft', shiftKey: true })
    for (let i = 0; i < 250; i++) fireEvent.keyDown(cut(1), { key: 'ArrowLeft', shiftKey: true })
    expect(within(rows()[1]).getByTestId('split-side-too-short')).toBeInTheDocument()
    expect(splitButton()).toBeDisabled()
  })

  // What a split throws away is seen before it is thrown away.
  it('dims the lead-in and the gaps on the side, and the gap in the lane', async () => {
    await opened()
    const stretches = screen.getAllByTestId('split-side-left-out').map((el) => el.dataset.stretch)
    expect(stretches).toEqual(['0.0-2.9', '203.1-206.9', '387.1-389.9', '550.1-551.9'])
    expect(
      screen.getAllByTestId('split-side-lane-left-out').map((el) => el.dataset.stretch),
    ).toEqual(['203.1-206.9'])
  })
})

describe('SplitSideModal dragging', () => {
  // jsdom has no PointerEvent, and the plain Event testing-library falls back to loses clientX.
  const point = (el: HTMLElement, type: string, clientX = 0): void =>
    void fireEvent(el, new MouseEvent(type, { bubbles: true, clientX }))
  const wide = (testid: string, width: number): HTMLElement => {
    const el = screen.getByTestId(testid)
    el.getBoundingClientRect = () =>
      ({ left: 0, right: width, width, top: 0, height: 100 }) as DOMRect
    return el
  }

  it('moves the cut under the pointer on the whole side, and works the tracks out at the end', async () => {
    await opened()
    const wave = wide('split-side-wave', LENGTH)
    const from = cutSec(1)
    const before = lengths()
    point(wave, 'pointerdown', from + 1)
    expect(cut(1)).toHaveFocus()
    vi.mocked(drawWaveform).mockClear()
    for (let x = 1; x <= 30; x++) point(wave, 'pointermove', from + 1 + x)
    expect(cutSec(1)).toBeCloseTo(from + 30, 0)
    // The list and the whole side's wave stay as they were until the hand lets go.
    expect(lengths()).toEqual(before)
    const redrawn = vi.mocked(drawWaveform).mock.calls.map(([canvas]) => canvas.width)
    expect(redrawn).not.toContain(1744)
    point(wave, 'pointerup')
    expect(cutSec(1)).toBeCloseTo(from + 30, 0)
    expect(lengths()).not.toEqual(before)
  })

  const dimmed = (testid: string): (string | undefined)[] =>
    screen.queryAllByTestId(testid).map((el) => el.dataset.stretch)

  // What is dimmed is what splitting there would throw away, or the user aims by the past.
  it('dims what the cut would leave out where it is now, before it is let go', async () => {
    await opened()
    const wave = wide('split-side-wave', LENGTH)
    const from = cutSec(0)
    point(wave, 'pointerdown', from)
    point(wave, 'pointermove', from + 60)
    expect(dimmed('split-side-left-out')).toEqual(['0.0-2.9', '387.1-389.9', '550.1-551.9'])
    expect(dimmed('split-side-lane-left-out')).toEqual([])
    point(wave, 'pointermove', from + 1)
    expect(dimmed('split-side-left-out')).toContain('203.1-206.9')
    expect(dimmed('split-side-lane-left-out')).toEqual(['203.1-206.9'])
  })

  it('pulls the side under the cut in the lane, where a second is wide enough to aim', async () => {
    await opened()
    const lane = wide('split-side-lane', 1000)
    const from = cutSec(0)
    point(lane, 'pointerdown', 500)
    point(lane, 'pointermove', 400)
    point(lane, 'pointerup')
    expect(cutSec(0)).toBeCloseTo(from + 1)
  })

  it('selects a cut with a click and moves nothing', async () => {
    await opened()
    const wave = wide('split-side-wave', LENGTH)
    const from = cutSec(2)
    point(wave, 'pointerdown', from + 5)
    point(wave, 'pointermove', from + 6)
    point(wave, 'pointerup')
    expect(cutSec(2)).toBe(from)
    expect(cut(2)).toHaveAttribute('data-selected')
    expect(cut(0)).not.toHaveAttribute('data-selected')
  })

  const press2 = (el: HTMLElement, clientX: number): void => {
    for (let i = 0; i < 2; i++) {
      point(el, 'pointerdown', clientX)
      point(el, 'pointerup', clientX)
    }
    point(el, 'dblclick', clientX)
  }

  it('puts a cut where the wave is double-clicked, ready for the arrows', async () => {
    await opened()
    press2(wide('split-side-wave', LENGTH), 100)
    expect(rows()).toHaveLength(5)
    expect(cutSec(0)).toBe(100)
    expect(cut(0)).toHaveFocus()
    expect(cut(0)).toHaveAttribute('data-selected')
    expect(within(rows()[1]).getByTestId('split-side-no-gap')).toBeInTheDocument()
  })

  it('cuts by hand a side with no silences at all', async () => {
    api.sideLevels.mockResolvedValue(side([600, -15]))
    await opened()
    expect(splitButton()).toBeDisabled()
    press2(wide('split-side-wave', 600), 240)
    expect(lengths()).toEqual(['4:00', '6:00'])
    expect(splitButton()).toBeEnabled()
  })

  it('adds none on top of a cut that is double-clicked', async () => {
    await opened()
    press2(wide('split-side-wave', LENGTH), cutSec(0) + 2)
    expect(rows()).toHaveLength(4)
  })

  it.each(['Delete', 'Backspace'])('takes the selected cut out with %s', async (key) => {
    await opened()
    const [, second, third] = [0, 1, 2].map(cutSec)
    cut(0).focus()
    fireEvent.keyDown(cut(0), { key })
    expect([0, 1].map(cutSec)).toEqual([second, third])
    // The number does not bring it back while another cut can go.
    fewer()
    expect(cutSec(0)).toBe(second)
  })

  it.each([0, 2])('forgets the drag of cut %i when it is taken out half way', async (i) => {
    await opened()
    const wave = wide('split-side-wave', LENGTH)
    const rest = [0, 1, 2].filter((other) => other !== i).map(cutSec)
    const from = cutSec(i)
    point(wave, 'pointerdown', from)
    point(wave, 'pointermove', from + 20)
    fireEvent.keyDown(cut(i), { key: 'Delete' })
    point(wave, 'pointermove', from + 30)
    point(wave, 'pointerup')
    expect(rows()).toHaveLength(3)
    expect([0, 1].map(cutSec)).toEqual(rest)
  })

  it('leaves the keyboard on a cut after taking the last one out', async () => {
    await opened()
    cut(2).focus()
    fireEvent.keyDown(cut(2), { key: 'Delete' })
    expect(cut(1)).toHaveFocus()
  })

  it('takes one cut out per press, however long the key is held', async () => {
    await opened()
    cut(0).focus()
    fireEvent.keyDown(cut(0), { key: 'Delete' })
    fireEvent.keyDown(document.body, { key: 'Delete', repeat: true })
    expect(rows()).toHaveLength(3)
  })

  it('erases text and not a cut while the release is being typed', async () => {
    await searched()
    fireEvent.keyDown(field(), { key: 'Backspace' })
    expect(screen.getByTestId('split-side-count')).toHaveTextContent('4')
  })

  it('leaves the cuts alone when the press is far from all of them', async () => {
    await opened()
    const wave = wide('split-side-wave', LENGTH)
    const all = [0, 1, 2].map(cutSec)
    point(wave, 'pointerdown', 100)
    point(wave, 'pointermove', 150)
    point(wave, 'pointerup')
    expect([0, 1, 2].map(cutSec)).toEqual(all)
  })
})

// In a low window the last tracks end up under the fold, cut off right at the edge of a row,
// and the list looks complete with three tracks out of four.
describe('SplitSideModal with more than fits', () => {
  function scrolledTo(scroller: HTMLElement, scrollTop: number): void {
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 132 })
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 176 })
    scroller.scrollTop = scrollTop
    fireEvent.scroll(scroller)
  }

  it('fades the list while there are tracks below, and clears at the last one', async () => {
    await opened()
    const list = screen.getByTestId('split-side-list')
    scrolledTo(list, 0)
    expect(screen.getByTestId('split-side-list-fade')).toBeVisible()
    scrolledTo(list, 44)
    expect(screen.getByTestId('split-side-list-fade')).not.toBeVisible()
  })

  it('fades the results found in the same way', async () => {
    await searched()
    const found = screen.getByTestId('split-side-results')
    scrolledTo(found, 0)
    expect(screen.getByTestId('split-side-results-fade')).toBeVisible()
    scrolledTo(found, 44)
    expect(screen.getByTestId('split-side-results-fade')).not.toBeVisible()
  })

  // The notice lands under the last result with no scroll and no new row to measure again for.
  it('fades the results when a source fails late, under the fold', {
    timeout: 15_000,
  }, async () => {
    let fail = (_: Error): void => {}
    api.search.mockImplementation((_, provider) =>
      provider === 'bandcamp'
        ? new Promise((_resolve, reject) => {
            fail = reject
          })
        : Promise.resolve([result(1), result(2)]),
    )
    await opened({ searchProviders: ['discogs', 'bandcamp'] })
    fireEvent.click(word())
    // The list waits SEARCH_HOLD_MS for the catalog that does not answer.
    await screen.findAllByTestId('split-side-result', {}, { timeout: 5000 })
    const list = screen.getByTestId('split-side-results')
    expect(screen.getByTestId('split-side-results-fade')).not.toBeVisible()
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 132 })
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 176 })
    fail(new Error('fetch failed'))
    await screen.findByTestId('discogs-failed-sources')
    expect(screen.getByTestId('split-side-results-fade')).toBeVisible()
  })
})

describe('SplitSideModal with nothing to split', () => {
  it('holds the place of the wave and the tracks while the side is read', () => {
    api.sideLevels.mockReturnValue(new Promise(() => {}))
    api.waveform.mockReturnValue(new Promise(() => {}))
    open()
    expect(screen.getByTestId('split-side-wave-loading')).toBeInTheDocument()
    expect(screen.getByTestId('split-side-list-loading')).toBeInTheDocument()
    expect(splitButton()).toBeDisabled()
  })

  it.each([
    ['could not be read', null, 'could not be read'],
    ['is silent', side([600, -90]), 'No silence between songs'],
    ['is too short', side([60, -15]), 'No silence between songs'],
  ])('shows one track and why when the recording %s', async (_case, levels, reason) => {
    api.sideLevels.mockResolvedValue(levels)
    await opened()
    expect(rows()).toHaveLength(1)
    expect(splitButton()).toBeDisabled()
    expect(screen.getByTestId('split-side-reason')).toHaveTextContent(reason)
  })
})

describe('SplitSideModal with a doubtful gap', () => {
  // Not deep enough to propose, yet + still offers it.
  const doubtful = side([200, -15], [1, -27], [200, -15])

  it('says why it opens with one track, until a cut is asked for', async () => {
    api.sideLevels.mockResolvedValue(doubtful)
    await opened()
    expect(rows()).toHaveLength(1)
    expect(screen.getByTestId('split-side-reason')).toHaveTextContent('No silence between songs')
    more()
    expect(rows()).toHaveLength(2)
    expect(screen.getByTestId('split-side-reason')).toBeEmptyDOMElement()
    fewer()
    expect(screen.getByTestId('split-side-reason')).toHaveTextContent('No silence between songs')
  })

  // The side does have silences: it is the user who took the cuts out.
  it('does not say so of a side whose cuts the user took out', async () => {
    await opened()
    for (let i = 0; i < 3; i++) fewer()
    expect(rows()).toHaveLength(1)
    expect(screen.getByTestId('split-side-reason')).toBeEmptyDOMElement()
  })
})

describe('SplitSideModal writing', () => {
  function pending() {
    let settle: { resolve: (paths: string[]) => void; reject: (e: Error) => void } | undefined
    api.splitSide.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          settle = { resolve, reject }
        }),
    )
    return {
      resolve: (paths: string[]) => act(async () => settle?.resolve(paths)),
      reject: (message: string) => act(async () => settle?.reject(new Error(message))),
    }
  }

  it('writes the tracks as they are listed, without what was dimmed, and hands them over', async () => {
    const paths = ['1', '2', '3', '4'].map((name) => `/m/Side A/${name}.wav`)
    api.splitSide.mockResolvedValue(paths)
    const { onSplit } = await opened()
    fireEvent.click(splitButton())
    await waitFor(() => expect(onSplit).toHaveBeenCalled())
    const [path, pieces] = api.splitSide.mock.calls[0]
    const [side] = onSplit.mock.calls[0]
    expect(side.paths).toEqual(paths)
    expect(side.ranges).toEqual(pieces.map(({ startSec, endSec }) => ({ startSec, endSec })))
    expect(side.cuts.map((cut) => cut.sec)).toEqual([0, 1, 2].map(cutSec))
    expect(side.release).toBeUndefined()
    expect(path).toBe(PATH)
    expect(pieces.map((piece) => piece.name)).toEqual(['1', '2', '3', '4'])
    expect(pieces[0].startSec).toBeCloseTo(2.9)
    expect(pieces[0].endSec).toBeCloseTo(203.1)
    expect(pieces[1].startSec).toBeCloseTo(206.9)
  })

  it('writes one split at a time and stays open until it ends', async () => {
    pending()
    const { onClose } = await opened()
    fireEvent.click(splitButton())
    fireEvent.click(splitButton())
    expect(api.splitSide).toHaveBeenCalledTimes(1)
    expect(splitButton()).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('split-side-content')).toHaveAttribute('inert')
    fireEvent.click(screen.getByTestId('split-side-close'))
    fireEvent.click(screen.getByTestId('split-side-backdrop'))
    pressKey('Escape')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps the words that size the button in place while it writes', async () => {
    pending()
    await opened()
    const words = splitButton().textContent
    fireEvent.click(splitButton())
    expect(splitButton().textContent).toBe(words)
  })

  it('cancels the writing and goes back to the cuts as they were, with no error', async () => {
    const write = pending()
    const { onClose, onSplit } = await opened()
    fireEvent.keyDown(cut(0), { key: 'ArrowRight', shiftKey: true })
    const all = [0, 1, 2].map(cutSec)
    fireEvent.click(splitButton())
    fireEvent.click(screen.getByTestId('split-side-cancel'))
    expect(api.cancelSplitSide).toHaveBeenCalledWith(PATH)
    await write.reject(
      "Error invoking remote method 'audio:splitSide': Error: SURCO_ERR:conversionCancelled",
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect([0, 1, 2].map(cutSec)).toEqual(all)
    expect(splitButton()).toBeEnabled()
    expect(splitButton()).not.toHaveAttribute('aria-busy')
    expect(onClose).not.toHaveBeenCalled()
    expect(onSplit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('split-side-cancel'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('says why it failed in the window, and lets it be tried again with the same cuts', async () => {
    const write = pending()
    const { onSplit } = await opened()
    fireEvent.keyDown(cut(0), { key: 'ArrowRight', shiftKey: true })
    const all = [0, 1, 2].map(cutSec)
    fireEvent.click(splitButton())
    await write.reject(
      "Error invoking remote method 'audio:splitSide': Error: SURCO_ERR:diskFull: 1s of 2s in A2.wav",
    )
    expect(screen.getByRole('alert')).toHaveTextContent('The disk is full')
    expect([0, 1, 2].map(cutSec)).toEqual(all)
    fireEvent.click(splitButton())
    expect(screen.queryByRole('alert')).toBeNull()
    await write.resolve(['/m/Side A/A1.wav'])
    expect(onSplit).toHaveBeenCalledWith(expect.objectContaining({ paths: ['/m/Side A/A1.wav'] }))
  })
})

describe('SplitSideModal sound', () => {
  const ready = (): Promise<void> => act(async () => audios.at(-1)?.onloadedmetadata?.())
  const hearCut = (): HTMLElement => screen.getByTestId('split-side-hear-cut')
  const hearTrack = (i: number): HTMLElement => screen.getByTestId(`split-side-hear-${i}`)

  it('plays the ten seconds of the lane, and stops at their end', async () => {
    await opened()
    fireEvent.click(hearCut())
    await ready()
    expect(audios[0].currentTime).toBeCloseTo(cutSec(0) - 5, 0)
    expect(hearCut()).toHaveAttribute('aria-pressed', 'true')
    audios[0].currentTime = cutSec(0) + 5.1
    nextFrame()
    expect(hearCut()).toHaveAttribute('aria-pressed', 'false')
    expect(audios[0].pause).toHaveBeenCalled()
  })

  // A hidden window gets no animation frames, and the music would go on to the next track.
  it('stops at the end with the window hidden', async () => {
    await opened()
    fireEvent.click(hearCut())
    await ready()
    audios[0].currentTime = cutSec(0) + 4
    act(() => audios[0].ontimeupdate?.())
    expect(hearCut()).toHaveAttribute('aria-pressed', 'true')
    audios[0].currentTime = cutSec(0) + 5.1
    act(() => audios[0].ontimeupdate?.())
    expect(hearCut()).toHaveAttribute('aria-pressed', 'false')
    expect(audios[0].pause).toHaveBeenCalled()
  })

  it('plays a track from its first second to its last', async () => {
    await opened()
    fireEvent.click(hearTrack(1))
    await ready()
    expect(audios[0].currentTime).toBeCloseTo(206.9)
    audios[0].currentTime = 387
    nextFrame()
    expect(hearTrack(1)).toHaveAttribute('aria-pressed', 'true')
    audios[0].currentTime = 387.2
    nextFrame()
    expect(hearTrack(1)).toHaveAttribute('aria-pressed', 'false')
  })

  // A side on a NAS takes seconds to start, and Pause over silence would be a lie.
  it('shows the wait on the button pressed, and on no other', async () => {
    await opened()
    fireEvent.click(hearTrack(1))
    await waitFor(() =>
      expect(within(hearTrack(1)).getByTestId('audition-waiting')).toBeInTheDocument(),
    )
    expect(screen.getAllByTestId('audition-waiting')).toHaveLength(1)
  })

  it('stops one thing when another is played', async () => {
    await opened()
    fireEvent.click(hearTrack(0))
    await ready()
    fireEvent.click(hearCut())
    expect(hearTrack(0)).toHaveAttribute('aria-pressed', 'false')
    expect(hearCut()).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(hearCut())
    expect(hearCut()).toHaveAttribute('aria-pressed', 'false')
  })

  it('falls silent when a cut moves, since what was sounding is no longer that track', async () => {
    await opened()
    fireEvent.click(hearTrack(0))
    await ready()
    fireEvent.keyDown(cut(0), { key: 'ArrowRight' })
    expect(hearTrack(0)).toHaveAttribute('aria-pressed', 'false')
  })

  it('plays the cut and stops with Space', async () => {
    await opened()
    pressKey(' ')
    expect(hearCut()).toHaveAttribute('aria-pressed', 'true')
    pressKey(' ')
    expect(hearCut()).toHaveAttribute('aria-pressed', 'false')
  })

  // Return and Space by habit right after opening must not take a track away.
  it('opens with the focus on no button', async () => {
    await opened()
    expect(screen.getByTestId('split-side-content')).toHaveFocus()
  })

  // The app's own listener may hear the same press after the window is gone.
  it('keeps its Escape from clearing the selection behind it', async () => {
    await opened()
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false)
  })

  it('goes silent on closing with Escape', async () => {
    const { onClose } = await opened()
    fireEvent.click(hearTrack(0))
    await ready()
    pressKey('Escape')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(hearTrack(0)).toHaveAttribute('aria-pressed', 'false')
  })

  it('goes silent when the writing starts and does not play from the keyboard meanwhile', async () => {
    api.splitSide.mockReturnValue(new Promise(() => {}))
    await opened()
    fireEvent.click(hearTrack(0))
    await ready()
    fireEvent.click(splitButton())
    expect(hearTrack(0)).toHaveAttribute('aria-pressed', 'false')
    pressKey(' ')
    expect(hearCut()).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('SplitSideModal finding the release', () => {
  it('asks no catalog anything until the search is opened', async () => {
    await opened()
    expect(word()).toHaveTextContent('Find the release…')
    expect(api.search).not.toHaveBeenCalled()
  })

  it('puts the search where the tracks were, in a box of the same size', async () => {
    await opened()
    const list = screen.getByTestId('split-side-list')
    const size = list.className.match(/\bh-\[\d+px\]/)?.[0]
    const above = list.previousElementSibling
    fireEvent.click(word())
    expect(rows()).toHaveLength(0)
    expect(screen.getByTestId('split-side-search').className).toContain(size)
    expect(screen.getByTestId('split-side-search').previousElementSibling).toBe(above)
    expect(screen.getByTestId('split-side-count')).toHaveTextContent('4')
    expect(word()).toHaveTextContent('Back to the tracks')
  })

  it('starts from the album of the recording, with the settings of the results column', async () => {
    await searched({ searchProviders: ['discogs', 'bandcamp'], discogsMaxResults: 1 })
    expect(field()).toHaveValue('Ana Luz de costa')
    expect(field()).toHaveFocus()
    expect(api.search.mock.calls.map(([term, provider]) => [term, provider])).toEqual([
      ['Ana Luz de costa', 'discogs'],
      ['Ana Luz de costa', 'bandcamp'],
    ])
    expect(results().filter((row) => row.textContent?.includes('Discogs'))).toHaveLength(1)
  })

  // The recording is a side, not a song: its title would pull the search to other records.
  it('does not look for the title of the recording as if it were a song', async () => {
    await searched()
    expect(api.search.mock.calls[0][3]).toMatchObject({ artist: 'Ana', title: '' })
    expect(api.getRelease).not.toHaveBeenCalled()
  })

  // A recording that was matched before carries its release, which the column opens on top.
  it('searches for the side and not for the release its file already names', async () => {
    const meta = { ...RECORDING.meta, discogsReleaseId: '77' }
    await opened({}, { ...RECORDING, meta })
    fireEvent.click(word())
    await screen.findAllByTestId('split-side-result')
    expect(api.getRelease).not.toHaveBeenCalled()
    expect(results()[0]).toHaveTextContent('Luz de costa 1')
  })

  it('goes back to the tracks with Escape, and closes only from there', async () => {
    const { onClose } = await searched()
    pressKey('Escape')
    expect(rows()).toHaveLength(4)
    expect(onClose).not.toHaveBeenCalled()
    pressKey('Escape')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('hands the focus back to its own word when a key closes the search', async () => {
    await searched()
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(word()).toHaveFocus()
  })

  it('writes a space in the search instead of playing the cut', async () => {
    await searched()
    expect(fireEvent.keyDown(field(), { key: ' ' })).toBe(true)
    expect(screen.getByTestId('split-side-hear-cut')).toHaveAttribute('aria-pressed', 'false')
  })

  it('walks the results with the arrows, back up to the field', async () => {
    await searched()
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    expect(results()[0]).toHaveFocus()
    fireEvent.keyDown(results()[0], { key: 'ArrowDown' })
    expect(results()[1]).toHaveFocus()
    fireEvent.keyDown(results()[1], { key: 'ArrowUp' })
    fireEvent.keyDown(results()[0], { key: 'ArrowUp' })
    expect(field()).toHaveFocus()
  })

  it('keeps what was typed for the next time the search is opened', async () => {
    await searched()
    fireEvent.change(field(), { target: { value: 'faro' } })
    fireEvent.keyDown(field(), { key: 'Enter' })
    await waitFor(() => expect(api.search.mock.lastCall?.[0]).toBe('faro'))
    fireEvent.click(word())
    fireEvent.click(word())
    expect(field()).toHaveValue('faro')
  })

  it('shows that it is searching, then that there is nothing', async () => {
    let answer: (found: SearchResult[]) => void = () => {}
    api.search.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    await opened()
    fireEvent.click(word())
    expect(screen.getByTestId('split-side-searching')).toBeInTheDocument()
    await act(async () => answer([]))
    expect(await screen.findByTestId('discogs-no-results')).toHaveTextContent('Nothing in Discogs')
  })

  it('says there is no connection, and searches again when asked', async () => {
    api.search.mockRejectedValue(new Error('fetch failed'))
    await opened()
    fireEvent.click(word())
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection')
    api.search.mockResolvedValue([result(1)])
    fireEvent.click(screen.getByTestId('discogs-retry'))
    expect(await screen.findByTestId('split-side-result')).toBeInTheDocument()
  })

  // Settings would open behind this window, and leaving it would lose the cuts.
  it('says Discogs is limiting, and how a token helps without a way out of the window', async () => {
    api.search.mockRejectedValue(new Error('SURCO_ERR:discogsRateLimit'))
    await opened({ discogsToken: '' })
    fireEvent.click(word())
    expect(await screen.findByTestId('discogs-wait')).toBeInTheDocument()
    const tip = screen.getByTestId('discogs-token-tip')
    expect(tip).toHaveTextContent('token in Settings')
    expect(within(tip).queryByRole('button')).toBeNull()
  })
})

describe('SplitSideModal with a release', () => {
  it('takes the number, the cuts and the titles of the recorded side, and goes back to the list', async () => {
    await opened()
    fewer()
    fireEvent.click(word())
    fireEvent.click((await screen.findAllByTestId('split-side-result'))[0])
    await waitFor(() => expect(rows()).toHaveLength(4))
    expect(screen.getByTestId('split-side-count')).toHaveTextContent('4')
    expect(titles()).toEqual(['Marea baja', 'Neon', 'Metro', 'Costa sur'])
    expect(lengths()).toEqual(['3:20', '3:00', '2:40', '1:00'])
    expect(word()).toHaveTextContent('Luz de costa EP')
    expect(hoverTooltip(within(word()).getByText('Luz de costa EP'))).toBe('Luz de costa EP')
  })

  it('leaves a cut moved by hand where it is', async () => {
    await opened()
    for (let i = 0; i < 20; i++) fireEvent.keyDown(cut(1), { key: 'ArrowRight', shiftKey: true })
    const byHand = cutSec(1)
    fireEvent.click(word())
    fireEvent.click((await screen.findAllByTestId('split-side-result'))[0])
    await screen.findByTestId('split-side-track-0')
    expect(cutSec(1)).toBe(byHand)
    expect(rows()).toHaveLength(4)
  })

  // The cuts can be moved while the release is on its way.
  it('leaves a cut where it is that was moved while the release loaded', async () => {
    let answer: (record: Release) => void = () => {}
    api.getRelease.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    await searched()
    fireEvent.click(results()[0])
    expect(results()[0]).toHaveAttribute('aria-busy', 'true')
    for (let i = 0; i < 20; i++) fireEvent.keyDown(cut(1), { key: 'ArrowRight', shiftKey: true })
    const byHand = cutSec(1)
    await act(async () => answer(RECORD))
    expect(titles()).toHaveLength(4)
    expect(cutSec(1)).toBe(byHand)
  })

  it('listens to the last result pressed, whichever answers first', async () => {
    const answers = new Map<unknown, (record: Release) => void>()
    api.getRelease.mockImplementation((id) => new Promise((resolve) => answers.set(id, resolve)))
    await searched()
    fireEvent.click(results()[0])
    fireEvent.click(results()[1])
    await act(async () => answers.get(1)?.(RECORD))
    expect(screen.getByTestId('split-side-search')).toBeInTheDocument()
    await act(async () => answers.get(2)?.({ ...RECORD, id: 2, title: 'The other one' }))
    expect(word()).toHaveTextContent('The other one')
  })

  it('leaves everything as it is when a release arrives after typing another search', async () => {
    let answer: (record: Release) => void = () => {}
    api.getRelease.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    await opened()
    fewer()
    const own = [0, 1].map(cutSec)
    fireEvent.click(word())
    await screen.findAllByTestId('split-side-result')
    fireEvent.click(results()[0])
    fireEvent.change(field(), { target: { value: 'far' } })
    expect(results()[0]).not.toHaveAttribute('aria-busy')
    await act(async () => answer(RECORD))
    expect(field()).toHaveValue('far')
    expect(screen.getByTestId('split-side-count')).toHaveTextContent('3')
    expect([0, 1].map(cutSec)).toEqual(own)
    fireEvent.click(word())
    expect(rows()[0]).toHaveTextContent('Track 1')
  })

  it('takes down what it said of a release once another search is typed', async () => {
    await searched()
    api.getRelease.mockResolvedValue({ ...RECORD, tracklist: [] })
    fireEvent.click(results()[0])
    expect(await screen.findByRole('alert')).toHaveTextContent('This release has no tracks')
    fireEvent.change(field(), { target: { value: 'far' } })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['going back to the tracks', () => fireEvent.click(word())],
    ['splitting', () => fireEvent.click(splitButton())],
  ])('ignores a release that arrives after %s', async (_what, leave) => {
    let answer: (record: Release) => void = () => {}
    api.getRelease.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    api.splitSide.mockReturnValue(new Promise(() => {}))
    await searched()
    fireEvent.click(results()[0])
    leave()
    await act(async () => answer(RECORD))
    expect(word()).not.toHaveTextContent('Luz de costa EP')
    expect(screen.queryByTestId('split-side-entry-0')).toBeNull()
  })

  it.each([
    ['cannot be loaded', new Error('fetch failed'), 'No connection'],
    ['has no tracks', { ...RECORD, tracklist: [] }, 'This release has no tracks'],
  ])('says so and changes nothing when the release %s', async (_case, answer, message) => {
    await searched()
    if (answer instanceof Error) api.getRelease.mockRejectedValue(answer)
    else api.getRelease.mockResolvedValue(answer)
    const all = [0, 1, 2].map(cutSec)
    fireEvent.click(results()[0])
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.getByTestId('split-side-search')).toBeInTheDocument()
    expect([0, 1, 2].map(cutSec)).toEqual(all)
    pressKey('Escape')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(rows()[0]).toHaveTextContent('Track 1')
  })

  it('offers the side first, then the rest of the release, then nothing at all', async () => {
    await matched()
    fireEvent.click(screen.getByTestId('split-side-entry-1'))
    const options = screen.getAllByRole('option').map((el) => el.textContent)
    expect(options).toEqual([
      'A1 Marea baja (3:20)',
      'A2 Neon (3:00)',
      'A3 Metro (2:40)',
      'A4 Costa sur (1:00)',
      'B1 Faro (20:00)',
      'Unassigned',
    ])
  })

  it('writes and hands over the track a row was corrected to', async () => {
    api.splitSide.mockResolvedValue(['/1', '/2', '/3', '/4'])
    const { onSplit } = await matched()
    correct(1, '4')
    correct(2, 'none')
    expect(rows()[1]).toHaveTextContent('B1')
    expect(rows()[2]).toHaveTextContent('A3')
    expect(titles()).toEqual(['Marea baja', 'Faro', 'Unassigned', 'Costa sur'])
    fireEvent.click(splitButton())
    await waitFor(() => expect(onSplit).toHaveBeenCalled())
    expect(api.splitSide.mock.calls[0][1].map((piece) => piece.name)).toEqual([
      'A1 Marea baja',
      'B1 Faro',
      'A3',
      'A4 Costa sur',
    ])
    const [{ paths, release }] = onSplit.mock.calls[0]
    expect(paths).toEqual(['/1', '/2', '/3', '/4'])
    expect(release?.release.title).toBe('Luz de costa EP')
    expect(release?.entries.map((track) => track?.title ?? null)).toEqual([
      'Marea baja',
      'Faro',
      null,
      'Costa sur',
    ])
    expect(release?.side.map((track) => track.position)).toEqual(['A1', 'A2', 'A3', 'A4'])
    expect(release?.others.map((track) => track.position)).toEqual(['B1'])
    expect(release?.cuts).toHaveLength(3)
  })

  it('closes the open list of tracks with Escape, and nothing else', async () => {
    const { onClose } = await matched()
    fireEvent.click(screen.getByTestId('split-side-entry-1'))
    fireEvent.keyDown(screen.getAllByRole('option')[0], { key: 'Escape' })
    expect(screen.queryByRole('option')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps the release and the corrections when the number of tracks changes', async () => {
    await matched()
    correct(0, '4')
    fewer()
    expect(rows()).toHaveLength(3)
    expect(titles()).toEqual(['Faro', 'Neon', 'Metro'])
    expect(word()).toHaveTextContent('Luz de costa EP')
  })

  it('moves the corrections with their songs when a cut is taken out by hand', async () => {
    await matched()
    correct(3, '4')
    cut(0).focus()
    fireEvent.keyDown(cut(0), { key: 'Delete' })
    expect(titles()).toEqual(['Marea baja', 'Neon', 'Faro'])
  })

  it('forgets the correction of a track that was joined to the one before', async () => {
    await matched()
    correct(3, '4')
    fewer()
    more()
    expect(titles()).toEqual(['Marea baja', 'Neon', 'Metro', 'Costa sur'])
  })

  // The file is named by what the row reads.
  it('numbers the tracks the release does not have after its last one', async () => {
    const side = RECORD.tracklist.slice(0, 3)
    await matched({
      ...RECORD,
      tracklist: side.map((track, i) => ({ ...track, position: `B${i + 1}` })),
    })
    more()
    expect(rows().map((row) => row.textContent?.match(/B\d/)?.[0])).toEqual([
      'B1',
      'B2',
      'B3',
      'B4',
    ])
    fireEvent.click(splitButton())
    await waitFor(() => expect(api.splitSide).toHaveBeenCalled())
    expect(api.splitSide.mock.calls[0][1].map((piece) => piece.name)).toEqual([
      'B1 Marea baja',
      'B2 Neon',
      'B3 Metro',
      'B4',
    ])
  })

  it('leaves a track the release does not have without one', async () => {
    await matched({ ...RECORD, tracklist: RECORD.tracklist.slice(0, 3) })
    expect(rows()).toHaveLength(3)
    more()
    expect(titles()).toEqual(['Marea baja', 'Neon', 'Metro', 'Unassigned'])
  })

  // The length says the track is the wrong one; that it has no silence is then beside the point.
  it('marks a track of another length, and does not add that it has no silence', async () => {
    await matched()
    expect(screen.queryByTestId('split-side-length-warning')).toBeNull()
    for (let i = 0; i < 60; i++) fireEvent.keyDown(cut(0), { key: 'ArrowRight', shiftKey: true })
    const warning = within(rows()[1]).getByTestId('split-side-length-warning')
    expect(warning).toHaveAccessibleName(/3:00/)
    expect(within(rows()[1]).queryByTestId('split-side-no-gap')).toBeNull()
    correct(1, 'none')
    expect(within(rows()[1]).getByTestId('split-side-no-gap')).toBeInTheDocument()
  })

  it('takes the release off, back to numbered tracks in the gaps of the side', async () => {
    await opened()
    fewer()
    const own = [0, 1].map(cutSec)
    fireEvent.click(word())
    fireEvent.click((await screen.findAllByTestId('split-side-result'))[0])
    const remove = await screen.findByTestId('split-side-release-remove')
    expect(remove).toHaveAccessibleName('Remove the release')
    remove.focus()
    pressKey('Tab')
    fireEvent.click(remove)
    expect(rows()).toHaveLength(3)
    expect([0, 1].map(cutSec)).toEqual(own)
    expect(rows()[0]).toHaveTextContent('Track 1')
    expect(word()).toHaveTextContent('Find the release…')
    expect(word()).toHaveFocus()
  })
})

describe('SplitSideModal over a side already split', () => {
  const declick = { mode: 'off', noise: 'off' } as const
  // The least clear gap has no cut and one was placed by hand, so none of it is what the
  // window would propose.
  const CUTS = [
    { sec: 100, gap: false },
    { sec: 205, gap: true },
  ]
  const RANGES = [
    { startSec: 2.8, endSec: 100 },
    { startSec: 100, endSec: 203.2 },
    { startSec: 206.8, endSec: LENGTH },
  ]
  const [a1, a2, a3] = RECORD.tracklist
  const song = (id: string, over: Partial<TrackItem> = {}): TrackItem =>
    ({ id, inputPath: `/m/Side A/${id}.wav`, meta: {}, status: 'idle', ...over }) as TrackItem
  const ROWS = [song('one'), song('two'), song('three')]
  const SIDE: Side = {
    recordingId: 't',
    collapsed: false,
    cuts: CUTS,
    // As a reopened session has it, where no entry is the object of the list it came from.
    release: structuredClone({
      release: RECORD,
      side: [a1, a2, a3],
      others: [],
      cuts: [],
      entries: [a1, a3, null],
    }),
    declick,
    volume: 'none',
    each: { mode: 'peak', peakDb: -1, targetLufs: -14, truePeakDb: -1 },
    songs: ROWS.map(({ id }, i) => ({ trackId: id, ...RANGES[i], declick })),
  }
  const NOTHING = { paths: [], backups: [], left: [], undo: 'u' }
  type RecutProps = NonNullable<React.ComponentProps<typeof SplitSideModal>['recut']>

  async function reopened(over: Partial<Side> = {}, tracks = ROWS) {
    const onClose = vi.fn<() => void>()
    const onSplit = vi.fn<() => void>()
    const write = vi.fn<RecutProps['write']>().mockResolvedValue(NOTHING)
    const onRecut = vi.fn<RecutProps['onRecut']>()
    // The songs hold the edges the window works out from these cuts, as a split leaves them.
    const cuts = over.cuts ?? SIDE.cuts
    const ranges = trackRanges(LEVELS, cuts)
    const songs = SIDE.songs.map((s, i) => ({ ...s, ...ranges[i] }))
    render(
      <QueryClientProvider client={createQueryClient()}>
        <SettingsProvider settings={{}}>
          <SplitSideModal
            track={RECORDING}
            onClose={onClose}
            onSplit={onSplit}
            recut={{ side: { ...SIDE, songs, ...over }, tracks, write, onRecut }}
          />
        </SettingsProvider>
      </QueryClientProvider>,
    )
    await screen.findAllByTestId('split-side-length')
    await waitFor(() => expect(screen.queryByTestId('split-side-wave-loading')).toBeNull())
    return { onClose, onSplit, write, onRecut }
  }
  const nudge = (i: number): void =>
    void fireEvent.keyDown(cut(i), { key: 'ArrowRight', shiftKey: true })

  it('opens with the cuts and the record it was split with', async () => {
    await reopened()
    expect([0, 1].map(cutSec)).toEqual([100, 205])
    expect(rows()).toHaveLength(3)
    expect(titles()).toEqual(['Marea baja', 'Metro', 'Unassigned'])
    expect(screen.getByTestId('split-side-modal')).toHaveTextContent('Change the cuts')
    expect(api.search).not.toHaveBeenCalled()
    expect(api.getRelease).not.toHaveBeenCalled()
  })

  it('cannot update with nothing moved', async () => {
    await reopened()
    expect(splitButton()).toHaveAccessibleName('No changes')
    expect(splitButton()).toBeDisabled()
    nudge(0)
    expect(splitButton()).toBeEnabled()
    fireEvent.keyDown(cut(0), { key: 'ArrowLeft', shiftKey: true })
    expect(splitButton()).toBeDisabled()
    // Another track of the record changes the tags, though no cut moves.
    correct(0, 'none')
    expect(splitButton()).toBeEnabled()
  })

  // The button promised work on every song when only the ones by the moved cut are written.
  it('counts and marks only the songs it writes again', async () => {
    await reopened()
    expect(screen.queryByTestId('split-side-rewritten')).toBeNull()
    nudge(0)
    expect(splitButton()).toHaveAccessibleName('Update 2 tracks')
    const marked = (i: number): HTMLElement | null =>
      within(rows()[i]).queryByTestId('split-side-rewritten')
    expect(marked(0)).toHaveTextContent('Written again')
    expect(marked(1)).not.toBeNull()
    expect(marked(2)).toBeNull()
  })

  it('counts every song when another track of the record gives them new tags', async () => {
    await reopened()
    correct(0, 'none')
    expect(splitButton()).toHaveAccessibleName('Update 3 tracks')
    expect(screen.queryByTestId('split-side-rewritten')).toBeNull()
  })

  it('writes only the pieces whose cuts moved, named by their place', async () => {
    const { write, onRecut, onSplit } = await reopened()
    nudge(0)
    fireEvent.click(splitButton())
    await waitFor(() => expect(onRecut).toHaveBeenCalledTimes(1))
    const [pieces, plan] = write.mock.calls[0]
    expect(plan.map(({ kind }) => kind)).toEqual(['write', 'write', 'keep'])
    expect(pieces).toHaveLength(2)
    expect(pieces[0]).toMatchObject({ name: 'A1 Marea baja', endSec: 101 })
    expect(pieces[1].startSec).toBe(101)
    expect(onRecut.mock.calls[0][0]).toMatchObject({ undo: 'u', releaseChanged: false })
    expect(onRecut.mock.calls[0][0].result.ranges).toHaveLength(3)
    expect(onSplit).not.toHaveBeenCalled()
    expect(api.splitSide).not.toHaveBeenCalled()
  })

  // Only another record or another track of it is; what a cut more shifts keeps its tags.
  it('tells another track of the record from the ones a new cut moves down', async () => {
    const { onRecut } = await reopened()
    more()
    fireEvent.click(splitButton())
    await waitFor(() => expect(onRecut).toHaveBeenCalledTimes(1))
    expect(onRecut.mock.calls[0][0].releaseChanged).toBe(false)
    cleanup()
    const again = await reopened()
    correct(1, 'none')
    fireEvent.click(splitButton())
    await waitFor(() => expect(again.onRecut).toHaveBeenCalledTimes(1))
    expect(again.onRecut.mock.calls[0][0].releaseChanged).toBe(true)
    expect(again.write.mock.calls[0][0]).toEqual([])
  })

  it('warns how many converted songs come back as new', async () => {
    await reopened({}, [
      song('one', { outputPath: '/out/one.aiff' }),
      song('two', { musicPersistentId: 'X' }),
      song('three', { outputPath: '/out/three.aiff' }),
    ])
    expect(screen.queryByTestId('split-side-converted')).toBeNull()
    nudge(0)
    expect(screen.getByTestId('split-side-converted')).toHaveTextContent(
      '2 converted tracks come back as new',
    )
  })

  it('counts the one song two joined songs become', async () => {
    await reopened()
    fewer()
    expect(rows()).toHaveLength(2)
    expect(splitButton()).toHaveAccessibleName('Update 1 track')
  })

  it('shows a song taken off the list dimmed, and does not count it', async () => {
    await reopened({}, [ROWS[0], ROWS[1]])
    expect(rows()[2]).toHaveAttribute('data-gone')
    expect(rows()[0]).not.toHaveAttribute('data-gone')
    expect(screen.queryByTestId('split-side-entry-2')).toBeNull()
    expect(splitButton()).toHaveAccessibleName('No changes')
    expect(splitButton()).toBeDisabled()
  })

  it('stays open with its cuts when the songs could not be written', async () => {
    const { write, onRecut } = await reopened()
    write.mockRejectedValue(errorWithKey('writtenByAnotherJob'))
    nudge(0)
    fireEvent.click(splitButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('errors.writtenByAnotherJob'))
    expect(cutSec(0)).toBe(101)
    expect(onRecut).not.toHaveBeenCalled()
  })

  // A trim baked into the file narrows the song, but nobody moved its cuts.
  it('does not take a song trimmed by its conversion for one whose cuts moved', async () => {
    const songs = trackRanges(LEVELS, CUTS).map(({ startSec, endSec }, i) => ({
      ...SIDE.songs[i],
      startSec: startSec + (i === 1 ? 5 : 0),
      endSec,
      ...(i === 1 && { cutStartSec: startSec, cutEndSec: endSec }),
    }))
    const { write } = await reopened({ songs })
    expect(splitButton()).toBeDisabled()
    fireEvent.keyDown(cut(1), { key: 'ArrowRight', shiftKey: true })
    for (let i = 0; i < 4; i++) nudge(1)
    fireEvent.click(splitButton())
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    expect(write.mock.calls[0][1].map(({ kind }) => kind)).toEqual(['keep', 'write', 'write'])
  })

  it('taking the record off leaves the cuts where they are', async () => {
    await reopened()
    fireEvent.click(screen.getByTestId('split-side-release-remove'))
    expect([0, 1].map(cutSec)).toEqual([100, 205])
    expect(splitButton()).toBeEnabled()
  })
})
