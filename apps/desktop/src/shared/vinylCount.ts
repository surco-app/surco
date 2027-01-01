// Counting a record by ear the way a DJ does on paper: a stroke each time a block of beats goes
// by, on the line of the part that plays. Surco hears nothing and measures no time.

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
  beats: number
}

interface Sheet {
  rows: VinylRow[]
  // The next stroke opens a line of its own, even for the part of the last one.
  newLine: boolean
}

export interface CountState extends Sheet {
  past: Sheet[]
}

export type CountAction =
  | { type: 'stroke'; part: string; block: VinylBlock }
  | { type: 'bar' }
  | { type: 'line' }
  | { type: 'undo' }
  | { type: 'step'; index: number; bars: number }
  | { type: 'set'; index: number; beats: number }
  | { type: 'part'; index: number; part: string }
  | { type: 'remove'; index: number }
  | { type: 'join'; index: number }
  | { type: 'split'; index: number; block: VinylBlock }
  | { type: 'cut'; index: number; beats: number }
  | { type: 'insert'; index: number; block: VinylBlock }
  | { type: 'lead'; part: string; beats: number }
  | { type: 'rename'; from: string; to: string }
  | { type: 'restart' }

export const EMPTY_COUNT: CountState = { rows: [], newLine: false, past: [] }

const BAR = 4

const RAISED = ['', '⁺¹', '⁺²', '⁺³']
const raisedDigits = (n: number): string =>
  [...String(n)].map((d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)]).join('')

// What is left over a block: raised bars with 16, as Vicent writes them by hand, and the beats
// themselves with 32, where up to seven raised bars were not read at a glance.
export function blockLabel(beats: number, block: VinylBlock): string {
  const blocks = Math.floor(beats / block)
  const left = beats % block
  if (!left) return `${blocks}`
  // A line of a bar or two is ⁺¹, as it is said, and not 0⁺¹.
  return `${blocks || ''}${block === 32 ? `⁺${raisedDigits(left)}` : RAISED[left / BAR]}`
}

// The same count as it is typed, which has no raised figures.
export function typedBlocks(beats: number, block: VinylBlock): string {
  const left = beats % block
  return `${Math.floor(beats / block)}${left ? `+${block === 32 ? left : left / BAR}` : ''}`
}

const TYPED = /^(\d{0,3})(?:\+(\d{1,2}))?$/

// Null for what is not a count. A block's worth of bars is none either: whoever joins two lines
// and types 14+4 means 18 blocks, not 15.
export function parseBlocks(text: string, block: VinylBlock): number | null {
  const plain = text.normalize('NFKC').replace(/\s/g, '')
  const [, blocks, over = '0'] = TYPED.exec(plain) ?? []
  if (blocks === undefined) return null
  const left = Number(over) * (block === 32 ? 1 : BAR)
  if (left % BAR || (left && left >= block)) return null
  return Number(blocks) * block + left || null
}

// Where a line is cut until the DJ says: in the middle, at a whole block when it holds more than one.
function middleOf(beats: number, block: VinylBlock): number {
  const blocks = Math.floor(beats / block)
  if (blocks >= 2) return Math.ceil(blocks / 2) * block
  return beats > block ? block : Math.ceil(beats / BAR / 2) * BAR
}

export function countReducer(state: CountState, action: CountAction): CountState {
  const { rows, newLine, past } = state
  const last = rows.length - 1
  const to = (next: VinylRow[], opens = false): CountState => ({
    rows: next,
    newLine: opens,
    past: [...past, { rows, newLine }],
  })
  const edit = (index: number, change: (row: VinylRow) => VinylRow): CountState =>
    to(
      rows.map((r, i) => (i === index ? change(r) : r)),
      newLine,
    )
  const add = (row: VinylRow, beats: number): VinylRow => ({ ...row, beats: row.beats + beats })
  switch (action.type) {
    case 'stroke':
      return !newLine && rows[last]?.part === action.part
        ? edit(last, (row) => add(row, action.block))
        : to([...rows, { part: action.part, beats: action.block }])
    case 'bar':
      return newLine || last < 0 ? state : edit(last, (row) => add(row, BAR))
    case 'line':
      return newLine || last < 0 ? state : to(rows, true)
    case 'undo': {
      const before = past[past.length - 1]
      return before ? { ...before, past: past.slice(0, -1) } : state
    }
    case 'step':
      return edit(action.index, (row) => ({
        ...row,
        beats: Math.max(BAR, row.beats + action.bars * BAR),
      }))
    case 'set':
      return edit(action.index, (row) => ({ ...row, beats: action.beats }))
    case 'part':
      return edit(action.index, (row) => ({ ...row, part: action.part }))
    // The one above keeps its name.
    case 'join': {
      const joined = rows[action.index]
      if (!joined || action.index < 1) return state
      return to(
        rows.flatMap((row, i) =>
          i === action.index ? [] : [i === action.index - 1 ? add(row, joined.beats) : row],
        ),
        newLine,
      )
    }
    case 'split': {
      const row = rows[action.index]
      if (!row || row.beats <= BAR) return state
      const beats = middleOf(row.beats, action.block)
      return to(
        rows.toSpliced(action.index, 1, { ...row, beats }, { ...row, beats: row.beats - beats }),
        newLine,
      )
    }
    // The number typed on a line just split: the one under it takes the rest.
    case 'cut': {
      const [row, under] = rows.slice(action.index)
      const rest = row && under ? row.beats + under.beats - action.beats : 0
      return to(
        rows.map((r, i) => {
          if (i === action.index) return { ...r, beats: action.beats }
          return i === action.index + 1 && rest > 0 ? { ...r, beats: rest } : r
        }),
        newLine,
      )
    }
    case 'insert': {
      const above = rows[action.index]
      if (!above) return state
      return to(rows.toSpliced(action.index + 1, 0, { ...above, beats: action.block }), newLine)
    }
    // A line the count skipped before its first one.
    case 'lead':
      return to([{ part: action.part, beats: action.beats }, ...rows], newLine)
    case 'remove':
      return to(rows.filter((_, i) => i !== action.index))
    // The same part under another name, in what can be undone to as well.
    case 'rename': {
      const named = (list: VinylRow[]): VinylRow[] =>
        list.map((row) => (row.part === action.from ? { ...row, part: action.to } : row))
      return {
        rows: named(rows),
        newLine,
        past: past.map((sheet) => ({ ...sheet, rows: named(sheet.rows) })),
      }
    }
    case 'restart':
      return to([])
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
  return value.flatMap((entry) => {
    const { part, beats } = (entry ?? {}) as Record<string, unknown>
    if (typeof part !== 'string' || typeof beats !== 'number') return []
    return Number.isInteger(beats / BAR) && beats > 0 ? [{ part, beats }] : []
  })
}
