// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { clearMaximizedSection } from '../hooks/useEditorSections'
import '../i18n'
import { SectionGroupHeading } from './SectionGroupHeading'
import { MAXIMIZED_TITLE_ID, SectionHeader } from './SectionHeader'
import { SectionPill } from './SectionPill'
import { SectionStripContext } from './SectionStrip'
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
        summaryTone="muted"
      />,
    )
    expect(screen.getByTestId('s')).toHaveAttribute('data-tone', 'muted')

    rerender(
      <SectionHeader
        title="LOUDNESS"
        open={false}
        onToggle={() => {}}
        summary="-9.5 LUFS · 0.8 dBTP"
        summaryTestId="s"
      />,
    )
    expect(screen.getByTestId('s')).not.toHaveAttribute('data-tone')
  })

  it('shows no summary while the section is open', () => {
    render(
      <SectionHeader
        title="LOUDNESS"
        open
        onToggle={() => {}}
        summary="None"
        summaryTestId="s"
        summaryTone="muted"
      />,
    )
    expect(screen.queryByTestId('s')).toBeNull()
  })
})

// Read down the folded editor, the verdicts are a column. A section with no maximize button
// ended its own 32 px further right than the rest.
describe('SectionHeader place of the maximize', () => {
  function inEditor(over: Partial<React.ComponentProps<typeof SectionHeader>>): void {
    render(
      <SectionStripContext value="around">
        <SectionHeader title="Metadata" open={false} onToggle={() => {}} {...over} />
      </SectionStripContext>,
    )
  }

  it.each([
    ['a digest', { summary: 'Tony H' }],
    ['a state', { state: <i /> }],
  ])('is kept after %s in a section that has none', (_, over) => {
    inEditor(over)
    expect(screen.getByTestId('section-maximize-place')).toBeInTheDocument()
  })

  it.each([
    ['has the button', { summary: 'x', maximizable: true, sectionId: 'trim' as const }],
    ['ends in actions of its own', { summary: 'x', right: <i /> }],
    ['has nothing to say', {}],
    ['is open', { summary: 'x', open: true }],
  ])('is not kept in a section that %s', (_, over) => {
    inEditor(over)
    expect(screen.queryByTestId('section-maximize-place')).toBeNull()
  })

  it('is not kept outside the editor, where no neighbour has one', () => {
    render(<SectionHeader title="Options" open={false} onToggle={() => {}} summary="x" />)
    expect(screen.queryByTestId('section-maximize-place')).toBeNull()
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
  // state control may wrap now; the maximize keeps its place on the title's line.
  it('wraps only the state control, never the maximize', () => {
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
    const row = lead.parentElement as HTMLElement
    expect(row).not.toHaveAttribute('data-wrap')
    expect(row).toContainElement(screen.getByTestId('section-maximize'))
  })

  // The rest of the row folds the section for a pointer through a button with no width of its
  // own. Laid in the title's wrapping row it dropped to a row of its own, 12 px high, whenever
  // the state control filled the header, and pushed the folded cue section's wave 8 px down.
  // It sits beside the state control in a line that never wraps, so where the control fills
  // the row it is simply 0 px wide, and where there is room it takes it, still folding. The
  // line starts from the state's own width (grow, not flex-1, whose basis of 0 put the state
  // on the title's line however little room it had there).
  it('keeps the fold area on the state control’s line, out of the title’s wrapping row', () => {
    const onToggle = vi.fn()
    header({
      onToggle,
      statusAction: <span data-testid="state">a long flow name</span>,
    })
    const line = screen.getByTestId('section-header-status')
    const fold = screen.getByTestId('section-header-fold')
    expect(line.parentElement).toBe(screen.getByTestId('section-header-lead'))
    expect(line).toContainElement(screen.getByTestId('state'))
    expect(line).toContainElement(fold)
    expect(line).toHaveClass('flex', 'min-w-0', 'grow', 'flex-nowrap')
    expect(line).not.toHaveClass('flex-wrap')
    expect(line).not.toHaveClass('flex-1')
    expect(fold).toHaveClass('min-w-0', 'flex-1')
    expect(fold.className).not.toMatch(/(^|\s)-?m[lx]-/)
    expect(fold).toHaveAttribute('aria-hidden', 'true')
    expect(fold).toHaveAttribute('tabindex', '-1')
    fireEvent.click(fold)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  // The folded cue editor's notice is a pill beside the title. Its place is there on every
  // track, with or without a notice, so nothing moves when one comes or goes: a box the width of
  // the pill's mark after the title, which takes the title's line where the state control went
  // under it and nothing of it where the control shares the line.
  it('keeps a place for a pill after the title, on the title’s line', () => {
    header({
      statusAction: <span data-testid="state">a long flow name</span>,
      titleAside: <span data-testid="aside">pill</span>,
    })
    const lead = screen.getByTestId('section-header-lead')
    const aside = screen.getByTestId('section-title-aside')
    expect(aside.parentElement).toBe(lead)
    expect(aside.previousElementSibling).toBe(screen.getByTestId('section-title-group'))
    expect(aside.nextElementSibling).toBe(screen.getByTestId('section-header-status'))
    expect(aside).toContainElement(screen.getByTestId('aside'))
    expect(aside).toHaveClass('min-w-7', 'basis-7', 'grow', 'shrink-0')
    expect(screen.getByRole('heading', { level: 3 })).not.toContainElement(aside)
    expect(screen.getByTestId('section-header-status')).toHaveClass('grow-[999]')
  })

  // At the end of the row the note stood between the verdict and the edge in some sections and
  // not in others, so no two verdicts ended on the same line.
  it('sets the help right after the title, before what the section found', () => {
    header()
    const help = screen.getByTestId('section-help')
    expect(help.previousElementSibling).toBe(screen.getByRole('heading', { level: 3 }))
    expect(
      help.compareDocumentPosition(screen.getByTestId('trim-row-sentence')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('still folds from the digest and the free width beside it', () => {
    const onToggle = vi.fn()
    header({ onToggle })
    fireEvent.click(screen.getByTestId('trim-row-sentence'))
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('keeps no place for a pill in a header that has none', () => {
    header({ statusAction: <span data-testid="state">a long flow name</span> })
    expect(screen.queryByTestId('section-title-aside')).toBeNull()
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

  // The help shares the title's line. Left out of the sum, a status that fitted only without it
  // stayed there and pushed the help over the maximize button.
  it('counts the help beside the title in the room the status needs', () => {
    mockWidths(400, 70, 300)
    render(
      <SectionHeader
        title="Cues"
        open
        onToggle={() => {}}
        status={<span>Surco grid · 140.04 BPM</span>}
        statusAction={<button type="button">Auto-mark</button>}
        titleMark={<i />}
        help="What it is for"
      />,
    )
    expect(screen.getByTestId('section-status')).toHaveAttribute('data-under', 'controls')
  })

  // With controls of its own on rows between the title and the status, lining up with the title
  // read as a stray indent: every row above it starts at the header's edge.
  it('starts the status at the header edge under a header with controls, and under the title without', () => {
    mockWidths(225, 70, 294)
    header()
    expect(screen.getByTestId('section-status')).toHaveAttribute('data-under', 'title')
    cleanup()
    render(
      <SectionHeader
        title="Cues"
        open
        onToggle={() => {}}
        status={<span>Surco grid · 140.04 BPM</span>}
        statusAction={<button type="button">Auto-mark</button>}
      />,
    )
    expect(screen.getByTestId('section-status')).toHaveAttribute('data-under', 'controls')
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

// The editor is a long single scroll of sections and captions that only looked
// like headings, so a screen reader's heading list (the way its users skim a page) was
// empty and every section had to be found by tabbing. Group, section and caption now sit
// at levels 2, 3 and 4, so the outline mirrors what the eye sees.
describe('editor heading outline', () => {
  it('makes each section toggle a level-3 heading named by its title', () => {
    render(<SectionHeader title="TRIM" open={false} onToggle={() => {}} summary="Off" />)
    const heading = screen.getByRole('heading', { level: 3, name: /^TRIM/ })
    expect(heading).toContainElement(screen.getByRole('button', { name: 'TRIM' }))
  })

  it('makes the label over a group a level-2 heading, with its line', () => {
    render(<SectionGroupHeading label="Audio" testid="group-audio" />)
    expect(screen.getByRole('heading', { level: 2, name: 'Audio' })).toBeInTheDocument()
    expect(screen.getByTestId('group-rule')).toBeInTheDocument()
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

// In a narrow editor the verdict beside "Audioqualität" took the room and left "A...". The
// verdict gives way first, down to its dot, and its words stay within reach of a pointer, of
// the keyboard and of a screen reader, which is never told by a colour alone.
describe('SectionHeader state that does not fit', () => {
  function cut(testid: string): void {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.hasAttribute('data-state-text') && this.closest(`[data-testid="${testid}"]`)
        ? 200
        : 100
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 100)
  }
  const header = (over: Partial<React.ComponentProps<typeof SectionHeader>> = {}): void => {
    render(
      <SectionHeader
        title="QUALITY"
        open
        onToggle={() => {}}
        state={
          <SectionPill tone="good" testid="pill">
            Good quality
          </SectionPill>
        }
        stateLabel="Good quality"
        {...over}
      />,
    )
  }
  const button = (): HTMLElement => screen.getByRole('button', { name: 'QUALITY' })

  it('describes the section with its state, cut or not', () => {
    header()
    expect(button()).toHaveAccessibleDescription('Good quality')
  })

  it('says the whole state in the tooltip of the title and of the state once it is cut', () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    cut('pill')
    header()
    act(() => button().focus())
    expect(screen.getByRole('tooltip')).toHaveTextContent('Good quality')
    act(() => button().blur())
    expect(screen.queryByRole('tooltip')).toBeNull()
    for (const type of ['pointerenter', 'pointermove'])
      screen
        .getByTestId('section-state')
        .dispatchEvent(new MouseEvent(type, { clientX: 10, clientY: 10 }))
    act(() => vi.advanceTimersByTime(400))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Good quality')
  })

  it('adds no tooltip to a state read whole', () => {
    cut('nothing')
    header()
    act(() => button().focus())
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('keeps the summary of a folded section within reach too once it is cut', () => {
    cut('digest')
    header({
      open: false,
      state: undefined,
      stateLabel: undefined,
      summary: 'Removes 3.6 s',
      summaryTestId: 'digest',
    })
    expect(button()).toHaveAccessibleDescription('Removes 3.6 s')
    act(() => button().focus())
    expect(screen.getByRole('tooltip')).toHaveTextContent('Removes 3.6 s')
  })
})

describe('SectionHeader description', () => {
  it('describes the button with the help sentence', () => {
    render(<SectionHeader title="LOUDNESS" open onToggle={() => {}} help="Explains the section" />)
    expect(screen.getByRole('button', { name: 'LOUDNESS' })).toHaveAccessibleDescription(
      'Explains the section',
    )
  })

  it('describes the button with the short help when there is one, and shows the whole one', () => {
    render(
      <SectionHeader
        title="LOUDNESS"
        open
        onToggle={() => {}}
        help="Every step at length"
        helpDescription="Explains the section"
      />,
    )
    expect(screen.getByRole('button', { name: 'LOUDNESS' })).toHaveAccessibleDescription(
      'Explains the section',
    )
    const note = screen.getByTestId('section-help')
    expect(note).toHaveTextContent('Every step at length')
    expect(note).not.toHaveTextContent('Explains the section')
    act(() => note.focus())
    expect(document.activeElement).toBe(note)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Every step at length')
  })

  // Where the header already says it all, the note would be one more stop with nothing new.
  it('adds no tab stop for a help the header already reads out', () => {
    render(<SectionHeader title="LOUDNESS" open onToggle={() => {}} help="Explains the section" />)
    expect(screen.getByTestId('section-help')).not.toHaveAttribute('tabindex')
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
