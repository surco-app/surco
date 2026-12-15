import { useLayoutEffect, useState } from 'react'

let context: OffscreenCanvasRenderingContext2D | null | undefined

// The full text while it fits the slot's width, the short one once it would not. The slot is
// a box whose width the layout fixes and the text never decides, so the answer cannot chase
// the text it picks. reservedPx is what the slot holds besides the text (padding, an icon).
// Measured in the slot's own font, and kept whole when nothing can measure.
export function useFittingLabel(
  full: string,
  short: string,
  reservedPx = 0,
): { slotRef: (el: HTMLElement | null) => void; text: string; shortened: boolean } {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [room, setRoom] = useState<{ width: number; font: string; spacing: string } | null>(null)
  useLayoutEffect(() => {
    if (!slot || typeof ResizeObserver === 'undefined' || typeof OffscreenCanvas === 'undefined')
      return
    const ro = new ResizeObserver(([entry]) => {
      const style = getComputedStyle(slot)
      const next = {
        width: entry.contentRect.width,
        font: `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
        spacing: style.letterSpacing,
      }
      setRoom((was) =>
        was && was.width === next.width && was.font === next.font && was.spacing === next.spacing
          ? was
          : next,
      )
    })
    ro.observe(slot)
    return () => ro.disconnect()
  }, [slot])
  let shortened = false
  if (room && full !== short) {
    context ??= new OffscreenCanvas(1, 1).getContext('2d')
    if (context) {
      context.font = room.font
      context.letterSpacing = room.spacing === 'normal' ? '0px' : room.spacing
      shortened = context.measureText(full).width > room.width - reservedPx
    }
  }
  return { slotRef: setSlot, text: shortened ? short : full, shortened }
}
