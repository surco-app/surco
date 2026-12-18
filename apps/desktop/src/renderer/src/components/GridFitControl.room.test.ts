import { describe, expect, it } from 'vitest'
import { DECK_LINE, SLOT_ROOM } from './GridFitControl'

// The full editor's deck line, part by part, as measured: the line in Japanese, its widest, in
// the app (1,221 px with Auto, the fine tools in it), and each word in the system font at 12 px
// semibold with AppKit. German's word is the widest, and German's line is taken to be as long
// as Japanese's until the app measures it.
const LINE = 1221
const FINE_TOOLS = 288
const FINE_BUTTON = 28
const WINDOW_OVER_LINE = 73
const AUTO = { margin: 6, padding: 16, gap: 6 }
const CUADRAR = { margin: 6, padding: 16, icon: 12, gap: 8, box: 192 }
const WORD = { autoJa: 23.84, auto: 27.52, ja: 46.1, de: 63.8 }

const room = (window: number) => {
  const fineIn = window >= DECK_LINE.fineFold
  const words = (window >= DECK_LINE.wordsFolded && !fineIn) || window >= DECK_LINE.wordsInline
  return { fineIn, words }
}

// The line at a window, for a word on a line as long as Japanese's with Auto's word `auto`.
function lineAt(window: number, word: number, auto: number): number {
  const { fineIn, words } = room(window)
  const autoWas = AUTO.margin + AUTO.padding + AUTO.gap + auto
  const cuadrar =
    CUADRAR.margin + (words ? CUADRAR.box : CUADRAR.padding + CUADRAR.icon + CUADRAR.gap + word)
  return LINE - autoWas + cuadrar - (fineIn ? 0 : FINE_TOOLS - FINE_BUTTON)
}

const WINDOWS = Array.from({ length: 1600 - 1080 + 1 }, (_, i) => 1080 + i)

describe('the deck line fits the window wherever Cuadrar’s slot and the fine tools give way', () => {
  it('never runs past the window in Japanese, the widest line measured, from 1,080 to 1,600 px', () => {
    const over = WINDOWS.filter((w) => lineAt(w, WORD.ja, WORD.autoJa) > w - WINDOW_OVER_LINE)
    expect(over).toEqual([])
  })

  // The fine tools stay in the line from the narrowest window where the line, compact, keeps
  // 14 px to spare with German's word on a line as long as Japanese's.
  it('keeps the fine tools only where the compact line has 14 px to spare', () => {
    const autoWas = AUTO.margin + AUTO.padding + AUTO.gap + WORD.autoJa
    const compact = CUADRAR.margin + CUADRAR.padding + CUADRAR.icon + CUADRAR.gap + WORD.de
    const spareIn = (w: number) => w - WINDOW_OVER_LINE - (LINE - autoWas + compact)
    expect(spareIn(DECK_LINE.fineFold)).toBeGreaterThanOrEqual(14)
    expect(spareIn(DECK_LINE.fineFold - 1)).toBeLessThan(14)
    for (const w of WINDOWS.filter((w) => w >= DECK_LINE.fineFold))
      expect(
        w - WINDOW_OVER_LINE - lineAt(w, WORD.de, WORD.autoJa),
        `${w} px`,
      ).toBeGreaterThanOrEqual(0)
  })

  it('writes those widths in the classes the line is drawn with', () => {
    const { fineFold, wordsFolded, wordsInline } = DECK_LINE
    const span = `min-[${wordsFolded}px]:max-[${fineFold}px]`
    expect(SLOT_ROOM.full.box).toBe(`${span}:w-[192px] min-[${wordsInline}px]:w-[192px]`)
    expect(SLOT_ROOM.full.words).toBe(`hidden ${span}:inline min-[${wordsInline}px]:inline`)
    expect(SLOT_ROOM.full.told).toBe(`${span}:hidden min-[${wordsInline}px]:hidden`)
  })
})
