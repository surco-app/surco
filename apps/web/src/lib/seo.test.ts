import { describe, expect, it } from 'vitest'
import { HOME, PAGES } from './nav'
import { alternates, siteJsonLd } from './seo'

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

describe('site structured data', () => {
  const [organization, website] = siteJsonLd()

  // Search engines and assistants join what they read about Surco on GitHub with the site
  // through the Organization's sameAs; without it the repository is just another page.
  it('ties the organization to its official GitHub', () => {
    expect(organization['@type']).toBe('Organization')
    expect(organization.sameAs).toContain('https://github.com/surco-app/surco')
    expect(organization.logo).toBe('https://getsurco.app/icon.png')
  })

  it('names the site so results show Surco rather than the bare domain', () => {
    expect(website).toMatchObject({
      '@type': 'WebSite',
      name: 'Surco',
      url: 'https://getsurco.app',
    })
  })
})
