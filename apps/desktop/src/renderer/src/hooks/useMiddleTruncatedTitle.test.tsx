// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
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

// Vicent saw the player's titles flicker for good between «Solid… Mix)» and «Such A Sh… Mix)»
// with the pointer still: a box that hugs its title shrank to each cut, rounded down a pixel,
// and each shrink cut it again. A cut is redone only when the room really changes.
describe('useMiddleTruncatedTitle', () => {
  const LONG = 'Such A Shame (Extended Club Mix)'
  // The hook keeps its canvas for good, so each test loads it afresh with its own.
  async function stubLayout(width: () => number) {
    let measured = 0
    const observed: (() => void)[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private cb: ResizeObserverCallback) {}
        observe(): void {
          observed.push(() =>
            this.cb(
              [{ contentRect: { width: width() } } as ResizeObserverEntry],
              this as unknown as ResizeObserver,
            ),
          )
        }
        unobserve(): void {}
        disconnect(): void {}
      },
    )
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return {
            font: '',
            letterSpacing: '',
            measureText: (s: string) => {
              measured += 1
              return { width: s.length * CHAR_PX }
            },
          }
        }
      },
    )
    vi.resetModules()
    const { MiddleTruncatedTitle: Title } = await import('../components/MiddleTruncated')
    return {
      Title,
      fire: () =>
        act(() => {
          for (const f of observed) f()
        }),
      measured: () => measured,
    }
  }
  const CHAR_PX = 7.3
  const shown = () => screen.queryByTestId('title-fit')?.textContent ?? LONG

  it('keeps its cut when the box shrinks to the cut itself', async () => {
    let room = 140
    const layout = await stubLayout(() => room)
    render(
      <div>
        <layout.Title title={LONG} />
      </div>,
    )
    layout.fire()
    const first = shown()
    expect(first.length).toBeLessThan(LONG.length)
    for (let i = 0; i < 5; i++) {
      room = shown().length * CHAR_PX
      layout.fire()
      expect(shown()).toBe(first)
    }
  })

  it('measures once per width, and again only when the room changes', async () => {
    let room = 140
    const layout = await stubLayout(() => room)
    render(
      <div>
        <layout.Title title={LONG} />
      </div>,
    )
    layout.fire()
    const once = layout.measured()
    expect(once).toBeGreaterThan(0)
    layout.fire()
    layout.fire()
    expect(layout.measured()).toBe(once)
    room = 400
    layout.fire()
    expect(layout.measured()).toBeGreaterThan(once)
    expect(screen.queryByTestId('title-fit')).toBeNull()
  })
})
