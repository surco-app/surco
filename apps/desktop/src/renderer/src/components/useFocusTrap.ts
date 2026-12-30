import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { FOCUSABLE } from '../lib/keymap'
import { enterModal } from '../lib/modalPresence'

let returningFocus = false

export function isReturningFocus(): boolean {
  return returningFocus
}

// Focus handed back by the app is not the user reaching a control with the keyboard, so
// the tooltip that keyboard focus would raise stays down while this runs.
export function returnFocusTo(el: HTMLElement | null | undefined): void {
  returningFocus = true
  try {
    el?.focus?.()
  } finally {
    returningFocus = false
  }
}

// A control that goes away with the focus in it leaves it on the page, and the keyboard starts
// again from the top. The place tells which of its controls has the focus with `onFocus` and
// `onBlur`; `handBack` takes the focus to `to` if that has gone and nothing else took it.
export function useFocusHandBack(to: React.RefObject<HTMLElement | null>): {
  onFocus: (e: React.FocusEvent) => void
  onBlur: (e: React.FocusEvent) => void
  handBack: (toInstead?: HTMLElement | null) => void
} {
  const held = useRef<Element | null>(null)
  const handBack = useCallback(
    (toInstead?: HTMLElement | null) => {
      if (!held.current || held.current.isConnected) return
      held.current = null
      if (document.activeElement === document.body) returnFocusTo(toInstead ?? to.current)
    },
    [to],
  )
  const onFocus = (e: React.FocusEvent): void => {
    held.current = e.target
  }
  const onBlur = (e: React.FocusEvent): void => {
    // With another app in front the control still has the focus of its window.
    if (document.activeElement !== e.target) held.current = null
  }
  return { onFocus, onBlur, handBack }
}

const FOCUSABLE_SELECTOR = FOCUSABLE.join(', ')

export function wrapTab(node: HTMLElement, e: KeyboardEvent | React.KeyboardEvent): void {
  if (e.key !== 'Tab') return
  // A control out of the tab order (tabindex -1) can take the focus but is never where Tab
  // stops, so it cannot be the end the wrap waits for.
  const els = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getAttribute('tabindex') !== '-1',
  )
  if (els.length === 0) return
  const first = els[0]
  const last = els[els.length - 1]
  // The focus can also sit on one of those controls (a click on a field's ↺ puts it there),
  // before the first stop or past the last, where Tab has nowhere further inside to go.
  const at = document.activeElement
  const follows = (a: Node, b: Node): boolean =>
    !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
  if (!at) return
  if (e.shiftKey && (at === first || follows(at, first))) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && (at === last || follows(last, at))) {
    e.preventDefault()
    first.focus()
  }
}

// Keeps Tab focus inside an open dialog and returns focus to whatever was focused
// before it opened. Without this, Tab walks straight out to the controls behind
// the backdrop and the trigger loses focus when the dialog closes — both standard
// modal accessibility expectations.
export function useFocusTrap(ref: React.RefObject<HTMLElement | null>, active = true): void {
  const [previouslyFocused] = useState(() => document.activeElement as HTMLElement | null)
  useEffect(() => {
    const node = ref.current
    if (!node || !active) return
    const focusedAtOpen = document.activeElement as HTMLElement | null
    const focusables = (): HTMLElement[] =>
      Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))

    // aria-modal alone leaves the app behind reachable to VoiceOver's cursor and to the
    // pointer, so everything outside the dialog's own overlay goes inert: each sibling on
    // the way up to body. The overlay (the dialog's parent) stays live because it holds
    // the backdrop that closes on click. Toasts opt out with data-above-modals, and a node
    // that was already inert (a dialog underneath) is left for its own owner to restore.
    const inerted: Element[] = []
    let branch = node.parentElement
    while (branch?.parentElement && branch !== document.body) {
      for (const sibling of Array.from(branch.parentElement.children)) {
        if (sibling === branch || sibling.hasAttribute('inert')) continue
        if (sibling.hasAttribute('data-above-modals')) continue
        sibling.setAttribute('inert', '')
        inerted.push(sibling)
      }
      branch = branch.parentElement
    }
    const leaveModal = enterModal()

    // Pull focus in if it isn't already inside, so the first Tab/Shift+Tab has a
    // known anchor. Components that focus their own input (e.g. the palette) keep
    // it, because focus is then already inside.
    // The header's ✕ comes first in every window, so it is passed over: Enter on it would
    // throw away what the window was opened for.
    if (!node.contains(document.activeElement)) {
      const all = focusables()
      ;(all.find((el) => !el.hasAttribute('data-modal-close')) ?? all[0])?.focus()
    }

    const onKeyDown = (e: KeyboardEvent): void => wrapTab(node, e)

    node.addEventListener('keydown', onKeyDown)
    return () => {
      node.removeEventListener('keydown', onKeyDown)
      // Lifted before the focus goes back: an inert trigger refuses focus.
      for (const el of inerted) el.removeAttribute('inert')
      leaveModal()
      const back = previouslyFocused?.isConnected ? previouslyFocused : focusedAtOpen
      returnFocusTo(back)
    }
  }, [ref, previouslyFocused, active])
}
