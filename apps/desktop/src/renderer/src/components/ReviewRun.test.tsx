// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { ReviewRunStart } from './ReviewRun'

beforeAll(() => i18n.changeLanguage('es'))
afterEach(cleanup)

describe('ReviewRunStart', () => {
  it('offers one Review word, with its icon and no box', () => {
    const start = vi.fn()
    render(<ReviewRunStart onStart={start} />)
    const b = screen.getByTestId('review-run-start')
    expect(b).toHaveTextContent('Repasar')
    expect(b.querySelector('svg')).not.toBeNull()
    expect(b.className).not.toMatch(/\bborder\b|bg-\[var\(--color-accent\)\]/)
    fireEvent.click(b)
    expect(start).toHaveBeenCalledTimes(1)
  })

  // It sits among the header's icon buttons: their height, and it never gives up its own width
  // nor takes theirs.
  it('keeps the height of the header’s buttons and its own width on one line', () => {
    render(<ReviewRunStart onStart={vi.fn()} />)
    expect(screen.getByTestId('review-run-start')).toHaveClass(
      'h-8',
      'compact:h-7',
      'shrink-0',
      'whitespace-nowrap',
    )
  })
})
