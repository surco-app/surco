// The printers a DJ prints labels with. Each one keeps the size of its roll, which no printer
// tells.

export interface LabelSize {
  // Millimetres, as the rolls are sold: first the side that goes across the head.
  across: number
  along: number
}

export interface LabelPrinter {
  // The name it goes by over Bluetooth, or how that name begins.
  id: string
  model: string
  dpi: number
  // Dots of the print head, 0 when it reaches the whole label.
  head: number
  size: LabelSize
}

export const SYSTEM_PRINTER_ID = 'system'

// What Surco prints with until another one is found.
export const DEFAULT_PRINTER: LabelPrinter = {
  id: 'B1-',
  model: 'B1',
  dpi: 203,
  head: 384,
  size: { across: 50, along: 30 },
}

// Any printer the computer already knows, through its own print window.
export const SYSTEM_PRINTER: LabelPrinter = {
  id: SYSTEM_PRINTER_ID,
  model: '',
  dpi: 600,
  head: 0,
  size: { across: 62, along: 29 },
}

// The edge the printers of the computer cannot reach.
export const SYSTEM_EDGE_MM = 2

export const MIN_LABEL_MM = 8
export const MAX_LABEL_MM = 120

const size = (across: number, along: number): LabelSize => ({ across, along })
const NARROW = [size(12, 40), size(12, 30), size(12, 22), size(14, 40), size(15, 30), size(15, 50)]
const WIDE = [size(50, 30), size(40, 30), size(40, 20), size(50, 50), size(50, 80)]
const SYSTEM = [size(62, 29), size(89, 36), size(54, 25), size(50, 30)]

// The usual sizes of the rolls each one takes. Any other is written by hand.
export function usualSizes({ id, head, dpi }: LabelPrinter): LabelSize[] {
  if (id === SYSTEM_PRINTER_ID) return SYSTEM
  return (head / dpi) * 25.4 < 20 ? NARROW : WIDE
}

export const sameSize = (a: LabelSize, b: LabelSize): boolean =>
  a.across === b.across && a.along === b.along

export const validLabelSide = (mm: unknown): mm is number =>
  typeof mm === 'number' && mm >= MIN_LABEL_MM && mm <= MAX_LABEL_MM

export function normalizeLabelPrinters(value: unknown): LabelPrinter[] | undefined {
  if (!Array.isArray(value)) return undefined
  const printers: LabelPrinter[] = []
  for (const entry of value) {
    const { id, model, dpi, head, size: roll } = (entry ?? {}) as Record<string, unknown>
    const { across, along } = (roll ?? {}) as Record<string, unknown>
    if (typeof id !== 'string' || !id || typeof model !== 'string') continue
    if (typeof dpi !== 'number' || !(dpi > 0) || typeof head !== 'number' || !(head >= 0)) continue
    if (!validLabelSide(across) || !validLabelSide(along)) continue
    if (printers.some((p) => p.id === id)) continue
    printers.push({ id, model, dpi, head, size: { across, along } })
  }
  return printers.length > 0 ? printers : undefined
}
