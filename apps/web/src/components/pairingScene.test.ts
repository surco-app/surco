// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import appCa from '../../../desktop/src/renderer/src/i18n/locales/ca.json'
import appDe from '../../../desktop/src/renderer/src/i18n/locales/de.json'
import appEn from '../../../desktop/src/renderer/src/i18n/locales/en.json'
import appEs from '../../../desktop/src/renderer/src/i18n/locales/es.json'
import appFr from '../../../desktop/src/renderer/src/i18n/locales/fr.json'
import appIt from '../../../desktop/src/renderer/src/i18n/locales/it.json'
import appJa from '../../../desktop/src/renderer/src/i18n/locales/ja.json'
import appPtBR from '../../../desktop/src/renderer/src/i18n/locales/pt-BR.json'
import { loadI18n } from '../i18n'
import ca from '../i18n/locales/ca.json'
import de from '../i18n/locales/de.json'
import en from '../i18n/locales/en.json'
import es from '../i18n/locales/es.json'
import fr from '../i18n/locales/fr.json'
import itIT from '../i18n/locales/it.json'
import ja from '../i18n/locales/ja.json'
import ptBR from '../i18n/locales/pt-BR.json'
import { PAIRING_PARTNERS, PAIRING_PICKS, PAIRING_SUGGESTED } from '../lib/scenes'
import PairingScene from './scenes/PairingScene'

const i18n = await loadI18n('en')
const holder = document.createElement('div')

describe('pairing scene', () => {
  holder.innerHTML = renderToStaticMarkup(
    createElement(I18nextProvider, { i18n }, createElement(PairingScene)),
  )

  // The app's Matching section lists the partners, then the suggestions. A key is neutral and
  // no tempo is marked, so the scene must not carry a blue key or a tempo beside a suggestion.
  // A suggestion's partner row is already in the list, folded shut, ready to open on the press.
  it('draws the partners and the suggestions the app draws, and no sound-alike list', () => {
    expect(holder.querySelectorAll('[data-testid="pairing-partner"]')).toHaveLength(
      PAIRING_PARTNERS.length + PAIRING_PICKS.length,
    )
    expect(holder.querySelectorAll('[data-testid="pairing-suggested"]')).toHaveLength(
      PAIRING_SUGGESTED.length,
    )
    expect(holder.textContent).not.toMatch(/sound alike|show more/i)
  })

  it('paints every key in the neutral pill, never in the accent', () => {
    const keys = [...holder.querySelectorAll('[data-testid="pairing-key"]')]
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) expect(key.getAttribute('class')).not.toContain('text-blue')
  })
})

describe('pairing copy', () => {
  // The headings and the search placeholder are the app's own words in each language.
  it.each([
    ['es', es, appEs],
    ['en', en, appEn],
    ['de', de, appDe],
    ['fr', fr, appFr],
    ['pt-BR', ptBR, appPtBR],
    ['ja', ja, appJa],
    ['ca', ca, appCa],
    ['it', itIT, appIt],
  ] as const)('%s uses the suggestions heading and search the app uses', (_, locale, app) => {
    expect(locale.home.matching.editor.suggested).toBe(app.sources.matchingSuggested)
    expect(locale.home.matching.editor.search).toBe(
      app.editor.matchingSearch.replace('{{program}}', 'rekordbox'),
    )
  })
})
