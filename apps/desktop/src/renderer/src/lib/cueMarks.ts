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
  reachMs = 0,
): { hot: HotMark[]; calls: CallMark[] } {
  if (!(spanMs > 0)) return { hot: [], calls: [] }
  const inside = cues.filter((c) => c.ms >= -reachMs && c.ms <= spanMs + reachMs)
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

export const MARK_HALF_PX = 6

export function markStyle(at: number): { left: string; top: string; transform: string } {
  return {
    left: `clamp(${MARK_HALF_PX}px, ${at}%, calc(100% - ${MARK_HALF_PX}px))`,
    top: '0px',
    transform: 'translateX(-50%)',
  }
}
