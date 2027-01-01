import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow, type WebContents } from 'electron'
import {
  isLabelPrinterName,
  type LabelSize,
  SYSTEM_EDGE_MM,
  validLabelSide,
} from '../shared/labelPrinters'

const SEARCH_MS = 12_000

// Electron leaves the choice of the Bluetooth device to the app. The page asks for the printer
// it wants by name, and nothing that is not called like a label printer can be paired with. The
// search has no end of its own: without one, a printer that is off would leave it waiting.
export function pickLabelPrinter(contents: Pick<WebContents, 'on'>): void {
  let answer: ((deviceId: string) => void) | null = null
  let timer: NodeJS.Timeout | undefined
  const settle = (deviceId: string): void => {
    clearTimeout(timer)
    timer = undefined
    const pending = answer
    answer = null
    pending?.(deviceId)
  }
  contents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault()
    answer = callback
    const printer = devices.find((d) => isLabelPrinterName(d.deviceName))
    if (printer) settle(printer.deviceId)
    else timer ??= setTimeout(() => settle(''), SEARCH_MS)
  })
}

const PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/
const MICRONS = 1000

// Each label alone on a page of its own size.
export function labelPageHtml(images: string[], { across, along }: LabelSize): string {
  const pictures = images.length > 0 && images.every((image) => PNG.test(image))
  if (!pictures || !validLabelSide(across) || !validLabelSide(along)) throw new Error('Not a label')
  return `<!DOCTYPE html><style>@page{size:${across}mm ${along}mm;margin:0}body{margin:0}div{display:flex;align-items:center;justify-content:center;height:${along}mm;overflow:hidden}div+div{break-before:page}img{width:${across - 2 * SYSTEM_EDGE_MM}mm;height:${along - 2 * SYSTEM_EDGE_MM}mm}</style>${images.map((image) => `<div><img src="${image}"></div>`).join('')}`
}

// Prints through the window of the system, for the printers of any other brand. False when it is
// closed without printing.
export async function printLabelPages(images: string[], size: LabelSize): Promise<boolean> {
  const html = labelPageHtml(images, size)
  // From a file: Chromium refuses an address over 2 MB, which a few copies of a big label go past.
  const folder = await mkdtemp(join(tmpdir(), 'surco-label-'))
  const page = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, javascript: false },
  })
  try {
    const file = join(folder, 'label.html')
    await writeFile(file, html)
    await page.loadFile(file)
    return await new Promise<boolean>((resolve, reject) => {
      page.webContents.print(
        {
          silent: false,
          margins: { marginType: 'none' },
          landscape: false,
          pageSize: { width: size.across * MICRONS, height: size.along * MICRONS },
        },
        (printed, reason) => {
          if (printed) resolve(true)
          else if (/cancel/i.test(reason)) resolve(false)
          else reject(new Error(reason || 'Print failed'))
        },
      )
    })
  } finally {
    page.destroy()
    await rm(folder, { recursive: true, force: true })
  }
}
