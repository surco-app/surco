// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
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
          onStop={{
            import: vi.fn(),
            analyze: vi.fn(),
            match: vi.fn(),
            trim: vi.fn(),
            similar: vi.fn(),
          }}
        />
      </>,
    )
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    expect(zOf(screen.getByTestId('sweeps-menu'))).toBeGreaterThan(
      zOf(screen.getByTestId('top-progress')),
    )
  })

  it('jumps to each amount where less motion is asked for', () => {
    render(
      <SweepsPill
        tasks={[{ kind: 'analyze', done: 1, total: 4 }]}
        slowed={false}
        onStop={{
          import: vi.fn(),
          analyze: vi.fn(),
          match: vi.fn(),
          trim: vi.fn(),
          similar: vi.fn(),
        }}
      />,
    )
    expect(screen.getByTestId('sweeps-fill')).toHaveClass('motion-reduce:transition-none')
  })

  it('shows the sound sweep with its own icon, row and Stop so the user can end the background listening', () => {
    const similar = vi.fn()
    render(
      <SweepsPill
        tasks={[{ kind: 'similar', done: 3, total: 10 }]}
        slowed={false}
        onStop={{ import: vi.fn(), analyze: vi.fn(), match: vi.fn(), trim: vi.fn(), similar }}
      />,
    )
    expect(screen.getByTestId('sweep-icon-similar')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    expect(screen.getByTestId('sweep-similar')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('sweep-similar-stop'))
    expect(similar).toHaveBeenCalledTimes(1)
  })
})

// The pill goes with its last job. Left open behind it, the menu would take an Escape meant for
// something else and open by itself with the next job.
describe('SweepsPill once its last job ends', () => {
  const pill = (done: number | null) => (
    <SweepsPill
      tasks={done === null ? [] : [{ kind: 'trim', done, total: 4 }]}
      slowed={false}
      onStop={{
        import: vi.fn(),
        analyze: vi.fn(),
        match: vi.fn(),
        trim: vi.fn(),
        similar: vi.fn(),
      }}
    />
  )
  const endedWithItsMenuOpen = () => {
    const { rerender } = render(pill(3))
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    expect(screen.getByTestId('sweeps-menu')).toBeInTheDocument()
    rerender(pill(null))
    return rerender
  }

  it('leaves its menu closed for the next job', () => {
    const rerender = endedWithItsMenuOpen()
    rerender(pill(0))
    expect(screen.getByTestId('sweeps-pill')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('sweeps-menu')).toBeNull()
  })

  it('leaves Escape to what is on screen', () => {
    endedWithItsMenuOpen()
    const onKey = vi.fn()
    window.addEventListener('keydown', onKey)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    window.removeEventListener('keydown', onKey)
    expect(onKey).toHaveBeenCalledOnce()
  })
})

describe('SweepsPill silence detection', () => {
  it('has its own icon, row and Stop', () => {
    const trim = vi.fn()
    render(
      <SweepsPill
        tasks={[{ kind: 'trim', done: 3, total: 10 }]}
        slowed={false}
        onStop={{ import: vi.fn(), analyze: vi.fn(), match: vi.fn(), trim, similar: vi.fn() }}
      />,
    )
    expect(screen.getByTestId('sweep-icon-trim')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    expect(screen.getByTestId('sweep-trim')).toHaveTextContent(i18n.t('header.sweepTrim'))
    fireEvent.click(screen.getByTestId('sweep-trim-stop'))
    expect(trim).toHaveBeenCalledOnce()
  })
})

// Stopping the download is the Settings switch: a Stop here would leave the switch on over an
// engine that never arrived.
describe('SweepsPill engine download', () => {
  it('names the engine and counts whole megabytes, with no Stop', () => {
    render(
      <SweepsPill
        tasks={[{ kind: 'similar', done: 12_400_000, total: 30_942_269, stage: 'download' }]}
        slowed={false}
        onStop={{
          import: vi.fn(),
          analyze: vi.fn(),
          match: vi.fn(),
          trim: vi.fn(),
          similar: vi.fn(),
        }}
      />,
    )
    expect(screen.getByTestId('sweeps-percent')).toHaveTextContent('40%')
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    const row = screen.getByTestId('sweep-similar')
    expect(row).toHaveTextContent(i18n.t('header.sweepSimilarDownload'))
    expect(row).toHaveTextContent(i18n.t('header.sweepMegabytes', { done: '12', total: '31' }))
    expect(screen.queryByTestId('sweep-similar-stop')).toBeNull()
  })
})

// The blank holds the Stop's place during the download, so the bar keeps its width when the
// listening starts and the Stop arrives. Same box, or the bar jumps.
describe('SweepsPill Stop placeholder', () => {
  it('draws the blank with the same box as the Stop it stands in for', () => {
    const stop = {
      import: vi.fn(),
      analyze: vi.fn(),
      match: vi.fn(),
      trim: vi.fn(),
      similar: vi.fn(),
    }
    const { unmount } = render(
      <SweepsPill tasks={[{ kind: 'similar', done: 3, total: 10 }]} slowed={false} onStop={stop} />,
    )
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    const button = screen.getByTestId('sweep-similar-stop').className
    unmount()
    render(
      <SweepsPill
        tasks={[{ kind: 'similar', done: 1, total: 10, stage: 'download' }]}
        slowed={false}
        onStop={stop}
      />,
    )
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    const blank = screen
      .getByTestId('sweep-similar')
      .querySelector('[aria-hidden="true"].invisible')
    expect(blank?.className.replace('invisible', '').trim().split(/\s+/).sort()).toEqual(
      button.split(/\s+/).sort(),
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
        onStop={{
          import: vi.fn(),
          analyze: vi.fn(),
          match: vi.fn(),
          trim: vi.fn(),
          similar: vi.fn(),
        }}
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
