import type React from 'react'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { returnFocusTo, useFocusHandBack } from '../components/useFocusTrap'
import { useKeyedChange } from './useKeyedChange'
import { useMenuEscape } from './useMenuEscape'

// The control of the bar that is always there, for the focus of a pill that goes away.
export const PillHomeContext = createContext<React.RefObject<HTMLElement | null>>({ current: null })

// The menu of a pill of the bar: a press outside or Escape closes it. Out of sight with nothing
// left to tell, it would answer Escape and open by itself with the next thing, so `hidden`
// closes it too.
// The focus of what goes away stays at hand: of a menu or a button, on the face of the pill, and
// of the whole pill, on `home` or in the bar.
export function usePillMenu(
  hidden: boolean,
  home?: React.RefObject<HTMLElement | null>,
): {
  open: boolean
  setOpen: React.Dispatch<React.SetStateAction<boolean>>
  keyed: boolean
  rootRef: React.RefObject<HTMLDivElement | null>
  faceRef: React.RefObject<HTMLButtonElement | null>
  focus: Pick<React.DOMAttributes<HTMLElement>, 'onFocus' | 'onBlur'>
} {
  const [open, setOpen] = useState(false)
  const keyed = useKeyedChange(open)
  const rootRef = useRef<HTMLDivElement>(null)
  const faceRef = useRef<HTMLButtonElement>(null)
  const bar = useContext(PillHomeContext)
  const { onFocus, onBlur, handBack } = useFocusHandBack(faceRef)
  // After every render: the menu may have closed, or what was in it gone.
  useLayoutEffect(() => handBack(faceRef.current ?? home?.current ?? bar.current))
  useEffect(
    () => () => queueMicrotask(() => handBack(home?.current ?? bar.current)),
    [handBack, home, bar],
  )
  useMenuEscape(open, () => setOpen(false))
  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])
  useEffect(() => {
    if (hidden) setOpen(false)
  }, [hidden])
  return {
    open,
    setOpen,
    keyed,
    rootRef,
    faceRef,
    focus: {
      onFocus,
      onBlur: (e) => {
        onBlur(e)
        // Folded by a pill at its right or a narrower window, a button is still in the page and
        // the browser takes the focus from it.
        if (getComputedStyle(e.target).display !== 'none') return
        queueMicrotask(() => {
          if (document.activeElement === document.body) returnFocusTo(faceRef.current)
        })
      },
    },
  }
}
