// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import desktop from '../../../desktop/package.json'
import { loadI18n } from '../i18n'
import DownloadButton from './DownloadButton'

let root: Root | null = null

afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  sessionStorage.clear()
  document.body.replaceChildren()
})

async function render(userAgent: string): Promise<HTMLElement> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  const i18n = await loadI18n('es')
  const container = document.createElement('div')
  document.body.append(container)
  await act(async () => {
    root = createRoot(container)
    root.render(
      createElement(I18nextProvider, { i18n }, createElement(DownloadButton, { location: 'hero' })),
    )
  })
  return container
}

describe('DownloadButton leading slot', () => {
  it('keeps the spinner slot while the release is pending', async () => {
    const container = await render('')
    const pending = container.querySelector('[data-testid="download-cta-pending"]')
    expect(pending?.querySelector('[data-testid="download-cta-lead"]')).not.toBeNull()
  })

  it('fills the slot with the download arrow Cuts puts on its button once the link has resolved, at the spinner size so the text does not move', async () => {
    const container = await render('Mozilla/5.0 (iPhone)')
    const link = container.querySelector('a[href^="https://github.com"]')
    const lead = link?.querySelector('[data-testid="download-cta-lead"]')
    expect(lead?.tagName.toLowerCase()).toBe('svg')
    expect(lead?.getAttribute('aria-hidden')).toBe('true')
    expect(lead?.getAttribute('class')).toContain('size-4')
  })

  it('keeps the same slot when the release resolves to a platform installer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => [
          {
            tag_name: 'v1.2.3',
            draft: false,
            assets: [
              {
                name: 'Surco-1.2.3-setup.exe',
                size: 100_000_000,
                browser_download_url: 'https://example.test/Surco-1.2.3-setup.exe',
              },
            ],
          },
        ],
      })),
    )
    const container = await render('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
    const link = container.querySelector('a[href="https://example.test/Surco-1.2.3-setup.exe"]')
    expect(link?.querySelector('[data-testid="download-cta-lead"]')).not.toBeNull()
  })
})

describe('DownloadButton when GitHub refuses the releases list', () => {
  // GitHub allows 60 unauthenticated API calls an hour per IP, so a shared office or a
  // visitor browsing several pages gets a 403. The button stayed a spinner forever, and
  // then only opened the release page; the installer itself downloads without the API.
  it('still downloads the installer of the version this site was built with', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) })),
    )
    const container = await render(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
    )
    expect(container.querySelector('[aria-busy="true"]')).toBeNull()
    const cta = container.querySelector('[data-testid="download-cta"]')
    expect(cta?.getAttribute('href')).toBe(
      `https://github.com/surco-app/surco-releases/releases/download/v${desktop.version}/Surco-${desktop.version}-arm64.dmg`,
    )
    expect(cta?.textContent).toBe('Descargar para Mac')
  })
})

describe('DownloadButton other Mac builds', () => {
  // Safari and Firefox can't tell the CPU, so an Intel or Monterey owner only gets the
  // right build if they spot the other ones. At the end of the facts row, in its grey
  // monospace, they went unseen; they get a line of their own, asked as a question.
  it('asks about the other Mac on its own line, apart from the facts row', async () => {
    const asset = (name: string) => ({
      name,
      size: 168_000_000,
      browser_download_url: `https://example.test/${name}`,
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => [
          {
            tag_name: 'v1.54.0',
            draft: false,
            assets: [asset('Surco-1.54.0-arm64.dmg'), asset('Surco-1.54.0-x64.dmg')],
          },
        ],
      })),
    )
    const container = await render(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
    )
    const facts = container.querySelector('[data-testid="download-facts"]')
    const other = container.querySelector('[data-testid="download-alternatives"]')
    expect(other?.textContent).toBe('¿Tu Mac es Intel o tiene macOS 12?')
    expect(other?.tagName.toLowerCase()).toBe('p')
    expect(facts?.parentElement?.contains(other ?? null)).toBe(false)
    expect(other?.querySelector('[data-testid="download-other-mac"]')?.getAttribute('href')).toBe(
      'https://example.test/Surco-1.54.0-x64.dmg',
    )
  })
})

// The page arrives as HTML written without knowing the visitor's system. When the first render
// in the browser already names it, React finds another tree than the one it was given, throws
// the whole page away and builds it again: every Windows and phone visitor paid for that.
describe('taking over the page the server wrote', () => {
  it.each([
    ['Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'],
    ['iPhone', 'Mozilla/5.0 (iPhone)'],
    ['Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'],
  ])('keeps it as it came on %s', async (_, userAgent) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    const i18n = await loadI18n('es')
    const page = createElement(
      I18nextProvider,
      { i18n },
      createElement(DownloadButton, { location: 'hero' }),
    )
    const container = document.createElement('div')
    document.body.append(container)
    const { window } = globalThis
    vi.stubGlobal('window', undefined)
    container.innerHTML = renderToString(page)
    vi.stubGlobal('window', window)
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
    const onRecoverableError = vi.fn()
    await act(async () => {
      root = hydrateRoot(container, page, { onRecoverableError })
    })
    expect(onRecoverableError).not.toHaveBeenCalled()
  })
})

// Surco has nothing to install on a phone, so a download there is a dead end.
describe('on a phone', () => {
  it('shares the page being read, so it opens on the computer where it was left', async () => {
    const share = vi.fn(async () => {})
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }))
    history.replaceState(null, '', '/funciones?utm_source=x')
    const container = await render('Mozilla/5.0 (iPhone)')
    const send = container.querySelector<HTMLButtonElement>('[data-testid="send-to-computer"]')
    await act(async () => send?.click())
    expect(share).toHaveBeenCalledWith({ title: 'Surco', url: `${location.origin}/funciones` })
  })

  it('leaves the installer to a Windows tablet, which is touched like a phone but can run it', async () => {
    const tablet = await render('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
    expect(tablet.querySelector('[data-testid="send-to-computer"]')).toBeNull()
  })

  it('still sends from an iPad, which calls itself a Mac', async () => {
    const ipad = await render('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')
    expect(ipad.querySelector('[data-testid="send-to-computer"]')).not.toBeNull()
  })
})
