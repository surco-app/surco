// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SIDE_LEVEL_STEP_SEC } from '../../../shared/sideCuts'
import type { SplitPiece } from '../../../shared/types'
import '../i18n'
import { resetAudioOutput } from '../lib/audioOutput'
import { createQueryClient } from '../lib/queryClient'
import { drawWaveform } from '../lib/waveform'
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
  ;(window as unknown as { api: unknown }).api = api
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function open() {
  const onClose = vi.fn<() => void>()
  const onSplit = vi.fn<(paths: string[]) => void>()
  render(
    <QueryClientProvider client={createQueryClient()}>
      <SplitSideModal
        track={{ id: 't', inputPath: PATH, fileName: 'Side A' } as TrackItem}
        onClose={onClose}
        onSplit={onSplit}
      />
    </QueryClientProvider>,
  )
  return { onClose, onSplit }
}
async function opened() {
  const spies = open()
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
const pressKey = (key: string): void => void fireEvent.keyDown(document.body, { key })

describe('SplitSideModal cuts', () => {
  it('opens with the tracks the side suggests', async () => {
    await opened()
    expect(screen.getByTestId('split-side-modal')).toHaveTextContent('Side A.wav')
    expect(rows()).toHaveLength(4)
    expect(screen.getByTestId('split-side-count')).toHaveTextContent('4')
    expect(rows()[0]).toHaveTextContent('A1')
    expect(rows()[3]).toHaveTextContent('A4')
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

  it('stops the + where the side has no more gaps, and the − at one track', async () => {
    await opened()
    expect(screen.getByTestId('split-side-more')).toHaveAttribute('aria-disabled', 'true')
    more()
    expect(rows()).toHaveLength(4)
    for (let i = 0; i < 6; i++) fewer()
    expect(rows()).toHaveLength(1)
    expect(screen.getByTestId('split-side-fewer')).toHaveAttribute('aria-disabled', 'true')
    expect(splitButton()).toBeDisabled()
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
    const paths = ['A1', 'A2', 'A3', 'A4'].map((name) => `/m/Side A/${name}.wav`)
    api.splitSide.mockResolvedValue(paths)
    const { onSplit } = await opened()
    fireEvent.click(splitButton())
    await waitFor(() => expect(onSplit).toHaveBeenCalledWith(paths))
    const [path, pieces] = api.splitSide.mock.calls[0]
    expect(path).toBe(PATH)
    expect(pieces.map((piece) => piece.name)).toEqual(['A1', 'A2', 'A3', 'A4'])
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
    expect(onSplit).toHaveBeenCalledWith(['/m/Side A/A1.wav'])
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
