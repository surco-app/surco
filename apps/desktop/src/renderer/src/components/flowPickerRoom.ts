// The flow picker's button never takes its width from the flow's name, so picking another
// never moves Auto marcar, Cuadrar or the wave: a name that does not fit ends in an ellipsis
// and the tooltip and the accessible name carry it whole. Folded it is the one control on the
// line that gives way: Auto marcar's box and Cuadrar keep their widths in every state, and the
// picker takes what the line leaves, up to the width that shows its language's longest shipped
// name whole (34 px of padding, gap and chevron plus the name, FLOW_PICKER_WHOLE; any wider
// would only add empty room), and never under a floor that keeps the chevron and a few
// letters, 34 px plus 18 of name. So it depends on the header's width and the language alone.
// The folded header at a 1,280 px window measures 393 px, not the panel's 413, which is why
// the line wrapped there when the picker had a fixed width. From 393 px the line never wraps
// (flowPickerRoom.test.ts shows it fits in every language); under it, where even the floor
// does not fit, it still wraps rather than run past the panel.
export const FLOW_PICKER = { full: 218, floor: 52 }
export const FLOW_PICKER_WHOLE = {
  es: 150,
  en: 140,
  ca: 150,
  de: 143,
  fr: 158,
  it: 136,
  'pt-BR': 150,
  ja: 176,
}
export const flowPickerWhole = (lang: string): number =>
  FLOW_PICKER_WHOLE[lang as keyof typeof FLOW_PICKER_WHOLE] ?? FLOW_PICKER_WHOLE.en

// Tailwind reads the classes as written; the folded width comes in through --flow-picker.
export const FLOW_PICKER_ROOM = {
  folded: 'shrink min-w-[52px] w-[var(--flow-picker)]',
  full: 'shrink-0 w-[218px]',
}
// Held to the header's width, the line leaves the section's fold button, which has no width of
// its own, its place at the line's end: sized by the picker's longest name instead, it went to a
// row of its own and pushed the wave 8 px down wherever the picker gave way.
export const FLOW_LINE = { folded: 'max-w-full flex-wrap @[393px]:flex-nowrap' }
// Under that header the flow and Auto marcar keep a row together, the picker giving way, from
// the header where its floor and that language's Auto marcar fit (64 px of help and maximize,
// the floor, a gap, the box), so only Cuadrar goes to the next row and the line takes two rows.
// Narrower, they wrap too, rather than run past the panel.
export const FLOW_PAIR = {
  es: 'max-w-full flex-wrap @[245px]:flex-nowrap',
  en: 'max-w-full flex-wrap @[245px]:flex-nowrap',
  ca: 'max-w-full flex-wrap @[299px]:flex-nowrap',
  de: 'max-w-full flex-wrap @[251px]:flex-nowrap',
  fr: 'max-w-full flex-wrap @[247px]:flex-nowrap',
  it: 'max-w-full flex-wrap @[245px]:flex-nowrap',
  'pt-BR': 'max-w-full flex-wrap @[269px]:flex-nowrap',
  ja: 'max-w-full flex-wrap @[245px]:flex-nowrap',
}
export const flowPair = (lang: string): string =>
  FLOW_PAIR[lang as keyof typeof FLOW_PAIR] ?? FLOW_PAIR.en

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
