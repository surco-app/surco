// The flow picker's button never takes its width from the flow's name, so picking another
// never moves Auto marcar, Cuadrar or the wave: a name that does not fit ends in an ellipsis
// and the tooltip and the accessible name carry it whole. Folded it is the one control on the
// line that gives way: Auto marcar's box and Cuadrar keep their widths in every state, and the
// picker takes what the line leaves, at most its language's width (the room its line leaves on
// a 413 px header, so Spanish or English are not cut to Catalan's long word; 150 from a 490 px
// header) and never under a floor that keeps the chevron and a few letters: 34 px of padding,
// gap and chevron and 18 of name. The folded header at a 1,280 px window measures 393 px, not
// the panel's 413, which is why the line wrapped there when the picker had a fixed width. From
// 393 px the line never wraps (flowPickerRoom.test.ts shows it fits in every language); under
// it, where even the floor does not fit, it still wraps rather than run past the panel.
export const FLOW_PICKER = { wide: 150, wideFrom: 490, full: 218, floor: 52 }
export const FLOW_PICKER_NARROW = {
  es: 127,
  en: 144,
  ca: 73,
  de: 105,
  fr: 142,
  it: 135,
  'pt-BR': 109,
  ja: 128,
}
export const flowPickerNarrow = (lang: string): number =>
  FLOW_PICKER_NARROW[lang as keyof typeof FLOW_PICKER_NARROW] ?? FLOW_PICKER_NARROW.en

// Tailwind reads the classes as written; the folded width comes in through --flow-picker.
export const FLOW_PICKER_ROOM = {
  folded: 'shrink min-w-[52px] w-[var(--flow-picker)] @[490px]:w-[150px]',
  full: 'shrink-0 w-[218px]',
}
export const FLOW_LINE = { folded: 'flex-wrap @[393px]:flex-nowrap' }

// Auto marcar's box keeps, from the first paint, the width of its widest state: the word (an
// invisible sizer as long as each language makes it) or the suggestions, whose least width is
// the sum of their parts. Folded: 8 padding, the spark 12 and its gap 6, two figures 14.6, accept
// 24, remove-all 20, the grid toggle 24 and three gaps of 4. Full screen: 12 padding, the same
// count, accept 32, remove-all 28, the toggle 24 and three gaps of 4.
const COUNT = 12 + 6 + 14.6
export const AUTO_BOX_PARTS = {
  folded: [8, COUNT, 24, 20, 24, 3 * 4],
  full: [12, COUNT, 32, 28, 24, 3 * 4],
}
const sum = (parts: number[]) => Math.ceil(parts.reduce((a, b) => a + b, 0))
export const AUTO_BOX = { folded: sum(AUTO_BOX_PARTS.folded), full: sum(AUTO_BOX_PARTS.full) }
