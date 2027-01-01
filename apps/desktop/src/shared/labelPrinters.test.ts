import { modelsLibrary } from '@mmote/niimbluelib'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PRINTER,
  isLabelPrinterName,
  normalizeLabelPrinters,
  usualSizes,
} from './labelPrinters'

describe('normalizeLabelPrinters', () => {
  it('reads back each printer with its roll, and drops one it could not print with', () => {
    const small = { ...DEFAULT_PRINTER, id: 'D110_M-G1', size: { across: 12, along: 40 } }
    expect(normalizeLabelPrinters([DEFAULT_PRINTER, small])).toEqual([DEFAULT_PRINTER, small])
    expect(
      normalizeLabelPrinters([
        small,
        { ...small },
        { ...DEFAULT_PRINTER, dpi: 0 },
        { ...DEFAULT_PRINTER, size: { across: 0, along: 30 } },
        null,
      ]),
    ).toEqual([small])
    expect(normalizeLabelPrinters([])).toBeUndefined()
  })
})

describe('isLabelPrinterName', () => {
  it('knows every model the library does', () => {
    expect(modelsLibrary.filter(({ model }) => !isLabelPrinterName(`${model}-G527051281`))).toEqual(
      [],
    )
  })

  // Seen first, it would be connected to on every search and the printer never reached.
  it('is not taken in by the rest of the gear of a DJ', () => {
    for (const name of ['DDJ-200', 'DDJ-FLX4', 'LG webOS TV', 'iPhone', 'B1', ''])
      expect(isLabelPrinterName(name)).toBe(false)
  })
})

describe('usualSizes', () => {
  // A 12 mm head offered 50×30 would print a strip of the label.
  it('offers a narrow printer the narrow rolls', () => {
    const narrow = usualSizes({ ...DEFAULT_PRINTER, id: 'D110_M-G1', head: 96 })
    expect(Math.max(...narrow.map((s) => s.across))).toBeLessThan(20)
    expect(usualSizes(DEFAULT_PRINTER)[0]).toEqual({ across: 50, along: 30 })
  })
})
