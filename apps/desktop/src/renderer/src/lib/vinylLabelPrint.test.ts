// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { labelPieces, printProblem } from './vinylLabelPrint'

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
  })
})
