// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BatchProgress } from './BatchProgress'

afterEach(cleanup)

describe('BatchProgress', () => {
  it('shows the count and the track in progress', () => {
    render(<BatchProgress done={1} total={4} text="2 de 4" track="Opal" testid="bp" />)

    expect(screen.getByTestId('bp')).toHaveTextContent('2 de 4')
    expect(screen.getByTestId('bp-track')).toHaveTextContent('Opal')
  })

  it('reports how many tracks are behind the one in progress to assistive tech', () => {
    render(<BatchProgress done={1} total={4} text="2 de 4" track="Opal" testid="bp" />)

    const bar = screen.getByRole('progressbar')
    expect(bar).toHaveAccessibleName('2 de 4')
    expect(bar).toHaveAttribute('aria-valuemin', '0')
    expect(bar).toHaveAttribute('aria-valuemax', '4')
    expect(bar).toHaveAttribute('aria-valuenow', '1')
  })

  it('keeps a long track name inside the block so it can be truncated there', () => {
    render(<BatchProgress done={0} total={2} text="1 de 2" track={'x'.repeat(200)} testid="bp" />)

    expect(screen.getByTestId('bp')).toContainElement(screen.getByTestId('bp-track'))
  })
})
