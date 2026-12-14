// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { Knob } from './Knob'

afterEach(cleanup)

// jsdom has no PointerEvent: a mouse event under the pointer's name carries the coordinates.
const pointer = (type: string, el: HTMLElement, clientY: number) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, clientY, button: 0 }))

function renderKnob(value = 0.5) {
  const onChange = vi.fn()
  render(
    <Knob testid="knob" label="HI" name="HI, deck A" value={value} topDb={6} onChange={onChange} />,
  )
  return { onChange, knob: screen.getByTestId('knob') }
}

describe('Knob', () => {
  // A mixer knob is turned by dragging up and down, as on every DJ app: up turns it right.
  it('turns right as the pointer drags up and left as it drags down', () => {
    const { onChange, knob } = renderKnob(0.5)
    pointer('pointerdown', knob, 200)
    pointer('pointermove', knob, 170)
    expect(onChange.mock.lastCall?.[0]).toBeGreaterThan(0.5)
    pointer('pointermove', knob, 260)
    expect(onChange.mock.lastCall?.[0]).toBeLessThan(0.5)
    pointer('pointerup', knob, 260)
    onChange.mockClear()
    pointer('pointermove', knob, 100)
    expect(onChange).not.toHaveBeenCalled()
  })

  // Dragged past its end the knob stops there, as a real one does.
  it('stops at either end', () => {
    const { onChange, knob } = renderKnob(0.9)
    pointer('pointerdown', knob, 200)
    pointer('pointermove', knob, -2000)
    expect(onChange).toHaveBeenLastCalledWith(1)
    pointer('pointermove', knob, 4000)
    expect(onChange).toHaveBeenLastCalledWith(0)
  })

  // Stepping by 0.05 piles up float error (0.5 down ten times leaves 6.9e-17), and a knob that
  // stops a hair above zero never reaches the kill the keyboard is meant to land on.
  it('reaches the kill exactly after ten steps down from the centre', () => {
    let value = 0.5
    const onChange = vi.fn((v: number) => {
      value = v
    })
    const { rerender } = render(
      <Knob
        testid="knob"
        label="HI"
        name="HI, deck A"
        value={value}
        topDb={6}
        onChange={onChange}
      />,
    )
    for (let i = 0; i < 10; i++) {
      fireEvent.keyDown(screen.getByTestId('knob'), { key: 'ArrowDown' })
      rerender(
        <Knob
          testid="knob"
          label="HI"
          name="HI, deck A"
          value={value}
          topDb={6}
          onChange={onChange}
        />,
      )
    }
    expect(value).toBe(0)
  })

  // Back to flat in one gesture: the DJ resets an EQ the moment the transition is done.
  it('goes back to the centre on a double click', () => {
    const { onChange, knob } = renderKnob(0.1)
    fireEvent.doubleClick(knob)
    expect(onChange).toHaveBeenCalledWith(0.5)
  })

  // A killed band reads as no signal, not as a number of dB a DJ would take for a deep cut.
  it('reads a killed band as minus infinity', () => {
    const { knob } = renderKnob(0)
    expect(knob.getAttribute('aria-valuetext')).toContain('−∞')
    cleanup()
    const { knob: cutOnly } = renderKnob(0.1)
    expect(cutOnly.getAttribute('aria-valuetext')).not.toContain('∞')
  })

  it('steps with the arrow keys', () => {
    const { onChange, knob } = renderKnob(0.5)
    fireEvent.keyDown(knob, { key: 'ArrowUp' })
    expect(onChange.mock.lastCall?.[0]).toBeCloseTo(0.55, 6)
    fireEvent.keyDown(knob, { key: 'ArrowLeft' })
    expect(onChange.mock.lastCall?.[0]).toBeCloseTo(0.45, 6)
  })

  // VoiceOver reads the knob as the DJ hears it, in dB, not as a fraction.
  it('is a slider read out in dB', () => {
    const { knob } = renderKnob(0.75)
    expect(knob).toHaveAttribute('role', 'slider')
    expect(knob).toHaveAccessibleName('HI, deck A')
    expect(knob).toHaveAttribute('aria-valuenow', '0.75')
    expect(knob).toHaveAttribute('aria-valuetext', '+3.0 dB')
    expect(screen.getByText('HI')).toBeInTheDocument()
  })
  // A dB knob's arc grows from the centre detent, so flat draws none and a boost reads right of it.
  it("draws a dB knob's arc from the top", () => {
    const { knob } = renderKnob(0.75)
    expect(knob.querySelector('path')?.getAttribute('d')).toMatch(/^M15 2 /)
  })

  // The headphones' LEVEL and MIX are not dB: each reads out its own words, and turned all
  // the way down it is a choice, not a killed band, so it does not turn red.
  it('reads out the words it is given and never shows a kill', () => {
    render(
      <Knob
        testid="knob"
        label="MIX"
        name="Mix"
        value={0}
        readout="100 % cue"
        onChange={vi.fn()}
      />,
    )
    const knob = screen.getByTestId('knob')
    expect(knob).toHaveAttribute('aria-valuetext', '100 % cue')
    expect(knob).not.toHaveAttribute('data-cut')
  })

  // A volume has no centre: its arc grows from the bottom of its travel, and a double click
  // puts it back where it started rather than at half.
  it("draws a level knob's arc from its start and resets it to its own rest", () => {
    const onChange = vi.fn()
    render(
      <Knob
        testid="knob"
        label="LEVEL"
        name="Level"
        value={0.75}
        readout="75 %"
        from="start"
        rest={0.75}
        onChange={onChange}
      />,
    )
    const knob = screen.getByTestId('knob')
    expect(knob.querySelector('path')?.getAttribute('d')).toMatch(/^M5\.81 24\.19 /)
    fireEvent.doubleClick(knob)
    expect(onChange).toHaveBeenCalledWith(0.75)
  })

  // A control that has nowhere to act says so and takes no input, but keeps its place.
  it('takes no drag, double click or key when disabled, and says so', () => {
    const onChange = vi.fn()
    render(
      <Knob
        testid="knob"
        label="HI"
        name="HI, deck A"
        value={0.5}
        topDb={6}
        onChange={onChange}
        disabled
      />,
    )
    const knob = screen.getByTestId('knob')
    expect(knob).toHaveAttribute('aria-disabled', 'true')
    pointer('pointerdown', knob, 200)
    pointer('pointermove', knob, 100)
    fireEvent.doubleClick(knob)
    fireEvent.keyDown(knob, { key: 'ArrowUp' })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('is not marked disabled by default', () => {
    const { knob } = renderKnob(0.5)
    expect(knob).not.toHaveAttribute('aria-disabled')
  })
})
