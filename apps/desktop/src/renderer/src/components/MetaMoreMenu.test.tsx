// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Copy } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { MetaMoreMenu } from './MetaMoreMenu'

afterEach(cleanup)

const ITEMS = [{ id: 'copy', testid: 'meta-copy', label: 'Copy', Icon: Copy, onSelect: vi.fn() }]

// Space or Enter on the «…» expects the menu on the next frame: a pop there reads as input
// latency. The click keeps it, where it shows where the menu came from.
describe('MetaMoreMenu entrance', () => {
  it('opens without the pop when a key opened it', () => {
    render(<MetaMoreMenu items={ITEMS} />)
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('meta-more'))
    expect(screen.getByRole('menu')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click opened it', () => {
    render(<MetaMoreMenu items={ITEMS} />)
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('meta-more'))
    expect(screen.getByRole('menu')).toHaveAttribute('data-bare', 'false')
  })
})

describe('MetaMoreMenu divider', () => {
  it('marks the line before a group as a separator', () => {
    const items = [
      ...ITEMS,
      { ...ITEMS[0], id: 'other', testid: 'meta-other', separatorBefore: true },
    ]
    render(<MetaMoreMenu items={items} />)
    fireEvent.click(screen.getByTestId('meta-more'))
    expect(screen.getAllByRole('separator')).toHaveLength(1)
  })
})

describe('MetaMoreMenu submenu', () => {
  const group = () => {
    const google = vi.fn()
    const discogs = vi.fn()
    const items = [
      ...ITEMS,
      {
        id: 'search-on',
        testid: 'meta-search-on',
        label: 'Search on',
        Icon: Copy,
        children: [
          { id: 'g', testid: 'meta-g', label: 'Google', onSelect: google },
          { id: 'd', testid: 'meta-d', label: 'Discogs', onSelect: discogs, separatorBefore: true },
        ],
      },
    ]
    render(<MetaMoreMenu items={items} />)
    fireEvent.click(screen.getByTestId('meta-more'))
    return { google, discogs, row: screen.getByTestId('meta-search-on') }
  }

  // Resting on the row is how a native submenu opens; a click does the same for whoever
  // clicks instead of waiting, and neither one shuts what the other opened.
  it('opens its rows on hover and on click', () => {
    const { row } = group()
    expect(row).toHaveAttribute('aria-haspopup', 'menu')
    expect(row).toHaveAttribute('aria-expanded', 'false')
    fireEvent.pointerEnter(row)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(row)
    expect(screen.getByRole('menu', { name: 'Search on' })).toBeInTheDocument()
    expect(screen.getAllByRole('separator')).toHaveLength(1)
  })

  it('runs a row of the submenu and closes the whole menu', () => {
    const { discogs } = group()
    fireEvent.click(screen.getByTestId('meta-search-on'))
    fireEvent.click(screen.getByTestId('meta-d'))
    expect(discogs).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('stays open while the pointer moves through its own rows', () => {
    const { row } = group()
    fireEvent.pointerEnter(row)
    fireEvent.pointerEnter(screen.getByTestId('meta-d'))
    expect(row).toHaveAttribute('aria-expanded', 'true')
  })

  // Moving down to another row means the user is done with the group.
  it('closes when the pointer rests on another row', () => {
    const { row } = group()
    fireEvent.pointerEnter(row)
    fireEvent.pointerEnter(screen.getByTestId('meta-copy'))
    expect(row).toHaveAttribute('aria-expanded', 'false')
  })

  // The keyboard contract of a macOS menu: right enters the submenu at its first row, left
  // or Escape steps back to the row that opened it, with the menu itself still open.
  it('enters with the right arrow and steps back with the left arrow or Escape', () => {
    const { row } = group()
    row.focus()
    fireEvent.keyDown(row, { key: 'ArrowRight' })
    expect(screen.getByTestId('meta-g')).toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('meta-g'), { key: 'ArrowDown' })
    expect(screen.getByTestId('meta-d')).toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('meta-d'), { key: 'ArrowLeft' })
    expect(row).toHaveFocus()
    expect(row).toHaveAttribute('aria-expanded', 'false')
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(screen.getByTestId('meta-g')).toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('meta-g'), { key: 'Escape' })
    expect(row).toHaveFocus()
    expect(screen.getAllByRole('menu')).toHaveLength(1)
  })
})
