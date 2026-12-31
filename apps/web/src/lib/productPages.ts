import type { TFunction } from 'i18next'
import { LANGUAGES, type Language } from '../i18n'
import { guideShot } from './guideShot'
import { HOME, PAGES, type Page } from './nav'
import { recipePathForId } from './useCases'

// Pages written for one search intent each. Their copy lives in the locales under
// productPages.<id>; this file holds what does not change with the language: the
// address, the screenshot and where the related links lead.
//
// Every claim about another product was checked on that product's own site in December
// 2026 (docs/seo/COMPETITOR-ANALYSIS.md). Change one only against its source, in every
// language.

export type ProductPageId =
  | 'fakeFlacDetector'
  | 'fakinTheFunkAlternative'
  | 'spekAlternative'
  | 'discogsTagger'
  | 'compare'
  | 'facts'

type Image = 'automatch'

type Item = { title: string; text: string }
type Tone = 'danger' | 'warn' | 'neutral'

export type Block =
  | { kind: 'spectra'; title: string; lede: string }
  | { kind: 'steps'; title: string; items: Item[]; footnote?: string }
  | { kind: 'rows'; title: string; lede?: string; items: Item[] }
  | { kind: 'list'; title: string; items: Item[] }
  | {
      kind: 'verdicts'
      title: string
      lede: string
      items: (Item & { measure: string; tone: Tone })[]
    }
  | {
      kind: 'compare'
      title: string
      products: string[]
      rows: { label: string; cells: string[] }[]
      footnote?: string
    }
  | { kind: 'shot'; title: string; lede: string; image: Image; alt: string; caption: string }

export type ProductCopy = {
  metaTitle: string
  metaDescription: string
  crumb: string
  h1: string
  lede: string
  shotAlt: string
  shotTitle?: string
  shotCaption: string
  blocks: Block[]
  faq: { q: string; a: string }[]
  closing: string
  related: string[]
}

type Target = { product: ProductPageId } | { page: Page } | { useCase: string }

type ProductPage = {
  slug: string
  // Spanish pages keep Spanish addresses at the root, like the rest of the site.
  slugEs: string
  // The window the page shows: the verdict on a fake, a track found on Discogs, or only the panel
  // that reads the spectrum. It follows the first screen unless a block explains it better, and
  // then it follows that block.
  shot: 'verdict' | 'app' | 'spectrum'
  shotAfter?: number
  // The block that stands next to a tall picture: the card of a finished track, or the guide's
  // own picture of what the block tells.
  card?: number
  cardShot?: 'album' | 'convertir'
  // Whether visitors can draw the spectrum of a file of their own under the examples.
  tryIt?: true
  related: Target[]
  // What the page's index calls each of its blocks, in their order. A page without them is short
  // enough to go without an index.
  sections?: string[]
  software?: true
}

export const PRODUCT_PAGES: Record<ProductPageId, ProductPage> = {
  fakeFlacDetector: {
    slug: 'fake-flac-detector',
    slugEs: 'detector-flac-falsos',
    sections: ['fake', 'detects', 'steps', 'fix', 'compare'],
    tryIt: true,
    shot: 'verdict',
    shotAfter: 2,
    card: 3,
    related: [
      { product: 'fakinTheFunkAlternative' },
      { product: 'spekAlternative' },
      { useCase: 'fake-hires' },
      { page: 'flacToAiff' },
    ],
  },
  fakinTheFunkAlternative: {
    slug: 'fakin-the-funk-alternative',
    slugEs: 'alternativa-fakin-the-funk',
    sections: ['compare', 'adds', 'when', 'fake', 'try'],
    shot: 'verdict',
    card: 1,
    cardShot: 'convertir',
    related: [
      { product: 'fakeFlacDetector' },
      { product: 'spekAlternative' },
      { product: 'compare' },
    ],
  },
  spekAlternative: {
    slug: 'spek-alternative',
    slugEs: 'alternativa-spek',
    sections: ['compare', 'fake', 'when', 'try'],
    shot: 'spectrum',
    related: [
      { product: 'fakeFlacDetector' },
      { product: 'fakinTheFunkAlternative' },
      { product: 'compare' },
    ],
  },
  discogsTagger: {
    slug: 'discogs-tagger',
    slugEs: 'etiquetador-discogs',
    sections: ['steps', 'auto', 'catalogs', 'respect'],
    shot: 'app',
    card: 3,
    cardShot: 'album',
    related: [
      { useCase: 'watched-folder' },
      { useCase: 'beatport' },
      { product: 'fakeFlacDetector' },
    ],
  },
  compare: {
    slug: 'compare',
    slugEs: 'comparativa',
    sections: ['quality', 'library', 'others'],
    shot: 'app',
    shotAfter: 1,
    related: [
      { product: 'fakinTheFunkAlternative' },
      { product: 'spekAlternative' },
      { product: 'discogsTagger' },
      { product: 'facts' },
    ],
  },
  facts: {
    slug: 'facts',
    slugEs: 'datos',
    shot: 'app',
    software: true,
    related: [{ page: 'features' }, { page: 'guide' }, { product: 'compare' }, { page: 'privacy' }],
  },
}

export const PRODUCT_PAGE_IDS = Object.keys(PRODUCT_PAGES) as ProductPageId[]

// The footer carries the pages a visitor would look for by name; the alternatives are
// reached from these and from each other. The tools a visitor runs sit under Producto, and
// the pages they read to weigh Surco up sit under Aprende with the guide.
export const FOOTER_PRODUCT_PAGES: ProductPageId[] = ['fakeFlacDetector', 'discogsTagger']

export const FOOTER_LEARN_PAGES: ProductPageId[] = ['compare', 'facts']

export function productPath(id: ProductPageId, lang: Language): string {
  const page = PRODUCT_PAGES[id]
  return lang === 'es' ? `/${page.slugEs}` : `${HOME[lang]}/${page.slug}`
}

export function productAlternates(id: ProductPageId): Record<Language, string> {
  return Object.fromEntries(LANGUAGES.map((lang) => [lang, productPath(id, lang)])) as Record<
    Language,
    string
  >
}

export function relatedLinks(id: ProductPageId, lang: Language, labels: string[]) {
  return PRODUCT_PAGES[id].related.map((target, i) => ({
    label: labels[i],
    href:
      'product' in target
        ? productPath(target.product, lang)
        : 'page' in target
          ? PAGES[target.page][lang]
          : recipePathForId(lang, target.useCase),
  }))
}

export const imageOf = (image: Image, lang: Language) => guideShot(`${image}-${lang}.webp`)

export function productCopy(t: TFunction, id: ProductPageId): ProductCopy {
  return t(`productPages.${id}`, { returnObjects: true }) as ProductCopy
}
