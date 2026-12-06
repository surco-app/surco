import type { CSSProperties } from 'react'
import type { FlowPlace } from '../../../shared/cueFlows'
import { SAME_POSITION_MS } from '../../../shared/cueRules'
import { hotCueColor, MEMORY_CUE_COLOR } from '../../../shared/rekordboxCueColors'
import { cueLetter } from './rowCues'

export interface MarkInput {
  key: string
  ms: number
  kind: number
  color: number | null
}

export interface DroppedMark {
  ms: number
  place: FlowPlace
  color: number | null
}

export interface CueGhost {
  added: MarkInput[]
  gone: string[]
  rejected?: DroppedMark[]
}

export interface CueDiff {
  fresh: string[]
  gone: MarkInput[]
  freshLabel: string
  goneLabel: (letter: string) => string
  focused: boolean
}

export const GHOST_OPACITY = 0.5
export const GONE_OPACITY = 0.3
export const DROPPED_OPACITY = 0.3
export const DIFF_REST_OPACITY = 0.25
export const DIFF_RING = '0 0 0 1.5px var(--color-panel-2), 0 0 0 3px var(--color-warn)'
export const DIFF_STRIKE =
  'linear-gradient(to top right, transparent calc(50% - 0.75px), var(--color-warn) calc(50% - 0.75px), var(--color-warn) calc(50% + 0.75px), transparent calc(50% + 0.75px))'

export function droppedStyle(at: number, mark: DroppedMark): CSSProperties {
  return {
    ...markStyle(at),
    borderStyle: 'dashed',
    borderColor: mark.place === 'call' ? MEMORY_CUE_COLOR : hotCueColor(mark.color),
    opacity: DROPPED_OPACITY,
  }
}
export function visibleGhost(ghost: CueGhost | undefined, cues: MarkInput[]): CueGhost | undefined {
  if (!ghost) return ghost
  const real = cues.filter((c) => !ghost.gone.includes(c.key))
  const held = (ms: number, call?: boolean): boolean =>
    real.some(
      (c) =>
        (call === undefined || (c.kind === 0) === call) && Math.abs(c.ms - ms) <= SAME_POSITION_MS,
    )
  return {
    ...ghost,
    added: ghost.added.filter((c) => !held(c.ms, c.kind === 0)),
    rejected: ghost.rejected?.filter((r) => !held(r.ms)),
  }
}

export interface HotMark {
  key: string
  ms: number
  at: number
  kind: number
  letter: string
  colour: string
}

export interface CallMark {
  key: string
  ms: number
  at: number
  paired: boolean
}

export type MarkSize = 'row' | 'wave'

export const HOT_MARK_PX: Record<MarkSize, number> = { row: 12, wave: 14 }

export const WAVE_MARK_LANE_PX = HOT_MARK_PX.wave + 1

export const GONE_ROW_TOP_PX = HOT_MARK_PX.row + 2
export const GONE_EDGE_SHARE = 55

export function placeCues(
  cues: MarkInput[],
  spanMs: number,
): { hot: HotMark[]; calls: CallMark[] } {
  if (!(spanMs > 0)) return { hot: [], calls: [] }
  const inside = cues.filter((c) => c.ms >= 0 && c.ms <= spanMs)
  const hotCues = inside.filter((c) => c.kind !== 0)
  const hot = hotCues.map((c) => ({
    key: c.key,
    ms: c.ms,
    at: (c.ms / spanMs) * 100,
    kind: c.kind,
    letter: cueLetter(c.kind),
    colour: hotCueColor(c.color),
  }))
  const calls = inside
    .filter((c, i) => c.kind === 0 && inside.findIndex((o) => o.kind === 0 && o.ms === c.ms) === i)
    .map((c) => {
      const pair = hotCues.find((h) => Math.abs(h.ms - c.ms) <= SAME_POSITION_MS)
      return {
        key: c.key,
        ms: c.ms,
        at: ((pair ? pair.ms : c.ms) / spanMs) * 100,
        paired: pair !== undefined,
      }
    })
  return { hot, calls }
}

// djay's flag on the decks' own waves: the triangle is small, but the box that takes the
// pointer around it is as wide as the letter box was and reaches into the wave.
export const FLAG_HIT_PX = { width: 12, height: 20 }
const FLAG_GAP_PX = 2
// Where a name starts: past the triangle's box and a small gap.
export const FLAG_LABEL_INSET_PX = FLAG_HIT_PX.width / 2 + FLAG_GAP_PX
// Under this a name shows less than its first letter, so it is hidden and the triangle stays.
const FLAG_LABEL_MIN_PX = 12

// How wide each flag's name may run, from beside its triangle up to the next flag's, so two
// names never overlap; null hides a name with no room. A CALL triangle further on stops a name
// like a flag does; one paired under the flag is at its own x and stops nothing. Unmeasured,
// every name stays whole.
export function flagLabelRoom(
  flags: { key: string; at: number }[],
  widthPx: number,
  calls: { at: number }[] = [],
): Map<string, number | null> {
  if (!(widthPx > 0)) return new Map(flags.map((f) => [f.key, Number.POSITIVE_INFINITY]))
  const xs = flags.map((f) => ({ key: f.key, x: (f.at / 100) * widthPx })).sort((a, b) => a.x - b.x)
  const callXs = calls.map((c) => (c.at / 100) * widthPx)
  return new Map(
    xs.map((f, i) => {
      const next = Math.min(
        xs[i + 1]?.x ?? Number.POSITIVE_INFINITY,
        ...callXs.filter((x) => x > f.x),
      )
      const end = Number.isFinite(next) ? next - FLAG_LABEL_INSET_PX : widthPx
      const room = end - (f.x + FLAG_LABEL_INSET_PX)
      return [f.key, room < FLAG_LABEL_MIN_PX ? null : room]
    }),
  )
}

// Wider than a 10 px semibold letter on average, so a bar number half under a name hides too.
const FLAG_CHAR_PX = 6.5

// The stretch of the wave each flag takes, its triangle and its name, in px from the left.
export function flagSpans(
  flags: { at: number; text: string; room: number | null }[],
  widthPx: number,
): [number, number][] {
  if (!(widthPx > 0)) return []
  return flags.map((f) => {
    const x = (f.at / 100) * widthPx
    const name = f.room === null ? 0 : Math.min(f.room, f.text.length * FLAG_CHAR_PX)
    return [
      x - FLAG_HIT_PX.width / 2,
      x + (name > 0 ? FLAG_LABEL_INSET_PX + name : FLAG_HIT_PX.width / 2),
    ]
  })
}

const MARK_HALF_PX = 6

export function markStyle(at: number): { left: string; top: string; transform: string } {
  return {
    left: `clamp(${MARK_HALF_PX}px, ${at}%, calc(100% - ${MARK_HALF_PX}px))`,
    top: '0px',
    transform: 'translateX(-50%)',
  }
}
