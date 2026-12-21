import { createInstance } from 'i18next'
import type { Language } from '../i18n'

const WORDS = import.meta.glob<object>('../i18n/cueFlows/*.json', { import: 'default' })

export type CueFlowWords = (key: string, params?: Record<string, unknown>) => string

export async function loadCueFlowWords(lng: Language): Promise<CueFlowWords> {
  const instance = createInstance()
  await instance.init({
    resources: { [lng]: { translation: await WORDS[`../i18n/cueFlows/${lng}.json`]() } },
    lng,
    interpolation: { escapeValue: false },
  })
  return (key, params) => instance.t(key, params) as string
}
