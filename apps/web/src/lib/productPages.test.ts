import { describe, expect, it } from 'vitest'
import { PRODUCT_PAGES } from './productPages'
import { productJsonLd } from './seo'
import { INDEXABLE_PATHS, SITE } from './sitemap'

const pages = Object.values(PRODUCT_PAGES)
const productPaths = pages.map((page) => page.path)

const ofType = (page: (typeof pages)[number], type: string) =>
  productJsonLd(page).find((entry) => entry['@type'] === type) as
    | Record<string, unknown>
    | undefined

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

  // Pages that only the sitemap reaches rank as unimportant; each one passes a visitor,
  // and a crawler, on to at least one sibling.
  it('links to another product page', () => {
    expect(page.related.some((link) => productPaths.includes(link.href))).toBe(true)
  })

  // Google only honours FAQ markup that matches what the visitor can read on the page;
  // markup that drifts from the visible answers is treated as spam.
  it('marks up exactly the questions it shows', () => {
    expect(ofType(page, 'FAQPage')?.mainEntity).toEqual(
      page.faq.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a },
      })),
    )
  })

  it('places itself under the English home in the breadcrumb', () => {
    const items = ofType(page, 'BreadcrumbList')?.itemListElement as { item: string }[]
    expect(items.map((item) => item.item)).toEqual([`${SITE}/en`, `${SITE}${page.path}`])
  })

  // A comparison row with a missing cell shifts every claim after it under the wrong
  // product, which would misstate what a competitor does.
  it('gives every compared product an answer in every row', () => {
    for (const block of page.blocks) {
      if (block.kind !== 'compare') continue
      for (const row of block.rows) expect(row.cells).toHaveLength(block.products.length)
    }
  })
})

describe('product pages together', () => {
  // Two pages with the same title or description compete for the same search and read
  // as duplicate content, so neither ranks.
  it('never share a title or a description', () => {
    expect(new Set(pages.map((page) => page.metaTitle)).size).toBe(pages.length)
    expect(new Set(pages.map((page) => page.metaDescription)).size).toBe(pages.length)
  })

  // Assistants and search engines read SoftwareApplication as the product's own record.
  // It belongs on the facts page, where every value in it is printed for people too,
  // and nowhere it would repeat or contradict that page.
  it('describe the software as structured data on the facts page alone', () => {
    const withSoftware = pages.filter((page) => ofType(page, 'SoftwareApplication'))
    expect(withSoftware.map((page) => page.path)).toEqual(['/en/facts'])
  })

  it('state on the facts page the systems the structured data claims', () => {
    const facts = PRODUCT_PAGES.facts
    const software = ofType(facts, 'SoftwareApplication')
    const runsOn = facts.blocks
      .flatMap((block) => (block.kind === 'rows' ? block.items : []))
      .find((item) => item.title === 'Runs on')
    for (const os of String(software?.operatingSystem).split(', '))
      expect(runsOn?.text).toContain(os)
  })
})
