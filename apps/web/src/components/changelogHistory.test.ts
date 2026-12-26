// @vitest-environment jsdom
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { LANGUAGES, type Language, loadI18n } from '../i18n'
import Changelog from './Changelog'

const I18N = Object.fromEntries(
  await Promise.all(
    LANGUAGES.map(async (lng) => [lng, await loadI18n(lng, { releases: true })] as const),
  ),
)

const page = (lang: Language, child: ReactElement) =>
  new DOMParser().parseFromString(
    renderToStaticMarkup(createElement(I18nextProvider, { i18n: I18N[lang] }, child)),
    'text/html',
  )
const all = (doc: ParentNode, testid: string) => [
  ...doc.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`),
]
describe('the release history', () => {
  type Release = { version: string; title: string; items: (string | { text: string })[] }

  // Folded, not dropped: search engines and Ctrl+F still have to find every line.
  it.each(LANGUAGES)('%s keeps every release and every line in the page', (lang) => {
    const releases = I18N[lang].t('changelog.releases', { returnObjects: true }) as Release[]
    const doc = page(lang, createElement(Changelog))
    expect(all(doc, 'changelog-older-summary')).toHaveLength(releases.length - 1)
    const lines = new Set([...doc.querySelectorAll('li')].map((li) => li.textContent))
    for (const r of releases)
      for (const item of r.items)
        expect(lines, r.version).toContain(typeof item === 'string' ? item : item.text)
  })

  it('opens on the last month and folds the ones before it', () => {
    const older = all(page('en', createElement(Changelog)), 'changelog-older')[0]
    const months = all(older, 'changelog-month')
    expect(months.length).toBeGreaterThan(3)
    expect(months.map((m) => m.closest('details') !== null)).toEqual(months.map((_, i) => i > 0))
  })
})
