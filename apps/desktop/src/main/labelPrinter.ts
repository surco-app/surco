import type { WebContents } from 'electron'

const SEARCH_MS = 12_000

// Electron leaves the choice of the Bluetooth device to the app. Surco only ever wants the
// label printer, so nothing else around can be paired with, whatever the page asks for. The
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
    const printer = devices.find((d) => d.deviceName.startsWith('B1-'))
    if (printer) settle(printer.deviceId)
    else timer ??= setTimeout(() => settle(''), SEARCH_MS)
  })
}
