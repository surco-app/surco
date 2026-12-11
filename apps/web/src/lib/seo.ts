import { LANGUAGES, type Language } from '../i18n'
import type { ProductPage } from './productPages'
import { SITE } from './sitemap'

export const GITHUB_REPO = 'https://github.com/surco-app/surco'

// Every page names its counterpart in each language. Spanish keeps the root, but the
// default for languages the site does not have is English, the language DJs search in.
export function alternates(paths: Record<Language, string>) {
  return [
    ...LANGUAGES.map((lng) => ({ hrefLang: lng, href: `${SITE}${paths[lng]}` })),
    { hrefLang: 'x-default', href: `${SITE}${paths.en}` },
  ]
}

export function siteJsonLd() {
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'Surco',
      url: SITE,
      logo: `${SITE}/icon.png`,
      sameAs: [GITHUB_REPO],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'Surco',
      url: SITE,
    },
  ]
}

export function productJsonLd(page: ProductPage) {
  const faq = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: 'en',
    mainEntity: page.faq.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  }
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Surco', item: `${SITE}/en` },
      { '@type': 'ListItem', position: 2, name: page.crumb, item: `${SITE}${page.path}` },
    ],
  }
  return [faq, breadcrumb] as const
}
