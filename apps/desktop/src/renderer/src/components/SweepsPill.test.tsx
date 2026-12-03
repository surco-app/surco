// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SweepsPill } from './SweepsPill'
import { TopProgressBar } from './TopProgressBar'

afterEach(cleanup)

function zOf(el: HTMLElement): number {
  return Number(el.style.zIndex)
}

describe('SweepsPill', () => {
  it('opens its menu above the progress lines, so no line cuts through the rows the user is reading', () => {
    render(
      <>
        <TopProgressBar fraction={0.5} />
        <SweepsPill
          tasks={[{ kind: 'analyze', done: 1, total: 4 }]}
          slowed={false}
          onStop={{ import: vi.fn(), analyze: vi.fn(), match: vi.fn() }}
        />
      </>,
    )
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    expect(zOf(screen.getByTestId('sweeps-menu'))).toBeGreaterThan(
      zOf(screen.getByTestId('top-progress')),
    )
  })
})

// Opened with Space or Return, the menu answers on the next frame; a click keeps the pop.
describe('SweepsPill entrance', () => {
  function renderPill() {
    render(
      <SweepsPill
        tasks={[{ kind: 'analyze', done: 1, total: 4 }]}
        slowed={false}
        onStop={{ import: vi.fn(), analyze: vi.fn(), match: vi.fn() }}
      />,
    )
  }

  it('opens without the pop when a key opened it', () => {
    renderPill()
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    expect(screen.getByTestId('sweeps-menu')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click opened it', () => {
    renderPill()
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    expect(screen.getByTestId('sweeps-menu')).toHaveAttribute('data-bare', 'false')
  })
})
