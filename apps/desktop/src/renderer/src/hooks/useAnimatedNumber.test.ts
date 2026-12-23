// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAnimatedNumber } from './useAnimatedNumber'

const MS = 240

let frames: Map<number, FrameRequestCallback>

beforeEach(() => {
  frames = new Map()
  let nextFrame = 1
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextFrame++
    frames.set(id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function frameAt(now: number): void {
  act(() => {
    const pending = [...frames.values()]
    frames.clear()
    for (const frame of pending) frame(now)
  })
}

function mount(initial: number) {
  const seen: number[] = []
  const hook = renderHook(
    ({ target }: { target: number }) => {
      const value = useAnimatedNumber(target, MS)
      seen.push(value)
      return value
    },
    { initialProps: { target: initial } },
  )
  return { ...hook, seen }
}

describe('useAnimatedNumber', () => {
  // A track opened with an option already on shows its result; growing into it would
  // look like a change nobody made.
  it('starts at the target without animating', () => {
    const { result } = mount(4.5)
    expect(result.current).toBe(4.5)
    expect(frames.size).toBe(0)
  })

  it('travels to a new target and lands exactly on it', () => {
    const { result, rerender } = mount(0)
    rerender({ target: 10 })
    expect(result.current).toBe(0)
    frameAt(1000)
    frameAt(1000 + MS / 4)
    expect(result.current).toBeGreaterThan(0)
    expect(result.current).toBeLessThan(10)
    frameAt(1000 + MS)
    expect(result.current).toBe(10)
    expect(frames.size).toBe(0)
  })

  // Options get clicked faster than the animation: restarting from the abandoned target
  // would make the wave jump to a result that was never on screen.
  it('turns back from the value on screen when retargeted halfway', () => {
    const { result, rerender, seen } = mount(0)
    rerender({ target: 10 })
    frameAt(1000)
    frameAt(1049)
    const halfway = result.current
    expect(halfway).toBeGreaterThan(4)
    expect(halfway).toBeLessThanOrEqual(5)

    seen.length = 0
    rerender({ target: 0 })
    frameAt(1066)
    frameAt(1082)
    expect(seen[0]).toBeLessThanOrEqual(5)
    frameAt(1066 + MS)
    expect(Math.max(...seen)).toBeLessThanOrEqual(halfway)
    expect(result.current).toBe(0)
  })

  it('is at the new target at once when given no time, even halfway through', () => {
    const seen: number[] = []
    const { rerender } = renderHook(
      ({ target, ms }: { target: number; ms: number }) => seen.push(useAnimatedNumber(target, ms)),
      { initialProps: { target: 0, ms: MS } },
    )
    rerender({ target: 10, ms: MS })
    frameAt(1000)
    frameAt(1049)
    rerender({ target: 10, ms: 0 })
    expect(seen.at(-1)).toBe(10)
    expect(frames.size).toBe(0)
  })

  // Closing the section mid-way must not leave a loop writing to a component that is gone.
  it('leaves no frame pending when unmounted halfway', () => {
    const { rerender, unmount } = mount(0)
    rerender({ target: 10 })
    frameAt(1000)
    frameAt(1049)
    expect(frames.size).toBe(1)
    unmount()
    expect(frames.size).toBe(0)
  })

  it('shows the target at once when motion is to be reduced', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const { result, rerender } = mount(0)
    rerender({ target: 10 })
    expect(result.current).toBe(10)
    expect(frames.size).toBe(0)
  })
})
