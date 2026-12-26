import { describe, expect, it } from 'vitest'
import { LANGUAGES } from '../i18n'
import en from '../i18n/changelog/en.json'
import es from '../i18n/changelog/es.json'
import { longDate, releaseMonths } from './releaseMonths'

const histories = import.meta.glob<typeof en>('../i18n/changelog/*.json', {
  eager: true,
  import: 'default',
})
const historyOf = (lang: string) => histories[`../i18n/changelog/${lang}.json`]

describe('releases by month', () => {
  // A date nobody can read would file its release under "Invalid Date" or drop it.
  it.each(LANGUAGES)('%s files every release, in the months the English history has', (lang) => {
    const months = releaseMonths(historyOf(lang), lang)
    expect(months.flatMap((m) => m.releases.map((r) => r.version))).toEqual(
      en.map((r) => r.version),
    )
    expect(months.map((m) => m.releases.length)).toEqual(
      releaseMonths(en, 'en').map((m) => m.releases.length),
    )
  })

  it('names the month as the reader writes it, with a capital as the heading it is', () => {
    expect(releaseMonths(es, 'es')[0].title).toMatch(/^Diciembre de 2026$/)
    expect(releaseMonths(en, 'en')[0].title).toBe('December 2026')
  })

  it('writes a Spanish date out the way the history does', () => {
    expect(longDate(es[0].date, 'es')).toBe(es[0].date)
  })
})
