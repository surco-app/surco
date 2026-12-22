// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type React from 'react'
import { Profiler, useLayoutEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { RotateCcw, Search } from 'lucide-react'
import { hotCueColor, MEMORY_CUE_COLOR } from '../../../shared/rekordboxCueColors'
import { HOT_MARK_PX, WAVE_MARK_LANE_PX } from '../lib/cueMarks'
import { playheadStore } from '../lib/cuePlayhead'
import { gridBeforeShown } from '../lib/gridBeforeShown'
import { CueWaveDetail, CueZoom } from './CueWaveDetail'

const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const bar = (n: number) => n * 2000

// A spy left on getComputedStyle by one test froze the theme for every test after it.
afterEach(() => vi.restoreAllMocks())

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 400,
    height: 160,
    right: 400,
    bottom: 160,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  })
})

function setup(over: Partial<React.ComponentProps<typeof CueWaveDetail>> = {}) {
  const onScrub = vi.fn<(ms: number) => void>()
  const onZoom = vi.fn<(dir: 'in' | 'out') => void>()
  const props = {
    source: null,
    grid: GRID,
    cues: [],
    selected: null,
    playheadMs: bar(32),
    bars: 16,
    quantize: 'bar' as const,
    onScrub,
    onZoom,
    ...over,
  }
  const view = render(<CueWaveDetail {...props} />)
  const rerender = (next: Partial<React.ComponentProps<typeof CueWaveDetail>>) =>
    view.rerender(<CueWaveDetail {...props} {...next} />)
  return { onScrub, onZoom, rerender, unmount: view.unmount, container: view.container }
}

describe('CueWaveDetail', () => {
  it('shows the bars around the playhead, which stays fixed in the centre', () => {
    const { rerender } = setup()
    expect(screen.getAllByTestId('cue-detail-bar')).toHaveLength(17)
    const lefts = () => screen.getAllByTestId('cue-detail-bar').map((b) => b.style.left)
    const before = lefts()
    expect(screen.getByTestId('cue-detail-playhead').style.left).toBe('')
    rerender({ playheadMs: bar(32) + 1000 })
    expect(lefts()).not.toEqual(before)
    expect(screen.getByTestId('cue-detail-playhead').style.left).toBe('')
  })

  // The mix draws one line for now across both lanes; a second one of the wave's own, a
  // pixel off, would read as two playheads.
  it('leaves the playhead to the mix in fit mode', () => {
    setup({ fit: true })
    expect(screen.queryByTestId('cue-detail-playhead')).toBeNull()
  })

  // In the mix the DJ reads at a glance what is still to come: what has played, left of now,
  // is dimmed.
  it('dims what has played in fit mode, and nothing in the editor', () => {
    const { unmount } = setup({ fit: true })
    const played = screen.getByTestId('cue-detail-played')
    expect(played.style.left).toBe('0px')
    expect(played.style.width).toBe('50%')
    expect(played.style.opacity).toBe('0.45')
    expect(played.style.backgroundColor).toBe('var(--color-panel)')
    unmount()
    setup()
    expect(screen.queryByTestId('cue-detail-played')).toBeNull()
  })

  it('marks a beat at rest with a short notch at the top and the bottom only, so the wave between them stays clean', () => {
    setup({ bars: 8 })
    for (const beat of screen.getAllByTestId('cue-detail-beat')) {
      expect(beat.style.backgroundColor).toBe('')
      const notches = within(beat).getAllByTestId('cue-detail-notch')
      expect(notches).toHaveLength(2)
      for (const notch of notches) expect(notch.style.backgroundColor).toBe('var(--color-fg-dim)')
    }
  })

  it('leaves the beats out once they would be closer than 8 px, and keeps a bar line only every 4 bars once bars would be closer than 10 px, so a far zoom never turns the wave into a curtain', () => {
    setup({ bars: 64 })
    expect(screen.queryAllByTestId('cue-detail-beat')).toHaveLength(0)
    const bars = screen.getAllByTestId('cue-detail-bar').map((b) => Number(b.dataset.ms))
    expect(bars.length).toBeGreaterThan(10)
    for (const ms of bars) expect((ms / 2000) % 4).toBe(0)
  })

  it('draws the bar lines red across the wave at 0.9', () => {
    setup({ bars: 8 })
    for (const line of screen.getAllByTestId('cue-detail-bar')) {
      expect(line.style.backgroundColor).toBe('var(--color-danger)')
      expect(line.style.opacity).toBe('0.9')
    }
  })

  it('draws a faint tick on every beat between the bar lines when quantizing to the beat, so a cue on a beat sits on the grid', () => {
    setup({ quantize: 'beat', bars: 8 })
    const ticks = screen.getAllByTestId('cue-detail-beat')
    expect(ticks).toHaveLength(24)
    const bars = new Set(screen.getAllByTestId('cue-detail-bar').map((b) => b.style.left))
    for (const tick of ticks) {
      expect(bars.has(tick.style.left)).toBe(false)
      expect(within(tick).queryAllByTestId('cue-detail-cap')).toHaveLength(0)
    }
  })

  it('draws the beat notches over the wave when quantizing to the bar too, so the three beats between two red downbeats can still be counted against the kicks', () => {
    const { container } = setup({ bars: 8 })
    const ticks = screen.getAllByTestId('cue-detail-beat')
    expect(ticks).toHaveLength(24)
    const canvas = container.querySelector('canvas') as HTMLCanvasElement
    for (const tick of ticks) {
      expect(within(tick).getAllByTestId('cue-detail-notch')).toHaveLength(2)
      expect(canvas.compareDocumentPosition(tick) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('draws every bar downbeat where the grid itself says beat 1 and not counted from its first beat, and keeps the memory-cue red off the bars', () => {
    const probe = document.createElement('i')
    probe.style.color = MEMORY_CUE_COLOR
    const red = probe.style.color
    const shifted = Array.from({ length: 800 }, (_, i) => ({
      ms: i * 500,
      beat: ((i + 2) % 4) + 1,
    }))
    for (const compact of [false, true]) {
      const view = setup({ grid: shifted, playheadMs: bar(33), compact, quantize: 'beat' })
      const lines = screen.getAllByTestId('cue-detail-bar')
      expect(lines.length).toBeGreaterThan(10)
      const downbeats = shifted.filter((b) => b.beat === 1).map((b) => b.ms)
      for (const line of lines) {
        expect(downbeats).toContain(Number(line.dataset.ms))
        expect(line.style.opacity).toBe('0.9')
        expect(line.style.width).toBe('1px')
        expect(line.childElementCount).toBe(0)
      }
      expect(new Set(lines.map((l) => (Number(l.dataset.ms) / 500) % 4))).toEqual(new Set([2]))
      const tinted = [...view.container.querySelectorAll<HTMLElement>('*')].filter((el) =>
        [el.style.backgroundColor, el.style.borderTopColor, el.style.borderBottomColor].includes(
          red,
        ),
      )
      expect(tinted).toEqual([])
      view.unmount()
    }
  })

  it('draws the first beat of each bar in red, because the DJ reads where the 1 sits to know the grid is right', () => {
    for (const compact of [false, true]) {
      const view = setup({ playheadMs: bar(33), compact, quantize: 'beat' })
      const lines = screen.getAllByTestId('cue-detail-bar')
      expect(lines.length).toBeGreaterThan(10)
      for (const line of lines) {
        expect(line.dataset.first).toBe('true')
        expect(line.style.backgroundColor).toBe('var(--color-danger)')
      }
      view.unmount()
    }
  })

  it('puts a 1 px red line on whole pixels with no half-pixel shift, since a shifted one straddled two device pixels at half intensity', () => {
    setup({ playheadMs: bar(33), quantize: 'beat' })
    for (const line of screen.getAllByTestId('cue-detail-bar')) {
      expect(line.style.width).toBe('1px')
      expect(line.style.transform).toBe('')
    }
  })

  it('draws the red first beats over the wave and under the playhead, so they read as red and never hide a mark', () => {
    const view = setup({ playheadMs: bar(33), quantize: 'beat' })
    const canvas = view.container.querySelector('canvas') as HTMLElement
    const playhead = screen.getByTestId('cue-detail-playhead')
    const follows = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    for (const line of screen.getAllByTestId('cue-detail-bar')) {
      expect(follows(canvas, line)).toBe(true)
      expect(follows(line, playhead)).toBe(true)
    }
  })

  it('draws the line of a first kick whose attack the file cut off, at 0, because the grid can hold no beat before the track starts and the DJ sees a kick with no line', () => {
    const period = 402.7
    const cut = Array.from({ length: 64 }, (_, i) => ({
      ms: 397 + i * period,
      beat: ((i + 1) % 4) + 1,
    }))
    setup({ grid: cut, playheadMs: 0, quantize: 'beat' })
    const bars = screen.getAllByTestId('cue-detail-bar').map((b) => Number(b.dataset.ms))
    expect(bars).toContain(0)
    expect(bars).toContain(397 + 3 * period)
  })

  it('draws no line at 0 when the beat before the first one falls well before the track starts, so a line never sits where no kick sounds', () => {
    const period = 402.7
    const early = Array.from({ length: 64 }, (_, i) => ({
      ms: 300 + i * period,
      beat: ((i + 1) % 4) + 1,
    }))
    setup({ grid: early, playheadMs: 0, quantize: 'beat' })
    const bars = screen.getAllByTestId('cue-detail-bar').map((b) => Number(b.dataset.ms))
    expect(bars).not.toContain(0)
  })

  // A loop going round shows where it starts and ends: a 32-beat loop plays on for 15 s before
  // it first goes back, and with nothing drawn the press read as doing nothing.
  it("tints the loop going round in its deck's colour, over the wave and under the playhead", () => {
    const view = setup({ loop: { startMs: bar(32), endMs: bar(33), color: 'var(--color-accent)' } })
    const zone = screen.getByTestId('cue-detail-loop')
    expect(zone.style.left).toBe('50%')
    expect(zone.style.width).toBe('6.25%')
    expect(zone.style.getPropertyValue('--loop')).toBe('var(--color-accent)')
    const canvas = view.container.querySelector('canvas') as HTMLElement
    const follows = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(follows(canvas, zone)).toBe(true)
    expect(follows(zone, screen.getByTestId('cue-detail-playhead'))).toBe(true)
    view.rerender({ loop: undefined })
    expect(screen.queryByTestId('cue-detail-loop')).toBeNull()
  })

  it('shows fewer bars once zoomed in', () => {
    setup({ bars: 8 })
    expect(screen.getAllByTestId('cue-detail-bar')).toHaveLength(9)
  })

  it('draws the cues inside the window by the shared rule and leaves out the rest', () => {
    setup({
      cues: [
        { key: 'a', ms: bar(16), kind: 1, color: 42, pending: false },
        { key: 'b', ms: bar(36), kind: 2, color: 22, pending: false },
        { key: 'p', ms: bar(36), kind: 0, color: null, pending: false },
        { key: 'd', ms: bar(40), kind: 0, color: null, pending: true },
      ],
      selected: 'b',
    })
    expect(screen.queryByTestId('cue-detail-hot-A')).toBeNull()
    expect(screen.getByTestId('cue-detail-hot-B').style.left).toContain('75%')
    expect(screen.getByTestId('cue-detail-hot-B')).toHaveAttribute('data-selected', 'true')
    expect(screen.getByTestId(`cue-detail-call-${bar(36)}`).style.left).toContain('75%')
    expect(screen.getByTestId(`cue-detail-call-${bar(40)}`).style.left).toContain('100%')
  })

  it('keeps the cue marks in a lane above the zoomed wave so they never sit on the bars', () => {
    setup({
      cues: [
        { key: 'b', ms: bar(36), kind: 2, color: 22, pending: false },
        { key: 'p', ms: bar(36), kind: 0, color: null, pending: false },
      ],
    })
    const lane = WAVE_MARK_LANE_PX
    expect(
      Number.parseFloat(screen.getByTestId('cue-detail-hot-B').style.top) + HOT_MARK_PX.wave,
    ).toBeLessThan(lane)
    expect(
      Number.parseFloat(screen.getByTestId(`cue-detail-call-${bar(36)}`).style.top) + 7,
    ).toBeLessThanOrEqual(lane)
    const canvas = screen.getByTestId('cue-detail').querySelector('canvas') as HTMLCanvasElement
    expect(canvas.style.top).toBe(`${lane}px`)
    expect(lane).toBe(HOT_MARK_PX.wave + 1)
    const call = screen.getByTestId(`cue-detail-call-${bar(36)}`)
    const hot = screen.getByTestId('cue-detail-hot-B')
    expect(call.style.top).toBe(hot.style.top)
    expect(call.compareDocumentPosition(hot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('moves the playhead forward when the wave is dragged left, as the wave runs under it', () => {
    const { onScrub } = setup()
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 400 })
    fireEvent.mouseMove(window, { clientX: 300 })
    expect(onScrub).toHaveBeenLastCalledWith(bar(32) + 8000)
    fireEvent.mouseUp(window, { clientX: 300 })
    fireEvent.mouseMove(window, { clientX: 100 })
    expect(onScrub).toHaveBeenCalledTimes(1)
  })

  it('snaps the playhead to the nearest beat while the wave is dragged and on release, so it always rests on a beat', () => {
    const { onScrub } = setup()
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 400 })
    fireEvent.mouseMove(window, { clientX: 296 })
    expect(onScrub).toHaveBeenLastCalledWith(bar(32) + 8500)
    fireEvent.mouseMove(window, { clientX: 290 })
    fireEvent.mouseUp(window, { clientX: 290 })
    expect(onScrub.mock.calls.every(([ms]) => ms % 500 === 0)).toBe(true)
  })

  it('scrubs once per beat within one drag, so playing audio is not sent back to the same beat on every small move', () => {
    const { onScrub } = setup()
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 400 })
    fireEvent.mouseMove(window, { clientX: 300 })
    fireEvent.mouseMove(window, { clientX: 299.5 })
    fireEvent.mouseMove(window, { clientX: 300.4 })
    expect(onScrub.mock.calls).toEqual([[bar(32) + 8000]])
    fireEvent.mouseMove(window, { clientX: 290 })
    fireEvent.mouseUp(window, { clientX: 290 })
    expect(onScrub.mock.calls).toEqual([[bar(32) + 8000], [bar(32) + 9000]])
  })

  it('places on the quantized bar under a click, a hand shake included, and only scrubs with a real drag, never moving the playhead on a click', () => {
    const onPlace = vi.fn<(ms: number) => void>()
    const { onScrub } = setup({ onPlace })
    const stage = screen.getByTestId('cue-detail')
    fireEvent.mouseDown(stage, { button: 0, clientX: 310 })
    fireEvent.mouseMove(window, { clientX: 312 })
    fireEvent.mouseUp(window, { clientX: 312 })
    expect(onPlace).toHaveBeenCalledWith(bar(36))
    expect(onScrub).not.toHaveBeenCalled()
    fireEvent.mouseDown(stage, { button: 0, clientX: 400 })
    fireEvent.mouseMove(window, { clientX: 300 })
    fireEvent.mouseUp(window, { clientX: 300 })
    expect(onScrub).toHaveBeenLastCalledWith(bar(32) + 8000)
    expect(onPlace).toHaveBeenCalledTimes(1)
  })

  it('does nothing on a click without a flow to place, as in Manual', () => {
    const { onScrub } = setup()
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 310 })
    fireEvent.mouseUp(window, { clientX: 310 })
    expect(onScrub).not.toHaveBeenCalled()
  })

  it('never places on a press that starts on a mark, which belongs to its ✕ and its menu', () => {
    const onPlace = vi.fn<(ms: number) => void>()
    setup({ onPlace, cues: [{ key: 'b', ms: bar(36), kind: 2, color: 22, pending: false }] })
    fireEvent.mouseDown(screen.getByTestId('cue-detail-hot-B'), { button: 0, clientX: 300 })
    fireEvent.mouseUp(window, { clientX: 300 })
    expect(onPlace).not.toHaveBeenCalled()
  })

  it('hands the quantized bar under the pointer on, and forgets it when the pointer leaves or a press starts, so the flow follows the pointer only while hovering', () => {
    const onHover = vi.fn<(ms: number | null) => void>()
    setup({ onHover, onPlace: vi.fn<(ms: number) => void>() })
    const stage = screen.getByTestId('cue-detail')
    fireEvent.mouseMove(stage, { clientX: 310 })
    expect(onHover).toHaveBeenLastCalledWith(bar(36))
    fireEvent.mouseLeave(stage)
    expect(onHover).toHaveBeenLastCalledWith(null)
    fireEvent.mouseMove(stage, { clientX: 310 })
    fireEvent.mouseDown(stage, { button: 0, clientX: 310 })
    expect(onHover).toHaveBeenLastCalledWith(null)
    fireEvent.mouseUp(window, { clientX: 310 })
  })

  it('hands nothing on while hovering without a flow to place', () => {
    const onHover = vi.fn<(ms: number | null) => void>()
    setup({ onHover })
    fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: 310 })
    expect(onHover).not.toHaveBeenCalledWith(bar(36))
  })

  it('draws the flow as outlines and dims what it would take away', () => {
    setup({
      cues: [{ key: 'b', ms: bar(30), kind: 2, color: 22, pending: false }],
      ghost: {
        added: [
          { key: 'g', ms: bar(36), kind: 1, color: 42 },
          { key: 'gc', ms: bar(36), kind: 0, color: null },
        ],
        gone: ['b'],
      },
    })
    const ghost = screen.getByTestId('cue-detail-ghost-hot-A')
    expect(ghost).toHaveTextContent(/^[A-H]$/)
    expect(ghost.querySelector('[data-ghost-fill]')).toBeNull()
    expect(ghost).toHaveStyle({ borderStyle: 'solid', borderColor: hotCueColor(42) })
    expect(ghost.style.opacity).toBe('')
    expect(ghost.style.backgroundColor).not.toBe('')
    expect(screen.getByTestId(`cue-detail-ghost-call-${bar(36)}`).style.opacity).toBe('')
    expect(screen.getByTestId(`cue-detail-ghost-call-${bar(36)}`)).toHaveAttribute(
      'data-outline',
      'true',
    )
    expect(screen.getByTestId('cue-detail-hot-B')).toHaveAttribute('data-gone', 'true')
    expect(screen.getByTestId('cue-detail-hot-B')).toHaveStyle({ opacity: '0.3' })
  })

  it('hands a point’s CALL dragged on the zoomed wave over at the quantized bar, without scrubbing, and ignores a press that never moves', () => {
    const onMoveMark = vi.fn<(key: string, ms: number) => void>()
    const { onScrub } = setup({
      cues: [
        { key: 'p', ms: bar(36), kind: 0, color: null, pending: false },
        { key: 'q', ms: bar(28), kind: 0, color: null, pending: false },
      ],
      movable: ['p'],
      onMoveMark,
    })
    const call = screen.getByTestId(`cue-detail-call-${bar(36)}`)
    fireEvent.mouseDown(call, { button: 0, clientX: 300 })
    fireEvent.mouseMove(window, { clientX: 302 })
    fireEvent.mouseUp(window, { clientX: 302 })
    expect(onMoveMark).not.toHaveBeenCalled()
    fireEvent.mouseDown(call, { button: 0, clientX: 300 })
    fireEvent.mouseMove(window, { clientX: 352 })
    expect(screen.getByTestId('cue-detail-drag-ghost').style.left).toBe('87.5%')
    fireEvent.mouseUp(window, { clientX: 352 })
    expect(onMoveMark).toHaveBeenCalledWith('p', bar(38))
    expect(onScrub).not.toHaveBeenCalled()
    fireEvent.mouseDown(screen.getByTestId(`cue-detail-call-${bar(28)}`), {
      button: 0,
      clientX: 200,
    })
    fireEvent.mouseMove(window, { clientX: 100 })
    fireEvent.mouseUp(window, { clientX: 100 })
    expect(onMoveMark).toHaveBeenCalledTimes(1)
    expect(onScrub).toHaveBeenCalled()
  })

  it('drops a CALL where it was when Escape cancels the drag, without the Escape reaching anything else', () => {
    const onMoveMark = vi.fn<(key: string, ms: number) => void>()
    const onMarkDrag = vi.fn<(dragging: boolean) => void>()
    setup({
      cues: [{ key: 'p', ms: bar(36), kind: 0, color: null, pending: false }],
      movable: ['p'],
      onMoveMark,
      onMarkDrag,
    })
    const elsewhere = vi.fn()
    window.addEventListener('keydown', elsewhere)
    fireEvent.mouseDown(screen.getByTestId(`cue-detail-call-${bar(36)}`), {
      button: 0,
      clientX: 300,
    })
    fireEvent.mouseMove(window, { clientX: 352 })
    expect(screen.getByTestId('cue-detail-drag-ghost')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    window.removeEventListener('keydown', elsewhere)
    expect(screen.queryByTestId('cue-detail-drag-ghost')).toBeNull()
    expect(onMarkDrag).toHaveBeenLastCalledWith(false)
    fireEvent.mouseUp(window, { clientX: 352 })
    expect(onMoveMark).not.toHaveBeenCalled()
    expect(elsewhere).not.toHaveBeenCalled()
  })

  it('does not leave a CALL drag stuck when the window loses focus mid-drag', () => {
    const onMoveMark = vi.fn<(key: string, ms: number) => void>()
    const onMarkDrag = vi.fn<(dragging: boolean) => void>()
    setup({
      cues: [{ key: 'p', ms: bar(36), kind: 0, color: null, pending: false }],
      movable: ['p'],
      onMoveMark,
      onMarkDrag,
    })
    fireEvent.mouseDown(screen.getByTestId(`cue-detail-call-${bar(36)}`), {
      button: 0,
      clientX: 300,
    })
    fireEvent.mouseMove(window, { clientX: 352 })
    fireEvent.blur(window)
    expect(onMarkDrag).toHaveBeenLastCalledWith(false)
    expect(screen.queryByTestId('cue-detail-drag-ghost')).toBeNull()
    expect(onMoveMark).not.toHaveBeenCalled()
  })

  it('stops scrubbing the zoomed wave when the window loses focus mid-drag', () => {
    const { onScrub } = setup()
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 400 })
    fireEvent.mouseMove(window, { clientX: 300 })
    const calls = onScrub.mock.calls.length
    fireEvent.blur(window)
    fireEvent.mouseMove(window, { clientX: 200 })
    expect(onScrub.mock.calls.length).toBe(calls)
  })

  it('says when a CALL drag starts and ends, so the editor hides the flow meanwhile', () => {
    const onMarkDrag = vi.fn<(dragging: boolean) => void>()
    setup({
      cues: [{ key: 'p', ms: bar(36), kind: 0, color: null, pending: false }],
      movable: ['p'],
      onMoveMark: vi.fn(),
      onMarkDrag,
    })
    fireEvent.mouseDown(screen.getByTestId(`cue-detail-call-${bar(36)}`), {
      button: 0,
      clientX: 300,
    })
    expect(onMarkDrag).toHaveBeenLastCalledWith(true)
    fireEvent.mouseMove(window, { clientX: 340 })
    fireEvent.mouseUp(window, { clientX: 340 })
    expect(onMarkDrag).toHaveBeenLastCalledWith(false)
  })

  it('drops a dragged CALL by the window it was grabbed in, even if the zoom or the playhead change during the drag', () => {
    const onMoveMark = vi.fn<(key: string, ms: number) => void>()
    const { rerender } = setup({
      cues: [{ key: 'p', ms: bar(36), kind: 0, color: null, pending: false }],
      movable: ['p'],
      onMoveMark,
    })
    fireEvent.mouseDown(screen.getByTestId(`cue-detail-call-${bar(36)}`), {
      button: 0,
      clientX: 300,
    })
    rerender({
      cues: [{ key: 'p', ms: bar(36), kind: 0, color: null, pending: false }],
      movable: ['p'],
      onMoveMark,
      bars: 32,
      playheadMs: bar(33),
    })
    fireEvent.mouseMove(window, { clientX: 352 })
    fireEvent.mouseUp(window, { clientX: 352 })
    expect(onMoveMark).toHaveBeenCalledWith('p', bar(38))
  })

  it('draws two dropped cues at one position without a key clash', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    setup({
      ghost: {
        added: [],
        gone: [],
        rejected: [
          { ms: bar(28), place: 'hot', color: 22 },
          { ms: bar(28), place: 'call', color: null },
        ],
      },
    })
    expect(error.mock.calls.flat().join(' ')).not.toContain('same key')
    error.mockRestore()
  })

  it('lays out zoom out, reset and zoom in left to right, as the bar count grows that way', () => {
    const onZoom = vi.fn<(dir: 'in' | 'out') => void>()
    render(<CueZoom row bars={16} onZoom={onZoom} onReset={vi.fn<() => void>()} />)
    const ids = ['cue-zoom-out', 'cue-zoom-reset', 'cue-zoom-in']
    const buttons = ids.map((id) => screen.getByTestId(id))
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Zoom out',
      'Reset zoom',
      'Zoom in',
    ])
    expect(
      buttons[0].compareDocumentPosition(buttons[2]) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.getByTestId('cue-zoom-reset')).toBeDisabled()
    fireEvent.click(screen.getByTestId('cue-zoom-in'))
    fireEvent.click(screen.getByTestId('cue-zoom-out'))
    expect(onZoom.mock.calls).toEqual([['in'], ['out']])
  })

  it('draws the zoom reset as a magnifier, never a turning arrow, since Vicent read the arrow as undo', () => {
    render(<CueZoom row bars={8} onZoom={vi.fn()} onReset={vi.fn<() => void>()} />)
    const drawn = (icon: React.ReactElement) => render(icon).container.innerHTML
    const reset = screen.getByTestId('cue-zoom-reset').querySelector('svg')?.outerHTML
    expect(reset).toBe(drawn(<Search className="h-3.5 w-3.5" aria-hidden="true" />))
    expect(reset).not.toBe(drawn(<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />))
  })

  it('disables + and − at the ends of the zoom and offers reset away from the default, never hiding any', () => {
    const onReset = vi.fn<() => void>()
    const { rerender } = render(<CueZoom row bars={1} onZoom={vi.fn()} onReset={onReset} />)
    expect(screen.getByTestId('cue-zoom-in')).toBeDisabled()
    expect(screen.getByTestId('cue-zoom-out')).toBeEnabled()
    fireEvent.click(screen.getByTestId('cue-zoom-reset'))
    expect(onReset).toHaveBeenCalledTimes(1)
    rerender(<CueZoom row bars={64} onZoom={vi.fn()} onReset={onReset} />)
    expect(screen.getByTestId('cue-zoom-in')).toBeEnabled()
    expect(screen.getByTestId('cue-zoom-out')).toBeDisabled()
  })

  it('draws what the flow drops as faint dashed outlines in the cue colour, inside the window only and never clickable', () => {
    setup({
      ghost: {
        added: [],
        gone: [],
        rejected: [
          { ms: bar(28), place: 'both', color: 22 },
          { ms: bar(36), place: 'call', color: null },
          { ms: bar(4), place: 'hot', color: 42 },
        ],
      },
    })
    const hot = screen.getByTestId(`cue-detail-ghost-dropped-${bar(28)}`)
    expect(hot).toHaveStyle({ borderStyle: 'dashed', borderColor: hotCueColor(22), opacity: '0.3' })
    expect(screen.getByTestId(`cue-detail-ghost-dropped-${bar(36)}`)).toHaveStyle({
      borderColor: MEMORY_CUE_COLOR,
    })
    expect(screen.queryByTestId(`cue-detail-ghost-dropped-${bar(4)}`)).toBeNull()
  })

  it('paints one column per device pixel of the drawn strip however long the track, a peak and a body each', () => {
    const fillRect = vi.fn()
    const fake = { clearRect: vi.fn(), fillRect, setTransform: vi.fn(), fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
    const words = new Uint16Array(45000).fill((7 << 13) | (31 << 2))
    setup({ source: { words }, playheadMs: 150000 })
    const canvas = screen.getByTestId('cue-detail').querySelector('canvas') as HTMLCanvasElement
    expect(fillRect.mock.calls).toHaveLength(canvas.width * 2)
  })

  it('paints the short folded wave from the same detailed wave and with the same columns as full screen at the same zoom', () => {
    const counts: number[] = []
    for (const compact of [false, true]) {
      const fillRect = vi.fn()
      const fake = { clearRect: vi.fn(), fillRect, setTransform: vi.fn(), fillStyle: '' }
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
      const words = new Uint16Array(45000).fill((7 << 13) | (31 << 2))
      const view = setup({ source: { words }, playheadMs: 150000, compact })
      counts.push(fillRect.mock.calls.length)
      view.unmount()
    }
    expect(counts[0]).toBeGreaterThan(300)
    expect(counts[1]).toBe(counts[0])
  })

  it('paints the wave in Surco colours, a faint ink peak under an accent body like the home scenes, not in rekordbox colours', () => {
    const styles: string[] = []
    const fake = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      setTransform: vi.fn(),
      globalAlpha: 1,
      set fillStyle(v: string) {
        styles.push(v)
      },
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
    const tokens: Record<string, string> = {
      '--color-accent': '#7aa2f7',
      '--color-fg-faint': '#838bb2',
    }
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: (name: string) => tokens[name] ?? '',
    } as never)
    const words = new Uint16Array(45000).fill((7 << 13) | (31 << 2))
    setup({ source: { words }, playheadMs: 150000 })
    expect(styles).toEqual(['#838bb2', '#7aa2f7'])
  })

  // The strip is painted once and slid while the playhead moves, so its colours were read
  // only on new data or a resize: a theme switch left the wave in the old theme's colours.
  it('repaints the strip when the theme switches', async () => {
    const clearRect = vi.fn()
    const fake = { clearRect, fillRect: vi.fn(), setTransform: vi.fn(), fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
    const root = document.documentElement
    root.style.setProperty('--color-accent', '#7aa2f7')
    try {
      setup({ source: { words: new Uint16Array(45000).fill((7 << 13) | (31 << 2)) } })
      const painted = clearRect.mock.calls.length
      await act(async () => {
        root.style.setProperty('--color-accent', '#2959aa')
        root.setAttribute('data-theme', 'light')
      })
      expect(clearRect.mock.calls.length).toBeGreaterThan(painted)
    } finally {
      root.style.removeProperty('--color-accent')
      root.removeAttribute('data-theme')
    }
  })

  it('neither resizes nor repaints the canvas while only the playhead moves, it slides the strip it already drew, since repainting every frame made the playing wave flicker and cost frames', () => {
    const fake = { clearRect: vi.fn(), fillRect: vi.fn(), setTransform: vi.fn(), fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
    const watchers: (() => void)[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          watchers.push(callback)
        }
        observe() {}
        disconnect() {}
      },
    )
    const words = new Uint16Array(45000).fill((7 << 13) | (31 << 2))
    const { rerender } = setup({ source: { words }, playheadMs: 150000 })
    const canvas = screen.getByTestId('cue-detail').querySelector('canvas') as HTMLCanvasElement
    const sizes: number[] = []
    for (const side of ['width', 'height'] as const) {
      const own = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, side)
      Object.defineProperty(canvas, side, {
        configurable: true,
        get: () => own?.get?.call(canvas),
        set: (v: number) => {
          sizes.push(v)
          own?.set?.call(canvas, v)
        },
      })
    }
    const left = canvas.style.left
    for (const ms of [150500, 151000, 151500]) rerender({ source: { words }, playheadMs: ms })
    expect(sizes).toEqual([])
    expect(watchers).toHaveLength(1)
    expect(fake.clearRect).toHaveBeenCalledTimes(1)
    expect(canvas.style.left).not.toBe(left)
    rerender({ source: { words }, playheadMs: 150000 + bar(20) })
    expect(fake.clearRect).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })

  const barLefts = () =>
    new Map(
      screen
        .getAllByTestId('cue-detail-bar')
        .map((b) => [b.dataset.ms, Number.parseFloat(b.style.left)] as const),
    )
  const shiftOfEachBar = (from: Map<string | undefined, number>): number[] =>
    [...barLefts()].flatMap(([ms, left]) => {
      const was = from.get(ms)
      return was === undefined ? [] : [was - left]
    })

  it('moves the playing wave and its lines together by whole pixels, since lines that each round on their own wobble against the wave and a wave drawn between two pixels pulses soft and sharp', () => {
    const { rerender } = setup({ playing: true, playheadMs: bar(32) })
    const still = barLefts()
    rerender({ playing: true, playheadMs: bar(32) + 20 })
    expect(barLefts()).toEqual(still)
    rerender({ playing: true, playheadMs: bar(32) + 100 })
    const shifts = shiftOfEachBar(still)
    expect(shifts.length).toBeGreaterThan(10)
    for (const shift of shifts) expect(shift).toBeCloseTo(100 / 400, 6)
    expect(screen.getByTestId('cue-detail').querySelector('[style*="translate3d"]')).toBeNull()
  })

  it('steps the playing wave by device pixels on a Retina screen, the finest step that screen can draw', () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const { rerender } = setup({ playing: true, playheadMs: bar(32) })
    const still = barLefts()
    rerender({ playing: true, playheadMs: bar(32) + 10 })
    expect(barLefts()).toEqual(still)
    rerender({ playing: true, playheadMs: bar(32) + 40 })
    const shifts = shiftOfEachBar(still)
    expect(shifts.length).toBeGreaterThan(10)
    for (const shift of shifts) expect(shift).toBeCloseTo(50 / 400, 6)
    vi.unstubAllGlobals()
  })

  it('keeps the wave the same width from one beat to the next on a grid stored in whole milliseconds, since a window sized by the beat under the playhead stretched and shrank the wave twice a second', () => {
    const fake = { clearRect: vi.fn(), fillRect: vi.fn(), setTransform: vi.fn(), fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
    let at = 0
    const uneven = Array.from({ length: 800 }, (_, i) => {
      const beat = { ms: at, beat: (i % 4) + 1 }
      at += i % 2 === 0 ? 433 : 434
      return beat
    })
    const words = new Uint16Array(60000).fill((7 << 13) | (31 << 2))
    const { rerender } = setup({ grid: uneven, source: { words }, playheadMs: uneven[200].ms })
    const canvas = screen.getByTestId('cue-detail').querySelector('canvas') as HTMLCanvasElement
    const gap = () => {
      const [a, b] = screen.getAllByTestId('cue-detail-bar').slice(4, 6)
      return (Number.parseFloat(b.style.left) - Number.parseFloat(a.style.left)).toFixed(6)
    }
    const width = canvas.style.width
    const spacing = gap()
    for (const beat of [201, 202, 203, 204, 205]) {
      rerender({ grid: uneven, source: { words }, playheadMs: uneven[beat].ms })
      expect(canvas.style.width).toBe(width)
      expect(gap()).toBe(spacing)
    }
    expect(fake.clearRect).toHaveBeenCalledTimes(1)
  })

  it('draws a paused wave exactly where the playhead is, so a scrub lands on the beat it was dropped on', () => {
    const { rerender } = setup({ playheadMs: bar(32) })
    const first = screen.getAllByTestId('cue-detail-bar')[0].style.left
    rerender({ playheadMs: bar(32) + 20 })
    expect(screen.getAllByTestId('cue-detail-bar')[0].style.left).not.toBe(first)
  })

  // The playing preview moves the playhead every frame. Measuring the stage and the canvas
  // forces the browser to lay the page out, so the size comes from the resize watcher and a
  // moving playhead only slides the strip it has.
  it('measures neither the stage nor the canvas while only the playhead moves', () => {
    const fake = { clearRect: vi.fn(), fillRect: vi.fn(), setTransform: vi.fn(), fillStyle: '' }
    const context = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(fake as never)
    const words = new Uint16Array(45000).fill((7 << 13) | (31 << 2))
    const { rerender } = setup({ source: { words }, playheadMs: 150000 })
    const canvas = screen.getByTestId('cue-detail').querySelector('canvas') as HTMLCanvasElement
    const measured = vi.mocked(Element.prototype.getBoundingClientRect)
    const measures = measured.mock.calls.length
    const contexts = context.mock.calls.length
    const left = canvas.style.left
    for (const ms of [150500, 151000, 151500]) rerender({ source: { words }, playheadMs: ms })
    expect(canvas.style.left).not.toBe(left)
    expect(measured.mock.calls.length - measures).toBe(0)
    expect(context.mock.calls.length - contexts).toBe(0)
  })

  it('paints one column per device pixel on a Retina screen, so a zoomed wave never stretches one entry into blocks', () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const fillRect = vi.fn()
    const setTransform = vi.fn()
    const fake = { clearRect: vi.fn(), fillRect, setTransform, fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
    const words = new Uint16Array(45000).fill((7 << 13) | (31 << 2))
    setup({ source: { words }, playheadMs: 150000 })
    const canvas = screen.getByTestId('cue-detail').querySelector('canvas') as HTMLCanvasElement
    expect(canvas.width).toBe(400 * 3 * 2)
    expect(canvas.height).toBe(320)
    expect(canvas.style.width).toBe('300%')
    const xs = fillRect.mock.calls.map(([x]) => x)
    expect(new Set(xs).size).toBe(canvas.width)
    expect(fillRect.mock.calls.every(([, , w]) => w === 1)).toBe(true)
    vi.unstubAllGlobals()
  })

  const STAGE_BOX = [{ contentRect: { width: 400, height: 160 } }]
  function watchResize(): { notify: (entries?: unknown) => void } {
    const watch = { notify: (_entries: unknown = STAGE_BOX): void => {} }
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: (entries: unknown) => void) {
          watch.notify = (entries = STAGE_BOX) => cb(entries)
        }
        observe() {}
        disconnect() {}
      },
    )
    return watch
  }

  it('sizes the wave from the room the layout gives it, not from how big it looks mid-animation, since a section that scales in as it maximizes left the wave drawn small and stretched for good', () => {
    const watch = watchResize()
    const fake = { clearRect: vi.fn(), fillRect: vi.fn(), setTransform: vi.fn(), fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
    setup()
    const canvas = screen.getByTestId('cue-detail').querySelector('canvas') as HTMLCanvasElement
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue({
      left: 0,
      top: 0,
      width: 123,
      height: 49,
      right: 123,
      bottom: 49,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    act(() => watch.notify([{ contentRect: { width: 1400, height: 360 } }]))
    expect(canvas.width).toBe(1400 * 3)
    expect(canvas.height).toBe(360 - WAVE_MARK_LANE_PX)
    vi.unstubAllGlobals()
  })

  it('redraws when the wave is resized', () => {
    const watch = watchResize()
    const notify = () => watch.notify()
    const clearRect = vi.fn()
    const fake = { clearRect, fillRect: vi.fn(), setTransform: vi.fn(), fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
    setup()
    const drawn = clearRect.mock.calls.length
    act(() => notify())
    expect(clearRect.mock.calls.length).toBeGreaterThan(drawn)
    vi.unstubAllGlobals()
  })

  it('draws an unsaved cue filled exactly like a saved one, since only the header says what is unsaved', () => {
    setup({
      cues: [
        { key: 'b', ms: bar(36), kind: 2, color: 22, pending: true },
        { key: 'a', ms: bar(34), kind: 1, color: 22, pending: false },
        { key: 'd', ms: bar(40), kind: 0, color: null, pending: true },
        { key: 'e', ms: bar(34), kind: 0, color: null, pending: false },
      ],
    })
    const unsaved = screen.getByTestId('cue-detail-hot-B')
    const saved = screen.getByTestId('cue-detail-hot-A')
    expect(unsaved.style.backgroundColor).toBe(saved.style.backgroundColor)
    expect(unsaved.style.borderColor).toBe('')
    const unsavedCall = screen.getByTestId(`cue-detail-call-${bar(40)}`)
    const savedCall = screen.getByTestId(`cue-detail-call-${bar(34)}`)
    expect(unsavedCall.style.borderTopColor).not.toBe('')
    expect(unsavedCall.style.borderTopColor).toBe(savedCall.style.borderTopColor)
  })

  it('draws no preview over a cue already in place, neither a see-through twin nor a dashed outline', () => {
    setup({
      cues: [
        { key: 'a', ms: bar(34), kind: 1, color: 22, pending: true },
        { key: 'c', ms: bar(34), kind: 0, color: null, pending: true },
      ],
      ghost: {
        added: [
          { key: 'g1', ms: bar(34), kind: 1, color: 22 },
          { key: 'g2', ms: bar(34), kind: 0, color: null },
          { key: 'g3', ms: bar(36), kind: 2, color: 42 },
        ],
        gone: [],
        rejected: [{ ms: bar(34), place: 'both', color: 22 }],
      },
    })
    expect(screen.queryByTestId(`cue-detail-ghost-call-${bar(34)}`)).toBeNull()
    expect(screen.queryByTestId(`cue-detail-ghost-dropped-${bar(34)}`)).toBeNull()
    expect(screen.queryAllByTestId(/^cue-detail-ghost-hot-/).map((el) => el.style.left)).toEqual([
      screen.getByTestId('cue-detail-ghost-hot-B').style.left,
    ])
  })

  it('puts no buttons over the wave itself, the zoom buttons sit beside it', () => {
    setup()
    expect(within(screen.getByTestId('cue-detail')).queryAllByRole('button')).toHaveLength(0)
  })

  it('zooms with a pinch or ⌘ and the wheel, one step per swipe, and leaves a plain wheel alone', () => {
    const { onZoom } = setup()
    const stage = screen.getByTestId('cue-detail')
    expect(fireEvent.wheel(stage, { deltaY: -60, ctrlKey: true })).toBe(false)
    expect(onZoom.mock.calls).toEqual([['in']])
    fireEvent.wheel(stage, { deltaY: 25, metaKey: true })
    expect(onZoom).toHaveBeenCalledTimes(1)
    fireEvent.wheel(stage, { deltaY: 25, metaKey: true })
    expect(onZoom.mock.calls).toEqual([['in'], ['out']])
    expect(fireEvent.wheel(stage, { deltaY: -200 })).toBe(true)
    expect(onZoom).toHaveBeenCalledTimes(2)
  })

  const following = (over: Partial<React.ComponentProps<typeof CueWaveDetail>> = {}) => {
    const view = setup(over)
    view.onScrub.mockImplementation((ms) => view.rerender({ ...over, playheadMs: ms }))
    return { ...view, stage: screen.getByTestId('cue-detail') }
  }

  it('moves through the track with a sideways two-finger swipe, as far as the wave travelled under the fingers, landing on a beat', () => {
    const { onScrub, stage } = following()
    expect(fireEvent.wheel(stage, { deltaX: 100, deltaY: 3 })).toBe(false)
    expect(onScrub.mock.calls).toEqual([[bar(36)]])
    fireEvent.wheel(stage, { deltaX: -50 })
    expect(onScrub.mock.calls).toEqual([[bar(36)], [bar(34)]])
  })

  it('adds up the small steps of a slow swipe, so a gentle swipe still reaches the next beat', () => {
    const { onScrub } = setup()
    const stage = screen.getByTestId('cue-detail')
    for (let i = 0; i < 3; i++) fireEvent.wheel(stage, { deltaX: 2 })
    expect(onScrub.mock.calls).toEqual([[bar(32) + 500]])
  })

  it('starts a new swipe from wherever the playhead is once the last one has settled', () => {
    vi.useFakeTimers()
    try {
      const { onScrub, rerender } = setup()
      const stage = screen.getByTestId('cue-detail')
      fireEvent.wheel(stage, { deltaX: 25 })
      expect(onScrub.mock.calls).toEqual([[bar(33)]])
      vi.advanceTimersByTime(1000)
      rerender({ playheadMs: bar(40) })
      fireEvent.wheel(stage, { deltaX: 25 })
      expect(onScrub.mock.calls).toEqual([[bar(33)], [bar(41)]])
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops the playhead when the fingers lift, ignoring the momentum the trackpad keeps sending, since the DJ swipes to land on a beat', () => {
    const { onScrub, stage } = following({ bars: 64 })
    for (const deltaX of [6, 6, 6]) fireEvent.wheel(stage, { deltaX })
    const lifted = onScrub.mock.calls.length
    expect(lifted).toBeGreaterThan(0)
    for (const deltaX of [5.4, 4.8, 4.3, 3.8, 3.4, 3, 2.7, 2.4, 2.1, 1.9, 1.7])
      expect(fireEvent.wheel(stage, { deltaX })).toBe(false)
    expect(onScrub.mock.calls.length - lifted).toBeLessThanOrEqual(4)
    const coasted = onScrub.mock.calls.length
    for (const deltaX of [1.5, 1.3, 1.1]) fireEvent.wheel(stage, { deltaX })
    expect(onScrub.mock.calls.length).toBe(coasted)
  })

  it('follows the fingers again when they push during the momentum', () => {
    const { onScrub, stage } = following({ bars: 64 })
    for (const deltaX of [6, 5.4, 4.8, 4.3, 3.8, 3.4, 3]) fireEvent.wheel(stage, { deltaX })
    const coasting = onScrub.mock.calls.length
    for (const deltaX of [8, 8, 8]) fireEvent.wheel(stage, { deltaX })
    expect(onScrub.mock.calls.length).toBeGreaterThan(coasting)
  })

  it('turns straight round at the end of the track, without a stretch of swipe back that moves nothing', () => {
    const { onScrub, stage } = following({ playheadMs: 399000 })
    fireEvent.wheel(stage, { deltaX: 300 })
    expect(onScrub).toHaveBeenLastCalledWith(399500)
    fireEvent.wheel(stage, { deltaX: -25 })
    expect(onScrub).toHaveBeenLastCalledWith(397500)
  })

  it('never moves the playhead against the swipe, even from between two beats', () => {
    const { onScrub, stage } = following({ playheadMs: bar(32) + 100 })
    fireEvent.wheel(stage, { deltaX: 1 })
    expect(onScrub).not.toHaveBeenCalled()
    fireEvent.wheel(stage, { deltaX: 3 })
    expect(onScrub.mock.calls).toEqual([[bar(32) + 500]])
  })

  it('swipes on from where playback has taken the playhead, so a swipe while playing never jumps back', () => {
    const { onScrub, rerender, stage } = following({ playing: true })
    fireEvent.wheel(stage, { deltaX: 25 })
    expect(onScrub).toHaveBeenLastCalledWith(bar(33))
    rerender({ playing: true, playheadMs: bar(33) + 300 })
    fireEvent.wheel(stage, { deltaX: 25 })
    expect(onScrub).toHaveBeenLastCalledWith(bar(34) + 500)
  })

  it('keeps a slightly diagonal swipe on the wave, so the editor does not scroll under it', () => {
    const { onScrub, stage } = following()
    fireEvent.wheel(stage, { deltaX: 25 })
    expect(fireEvent.wheel(stage, { deltaX: 2, deltaY: 20 })).toBe(false)
    expect(onScrub).toHaveBeenCalledTimes(1)
  })

  it('leaves the playhead alone while the wave is being scrubbed by hand, whose pointer counts from where it started', () => {
    const { onScrub, stage } = following()
    fireEvent.mouseDown(stage, { button: 0, clientX: 200 })
    fireEvent.wheel(stage, { deltaX: 100 })
    expect(onScrub).not.toHaveBeenCalled()
  })

  it('drops the ghost cue when a swipe slides the wave from under a still pointer, so a click never lands away from it', () => {
    const onHover = vi.fn<(ms: number | null) => void>()
    const { stage } = following({ onPlace: vi.fn(), onHover })
    fireEvent.mouseMove(stage, { clientX: 200 })
    expect(onHover).toHaveBeenLastCalledWith(bar(32))
    fireEvent.wheel(stage, { deltaX: 100 })
    expect(onHover).toHaveBeenLastCalledWith(null)
  })

  it('grows the zoomed wave into the free height of the full editor up to 360px, since rekordbox gives the wave only 32 levels and taller shows them as steps, and shrinks to 160px in a short window rather than run under the deck', () => {
    setup()
    const stage = screen.getByTestId('cue-detail')
    expect(stage.style.flexGrow).toBe('1')
    expect(stage.style.minHeight).toBe('160px')
    expect(stage.style.height).toBe('')
    const box = stage.parentElement?.parentElement as HTMLElement
    expect(box.style.maxHeight).toBe('360px')
  })

  it('keeps the folded zoomed wave its short fixed height, since the folded section shares the editor with the rest', () => {
    setup({ compact: true })
    const stage = screen.getByTestId('cue-detail')
    expect(stage.style.height).toBe('96px')
    expect(stage.style.flexGrow).not.toBe('1')
  })

  it('leaves headroom above and below the loudest column, so a loud track never touches the edges', () => {
    const fillRect = vi.fn<(x: number, y: number, w: number, h: number) => void>()
    const fake = { clearRect: vi.fn(), fillRect, setTransform: vi.fn(), fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
    const words = new Uint16Array(45000).fill((7 << 13) | (31 << 2))
    setup({ source: { words }, playheadMs: 150000 })
    expect(fillRect.mock.calls.length).toBeGreaterThan(0)
    for (const [, y, , h] of fillRect.mock.calls) {
      expect(y).toBeGreaterThanOrEqual(16)
      expect(y + h).toBeLessThanOrEqual(144)
    }
  })

  it('sizes the canvas to the stage it measures, so a resized stage never draws stretched', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 300,
      right: 400,
      bottom: 300,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    const fake = { clearRect: vi.fn(), fillRect: vi.fn(), setTransform: vi.fn(), fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
    setup()
    const canvas = screen.getByTestId('cue-detail').querySelector('canvas') as HTMLCanvasElement
    expect(canvas.height).toBe(300)
  })

  it('shows a crosshair over the wave when a click places the flow, and a hand when a press can only scrub', () => {
    const { rerender } = setup()
    expect(screen.getByTestId('cue-detail').style.cursor).toBe('grab')
    rerender({ onPlace: vi.fn<(ms: number) => void>() })
    expect(screen.getByTestId('cue-detail').style.cursor).toBe('crosshair')
  })
  it('draws the marks in front of the playhead, which starts below the marks lane', () => {
    setup({
      cues: [
        { key: 'b', ms: bar(32), kind: 2, color: 22, pending: false },
        { key: 'p', ms: bar(32), kind: 0, color: null, pending: false },
      ],
    })
    const playhead = screen.getByTestId('cue-detail-playhead')
    expect(playhead.style.top).toBe(`${WAVE_MARK_LANE_PX}px`)
    for (const id of ['cue-detail-hot-B', `cue-detail-call-${bar(32)}`]) {
      const mark = screen.getByTestId(id)
      expect(playhead.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('reports a right-click on a mark and does not scrub', () => {
    const onMarkMenu = vi.fn()
    const { onScrub } = setup({
      cues: [{ key: 'b', ms: bar(32), kind: 2, color: 22, pending: false }],
      onMarkMenu,
    })
    const mark = screen.getByTestId('cue-detail-hot-B')
    fireEvent.mouseDown(mark, { button: 2, clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 200 })
    fireEvent.contextMenu(mark, { clientX: 30, clientY: 4 })
    expect(onMarkMenu).toHaveBeenCalledWith({ key: 'b', clientX: 30, clientY: 4 })
    expect(onScrub).not.toHaveBeenCalled()
  })
  it('shows no ✕ on a hovered mark, since deleting lives in its right-click menu and a ✕ covered the wave', () => {
    setup({ cues: [{ key: 'b', ms: bar(32), kind: 2, color: 22, pending: false }] })
    fireEvent.mouseEnter(screen.getByTestId('cue-detail-hot-B'))
    expect(screen.queryByTestId('cue-detail-delete')).toBeNull()
  })
})

describe('CueWaveDetail grid drag', () => {
  const MS_PER_PX = 80

  function gridSetup(
    armed = false,
    over: Partial<React.ComponentProps<typeof CueWaveDetail>> = {},
    kickNear?: (ms: number) => number | null,
  ) {
    const onMove = vi.fn<(lineMs: number, deltaMs: number) => void>()
    const onEnd = vi.fn<(cancelled: boolean) => void>()
    const view = setup({ gridDrag: { armed, onMove, onEnd, kickNear }, ...over })
    return { ...view, onMove, onEnd, stage: screen.getByTestId('cue-detail') }
  }

  it('⌥ drag moves the grid by what the mouse moved, so the line stays under the pointer', () => {
    const { onMove, onScrub, stage } = gridSetup()
    fireEvent.mouseDown(stage, { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseMove(window, { clientX: 110 })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 10 * MS_PER_PX)
    expect(onScrub).not.toHaveBeenCalled()
  })

  it('moves the grid with a plain drag while the mode is armed', () => {
    const { onMove, onScrub, stage } = gridSetup(true)
    fireEvent.mouseDown(stage, { button: 0, clientX: 150 })
    fireEvent.mouseMove(window, { clientX: 140 })
    expect(onMove).toHaveBeenLastCalledWith(bar(32) - 4000, -10 * MS_PER_PX)
    expect(onScrub).not.toHaveBeenCalled()
  })

  // The lines sit on the beats, which is where a click places a CALL: a grid taken by
  // proximity turned the cursor into the grid's and a small shake into a grid move (02/12).
  it('leaves the grid alone near a line without ⌥ or the mode, so a plain drag scrubs', () => {
    const view = gridSetup(false, { bars: 4 })
    fireEvent.mouseDown(view.stage, { button: 0, clientX: 204 })
    fireEvent.mouseMove(window, { clientX: 214 })
    expect(view.onMove).not.toHaveBeenCalled()
    expect(view.onScrub).toHaveBeenCalled()
  })

  it('shows the crosshair of placing a cue over a line, not the grid cursor', () => {
    const view = gridSetup(false, { bars: 4, onPlace: vi.fn() })
    fireEvent.mouseMove(view.stage, { clientX: 204 })
    expect(view.stage.style.cursor).toBe('crosshair')
  })

  it('still grabs anywhere with ⌥ however crowded the lines are', () => {
    const view = gridSetup(false, { bars: 16 })
    fireEvent.mouseDown(view.stage, { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseMove(window, { clientX: 110 })
    expect(view.onMove).toHaveBeenCalled()
  })

  it('places the cue on a click that does not move near a line', () => {
    const onPlace = vi.fn()
    const { onMove, stage } = gridSetup(false, { onPlace })
    fireEvent.mouseDown(stage, { button: 0, clientX: 203 })
    fireEvent.mouseUp(window)
    expect(onMove).not.toHaveBeenCalled()
    expect(onPlace).toHaveBeenCalledTimes(1)
  })

  it('places the cue on a click near a line that shakes a few pixels, moving no grid', () => {
    const onPlace = vi.fn()
    const { onMove, stage } = gridSetup(false, { onPlace, bars: 4 })
    fireEvent.mouseDown(stage, { button: 0, clientX: 204 })
    fireEvent.mouseMove(window, { clientX: 206 })
    fireEvent.mouseUp(window)
    expect(onMove).not.toHaveBeenCalled()
    expect(onPlace).toHaveBeenCalledTimes(1)
  })

  it('still moves the grid with ⌥ while placing a cue', () => {
    const { onMove, stage } = gridSetup(false, { onPlace: vi.fn() })
    fireEvent.mouseDown(stage, { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseMove(window, { clientX: 120 })
    expect(onMove).toHaveBeenCalled()
  })

  it('changes nothing on a click on a line that does not move', () => {
    const { onMove, onEnd, stage } = gridSetup()
    fireEvent.mouseDown(stage, { button: 0, clientX: 204 })
    fireEvent.mouseMove(window, { clientX: 206 })
    fireEvent.mouseUp(window)
    expect(onMove).not.toHaveBeenCalled()
    expect(onEnd).not.toHaveBeenCalled()
  })

  it('ends the drag normally on release and on losing the window', () => {
    const released = gridSetup(true)
    fireEvent.mouseDown(released.stage, { button: 0, clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 120 })
    fireEvent.mouseUp(window)
    expect(released.onEnd).toHaveBeenCalledWith(false)
    released.unmount()

    const blurred = gridSetup(true)
    fireEvent.mouseDown(blurred.stage, { button: 0, clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 120 })
    fireEvent.blur(window)
    expect(blurred.onEnd).toHaveBeenCalledWith(false)
    fireEvent.mouseMove(window, { clientX: 140 })
    expect(blurred.onMove).toHaveBeenCalledTimes(1)
  })

  it('cancels the drag on Escape without letting the key reach anyone else', () => {
    const { onEnd, stage } = gridSetup(true)
    const elsewhere = vi.fn()
    document.addEventListener('keydown', elsewhere, true)
    fireEvent.mouseDown(stage, { button: 0, clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 120 })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    document.removeEventListener('keydown', elsewhere, true)
    expect(onEnd).toHaveBeenCalledWith(true)
    expect(elsewhere).not.toHaveBeenCalled()
  })

  it('leaves an Escape pressed before the grid moved to everyone else, since nothing is being dragged yet', () => {
    const { onEnd, stage } = gridSetup(true)
    const elsewhere = vi.fn()
    document.addEventListener('keydown', elsewhere, true)
    fireEvent.mouseDown(stage, { button: 0, clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 101 })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    document.removeEventListener('keydown', elsewhere, true)
    expect(elsewhere).toHaveBeenCalled()
    expect(onEnd).not.toHaveBeenCalled()
  })

  it('ends the drag once when the wave goes away mid-drag, so the grid is never left half dragged', () => {
    const { onEnd, stage, unmount } = gridSetup(true)
    fireEvent.mouseDown(stage, { button: 0, clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 120 })
    unmount()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd).toHaveBeenCalledWith(false)
  })

  it('ends the drag once on release, not again when its listeners are removed', () => {
    const { onEnd, stage, unmount } = gridSetup(true)
    fireEvent.mouseDown(stage, { button: 0, clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 120 })
    fireEvent.mouseUp(window)
    unmount()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('does not zoom with the wheel while a line is in hand, so the line keeps following the pointer', () => {
    const { onZoom, onMove, stage } = gridSetup()
    fireEvent.mouseDown(stage, { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseMove(window, { clientX: 110 })
    expect(fireEvent.wheel(stage, { deltaY: -60, ctrlKey: true })).toBe(false)
    expect(onZoom).not.toHaveBeenCalled()
    fireEvent.mouseMove(window, { clientX: 120 })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 20 * MS_PER_PX)
    fireEvent.mouseUp(window)
    fireEvent.wheel(stage, { deltaY: -60, ctrlKey: true })
    expect(onZoom).toHaveBeenCalledTimes(1)
  })

  it('ends the drag when the grid stops being editable mid-drag', () => {
    const { rerender, onMove, stage } = gridSetup(true)
    fireEvent.mouseDown(stage, { button: 0, clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 120 })
    rerender({ gridDrag: undefined })
    fireEvent.mouseMove(window, { clientX: 140 })
    expect(onMove).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('cue-detail-grid-delta')).toBeNull()
  })

  it('places no cue on a click while the mode is armed, since the wave belongs to the grid, and moves the grid when dragged', () => {
    const onPlace = vi.fn()
    const { onMove, stage } = gridSetup(true, { onPlace })
    fireEvent.mouseDown(stage, { button: 0, clientX: 100 })
    fireEvent.mouseUp(window)
    expect(onPlace).not.toHaveBeenCalled()
    expect(onMove).not.toHaveBeenCalled()
    fireEvent.mouseDown(stage, { button: 0, clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 130 })
    fireEvent.mouseUp(window)
    expect(onPlace).not.toHaveBeenCalled()
    expect(onMove).toHaveBeenCalled()
  })

  it('places no cue on a ⌥ click either', () => {
    const onPlace = vi.fn()
    const { onMove, stage } = gridSetup(false, { onPlace })
    fireEvent.mouseDown(stage, { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseUp(window)
    expect(onPlace).not.toHaveBeenCalled()
    expect(onMove).not.toHaveBeenCalled()
  })

  it('draws no cue ghost at the pointer while a click there could not place one', () => {
    const placesAt = (onHover: ReturnType<typeof vi.fn>) =>
      onHover.mock.calls.filter(([ms]) => typeof ms === 'number')
    const armed = vi.fn<(ms: number | null) => void>()
    const one = gridSetup(true, { onPlace: vi.fn(), onHover: armed })
    fireEvent.mouseMove(one.stage, { clientX: 310 })
    expect(placesAt(armed)).toEqual([])
    expect(armed).toHaveBeenLastCalledWith(null)
    one.unmount()

    const option = vi.fn<(ms: number | null) => void>()
    const two = gridSetup(false, { onPlace: vi.fn(), onHover: option })
    fireEvent.mouseMove(two.stage, { clientX: 310, altKey: true })
    expect(placesAt(option)).toEqual([])
    two.unmount()

    const grabbing = vi.fn<(ms: number | null) => void>()
    const three = gridSetup(false, { onPlace: vi.fn(), onHover: grabbing })
    fireEvent.mouseDown(three.stage, { button: 0, clientX: 204 })
    fireEvent.mouseMove(window, { clientX: 214 })
    fireEvent.mouseMove(three.stage, { clientX: 214 })
    expect(placesAt(grabbing)).toEqual([])
    fireEvent.mouseUp(window)
  })

  it('shows how far the grid has moved, with its sign, beside the pointer and out of the layout', () => {
    const { stage } = gridSetup(true)
    expect(screen.queryByTestId('cue-detail-grid-delta')).toBeNull()
    fireEvent.mouseDown(stage, { button: 0, clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 110, clientY: 40 })
    const label = screen.getByTestId('cue-detail-grid-delta')
    expect(label).toHaveTextContent('+800 ms')
    expect(label.style.position).toBe('absolute')
    expect(label.style.pointerEvents).toBe('none')
    expect(label.style.left).toBe('124px')
    expect(label.style.top).toBe('12px')
    fireEvent.mouseMove(window, { clientX: 90, clientY: 40 })
    expect(label).toHaveTextContent('−800 ms')
    fireEvent.mouseUp(window)
    expect(screen.queryByTestId('cue-detail-grid-delta')).toBeNull()
  })

  it('the grabbed line sticks to a kick within 7 px, and the label and the pulse lines say so', () => {
    const kick = bar(28) + 12 * MS_PER_PX
    const { onMove, stage } = gridSetup(false, { quantize: 'beat' }, () => kick)
    fireEvent.mouseDown(stage, { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseMove(window, { clientX: 110, clientY: 40 })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 12 * MS_PER_PX)
    const label = screen.getByTestId('cue-detail-grid-delta')
    expect(label).toHaveAttribute('data-snapped', 'true')
    expect(label).toHaveTextContent('+960 ms')
    for (const beat of screen.getAllByTestId('cue-detail-beat'))
      expect(beat).toHaveAttribute('data-snapped', 'true')
    for (const first of screen.getAllByTestId('cue-detail-bar'))
      expect(first.style.backgroundColor).toBe('var(--color-danger)')
  })

  it('moves freely when the kick is farther than 7 px, and lets go again once the line leaves it', () => {
    const kick = bar(28) + 20 * MS_PER_PX
    const { onMove, stage } = gridSetup(false, {}, () => kick)
    fireEvent.mouseDown(stage, { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseMove(window, { clientX: 110, clientY: 40 })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 10 * MS_PER_PX)
    expect(screen.getByTestId('cue-detail-grid-delta')).not.toHaveAttribute('data-snapped')
    fireEvent.mouseMove(window, { clientX: 115, clientY: 40 })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 20 * MS_PER_PX)
    expect(screen.getByTestId('cue-detail-grid-delta')).toHaveAttribute('data-snapped', 'true')
    fireEvent.mouseMove(window, { clientX: 130, clientY: 40 })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 30 * MS_PER_PX)
    expect(screen.getByTestId('cue-detail-grid-delta')).not.toHaveAttribute('data-snapped')
  })

  it('has no magnet without a way to find the kick', () => {
    const { onMove, stage } = gridSetup()
    fireEvent.mouseDown(stage, { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseMove(window, { clientX: 110, clientY: 40 })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 10 * MS_PER_PX)
    expect(screen.getByTestId('cue-detail-grid-delta')).not.toHaveAttribute('data-snapped')
  })

  it('⇧ lets go of the magnet and moves four times finer', () => {
    const kick = bar(28) + 10 * MS_PER_PX
    const { onMove, stage } = gridSetup(false, {}, () => kick)
    fireEvent.mouseDown(stage, { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseMove(window, { clientX: 140, clientY: 40, shiftKey: true })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 10 * MS_PER_PX)
    expect(screen.getByTestId('cue-detail-grid-delta')).not.toHaveAttribute('data-snapped')
    fireEvent.mouseMove(window, { clientX: 142, clientY: 40, shiftKey: true })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 10.5 * MS_PER_PX)
  })

  it('⇧ pressed while the line is snapped lets go of the kick and the line goes back to where the mouse is', () => {
    const kick = bar(28) + 12 * MS_PER_PX
    const { onMove, stage } = gridSetup(false, { quantize: 'beat' }, () => kick)
    fireEvent.mouseDown(stage, { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseMove(window, { clientX: 110, clientY: 40 })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 12 * MS_PER_PX)
    fireEvent.mouseMove(window, { clientX: 110, clientY: 40, shiftKey: true })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 10 * MS_PER_PX)
    expect(screen.getByTestId('cue-detail-grid-delta')).not.toHaveAttribute('data-snapped')
    for (const beat of screen.getAllByTestId('cue-detail-beat'))
      expect(beat).not.toHaveAttribute('data-snapped')
  })

  it('pressing or releasing ⇧ in the middle of a drag never makes the line jump', () => {
    const { onMove, stage } = gridSetup(false, {}, () => null)
    fireEvent.mouseDown(stage, { button: 0, clientX: 100, altKey: true })
    fireEvent.mouseMove(window, { clientX: 120, clientY: 40 })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 20 * MS_PER_PX)
    fireEvent.mouseMove(window, { clientX: 160, clientY: 40, shiftKey: true })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 30 * MS_PER_PX)
    fireEvent.mouseMove(window, { clientX: 170, clientY: 40 })
    expect(onMove).toHaveBeenLastCalledWith(bar(28), 40 * MS_PER_PX)
  })

  describe('loupe', () => {
    const fine = { fine: { levels: new Uint8Array(4000).fill(200), perSecond: 1000, startMs: 0 } }
    const drag = (over: Partial<React.ComponentProps<typeof CueWaveDetail>>, kick?: number) => {
      const view = gridSetup(
        false,
        { source: fine, ...over },
        kick === undefined ? undefined : () => kick,
      )
      fireEvent.mouseDown(view.stage, { button: 0, clientX: 100, altKey: true })
      return view
    }

    it('starts afresh after a drag cut off by the grid turning uneditable, with no label, loupe or grid cursor left from it', () => {
      const kickNear = () => bar(28) + 12 * MS_PER_PX
      const view = gridSetup(false, { source: fine }, kickNear)
      fireEvent.mouseMove(view.stage, { clientX: 100, altKey: true })
      fireEvent.mouseDown(view.stage, { button: 0, clientX: 100, altKey: true })
      fireEvent.mouseMove(window, { clientX: 112, clientY: 40 })
      expect(screen.getByTestId('cue-grid-loupe')).toBeInTheDocument()
      view.rerender({ gridDrag: undefined })
      fireEvent.keyUp(window, { key: 'Alt' })
      view.rerender({
        gridDrag: { armed: false, onMove: view.onMove, onEnd: view.onEnd, kickNear },
      })
      expect(view.stage.style.cursor).not.toBe('ew-resize')
      fireEvent.mouseDown(view.stage, { button: 0, clientX: 100, altKey: true })
      expect(screen.queryByTestId('cue-detail-grid-delta')).toBeNull()
      expect(screen.queryByTestId('cue-grid-loupe')).toBeNull()
    })

    it('looks for the kick once per mouse move for the magnet and the loupe together, since each lookup reads the whole fit', () => {
      const kickNear = vi.fn((_ms: number) => bar(28) + 12 * MS_PER_PX)
      const view = gridSetup(false, { source: fine, quantize: 'beat' }, kickNear)
      fireEvent.mouseDown(view.stage, { button: 0, clientX: 100, altKey: true })
      for (const x of [110, 111, 112]) fireEvent.mouseMove(window, { clientX: x, clientY: 40 })
      expect(screen.getByTestId('cue-grid-loupe')).toBeInTheDocument()
      expect(kickNear).toHaveBeenCalledTimes(3)
    })

    it('shows the attack magnified while the grid is dragged', () => {
      drag({})
      expect(screen.queryByTestId('cue-grid-loupe')).toBeNull()
      fireEvent.mouseMove(window, { clientX: 102, clientY: 40 })
      expect(screen.queryByTestId('cue-grid-loupe')).toBeNull()
      fireEvent.mouseMove(window, { clientX: 110, clientY: 40 })
      expect(screen.getByTestId('cue-grid-loupe')).toBeInTheDocument()
      fireEvent.mouseUp(window)
      expect(screen.queryByTestId('cue-grid-loupe')).toBeNull()
    })

    it('goes away on cancel and on losing the window', () => {
      const cancelled = gridSetup(true, { source: fine })
      fireEvent.mouseDown(cancelled.stage, { button: 0, clientX: 100 })
      fireEvent.mouseMove(window, { clientX: 120, clientY: 40 })
      expect(screen.getByTestId('cue-grid-loupe')).toBeInTheDocument()
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(screen.queryByTestId('cue-grid-loupe')).toBeNull()
      fireEvent.mouseDown(cancelled.stage, { button: 0, clientX: 100 })
      fireEvent.mouseMove(window, { clientX: 120, clientY: 40 })
      fireEvent.blur(window)
      expect(screen.queryByTestId('cue-grid-loupe')).toBeNull()
    })

    it('is not shown without the fine wave, since the other waves have no attack to magnify', () => {
      for (const source of [null, { words: new Uint16Array(100) }]) {
        const view = drag({ source })
        fireEvent.mouseMove(window, { clientX: 120, clientY: 40 })
        expect(screen.queryByTestId('cue-grid-loupe')).toBeNull()
        fireEvent.mouseUp(window)
        view.unmount()
      }
    })

    it('is centred on the kick while the line is within 40 ms of it, even with the magnet released', () => {
      const line = bar(28) + 2.5 * MS_PER_PX
      const kick = line + 30
      drag({}, kick)
      fireEvent.mouseMove(window, { clientX: 110, clientY: 40, shiftKey: true })
      const offset = ((line - (kick - 45)) / 90) * 100
      expect(Number.parseFloat(screen.getByTestId('cue-grid-loupe-line').style.left)).toBeCloseTo(
        offset,
        5,
      )
    })

    it('follows the line itself once the mouse has put it more than 40 ms from the kick, so the line never leaves the box', () => {
      const kick = bar(28) + 2.5 * MS_PER_PX + 100
      drag({}, kick)
      fireEvent.mouseMove(window, { clientX: 110, clientY: 40, shiftKey: true })
      expect(Number.parseFloat(screen.getByTestId('cue-grid-loupe-line').style.left)).toBeCloseTo(
        50,
        5,
      )
    })

    it('is centred on the line itself without a kick', () => {
      drag({})
      fireEvent.mouseMove(window, { clientX: 110, clientY: 40 })
      expect(Number.parseFloat(screen.getByTestId('cue-grid-loupe-line').style.left)).toBeCloseTo(
        50,
        5,
      )
    })

    it('says the magnet holds a bar line on the box, since the red line cannot say it', () => {
      const kick = bar(28) + 12 * MS_PER_PX
      drag({ quantize: 'bar' }, kick)
      fireEvent.mouseMove(window, { clientX: 110, clientY: 40 })
      const box = screen.getByTestId('cue-grid-loupe')
      expect(box).toHaveAttribute('data-snapped', 'true')
      expect(screen.getByTestId('cue-grid-loupe-line')).toHaveAttribute('data-tone', 'bar')
    })

    it('has no snapped mark while the line is free', () => {
      drag({}, bar(28) + 12 * MS_PER_PX)
      fireEvent.mouseMove(window, { clientX: 110, clientY: 40, shiftKey: true })
      expect(screen.getByTestId('cue-grid-loupe')).not.toHaveAttribute('data-snapped')
    })

    it('keeps the first beat of a bar red even when the magnet holds it', () => {
      const kick = bar(28) + 12 * MS_PER_PX
      drag({ quantize: 'beat' }, kick)
      fireEvent.mouseMove(window, { clientX: 110, clientY: 40 })
      expect(screen.getByTestId('cue-detail-grid-delta')).toHaveAttribute('data-snapped', 'true')
      expect(screen.getByTestId('cue-grid-loupe-line')).toHaveAttribute('data-tone', 'bar')
    })

    it('tells a snapped beat from a plain one', () => {
      const grabBeat = (kick?: number) => {
        const view = gridSetup(
          false,
          { source: fine, quantize: 'beat', bars: 2 },
          kick === undefined ? undefined : () => kick,
        )
        fireEvent.mouseDown(view.stage, { button: 0, clientX: 252, altKey: true })
        fireEvent.mouseMove(window, { clientX: 262, clientY: 40 })
        const tone = screen.getByTestId('cue-grid-loupe-line').getAttribute('data-tone')
        fireEvent.mouseUp(window)
        view.unmount()
        return tone
      }
      expect(grabBeat()).toBe('beat')
      expect(grabBeat(bar(32) + 500 + 14 * 10)).toBe('snapped')
    })

    it('stays inside the stage near either edge and never takes pointer events', () => {
      drag({})
      fireEvent.mouseMove(window, { clientX: 100 + 3, clientY: 40 })
      fireEvent.mouseMove(window, { clientX: 10, clientY: 40 })
      const slot = screen.getByTestId('cue-grid-loupe').parentElement as HTMLElement
      const left = Number.parseFloat(slot.style.left)
      expect(left).toBeGreaterThanOrEqual(0)
      expect(left + 168).toBeLessThanOrEqual(400)
      expect(slot.style.pointerEvents).toBe('none')
    })
  })

  it('keeps the first beat of every bar red while a line is grabbed, and marks the grabbed one', () => {
    const { stage } = gridSetup(false, { bars: 4 })
    fireEvent.mouseDown(stage, { button: 0, clientX: 203, altKey: true })
    fireEvent.mouseMove(window, { clientX: 213 })
    const bars = screen.getAllByTestId('cue-detail-bar')
    for (const line of bars) expect(line.style.backgroundColor).toBe('var(--color-danger)')
    const grabbed = bars.filter((line) => line.dataset.grabbed === 'true')
    expect(grabbed).toHaveLength(1)
    expect(grabbed[0].dataset.ms).toBe(String(bar(32)))
    expect(grabbed[0].style.width).toBe('2px')
    expect(grabbed[0].style.transform).toBe('translateX(-50%)')
  })

  it('draws the beat lines in the accent while dragging, and the grabbed beat thicker', () => {
    const { stage } = gridSetup(true, { quantize: 'beat', bars: 8 })
    expect(screen.getAllByTestId('cue-detail-beat')[0].style.backgroundColor).toBe('')
    fireEvent.mouseDown(stage, { button: 0, clientX: 112 })
    fireEvent.mouseMove(window, { clientX: 113 })
    const beats = screen.getAllByTestId('cue-detail-beat')
    for (const beat of beats) expect(beat.style.backgroundColor).toBe('var(--color-accent)')
    const grabbed = beats.filter((b) => b.dataset.grabbed === 'true')
    expect(grabbed).toHaveLength(1)
    expect(grabbed[0].style.width).toBe('2px')
    expect(beats.find((b) => b.dataset.grabbed !== 'true')?.style.width).toBe('1px')
  })

  it('offers the grid cursor with ⌥ and when armed, and the usual one on a line', () => {
    const { stage } = gridSetup(false, { bars: 4 })
    expect(stage.style.cursor).toBe('grab')
    fireEvent.mouseMove(stage, { clientX: 204 })
    expect(stage.style.cursor).toBe('grab')
    fireEvent.mouseMove(stage, { clientX: 212, altKey: true })
    expect(stage.style.cursor).toBe('ew-resize')
  })

  // ⌥ is the only way to take the grid without the mode, so the cursor follows the key itself:
  // pressed or let go with the mouse still, held through a drag, and kept through a swipe.
  it('keeps the grid cursor while ⌥ stays down after a drag ends, and drops it when ⌥ is let go', () => {
    const { stage } = gridSetup()
    fireEvent.mouseMove(stage, { clientX: 204, altKey: true })
    fireEvent.mouseDown(stage, { button: 0, clientX: 204, altKey: true })
    fireEvent.mouseMove(window, { clientX: 300 })
    fireEvent.mouseUp(window)
    expect(stage.style.cursor).toBe('ew-resize')
    fireEvent.keyUp(window, { key: 'Alt' })
    expect(stage.style.cursor).toBe('grab')
  })

  it('turns the cursor into the grid one when ⌥ is pressed with the mouse still, and hides the cue ghost', () => {
    const onHover = vi.fn()
    const { stage } = gridSetup(false, { onPlace: vi.fn(), onHover })
    fireEvent.mouseMove(stage, { clientX: 204 })
    onHover.mockClear()
    fireEvent.keyDown(window, { key: 'Alt' })
    expect(stage.style.cursor).toBe('ew-resize')
    expect(onHover).toHaveBeenLastCalledWith(null)
    fireEvent.keyUp(window, { key: 'Alt' })
    expect(stage.style.cursor).toBe('crosshair')
  })

  it('keeps the grid cursor through a trackpad swipe while ⌥ is down', () => {
    const { stage } = gridSetup()
    fireEvent.keyDown(window, { key: 'Alt' })
    fireEvent.wheel(stage, { deltaX: 40, deltaY: 0 })
    expect(stage.style.cursor).toBe('ew-resize')
  })

  it('shows the grid cursor everywhere while the mode is armed', () => {
    const { stage } = gridSetup(true)
    expect(stage.style.cursor).toBe('ew-resize')
  })

  it('leaves the grid alone when it cannot be edited, so ⌥ and a line still only scrub', () => {
    const { onScrub } = setup()
    const stage = screen.getByTestId('cue-detail')
    fireEvent.mouseDown(stage, { button: 0, clientX: 204, altKey: true })
    fireEvent.mouseMove(window, { clientX: 260 })
    expect(stage.style.cursor).toBe('grab')
    expect(screen.queryByTestId('cue-detail-grid-delta')).toBeNull()
    expect(onScrub).toHaveBeenCalled()
  })
})

describe('CueWaveDetail double click on a kick', () => {
  const kickAt = (ms: number) => (Math.abs(ms - bar(32)) < 1000 ? bar(32) + 30 : null)

  function jumpSetup(
    over: Partial<React.ComponentProps<typeof CueWaveDetail>> = {},
    kick = kickAt,
    armed = false,
  ) {
    const onJump = vi.fn<(lineMs: number, deltaMs: number) => void>()
    const onMove = vi.fn<(lineMs: number, deltaMs: number) => void>()
    const onEnd = vi.fn<(cancelled: boolean) => void>()
    const onPress = vi.fn<() => void>()
    const view = setup({
      gridDrag: { armed, onMove, onEnd, onJump, onPress, kickAt: kick },
      ...over,
    })
    return { ...view, onJump, onMove, onEnd, onPress, stage: screen.getByTestId('cue-detail') }
  }

  const doubleClick = (stage: HTMLElement, clientX: number) => {
    fireEvent.mouseDown(stage, { button: 0, clientX })
    fireEvent.mouseUp(window, { clientX })
    fireEvent.mouseDown(stage, { button: 0, clientX })
    fireEvent.mouseUp(window, { clientX })
    fireEvent.doubleClick(stage, { clientX })
  }

  it('sends the line nearest to the kick there, so the grid lands on what is heard', () => {
    const { onJump, stage } = jumpSetup()
    doubleClick(stage, 204)
    expect(onJump).toHaveBeenCalledWith(bar(32), 30)
  })

  it('takes the line nearest to the kick and not the one nearest to the click', () => {
    const { onJump, stage } = jumpSetup({}, () => bar(31) + 40)
    doubleClick(stage, 204)
    expect(onJump).toHaveBeenCalledWith(bar(31), 40)
  })

  // In bar view only the bar lines are drawn, and sending the nearest bar line to a kick on the
  // second beat moved the grid by more than a beat and changed which beat starts the bar.
  it('sends the nearest beat of the grid, drawn or not, so the grid never moves by half a beat or more', () => {
    const { onJump, stage } = jumpSetup({ quantize: 'bar' }, () => bar(32) + 530)
    doubleClick(stage, 204)
    expect(onJump).toHaveBeenCalledWith(bar(32) + 500, 30)
  })

  it('looks for the kick where the double click was', () => {
    const asked: number[] = []
    const { stage } = jumpSetup({}, (ms) => {
      asked.push(ms)
      return null
    })
    doubleClick(stage, 250)
    expect(asked).toContain(bar(32) + 50 * 80)
  })

  it('does not jump on a plain double click while placing a cue, so it still places cues as before', () => {
    const onPlace = vi.fn()
    const { onJump, stage } = jumpSetup({ onPlace })
    doubleClick(stage, 204)
    expect(onJump).not.toHaveBeenCalled()
    expect(onPlace).toHaveBeenCalledTimes(2)
  })

  it('jumps on a ⌥ double click even while placing a cue, and places none', () => {
    const onPlace = vi.fn()
    const { onJump, stage } = jumpSetup({ onPlace })
    for (let i = 0; i < 2; i += 1) {
      fireEvent.mouseDown(stage, { button: 0, clientX: 204, altKey: true })
      fireEvent.mouseUp(window, { clientX: 204 })
    }
    fireEvent.doubleClick(stage, { clientX: 204, altKey: true })
    expect(onJump).toHaveBeenCalledWith(bar(32), 30)
    expect(onPlace).not.toHaveBeenCalled()
  })

  it('jumps on a double click while the mode is armed, even while placing a cue, and places none', () => {
    const onPlace = vi.fn()
    const { onJump, stage } = jumpSetup({ onPlace }, kickAt, true)
    doubleClick(stage, 204)
    expect(onJump).toHaveBeenCalledWith(bar(32), 30)
    expect(onPlace).not.toHaveBeenCalled()
  })

  it('does not jump from a ⌥ double click on a cue mark', () => {
    const { onJump } = jumpSetup({
      cues: [{ key: 'b', ms: bar(32), kind: 2, color: 22, pending: false }],
    })
    const mark = screen.getByTestId('cue-detail-hot-B')
    fireEvent.doubleClick(mark, { clientX: 200, altKey: true })
    expect(onJump).not.toHaveBeenCalled()
  })

  it('does not scrub or seek on a press and release without movement, since the double click relies on it', () => {
    const { onScrub, stage } = jumpSetup()
    fireEvent.mouseDown(stage, { button: 0, clientX: 100 })
    fireEvent.mouseUp(window, { clientX: 100 })
    expect(onScrub).not.toHaveBeenCalled()
  })

  it('does not jump when no kick was detected near the click', () => {
    const { onJump, stage } = jumpSetup({}, () => null)
    doubleClick(stage, 204)
    expect(onJump).not.toHaveBeenCalled()
  })

  it('does not jump from a double click on a cue mark', () => {
    const { onJump } = jumpSetup({
      cues: [{ key: 'b', ms: bar(32), kind: 2, color: 22, pending: false }],
    })
    const mark = screen.getByTestId('cue-detail-hot-B')
    fireEvent.mouseDown(mark, { button: 0, clientX: 200 })
    fireEvent.mouseUp(window, { clientX: 200 })
    fireEvent.doubleClick(mark, { clientX: 200 })
    expect(onJump).not.toHaveBeenCalled()
  })

  it('does not drag the grid, scrub or end a drag with the two presses of a double click', () => {
    const { onMove, onEnd, onScrub, stage } = jumpSetup()
    doubleClick(stage, 204)
    expect(onMove).not.toHaveBeenCalled()
    expect(onEnd).not.toHaveBeenCalled()
    expect(onScrub).not.toHaveBeenCalled()
  })

  it('tells the editor about every press on the wave so a running jump can stop where it is', () => {
    const { onPress, stage } = jumpSetup()
    fireEvent.mouseDown(stage, { button: 0, clientX: 100 })
    expect(onPress).toHaveBeenCalledTimes(1)
  })
})

describe('CueWaveDetail bar numbers', () => {
  // A letter box on a bar line stood over that bar's number and read «F 29» for bar 129: the
  // cue wins and the number under it steps aside, the rest stay.
  it('hides the bar number a cue square covers', () => {
    const numbers = () => screen.getAllByTestId('mix-bar-number').map((n) => Number(n.dataset.ms))
    const cues = [{ key: 'a', ms: bar(28), kind: 1, color: 42, pending: false }]
    const { unmount } = setup({ barNumbers: true, bars: 12 })
    expect(numbers()).toEqual(expect.arrayContaining([bar(27), bar(28), bar(29)]))
    unmount()
    setup({ barNumbers: true, bars: 12, cues })
    expect(numbers()).not.toContain(bar(28))
    expect(numbers()).toEqual(expect.arrayContaining([bar(27), bar(29)]))
  })

  const numbers = () => screen.getAllByTestId('mix-bar-number').map((n) => Number(n.dataset.ms))

  // A CALL on a bar line stood over the number as «▼29» did: its triangle keeps the room too.
  it('hides the bar number a CALL triangle covers', () => {
    setup({
      barNumbers: true,
      bars: 12,
      cues: [{ key: 'm', ms: bar(28), kind: 0, color: null, pending: false }],
    })
    expect(numbers()).not.toContain(bar(28))
    expect(numbers()).toEqual(expect.arrayContaining([bar(27), bar(29)]))
  })

  // A square at the edge of the wave is held 6 px in, so it reaches over the number just inside
  // it, which a square centred on the edge itself would miss.
  it('hides the number beside a square held 6 px in from the edge', () => {
    setup({
      barNumbers: true,
      bars: 14,
      cues: [{ key: 'a', ms: bar(39), kind: 1, color: 42, pending: false }],
    })
    expect(numbers()).not.toContain(bar(38))
  })

  // The square stays where it is drawn while it is dragged, a line shows where it will land,
  // so the number under the square stays hidden and the one under the line is not touched.
  it('keeps hiding the number under a square while it is dragged', () => {
    setup({
      barNumbers: true,
      bars: 12,
      cues: [{ key: 'a', ms: bar(28), kind: 1, color: 42, pending: false }],
      movable: ['a'],
      onMoveMark: vi.fn(),
    })
    fireEvent.mouseDown(screen.getByTestId('cue-detail-hot-A'), { button: 0, clientX: 67 })
    fireEvent.mouseMove(window, { clientX: 267 })
    expect(screen.getByTestId('cue-detail-drag-ghost')).toBeInTheDocument()
    expect(numbers()).not.toContain(bar(28))
    expect(numbers()).toEqual(expect.arrayContaining([bar(27), bar(34)]))
    fireEvent.mouseUp(window, { clientX: 267 })
  })

  // On a narrow deck the numbers of neighbouring bars ran into each other («125126127»): they
  // thin out to every other bar, or fewer, so each one reads on its own.
  const numberGaps = () => {
    const ms = screen.getAllByTestId('mix-bar-number').map((n) => Number(n.dataset.ms))
    return new Set(ms.slice(1).map((m, i) => m - ms[i]))
  }

  it('thins the bar numbers out when they would run into each other', () => {
    const { unmount } = setup({ barNumbers: true, bars: 12 })
    expect(numberGaps()).toEqual(new Set([bar(1)]))
    unmount()
    setup({ barNumbers: true, bars: 32 })
    expect(numberGaps()).toEqual(new Set([bar(4)]))
  })

  // The spacing is sized for the track's last bar number, not the ones on screen: measured
  // from the visible bars it jumped when the numbers on screen gained a digit as the track played.
  it('spaces the bar numbers the same wherever the playhead is', () => {
    const { rerender } = setup({ barNumbers: true, bars: 16, playheadMs: bar(5) })
    const early = numberGaps()
    rerender({ playheadMs: bar(150) })
    expect(numberGaps()).toEqual(early)
  })
})

// Cuadrar moved the grid: the DJ judges by eye on the kicks whether the new lines are right
// before saving, so the grid it had before stays drawn, dashed and dim, under the new one.
describe('CueWaveDetail grid before Cuadrar', () => {
  afterEach(() => vi.unstubAllGlobals())
  const shifted = (ms: number) => GRID.map((b) => ({ ...b, ms: b.ms + ms }))
  const oldGrid = (beats: { ms: number; beat: number }[], moveMs: number | null = null) => ({
    beats,
    moveMs,
  })
  const oldLines = () => screen.queryAllByTestId('cue-detail-grid-before')
  const beforeMs = () => oldLines().map((l) => Number(l.dataset.ms))
  const oldAt = (ms: number) => oldLines().find((l) => Number(l.dataset.ms) === ms)

  it('draws each line of the grid it had where that grid had it, dashed and dim', () => {
    setup({ bars: 8, gridBefore: oldGrid(shifted(46)) })
    const inWindow = shifted(46).filter((b) => b.ms >= bar(28) && b.ms <= bar(36))
    expect(beforeMs()).toEqual(inWindow.map((b) => b.ms))
    for (const line of oldLines()) {
      expect(line).toHaveClass('pointer-events-none')
      expect(Number(line.style.opacity)).toBeLessThan(0.75)
    }
  })

  // Under a quick review the program's grid is what the proposal is judged against: at the
  // replaced grid's half strength it all but vanished in the light theme. Its strength comes from
  // each theme, enough for 3:1 against the stage and still dashed under the proposal.
  it('draws the program’s grid under review at the strength its theme gives it, readable in both', () => {
    setup({ bars: 8, gridBefore: { ...oldGrid(shifted(46)), program: true } })
    for (const line of oldLines()) {
      expect(line).toHaveClass('opacity-[var(--grid-before-opacity)]')
      expect(line.style.opacity).toBe('')
    }
    const css = readFileSync(join(__dirname, '..', 'index.css'), 'utf8')
    const light = css.slice(css.indexOf(':root[data-theme="light"] {'))
    const token = (sheet: string, name: string): string =>
      new RegExp(`${name}: ([#0-9a-f.]+);`).exec(sheet)?.[1] ?? ''
    const rgb = (hex: string): number[] =>
      [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
    const luminance = (colour: number[]): number => {
      const [r, g, b] = colour.map((c) =>
        c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4,
      )
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    for (const sheet of [css, light]) {
      const share = Number(token(sheet, '--grid-before-opacity'))
      const line = rgb(token(sheet, '--color-fg-dim'))
      const ground = rgb(token(sheet, '--color-panel'))
      const seen = luminance(line.map((c, i) => c * share + ground[i] * (1 - share)))
      const [hi, lo] = [seen, luminance(ground)].sort((x, y) => y - x)
      expect((hi + 0.05) / (lo + 0.05)).toBeGreaterThanOrEqual(3)
      expect(share).toBeLessThan(1)
    }
  })

  // The replaced grid must never look stronger than the one in force: a plain old beat is the
  // same two short notches a live beat is, only dashed and dimmer, and a full line is drawn only
  // where the grid it had drew a full line, on its downbeats.
  it('draws an old beat as the notches a live beat has and an old downbeat as a full line', () => {
    setup({ bars: 8, gridBefore: oldGrid(shifted(46)) })
    const plain = oldAt(bar(32) + 546) as HTMLElement
    const live = within(screen.getAllByTestId('cue-detail-beat')[0]).getAllByTestId(
      'cue-detail-notch',
    )
    const notches = within(plain).getAllByTestId('cue-detail-grid-before-notch')
    expect(notches).toHaveLength(2)
    expect(plain).not.toHaveClass('border-l')
    notches.forEach((notch, i) => {
      expect(notch.style.height).toBe(live[i].style.height)
      expect(notch).toHaveClass('border-dashed')
      expect(notch.style.borderColor).toBe('var(--color-fg-dim)')
    })
    const downbeat = oldAt(bar(32) + 46) as HTMLElement
    expect(within(downbeat).queryAllByTestId('cue-detail-grid-before-notch')).toHaveLength(0)
    expect(downbeat).toHaveClass('border-l', 'border-dashed', 'bottom-0')
    expect(downbeat.style.borderColor).toBe('var(--color-fg-dim)')
  })

  // Under a quick review the program's grid is what the DJ judges the proposal against: at 4
  // bars a 6 to 21 ms move is 1 to 4 px, and two short notches that close read as one. A dashed
  // line the stage's full height beside the proposal's beat shows both, as the sketch draws them.
  it('draws each beat of the program’s grid under review as a dashed line of the stage’s height', () => {
    setup({ bars: 4, gridBefore: { ...oldGrid(shifted(46)), program: true } })
    for (const ms of [bar(32) + 546, bar(32) + 46]) {
      const line = oldAt(ms) as HTMLElement
      expect(within(line).queryAllByTestId('cue-detail-grid-before-notch')).toHaveLength(0)
      expect(line).toHaveClass('border-l', 'border-dashed', 'bottom-0')
      expect(line.style.top).toBe(screen.getAllByTestId('cue-detail-beat')[0].style.top)
      expect(line.style.borderColor).toBe('var(--color-fg-dim)')
    }
  })

  // On the stage of a quick review at 16 bars the program's beats stand 21 px apart: 64 dashed
  // lines of the stage's height beside the proposal's read as a curtain over the wave. Its beats
  // step out there and its bars stay; at 4 bars every beat is still drawn.
  it('keeps the program’s beats out under review where they would draw a curtain, its bars kept', () => {
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue({
      left: 0,
      top: 0,
      width: 1367,
      height: 360,
      right: 1367,
      bottom: 360,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    const program = { ...oldGrid(shifted(46)), program: true as const }
    const { unmount } = setup({ bars: 4, gridBefore: program })
    expect(oldAt(bar(32) + 546)).toBeDefined()
    expect(oldAt(bar(32) + 46)).toBeDefined()
    unmount()
    setup({ bars: 16, gridBefore: program })
    expect(screen.getAllByTestId('cue-detail-beat').length).toBeGreaterThan(0)
    expect(oldAt(bar(32) + 546)).toBeUndefined()
    expect(oldAt(bar(32) + 46)).toBeDefined()
    expect(oldLines().every((l) => l.dataset.beat === '1')).toBe(true)
  })

  it('draws the lines under the new grid, so the red downbeats stay what the DJ reads first', () => {
    setup({ bars: 8, gridBefore: oldGrid(shifted(46)) })
    const firstBar = screen.getAllByTestId('cue-detail-bar')[0]
    expect(
      oldLines()[0].compareDocumentPosition(firstBar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  // At 40 ms a pixel a 12 ms move is a third of a pixel: a second line there doubled or
  // thickened the new one on a track that barely moved.
  it('leaves out a line within half a device pixel of a new one, which would only thicken it', () => {
    const { unmount } = setup({ bars: 8, gridBefore: oldGrid(shifted(12)) })
    expect(oldLines()).toHaveLength(0)
    unmount()
    vi.stubGlobal('devicePixelRatio', 2)
    setup({ bars: 8, gridBefore: oldGrid(shifted(12)) })
    expect(oldLines().length).toBeGreaterThan(0)
  })

  // A grid moved by one beat has its old downbeats on new plain beats: drawn there as full
  // lines, the bar that moved shows, where the notches alone would read as nothing moved.
  it('keeps an old downbeat that lands on a new plain beat, so a bar moved by a beat shows', () => {
    const byOneBeat = GRID.map((b, i) => ({ ms: b.ms, beat: ((i + 3) % 4) + 1 }))
    setup({ bars: 8, gridBefore: oldGrid(byOneBeat) })
    expect(beforeMs()).toContain(bar(32) + 500)
    for (const line of oldLines()) expect(line.dataset.beat).toBe('1')
  })

  // A fit that changed the tempo lays beats that drift from the old ones: the old grid is drawn
  // on its own beats, not as the new one shifted.
  it('draws the beats the old grid had, at its own tempo', () => {
    const slower = GRID.map((b, i) => ({ ...b, ms: i * 510 }))
    setup({ bars: 8, gridBefore: oldGrid(slower) })
    const near = beforeMs().filter((ms) => ms > bar(30) && ms < bar(34))
    expect(near.length).toBeGreaterThan(0)
    for (const ms of near) expect(ms % 510).toBe(0)
  })

  it('draws only the old bars where the zoom leaves the beats out', () => {
    setup({ bars: 24, gridBefore: oldGrid(shifted(400)) })
    expect(screen.queryAllByTestId('cue-detail-beat')).toHaveLength(0)
    expect(oldLines().length).toBeGreaterThan(0)
    for (const line of oldLines()) expect(line.dataset.beat).toBe('1')
  })

  // Thinned to one bar in four, each grid counts its phrases from its own first bar, and the old
  // phrase lines could sit a bar off the new ones and read as a move of a whole bar.
  it('draws no old lines where the zoom thins the bars to phrases', () => {
    setup({ bars: 64, gridBefore: oldGrid(shifted(400)) })
    expect(oldLines()).toHaveLength(0)
  })

  // The figure is how far the lines drawn under the new grid moved. Where the zoom draws none
  // of them, it named a move of lines nowhere on the wave.
  it('says the move only at the zooms that draw the grid it had', () => {
    const { rerender } = setup({ bars: 64, gridBefore: oldGrid(shifted(-200), 200) })
    expect(shiftSaid()).toBeNull()
    rerender({ bars: 8 })
    expect(shiftSaid()).toBe('+200 ms')
  })

  // The grid in hand is being moved by the DJ, and a grab shows every beat at once: the old
  // ones would burst onto the wave before the first move even edits the grid.
  it('draws no old lines while a grid line is in hand', () => {
    setup({
      bars: 32,
      gridBefore: oldGrid(shifted(-200), 200),
      gridDrag: { armed: false, onMove: vi.fn(), onEnd: vi.fn() },
    })
    expect(oldLines().length).toBeGreaterThan(0)
    const shown = beforeMs()
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 200, altKey: true })
    expect(oldLines()).toHaveLength(0)
    expect(shiftSaid()).toBeNull()
    fireEvent.mouseUp(window, { clientX: 200 })
    expect(beforeMs()).toEqual(shown)
    expect(shiftSaid()).toBe('+200 ms')
  })

  it('draws nothing of a grid before when there is none', () => {
    setup({ bars: 8 })
    expect(oldLines()).toHaveLength(0)
    expect(screen.queryByTestId('cue-detail-grid-shift')).toBeNull()
  })

  const shiftSaid = () => screen.queryByTestId('cue-detail-grid-shift')?.textContent ?? null

  // The move of a grid of one tempo is one figure, the one the fit made: a move of half a beat or
  // more keeps its size and sign, where pairing each beat with its nearest old one wrapped it.
  it('says the move the fit made, with its sign, however far, in a corner out of the layout', () => {
    const at130 = (ms: number) =>
      Array.from({ length: 800 }, (_, i) => ({ ms: ms + (i * 60000) / 130, beat: (i % 4) + 1 }))
    const { unmount } = setup({ bars: 8, grid: at130(300), gridBefore: oldGrid(at130(0), 300) })
    expect(shiftSaid()).toBe('+300 ms')
    const label = screen.getByTestId('cue-detail-grid-shift')
    expect(label).toHaveAttribute('aria-hidden', 'true')
    expect(label).toHaveClass('absolute', 'bottom-1', 'right-1', 'pointer-events-none')
    unmount()
    setup({ bars: 8, grid: at130(0), gridBefore: oldGrid(at130(300), -300) })
    expect(shiftSaid()).toBe('−300 ms')
  })

  it('says the move even where the lines are too close to tell apart', () => {
    setup({ bars: 8, gridBefore: oldGrid(shifted(-12), 12) })
    expect(oldLines()).toHaveLength(0)
    expect(shiftSaid()).toBe('+12 ms')
  })

  // With another tempo or other stretches the move differs along the track: a figure for the
  // centre beat alone could read «+40 ms» where the lines stand a beat and 40 ms apart, and it
  // came and went as the DJ scrubbed past a quarter of a beat. The lines tell it there.
  it('says no figure where the tempo or the stretches differ, wherever the playhead is', () => {
    const slower = GRID.map((b, i) => ({ ...b, ms: i * 510 }))
    const { rerender } = setup({ bars: 8, playheadMs: bar(10), gridBefore: oldGrid(slower) })
    expect(oldLines().length).toBeGreaterThan(0)
    expect(shiftSaid()).toBeNull()
    rerender({ playheadMs: bar(32) })
    expect(shiftSaid()).toBeNull()
  })

  // The old grid is only to look at: a cue placed, a line grabbed or a wave scrubbed goes by
  // the grid the track has now.
  it('places on the new grid and grabs its lines, never the old ones', () => {
    const onPlace = vi.fn<(ms: number) => void>()
    const onMove = vi.fn<(lineMs: number, deltaMs: number) => void>()
    setup({
      bars: 8,
      gridBefore: oldGrid(shifted(200)),
      onPlace,
      gridDrag: { armed: false, onMove, onEnd: vi.fn() },
    })
    const stage = screen.getByTestId('cue-detail')
    const x = 200 + 200 / 40
    fireEvent.mouseDown(stage, { button: 0, clientX: x })
    fireEvent.mouseUp(window, { clientX: x })
    expect(onPlace).toHaveBeenCalledWith(bar(32))
    fireEvent.mouseDown(stage, { button: 0, clientX: x, altKey: true })
    fireEvent.mouseMove(window, { clientX: x + 20, altKey: true })
    expect(onMove.mock.calls[0][0]).toBe(bar(32))
    fireEvent.mouseUp(window, { clientX: x + 20 })
  })
})

// A deck playing moves its playhead sixty times a second. Each of those ticks used to render
// the whole strip, and those renders starved every deferred update of the app: a search took 5 s.
describe('CueWaveDetail following a playhead', () => {
  const WIDTH = 400
  const SPAN = 16 * 2000
  const fake = { clearRect: vi.fn(), fillRect: vi.fn(), setTransform: vi.fn(), fillStyle: '' }
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
  })

  function follow(over: Partial<React.ComponentProps<typeof CueWaveDetail>> = {}) {
    const head = playheadStore(bar(32))
    const renders = vi.fn()
    render(
      <Profiler id="strip" onRender={renders}>
        <CueWaveDetail
          source={null}
          grid={GRID}
          cues={[]}
          selected={null}
          head={head}
          bars={16}
          quantize="bar"
          onScrub={vi.fn()}
          onZoom={vi.fn()}
          {...over}
        />
      </Profiler>,
    )
    renders.mockClear()
    const tick = (ms: number) => act(() => head.set(ms))
    const layers = () => screen.getAllByTestId('cue-detail-layer')
    const shift = () => Number.parseFloat(layers()[0].style.transform.replace('translateX(', ''))
    return { head, renders, tick, layers, shift }
  }

  it('draws nothing in React while the playhead moves inside its window, and slides the lines by the distance travelled', () => {
    const { renders, tick, shift } = follow()
    expect(shift()).toBeCloseTo(0)
    for (let i = 1; i <= 60; i++) tick(bar(32) + i * 16)
    expect(renders).not.toHaveBeenCalled()
    expect(shift()).toBeCloseTo(-(960 / SPAN) * WIDTH, 6)
  })

  it('moves the marks with the layers, each by its distance from the playhead', () => {
    const { tick } = follow({
      cues: [{ key: 'a', ms: bar(32) + 4000, kind: 1, color: null, pending: false }],
    })
    const left = () => screen.getByTestId('cue-detail-hot-A').style.left
    const before = left()
    tick(bar(32) + 3000)
    expect(left()).not.toBe(before)
    expect(screen.getAllByTestId('cue-detail-layer')).toHaveLength(2)
  })

  // The marks are the same nodes from one draw to the next, so each tick moves them without
  // searching the stage for them again: at 60 ticks a second, on each wave, that adds up.
  it('does not search the stage for its marks on a tick', () => {
    const { tick } = follow({
      cues: [{ key: 'a', ms: bar(32) + 4000, kind: 1, color: null, pending: false }],
    })
    const query = vi.spyOn(Element.prototype, 'querySelectorAll')
    for (let i = 1; i <= 30; i++) tick(bar(32) + i * 16)
    expect(query.mock.calls.filter(([selector]) => selector === '[data-at]')).toHaveLength(0)
    query.mockRestore()
  })

  // A mark the draw adds still follows the playhead: the nodes are looked up again after it.
  it('moves a mark that came with a new draw', () => {
    const head = playheadStore(bar(32))
    const props = {
      source: null,
      grid: GRID,
      selected: null,
      head,
      bars: 16,
      quantize: 'bar' as const,
      onScrub: vi.fn(),
      onZoom: vi.fn(),
    }
    const mark = { key: 'a', ms: bar(32) + 4000, kind: 1, color: null, pending: false }
    const { rerender } = render(<CueWaveDetail {...props} cues={[]} />)
    rerender(<CueWaveDetail {...props} cues={[mark]} />)
    const left = () => screen.getByTestId('cue-detail-hot-A').style.left
    const before = left()
    act(() => head.set(bar(32) + 3000))
    expect(left()).not.toBe(before)
  })

  it('draws the window again around the playhead once it has gone half a window, without a gap at either edge', () => {
    const { renders, tick, layers } = follow()
    tick(bar(32) + SPAN * 0.6)
    expect(renders).toHaveBeenCalledTimes(1)
    expect(layers()[0].style.transform).toBe('translateX(0px)')
    const shown = screen.getAllByTestId('cue-detail-bar').map((b) => Number(b.dataset.ms))
    const from = bar(32) + SPAN * 0.6 - SPAN / 2
    expect(shown.some((ms) => ms <= from + bar(1))).toBe(true)
    expect(shown.some((ms) => ms >= from + SPAN - bar(1))).toBe(true)
  })

  // The new draw lands a frame or more after the tick that asks for it. The wave stood still on
  // that tick and leapt when the draw landed, once a beat on a zoomed wave, and a tick in between
  // slid the old drawing by the new anchor, half a window back.
  const beforeTheDraw = (set: () => void) => {
    const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const was = scope.IS_REACT_ACT_ENVIRONMENT
    scope.IS_REACT_ACT_ENVIRONMENT = false
    try {
      set()
    } finally {
      scope.IS_REACT_ACT_ENVIRONMENT = was
    }
  }
  const drawLands = () => act(() => new Promise((done) => setTimeout(done, 20)))

  it('keeps sliding the drawing on screen until the new one lands, so the wave never stalls or jumps back', async () => {
    const { head, tick, shift } = follow()
    tick(bar(32) + SPAN * 0.46)
    const step = -(0.04 * SPAN * WIDTH) / SPAN
    for (let n = 1; n <= 12; n++) {
      const before = shift()
      beforeTheDraw(() => head.set(bar(32) + SPAN * (0.46 + n * 0.04)))
      expect(shift() - before).toBeCloseTo(step, 6)
    }
    await drawLands()
    expect(Math.abs(shift())).toBeLessThan(WIDTH * 0.1)
  })

  it('never slides the drawing on screen back while a late draw is on its way, even past the drawn edge', async () => {
    const { head, tick, shift } = follow()
    tick(bar(32) + SPAN * 0.1)
    const shifts: number[] = []
    for (const travelled of [0.4, 0.6, 0.62, 0.64]) {
      beforeTheDraw(() => head.set(bar(32) + SPAN * travelled))
      shifts.push(shift())
    }
    for (let i = 1; i < shifts.length; i++) expect(shifts[i]).toBeLessThanOrEqual(shifts[i - 1])
    await drawLands()
    expect(Math.abs(shift())).toBeLessThan(WIDTH * 0.1)
  })

  it('keeps the bars of the half window ahead drawn, so what slides into view is already there', () => {
    const { tick } = follow()
    tick(bar(32) + SPAN * 0.45)
    const shown = screen.getAllByTestId('cue-detail-bar').map((b) => Number(b.dataset.ms))
    expect(Math.max(...shown)).toBeGreaterThan(bar(32) + SPAN * 0.45 + SPAN / 2 - bar(1))
    expect(Math.min(...shown)).toBeLessThan(bar(32) + SPAN * 0.45 - SPAN / 2 + bar(1))
  })

  it('follows a seek by drawing the window around the new place', () => {
    const { renders, tick, shift } = follow()
    tick(bar(100))
    expect(renders).toHaveBeenCalledTimes(1)
    expect(shift()).toBeCloseTo(0)
    expect(screen.getAllByTestId('cue-detail-bar').map((b) => Number(b.dataset.ms))).toContain(
      bar(100),
    )
  })

  // The cue editor slides its wave only while it plays: drawn again on every frame it spent five
  // times the decks' script time. Paused, every move is a seek, a drag or a key, and the wave is
  // drawn exactly around the playhead, so what is placed lands where it is seen.
  it('in the editor, draws a paused wave around the playhead on every move', () => {
    const { renders, tick, shift } = follow({ exactWhenPaused: true })
    tick(bar(32) + 3000)
    expect(renders).toHaveBeenCalledTimes(1)
    expect(shift()).toBeCloseTo(0)
    expect(screen.getAllByTestId('cue-detail-bar').map((b) => Number(b.dataset.ms))).not.toContain(
      bar(32) + 3000 - SPAN / 2 - bar(4),
    )
  })

  // Paused, the editor's wave stands still as before it followed a playhead: a ghost at its edge
  // is pinned inside it, not cut in half by the stage, as the cues themselves are.
  it("in the editor, pins a paused wave's ghosts inside its edges", () => {
    follow({
      exactWhenPaused: true,
      ghost: { added: [{ key: 'g', ms: bar(32) - SPAN / 2, kind: 1, color: 42 }], gone: [] },
    })
    expect(screen.getByTestId('cue-detail-ghost-hot-A').style.left).toContain('clamp(')
  })

  it('in the editor, slides a playing wave without drawing it in React', () => {
    const { renders, tick, shift } = follow({ exactWhenPaused: true, playing: true })
    for (let i = 1; i <= 60; i++) tick(bar(32) + i * 16)
    expect(renders).not.toHaveBeenCalled()
    expect(shift()).toBeLessThan(0)
  })

  // The grid before Cuadrar holds still between grid changes: it slides in the layer the lines
  // already slide in, and a frame of playing draws it no more than it draws them.
  it('slides the grid before Cuadrar with the lines, drawing nothing in React while it plays', () => {
    const gridBefore = { beats: GRID.map((b) => ({ ...b, ms: b.ms + 46 })), moveMs: 46 }
    const { renders, tick, layers } = follow({ exactWhenPaused: true, playing: true, gridBefore })
    const lines = screen.getAllByTestId('cue-detail-grid-before')
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) expect(layers()[0]).toContainElement(line)
    for (let i = 1; i <= 60; i++) tick(bar(32) + i * 16)
    expect(renders).not.toHaveBeenCalled()
    expect(screen.getAllByTestId('cue-detail-grid-before')).toEqual(lines)
  })

  // The grid Cuadrar replaced is shown a moment after the press and while the DJ points at
  // Cuadrar: the lines and the figure come and go together, and the playing wave is not drawn
  // again for it, as each show or hide only flips the layer that holds them.
  it('shows and hides the grid before Cuadrar with its figure, drawing nothing in React', () => {
    const gridBefore = { beats: GRID.map((b) => ({ ...b, ms: b.ms + 46 })), moveMs: 46 }
    const shown = gridBeforeShown()
    const { renders, layers } = follow({
      exactWhenPaused: true,
      playing: true,
      gridBefore,
      gridBeforeShown: shown,
    })
    const held = screen.getByTestId('cue-detail-grid-before-layer')
    const label = screen.getByTestId('cue-detail-grid-shift')
    expect(layers()[0]).toContainElement(held)
    for (const line of screen.getAllByTestId('cue-detail-grid-before'))
      expect(held).toContainElement(line)
    expect(held).toHaveAttribute('data-shown', 'false')
    expect(label).toHaveAttribute('data-shown', 'false')
    act(() => shown.point('hover', true))
    expect(held).toHaveAttribute('data-shown', 'true')
    expect(label).toHaveAttribute('data-shown', 'true')
    act(() => shown.point('hover', false))
    expect(held).toHaveAttribute('data-shown', 'false')
    expect(label).toHaveAttribute('data-shown', 'false')
    expect(layers()[0]).toContainElement(screen.getByTestId('cue-detail-grid-live'))
    expect(renders).not.toHaveBeenCalled()
  })

  // Under a quick review the program's grid is what the proposal is judged against: it stays.
  it('keeps a grid before shown when nothing says when to show it', () => {
    const gridBefore = { beats: GRID.map((b) => ({ ...b, ms: b.ms + 46 })), moveMs: 46 }
    const { rerender } = render(
      <CueWaveDetail
        source={null}
        grid={GRID}
        cues={[]}
        selected={null}
        bars={16}
        quantize="bar"
        onScrub={vi.fn()}
        onZoom={vi.fn()}
        gridBefore={gridBefore}
        gridBeforeShown={gridBeforeShown()}
      />,
    )
    expect(screen.getByTestId('cue-detail-grid-before-layer')).toHaveAttribute(
      'data-shown',
      'false',
    )
    rerender(
      <CueWaveDetail
        source={null}
        grid={GRID}
        cues={[]}
        selected={null}
        bars={16}
        quantize="bar"
        onScrub={vi.fn()}
        onZoom={vi.fn()}
        gridBefore={{ ...gridBefore, program: true }}
      />,
    )
    expect(screen.getByTestId('cue-detail-grid-before-layer')).not.toHaveAttribute('data-shown')
    expect(screen.getByTestId('cue-detail-grid-shift')).not.toHaveAttribute('data-shown')
  })

  // Shown at once, so the pointer on Cuadrar is answered with no wait; gone with the theme's
  // short fade, and with none where the DJ asked for less motion.
  it('fades the grid before out with the theme’s timing and shows it with no fade', () => {
    const gridBefore = { beats: GRID.map((b) => ({ ...b, ms: b.ms + 46 })), moveMs: 46 }
    follow({ gridBefore, gridBeforeShown: gridBeforeShown() })
    for (const id of ['cue-detail-grid-before-layer', 'cue-detail-grid-shift'])
      expect(screen.getByTestId(id)).toHaveClass(
        'transition-opacity',
        'duration-200',
        'ease-standard',
        'data-[shown=true]:transition-none',
        'data-[shown=false]:opacity-0',
        'motion-reduce:transition-none',
      )
  })

  // The editor mounts anew on opening the track, coming back to it, full screen and folding:
  // a layer put in the page shown and hidden a moment later faded out over the new grid each
  // time, as if Cuadrar had just laid it. Each comes in already as it is to be seen.
  it('puts the grid before in the page already hidden, with the editor opened or the grid before come in later', () => {
    const insertedAs: (string | undefined)[] = []
    const record = (into: Node, node: Node) => {
      if (!into.isConnected || !(node instanceof HTMLElement)) return
      for (const id of ['cue-detail-grid-before-layer', 'cue-detail-grid-shift']) {
        const el = node.matches(`[data-testid="${id}"]`)
          ? node
          : node.querySelector<HTMLElement>(`[data-testid="${id}"]`)
        if (el) insertedAs.push(el.dataset.shown)
      }
    }
    const append = Node.prototype.appendChild
    const insert = Node.prototype.insertBefore
    vi.spyOn(Node.prototype, 'appendChild').mockImplementation(function <T extends Node>(
      this: Node,
      node: T,
    ): T {
      record(this, node)
      return append.call(this, node) as T
    })
    vi.spyOn(Node.prototype, 'insertBefore').mockImplementation(function <T extends Node>(
      this: Node,
      node: T,
      child: Node | null,
    ): T {
      record(this, node)
      return insert.call(this, node, child) as T
    })
    const gridBefore = { beats: GRID.map((b) => ({ ...b, ms: b.ms + 46 })), moveMs: 46 }
    const shown = gridBeforeShown()
    follow({ gridBefore, gridBeforeShown: shown })
    expect(insertedAs).toEqual(['false', 'false'])
    cleanup()
    insertedAs.length = 0
    const { rerender } = setup({ gridBeforeShown: shown })
    rerender({ gridBefore, gridBeforeShown: shown })
    expect(insertedAs).toEqual(['false', 'false'])
  })

  // The figure stays put in its corner as the wave slides under it, so no tick moves it.
  it('keeps the figure of the move out of the sliding layers', () => {
    const gridBefore = { beats: GRID.map((b) => ({ ...b, ms: b.ms + 46 })), moveMs: 46 }
    const { layers } = follow({ exactWhenPaused: true, playing: true, gridBefore })
    const label = screen.getByTestId('cue-detail-grid-shift')
    for (const layer of layers()) expect(layer).not.toContainElement(label)
  })

  // Slid, the window drawn is the one the playhead had when it was last drawn: a click read
  // against it placed the cue up to half a window away from the bar under the pointer.
  it('places on the bar under a click as the wave stands now, though it slid since it was drawn', () => {
    const onPlace = vi.fn<(ms: number) => void>()
    const { tick } = follow({ exactWhenPaused: true, playing: true, onPlace })
    tick(bar(36))
    const stage = screen.getByTestId('cue-detail')
    fireEvent.mouseDown(stage, { button: 0, clientX: 200 })
    fireEvent.mouseUp(window, { clientX: 200 })
    expect(onPlace).toHaveBeenCalledWith(bar(36))
  })

  // A jump moves the anchor at once and draws the wave on the next render: a press in between
  // was read against the new anchor and the old window, and landed away from the bar under it.
  it('places on the bar under a click made after a jump and before the wave is drawn again', () => {
    const onPlace = vi.fn<(ms: number) => void>()
    const { head, tick } = follow({ exactWhenPaused: true, playing: true, onPlace })
    tick(bar(36))
    head.set(bar(100))
    const stage = screen.getByTestId('cue-detail')
    fireEvent.mouseDown(stage, { button: 0, clientX: 200 })
    fireEvent.mouseUp(window, { clientX: 200 })
    expect(onPlace).toHaveBeenCalledWith(bar(36))
  })

  it('steps a playing wave by device pixels, as it does when the parent draws every frame', () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const { tick, shift } = follow({ playing: true })
    tick(bar(32) + 10)
    expect(shift() * 2).toBeCloseTo(Math.round(shift() * 2), 6)
    vi.unstubAllGlobals()
  })

  it('draws the window again around the playhead when the zoom changes while paused after the playhead drifted', () => {
    const head = playheadStore(bar(32))
    const props = {
      source: null,
      grid: GRID,
      cues: [],
      selected: null,
      head,
      quantize: 'bar' as const,
      onScrub: vi.fn(),
      onZoom: vi.fn(),
    }
    const view = render(<CueWaveDetail {...props} bars={16} />)
    act(() => head.set(bar(32) + SPAN * 0.45))
    view.rerender(<CueWaveDetail {...props} bars={4} />)
    const layer = screen.getAllByTestId('cue-detail-layer')[0]
    expect(Number.parseFloat(layer.style.transform.replace('translateX(', ''))).toBeCloseTo(0)
    const shown = screen.getAllByTestId('cue-detail-bar').map((b) => Number(b.dataset.ms))
    const playhead = bar(32) + SPAN * 0.45
    expect(shown.some((ms) => Math.abs(ms - playhead) <= bar(1))).toBe(true)
  })

  it('follows the playhead of the track loaded next, and lets go of the one it leaves', () => {
    const first = playheadStore(bar(32))
    const second = playheadStore(bar(100))
    const props = {
      source: null,
      grid: GRID,
      cues: [],
      selected: null,
      quantize: 'bar' as const,
      bars: 16,
      onScrub: vi.fn(),
      onZoom: vi.fn(),
    }
    const view = render(<CueWaveDetail {...props} head={first} />)
    view.rerender(<CueWaveDetail {...props} head={second} />)
    const shift = () =>
      Number.parseFloat(
        screen.getAllByTestId('cue-detail-layer')[0].style.transform.replace('translateX(', ''),
      )
    expect(screen.getAllByTestId('cue-detail-bar').map((b) => Number(b.dataset.ms))).toContain(
      bar(100),
    )
    act(() => first.set(bar(33)))
    expect(shift()).toBeCloseTo(0)
    act(() => second.set(bar(100) + 1000))
    expect(shift()).toBeCloseTo(-(1000 / SPAN) * WIDTH, 6)
    view.unmount()
    expect(() => second.set(bar(101))).not.toThrow()
  })

  it('goes back to the start of a loop without a gap', () => {
    const { renders, tick, shift } = follow()
    tick(bar(32) + SPAN * 0.3)
    tick(bar(32))
    expect(renders).not.toHaveBeenCalled()
    expect(shift()).toBeCloseTo(0)
    tick(bar(32) + SPAN * 0.9)
    tick(bar(32) + 10)
    expect(shift()).toBeCloseTo(0)
    tick(bar(32) + 20)
    expect(shift()).toBeCloseTo(-(10 / SPAN) * WIDTH, 6)
  })

  it('slides by the new width after a resize', () => {
    let resized: ResizeObserverCallback = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          resized = cb
        }
        observe() {}
        disconnect() {}
      },
    )
    const { tick, shift } = follow()
    act(() =>
      resized(
        [{ contentRect: { width: 800, height: 160 } } as ResizeObserverEntry],
        {} as ResizeObserver,
      ),
    )
    tick(bar(32) + 1000)
    expect(shift()).toBeCloseTo(-(1000 / SPAN) * 800, 6)
    vi.unstubAllGlobals()
  })

  it('pins a mark entering from the edge about 6 px inside it, as the still wave does, and hides it beyond', () => {
    const cue = { key: 'a', ms: bar(32) + SPAN / 2 + 2000, kind: 1, color: null, pending: false }
    const { renders, tick } = follow({ cues: [cue] })
    const mark = () => screen.getByTestId('cue-detail-hot-A')
    expect(mark().style.display).toBe('none')
    tick(bar(32) + 1500)
    expect(mark().style.display).toBe('none')
    tick(bar(32) + 2500)
    expect(mark().style.display).toBe('')
    expect(mark().style.left).toMatch(/^clamp\(.*6px.*calc\(100% - 6px\)\)$/)
    expect(renders).not.toHaveBeenCalled()
  })

  it('scrubs from the live playhead, not from the one it was drawn with', () => {
    const onScrub = vi.fn()
    const { tick } = follow({ onScrub })
    tick(bar(32) + 3000)
    fireEvent.wheel(screen.getByTestId('cue-detail'), { deltaX: 100, deltaY: 0 })
    expect(onScrub.mock.calls[0][0]).toBeGreaterThan(bar(32) + 3000)
  })
})

// Cuadrar lays a grid tens of times a day: the new lines slide from where the old ones stood, by
// the few pixels the fit moved them, so the eye sees where they went without the motion asking
// for it. Only an action that lays the fit moves them, and only their own layer moves.
describe('CueWaveDetail laying the grid Cuadrar fitted', () => {
  const PX_PER_MS = 400 / (16 * 2000)
  const later = (by: number) => GRID.map((b) => ({ ...b, ms: b.ms + by }))
  const TRANSITION =
    'transform var(--duration-state) var(--ease-standard), opacity var(--duration-state) var(--ease-standard)'
  const live = () => screen.getByTestId('cue-detail-grid-live')
  // The style the lines start from is the one the browser lays out before the transition is set.
  const startOf = () => {
    const el = live()
    const starts: { transform: string; opacity: string; transition: string }[] = []
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
      starts.push({
        transform: el.style.transform,
        opacity: el.style.opacity,
        transition: el.style.transition,
      })
      return {
        left: 0,
        top: 0,
        width: 400,
        height: 160,
        right: 400,
        bottom: 160,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }
    })
    return starts
  }
  const movedPx = (transform: string) =>
    Number.parseFloat(transform.replace('translateX(', '').replace('px)', ''))
  // As the editor does: the fit is laid in one commit and told in the same commit's layout phase.
  function Laying({
    grid,
    before,
    shown,
    bars = 16,
    quiet = false,
    over = {},
  }: {
    grid: { ms: number; beat: number }[]
    before: { ms: number; beat: number }[]
    shown: ReturnType<typeof gridBeforeShown>
    bars?: number
    quiet?: boolean
    over?: Partial<React.ComponentProps<typeof CueWaveDetail>>
  }) {
    // biome-ignore lint/correctness/useExhaustiveDependencies: each new grid is a fit laid, as the editor tells it, unless it is a hand edit.
    useLayoutEffect(() => {
      if (!quiet) shown.flash()
    }, [grid, shown])
    return (
      <CueWaveDetail
        source={null}
        grid={grid}
        cues={[{ key: 'a', ms: bar(33), kind: 1, color: null, pending: false }]}
        selected={null}
        playheadMs={bar(32)}
        bars={bars}
        quantize="bar"
        onScrub={vi.fn()}
        onZoom={vi.fn()}
        gridBefore={{ beats: before, moveMs: null }}
        gridBeforeShown={shown}
        {...over}
      />
    )
  }
  const still = (
    over: Partial<React.ComponentProps<typeof CueWaveDetail>> = {},
    shown = gridBeforeShown(),
  ) => {
    const props = {
      source: null,
      grid: GRID,
      cues: [],
      selected: null,
      playheadMs: bar(32),
      bars: 16,
      quantize: 'bar' as const,
      onScrub: vi.fn(),
      onZoom: vi.fn(),
      gridBefore: { beats: later(46), moveMs: 46 },
      gridBeforeShown: shown,
      ...over,
    }
    const view = render(<CueWaveDetail {...props} />)
    return {
      shown,
      rerender: (next: Partial<React.ComponentProps<typeof CueWaveDetail>>) =>
        view.rerender(<CueWaveDetail {...props} {...next} />),
    }
  }

  it('holds the new grid’s beats and bars and nothing else of the wave', () => {
    render(<Laying grid={GRID} before={later(46)} shown={gridBeforeShown()} bars={8} />)
    for (const id of ['cue-detail-beat', 'cue-detail-bar'])
      for (const line of screen.getAllByTestId(id)) expect(live()).toContainElement(line)
    for (const line of screen.getAllByTestId('cue-detail-grid-before'))
      expect(live()).not.toContainElement(line)
    expect(live()).not.toContainElement(screen.getByTestId('cue-detail-hot-A'))
    expect(live()).not.toContainElement(screen.getByTestId('cue-detail').querySelector('canvas'))
  })

  it('slides the new lines from where the old grid stood to their place, on transform alone', () => {
    const shown = gridBeforeShown()
    const { rerender } = render(<Laying grid={GRID} before={later(46)} shown={shown} />)
    const starts = startOf()
    rerender(<Laying grid={later(46)} before={GRID} shown={shown} />)
    expect(starts).toHaveLength(1)
    expect(movedPx(starts[0].transform)).toBeCloseTo(-46 * PX_PER_MS, 6)
    expect(starts[0]).toMatchObject({ opacity: '', transition: '' })
    expect(live()).toHaveAttribute('data-laid', 'slide')
    expect(live().style.transition).toBe(TRANSITION)
    expect(live().style.transform).toBe('')
    expect(live().style.willChange).toBe('transform')
  })

  // Nothing of the motion is left on the layer: no transform, and no layer the GPU keeps for good.
  it('leaves the lines with no transform, transition or will-change once the slide ends', () => {
    const shown = gridBeforeShown()
    const { rerender } = render(<Laying grid={GRID} before={GRID} shown={shown} />)
    rerender(<Laying grid={later(46)} before={GRID} shown={shown} />)
    expect(live()).toHaveAttribute('data-laid', 'slide')
    fireEvent.transitionEnd(live())
    expect(live()).not.toHaveAttribute('data-laid')
    expect(live().getAttribute('style') ?? '').toBe('')
  })

  // A press halfway through the last slide goes on from where the lines are on screen.
  it('goes on from where the lines are when a grid is laid again halfway', () => {
    const shown = gridBeforeShown()
    const { rerender } = render(<Laying grid={GRID} before={GRID} shown={shown} />)
    rerender(<Laying grid={later(46)} before={GRID} shown={shown} />)
    const el = live()
    expect(el).toHaveAttribute('data-laid', 'slide')
    const real = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((of, pseudo) =>
      of === el && el.dataset.laid
        ? ({ transform: 'matrix(1, 0, 0, 1, 0.3, 0)', opacity: '1' } as CSSStyleDeclaration)
        : real(of, pseudo),
    )
    const starts = startOf()
    rerender(<Laying grid={later(80)} before={later(46)} shown={shown} />)
    expect(movedPx(starts[0].transform)).toBeCloseTo(-34 * PX_PER_MS + 0.3, 6)
    expect(live()).toHaveAttribute('data-laid', 'slide')
  })

  // ⌘Z back onto a fit after the DJ moved its grid by hand lays the fit again, and its lines
  // jumped back to the grid the fit replaced to slide the whole way from there, past where they
  // stood. They go from the lines on screen.
  it('slides from the lines on screen, not the grid the fit replaced, when an undo lays it again', () => {
    const shown = gridBeforeShown()
    const { rerender } = render(<Laying grid={GRID} before={GRID} shown={shown} quiet />)
    rerender(<Laying grid={later(46)} before={GRID} shown={shown} />)
    fireEvent.transitionEnd(live())
    rerender(<Laying grid={later(166)} before={GRID} shown={shown} quiet />)
    const starts = startOf()
    rerender(<Laying grid={later(46)} before={GRID} shown={shown} />)
    expect(starts).toHaveLength(1)
    expect(movedPx(starts[0].transform)).toBeCloseTo(120 * PX_PER_MS, 6)
    expect(live()).toHaveAttribute('data-laid', 'slide')
  })

  // An Accept under a quick review lays the very grid the proposal already drew.
  it('moves nothing where the lines drawn before are the grid laid', () => {
    const shown = gridBeforeShown()
    const { rerender } = render(<Laying grid={later(46)} before={GRID} shown={shown} quiet />)
    rerender(<Laying grid={later(46).map((b) => ({ ...b }))} before={GRID} shown={shown} />)
    expect(live()).not.toHaveAttribute('data-laid')
    expect(live().getAttribute('style') ?? '').toBe('')
  })

  // While the track plays the wave slides outside React: laying the grid is no reason to draw
  // it again, nor is the end of the slide.
  it('lays the grid on a playing wave with no render of its own', () => {
    const shown = gridBeforeShown()
    const head = playheadStore(bar(32))
    const renders = vi.fn()
    const tree = (grid: { ms: number; beat: number }[], quiet: boolean) => (
      <Profiler id="laid" onRender={renders}>
        <Laying
          grid={grid}
          before={GRID}
          shown={shown}
          quiet={quiet}
          over={{ head, playing: true, exactWhenPaused: true }}
        />
      </Profiler>
    )
    const { rerender } = render(tree(GRID, true))
    renders.mockClear()
    rerender(tree(later(46), true))
    const handEdit = renders.mock.calls.length
    rerender(tree(GRID, true))
    renders.mockClear()
    rerender(tree(later(46), false))
    expect(live()).toHaveAttribute('data-laid', 'slide')
    expect(screen.getAllByTestId('cue-detail-layer')[0]).toContainElement(live())
    expect(screen.getAllByTestId('cue-detail-layer')[0].style.transform).not.toContain('0.575')
    expect(renders).toHaveBeenCalledTimes(handEdit)
    renders.mockClear()
    act(() => head.set(bar(32) + 16))
    fireEvent.transitionEnd(live())
    expect(renders).not.toHaveBeenCalled()
  })

  // A new tempo opens the lines like a fan: no one slide carries each to its place.
  it('fades in a grid whose lines part from the old ones, with no slide', () => {
    const shown = gridBeforeShown()
    const fanned = GRID.map((b) => ({ ...b, ms: b.ms * 1.01 }))
    const { rerender } = render(<Laying grid={GRID} before={GRID} shown={shown} />)
    const starts = startOf()
    rerender(<Laying grid={fanned} before={GRID} shown={shown} />)
    expect(starts).toEqual([{ transform: '', opacity: '0.4', transition: '' }])
    expect(live()).toHaveAttribute('data-laid', 'fade')
    expect(live().style.transition).toBe(TRANSITION)
    expect(live().style.opacity).toBe('')
    expect(live().style.willChange).toBe('')
  })

  it('fades in a grid that moved more than a slide carries', () => {
    const shown = gridBeforeShown()
    const { rerender } = render(<Laying grid={GRID} before={GRID} shown={shown} bars={1} />)
    const starts = startOf()
    rerender(<Laying grid={later(200)} before={GRID} shown={shown} bars={1} />)
    expect(starts).toEqual([{ transform: '', opacity: '0.4', transition: '' }])
  })

  it('only fades where the DJ asked for less motion', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    )
    try {
      const shown = gridBeforeShown()
      const { rerender } = render(<Laying grid={GRID} before={later(46)} shown={shown} />)
      const starts = startOf()
      rerender(<Laying grid={later(46)} before={GRID} shown={shown} />)
      expect(starts).toEqual([{ transform: '', opacity: '0.4', transition: '' }])
      expect(live()).toHaveAttribute('data-laid', 'fade')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  // Opening the editor, another track, a zoom or the DJ's own move of the grid lays no fit.
  it('moves nothing as the wave opens, zooms or the grid changes by hand', () => {
    const { rerender } = still()
    const watch = new MutationObserver(() => {})
    watch.observe(live(), { attributes: true, attributeFilter: ['data-laid', 'style'] })
    rerender({ bars: 8 })
    rerender({ grid: later(10) })
    rerender({ playheadMs: bar(40) })
    expect(watch.takeRecords()).toEqual([])
    watch.disconnect()
    expect(live()).not.toHaveAttribute('data-laid')
    expect(live().getAttribute('style') ?? '').toBe('')
  })

  // A transition that changes nothing never ends, and would leave the layer marked as moving.
  it('marks nothing where the fit moved no line on screen', () => {
    const shown = gridBeforeShown()
    const offScreen = GRID.map((b) => (b.ms > bar(100) ? { ...b, ms: b.ms + 46 } : b))
    const { rerender } = render(<Laying grid={GRID} before={GRID} shown={shown} quiet />)
    rerender(<Laying grid={offScreen} before={later(46)} shown={shown} />)
    expect(live()).not.toHaveAttribute('data-laid')
    expect(live().getAttribute('style') ?? '').toBe('')
  })

  // Cuadrar's own save mounts the editor anew a moment into the slide: the new wave goes on with
  // it from where it is by the time gone, neither starting it over nor jumping to the end.
  const mountedAnew = () => {
    const starts: { transform: string; transition: string }[] = []
    const rect = Element.prototype.getBoundingClientRect.call(document.body)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this instanceof HTMLElement && this.dataset.testid === 'cue-detail-grid-live')
        starts.push({ transform: this.style.transform, transition: this.style.transition })
      return rect
    })
    return starts
  }
  const slidOnce = (shown: ReturnType<typeof gridBeforeShown>) => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    const view = render(<Laying grid={GRID} before={GRID} shown={shown} />)
    view.rerender(<Laying grid={later(46)} before={GRID} shown={shown} />)
    expect(live()).toHaveAttribute('data-laid', 'slide')
    return view
  }
  it('goes on with the slide from where it is when the wave mounts anew halfway', () => {
    const shown = gridBeforeShown()
    slidOnce(shown).unmount()
    vi.spyOn(Date, 'now').mockReturnValue(1_000_080)
    const starts = mountedAnew()
    render(<Laying grid={later(46).map((b) => ({ ...b }))} before={GRID} shown={shown} quiet />)
    expect(starts).toHaveLength(1)
    expect(movedPx(starts[0].transform)).toBeCloseTo(-46 * PX_PER_MS, 6)
    expect(starts[0].transition).toBe('')
    expect(live()).toHaveAttribute('data-laid', 'slide')
    expect(live().style.transition).toBe(
      'transform var(--duration-state) var(--ease-standard) -80ms, opacity var(--duration-state) var(--ease-standard) -80ms',
    )
    expect(live().style.transform).toBe('')
    fireEvent.transitionEnd(live())
    expect(live().getAttribute('style') ?? '').toBe('')
    cleanup()
    render(<Laying grid={later(46)} before={GRID} shown={shown} quiet />)
    expect(live()).not.toHaveAttribute('data-laid')
  })

  it('mounts anew with the lines in place once the slide is over, or on another grid', () => {
    for (const [at, grid] of [
      [1_000_200, later(46)],
      [1_000_080, later(80)],
    ] as const) {
      const shown = gridBeforeShown()
      slidOnce(shown).unmount()
      vi.spyOn(Date, 'now').mockReturnValue(at)
      render(<Laying grid={grid} before={GRID} shown={shown} quiet />)
      expect(live()).not.toHaveAttribute('data-laid')
      expect(live().getAttribute('style') ?? '').toBe('')
      cleanup()
    }
  })

  // A save read back, a busy button or anything else that draws the wave again with the very
  // lines on screen lays nothing and stops nothing.
  it('lets the slide run on through a redraw of the very lines it moves', () => {
    const shown = gridBeforeShown()
    const view = slidOnce(shown)
    const style = live().getAttribute('style')
    view.rerender(
      <Laying grid={later(46).map((b) => ({ ...b }))} before={GRID} shown={shown} quiet />,
    )
    expect(live()).toHaveAttribute('data-laid', 'slide')
    expect(live().getAttribute('style')).toBe(style)
  })

  // A hand move or a zoom halfway through a slide puts the lines where they belong at once: a
  // slide meant for another grid or another zoom would carry them past it.
  it('stops a slide where a hand edit or a zoom comes halfway', () => {
    for (const next of [{ grid: later(56) }, { bars: 8 }]) {
      const shown = gridBeforeShown()
      const { rerender } = render(<Laying grid={GRID} before={GRID} shown={shown} />)
      rerender(<Laying grid={later(46)} before={GRID} shown={shown} />)
      expect(live()).toHaveAttribute('data-laid', 'slide')
      rerender(<Laying grid={later(46)} before={GRID} shown={shown} quiet {...next} />)
      expect(live()).not.toHaveAttribute('data-laid')
      expect(live().getAttribute('style') ?? '').toBe('')
      cleanup()
    }
  })
})
