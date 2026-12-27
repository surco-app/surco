// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import {
  focusHeld,
  focusPending,
  giveFocusBack,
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

  // A save of the track mounts its editor anew, and Cuadrar comes back busy for a moment: the
  // editor keeps the focus for its keys until Cuadrar takes a press again.
  describe('giving the control back to an editor mounted anew on the same track', () => {
    const mounted = () => {
      const editor = document.createElement('div')
      editor.tabIndex = -1
      document.body.append(editor)
      const fit = button(editor)
      fit.dataset.testid = 'fit'
      fit.disabled = true
      fit.setAttribute('aria-busy', 'true')
      const find = (testid: string) =>
        editor.querySelector<HTMLElement>(`[data-testid="${testid}"]`)
      const ready = () => {
        fit.disabled = false
        fit.removeAttribute('aria-busy')
        giveFocusBack(find)
      }
      const take = () => takeHeldFocus(editor, '7', find)
      return { editor, fit, find, ready, take }
    }

    it('waits on the editor while the control is busy and gives it back once it is not', () => {
      holdFocus({ contentId: '7', testid: 'fit' })
      const { editor, fit, ready, take } = mounted()
      take()
      expect(editor).toHaveFocus()
      ready()
      expect(fit).toHaveFocus()
    })

    it('leaves the focus on the editor of another track', () => {
      holdFocus({ contentId: '6', testid: 'fit' })
      const { editor, ready, take } = mounted()
      take()
      ready()
      expect(editor).toHaveFocus()
    })

    it('leaves the focus on the editor when the control is off for good', () => {
      holdFocus({ contentId: '7', testid: 'fit' })
      const { editor, fit, find, take } = mounted()
      fit.removeAttribute('aria-busy')
      take()
      fit.disabled = false
      giveFocusBack(find)
      expect(editor).toHaveFocus()
    })

    it('never takes a focus the DJ put somewhere else while it waited', () => {
      holdFocus({ contentId: '7', testid: 'fit' })
      const { ready, take } = mounted()
      take()
      const row = button()
      row.focus()
      ready()
      expect(row).toHaveFocus()
    })

    it('ends the wait when the DJ presses the mouse, even on the editor itself', () => {
      holdFocus({ contentId: '7', testid: 'fit' })
      const { editor, ready, take } = mounted()
      take()
      editor.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      ready()
      expect(editor).toHaveFocus()
    })

    it('keeps waiting through an editor mounted anew once more meanwhile', () => {
      holdFocus({ contentId: '7', testid: 'fit' })
      const first = mounted()
      first.take()
      holdFocus()
      first.editor.remove()
      const next = mounted()
      next.take()
      next.ready()
      expect(next.fit).toHaveFocus()
    })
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
