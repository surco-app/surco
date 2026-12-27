import { describe, expect, it } from 'vitest'
import { suggestedLanguage, visitorLanguage } from './useAutoLanguage'

// Googlebot renders with an English browser and no saved choice. When that visit was
// redirected to /en, the Spanish pages read as redirects and fell out of the index, so
// the offer is now a suggestion the visitor accepts, never a navigation. Search lands
// visitors on the Spanish pages; the offer is how they learn their language exists.
describe('suggestedLanguage', () => {
  it('offers English to an English browser on a Spanish page', () => {
    expect(suggestedLanguage(null, '/funciones', 'en-US')).toBe('en')
  })

  it('stays quiet for a Spanish browser', () => {
    expect(suggestedLanguage(null, '/', 'es-ES')).toBeNull()
  })

  it('offers Japanese to a Japanese browser on the Spanish page', () => {
    expect(suggestedLanguage(null, '/', 'ja-JP')).toBe('ja')
    expect(suggestedLanguage(null, '/guia', 'ja')).toBe('ja')
  })

  it('offers German, French, Portuguese, Catalan and Italian browsers their own site', () => {
    expect(suggestedLanguage(null, '/', 'de-DE')).toBe('de')
    expect(suggestedLanguage(null, '/guia', 'fr-CA')).toBe('fr')
    expect(suggestedLanguage(null, '/', 'pt-PT')).toBe('pt-BR')
    expect(suggestedLanguage(null, '/', 'pt')).toBe('pt-BR')
    expect(suggestedLanguage(null, '/', 'ca-ES')).toBe('ca')
    expect(suggestedLanguage(null, '/guia', 'ca')).toBe('ca')
    expect(suggestedLanguage(null, '/', 'it-IT')).toBe('it')
    expect(suggestedLanguage(null, '/guia', 'it-CH')).toBe('it')
  })

  it('offers English to browsers in a language the site does not have', () => {
    expect(suggestedLanguage(null, '/', 'sv-SE')).toBe('en')
    expect(suggestedLanguage(null, '/guia', 'nl-NL')).toBe('en')
  })

  it('stays quiet on the English pages, where the visitor already is', () => {
    expect(suggestedLanguage(null, '/en/guide', 'en-US')).toBeNull()
  })

  it('never offers anything on the German, French, Portuguese, Catalan or Italian pages', () => {
    expect(suggestedLanguage(null, '/de', 'en-US')).toBeNull()
    expect(suggestedLanguage(null, '/fr/guide', 'es-ES')).toBeNull()
    expect(suggestedLanguage(null, '/pt/use-cases', 'ja-JP')).toBeNull()
    expect(suggestedLanguage(null, '/ca', 'en-US')).toBeNull()
    expect(suggestedLanguage(null, '/ca/guide', 'es-ES')).toBeNull()
    expect(suggestedLanguage(null, '/it', 'en-US')).toBeNull()
    expect(suggestedLanguage(null, '/it/guide', 'es-ES')).toBeNull()
  })

  it('never offers anything on Japanese pages', () => {
    expect(suggestedLanguage(null, '/ja', 'en-US')).toBeNull()
    expect(suggestedLanguage(null, '/ja/guide', 'en-US')).toBeNull()
    expect(suggestedLanguage(null, '/ja/use-cases', 'ja-JP')).toBeNull()
  })

  it('never overrides a language the visitor picked or dismissed', () => {
    expect(suggestedLanguage('es', '/', 'en-US')).toBeNull()
    expect(suggestedLanguage('es', '/', 'ja-JP')).toBeNull()
  })

  // The shared cue flow page already speaks the visitor's language. An offer there named the
  // language on screen, and dismissing it saved Spanish, so the next link opened in Spanish.
  it('stays quiet on the shared cue flow page', () => {
    expect(suggestedLanguage(null, '/marcar', 'de-DE')).toBeNull()
    expect(suggestedLanguage(null, '/marcar', 'sv-SE')).toBeNull()
  })
})

// A link to a shared cue flow has one address for every language, so the page picks the
// visitor's own: the one they chose on the site, else their browser's, else English.
describe('visitorLanguage', () => {
  it('keeps the language the visitor chose on the site', () => {
    expect(visitorLanguage('it', 'de-DE')).toBe('it')
    expect(visitorLanguage('es', 'en-US')).toBe('es')
  })

  it('speaks the browser language when the site has it', () => {
    expect(visitorLanguage(null, 'pt-PT')).toBe('pt-BR')
    expect(visitorLanguage(null, 'es-MX')).toBe('es')
    expect(visitorLanguage(null, 'ja')).toBe('ja')
  })

  it('falls back to English for a language the site does not have or a saved value it never wrote', () => {
    expect(visitorLanguage(null, 'sv-SE')).toBe('en')
    expect(visitorLanguage('xx', 'nl-NL')).toBe('en')
  })
})
