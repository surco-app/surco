// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearMaximizedSection } from '../hooks/useEditorSections'
import '../i18n'
import { stubTextMeasure } from '../test/measureText'
import { SectionGroupHeading } from './SectionGroupHeading'
import { MAXIMIZED_TITLE_ID, SectionHeader } from './SectionHeader'
import { SectionSubhead } from './SectionSubhead'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('SectionHeader folded summary', () => {
  // A section that's switched off ("Off"/"None") is noise while scanning: the eye wants
  // to land on the sections carrying real figures (~11 clicks, 138 BPM, -9.5 LUFS). A
  // muted summary steps the off-states back a shade so the live ones read first.
  it('dims an off-state summary more than a live one', () => {
    const { rerender } = render(
      <SectionHeader
        title="LOUDNESS"
        open={false}
        onToggle={() => {}}
        summary="None"
        summaryTestId="s"
        summaryMuted
      />,
    )
    expect(screen.getByTestId('s')).toHaveAttribute('data-muted', 'true')

    rerender(
      <SectionHeader
        title="LOUDNESS"
        open={false}
        onToggle={() => {}}
        summary="-9.5 LUFS · 0.8 dBTP"
        summaryTestId="s"
      />,
    )
    expect(screen.getByTestId('s')).not.toHaveAttribute('data-muted')
  })

  it('shows no summary while the section is open', () => {
    render(
      <SectionHeader
        title="LOUDNESS"
        open
        onToggle={() => {}}
        summary="None"
        summaryTestId="s"
        summaryMuted
      />,
    )
    expect(screen.queryByTestId('s')).toBeNull()
  })
})

describe('SectionHeader folded row', () => {
  function header(over: Partial<React.ComponentProps<typeof SectionHeader>> = {}) {
    render(
      <SectionHeader
        title="TRIM"
        open={false}
        onToggle={() => {}}
        summary="Removes 3.6 s of silence at the end"
        summaryTestId="trim-row-sentence"
        help="What trim does"
        right={<span data-testid="pill">pill</span>}
        {...over}
      />,
    )
  }

  // A folded section is read in one glance: the sentence says what it will do, the pill
  // carries the figure, and the help note says what the section is for.
  it('reads as the sentence, its pill and its help note while folded', () => {
    header()
    expect(screen.getByTestId('trim-row-sentence')).toHaveTextContent('Removes 3.6 s')
    expect(screen.getByTestId('pill')).toBeInTheDocument()
    expect(screen.getByTestId('section-help')).toBeInTheDocument()
  })

  // In Spanish a long state ("Sin guardar", a flow's name, "Auto marcar") outgrew a narrow
  // panel and the row's wrap dropped the maximize button alone onto a second line. Only the
  // state control may wrap now; the help and maximize keep their place on the title's line.
  it('wraps only the state control, never the help or the maximize', () => {
    header({
      maximizable: true,
      sectionId: 'cues',
      statusAction: <span data-testid="state">a long flow name</span>,
    })
    const lead = screen.getByTestId('section-header-lead')
    expect(lead).toHaveAttribute('data-wrap', 'true')
    expect(lead).toContainElement(screen.getByRole('heading', { level: 3 }))
    expect(lead).toContainElement(screen.getByTestId('state'))
    expect(lead).not.toContainElement(screen.getByTestId('section-maximize'))
    expect(lead).not.toContainElement(screen.getByTestId('section-help'))
    const row = lead.parentElement as HTMLElement
    expect(row).not.toHaveAttribute('data-wrap')
    expect(row).toContainElement(screen.getByTestId('section-maximize'))
  })

  it('says whether a section is maximized by its name alone, not also as a pressed state', () => {
    header({ maximizable: true, sectionId: 'cues' })
    expect(screen.getByTestId('section-maximize')).not.toHaveAttribute('aria-pressed')
  })

  // The maximized overlay is a dialog named by the section it shows, and closing it hands the
  // focus back to the button that opened it, found by the section it maximizes.
  it('names the maximized section and marks its maximize button with the section', () => {
    header({ maximizable: true, sectionId: 'cues' })
    expect(screen.getByTestId('section-maximize')).toHaveAttribute('data-maximize-for', 'cues')
    expect(screen.getByTestId('section-title')).not.toHaveAttribute('id')
    fireEvent.click(screen.getByTestId('section-maximize'))
    expect(screen.getByTestId('section-title')).toHaveAttribute('id', MAXIMIZED_TITLE_ID)
    act(() => clearMaximizedSection())
  })

  it('keeps the extras once open', () => {
    header({ open: true })
    expect(screen.getByTestId('pill')).toBeInTheDocument()
    expect(screen.getByTestId('section-help')).toBeInTheDocument()
  })
})

// The metadata's library status ("Apple Music · WAV 16/48 · better than this one") is wider
// than the room a narrow panel leaves beside the title, and it painted over the toolbar
// icons. It now drops onto its own line under the title, the full width of the header, but
// only when it does not fit: on a wide panel it stays beside the title where it reads best.
describe('SectionHeader status placement', () => {
  function mockWidths(lead: number, title: number, status: number): void {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const width =
        this.dataset.testid === 'section-header-lead'
          ? lead
          : this.dataset.testid === 'section-title'
            ? title
            : this.parentElement?.dataset.testid === 'section-status'
              ? status
              : 0
      return {
        width,
        height: 0,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: 0,
        toJSON: () => ({}),
      } as DOMRect
    })
  }

  function header(): void {
    render(
      <SectionHeader
        title="Metadata"
        open
        onToggle={() => {}}
        status={<span>Apple Music · WAV 16/48 · better than this one</span>}
      />,
    )
  }

  it('keeps the status beside the title when it fits', () => {
    mockWidths(400, 70, 294)
    header()
    expect(screen.getByRole('heading', { level: 3 })).toContainElement(
      screen.getByTestId('section-status'),
    )
  })

  it('moves the status under the title when it would run into the toolbar', () => {
    mockWidths(225, 70, 294)
    header()
    const status = screen.getByTestId('section-status')
    expect(screen.getByRole('heading', { level: 3 })).not.toContainElement(status)
    expect(screen.getByTestId('section-header-lead')).not.toContainElement(status)
    expect(screen.getByRole('button', { name: 'Metadata' })).toHaveAccessibleDescription(
      'Apple Music · WAV 16/48 · better than this one',
    )
  })

  // At the window's minimum width the folded cue section's line under the title ran past
  // the panel's edge in German and French: "nicht verschoben" and "Nicht gespeichert" side
  // by side are wider than the header. Under the title the line is held to the header's
  // width and its marks wrap one under the other, so no state is ever cut.
  it('wraps the marks of a status under the title instead of running past the edge', () => {
    mockWidths(225, 70, 294)
    header()
    expect(screen.getByTestId('section-status').firstElementChild).toHaveAttribute(
      'data-wrap',
      'true',
    )
  })

  // A title that gives way with an ellipsis reports only the room left to it, so measured by
  // its box the status always seemed to fit and stayed beside a cut title. The status drops
  // first, measured against the whole title, and the title is cut only if that is not enough.
  it('moves the status under the title before the title gives way to it', () => {
    mockWidths(400, 40, 294)
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.dataset.testid === 'section-title' ? 160 : 0
    })
    header()
    expect(screen.getByRole('heading', { level: 3 })).not.toContainElement(
      screen.getByTestId('section-status'),
    )
  })
})

// The editor is a long single scroll of phases, sections and captions that only looked
// like headings, so a screen reader's heading list (the way its users skim a page) was
// empty and every section had to be found by tabbing. Phase, section and caption now sit
// at levels 2, 3 and 4, so the outline mirrors what the eye sees.
describe('editor heading outline', () => {
  it('makes each section toggle a level-3 heading named by its title', () => {
    render(<SectionHeader title="TRIM" open={false} onToggle={() => {}} summary="Off" />)
    const heading = screen.getByRole('heading', { level: 3, name: /^TRIM/ })
    expect(heading).toContainElement(screen.getByRole('button', { name: 'TRIM' }))
  })

  it('makes each phase label a level-2 heading', () => {
    render(<SectionGroupHeading label="Audio" testid="group-audio" />)
    expect(screen.getByRole('heading', { level: 2, name: 'Audio' })).toBeInTheDocument()
  })

  it('makes each caption inside a section a level-4 heading', () => {
    render(<SectionSubhead>Loudness</SectionSubhead>)
    expect(screen.getByRole('heading', { level: 4, name: 'Loudness' })).toBeInTheDocument()
  })
})

// "12 Tracks werden bearbeitet" beside "Aus Dateinamen füllen" in a narrow editor ran under
// the header's actions. The title now gives way with an ellipsis, so it never overlaps them,
// and the words it cut ride a tooltip; a title that fits has nothing for a tooltip to add.
describe('SectionHeader title that does not fit', () => {
  function cutTitle(cut: boolean): void {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.dataset.testid === 'section-title' && cut ? 200 : 100
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 100)
  }

  function hoverTitle(): void {
    const button = screen.getByRole('button', { name: '12 Tracks werden bearbeitet' })
    fireEvent.pointerMove(button)
    for (const type of ['pointerenter', 'pointermove']) {
      button.dispatchEvent(new MouseEvent(type, { clientX: 10, clientY: 10 }))
    }
    act(() => vi.advanceTimersByTime(400))
  }

  it.each([
    [true, true],
    [false, false],
  ])(
    'gives way with an ellipsis and, when cut (%s), keeps the whole title in a tooltip',
    (cut, tip) => {
      vi.useFakeTimers()
      cutTitle(cut)
      render(<SectionHeader title="12 Tracks werden bearbeitet" open onToggle={() => {}} />)
      expect(screen.getByTestId('section-title')).toHaveAttribute('data-truncate', 'true')
      hoverTitle()
      if (tip) expect(screen.getByRole('tooltip')).toHaveTextContent('12 Tracks werden bearbeitet')
      else expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
      vi.useRealTimers()
    },
  )
})

describe('SectionHeader folded digest room', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    [30, false],
    [110, false],
    [120, true],
  ])('with %i px left beside the title, the digest is visible: %s', (room, visible) => {
    const fire = stubTextMeasure(room)
    render(
      <SectionHeader
        title="Volume"
        open={false}
        onToggle={() => {}}
        summary="Original volume"
        summaryTestId="s"
      />,
    )
    fire()

    if (visible) expect(screen.getByTestId('s')).toBeVisible()
    else expect(screen.getByTestId('s')).not.toBeVisible()
  })
})

describe('SectionHeader short title', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('swaps in the short title when the full one does not fit beside the header icons', () => {
    const fire = stubTextMeasure(80)
    render(
      <SectionHeader title="Editing 12 tracks" shortTitle="12 tracks" open onToggle={() => {}} />,
    )
    fire()

    expect(screen.getByTestId('section-title')).toHaveTextContent(/^12 tracks$/)
    expect(screen.getByRole('button', { name: 'Editing 12 tracks' })).toBeInTheDocument()
  })

  it('keeps the full title when it fits', () => {
    const fire = stubTextMeasure(200)
    render(
      <SectionHeader title="Editing 12 tracks" shortTitle="12 tracks" open onToggle={() => {}} />,
    )
    fire()

    expect(screen.getByTestId('section-title')).toHaveTextContent(/^Editing 12 tracks$/)
  })
})

describe('SectionHeader description', () => {
  it('describes the button with the help sentence', () => {
    render(<SectionHeader title="LOUDNESS" open onToggle={() => {}} help="Explains the section" />)
    expect(screen.getByRole('button', { name: 'LOUDNESS' })).toHaveAccessibleDescription(
      'Explains the section',
    )
  })

  it('describes the button with the status and then the help', () => {
    render(
      <SectionHeader
        title="LOUDNESS"
        open
        onToggle={() => {}}
        status="In library"
        help="Explains the section"
      />,
    )
    expect(screen.getByRole('button', { name: 'LOUDNESS' })).toHaveAccessibleDescription(
      'In library Explains the section',
    )
  })
})
