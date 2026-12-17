// The flow picker's button keeps one width whatever the flow is called, so picking another
// never moves Auto marcar, Cuadrar or the wave: a name that does not fit ends in an ellipsis
// and the tooltip and the accessible name carry it whole. Folded, each language gets the room
// its own line leaves at the folded panel of a 1,280 px window (about 413 px of header): its
// Auto marcar and its Cuadrar take what they take and the picker has the rest
// (flowPickerRoom.test.ts), so Spanish or English are not cut to Catalan's long word. From a
// 490 px header every language gets 150, which Catalan's line, the widest, holds. Full screen
// has room for every shipped name. The width follows the language and the panel, never the name.
export const FLOW_PICKER = { wide: 150, wideFrom: 490, full: 218 }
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
  folded: 'w-[var(--flow-picker)] @[490px]:w-[150px]',
  full: 'w-[218px]',
}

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
