import { describe, expect, it } from 'vitest'
import type { UseCase } from '../components/UseCase'
import { recipeDescription, snippetWidth as width } from '../lib/useCases'
import { LANGUAGES } from '.'

const locales = import.meta.glob<Record<string, never>>('./locales/*.json', {
  eager: true,
  import: 'default',
})
type Snippet = { where: string; title: string; description: string }

function snippets(node: unknown, where: string): Snippet[] {
  if (!node || typeof node !== 'object') return []
  const { metaTitle, metaDescription } = node as Record<string, string>
  return [
    ...(metaTitle ? [{ where, title: metaTitle, description: metaDescription }] : []),
    ...Object.entries(node).flatMap(([key, value]) => snippets(value, `${where}.${key}`)),
  ]
}

// Google cuts titles past about 60 characters and descriptions past about 160, and a snippet
// that ends mid-list never reaches the words a DJ actually searched for.
describe.each(LANGUAGES)('search snippets in %s', (lng) => {
  const locale = locales[`./locales/${lng}.json`] as unknown as {
    meta: { title: string; description: string }
    useCases: { cases: UseCase[]; recipeMetaTitle: string }
  }
  const pages = [{ where: 'home', ...locale.meta }, ...snippets(locale, lng)]

  it.each(pages.map((page) => [page.where, page] as const))('fits %s', (_, page) => {
    expect(width(page.title), page.title).toBeLessThanOrEqual(60)
    expect(width(page.description), page.description).toBeLessThanOrEqual(160)
  })

  it('names on the home the jobs people search for, not only the brand', () => {
    expect(locale.meta.title).toMatch(/FLAC/)
    expect(locale.meta.title).toMatch(/DJ/)
  })

  it('describes every use case without being cut', () => {
    for (const recipe of locale.useCases.cases)
      expect(width(recipeDescription(recipe)), recipe.id).toBeLessThanOrEqual(160)
  })

  it('gives the use case titles their width instead of repeating the brand in a phrase', () => {
    expect(locale.useCases.recipeMetaTitle).toBe('{{title}} · Surco')
  })
})
