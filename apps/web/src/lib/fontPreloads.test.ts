import { describe, expect, it } from 'vitest'
import { keepLatinFonts } from '../../vite.config'

const link = (file: string) =>
  `<link rel="preload" as="font" type="font/woff2" href="/assets/${file}" crossorigin="">`

// Every page fetched eleven fonts before its first image, nine of them for alphabets no page is
// written in. The browser still asks for one of those the moment a letter needs it.
describe('the fonts a page asks for before it is drawn', () => {
  it('are only the two its text is written in', () => {
    const latin = ['geist-latin-wght-normal-BgDa.woff2', 'geist-mono-latin-wght-normal-XN7g.woff2']
    const others = [
      'geist-cyrillic-ext-wght-normal-DjL3.woff2',
      'geist-latin-ext-wght-normal-DC-K.woff2',
      'geist-mono-latin-ext-wght-normal-Bwz-.woff2',
      'geist-mono-symbols2-wght-normal-CO5S.woff2',
      'geist-vietnamese-wght-normal-6Igc.woff2',
    ]
    const style = '<link rel="stylesheet" href="/assets/app.css">'
    const page = `<head>${style}${[...others, ...latin].map(link).join('')}</head>`
    expect(keepLatinFonts(page)).toBe(`<head>${style}${latin.map(link).join('')}</head>`)
  })
})
