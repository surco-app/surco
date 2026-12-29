import { type RefObject, useLayoutEffect, useState } from 'react'

// The bitmap a canvas needs to be sharp in a box whose size the window decides, in device
// pixels. Null until the box has been laid out, and while it is not asked for.
export function useBoxRaster(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
): { width: number; height: number } | null {
  const [raster, setRaster] = useState<{ width: number; height: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!enabled || !el) {
      setRaster(null)
      return
    }
    const measure = (): void => {
      const ratio = window.devicePixelRatio || 1
      const width = Math.round(el.clientWidth * ratio)
      const height = Math.round(el.clientHeight * ratio)
      if (width === 0 || height === 0) return
      setRaster((now) => (now?.width === width && now.height === height ? now : { width, height }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, enabled])
  return raster
}
