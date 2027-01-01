import { LABEL_FONT_SIZE, type LabelFont, TIGHT_SPACING } from '../../../shared/labelFont'
import {
  DEFAULT_PRINTER,
  type LabelPrinter,
  type LabelSpot,
  SYSTEM_EDGE_MM,
  SYSTEM_PRINTER_ID,
  usualSizes,
} from '../../../shared/labelPrinters'
import {
  type LabelRoom,
  layLabel,
  splitLabel,
  type VinylLabelText,
} from '../../../shared/vinylFormat'

// The label is laid out in units of an eighth of a millimetre, the dots of the Niimbot B1, and
// every other printer scales them to its own.
const UNITS = 8
// 203 dpi heads are made of eight dots to the millimetre.
const dotsPerMm = (dpi: number): number => (dpi === 203 ? UNITS : dpi / 25.4)

export interface LabelPage {
  // What can be printed, as the label is read.
  width: number
  height: number
  paper: { width: number; height: number }
  // Read with the roll on its side.
  turned: boolean
}

// The two ways a label can be read, the one that stands on its short side first.
export function labelPages({ id, dpi, head, size }: LabelPrinter): LabelPage[] {
  const edge = id === SYSTEM_PRINTER_ID ? SYSTEM_EDGE_MM * UNITS : 0
  const paper = { across: size.across * UNITS, along: size.along * UNITS }
  const reach = head ? (head * UNITS) / dotsPerMm(dpi) : paper.across
  const across = Math.min(paper.across, reach) - 2 * edge
  const along = paper.along - 2 * edge
  return [
    {
      width: across,
      height: along,
      paper: { width: paper.across, height: paper.along },
      turned: false,
    },
    {
      width: along,
      height: across,
      paper: { width: paper.along, height: paper.across },
      turned: true,
    },
  ].sort((a, b) => b.paper.height - a.paper.height)
}

// Tried on paper on 01/01/2027 against a label made in the Niimbot app with HarmonyOS Sans 12
// and line spacing −0.7: 34 dots of type and of line, and the text tight to the corner.
const TYPE = 34 / 12
const LEFT = 12
const TOP = 5
const RIGHT = 8
// The raised bars of the font itself are too small to read on the turntable.
const RAISED = { type: 22 / 34, up: 11 / 34 }

const FAMILY = 'HarmonyOS Sans'

interface Type {
  // The height of the type and of a line, in units.
  size: number
  line: number
  css: (size: number) => string
}

function typeOf({ family, size, bold, spacing }: LabelFont): Type {
  const own = family ? `"${family.replace(/["\\]/g, '\\$&')}", ` : ''
  return {
    size: size * TYPE,
    line: size * TYPE + (spacing - TIGHT_SPACING) * UNITS,
    css: (px) => `${bold ? 700 : 400} ${px}px ${own}"${FAMILY}", system-ui, sans-serif`,
  }
}

let loading: Promise<void> | null = null
export function loadLabelFont(): Promise<void> {
  const face = (file: string, weight: string): Promise<FontFace> =>
    new FontFace(FAMILY, `url("./fonts/HarmonyOS_Sans_${file}.ttf")`, { weight }).load()
  loading ??= Promise.all([face('Regular', '400'), face('Bold', '700')]).then(
    (faces) => {
      for (const one of faces) document.fonts.add(one)
    },
    (error) => {
      loading = null
      throw error
    },
  )
  return loading
}

// The fonts of the computer, by family. None when it does not say.
export async function computerFonts(): Promise<string[]> {
  const { queryLocalFonts } = window as unknown as {
    queryLocalFonts?: () => Promise<{ family: string }[]>
  }
  const fonts = (await queryLocalFonts?.()) ?? []
  // The ones that start with a dot are the system's own, which no program offers.
  const families = new Set(fonts.map((f) => f.family).filter((f) => f && !f.startsWith('.')))
  families.delete(FAMILY)
  return [...families].sort((a, b) => a.localeCompare(b))
}

export function labelPieces(line: string): { text: string; raised: boolean }[] {
  return line
    .split(/(⁺[⁰¹²³⁴⁵⁶⁷⁸⁹]+)/)
    .filter(Boolean)
    .map((text) =>
      text.startsWith('⁺')
        ? {
            text: `+${[...text.slice(1)].map((d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(d)).join('')}`,
            raised: true,
          }
        : { text, raised: false },
    )
}

function widthOf(
  ctx: CanvasRenderingContext2D,
  piece: { text: string; raised: boolean },
  type: Type,
): number {
  ctx.font = type.css(piece.raised ? type.size * RAISED.type : type.size)
  return ctx.measureText(piece.text).width
}

const measureOn =
  (ctx: CanvasRenderingContext2D, type: Type) =>
  (text: string): number =>
    labelPieces(text).reduce((sum, p) => sum + widthOf(ctx, p, type), 0)

const roomOf = (page: LabelPage, type: Type): LabelRoom => ({
  width: page.width - LEFT - RIGHT,
  height: page.height - TOP,
  line: type.line,
})

export interface LabelSheets {
  page: LabelPage
  // What goes on each label of the roll, in order.
  labels: VinylLabelText[]
}

// Less than this is not seen on the label, and turning it for so little would waste others.
const UNSEEN = 0.1

// The way that keeps the type nearest to the size chosen, as on a narrow roll, where one of them
// leaves it too small to read. Then the one that takes fewer labels, and standing if both are equal.
export function betterReading<T extends { labels: VinylLabelText[]; scale: number }>(
  standing: T,
  lying: T,
): T {
  const bigger = lying.scale - standing.scale
  if (Math.abs(bigger) > UNSEEN) return bigger > 0 ? lying : standing
  return lying.labels.length < standing.labels.length ? lying : standing
}

export function labelSheets(
  ctx: CanvasRenderingContext2D,
  label: VinylLabelText,
  printer: LabelPrinter,
  font: LabelFont,
): LabelSheets {
  const type = typeOf(font)
  const measure = measureOn(ctx, type)
  const [standing, lying] = labelPages(printer).map((page) => {
    const room = roomOf(page, type)
    const labels = splitLabel(label, measure, room)
    return { page, labels, scale: Math.min(...labels.map((l) => layLabel(l, measure, room).scale)) }
  })
  return betterReading(standing, lying)
}

// The biggest size that leaves the whole count in one label, whichever way it is read, or null when
// not even the smallest does.
export function fittingSize(
  ctx: CanvasRenderingContext2D,
  label: VinylLabelText,
  printer: LabelPrinter,
  font: LabelFont,
): number | null {
  const pages = labelPages(printer)
  const fits = (size: number): boolean => {
    const type = typeOf({ ...font, size })
    const measure = measureOn(ctx, type)
    return pages.some((page) => layLabel(label, measure, roomOf(page, type)).scale >= 1)
  }
  let { min, max } = LABEL_FONT_SIZE
  if (!fits(min)) return null
  while (min < max) {
    const middle = Math.ceil((min + max) / 2)
    if (fits(middle)) min = middle
    else max = middle - 1
  }
  return min
}

export interface LabelBlock {
  lines: string[]
  scale: number
  x: number
  y: number
  width: number
  height: number
}

// As near to where it was dragged as the label lets it: moving the text neither cuts it nor makes
// it smaller, so a longer count slides back towards the corner.
export function keepInside(
  spot: { x: number; y: number },
  block: { width: number; height: number },
  page: LabelPage,
): { x: number; y: number } {
  const clamp = (at: number, most: number): number => Math.min(Math.max(0, at), most)
  return {
    x: clamp(spot.x, Math.max(LEFT, page.width - RIGHT - block.width)),
    y: clamp(spot.y, Math.max(TOP, page.height - block.height)),
  }
}

export const spotUnits = (spot: LabelSpot | undefined): { x: number; y: number } =>
  spot ? { x: spot.x * UNITS, y: spot.y * UNITS } : { x: LEFT, y: TOP }

export const unitsSpot = ({ x, y }: { x: number; y: number }): LabelSpot => ({
  x: x / UNITS,
  y: y / UNITS,
})

// Where the text goes on the label and how big.
export function labelBlock(
  ctx: CanvasRenderingContext2D,
  label: VinylLabelText,
  page: LabelPage,
  font: LabelFont,
  spot: LabelSpot | undefined,
): LabelBlock {
  const type = typeOf(font)
  const measure = measureOn(ctx, type)
  const { lines, scale } = layLabel(label, measure, roomOf(page, type))
  const width = Math.max(0, ...lines.map((line) => measure(line.trimEnd()))) * scale
  const height = lines.length * type.line * scale
  return { lines, scale, width, height, ...keepInside(spotUnits(spot), { width, height }, page) }
}

export function drawLabel(
  ctx: CanvasRenderingContext2D,
  { lines, scale, x: left, y: top }: LabelBlock,
  font: LabelFont,
): void {
  const type = typeOf(font)
  ctx.save()
  ctx.fillStyle = '#000'
  ctx.textBaseline = 'alphabetic'
  ctx.translate(left, top)
  ctx.scale(scale, scale)
  ctx.font = type.css(type.size)
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ctx.measureText('B')
  const baseline = (type.line - up - down) / 2 + up
  lines.map(labelPieces).forEach((line, i) => {
    let x = 0
    for (const p of line) {
      const width = widthOf(ctx, p, type)
      ctx.fillText(p.text, x, i * type.line + baseline - (p.raised ? type.size * RAISED.up : 0))
      x += width
    }
  })
  ctx.restore()
}

function newCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('No 2D canvas')
  return { canvas, ctx }
}

function labelBitmaps(
  label: VinylLabelText,
  printer: LabelPrinter,
  font: LabelFont,
): HTMLCanvasElement[] {
  const { page, labels } = labelSheets(newCanvas().ctx, label, printer, font)
  return labels.map((one) => labelBitmap(one, page, printer, font))
}

// Always as wide as the head: a label read on its side goes to the printer lying down.
function labelBitmap(
  label: VinylLabelText,
  page: LabelPage,
  printer: LabelPrinter,
  font: LabelFont,
): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas()
  const dots = dotsPerMm(printer.dpi) / UNITS
  const [across, along] = page.turned ? [page.height, page.width] : [page.width, page.height]
  canvas.width = Math.round(across * dots)
  canvas.height = Math.round(along * dots)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  if (page.turned) {
    ctx.translate(0, canvas.height)
    ctx.rotate(-Math.PI / 2)
  }
  ctx.scale(dots, dots)
  drawLabel(ctx, labelBlock(ctx, label, page, font, printer.spot), font)
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
  // The encoder prints every dot that is not pure white, the soft edges of the type included.
  for (let i = 0; i < image.data.length; i += 4)
    image.data.fill(image.data[i] < 128 ? 0 : 255, i, i + 3)
  ctx.putImageData(image, 0, 0)
  return canvas
}

export type PrintProblem =
  | 'bluetoothOff'
  | 'notFound'
  | 'coverOpen'
  | 'noPaper'
  | 'lowBattery'
  | 'unknownModel'
  | 'failed'

// The codes are the printer's own, PrinterErrorCode in niimbluelib.
const SAID: Record<number, PrintProblem> = {
  1: 'coverOpen',
  2: 'noPaper',
  3: 'lowBattery',
  8: 'noPaper',
}

// The library does not know how to talk to it.
export class UnknownPrinter extends Error {
  constructor(readonly model: string) {
    super(`No way to print on ${model}`)
  }
}

export async function printProblem(error: unknown): Promise<PrintProblem> {
  if (error instanceof UnknownPrinter) return 'unknownModel'
  if (error instanceof DOMException && error.name === 'NotFoundError')
    return (await navigator.bluetooth.getAvailability()) ? 'notFound' : 'bluetoothOff'
  const reason = (error as { reasonId?: unknown } | null)?.reasonId
  return (typeof reason === 'number' && SAID[reason]) || 'failed'
}

// LabelType.WithGaps in niimbluelib.
const WITH_GAPS = 1

const PRINTER_SERVICE = 'e7810a71-73ae-499d-8c15-faa9aef0c3f2'

// Chromium leaves Web Bluetooth out on Linux.
export const hasBluetooth = (): boolean => 'bluetooth' in navigator

// Works with the printer and lets go of it whatever happens: it takes one connection at a time,
// and kept open neither the phone nor the next label could reach it. The device is let go of as
// well because the client only knows of a link it finished setting up.
export async function connected(
  client: {
    connect: (options: { authorizedDevice: BluetoothDevice }) => Promise<unknown>
    disconnect: () => Promise<void>
  },
  authorizedDevice: BluetoothDevice,
  work: () => Promise<void>,
): Promise<void> {
  try {
    await client.connect({ authorizedDevice })
    await work()
  } finally {
    await client.disconnect().catch(() => {})
    authorizedDevice.gatt?.disconnect()
  }
}

// Connects to the first printer not known yet and asks it what it is. The roll it takes is a guess
// for the DJ to put right.
export async function findPrinter(known: LabelPrinter[]): Promise<LabelPrinter> {
  const { modelsLibrary, NiimbotBluetoothClient } = await import('@mmote/niimbluelib')
  // Typed here because the types of Web Bluetooth do not know of the exclusions yet.
  const wanted: RequestDeviceOptions & { exclusionFilters?: BluetoothLEScanFilter[] } = {
    // By their first letter, as the library does: the name over Bluetooth is not always the one
    // it has for the model. The main process leaves out what is not called like a printer.
    filters: [...new Set(modelsLibrary.map(({ model }) => model[0]))].map((namePrefix) => ({
      namePrefix,
    })),
    // An empty list is refused.
    ...(known.length ? { exclusionFilters: known.map(({ id }) => ({ namePrefix: id })) } : {}),
    optionalServices: [PRINTER_SERVICE],
  }
  const authorizedDevice = await navigator.bluetooth.requestDevice(wanted)
  const client = new NiimbotBluetoothClient()
  let found: LabelPrinter | undefined
  await connected(client, authorizedDevice, async () => {
    const name = authorizedDevice.name ?? ''
    const meta = client.getModelMetadata()
    // A task is asked for a label with gaps, which the printers of tape or tags do not take.
    if (!meta || !client.getPrintTaskType() || !meta.paperTypes.includes(WITH_GAPS))
      throw new UnknownPrinter(name.split('-')[0])
    const info = client.getPrinterInfo()
    const head = info.capabilities?.printheadWidth || info.printheadWidth
    const printer = {
      id: name,
      model: meta.model,
      dpi: meta.dpi,
      // One that does not say: 12 mm the narrow ones, which feed the label lengthwise, and 48 the rest.
      head: head || Math.round((meta.printDirection === 'left' ? 12 : 48) * dotsPerMm(meta.dpi)),
      size: DEFAULT_PRINTER.size,
    }
    found = { ...printer, size: usualSizes(printer)[0] }
  })
  if (!found) throw new Error('The printer said nothing')
  return found
}

// A whole set after another, so two labels of one record come off the roll together.
export const inSets = <T>(sheets: T[], copies: number): T[] =>
  Array.from({ length: copies }, () => sheets).flat()

// False when the DJ closed the print window of the system without printing.
export async function printLabel(
  label: VinylLabelText,
  printer: LabelPrinter,
  copies: number,
  font: LabelFont,
): Promise<boolean> {
  await loadLabelFont()
  const bitmaps = labelBitmaps(label, printer, font)
  if (printer.id === SYSTEM_PRINTER_ID)
    return window.api.printLabelPages(
      inSets(
        bitmaps.map((bitmap) => bitmap.toDataURL('image/png')),
        copies,
      ),
      printer.size,
    )

  const { ImageEncoder, NiimbotBluetoothClient, PageColorType } = await import('@mmote/niimbluelib')
  // 'top' is the bitmap as it is. The other way would turn it once more.
  const images = inSets(
    bitmaps.map((bitmap) => ImageEncoder.encodeCanvas(bitmap, PageColorType.SingleColor, 'top')),
    copies,
  )
  const authorizedDevice = await navigator.bluetooth.requestDevice({
    filters: [{ namePrefix: printer.id }],
    optionalServices: [PRINTER_SERVICE],
  })
  const client = new NiimbotBluetoothClient()
  await connected(client, authorizedDevice, async () => {
    const way = client.getPrintTaskType()
    if (!way) throw new UnknownPrinter(printer.model)
    const density = client.getModelMetadata()?.densityDefault
    const task = client.protocol.newPrintTask(way, { totalPages: images.length, density })
    try {
      await task.printInit()
      for (const image of images) {
        await task.printPage(image, 1)
        await task.waitForPageFinished()
      }
      await task.waitForFinished()
    } finally {
      // A printer that stopped answering must not hide what went wrong before.
      await client.protocol.printEnd().catch(() => {})
    }
  })
  return true
}
