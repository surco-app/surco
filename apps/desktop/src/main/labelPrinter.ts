import { BrowserWindow, type WebContents } from 'electron'
import { type LabelSize, SYSTEM_EDGE_MM, validLabelSide } from '../shared/labelPrinters'

const SEARCH_MS = 12_000

// A model, a hyphen and the serial number, as the Niimbots are called.
const PRINTER_NAME = /^[A-Z][A-Z0-9_-]*-[A-Z]*\d{3,}$/i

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
    const printer = devices.find((d) => PRINTER_NAME.test(d.deviceName))
    if (printer) settle(printer.deviceId)
    else timer ??= setTimeout(() => settle(''), SEARCH_MS)
  })
}

const PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/
const MICRONS = 1000

// The label alone on a page of its own size.
export function labelPageHtml(image: string, { across, along }: LabelSize): string {
  if (!PNG.test(image) || !validLabelSide(across) || !validLabelSide(along))
    throw new Error('Not a label')
  return `<!DOCTYPE html><style>@page{size:${across}mm ${along}mm;margin:0}html,body{margin:0;height:100%}body{display:flex;align-items:center;justify-content:center;overflow:hidden}img{width:${across - 2 * SYSTEM_EDGE_MM}mm;height:${along - 2 * SYSTEM_EDGE_MM}mm}</style><img src="${image}">`
}

// Prints through the window of the system, for the printers of any other brand. False when it is
// closed without printing.
export async function printLabelPage(image: string, size: LabelSize): Promise<boolean> {
  const html = labelPageHtml(image, size)
  const page = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, javascript: false },
  })
  try {
    await page.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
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
  }
}
