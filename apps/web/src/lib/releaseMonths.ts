import type { Language } from '../i18n'

const SPANISH_MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
]

// Only the Spanish and English histories write their dates out; every other language keeps the
// English date. Both are read here, so a month groups the same releases in all of them.
export function releaseDay(date: string): Date {
  const [day, month, year] = date.split(' de ')
  return year
    ? new Date(Date.UTC(Number(year), SPANISH_MONTHS.indexOf(month), Number(day)))
    : new Date(`${date} UTC`)
}

const format = (date: string, lang: Language, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(lang, { ...options, timeZone: 'UTC' }).format(releaseDay(date))

export const longDate = (date: string, lang: Language) => format(date, lang, { dateStyle: 'long' })

export const shortDate = (date: string, lang: Language) =>
  format(date, lang, { day: 'numeric', month: 'short' })

export function releaseMonths<R extends { version: string; date: string }>(
  releases: R[],
  lang: Language,
) {
  const months: { title: string; releases: R[] }[] = []
  for (const release of releases) {
    const name = format(release.date, lang, { month: 'long', year: 'numeric' })
    const title = name[0].toLocaleUpperCase(lang) + name.slice(1)
    const last = months.at(-1)
    if (last?.title === title) last.releases.push(release)
    else months.push({ title, releases: [release] })
  }
  return months
}
