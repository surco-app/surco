// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { SETTINGS_SNAPSHOT_KEY } from '../hooks/useSettings'
import i18n from './index'
import { applyStartLanguage } from './startLanguage'

afterEach(async () => {
  window.localStorage.clear()
  await i18n.changeLanguage('en')
})

// The window drew itself in English and swapped to the DJ's language a moment later, with every
// button changing width. What is drawn first has to be in the language it will stay in.
describe('applyStartLanguage', () => {
  it('has the saved language ready before the first paint', async () => {
    window.localStorage.setItem(SETTINGS_SNAPSHOT_KEY, JSON.stringify({ language: 'es' }))
    await applyStartLanguage()
    expect(i18n.language).toBe('es')
    expect(i18n.t('common.cancel')).toBe('Cancelar')
  })

  it('follows the system when nothing is saved yet', async () => {
    await applyStartLanguage()
    expect(i18n.language).toBe('en')
  })
})
