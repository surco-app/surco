import type { Language } from '../i18n'
import { PAGES } from './nav'
import { productPath } from './productPages'

// Where the detector asks for a file. The links that promise a spectrum land there and not on
// the page's headline.
export const SPECTRUM_ANCHOR = 'your-file'

export const toolPaths = (lang: Language) => ({
  spectrum: `${productPath('fakeFlacDetector', lang)}#${SPECTRUM_ANCHOR}`,
  formats: PAGES.convert[lang],
  discogs: productPath('discogsTagger', lang),
})

export type Tool = keyof ReturnType<typeof toolPaths>
