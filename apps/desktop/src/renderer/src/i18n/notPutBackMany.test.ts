import i18next from 'i18next'
import { describe, expect, it } from 'vitest'
import fr from './locales/fr.json'
import itIT from './locales/it.json'

async function fixedT(lng: 'fr' | 'it') {
  const instance = i18next.createInstance()
  await instance.init({
    lng,
    resources: { fr: { translation: fr }, it: { translation: itIT } },
    interpolation: { escapeValue: false },
  })
  return instance.t
}

describe('trash.notPutBackMany', () => {
  it('reads as one other file in French when a single one more failed, never «1 autres»', async () => {
    const t = await fixedT('fr')
    expect(t('trash.notPutBackMany', { name: 'a.wav', count: 1 })).toBe(
      'Non restaurés · a.wav et 1 autre',
    )
    expect(t('trash.notPutBackMany', { name: 'a.wav', count: 3 })).toBe(
      'Non restaurés · a.wav et 3 autres',
    )
  })

  it('reads as one other file in Italian when a single one more failed, never «altri 1»', async () => {
    const t = await fixedT('it')
    expect(t('trash.notPutBackMany', { name: 'a.wav', count: 1 })).toBe(
      'Non ripristinati · a.wav e un altro',
    )
    expect(t('trash.notPutBackMany', { name: 'a.wav', count: 3 })).toBe(
      'Non ripristinati · a.wav e altri 3',
    )
  })
})
