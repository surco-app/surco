import { useLayoutEffect, useRef } from 'react'
import { lastInputWasKeyboard } from '../lib/inputModality'

interface Leaving {
  el: HTMLElement
  index: number
  kind: string
  rows: string
}

// A keyed action that takes its row away would drop the focus on the page, where the next
// key reaches the app's shortcuts. Once the row is gone `land` places it on the row at the
// same index among `peers`, the rows of its `kind`. A click leaves the focus where the
// pointer put it, so a mouse action is not followed: moved into a search box, the editor's
// one-key shortcuts would type into it. `rows` names the rows shown; when it changes with the
// row still there, or the focus moves on, the action is taken as settled without removing
// it, so a later change elsewhere never pulls the focus.
export function useFocusAfterRemoval(
  rows: string,
  land: (index: number, kind: string) => void,
): {
  mark: (el: HTMLElement, peers: readonly HTMLElement[], kind?: string) => void
  forget: () => void
} {
  const leaving = useRef<Leaving | null>(null)
  useLayoutEffect(() => {
    const gone = leaving.current
    if (!gone) return
    if (gone.el.isConnected) {
      if (gone.rows !== rows) leaving.current = null
      return
    }
    leaving.current = null
    const at = document.activeElement
    if (at && at !== document.body) return
    land(gone.index, gone.kind)
  })
  return {
    mark: (el, peers, kind = '') => {
      leaving.current = lastInputWasKeyboard() ? { el, index: peers.indexOf(el), kind, rows } : null
    },
    forget: () => {
      if (leaving.current?.el.isConnected) leaving.current = null
    },
  }
}
