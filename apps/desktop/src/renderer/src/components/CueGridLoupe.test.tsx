// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CueGridLoupe } from './CueGridLoupe'

const source = { fine: { levels: new Uint8Array(2000).fill(200), perSecond: 1000, startMs: 0 } }

afterEach(() => vi.restoreAllMocks())

describe('CueGridLoupe', () => {
  it('is a 168 by 104 box that never takes pointer events, so the drag underneath is not interrupted', () => {
    render(<CueGridLoupe source={source} centreMs={1000} lineMs={1000} tone="beat" />)
    const box = screen.getByTestId('cue-grid-loupe')
    expect(box.style.width).toBe('168px')
    expect(box.style.height).toBe('104px')
    expect(box).toHaveAttribute('aria-hidden', 'true')
    expect(box.style.pointerEvents).toBe('none')
  })

  it('puts the line where its time falls in the 90 ms around the centre', () => {
    render(<CueGridLoupe source={source} centreMs={1000} lineMs={1009} tone="beat" />)
    const line = screen.getByTestId('cue-grid-loupe-line')
    expect(Number.parseFloat(line.style.left)).toBeCloseTo(((1009 - 955) / 90) * 100, 5)
  })

  it('tells the tone of the line, so the first beat of a bar stays red', () => {
    render(<CueGridLoupe source={source} centreMs={1000} lineMs={1000} tone="bar" />)
    expect(screen.getByTestId('cue-grid-loupe-line')).toHaveAttribute('data-tone', 'bar')
  })

  it('paints the 90 ms around the centre one column per device pixel', () => {
    const fillRect = vi.fn()
    const fake = { clearRect: vi.fn(), fillRect, setTransform: vi.fn(), fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
    render(<CueGridLoupe source={source} centreMs={1000} lineMs={1000} tone="beat" />)
    const canvas = screen.getByTestId('cue-grid-loupe').querySelector('canvas') as HTMLCanvasElement
    expect(canvas.width).toBe(168 * (window.devicePixelRatio || 1))
    expect(fillRect.mock.calls).toHaveLength(canvas.width * 2)
  })
})
