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
