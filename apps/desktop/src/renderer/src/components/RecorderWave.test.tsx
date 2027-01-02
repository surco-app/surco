// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecorderState } from '../../../shared/recorder'
import { installApi } from '../test/api'
import { createFakeRecorder } from '../test/fakeRecorder'
import { RecorderWave } from './RecorderWave'

const WIDTH = 300
const HEIGHT = 100
type Bar = { x: number; y: number; w: number; h: number; color: string }
// What is on the canvas now.
let drawn: Bar[] = []
let paints = 0
let fake: ReturnType<typeof createFakeRecorder>

beforeEach(() => {
  drawn = []
  paints = 0
  const ctx = {
    fillStyle: '',
    clearRect: () => {
      drawn = []
      paints++
    },
    fillRect: (x: number, y: number, w: number, h: number) =>
      drawn.push({ x, y, w, h, color: ctx.fillStyle }),
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(WIDTH)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(HEIGHT)
  document.documentElement.style.cssText = '--color-accent: #0000ff; --color-fg-faint: #808080'
  fake = createFakeRecorder()
  installApi({ recorder: fake.api })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const levels = { current: null }
const wave = (phase: RecorderState['phase'], pair = 0) => (
  <RecorderWave levels={levels} height={HEIGHT} phase={phase} pair={pair} />
)
// One tenth of a second of sound each.
const sound = (from: number, peaks: number[][]): void =>
  act(() => {
    peaks.forEach((p, i) => {
      fake.levels(p, from + i / 10)
    })
  })

describe('RecorderWave', () => {
  it('draws the chosen pair as it is recorded, with the newest at the right end', () => {
    render(wave('recording', 1))
    sound(0, [
      [1, 1, 0.5, 0.2],
      [1, 1, 0.1, 0.25],
    ])
    expect(drawn).toHaveLength(2)
    const [older, newer] = drawn
    expect(newer.x + newer.w).toBeLessThanOrEqual(WIDTH)
    expect(newer.x).toBeGreaterThan(WIDTH - 5)
    expect(older.x).toBeLessThan(newer.x)
    expect(older.h / newer.h).toBeCloseTo(2, 0)
  })

  it('shows nothing of what is only listened to', () => {
    render(wave('listening'))
    sound(0, [[1, 1]])
    expect(drawn).toEqual([])
  })

  it('stands still in a pause, in a dimmer tone, and goes on from there', () => {
    const { rerender } = render(wave('recording'))
    sound(0, [
      [1, 1],
      [1, 1],
    ])
    const before = drawn
    rerender(wave('paused'))
    sound(0.1, [
      [0.2, 0.2],
      [0.2, 0.2],
    ])
    expect(drawn.map(({ x, h }) => ({ x, h }))).toEqual(before.map(({ x, h }) => ({ x, h })))
    expect(before[0].color).toBe('rgb(0, 0, 255)')
    expect(drawn[0].color).toBe('rgb(128, 128, 128)')
    rerender(wave('recording'))
    sound(0.2, [[1, 1]])
    expect(drawn).toHaveLength(3)
  })

  it('keeps the last wave once it is stopped, and begins the next recording clean', () => {
    const { rerender } = render(wave('recording'))
    sound(3, [[1, 1]])
    rerender(wave('done'))
    sound(0, [[0.5, 0.5]])
    expect(drawn).toHaveLength(1)
    rerender(wave('listening'))
    expect(drawn).toEqual([])
    rerender(wave('recording'))
    sound(0, [[1, 1]])
    expect(drawn).toHaveLength(1)
  })

  it('keeps only what fits, however long the recording', () => {
    render(wave('recording'))
    sound(0, Array(500).fill([1, 1]))
    expect(drawn.length).toBeLessThanOrEqual(WIDTH / 3)
    expect(Math.min(...drawn.map((b) => b.x))).toBeGreaterThanOrEqual(0)
  })

  // At 125% a bar every 3.75 dots would take turns between 3 and 4, and shimmer as it moves.
  it('keeps every bar at the same distance on a screen of fractional scale', () => {
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1.25)
    render(wave('recording'))
    sound(0, Array(20).fill([1, 1]))
    const steps = drawn.slice(1).map((b, i) => b.x - drawn[i].x)
    expect(new Set(steps)).toEqual(new Set([4]))
    expect(new Set(drawn.map((b) => b.w))).toEqual(new Set([3]))
  })

  it('draws nothing once its window is closed', () => {
    const { unmount } = render(wave('recording'))
    sound(0, [[1, 1]])
    unmount()
    const before = paints
    sound(1, [[1, 1]])
    expect(paints).toBe(before)
    expect(fake.listeners()).toBe(0)
  })
})
