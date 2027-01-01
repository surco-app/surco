import { layLabel, type VinylLabelText } from '../../../shared/vinylFormat'

// The 30×50 mm label in dots of the Niimbot B1, 8 to the millimetre, standing on its short
// side. The head prints 384 of the 400 dots of the long side.
export const LABEL_DOTS = { width: 240, height: 384, paper: 400 }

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

export function drawLabel(ctx: CanvasRenderingContext2D, label: VinylLabelText): void {
  const widthOf = (p: { text: string; raised: boolean }): number => {
    ctx.font = font(p.raised ? RAISED.type : TYPE)
    return ctx.measureText(p.text).width
  }
  const measure = (text: string): number =>
    labelPieces(text).reduce((sum, p) => sum + widthOf(p), 0)
  const { lines, scale } = layLabel(label, measure, {
    width: LABEL_DOTS.width - LEFT - RIGHT,
    height: LABEL_DOTS.height - TOP,
    line: TYPE,
  })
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
      const width = widthOf(p)
      ctx.fillText(p.text, x, i * TYPE + baseline - (p.raised ? RAISED.up : 0))
      x += width
    }
  })
  ctx.restore()
}

// The roll comes out long side across, so the label goes to the printer lying down.
export function labelBitmap(label: VinylLabelText): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = LABEL_DOTS.height
  canvas.height = LABEL_DOTS.width
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('No 2D canvas')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.translate(0, canvas.height)
  ctx.rotate(-Math.PI / 2)
  drawLabel(ctx, label)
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
  | 'failed'

// The codes are the printer's own, PrinterErrorCode in niimbluelib.
const SAID: Record<number, PrintProblem> = {
  1: 'coverOpen',
  2: 'noPaper',
  3: 'lowBattery',
  8: 'noPaper',
}

export async function printProblem(error: unknown): Promise<PrintProblem> {
  if (error instanceof DOMException && error.name === 'NotFoundError')
    return (await navigator.bluetooth.getAvailability()) ? 'notFound' : 'bluetoothOff'
  const reason = (error as { reasonId?: unknown } | null)?.reasonId
  return (typeof reason === 'number' && SAID[reason]) || 'failed'
}

const PRINTER_SERVICE = 'e7810a71-73ae-499d-8c15-faa9aef0c3f2'

// Chromium leaves Web Bluetooth out on Linux.
export const canPrint = (): boolean => 'bluetooth' in navigator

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

export async function printLabel(label: VinylLabelText): Promise<void> {
  const [{ ImageEncoder, NiimbotBluetoothClient, PageColorType }] = await Promise.all([
    import('@mmote/niimbluelib'),
    loadLabelFont(),
  ])
  const image = ImageEncoder.encodeCanvas(labelBitmap(label), PageColorType.SingleColor, 'top')
  const authorizedDevice = await navigator.bluetooth.requestDevice({
    filters: [{ namePrefix: 'B1-' }],
    optionalServices: [PRINTER_SERVICE],
  })
  const client = new NiimbotBluetoothClient()
  await connected(client, authorizedDevice, async () => {
    const task = client.protocol.newPrintTask('B1', { totalPages: 1, density: 3 })
    try {
      await task.printInit()
      await task.printPage(image, 1)
      await task.waitForFinished()
    } finally {
      // A printer that stopped answering must not hide what went wrong before.
      await client.protocol.printEnd().catch(() => {})
    }
  })
}
