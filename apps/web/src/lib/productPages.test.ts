import { describe, expect, it } from 'vitest'
import { PRODUCT_PAGES } from './productPages'
import { productJsonLd } from './seo'
import { INDEXABLE_PATHS, SITE } from './sitemap'

const pages = Object.values(PRODUCT_PAGES)

describe.each(pages)('product page $path', (page) => {
  // These pages exist to be found. Google cuts titles past about 60 characters and
  // descriptions past about 160, and a cut snippet loses the words people searched for.
  it('fits its search snippet', () => {
    expect(page.metaTitle.length).toBeLessThanOrEqual(60)
    expect(page.metaDescription.length).toBeLessThanOrEqual(160)
  })

  it('is listed for crawlers', () => {
    expect(INDEXABLE_PATHS).toContain(page.path)
  })

  // A related link to a page that was renamed or never built sends the visitor who was
  // ready to read more to a 404.
  it('links only to pages the site serves', () => {
    const dead = page.related.filter((link) => !INDEXABLE_PATHS.includes(link.href))
    expect(dead).toEqual([])
  })

  // Google only honours FAQ markup that matches what the visitor can read on the page;
  // markup that drifts from the visible answers is treated as spam.
  it('marks up exactly the questions it shows', () => {
    const [faq] = productJsonLd(page)
    expect(faq.mainEntity).toEqual(
      page.faq.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a },
      })),
    )
  })

  it('places itself under the English home in the breadcrumb', () => {
    const [, breadcrumb] = productJsonLd(page)
    expect(breadcrumb.itemListElement.map((item) => item.item)).toEqual([
      `${SITE}/en`,
      `${SITE}${page.path}`,
    ])
  })

  // A comparison row with a missing cell shifts every claim after it under the wrong
  // product, which would misstate what a competitor does.
  it('gives every compared product an answer in every row', () => {
    for (const row of page.compare?.rows ?? []) {
      expect(row.cells).toHaveLength(page.compare?.products.length ?? 0)
    }
  })
})
