// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// HelpModal's tree reads window.api.platform at render, so stub it before import.
vi.hoisted(() => {
  ;(globalThis.window as unknown as { api: unknown }).api = { platform: 'darwin' }
})

import i18n from '../i18n'
import { onFeedbackRequested } from '../lib/feedback'
import { OpenSettingsProvider } from '../lib/openSettingsContext'
import { HelpModal } from './HelpModal'

afterEach(cleanup)

function withPlatform(platform: string, run: () => void): void {
  ;(window.api as unknown as { platform: string }).platform = platform
  try {
    run()
  } finally {
    ;(window.api as unknown as { platform: string }).platform = 'darwin'
  }
}

describe('HelpModal height', () => {
  it('stops at 80% of the window, as it did before every dialog was kept clear of the edges', () => {
    render(<HelpModal onClose={() => {}} />)
    expect(screen.getByRole('dialog').style.maxHeight).toContain('80vh')
  })
})

describe('HelpModal platform entries', () => {
  // The Apple Music FAQ describes a macOS-only integration; on Windows it would
  // document a feature the app doesn't offer, so the entry hides entirely.
  it('shows the Apple Music entry on macOS and no Windows entry', () => {
    render(<HelpModal onClose={() => {}} />)
    expect(screen.getByTestId('help-q-appleMusic')).toBeInTheDocument()
    expect(screen.queryByTestId('help-q-windows')).toBeNull()
  })

  it('swaps the Apple Music entry for the Windows limitations entry on Windows', () => {
    withPlatform('win32', () => {
      render(<HelpModal onClose={() => {}} />)
      expect(screen.queryByTestId('help-q-appleMusic')).toBeNull()
      expect(screen.getByTestId('help-q-windows')).toBeInTheDocument()
    })
  })

  it('keeps the shared entries on every platform', () => {
    withPlatform('win32', () => {
      render(<HelpModal onClose={() => {}} />)
      for (const id of ['token', 'quality', 'format']) {
        expect(screen.getByTestId(`help-q-${id}`)).toBeInTheDocument()
      }
    })
  })
})

describe('HelpModal answers', () => {
  // The first answer opened by itself filled the panel, so the list of questions the user
  // came to scan sat below the fold; collapsed, every question shows at once.
  it('opens with every question collapsed so the whole list can be scanned', () => {
    render(<HelpModal onClose={() => {}} />)
    for (const id of ['token', 'quality', 'format', 'appleMusic'])
      expect(screen.getByTestId(`help-q-${id}`)).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps the answer being closed in the tree while it folds, so switching questions collapses one and grows the other instead of jumping', () => {
    render(<HelpModal onClose={() => {}} />)
    fireEvent.click(screen.getByTestId('help-q-token'))
    expect(screen.getByTestId('help-a-token')).toBeVisible()
    fireEvent.click(screen.getByTestId('help-q-quality'))
    expect(screen.getByTestId('help-a-quality')).toBeInTheDocument()
    expect(screen.getByTestId('help-a-token')).toBeInTheDocument()
    expect(screen.getByTestId('help-q-token')).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('HelpModal feedback', () => {
  it('offers to write when the question is not listed, right where the user gave up looking', () => {
    const open = vi.fn()
    const unsubscribe = onFeedbackRequested(open)
    render(<HelpModal onClose={() => {}} />)
    fireEvent.click(screen.getByTestId('help-write-me'))
    expect(open).toHaveBeenCalledOnce()
    unsubscribe()
  })
})

describe('HelpModal token answer', () => {
  // The answer told the DJ to paste the token in Settings → Sources as plain text, so
  // they had to close Help and find the tab themselves.
  it('opens Settings on Sources from the place the answer names', () => {
    const openSettings = vi.fn()
    render(
      <OpenSettingsProvider open={openSettings}>
        <HelpModal onClose={() => {}} />
      </OpenSettingsProvider>,
    )
    fireEvent.click(screen.getByTestId('help-q-token'))
    const link = screen.getByTestId('help-token-settings')
    expect(link).toHaveTextContent(i18n.t('settings.tabs.search'))
    fireEvent.click(link)
    expect(openSettings).toHaveBeenCalledWith('search')
  })
})
