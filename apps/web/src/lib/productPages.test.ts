import { describe, expect, it } from 'vitest'
import { LANGUAGES, type Language, loadI18n } from '../i18n'
import { HOME } from './nav'
import {
  PRODUCT_PAGE_IDS,
  PRODUCT_PAGES,
  type ProductCopy,
  type ProductPageId,
  productAlternates,
  productCopy,
  productPath,
  relatedLinks,
} from './productPages'
import { productJsonLd } from './seo'
import { INDEXABLE_PATHS, SITE } from './sitemap'

const COPY = Object.fromEntries(
  await Promise.all(
    LANGUAGES.map(async (lang) => {
      const i18n = await loadI18n(lang)
      const t = i18n.getFixedT(lang)
      return [lang, Object.fromEntries(PRODUCT_PAGE_IDS.map((id) => [id, productCopy(t, id)]))]
    }),
  ),
) as Record<Language, Record<ProductPageId, ProductCopy>>

const productPaths = PRODUCT_PAGE_IDS.flatMap((id) => Object.values(productAlternates(id)))

const cases = LANGUAGES.flatMap((lang) => PRODUCT_PAGE_IDS.map((id) => ({ lang, id })))

const ofType = (id: ProductPageId, lang: Language, type: string) =>
  productJsonLd(id, lang, COPY[lang][id]).find((entry) => entry['@type'] === type) as
    | Record<string, unknown>
    | undefined

// The structure a translation must keep: which blocks, in which order, with which tone,
// screenshot and compared products. Only the words may change.
const shape = (copy: ProductCopy) =>
  copy.blocks.map((block) => ({
    kind: block.kind,
    tones: block.kind === 'verdicts' ? block.items.map((item) => item.tone) : undefined,
    image: block.kind === 'shot' ? block.image : undefined,
    products: block.kind === 'compare' ? block.products : undefined,
  }))

describe.each(cases)('product page $id in $lang', ({ lang, id }) => {
  const copy = COPY[lang][id]
  const path = productPath(id, lang)

  // These pages exist to be found. Google cuts titles past about 60 characters and
  // descriptions past about 160, and a cut snippet loses the words people searched for.
  it('fits its search snippet', () => {
    expect(copy.metaTitle.length).toBeLessThanOrEqual(60)
    expect(copy.metaDescription.length).toBeLessThanOrEqual(160)
  })

  it('is listed for crawlers', () => {
    expect(INDEXABLE_PATHS).toContain(path)
  })

  // A related link to a page that was renamed or never built sends the visitor who was
  // ready to read more to a 404, and a label without a link reads as a broken line.
  it('links only to pages the site serves, one label per link', () => {
    expect(copy.related).toHaveLength(PRODUCT_PAGES[id].related.length)
    const dead = relatedLinks(id, lang, copy.related).filter(
      (link) => !INDEXABLE_PATHS.includes(link.href),
    )
    expect(dead).toEqual([])
  })

  // Pages that only the sitemap reaches rank as unimportant; each one passes a visitor,
  // and a crawler, on to at least one sibling in the same language.
  it('links to another product page in its language', () => {
    const hrefs = relatedLinks(id, lang, copy.related).map((link) => link.href)
    const siblings = PRODUCT_PAGE_IDS.map((other) => productPath(other, lang))
    expect(hrefs.some((href) => siblings.includes(href))).toBe(true)
  })

  // Google only honours FAQ markup that matches what the visitor can read on the page;
  // markup that drifts from the visible answers is treated as spam.
  it('marks up exactly the questions it shows, in its own language', () => {
    const faq = ofType(id, lang, 'FAQPage')
    expect(faq?.inLanguage).toBe(lang)
    expect(faq?.mainEntity).toEqual(
      copy.faq.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a },
      })),
    )
  })

  it('places itself under the home of its language in the breadcrumb', () => {
    const items = ofType(id, lang, 'BreadcrumbList')?.itemListElement as { item: string }[]
    expect(items.map((item) => item.item)).toEqual([`${SITE}${HOME[lang]}`, `${SITE}${path}`])
  })

  // A comparison row with a missing cell shifts every claim after it under the wrong
  // product, which would misstate what a competitor does.
  it('gives every compared product an answer in every row', () => {
    for (const block of copy.blocks) {
      if (block.kind !== 'compare') continue
      for (const row of block.rows) expect(row.cells).toHaveLength(block.products.length)
    }
  })

  // Locale parity only sees keys. A translation that reorders blocks, turns a red verdict
  // amber, swaps a screenshot or renames a competitor would pass it and say something
  // the English page does not.
  it('keeps the English page’s blocks, tones, screenshots and product names', () => {
    expect(shape(copy)).toEqual(shape(COPY.en[id]))
  })
})

describe.each(LANGUAGES)('product pages together in %s', (lang) => {
  // Two pages with the same title or description compete for the same search and read
  // as duplicate content, so neither ranks.
  it('never share a title or a description', () => {
    const pages = Object.values(COPY[lang])
    expect(new Set(pages.map((page) => page.metaTitle)).size).toBe(pages.length)
    expect(new Set(pages.map((page) => page.metaDescription)).size).toBe(pages.length)
  })

  // Assistants and search engines read SoftwareApplication as the product's own record.
  // It belongs on the facts page, where every value in it is printed for people too,
  // and nowhere it would repeat or contradict that page.
  it('describe the software as structured data on the facts page alone', () => {
    const withSoftware = PRODUCT_PAGE_IDS.filter((id) => ofType(id, lang, 'SoftwareApplication'))
    expect(withSoftware).toEqual(['facts'])
  })

  it('state on the facts page the systems the structured data claims', () => {
    const software = ofType('facts', lang, 'SoftwareApplication')
    const printed = COPY[lang].facts.blocks
      .flatMap((block) => (block.kind === 'rows' ? block.items : []))
      .map((item) => item.text)
      .join(' ')
    for (const os of String(software?.operatingSystem).split(', ')) expect(printed).toContain(os)
  })
})

describe('product page addresses', () => {
  it('are unique across pages and languages', () => {
    expect(new Set(productPaths).size).toBe(productPaths.length)
  })
})

// The detector said Fakin' The Funk had no Linux build and hid Spectro's free tracks while the
// comparison said otherwise. A comparison is only worth reading if it never contradicts itself.
describe.each(LANGUAGES)('what the site says about other products in %s', (lang) => {
  it('is the same on every page that says it', () => {
    const said = new Map<string, string>()
    for (const id of ['compare', 'fakeFlacDetector', 'spekAlternative'] as const)
      for (const block of COPY[lang][id].blocks) {
        if (block.kind !== 'compare') continue
        for (const { label, cells } of block.rows)
          cells.forEach((cell, i) => {
            const fact = `${block.products[i]}, ${label}`
            expect(said.get(fact) ?? cell, `${fact} in ${id}`).toBe(cell)
            said.set(fact, cell)
          })
      }
  })
})
