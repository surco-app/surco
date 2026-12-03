// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CueGridLoupe } from './CueGridLoupe'

const source = { fine: { levels: new Uint8Array(2000).fill(200), perSecond: 1000, startMs: 0 } }

afterEach(() => vi.restoreAllMocks())

describe('CueGridLoupe', () => {
  it('is a 168 by 104 box that never takes pointer events, so the drag underneath is not interrupted', () => {
    render(
      <CueGridLoupe source={source} centreMs={1000} lineMs={1000} tone="beat" snapped={false} />,
    )
    const box = screen.getByTestId('cue-grid-loupe')
    expect(box.style.width).toBe('168px')
    expect(box.style.height).toBe('104px')
    expect(box).toHaveAttribute('aria-hidden', 'true')
    expect(box.style.pointerEvents).toBe('none')
  })

  it('puts the line where its time falls in the 90 ms around the centre', () => {
    render(
      <CueGridLoupe source={source} centreMs={1000} lineMs={1009} tone="beat" snapped={false} />,
    )
    const line = screen.getByTestId('cue-grid-loupe-line')
    expect(Number.parseFloat(line.style.left)).toBeCloseTo(((1009 - 955) / 90) * 100, 5)
  })

  it('tells the tone of the line, so the first beat of a bar stays red', () => {
    render(
      <CueGridLoupe source={source} centreMs={1000} lineMs={1000} tone="bar" snapped={false} />,
    )
    expect(screen.getByTestId('cue-grid-loupe-line')).toHaveAttribute('data-tone', 'bar')
  })

  it('paints the 90 ms around the centre one column per device pixel', () => {
    const fillRect = vi.fn()
    const fake = { clearRect: vi.fn(), fillRect, setTransform: vi.fn(), fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
    render(
      <CueGridLoupe source={source} centreMs={1000} lineMs={1000} tone="beat" snapped={false} />,
    )
    const canvas = screen.getByTestId('cue-grid-loupe').querySelector('canvas') as HTMLCanvasElement
    expect(canvas.width).toBe(168 * (window.devicePixelRatio || 1))
    expect(fillRect.mock.calls).toHaveLength(canvas.width * 2)
  })

  describe('scale', () => {
    const heights = (level: number): number[] => {
      const fillRect = vi.fn()
      const fake = { clearRect: vi.fn(), fillRect, setTransform: vi.fn(), fillStyle: '' }
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake as never)
      const quiet = {
        fine: { levels: new Uint8Array(2000).fill(level), perSecond: 1000, startMs: 0 },
      }
      render(
        <CueGridLoupe source={quiet} centreMs={1000} lineMs={1000} tone="beat" snapped={false} />,
      )
      return fillRect.mock.calls.map((call) => call[3] as number)
    }

    it('fills most of the box with the highest peak of its own window, however quiet the track, so a kick is not a few pixels', () => {
      const canvas = (dpr: number) => 104 * dpr
      const tall = Math.max(...heights(40))
      expect(tall).toBeCloseTo(0.8 * canvas(window.devicePixelRatio || 1), 5)
    })

    it('does not blow near silence up to full height, which would show the noise as a kick', () => {
      const tall = Math.max(...heights(5))
      expect(tall).toBeLessThan(0.2 * 104 * (window.devicePixelRatio || 1))
    })
  })

  it('shows a snapped line on the box itself, so a red bar line can still say the magnet holds it', () => {
    render(<CueGridLoupe source={source} centreMs={1000} lineMs={1000} tone="bar" snapped />)
    const box = screen.getByTestId('cue-grid-loupe')
    expect(box).toHaveAttribute('data-snapped', 'true')
    expect(box.style.borderColor).toBe('var(--color-good)')
    expect(screen.getByTestId('cue-grid-loupe-line')).toHaveAttribute('data-tone', 'bar')
  })

  it('has no snapped mark nor green border when the line is free, and keeps the same size', () => {
    render(
      <CueGridLoupe source={source} centreMs={1000} lineMs={1000} tone="bar" snapped={false} />,
    )
    const box = screen.getByTestId('cue-grid-loupe')
    expect(box).not.toHaveAttribute('data-snapped')
    expect(box.style.borderColor).toBe('transparent')
    expect(box.style.width).toBe('168px')
  })
})
