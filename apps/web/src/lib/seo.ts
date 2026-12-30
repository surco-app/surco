import { LANGUAGES, type Language } from '../i18n'
import { HOME } from './nav'
import { PRODUCT_PAGES, type ProductCopy, type ProductPageId, productPath } from './productPages'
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

// The first screen of the home in each language, 1200 by 630: what a shared link shows.
export const ogImage = (lng: Language) => `${SITE}/og/${lng}.jpg`

// The fields every SoftwareApplication record on the site shares, so the home and the
// facts page can never describe a different product.
export const SOFTWARE_BASE = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'Surco',
  applicationCategory: 'MultimediaApplication',
  operatingSystem: 'macOS, Windows, Linux',
  image: ogImage('en'),
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  license: 'https://www.gnu.org/licenses/gpl-3.0.html',
  downloadUrl: 'https://github.com/surco-app/surco-releases/releases/latest',
  sameAs: GITHUB_REPO,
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

export function productJsonLd(id: ProductPageId, lang: Language, copy: ProductCopy) {
  const url = `${SITE}${productPath(id, lang)}`
  const faq = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: lang,
    mainEntity: copy.faq.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  }
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Surco', item: `${SITE}${HOME[lang]}` },
      { '@type': 'ListItem', position: 2, name: copy.crumb, item: url },
    ],
  }
  const software = {
    ...SOFTWARE_BASE,
    image: ogImage(lang),
    url,
    inLanguage: lang,
    description: copy.lede,
  }
  return PRODUCT_PAGES[id].software ? [faq, breadcrumb, software] : [faq, breadcrumb]
}
