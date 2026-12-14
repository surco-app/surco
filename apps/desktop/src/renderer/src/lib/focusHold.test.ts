// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import {
  focusHeld,
  focusPending,
  holdFocus,
  releaseHeldFocus,
  subscribeFocusHold,
  takeHeldFocus,
} from './focusHold'

function button(parent: HTMLElement = document.body): HTMLButtonElement {
  const el = document.createElement('button')
  parent.append(el)
  return el
}

afterEach(() => {
  releaseHeldFocus()
  document.body.replaceChildren()
})

// The cue editor is rebuilt on every track step. Without the hold the focus falls to the list
// and Space plays the mini-player instead of the cue preview the DJ was working with.
describe('focusHold', () => {
  it('hands the focus to the section mounted next when the last one left holding it', () => {
    holdFocus()
    expect(focusHeld()).toBe(true)
    const next = button()
    takeHeldFocus(next)
    expect(next).toHaveFocus()
    expect(focusHeld()).toBe(false)
  })

  it('never takes a focus the DJ put somewhere else meanwhile', () => {
    holdFocus()
    const row = button()
    row.focus()
    expect(focusHeld()).toBe(false)
    takeHeldFocus(button())
    expect(row).toHaveFocus()
  })

  it('ends the hold when the DJ presses the mouse, even on nothing that takes the focus', () => {
    holdFocus()
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    const next = button()
    takeHeldFocus(next)
    expect(next).not.toHaveFocus()
  })

  // The section loading for the next track answers Space only while the hold lasts, so it has
  // to hear the hold end.
  it('tells its listeners when the hold starts and when it ends', () => {
    const heard: boolean[] = []
    const stop = subscribeFocusHold(() => heard.push(focusPending()))
    holdFocus()
    button().focus()
    stop()
    holdFocus()
    expect(heard).toEqual([true, false])
  })

  it('holds for a step pressed with the focus inside a marked section', () => {
    const section = document.createElement('div')
    section.setAttribute('data-holds-focus', '')
    document.body.append(section)
    button(section).focus()
    expect(focusHeld()).toBe(true)
    button().focus()
    expect(focusHeld()).toBe(false)
  })
})
