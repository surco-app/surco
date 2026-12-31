// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LANGUAGES, loadI18n } from '../i18n'
import OwnSpectrum from './OwnSpectrum'

let root: Root | null = null
afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  vi.unstubAllGlobals()
})

async function show(lng: (typeof LANGUAGES)[number] = 'es') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const i18n = await loadI18n(lng)
  const container = document.createElement('div')
  await act(async () => {
    root = createRoot(container)
    root.render(createElement(I18nextProvider, { i18n }, createElement(OwnSpectrum)))
  })
  return container
}

describe('trying the spectrum with a file of your own', () => {
  it.each(LANGUAGES)('leaves no text without translating in %s', async (lng) => {
    expect((await show(lng)).textContent).not.toMatch(/ownSpectrum\./)
  })

  const drop = async (header: string) => {
    const container = await show()
    const input = container.querySelector<HTMLInputElement>('[data-testid="own-spectrum-file"]')
    const bytes = new Uint8Array(64).fill(1)
    bytes.set([...header].map((char) => char.charCodeAt(0)))
    // jsdom's own File cannot be read.
    const file = Object.assign(new File([bytes], 'x'), { arrayBuffer: async () => bytes.buffer })
    Object.defineProperty(input, 'files', { value: [file] })
    await act(async () => {
      input?.dispatchEvent(new Event('change', { bubbles: true }))
      await new Promise((done) => setTimeout(done, 20))
    })
    return container.querySelector('[role="status"]')?.textContent
  }

  it('says what it can draw when it is given anything else', async () => {
    expect(await drop('PNG')).toMatch(/FLAC y WAV/)
  })

  // Whether anyone uses it, and how often it fails, is all there is to know. The name of the
  // file is the visitor's own.
  it('counts how it went without saying which file it was', async () => {
    const gtag = vi.fn()
    vi.stubGlobal('gtag', gtag)
    await drop('PNG')
    expect(gtag.mock.calls).toEqual([['event', 'own_spectrum', { surco_result: 'unsupported' }]])
  })

  // Safari cannot open some of the very files this page is about.
  it('blames the browser and not the file when the browser cannot decode it', async () => {
    const decodeAudioData = vi.fn(() => Promise.reject(new Error('Decoding failed')))
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        decodeAudioData = decodeAudioData
      },
    )
    expect(await drop('fLaC')).toMatch(/navegador.*Chrome/)
    expect(decodeAudioData).toHaveBeenCalled()
  })
})
