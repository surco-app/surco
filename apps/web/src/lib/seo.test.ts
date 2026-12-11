import { describe, expect, it } from 'vitest'
import { HOME, PAGES } from './nav'
import { alternates } from './seo'

describe('alternate language links', () => {
  // x-default is the page search engines send a visitor whose language the site does not
  // have. Most DJs search in English, so a Dutch or Polish visitor landing on the Spanish
  // home could not read why to download Surco.
  it('sends visitors in a language the site lacks to the English page', () => {
    const xDefault = alternates(PAGES.features).find((a) => a.hrefLang === 'x-default')
    expect(xDefault?.href).toBe('https://getsurco.app/en/features')
  })

  it('names every language the page exists in, Spanish still at the root', () => {
    const links = alternates(HOME)
    expect(links.find((a) => a.hrefLang === 'es')?.href).toBe('https://getsurco.app/')
    expect(links.filter((a) => a.hrefLang !== 'x-default')).toHaveLength(Object.keys(HOME).length)
  })
})
