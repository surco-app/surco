// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { THUMB_PX, useGrabbedRange } from './useGrabbedRange'

function Fader({ onValue }: { onValue: (v: number) => void }): React.JSX.Element {
  const grabbed = useGrabbedRange({
    min: 0,
    max: 100,
    thumbPx: THUMB_PX.cross,
    axis: 'x',
    onValue,
  })
  return (
    <input
      type="range"
      data-testid="fader"
      min={0}
      max={100}
      value={50}
      {...grabbed}
      onChange={() => {}}
    />
  )
}

const press = (type: string, el: HTMLElement, at: { clientX?: number; buttons?: number } = {}) =>
  fireEvent(
    el,
    new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, ...at }),
  )

function setup() {
  const onValue = vi.fn<(v: number) => void>()
  render(<Fader onValue={onValue} />)
  const input = screen.getByTestId('fader')
  input.getBoundingClientRect = () => new DOMRect(0, 0, 200, 18)
  return { onValue, input }
}

beforeEach(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn()
  HTMLElement.prototype.releasePointerCapture = vi.fn()
})
afterEach(cleanup)

describe('useGrabbedRange', () => {
  // A handle in hand that the pointer stopped holding (released outside the window, taken by
  // another capture, a cancelled touch) must let go, or the fader follows the mouse for ever.
  it.each([
    ['is released', 'pointerup'],
    ['is cancelled', 'pointercancel'],
    ['loses its capture', 'lostpointercapture'],
  ])('lets go of the handle when the pointer %s', (_, end) => {
    const { onValue, input } = setup()
    press('pointerdown', input, { clientX: 100 })
    press('pointermove', input, { clientX: 110 })
    expect(onValue).toHaveBeenCalledTimes(1)
    press(end, input)
    press('pointermove', input, { clientX: 140 })
    expect(onValue).toHaveBeenCalledTimes(1)
  })

  it('ignores a move with no button down and lets go', () => {
    const { onValue, input } = setup()
    press('pointerdown', input, { clientX: 100 })
    press('pointermove', input, { clientX: 130, buttons: 0 })
    press('pointermove', input, { clientX: 140 })
    expect(onValue).not.toHaveBeenCalled()
  })

  // Pointer moves come at the pointer's rate, far more often than the value changes: the
  // tempo re-anchors and the mix publishes on every call.
  it('sends a value only when it changes', () => {
    const { onValue, input } = setup()
    press('pointerdown', input, { clientX: 100 })
    press('pointermove', input, { clientX: 100.2 })
    press('pointermove', input, { clientX: 100.4 })
    expect(onValue).toHaveBeenCalledTimes(1)
    press('pointermove', input, { clientX: 120 })
    expect(onValue).toHaveBeenCalledTimes(2)
  })

  // A finger or a worn mouse lands a few pixels off the handle.
  it('takes the handle a few pixels off its edge, and not far from it', () => {
    const near = setup()
    expect(press('pointerdown', near.input, { clientX: 100 + 5 + 5 })).toBe(false)
    press('pointermove', near.input, { clientX: 130 })
    expect(near.onValue).toHaveBeenCalled()
    cleanup()
    const far = setup()
    press('pointerdown', far.input, { clientX: 100 + 5 + 12 })
    press('pointermove', far.input, { clientX: 130 })
    expect(far.onValue).not.toHaveBeenCalled()
  })

  it('leaves the keyboard to the input', () => {
    const { input } = setup()
    expect(fireEvent.keyDown(input, { key: 'ArrowRight' })).toBe(true)
    expect(fireEvent.keyDown(input, { key: 'Home' })).toBe(true)
  })
})

describe('the faders in the stylesheet', () => {
  const css = readFileSync(join(__dirname, '../index.css'), 'utf8')
  const rule = (selector: string): string =>
    css.slice(css.indexOf(`${selector} {`), css.indexOf('}', css.indexOf(`${selector} {`)))

  // A finger on a fader would scroll the page instead of moving it.
  it('keeps touch from scrolling under a fader', () => {
    expect(rule('.mix-range')).toContain('touch-action: none')
  })

  // The grab is measured against the handle's size: the sizes live in one place each, so a
  // restyled handle cannot leave the hook looking for it where it no longer is.
  it('draws each handle the size the hook looks for', () => {
    expect(rule('.mix-range::-webkit-slider-thumb')).toContain(`width: ${THUMB_PX.cross}px`)
    // One cap for every upright fader: the tempo's is no smaller than a channel's.
    expect(rule('.mix-range-vertical::-webkit-slider-thumb')).toContain(
      `height: ${THUMB_PX.upright}px`,
    )
    expect(rule('.mix-range-vertical::-webkit-slider-thumb')).toContain('width: 28px')
  })
})
