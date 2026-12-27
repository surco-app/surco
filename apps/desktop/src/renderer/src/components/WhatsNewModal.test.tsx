// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DONATE_URL } from '../../../shared/donate'
import i18n from '../i18n'
import { WhatsNewModal } from './WhatsNewModal'

// The modal derives its content from the live language, so the fixture must exist in
// both locales — the real files grow with every release and would make these tests
// about whatever shipped last.
vi.mock('../lib/changelog', () => ({
  changelogReleases: async (locale: 'en' | 'es') =>
    locale === 'es'
      ? [
          {
            version: '0.33',
            date: '10 de julio de 2026',
            title: 'Novedades y avisos',
            items: [
              { text: 'Popup de novedades tras actualizar.', in: '0.33.0' },
              { text: 'Arreglo del análisis a 48 kHz.', in: '0.33.1' },
              { text: 'Deshaz con ⇧⌘Z o arrastra con ⌥.', in: '0.33.1' },
            ],
          },
          {
            version: '0.32',
            date: '3 de julio de 2026',
            title: 'Deshacer, sesiones que vuelven y ALAC',
            items: [{ text: 'Exportación M3U8 corregida.', in: '0.32.0' }],
          },
        ]
      : [
          {
            version: '0.33',
            date: 'July 10, 2026',
            title: 'News and notices',
            items: [
              { text: "What's-new popup after updating.", in: '0.33.0' },
              { text: '48 kHz analysis fixed.', in: '0.33.1' },
            ],
          },
          {
            version: '0.32',
            date: 'July 3, 2026',
            title: 'Undo, returning sessions and ALAC',
            items: [{ text: 'M3U8 export fixed.', in: '0.32.0' }],
          },
        ],
}))

beforeEach(async () => {
  Object.assign(window, { api: { version: '0.33.1' } })
  await i18n.changeLanguage('es')
})
afterEach(cleanup)

describe('WhatsNewModal height', () => {
  it('stops at 70% of the window, as it did before every dialog was kept clear of the edges', () => {
    render(<WhatsNewModal lastSeen="0.31.0" onClose={vi.fn()} />)
    expect(screen.getByRole('dialog').style.maxHeight).toContain('70vh')
  })
})

describe('WhatsNewModal', () => {
  // The popup only exists to answer "what changed since my version": every batch it
  // selects must be on screen, under its release title, or the update news is lost.
  it('lists every unseen release batch with its title and items', async () => {
    render(<WhatsNewModal lastSeen="0.31.0" onClose={vi.fn()} />)
    expect(await screen.findByText('Novedades y avisos')).toBeInTheDocument()
    expect(screen.getByText('Deshacer, sesiones que vuelven y ALAC')).toBeInTheDocument()
    expect(screen.getByText('Popup de novedades tras actualizar.')).toBeInTheDocument()
    expect(screen.getByText('Exportación M3U8 corregida.')).toBeInTheDocument()
    expect(screen.getByText('v0.33')).toBeInTheDocument()
  })

  // One click and gone — the popup fires once per update (the caller stamps the
  // version), so it never needs a "don't show again" escape hatch.
  it('closes with the single acknowledgement button', () => {
    const onClose = vi.fn()
    render(<WhatsNewModal lastSeen="0.31.0" onClose={onClose} />)
    fireEvent.click(screen.getByTestId('whats-new-close'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  // Right after an update is when the work behind Surco shows, and it reaches the people who
  // never convert and so never meet the donate nudge.
  it('offers to support Surco next to the acknowledgement', () => {
    render(<WhatsNewModal lastSeen="0.31.0" onClose={vi.fn()} />)
    const link = screen.getByTestId('whats-new-support')
    expect(link).toHaveAttribute('href', DONATE_URL)
    expect(link).toHaveAttribute('target', '_blank')
  })

  // It opens on its own at launch: Enter must put the news away, not open a donation page.
  it('starts on the acknowledgement, not on the support link', () => {
    render(<WhatsNewModal lastSeen="0.31.0" onClose={vi.fn()} />)
    expect(screen.getByTestId('whats-new-close')).toHaveFocus()
  })

  // The content used to arrive pre-resolved in the language of the moment the popup
  // opened, so switching languages left a Spanish frame around English news. The modal
  // must pick its items from the live language like every other string on screen.
  it('re-renders the news in the freshly chosen language', async () => {
    await act(() => i18n.changeLanguage('en'))
    render(<WhatsNewModal lastSeen="0.31.0" onClose={vi.fn()} />)
    expect(await screen.findByText('News and notices')).toBeInTheDocument()

    await act(() => i18n.changeLanguage('es'))

    expect(await screen.findByText('Novedades y avisos')).toBeInTheDocument()
    expect(screen.queryByText('News and notices')).toBeNull()
  })

  // The changelog is written once, with the Mac glyphs, and the same items reach Windows
  // and Linux, where ⌘ is not on the keyboard: the popup must name the keys they press.
  it('names the shortcuts with Ctrl, Alt and Shift off the Mac', async () => {
    Object.assign(window.api, { platform: 'win32' })
    render(<WhatsNewModal lastSeen="0.31.0" onClose={vi.fn()} />)
    expect(
      await screen.findByText('Deshaz con Ctrl+Shift+Z o arrastra con Alt.'),
    ).toBeInTheDocument()
  })

  it('keeps the Mac glyphs on a Mac', async () => {
    Object.assign(window.api, { platform: 'darwin' })
    render(<WhatsNewModal lastSeen="0.31.0" onClose={vi.fn()} />)
    expect(await screen.findByText('Deshaz con ⇧⌘Z o arrastra con ⌥.')).toBeInTheDocument()
  })
})
