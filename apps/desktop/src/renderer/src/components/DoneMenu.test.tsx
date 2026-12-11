// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { DoneMenu } from './DoneMenu'

afterEach(cleanup)

function renderMenu(): void {
  render(
    <DoneMenu
      multi={false}
      outputFormat="aiff"
      exportedFormat="aiff"
      inPlace={false}
      sameFormat={false}
      tagsOnly={false}
      incomplete={false}
      destination="folder"
      destinations={['folder']}
      onProcess={vi.fn()}
      onSelectFormat={vi.fn()}
      onSelectDestination={vi.fn()}
      onExportCollection={vi.fn()}
    />,
  )
}

// The converted footer's «…» opened with Space or Enter expects the menu on the next frame:
// a pop there reads as input latency. The click keeps it.
describe('DoneMenu entrance', () => {
  it('opens without the pop when a key opened it', () => {
    renderMenu()
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('done-more'))
    expect(screen.getByRole('menu')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click opened it', () => {
    renderMenu()
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('done-more'))
    expect(screen.getByRole('menu')).toHaveAttribute('data-bare', 'false')
  })
})

// The same «Exportar a programa de DJ…» as the format menu: 231 px of Portuguese did not fit
// the 256 px menu once its padding and icon were taken, and broke onto two lines.
describe('DoneMenu width', () => {
  it('keeps Export to DJ app on one line, with the menu as wide as that line needs', () => {
    renderMenu()
    fireEvent.click(screen.getByTestId('done-more'))
    expect(screen.getByTestId('export-collection')).toHaveClass('whitespace-nowrap')
    expect(screen.getByRole('menu')).toHaveClass('w-min', 'min-w-64')
  })
})
