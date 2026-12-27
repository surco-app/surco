// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runKeyClaim } from '../lib/spaceClaim'
import { useSectionNavigation } from './useSectionNavigation'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function Page(): React.JSX.Element {
  useSectionNavigation()
  return (
    <div data-shortcut-scope="editor">
      <div data-testid="editor-scroll">
        {['properties', 'trim', 'output'].map((id) => (
          <div key={id} data-testid={id}>
            <div data-testid="section-strip">
              <div>
                <h3>
                  <button type="button" data-testid={`${id}-header`} data-section-header={id} />
                </h3>
              </div>
            </div>
            <input data-testid={`${id}-field`} />
          </div>
        ))}
      </div>
    </div>
  )
}

const jump = (id: 'section-next' | 'section-prev'): void => {
  act(() => {
    runKeyClaim(id, { shift: false })
  })
}

function stand(tops: Record<string, number>): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const id = this.dataset.testid ?? ''
    return new DOMRect(0, tops[id] ?? 0, 400, id === 'editor-scroll' ? 600 : 40)
  })
}

describe('jumping from section to section', () => {
  // The focus is nearly always in a field. The jump counts from the section that field is in.
  it('goes on from the section the focused field is in', () => {
    render(<Page />)
    screen.getByTestId('trim-field').focus()
    jump('section-next')
    expect(document.activeElement).toBe(screen.getByTestId('output-header'))
  })

  // A strip left behind waits at the foot of its section, so the browser's own scroll to it
  // showed the end of the section the DJ jumped to.
  it('shows the start of a section that was scrolled past', () => {
    stand({ 'editor-scroll': 50, properties: -700 })
    render(<Page />)
    const scroller = screen.getByTestId('editor-scroll')
    scroller.scrollTop = 750
    screen.getByTestId('trim-header').focus()
    jump('section-prev')
    expect(document.activeElement).toBe(screen.getByTestId('properties-header'))
    expect(scroller.scrollTop).toBe(0)
  })

  it('leaves the view alone when the start of the section is already in it', () => {
    stand({ 'editor-scroll': 50, trim: 300 })
    render(<Page />)
    const scroller = screen.getByTestId('editor-scroll')
    scroller.scrollTop = 120
    screen.getByTestId('properties-header').focus()
    jump('section-next')
    expect(scroller.scrollTop).toBe(120)
  })
})
