import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import {
  pathTailStarts,
  tailStart,
  truncatePathMiddle,
  truncateTitleMiddle,
} from '../lib/truncateTitle'

type Box = { width: number; font: string; spacing: string }
type Measure = (text: string) => number
type Shorten = (maxWidth: number, measure: Measure) => string

const fitted = new Map<string, string>()
let context: OffscreenCanvasRenderingContext2D | null | undefined

function canvas(): OffscreenCanvasRenderingContext2D | null {
  context ??= new OffscreenCanvas(1, 1).getContext('2d')
  return context
}

function textWidth(text: string, { font, spacing }: Box): number {
  const ctx = canvas()
  if (!ctx) return 0
  ctx.font = font
  ctx.letterSpacing = spacing === 'normal' ? '0px' : spacing
  return ctx.measureText(text).width
}

function fitText(
  text: string,
  cacheKey: string,
  shorten: Shorten,
  { width, font, spacing }: Box,
): string {
  const key = `${font}|${spacing}|${width}|${cacheKey}`
  const known = fitted.get(key)
  if (known !== undefined) return known
  const ctx = canvas()
  if (!ctx) return text
  ctx.font = font
  ctx.letterSpacing = spacing === 'normal' ? '0px' : spacing
  const out = shorten(width, (s) => ctx.measureText(s).width)
  if (fitted.size > 4000) fitted.clear()
  fitted.set(key, out)
  return out
}

// How far a row would overflow with its middle-cut texts shown whole. Cut to fit, they no
// longer overflow, so a double-click on a divider to fit the column read them as fitting:
// the part cut away is measured from the full text, with the same canvas as the cut.
export function fitOverflow(slot: HTMLElement): { scrollWidth: number; clientWidth: number } {
  let cut = 0
  for (const el of slot.querySelectorAll<HTMLElement>('[data-full-text]')) {
    context ??=
      typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d')
    const ctx = context
    if (!ctx) break
    const style = getComputedStyle(el)
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    ctx.letterSpacing =
      style.letterSpacing === 'normal' || !style.letterSpacing ? '0px' : style.letterSpacing
    const full = ctx.measureText(el.dataset.fullText ?? '').width
    cut = Math.max(cut, full - ctx.measureText(el.textContent ?? '').width)
  }
  return { scrollWidth: slot.scrollWidth + Math.ceil(cut), clientWidth: slot.clientWidth }
}

type Fit = { ref: RefObject<HTMLSpanElement | null>; text: string }

export function useMiddleTruncatedTitle(title: string, tailAlone = false): Fit {
  return useMiddleTruncated(
    title,
    tailStart(title) > 0,
    `title|${tailAlone}|${title}`,
    (width, measure) => truncateTitleMiddle(title, width, measure, { tailAlone }),
  )
}

export function useMiddleTruncatedPath(text: string, path: string): Fit {
  return useMiddleTruncated(
    text,
    pathTailStarts(text, path).length > 0,
    `path|${path}|${text}`,
    (width, measure) => truncatePathMiddle(text, path, width, measure),
  )
}

function useMiddleTruncated(
  text: string,
  cuttable: boolean,
  cacheKey: string,
  shorten: Shorten,
): Fit {
  const ref = useRef<HTMLSpanElement>(null)
  const [box, setBox] = useState<Box | null>(null)
  const latest = useRef({ text, cacheKey, shorten })
  useLayoutEffect(() => {
    latest.current = { text, cacheKey, shorten }
  })
  useLayoutEffect(() => {
    const el = ref.current
    const slot = el?.parentElement
    if (
      !el ||
      !slot ||
      !cuttable ||
      typeof ResizeObserver === 'undefined' ||
      typeof OffscreenCanvas === 'undefined'
    )
      return
    const ro = new ResizeObserver(([entry]) => {
      const room = entry.contentRect.width
      const style = getComputedStyle(el)
      const next = {
        width: Math.floor(room),
        font: `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
        spacing: style.letterSpacing,
      }
      setBox((was) => {
        if (!was || was.font !== next.font || was.spacing !== next.spacing) return next
        if (was.width === next.width) return was
        // A box that hugs its text shrinks to the cut it was just given. That cut still fits
        // the box's real width, so the room has not really changed: cutting again for the
        // width rounded down would chase the box down and flicker between cuts for good.
        const { text, cacheKey, shorten } = latest.current
        const shown = fitText(text, cacheKey, shorten, was)
        return next.width < was.width && textWidth(shown, was) <= room ? was : next
      })
    })
    ro.observe(slot)
    return () => ro.disconnect()
  }, [cuttable])
  return { ref, text: cuttable && box ? fitText(text, cacheKey, shorten, box) : text }
}
