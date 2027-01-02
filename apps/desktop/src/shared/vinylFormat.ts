import { blockLabel, type VinylBlock, type VinylPart, type VinylRow } from './vinylCount'

// How the count is written on the label. Every DJ has their own way: "12. BASE" a line each, or
// "12B-4S-8R" in a run.
export interface VinylFormat {
  first: 'number' | 'part'
  by: 'name' | 'key'
  between: string
  // A line for each part, or one after the other with the separator.
  lines: boolean
  separator: string
}

export const VINYL_FORMATS = {
  lines: { first: 'number', by: 'name', between: '. ', lines: true, separator: '-' },
  run: { first: 'number', by: 'key', between: '', lines: false, separator: '-' },
  partFirst: { first: 'part', by: 'name', between: ' ', lines: true, separator: '-' },
} as const satisfies Record<string, VinylFormat>

export type VinylFormatId = keyof typeof VINYL_FORMATS | 'own'

export const VINYL_FORMAT_IDS: readonly VinylFormatId[] = ['lines', 'run', 'partFirst', 'own']

export const DEFAULT_OWN_FORMAT: VinylFormat = {
  first: 'number',
  by: 'key',
  between: '',
  lines: false,
  separator: ' / ',
}

export const MAX_FORMAT_TEXT = 4

export interface VinylLabelText {
  // Each part as it is written, with its separator behind when they go in a run.
  entries: string[]
  run: boolean
}

export function vinylLabelText(
  rows: readonly VinylRow[],
  parts: readonly VinylPart[],
  block: VinylBlock,
  format: VinylFormat,
): VinylLabelText {
  const entries = rows.map((row, i) => {
    const key = format.by === 'key' && parts.find((p) => p.name === row.part)?.key
    const part = key || row.part.toUpperCase()
    const number = blockLabel(row.beats, block)
    const [a, b] = format.first === 'number' ? [number, part] : [part, number]
    const behind = format.lines || i === rows.length - 1 ? '' : format.separator
    return `${a}${format.between}${b}${behind}`
  })
  return { entries, run: !format.lines }
}

export const plainLabel = ({ entries, run }: VinylLabelText): string =>
  entries.join(run ? '' : '\n')

export interface LabelRoom {
  width: number
  height: number
  line: number
}

// Breaks the text in lines and says how much the type shrinks for it to fit, from its usual size
// down. `line` is the height of a line at that size.
export function layLabel(
  { entries, run }: VinylLabelText,
  measure: (text: string) => number,
  room: LabelRoom,
): { lines: string[]; scale: number } {
  const widthOf = (text: string): number => measure(text.trimEnd())
  const scaleOf = (lines: string[]): number =>
    Math.min(
      1,
      room.height / (room.line * Math.max(1, lines.length)),
      room.width / Math.max(1, ...lines.map(widthOf)),
    )
  if (!run) return { lines: entries, scale: scaleOf(entries) }

  const broken = (width: number): string[] =>
    entries.reduce<string[]>((lines, entry) => {
      const last = lines.length - 1
      if (last >= 0 && widthOf(lines[last] + entry) <= width) lines[last] += entry
      else lines.push(entry)
      return lines
    }, [])
  // Smaller type makes room for more in a line, so the best break is looked for and not worked out.
  let best = { lines: broken(room.width), scale: 0 }
  for (let percent = 100; percent > 0 && percent / 100 > best.scale; percent -= 1) {
    const lines = broken((room.width * 100) / percent)
    const scale = scaleOf(lines)
    if (scale > best.scale) best = { lines, scale }
  }
  return best
}

// The labels the count takes at the size the DJ chose: what does not fit goes on in another, each
// filled before the next, so what was written stays where it was. The type is never made smaller
// to save a label, which is for the DJ to decide.
export function splitLabel(
  label: VinylLabelText,
  measure: (text: string) => number,
  room: LabelRoom,
): VinylLabelText[] {
  const { entries, run } = label
  const scaleOf = (some: string[]): number => layLabel({ entries: some, run }, measure, room).scale
  // What a part alone on a label gets: more labels do not make a long name fit better.
  const usual = Math.min(1, ...entries.map((entry) => scaleOf([entry])))
  if (scaleOf(entries) >= usual) return [label]
  return entries
    .reduce<string[][]>((labels, entry) => {
      const last = labels.length - 1
      if (last >= 0 && scaleOf([...labels[last], entry]) >= usual) labels[last].push(entry)
      else labels.push([entry])
      return labels
    }, [])
    .map((some) => ({ entries: some, run }))
}

// The label holding the first part that differs between two countings, which while counting is the
// one being written, or null when they say the same. It goes by the parts and not by the labels,
// since one part more can share all of them out again.
export function changedLabel(
  was: readonly VinylLabelText[],
  now: readonly VinylLabelText[],
): number | null {
  const before = was.flatMap((label) => label.entries)
  const after = now.flatMap((label) => label.entries)
  const last = Math.min(before.length, after.length) - 1
  // The last part of a run has no separator, and gets or loses it with the one behind.
  const same = (i: number): boolean =>
    before[i] === after[i] ||
    (before.length !== after.length &&
      i === last &&
      (before[i].startsWith(after[i]) || after[i].startsWith(before[i])))
  const length = Math.max(before.length, after.length)
  const at = Array.from({ length }, (_, i) => i).find((i) => !same(i))
  if (at === undefined) return null
  // A part taken out is looked for where it was.
  let seen = 0
  const holding = (after.length < before.length ? was : now).findIndex((label) => {
    seen += label.entries.length
    return at < seen
  })
  return Math.min(holding, now.length - 1)
}

export function normalizeVinylFormat(value: unknown): VinylFormatId | undefined {
  return VINYL_FORMAT_IDS.find((id) => id === value)
}

export function normalizeVinylOwnFormat(value: unknown): VinylFormat | undefined {
  const { first, by, between, lines, separator } = (value ?? {}) as Record<string, unknown>
  if (first !== 'number' && first !== 'part') return undefined
  if (by !== 'name' && by !== 'key') return undefined
  if (typeof between !== 'string' || typeof separator !== 'string' || typeof lines !== 'boolean')
    return undefined
  return {
    first,
    by,
    between: between.slice(0, MAX_FORMAT_TEXT),
    lines,
    separator: separator.slice(0, MAX_FORMAT_TEXT),
  }
}
