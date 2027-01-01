// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LABEL_FONT, type LabelFont } from '../../../shared/labelFont'
import { DEFAULT_PRINTER, SYSTEM_PRINTER } from '../../../shared/labelPrinters'
import {
  betterReading,
  connected,
  inSets,
  keepInside,
  labelBlock,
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

  it('raises as many bars as a block of 32 can leave', () => {
    expect(labelPieces('1⁺⁷. BREAK')).toEqual([
      { text: '1', raised: false },
      { text: '+7', raised: true },
      { text: '. BREAK', raised: false },
    ])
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

describe('keepInside', () => {
  const [page] = labelPages(DEFAULT_PRINTER)
  const block = { width: 120, height: 170 }

  it('leaves the text where it was dragged to', () => {
    expect(keepInside({ x: 60, y: 100 }, block, page)).toEqual({ x: 60, y: 100 })
  })

  it('never lets it out of the label', () => {
    expect(keepInside({ x: 999, y: 999 }, block, page)).toEqual({ x: 112, y: 214 })
    expect(keepInside({ x: -9, y: -9 }, block, page)).toEqual({ x: 0, y: 0 })
  })

  // Dragged down with five lines, a count of eleven would lose the last ones.
  it('takes a count that fills the label back to the corner', () => {
    expect(keepInside({ x: 60, y: 100 }, { width: 220, height: 379 }, page)).toEqual({
      x: 12,
      y: 5,
    })
  })
})

describe('labelBlock', () => {
  // Every letter half as wide as the type is tall.
  const ctx = {
    font: '',
    measureText(this: { font: string }, text: string) {
      return { width: (text.length * Number(/(\d+(\.\d+)?)px/.exec(this.font)?.[1])) / 2 }
    },
  } as unknown as CanvasRenderingContext2D
  const [page] = labelPages(DEFAULT_PRINTER)
  const lines = (n: number) => ({ entries: Array<string>(n).fill('4. BAJA'), run: false })
  const block = (font: Partial<LabelFont>, n = 2) =>
    labelBlock(ctx, lines(n), page, { ...DEFAULT_LABEL_FONT, ...font }, undefined)

  it('sets the label as it was given by good on paper', () => {
    expect(block({})).toMatchObject({ x: 12, y: 5, height: 68, scale: 1 })
  })

  it('opens the lines by the millimetres asked for', () => {
    expect(block({ spacing: 0.3 }).height).toBeCloseTo(68 + 2 * 8)
  })

  it('makes the type bigger, and still makes it fit', () => {
    expect(block({ size: 18 }).height).toBeCloseTo(102)
    const many = block({ size: 18 }, 9)
    expect(many.scale).toBeLessThan(1)
    expect(many.height).toBeLessThanOrEqual(page.height)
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

  it('takes the fewest labels when both ways keep the size chosen', () => {
    expect(betterReading(way(2, 1), way(3, 1))).toEqual(way(2, 1))
    expect(betterReading(way(3, 1), way(2, 1))).toEqual(way(2, 1))
  })

  // At 16, «16. ROLLO» went past the width by a hair: the label was turned and took three.
  it('does not turn the label over a name that hardly goes past the width', () => {
    expect(betterReading(way(2, 0.97), way(3, 1))).toEqual(way(2, 0.97))
    expect(betterReading(way(1, 0.97), way(1, 1))).toEqual(way(1, 0.97))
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
