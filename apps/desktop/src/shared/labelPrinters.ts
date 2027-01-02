// The printers a DJ prints labels with. Each one keeps the size of its roll, which no printer
// tells.

export interface LabelSize {
  // Millimetres, as the rolls are sold: first the side that goes across the head.
  across: number
  along: number
}

// Where the text starts, in millimetres from the corner of what can be printed.
export interface LabelSpot {
  x: number
  y: number
}

export interface LabelPrinter {
  // The name it goes by over Bluetooth, or how that name begins.
  id: string
  model: string
  dpi: number
  // Dots of the print head, 0 when it reaches the whole label.
  head: number
  size: LabelSize
  // Where the DJ dragged the text to on this roll.
  spot?: LabelSpot
  // Nobody has printed on it or found it yet, whatever has been set for it meanwhile.
  guess?: true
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

// Every model niimbluelib knows. Listed here because the main process, which decides what can be
// paired with, does not load the library.
const MODELS = `
A1 A1_PRO A20 A203 A63 A8 A8_P B1 B1_PRO B1_SE B11 B16 B18 B18S B2 B2_PRO B203 B21
B21_PRO B21_C2B B21_L2B B21S B21S_C2B B3 B31 B32 B32R B3S B3S_A B3S_P B4 B4_PRO B50
B50W BETTY C1 D101 D11 D11_H D11_PRO D110 D110_M D11S EP1C EP2M_H EP3M ET10 FUST H1
H1S HI_D110 HI_NB_D11 JC_M90 JCB3S K2 K3 K3_ITD K3_W K4 M2_H M3 MP3K MP3K_W N1 P1
P18 P1S S1 S3 S6 S6_P T2S T6 T7 T8 T8S TP2M_H Z401
`

const bare = (name: string): string => name.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
const KNOWN_MODELS = new Set(MODELS.trim().split(/\s+/).map(bare))

// They go by their model, a hyphen and the serial number, and so does other gear a DJ has on.
export const isLabelPrinterName = (name: string): boolean =>
  KNOWN_MODELS.has(bare(name.slice(0, name.lastIndexOf('-'))))

export const MAX_LABEL_COPIES = 10

export const normalizeLabelCopies = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_LABEL_COPIES
    ? value
    : undefined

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

const normalizeSpot = (value: unknown): { spot?: LabelSpot } => {
  const { x, y } = (value ?? {}) as Record<string, unknown>
  const inside = (mm: unknown): mm is number =>
    typeof mm === 'number' && mm >= 0 && mm <= MAX_LABEL_MM
  return inside(x) && inside(y) ? { spot: { x, y } } : {}
}

export function normalizeLabelPrinters(value: unknown): LabelPrinter[] | undefined {
  if (!Array.isArray(value)) return undefined
  const printers: LabelPrinter[] = []
  for (const entry of value) {
    const {
      id,
      model,
      dpi,
      head,
      size: roll,
      spot,
      guess,
    } = (entry ?? {}) as Record<string, unknown>
    const { across, along } = (roll ?? {}) as Record<string, unknown>
    if (typeof id !== 'string' || !id || typeof model !== 'string') continue
    if (typeof dpi !== 'number' || !(dpi > 0) || typeof head !== 'number' || !(head >= 0)) continue
    if (!validLabelSide(across) || !validLabelSide(along)) continue
    if (printers.some((p) => p.id === id)) continue
    printers.push({
      id,
      model,
      dpi,
      head,
      size: { across, along },
      ...normalizeSpot(spot),
      ...(guess === true ? { guess } : {}),
    })
  }
  return printers.length > 0 ? printers : undefined
}
