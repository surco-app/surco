import {
  DEFAULT_PRINTER,
  type LabelPrinter,
  SYSTEM_EDGE_MM,
  SYSTEM_PRINTER_ID,
  usualSizes,
} from '../../../shared/labelPrinters'
import {
  type LabelRoom,
  layLabel,
  SMALLEST,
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
const TYPE = 34
const LEFT = 12
const TOP = 5
const RIGHT = 8
// The raised bars of the font itself are too small to read on the turntable.
const RAISED = { type: 22, up: 11 }

const FAMILY = 'HarmonyOS Sans'
const font = (size: number): string => `400 ${size}px "${FAMILY}", system-ui, sans-serif`

let loading: Promise<void> | null = null
export function loadLabelFont(): Promise<void> {
  loading ??= new FontFace(FAMILY, 'url("./fonts/HarmonyOS_Sans_Regular.ttf")').load().then(
    (face) => void document.fonts.add(face),
    (error) => {
      loading = null
      throw error
    },
  )
  return loading
}

export function labelPieces(line: string): { text: string; raised: boolean }[] {
  return line
    .split(/(⁺[¹²³])/)
    .filter(Boolean)
    .map((text) =>
      text.startsWith('⁺')
        ? { text: `+${'¹²³'.indexOf(text[1]) + 1}`, raised: true }
        : { text, raised: false },
    )
}

function widthOf(ctx: CanvasRenderingContext2D, piece: { text: string; raised: boolean }): number {
  ctx.font = font(piece.raised ? RAISED.type : TYPE)
  return ctx.measureText(piece.text).width
}

const measureOn =
  (ctx: CanvasRenderingContext2D) =>
  (text: string): number =>
    labelPieces(text).reduce((sum, p) => sum + widthOf(ctx, p), 0)

const roomOf = (page: LabelPage): LabelRoom => ({
  width: page.width - LEFT - RIGHT,
  height: page.height - TOP,
  line: TYPE,
})

export interface LabelSheets {
  page: LabelPage
  // What goes on each label of the roll, in order.
  labels: VinylLabelText[]
}

// Read whichever way can be read: on a narrow roll one label would do in type nobody sees. When
// both can, the one that takes fewer labels, then the bigger type, and standing when it makes no
// difference.
export function betterReading<T extends { labels: VinylLabelText[]; scale: number }>(
  standing: T,
  lying: T,
): T {
  const fewer = standing.labels.length - lying.labels.length
  const bothRead = Math.min(standing.scale, lying.scale) >= SMALLEST
  if (bothRead && fewer !== 0) return fewer > 0 ? lying : standing
  return lying.scale > standing.scale ? lying : standing
}

export function labelSheets(
  ctx: CanvasRenderingContext2D,
  label: VinylLabelText,
  printer: LabelPrinter,
): LabelSheets {
  const measure = measureOn(ctx)
  const [standing, lying] = labelPages(printer).map((page) => {
    const room = roomOf(page)
    const labels = splitLabel(label, measure, room)
    return { page, labels, scale: Math.min(...labels.map((l) => layLabel(l, measure, room).scale)) }
  })
  return betterReading(standing, lying)
}

export function drawLabel(
  ctx: CanvasRenderingContext2D,
  label: VinylLabelText,
  page: LabelPage,
): void {
  const { lines, scale } = layLabel(label, measureOn(ctx), roomOf(page))
  const pieces = lines.map(labelPieces)
  ctx.save()
  ctx.fillStyle = '#000'
  ctx.textBaseline = 'alphabetic'
  ctx.translate(LEFT, TOP)
  ctx.scale(scale, scale)
  ctx.font = font(TYPE)
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ctx.measureText('B')
  const baseline = (TYPE - up - down) / 2 + up
  pieces.forEach((line, i) => {
    let x = 0
    for (const p of line) {
      const width = widthOf(ctx, p)
      ctx.fillText(p.text, x, i * TYPE + baseline - (p.raised ? RAISED.up : 0))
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

function labelBitmaps(label: VinylLabelText, printer: LabelPrinter): HTMLCanvasElement[] {
  const { page, labels } = labelSheets(newCanvas().ctx, label, printer)
  return labels.map((one) => labelBitmap(one, page, printer))
}

// Always as wide as the head: a label read on its side goes to the printer lying down.
function labelBitmap(
  label: VinylLabelText,
  page: LabelPage,
  printer: LabelPrinter,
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
  drawLabel(ctx, label, page)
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
): Promise<boolean> {
  await loadLabelFont()
  const bitmaps = labelBitmaps(label, printer)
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
