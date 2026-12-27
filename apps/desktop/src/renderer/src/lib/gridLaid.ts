import { nearestBeat } from '../../../shared/cueRules'

// Cuadrar lays a grid tens of times a day, so its lines only slide where the eye can follow them
// without noticing the motion: all as one, by a little. Lines that open like a fan with a new
// tempo, or move past half a beat, read as another grid, and fading it in says so.
export const GRID_SLIDE_MAX_PX = 24
export const GRID_SLIDE_SPREAD_PX = 1
export const GRID_FADE_FROM = 0.4

export type GridLaidMotion = { slidePx: number } | 'fade' | null

// shown: the new grid's lines on screen. Each bar line is paired with the old bar nearest it and
// each beat line with the old beat nearest it, so a bar moved by a beat does not read as still.
// slidePx: where the new lines start from, as far as they are from the old ones.
export function gridLaidMotion(
  shown: { ms: number; beat: number }[],
  before: { ms: number; beat: number }[],
  pxPerMs: number,
): GridLaidMotion {
  if (shown.length === 0) return null
  const oldBeats = before.map((b) => b.ms)
  const oldBars = before.filter((b) => b.beat === 1).map((b) => b.ms)
  let lo = Number.POSITIVE_INFINITY
  let hi = Number.NEGATIVE_INFINITY
  for (const line of shown) {
    const against = line.beat === 1 ? oldBars : oldBeats
    if (against.length === 0) return 'fade'
    const px = (against[nearestBeat(against, line.ms)] - line.ms) * pxPerMs
    lo = Math.min(lo, px)
    hi = Math.max(hi, px)
  }
  if (hi - lo > GRID_SLIDE_SPREAD_PX) return 'fade'
  if (Math.max(Math.abs(lo), Math.abs(hi)) > GRID_SLIDE_MAX_PX) return 'fade'
  return { slidePx: (lo + hi) / 2 }
}

export function translateXOf(transform: string): number {
  const matrix = /^matrix(3d)?\(([^)]*)\)$/.exec(transform)
  if (matrix) return Number.parseFloat(matrix[2].split(',')[matrix[1] ? 12 : 4])
  const translate = /^translateX\(([-\d.e]+)px\)$/.exec(transform)
  return translate ? Number.parseFloat(translate[1]) : 0
}
