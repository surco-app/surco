import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useKeyedChange } from './useKeyedChange'
import { useMenuEscape } from './useMenuEscape'

// The menu of a pill of the bar: a press outside or Escape closes it. Out of sight with nothing
// left to tell, it would answer Escape and open by itself with the next thing, so `hidden`
// closes it too.
export function usePillMenu(hidden: boolean): {
  open: boolean
  setOpen: React.Dispatch<React.SetStateAction<boolean>>
  keyed: boolean
  rootRef: React.RefObject<HTMLDivElement | null>
} {
  const [open, setOpen] = useState(false)
  const keyed = useKeyedChange(open)
  const rootRef = useRef<HTMLDivElement>(null)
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
  return { open, setOpen, keyed, rootRef }
}
