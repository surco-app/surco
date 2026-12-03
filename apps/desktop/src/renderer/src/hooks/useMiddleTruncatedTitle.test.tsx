// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MiddleTruncatedTitle } from '../components/MiddleTruncated'
import { stubTextMeasure } from '../test/measureText'
import { fitOverflow } from './useMiddleTruncatedTitle'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const TITLE = 'Pray (W.I.P. In The Church Mix)'

// Double-clicking a divider widens a column by how much its rows overflow. A title cut in
// the middle no longer overflows, so the column stayed narrow: the cut is added back from
// the full title's own width.
describe('fitOverflow', () => {
  it('counts the part of a title cut in the middle as overflow', () => {
    const fire = stubTextMeasure(70)
    render(
      <div data-testid="slot">
        <MiddleTruncatedTitle title={TITLE} />
      </div>,
    )
    fire()
    const shown = screen.getByTestId('title-fit').textContent ?? ''
    expect(shown.length).toBeLessThan(TITLE.length)
    const row = fitOverflow(screen.getByTestId('slot'))
    expect(row.scrollWidth - row.clientWidth).toBe((TITLE.length - shown.length) * 7)
  })

  it('adds nothing for a title shown whole', () => {
    const fire = stubTextMeasure(1000)
    render(
      <div data-testid="slot">
        <MiddleTruncatedTitle title={TITLE} />
      </div>,
    )
    fire()
    const row = fitOverflow(screen.getByTestId('slot'))
    expect(row.scrollWidth - row.clientWidth).toBe(0)
  })
})
