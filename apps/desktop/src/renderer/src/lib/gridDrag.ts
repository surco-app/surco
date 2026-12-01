import { nearestBeat } from '../../../shared/cueRules'
import type { EditableGrid } from '../../../shared/gridEdit'

// With one tempo and no zones every beat moves by the anchor's change, so one number says how
// far the audit measured on the settled grid is from the grid on screen. The downbeat button
// and Auto can move the anchor by whole beats, which moves no line, so the change is folded
// into half a beat either way.
export function pendingShiftMs(settled: EditableGrid | null, live: EditableGrid | null): number {
  if (!settled || !live || settled.zones || live.zones || settled.bpm !== live.bpm) return 0
  const period = 60000 / live.bpm
  const moved = live.anchorMs - settled.anchorMs
  return moved - Math.round(moved / period) * period
}

export function repeatDelayMs(heldMs: number): number {
  if (heldMs < 50) return 380
  return heldMs < 1800 ? 70 : 32
}

let gestureCounter = 0

// One counter for the buttons, the keys and the drags, so two gestures never share an id and
// merge into one undo step.
export function nextGridGesture(): number {
  gestureCounter += 1
  return gestureCounter
}

const GRAB_MIN_GAP_PX = 40

// Lines closer than this to their neighbours would make a grab take most of the wave, so the
// first set that keeps them apart is the one a press can grab, and a crowded wave grabs nothing.
export function grabbableLines(candidates: number[][], pxPerMs: number): number[] {
  const roomy = (lines: number[]): boolean =>
    lines.every((ms, i) => i === 0 || (ms - lines[i - 1]) * pxPerMs >= GRAB_MIN_GAP_PX)
  return candidates.find((lines) => lines.length > 0 && roomy(lines)) ?? []
}

export function lineWithin(lines: number[], ms: number, reachMs: number): number | null {
  if (lines.length === 0) return null
  const line = lines[nearestBeat(lines, ms)]
  return Math.abs(line - ms) <= reachMs ? line : null
}

export function magnetDelta(input: {
  lineMs: number
  rawDeltaMs: number
  kickNear: (ms: number) => number | null
  reachMs: number
}): { deltaMs: number; snapped: boolean } {
  const raw = input.lineMs + input.rawDeltaMs
  const kick = input.kickNear(raw)
  if (kick === null || Math.abs(kick - raw) > input.reachMs) {
    return { deltaMs: input.rawDeltaMs, snapped: false }
  }
  return { deltaMs: kick - input.lineMs, snapped: true }
}

// The closed form of a critically damped spring (a = -ω²(x - target) - 2ωv), so a long frame
// cannot make it overshoot the way stepping the acceleration would.
export function springStep(
  s: { x: number; v: number },
  target: number,
  dtS: number,
  responseS = 0.3,
): { x: number; v: number } {
  const w = (2 * Math.PI) / responseS
  const e = s.x - target
  const c = s.v + w * e
  const decay = Math.exp(-w * dtS)
  return { x: target + (e + c * dtS) * decay, v: (s.v - w * c * dtS) * decay }
}
