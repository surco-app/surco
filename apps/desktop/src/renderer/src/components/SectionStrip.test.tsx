// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { keepRoomForStrips } from '../lib/sectionStrip'
import { SectionBody } from './SectionBody'
import { SectionGroupHeading } from './SectionGroupHeading'
import { SectionHeader } from './SectionHeader'
import { SectionStrip, SectionStripContext } from './SectionStrip'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function inEditor(ui: React.ReactElement): void {
  render(
    <div data-testid="editor-scroll">
      <SectionStripContext value="around">{ui}</SectionStripContext>
    </div>,
  )
}

// jsdom lays nothing out: each named box is given where it stands.
function stand(boxes: Record<string, { top: number; height: number }>): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const box = boxes[this.dataset.testid ?? ''] ?? { top: 0, height: 0 }
    return new DOMRect(0, box.top, 400, box.height)
  })
}

// The DJ could not tell one section from the next: the title weighed about the same as the
// content, and the line between sections was the one between rows.
describe('a section title in the editor sits in a strip', () => {
  it('carries the whole header, so nothing it says is left out of the strip', () => {
    inEditor(
      <SectionHeader
        title="Cues"
        sectionId="cues"
        maximizable
        open
        onToggle={() => {}}
        status="Provisional"
        statusAction={<button type="button">Auto</button>}
        titleMark={<i />}
        titleAside={<i />}
        help="What it is for"
        right={<button type="button">Save</button>}
      />,
    )
    const strip = within(screen.getByTestId('section-strip'))
    for (const id of [
      'section-title',
      'section-status',
      'section-title-mark',
      'section-title-aside',
      'section-help',
      'section-maximize',
    ])
      expect(strip.getByTestId(id)).toBeInTheDocument()
    expect(strip.getByRole('button', { name: 'Auto' })).toBeInTheDocument()
    expect(strip.getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })

  it('is drawn once when a section wraps its header in a strip of its own', () => {
    inEditor(
      <SectionStrip>
        <div>
          <SectionHeader title="Cues" open onToggle={() => {}} />
        </div>
      </SectionStrip>,
    )
    expect(screen.getAllByTestId('section-strip')).toHaveLength(1)
  })

  it('leaves a header inside the body of a section without a strip', () => {
    inEditor(
      <SectionBody open>
        <SectionHeader title="Inner" open onToggle={() => {}} />
      </SectionBody>,
    )
    expect(screen.queryByTestId('section-strip')).toBeNull()
  })

  // Revisar metadatos and Archivos dañados draw the same header in their own panes.
  it('is not drawn outside the editor', () => {
    render(<SectionHeader title="Options" open onToggle={() => {}} />)
    expect(screen.queryByTestId('section-strip')).toBeNull()
  })
})

describe('the label over a group of sections', () => {
  it('has no line in the editor, where only the strips part one section from the next', () => {
    inEditor(<SectionGroupHeading label="Audio" testid="group" />)
    expect(screen.getByTestId('group')).toHaveTextContent('Audio')
    expect(screen.queryByTestId('group-rule')).toBeNull()
  })

  it('keeps its line outside the editor', () => {
    render(<SectionGroupHeading label="Audio" testid="group" first />)
    expect(screen.getByTestId('group-rule')).toBeInTheDocument()
  })
})

// The strip stays at the top while its section is read. Folded from there, the section shrinks
// to its strip somewhere above the view, and the DJ was left looking at another section.
describe('folding a section from its stuck strip', () => {
  const scrolled = (): HTMLElement => {
    const scroller = screen.getByTestId('editor-scroll')
    scroller.scrollTop = 900
    return scroller
  }
  const section = (open: boolean, onToggle: () => void): React.ReactElement => (
    <div data-testid="root">
      <SectionHeader title="Trim" open={open} onToggle={onToggle} />
    </div>
  )

  it('takes the view to the start of the section, so its strip stays where it was pressed', () => {
    stand({ root: { top: -400, height: 900 }, 'section-strip': { top: 100, height: 40 } })
    const onToggle = vi.fn()
    inEditor(section(true, onToggle))
    const scroller = scrolled()
    fireEvent.click(screen.getByRole('button', { name: 'Trim' }))
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(scroller.scrollTop).toBe(400)
  })

  it('moves nothing when the strip stands at the start of its section', () => {
    stand({ root: { top: 250, height: 900 }, 'section-strip': { top: 250, height: 40 } })
    inEditor(section(true, () => {}))
    const scroller = scrolled()
    fireEvent.click(screen.getByRole('button', { name: 'Trim' }))
    expect(scroller.scrollTop).toBe(900)
  })
})

// A control reached with Tab, or a scrollIntoView, stops under the strip unless the scroller
// knows how tall it is, and a state that drops to a second line makes it taller.
describe('the room the editor keeps for the strip', () => {
  it('is as tall as the tallest strip on screen', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.testid !== 'section-strip') return 0
      return this.textContent?.includes('Tall') ? 68 : 40
    })
    inEditor(
      <>
        <SectionHeader title="Short" open onToggle={() => {}} />
        <SectionHeader title="Tall" open onToggle={() => {}} />
        <SectionHeader title="Last" open onToggle={() => {}} />
      </>,
    )
    expect(screen.getByTestId('editor-scroll').style.scrollPaddingTop).toBe('68px')
  })

  // With the cue section's two-line strip counted, typing in a field near the top of the form
  // moved the view at the first letter.
  it('is only as tall as the strip of the section the focus is in', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.testid !== 'section-strip') return 0
      return this.textContent?.includes('Tall') ? 68 : 40
    })
    inEditor(
      <>
        <div>
          <SectionHeader title="Short" open onToggle={() => {}} />
          <input data-testid="field" />
        </div>
        <div>
          <SectionHeader title="Tall" open onToggle={() => {}} />
        </div>
      </>,
    )
    const scroller = screen.getByTestId('editor-scroll')
    screen.getByTestId('field').focus()
    keepRoomForStrips(scroller)
    expect(scroller.style.scrollPaddingTop).toBe('40px')
    screen.getByTestId('field').blur()
    keepRoomForStrips(scroller)
    expect(scroller.style.scrollPaddingTop).toBe('68px')
  })
})
