// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BatchRow } from './BatchRow'

afterEach(cleanup)

const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING

// Only some rows of a block lead somewhere. An arrow after the count would push that row's
// figure in from the edge the others end on, or leave every other row with a hole.
it('keeps the arrow with the label and the count last in the row', () => {
  render(<BatchRow testid="row" mark={null} label="Off the beats" count={3} onClick={vi.fn()} />)
  const chevron = screen.getByTestId('row-chevron')
  const count = screen.getByTestId('row-count')
  expect(screen.getByTestId('row-label').compareDocumentPosition(chevron) & FOLLOWING).toBeTruthy()
  expect(chevron.compareDocumentPosition(count) & FOLLOWING).toBeTruthy()
  expect(screen.getByTestId('row').textContent).toMatch(/3$/)
})

it('shows no arrow on a row that leads nowhere', () => {
  render(<BatchRow testid="row" mark={null} label="Already marked" count={0} />)
  expect(screen.queryByTestId('row-chevron')).not.toBeInTheDocument()
})
