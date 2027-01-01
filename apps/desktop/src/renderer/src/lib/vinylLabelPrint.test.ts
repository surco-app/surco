// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PRINTER, SYSTEM_PRINTER } from '../../../shared/labelPrinters'
import {
  betterReading,
  connected,
  inSets,
  labelPages,
  labelPieces,
  printProblem,
  UnknownPrinter,
} from './vinylLabelPrint'

const bluetooth = (on: boolean): void => {
  vi.stubGlobal('navigator', { bluetooth: { getAvailability: async () => on } })
}

afterEach(() => vi.unstubAllGlobals())

describe('labelPieces', () => {
  it('raises the spare bars with plain digits, which read bigger than the signs of the font', () => {
    expect(labelPieces('5⁺¹. BAJA')).toEqual([
      { text: '5', raised: false },
      { text: '+1', raised: true },
      { text: '. BAJA', raised: false },
    ])
  })

  it('leaves the other ways of counting as they are written', () => {
    expect(labelPieces('3 (-12). BREAK')).toEqual([{ text: '3 (-12). BREAK', raised: false }])
  })
})

describe('labelPages', () => {
  it('keeps the label of the B1 as it was tried on paper', () => {
    expect(labelPages(DEFAULT_PRINTER)[0]).toEqual({
      width: 240,
      height: 384,
      paper: { width: 240, height: 400 },
      turned: true,
    })
  })

  // A narrow roll comes out standing already.
  it('does not turn a label whose long side goes along the roll', () => {
    const narrow = { ...DEFAULT_PRINTER, head: 96, size: { across: 12, along: 40 } }
    expect(labelPages(narrow)[0]).toMatchObject({ width: 96, height: 320, turned: false })
  })

  it('lays the same label out the same on a finer head', () => {
    const fine = { ...DEFAULT_PRINTER, dpi: 300, head: 567 }
    expect(labelPages(fine)[0].height).toBeCloseTo(384, 0)
  })

  it('stays off the edges the printers of the computer do not reach', () => {
    const [page] = labelPages(SYSTEM_PRINTER)
    expect(page.paper.width - page.width).toBe(32)
    expect(page.paper.height - page.height).toBe(32)
  })
})

describe('betterReading', () => {
  const way = (labels: number, scale: number) => ({
    labels: Array(labels).fill({ entries: [], run: false }),
    scale,
  })

  it('takes another label rather than type too small to read', () => {
    expect(betterReading(way(1, 0.3), way(2, 1))).toEqual(way(2, 1))
  })

  it('takes the fewest labels when both ways can be read', () => {
    expect(betterReading(way(1, 0.85), way(3, 1))).toEqual(way(1, 0.85))
    expect(betterReading(way(2, 1), way(1, 0.9))).toEqual(way(1, 0.9))
  })
})

describe('inSets', () => {
  it('prints each copy whole before the next, so nobody sorts labels afterwards', () => {
    expect(inSets(['1', '2'], 2)).toEqual(['1', '2', '1', '2'])
  })
})

describe('printProblem', () => {
  const gone = new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError')

  // The search ends the same way in both cases and what the DJ has to do is not the same.
  it('tells a printer that is not there from a Mac with Bluetooth off', async () => {
    bluetooth(true)
    expect(await printProblem(gone)).toBe('notFound')
    bluetooth(false)
    expect(await printProblem(gone)).toBe('bluetoothOff')
  })

  it('says what the printer said, and that it failed when it said nothing known', async () => {
    const said = (reasonId: number) => Object.assign(new Error('Print error'), { reasonId })
    expect(await printProblem(said(1))).toBe('coverOpen')
    expect(await printProblem(said(2))).toBe('noPaper')
    expect(await printProblem(said(3))).toBe('lowBattery')
    expect(await printProblem(said(24))).toBe('failed')
    expect(await printProblem(new Error('Timeout'))).toBe('failed')
    expect(await printProblem(new UnknownPrinter('Z401'))).toBe('unknownModel')
  })
})

describe('connected', () => {
  // The library only lets go of a link it finished setting up, and a link left open hides the
  // printer from the next search and from the phone.
  it('lets go of the printer when connecting breaks halfway', async () => {
    const disconnect = vi.fn()
    const client = {
      connect: async () => {
        throw new Error('no services')
      },
      disconnect: async () => {},
    }
    const device = { gatt: { disconnect } } as unknown as BluetoothDevice
    await expect(connected(client, device, async () => {})).rejects.toThrow('no services')
    expect(disconnect).toHaveBeenCalledTimes(1)
  })
})
