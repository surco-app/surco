import { phraseLabel } from './phraseCount'

// Counting a record by ear: the DJ presses a key as each part comes in and taps the beat at any
// moment. Surco hears nothing, so the instants are kept and the beats are worked out from the
// tempo, which may be known only after several parts have gone by.

export interface VinylPart {
  key: string
  name: string
}

export type VinylBlock = 4 | 16 | 32

export const VINYL_BLOCKS: readonly VinylBlock[] = [4, 16, 32]
export const MAX_VINYL_PARTS = 6

export interface VinylRow {
  // The name, not a reference to the part: changing the parts leaves what was counted as it was.
  part: string
  ms: number | null
  // Put by hand, over what the time says.
  beats: number | null
}

export interface CountState {
  rows: VinylRow[]
  live: { part: string; at: number } | null
  taps: number[]
  bpm: number | null
  // How many taps the tempo comes from, 0 when it was typed.
  tappedFrom: number
}

export type CountAction =
  | { type: 'mark'; part: string; at: number }
  | { type: 'end'; at: number }
  | { type: 'undo' }
  | { type: 'tap'; at: number }
  | { type: 'bpm'; bpm: number }
  | { type: 'step'; index: number; bars: number }
  | { type: 'part'; index: number; part: string }
  | { type: 'remove'; index: number }
  | { type: 'restart' }

export const EMPTY_COUNT: CountState = {
  rows: [],
  live: null,
  taps: [],
  bpm: null,
  tappedFrom: 0,
}

const BAR = 4
const MIN_TAPS = 8
export const ENOUGH_TAPS = 16
const RUN_PAUSE_MS = 1500
export const OFF_BAR_BEATS = 1.2

// Least squares over the whole run, so one late tap barely moves the tempo. A beat skipped or a
// key that bounced is told by its gap against the usual one, and the rest keep their place.
export function tempoOf(taps: number[]): number | null {
  if (taps.length < MIN_TAPS) return null
  const gaps = taps.slice(1).map((t, i) => t - taps[i])
  const usual = [...gaps].sort((a, b) => a - b)[gaps.length >> 1]
  if (usual <= 0) return null
  const points: { beat: number; at: number }[] = [{ beat: 0, at: taps[0] }]
  for (const at of taps.slice(1)) {
    const last = points[points.length - 1]
    const beats = Math.round((at - last.at) / usual)
    if (beats > 0) points.push({ beat: last.beat + beats, at })
  }
  const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length
  const midBeat = mean(points.map((p) => p.beat))
  const midAt = mean(points.map((p) => p.at))
  let across = 0
  let spread = 0
  for (const p of points) {
    across += (p.beat - midBeat) * (p.at - midAt)
    spread += (p.beat - midBeat) ** 2
  }
  return across > 0 ? (60000 * spread) / across : null
}

const heard = (ms: number, bpm: number): number => (ms * bpm) / 60000
const toBar = (beats: number): number => Math.round(beats / BAR) * BAR

export function beatsOf(row: VinylRow, bpm: number | null): number | null {
  if (row.beats !== null) return row.beats
  if (bpm === null || row.ms === null) return null
  return Math.max(BAR, toBar(heard(row.ms, bpm)))
}

// How many beats from its bar the change was pressed: far from it, the tempo or the press is off.
export function offBar(row: VinylRow, bpm: number | null): number {
  if (row.beats !== null || row.ms === null || bpm === null) return 0
  const beats = heard(row.ms, bpm)
  return Math.abs(beats - toBar(beats))
}

const RAISED = ['', '⁺¹', '⁺²', '⁺³']

export function blockLabel(beats: number, block: VinylBlock): string {
  if (block === 32) return phraseLabel(beats)
  return `${Math.floor(beats / block)}${RAISED[(beats % block) / BAR]}`
}

export function countReducer(state: CountState, action: CountAction): CountState {
  const { rows, live } = state
  const finished = live === null && rows.length > 0
  const withLive = (at: number): VinylRow[] =>
    live ? [...rows, { part: live.part, ms: at - live.at, beats: null }] : rows
  const edit = (index: number, change: (row: VinylRow) => VinylRow): CountState => ({
    ...state,
    rows: rows.map((r, i) => (i === index ? change(r) : r)),
  })
  switch (action.type) {
    case 'mark':
      if (finished) return state
      return { ...state, rows: withLive(action.at), live: { part: action.part, at: action.at } }
    case 'end':
      return live ? { ...state, rows: withLive(action.at), live: null } : state
    case 'undo': {
      if (!live) return state
      const before = rows[rows.length - 1]
      if (!before) return { ...state, live: null }
      return {
        ...state,
        rows: rows.slice(0, -1),
        live: { part: before.part, at: live.at - (before.ms ?? 0) },
      }
    }
    case 'tap': {
      if (finished) return state
      const last = state.taps[state.taps.length - 1]
      const paused = last !== undefined && action.at - last > RUN_PAUSE_MS
      const taps = paused ? [action.at] : [...state.taps, action.at]
      const bpm = taps.length >= state.tappedFrom ? tempoOf(taps) : null
      return bpm === null ? { ...state, taps } : { ...state, taps, bpm, tappedFrom: taps.length }
    }
    case 'bpm':
      return { ...state, bpm: action.bpm, taps: [], tappedFrom: 0 }
    case 'step':
      return edit(action.index, (row) => {
        const beats = beatsOf(row, state.bpm)
        return beats === null ? row : { ...row, beats: Math.max(BAR, beats + action.bars * BAR) }
      })
    case 'part':
      return edit(action.index, (row) => ({ ...row, part: action.part }))
    case 'remove':
      return { ...state, rows: rows.filter((_, i) => i !== action.index) }
    case 'restart':
      return EMPTY_COUNT
  }
}

const ARROWS: Record<string, string> = {
  ArrowDown: '↓',
  ArrowUp: '↑',
  ArrowLeft: '←',
  ArrowRight: '→',
}

// The name a key goes by in the window and in the settings, or null for one no part can take.
export function keyNameOf(key: string): string | null {
  if (ARROWS[key]) return ARROWS[key]
  return /^[\p{L}\p{N}]$/u.test(key) ? key.toUpperCase() : null
}

const KEY_NAME = /^[\p{L}\p{N}↓↑←→]$/u

export function normalizeVinylParts(value: unknown): VinylPart[] | undefined {
  if (!Array.isArray(value)) return undefined
  const parts: VinylPart[] = []
  for (const entry of value) {
    const { key, name } = (entry ?? {}) as Record<string, unknown>
    if (typeof key !== 'string' || typeof name !== 'string') continue
    if (!KEY_NAME.test(key) || !name.trim() || parts.some((p) => p.key === key)) continue
    parts.push({ key, name: name.trim() })
  }
  return parts.length > 0 ? parts.slice(0, MAX_VINYL_PARTS) : undefined
}

export function normalizeVinylBlock(value: unknown): VinylBlock | undefined {
  return VINYL_BLOCKS.find((b) => b === value)
}

export function normalizeVinylRows(value: unknown): VinylRow[] | undefined {
  if (!Array.isArray(value)) return undefined
  const length = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
  return value.flatMap((entry) => {
    const row = (entry ?? {}) as Record<string, unknown>
    const ms = length(row.ms)
    const beats = length(row.beats)
    if (typeof row.part !== 'string' || (ms === null && beats === null)) return []
    return [{ part: row.part, ms, beats }]
  })
}
