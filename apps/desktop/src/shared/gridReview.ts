import type { EditableGrid } from './gridEdit'

export type GridReview =
  | { kind: 'tempo'; heardBpm: number; programBpm: number }
  | { kind: 'cueJump'; ms: number }
  | { kind: 'noBetter'; beforeMs: number; afterMs: number }

export type GridAside = GridReview | { kind: 'gate'; key: string }

export interface GridWas {
  grid: EditableGrid
  cues: { ms: number; kind: number; color: number | null }[]
  flowId: string
}

export interface GridLeft {
  grid: EditableGrid
  cues: { ms: number; kind: number }[]
}

export interface GridReviewEntry {
  contentId: string
  path: string
  label: string
  at: number
  state:
    | {
        kind: 'adjusted'
        beforeMs: number
        afterMs: number
        zones: number
        was: GridWas
        left: GridLeft
      }
    | { kind: 'aside'; reason: GridAside }
}

export interface GridReviews {
  entries: GridReviewEntry[]
  accepted: Record<string, string>
}

type Fields = Record<string, unknown>

const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isName = (v: unknown): v is string => typeof v === 'string' && v !== ''
const areNumbers = (x: Fields, keys: string[]): boolean => keys.every((k) => isNumber(x[k]))

const isGrid = (v: unknown): boolean =>
  isObject(v) &&
  areNumbers(v, ['bpm', 'anchorMs']) &&
  (v.zones === undefined ||
    (Array.isArray(v.zones) &&
      v.zones.every((z) => isObject(z) && areNumbers(z, ['fromMs', 'bpm', 'anchorMs']))))

const isWas = (v: unknown): boolean =>
  isObject(v) &&
  isGrid(v.grid) &&
  typeof v.flowId === 'string' &&
  Array.isArray(v.cues) &&
  v.cues.every(
    (c) => isObject(c) && areNumbers(c, ['ms', 'kind']) && (c.color === null || isNumber(c.color)),
  )

const isLeft = (v: unknown): boolean =>
  isObject(v) &&
  isGrid(v.grid) &&
  Array.isArray(v.cues) &&
  v.cues.every((c) => isObject(c) && areNumbers(c, ['ms', 'kind']))

function isAside(v: unknown): boolean {
  if (!isObject(v)) return false
  if (v.kind === 'tempo') return areNumbers(v, ['heardBpm', 'programBpm'])
  if (v.kind === 'cueJump') return isNumber(v.ms)
  if (v.kind === 'noBetter') return areNumbers(v, ['beforeMs', 'afterMs'])
  return v.kind === 'gate' && isName(v.key)
}

function isState(v: unknown): boolean {
  if (!isObject(v)) return false
  if (v.kind === 'aside') return isAside(v.reason)
  return (
    v.kind === 'adjusted' &&
    areNumbers(v, ['beforeMs', 'afterMs', 'zones']) &&
    isWas(v.was) &&
    isLeft(v.left)
  )
}

export function isGridReviewEntry(e: unknown): e is GridReviewEntry {
  return (
    isObject(e) &&
    isName(e.contentId) &&
    isName(e.path) &&
    typeof e.label === 'string' &&
    isNumber(e.at) &&
    isState(e.state)
  )
}
