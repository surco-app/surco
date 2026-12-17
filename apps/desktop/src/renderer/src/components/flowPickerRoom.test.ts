import { describe, expect, it } from 'vitest'
import { FLOW_PICKER, FLOW_PICKER_ROOM } from './flowPickerRoom'
import { SLOT_ROOM } from './GridFitControl'

// The folded header's line in Catalan, its widest: each word in the system font at 12 px as
// Chromium measures it (Marcar automàticament 140.8 semibold, Quadrar 48.2 semibold), the rest
// from the classes. The help and maximize take 64 px off the right of the header; the title and
// its gap 62 when the controls share its line.
const RIGHT = 64
const TITLE = 62
const GAP = 8
const AUTO = 16 + 12 + 6 + 140.8
const CUADRAR_COMPACT = 16 + 48.2
const CUADRAR_WORDS = 16 + 12 + 6 + 48.2
const SLOT_ICON = 12
const SLOT_WORDS = 176
// The folded panel at a 1280 px window, the narrowest where the four controls can share a line
// at all: at 1,080 Catalan's Auto marcar and Cuadrar alone are wider than the panel's line.
const NARROWEST = 413

const compactLine = (picker: number) =>
  picker + GAP + AUTO + GAP + CUADRAR_COMPACT + GAP + SLOT_ICON
const wordsLine = (picker: number) =>
  TITLE + picker + GAP + AUTO + GAP + CUADRAR_WORDS + GAP + SLOT_WORDS
const pickerAt = (header: number) =>
  header >= FLOW_PICKER.wideFrom ? FLOW_PICKER.wide : FLOW_PICKER.narrow
const HEADERS = Array.from({ length: 1400 - NARROWEST + 1 }, (_, i) => NARROWEST + i)

describe('the flow picker keeps one width that the folded header always holds on one line', () => {
  it('holds the flow, Auto marcar and Cuadrar on one line from the narrowest folded panel', () => {
    const over = HEADERS.filter((h) => compactLine(pickerAt(h)) > h - RIGHT)
    expect(over).toEqual([])
  })

  // A pixel to spare for the font's own rounding, and no more, so the wider button shows as
  // soon as it fits.
  it('widens only where the wider button still fits, never by the flow it names', () => {
    const spare = FLOW_PICKER.wideFrom - RIGHT - compactLine(FLOW_PICKER.wide)
    expect(spare).toBeGreaterThanOrEqual(1)
    expect(spare).toBeLessThan(2)
  })

  it('leaves Cuadrar’s words their line wherever the slot shows them', () => {
    const from = Number(/@\[(\d+)px\]/.exec(SLOT_ROOM.folded.slot)?.[1])
    for (const h of HEADERS.filter((h) => h >= from))
      expect(wordsLine(pickerAt(h)), `${h} px`).toBeLessThanOrEqual(h - RIGHT - 1)
    expect(SLOT_ROOM.folded.slot).toBe(`w-3 @[${from}px]:w-[176px]`)
  })

  // Auto marcar's box is as wide as its widest state: with suggestions it holds the spark and
  // two figures, remove, accept and the grid toggle (124 px folded), never more than Catalan's
  // word, so the line above holds in every state.
  it('keeps Auto marcar’s suggestions within the width of Catalan’s word', () => {
    const suggestions = 8 + (12 + 6 + 14.6) + 4 + 24 + 4 + 20 + 4 + 24
    expect(suggestions).toBeLessThanOrEqual(124)
    expect(124).toBeLessThanOrEqual(AUTO)
  })

  it('writes those widths in the classes the button is drawn with', () => {
    const { narrow, wide, wideFrom, full } = FLOW_PICKER
    expect(FLOW_PICKER_ROOM.folded).toBe(`w-[${narrow}px] @[${wideFrom}px]:w-[${wide}px]`)
    expect(FLOW_PICKER_ROOM.full).toBe(`w-[${full}px]`)
  })

  // Full screen has the room: the widest shipped name in each language, semibold after the
  // lead word, fits whole. The button's own padding, gap and chevron take 40 px.
  it.each([
    ['es', 27, 120.2],
    ['en', 26.1, 110.2],
    ['ca', 23.2, 120.2],
    ['de', 36.6, 113.6],
    ['fr', 23.2, 128.5],
    ['it', 36.4, 106],
    ['pt-BR', 30, 120.4],
    ['ja', 35.4, 141.5],
  ])('names every shipped flow whole in full screen in %s', (_lang, lead, widest) => {
    expect(40 + lead + widest).toBeLessThanOrEqual(FLOW_PICKER.full)
  })
})
