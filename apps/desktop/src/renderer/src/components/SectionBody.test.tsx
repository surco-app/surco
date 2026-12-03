// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SectionBody } from './SectionBody'

afterEach(cleanup)

describe('SectionBody', () => {
  // The heavy body (spectrum decode, waveform) is gated on `open` by each section's own
  // hooks; SectionBody must not mount its children until the section is opened, so a folded
  // panel pays nothing.
  it('does not render children while closed', () => {
    render(
      <SectionBody open={false}>
        <p data-testid="body">heavy</p>
      </SectionBody>,
    )
    expect(screen.queryByTestId('body')).toBeNull()
  })

  it('renders children once opened', () => {
    render(
      <SectionBody open>
        <p data-testid="body">heavy</p>
      </SectionBody>,
    )
    expect(screen.getByTestId('body')).toBeInTheDocument()
  })

  // Closing animates out: the children stay mounted through the transition, then unmount on
  // transitionend, so the collapse is seen rather than snapping to nothing instantly.
  it('keeps children mounted through the close transition, then drops them', () => {
    const { rerender } = render(
      <SectionBody open>
        <p data-testid="body">heavy</p>
      </SectionBody>,
    )
    rerender(
      <SectionBody open={false}>
        <p data-testid="body">heavy</p>
      </SectionBody>,
    )
    // Still present mid-transition.
    expect(screen.getByTestId('body')).toBeInTheDocument()
    // The wrapper unmounts the body on the max-height transition finishing. jsdom doesn't
    // run transitions, so fire the end event by hand — with propertyName set, since the
    // handler only reacts to the height track (opacity/transform end events must not
    // trigger the unmount early).
    act(() => {
      const evt = new Event('transitionend', { bubbles: true }) as Event & {
        propertyName: string
      }
      evt.propertyName = 'max-height'
      screen.getByTestId('section-body').dispatchEvent(evt)
    })
    expect(screen.queryByTestId('body')).toBeNull()
  })

  // Those ~240ms of deferred unmount are a live section: without `inert` the Tab key walks
  // into a body that is shrinking away and about to vanish, and the focus lands nowhere.
  it('takes the closing body out of the tab order while it collapses', () => {
    const { rerender } = render(
      <SectionBody open>
        <button type="button" data-testid="body">
          heavy
        </button>
      </SectionBody>,
    )
    expect(screen.getByTestId('section-body')).not.toHaveAttribute('inert')

    rerender(
      <SectionBody open={false}>
        <button type="button" data-testid="body">
          heavy
        </button>
      </SectionBody>,
    )
    expect(screen.getByTestId('body')).toBeInTheDocument()
    expect(screen.getByTestId('section-body')).toHaveAttribute('inert')
  })

  // Under reduced-motion there is no transition, so transitionend never fires — the body
  // must still unmount on close instead of lingering forever. matchMedia is stubbed to
  // report the preference.
  it('unmounts immediately on close when motion is reduced', () => {
    const mql = { matches: true, media: '', addEventListener() {}, removeEventListener() {} }
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => mql),
    )
    try {
      const { rerender } = render(
        <SectionBody open>
          <p data-testid="body">heavy</p>
        </SectionBody>,
      )
      rerender(
        <SectionBody open={false}>
          <p data-testid="body">heavy</p>
        </SectionBody>,
      )
      expect(screen.queryByTestId('body')).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  // Switching tracks remounts the editor, so an already-open section mounts fresh with
  // open=true. There is no opening transition to run — max-height goes from none to a
  // number, which the browser can't animate, so transitionend never fires to release the
  // ceiling. If the mount measurement pins one anyway, content that grows later (suggestion
  // chips landing async) is clipped by the wrapper's overflow:hidden until the user folds
  // and reopens the section. A body mounted open must carry no ceiling at all.
  it('applies no max-height ceiling when mounted already open', () => {
    render(
      <SectionBody open>
        <p data-testid="body">heavy</p>
      </SectionBody>,
    )
    const wrapper = screen.getByTestId('section-body')
    expect(wrapper.style.maxHeight).toBe('')
    expect(wrapper.style.overflow).toBe('')
  })

  it('exposes the open state on the wrapper for styling and tests', () => {
    render(
      <SectionBody open>
        <p>x</p>
      </SectionBody>,
    )
    expect(screen.getByTestId('section-body')).toHaveAttribute('data-open', 'true')
  })
})

// Folding a section with the keyboard expects the answer on the next frame, as with reduced
// motion: the body drops at once instead of tweening its height down.
describe('SectionBody from the keyboard', () => {
  it('drops the body at once when a key folded it', () => {
    fireEvent.pointerDown(window)
    const { rerender } = render(
      <SectionBody open>
        <p data-testid="body">heavy</p>
      </SectionBody>,
    )
    fireEvent.keyDown(window, { key: 'Enter' })
    rerender(
      <SectionBody open={false}>
        <p data-testid="body">heavy</p>
      </SectionBody>,
    )
    expect(screen.queryByTestId('body')).toBeNull()
  })

  it('opens bare when a key opened it', () => {
    fireEvent.pointerDown(window)
    const { rerender } = render(
      <SectionBody open={false}>
        <p data-testid="body">heavy</p>
      </SectionBody>,
    )
    fireEvent.keyDown(window, { key: 'Enter' })
    rerender(
      <SectionBody open>
        <p data-testid="body">heavy</p>
      </SectionBody>,
    )
    expect(screen.getByTestId('section-body')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the tween when a click opened it', () => {
    fireEvent.keyDown(window, { key: 'Enter' })
    const { rerender } = render(
      <SectionBody open={false}>
        <p data-testid="body">heavy</p>
      </SectionBody>,
    )
    fireEvent.pointerDown(window)
    rerender(
      <SectionBody open>
        <p data-testid="body">heavy</p>
      </SectionBody>,
    )
    expect(screen.getByTestId('section-body')).toHaveAttribute('data-bare', 'false')
  })
})
