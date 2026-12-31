import { useEffect } from 'react'
import { useStableCallback } from './useStableCallback'

// The menus of the bar that are open, the last one opened at the end.
let open: (() => void)[] = []

function onKey(e: KeyboardEvent): void {
  const last = open.at(-1)
  if (e.key !== 'Escape' || !last) return
  e.stopPropagation()
  last()
}

// Escape closes a menu of the bar and nothing behind it. The keyboard can open one with another
// left open, and then a press closes only the last.
export function useMenuEscape(isOpen: boolean, onClose: () => void): void {
  const close = useStableCallback(onClose)
  useEffect(() => {
    if (!isOpen) return
    const entry = (): void => close()
    if (open.length === 0) document.addEventListener('keydown', onKey)
    open = [...open, entry]
    return () => {
      open = open.filter((other) => other !== entry)
      if (open.length === 0) document.removeEventListener('keydown', onKey)
    }
  }, [isOpen, close])
}
