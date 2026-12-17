import { describe, expect, it } from 'vitest'
import ca from '../i18n/locales/ca.json'
import de from '../i18n/locales/de.json'
import en from '../i18n/locales/en.json'
import es from '../i18n/locales/es.json'
import fr from '../i18n/locales/fr.json'
import itIT from '../i18n/locales/it.json'
import ja from '../i18n/locales/ja.json'
import ptBR from '../i18n/locales/pt-BR.json'
import {
  AUTO_BOX,
  FLOW_LINE,
  FLOW_PICKER,
  FLOW_PICKER_ROOM,
  FLOW_PICKER_WHOLE,
  flowPickerWhole,
} from './flowPickerRoom'
import { SLOT_ROOM } from './GridFitControl'

// The folded header's line in each language: Auto marcar's and Cuadrar's words in the system
// font at 12 px semibold as Chromium measures them, the longest shipped flow name at 12 px
// regular as the picker draws it, the rest from the classes. A word that
// changes in a language is measured again before this passes. The help and maximize take 64 px
// off the right of the header; the title and its gap 62 when the controls share its line.
const WORDS = {
  es: {
    strings: es,
    auto: ['Auto marcar', 72.4],
    fit: ['Cuadrar', 47.6],
    longest: ['Frases de rekordbox', 115.2],
  },
  en: {
    strings: en,
    auto: ['Auto mark', 60.6],
    fit: ['Align', 30.2],
    longest: ['rekordbox phrases', 105.2],
  },
  ca: {
    strings: ca,
    auto: ['Marcar automàticament', 140.8],
    fit: ['Quadrar', 48.2],
    longest: ['Frases de rekordbox', 115.2],
  },
  de: {
    strings: de,
    auto: ['Auto-Markieren', 92.7],
    fit: ['Ausrichten', 64],
    longest: ['rekordbox-Phrasen', 108.2],
  },
  fr: {
    strings: fr,
    auto: ['Marquage auto', 88.6],
    fit: ['Caler', 31.2],
    longest: ['Phrases de rekordbox', 123.1],
  },
  it: {
    strings: itIT,
    auto: ['Auto marca', 67.4],
    fit: ['Allinea', 39.9],
    longest: ['Frasi di rekordbox', 101.2],
  },
  'pt-BR': {
    strings: ptBR,
    auto: ['Marcar automático', 111],
    fit: ['Alinhar', 41.9],
    longest: ['Frases do rekordbox', 115.5],
  },
  ja: {
    strings: ja,
    auto: ['自動マーク', 58.4],
    fit: ['合わせる', 46.9],
    longest: ['スタートとミックスアウト', 141.5],
  },
} as const
type Lang = keyof typeof WORDS
const LANGS = Object.keys(WORDS) as Lang[]

const RIGHT = 64
const TITLE = 62
const GAP = 8
const BUTTON = { padding: 16, glyph: 12, glyphGap: 6 }
const SLOT_ICON = 12
const SLOT_WORDS = 176
// The folded header (cues-header-room) at a 1280 px window, as the compiled app measures it:
// 393 px, the 413 px panel less its padding. It is the narrowest where the four controls can
// share a line at all: at 1,080 Catalan's Auto marcar and Cuadrar alone are wider than the line.
const NARROWEST = 393

// Auto marcar's box is its word's button or the suggestions, whichever is wider.
const auto = (lang: Lang) =>
  Math.max(BUTTON.padding + BUTTON.glyph + BUTTON.glyphGap + WORDS[lang].auto[1], AUTO_BOX.folded)
const cuadrarCompact = (lang: Lang) => BUTTON.padding + WORDS[lang].fit[1]
const cuadrarWords = (lang: Lang) =>
  BUTTON.padding + BUTTON.glyph + BUTTON.glyphGap + WORDS[lang].fit[1]
const compactLine = (lang: Lang, picker: number) =>
  picker + GAP + auto(lang) + GAP + cuadrarCompact(lang) + GAP + SLOT_ICON
const wordsLine = (lang: Lang, picker: number) =>
  TITLE + picker + GAP + auto(lang) + GAP + cuadrarWords(lang) + GAP + SLOT_WORDS
// The picker is the one that gives way: its width is what the line leaves once Auto marcar
// and Cuadrar have theirs, at most the width that shows its language's longest shipped name
// whole (the name plus the button's 34 px of padding, gap and chevron), never under the floor
// that still shows the chevron and a few letters.
const PICKER_PADDING = 34
const leftFor = (lang: Lang, header: number) => header - RIGHT - compactLine(lang, 0)
const pickerAt = (lang: Lang, header: number) =>
  Math.max(FLOW_PICKER.floor, Math.min(FLOW_PICKER_WHOLE[lang], leftFor(lang, header)))
const HEADERS = Array.from({ length: 1400 - NARROWEST + 1 }, (_, i) => NARROWEST + i)

describe('the flow picker keeps one width in each language that its folded line holds', () => {
  it.each(LANGS)('measured the words %s shows today', (lang) => {
    const { strings, auto: word, fit } = WORDS[lang]
    expect(strings.editor.cues.auto.button).toBe(word[0])
    expect(strings.editor.cues.grid.fit).toBe(fit[0])
    expect(Object.values(strings.cueFlows.builtIn)).toContain(WORDS[lang].longest[0])
  })

  it.each(LANGS)(
    'holds the flow, Auto marcar and Cuadrar on one line from the narrowest folded header in %s',
    (lang) => {
      const short = HEADERS.filter((h) => leftFor(lang, h) < FLOW_PICKER.floor)
      expect(short).toEqual([])
      const over = HEADERS.filter((h) => compactLine(lang, pickerAt(lang, h)) > h - RIGHT)
      expect(over).toEqual([])
    },
  )

  // What the picker gets at the headers the app was looked at: a 1280 px window (393), the
  // panel's own width (413), a 1440 px window (438) and a 490 px header.
  it.each([
    ['es', [108.4, 128.4, 150, 150]],
    ['en', [125.8, 140, 140, 140]],
    ['ca', [54, 74, 99, 150]],
    ['de', [86.3, 106.3, 131.3, 143]],
    ['fr', [123.2, 143.2, 158, 158]],
    ['it', [116.1, 136, 136, 136]],
    ['pt-BR', [90.1, 110.1, 135.1, 150]],
    ['ja', [109.1, 129.1, 154.1, 176]],
  ] as [Lang, number[]][])(
    'gives %s’s picker what its line leaves at 393, 413, 438 and 490 px',
    (lang, widths) => {
      const got = [393, 413, 438, 490].map((h) => +pickerAt(lang, h).toFixed(1))
      expect(got).toEqual(widths)
      for (const h of [393, 413, 438, 490])
        expect(compactLine(lang, pickerAt(lang, h)), `${h} px`).toBeLessThanOrEqual(h - RIGHT)
    },
  )

  // Wider than that, the room would hold nothing but empty space after the longest name.
  it.each(LANGS)('stops %s’s picker where its longest shipped name shows whole', (lang) => {
    const whole = PICKER_PADDING + WORDS[lang].longest[1]
    expect(FLOW_PICKER_WHOLE[lang]).toBeGreaterThanOrEqual(whole)
    expect(FLOW_PICKER_WHOLE[lang]).toBeLessThan(whole + 1)
  })

  it.each(LANGS)('leaves Cuadrar’s words their line wherever the slot shows them in %s', (lang) => {
    const from = Number(/@\[(\d+)px\]/.exec(SLOT_ROOM.folded.slot)?.[1])
    for (const h of HEADERS.filter((h) => h >= from))
      expect(wordsLine(lang, pickerAt(lang, h)), `${h} px`).toBeLessThanOrEqual(h - RIGHT - 1)
    expect(SLOT_ROOM.folded.slot).toBe(`w-3 @[${from}px]:w-[176px]`)
  })

  // An unknown language is drawn in English, the fallback.
  it('sizes the picker of a language it does not know as English’s', () => {
    expect(flowPickerWhole('pt-BR')).toBe(FLOW_PICKER_WHOLE['pt-BR'])
    expect(flowPickerWhole('xx')).toBe(FLOW_PICKER_WHOLE.en)
  })

  // The line wraps only below the header where it fits at all, so a narrower window still keeps
  // every control inside the panel; from there it holds one line and the picker gives way.
  it('writes the widths, the floor and the one line in the classes the header is drawn with', () => {
    const { full, floor } = FLOW_PICKER
    expect(FLOW_PICKER_ROOM.folded).toBe(`shrink min-w-[${floor}px] w-[var(--flow-picker)]`)
    expect(FLOW_PICKER_ROOM.full).toBe(`shrink-0 w-[${full}px]`)
    expect(FLOW_LINE.folded).toBe(`flex-wrap @[${NARROWEST}px]:flex-nowrap`)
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
