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
  FLOW_PICKER,
  FLOW_PICKER_NARROW,
  FLOW_PICKER_ROOM,
  flowPickerNarrow,
} from './flowPickerRoom'
import { SLOT_ROOM } from './GridFitControl'

// The folded header's line in each language: Auto marcar's and Cuadrar's words in the system
// font at 12 px semibold as Chromium measures them, the rest from the classes. A word that
// changes in a language is measured again before this passes. The help and maximize take 64 px
// off the right of the header; the title and its gap 62 when the controls share its line.
const WORDS = {
  es: { strings: es, auto: ['Auto marcar', 72.4], fit: ['Cuadrar', 47.6] },
  en: { strings: en, auto: ['Auto mark', 60.6], fit: ['Align', 30.2] },
  ca: { strings: ca, auto: ['Marcar automàticament', 140.8], fit: ['Quadrar', 48.2] },
  de: { strings: de, auto: ['Auto-Markieren', 92.7], fit: ['Ausrichten', 64] },
  fr: { strings: fr, auto: ['Marquage auto', 88.6], fit: ['Caler', 31.2] },
  it: { strings: itIT, auto: ['Auto marca', 67.4], fit: ['Allinea', 39.9] },
  'pt-BR': { strings: ptBR, auto: ['Marcar automático', 111], fit: ['Alinhar', 41.9] },
  ja: { strings: ja, auto: ['自動マーク', 58.4], fit: ['合わせる', 46.9] },
} as const
type Lang = keyof typeof WORDS
const LANGS = Object.keys(WORDS) as Lang[]

const RIGHT = 64
const TITLE = 62
const GAP = 8
const BUTTON = { padding: 16, glyph: 12, glyphGap: 6 }
const SLOT_ICON = 12
const SLOT_WORDS = 176
// The folded panel at a 1280 px window, the narrowest where the four controls can share a line
// at all: at 1,080 Catalan's Auto marcar and Cuadrar alone are wider than the panel's line.
const NARROWEST = 413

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
const pickerAt = (lang: Lang, header: number) =>
  header >= FLOW_PICKER.wideFrom ? FLOW_PICKER.wide : FLOW_PICKER_NARROW[lang]
const HEADERS = Array.from({ length: 1400 - NARROWEST + 1 }, (_, i) => NARROWEST + i)

describe('the flow picker keeps one width in each language that its folded line holds', () => {
  it.each(LANGS)('measured the words %s shows today', (lang) => {
    const { strings, auto: word, fit } = WORDS[lang]
    expect(strings.editor.cues.auto.button).toBe(word[0])
    expect(strings.editor.cues.grid.fit).toBe(fit[0])
  })

  it.each(LANGS)(
    'holds the flow, Auto marcar and Cuadrar on one line from the narrowest folded panel in %s',
    (lang) => {
      const over = HEADERS.filter((h) => compactLine(lang, pickerAt(lang, h)) > h - RIGHT)
      expect(over).toEqual([])
    },
  )

  // A pixel or two to spare for the font's own rounding, and no more, so each language names
  // as much of the flow as its own line allows.
  it.each(LANGS)('gives %s’s picker all the room its line leaves', (lang) => {
    const spare = NARROWEST - RIGHT - compactLine(lang, FLOW_PICKER_NARROW[lang])
    expect(spare).toBeGreaterThanOrEqual(1)
    expect(spare).toBeLessThan(2)
  })

  // Catalan's line is the widest, so the wider button shows as soon as it fits there.
  it('widens only where the wider button fits every language, never by the flow it names', () => {
    const spare = (lang: Lang) => FLOW_PICKER.wideFrom - RIGHT - compactLine(lang, FLOW_PICKER.wide)
    expect(spare('ca')).toBeGreaterThanOrEqual(1)
    expect(spare('ca')).toBeLessThan(2)
    for (const lang of LANGS) {
      expect(spare(lang), lang).toBeGreaterThanOrEqual(1)
      expect(FLOW_PICKER_NARROW[lang], lang).toBeLessThan(FLOW_PICKER.wide)
    }
  })

  it.each(LANGS)('leaves Cuadrar’s words their line wherever the slot shows them in %s', (lang) => {
    const from = Number(/@\[(\d+)px\]/.exec(SLOT_ROOM.folded.slot)?.[1])
    for (const h of HEADERS.filter((h) => h >= from))
      expect(wordsLine(lang, pickerAt(lang, h)), `${h} px`).toBeLessThanOrEqual(h - RIGHT - 1)
    expect(SLOT_ROOM.folded.slot).toBe(`w-3 @[${from}px]:w-[176px]`)
  })

  // An unknown language is drawn in English, the fallback.
  it('sizes the picker of a language it does not know as English’s', () => {
    expect(flowPickerNarrow('pt-BR')).toBe(FLOW_PICKER_NARROW['pt-BR'])
    expect(flowPickerNarrow('xx')).toBe(FLOW_PICKER_NARROW.en)
  })

  it('writes the wide and full screen widths in the classes the button is drawn with', () => {
    const { wide, wideFrom, full } = FLOW_PICKER
    expect(FLOW_PICKER_ROOM.folded).toBe(`w-[var(--flow-picker)] @[${wideFrom}px]:w-[${wide}px]`)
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
