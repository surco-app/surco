// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type React from 'react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { REKORDBOX_QUEUE_WORDS } from '../lib/rekordboxQueueText'
import { formatCount } from '../lib/stats'
import { NewTracksPill } from './NewTracksPill'
import { QueuePill } from './QueuePill'
import { Toolbar } from './Toolbar'

afterEach(cleanup)

function count(done: number, total: number): string {
  return i18n.t('header.sweepCount', {
    done: formatCount(done, i18n.language),
    total: formatCount(total, i18n.language),
  })
}

function said(labelKey: string, done: number, total: number): string {
  return `${i18n.t(labelKey)} · ${count(done, total)}`
}

type Props = React.ComponentProps<typeof Toolbar>

function barProps(over: Partial<Props> = {}): Props {
  return {
    hintFor: () => '',
    trackCount: 3,
    importing: null,
    batching: false,
    analysis: null,
    analysisSlowed: false,
    allAnalyzed: false,
    batchProgress: { done: 0, total: 0 },
    matching: null,
    trimming: null,
    similar: null,
    canAutoMatch: true,
    needsToken: false,
    tokenMissing: false,
    autoMatchable: 2,
    bulkScope: '3 tracks in the list',
    matchScope: '3 tracks in the list',
    reviewScope: '3 tracks in the list',
    onAnalyzeAll: vi.fn(),
    onFixToken: vi.fn(),
    onCancelAnalyze: vi.fn(),
    onAutoMatch: vi.fn(),
    onCancelAutoMatch: vi.fn(),
    onStopTrim: vi.fn(),
    onCancelSimilar: vi.fn(),
    onCancelImport: vi.fn(),
    onReview: vi.fn(),
    canReview: true,
    onPalette: vi.fn(),
    onActivity: vi.fn(),
    activityRunning: false,
    onSettings: vi.fn(),
    onHelp: vi.fn(),
    player: false,
    onPlayer: vi.fn(),
    ...over,
  }
}

function renderBar(over: Partial<Props> = {}): Props {
  const props = barProps(over)
  render(<Toolbar {...props} />)
  return props
}

// The classes that set a box's width, to compare a button idle and running without a layout.
function sizing(el: HTMLElement): string[] {
  return el.className.split(/\s+/).filter((c) => /^(min-w|max-w|w|px|pl|pr|gap)-/.test(c))
}

// Left on the page, the keyboard would start again from the top of the window.
describe('the focus of a pill that goes away', () => {
  function Offering({ menu }: { menu: boolean }): React.JSX.Element {
    const [offers, setOffers] = useState([{ root: '/m', paths: ['/m/a.wav'] }])
    const answer = (): void => setOffers([])
    return (
      <Toolbar
        {...barProps()}
        newTracksPill={<NewTracksPill offers={offers} onLoad={answer} onDecline={answer} />}
        key={String(menu)}
      />
    )
  }

  it.each(['load', 'decline', 'menu-load', 'menu-decline'])(
    'goes to the bar when new tracks are answered from %s',
    (from) => {
      render(<Offering menu={from.startsWith('menu')} />)
      if (from.startsWith('menu')) fireEvent.click(screen.getByTestId('new-tracks-face'))
      const button = screen.getByTestId(`new-tracks-${from}`)
      act(() => button.focus())
      fireEvent.click(button)
      expect(screen.queryByTestId('new-tracks')).toBeNull()
      expect(screen.getByTestId('open-activity')).toHaveFocus()
    },
  )

  it('goes to the bar when the last of its jobs or what waits ends', async () => {
    const queue = (tracks: number) => (
      <QueuePill
        queues={[
          {
            testid: 'rekordbox-queue',
            words: REKORDBOX_QUEUE_WORDS,
            state: { tracks, changes: 0, items: [] },
            notices: [],
            onCloseNotice: vi.fn(),
            onGoToCue: vi.fn(),
            busy: false,
            stillOpen: false,
            stillWaits: false,
            isOpen: async () => true,
            onApplyNow: vi.fn(),
            onDiscard: vi.fn(),
          },
        ]}
      />
    )
    const props = barProps()
    const { rerender } = render(<Toolbar {...props} queuePill={queue(1)} />)
    act(() => screen.getByTestId('queue-pill').focus())
    rerender(<Toolbar {...props} queuePill={queue(0)} />)
    expect(screen.getByTestId('open-activity')).toHaveFocus()
    rerender(<Toolbar {...props} analysis={{ done: 1, total: 2 }} />)
    act(() => screen.getByTestId('sweeps-pill').focus())
    rerender(<Toolbar {...props} />)
    expect(screen.getByTestId('open-activity')).toHaveFocus()
  })

  // A whole pill taken out by what draws it, as the update's with its failure closed.
  it('goes to the bar when nothing draws the pill any more', async () => {
    const props = barProps()
    const pill = (
      <NewTracksPill
        offers={[{ root: '/m', paths: ['/a'] }]}
        onLoad={vi.fn()}
        onDecline={vi.fn()}
      />
    )
    const { rerender } = render(<Toolbar {...props} newTracksPill={pill} />)
    act(() => screen.getByTestId('new-tracks-face').focus())
    await act(async () => rerender(<Toolbar {...props} />))
    expect(screen.getByTestId('open-activity')).toHaveFocus()
  })
})

describe('Toolbar', () => {
  // Below 77rem the sweeps show only their icons: a running sweep that grew its button pushed
  // the next one and the review button along the title bar the moment it started and back
  // when it ended. Running only recolours the button.
  it.each([
    ['analyze-quality', { analysis: { done: 1, total: 9 } }],
    ['auto-match', { matching: { done: 1, total: 9 } }],
  ] as const)('keeps %s as wide running as idle', (id, running) => {
    renderBar()
    const idle = sizing(screen.getByTestId(id))
    cleanup()
    renderBar(running)
    expect(sizing(screen.getByTestId(id))).toEqual(idle)
  })

  it('keeps the list sweeps together above the list, apart from the app controls', () => {
    renderBar({ trackCount: 3 })
    const list = screen.getByTestId('toolbar-list-actions')
    for (const id of ['analyze-quality', 'auto-match', 'toolbar-review']) {
      expect(within(list).getByTestId(id)).toBeInTheDocument()
    }
    for (const id of ['open-palette', 'open-settings', 'open-help']) {
      expect(within(list).queryByTestId(id)).toBeNull()
    }
  })

  it.each([
    ['a list', {}],
    ['one track', { trackCount: 1 }],
    ['a running batch', { batching: true, batchProgress: { done: 3, total: 12 } }],
  ] as [string, Partial<Props>][])(
    'has no convert button over %s, since the editor footer is the one place to convert',
    (_, over) => {
      renderBar(over)
      expect(screen.queryByTestId('convert-all')).toBeNull()
      expect(
        screen.getAllByRole('button').filter((b) => /3\/12/.test(b.textContent ?? '')),
      ).toEqual([])
    },
  )

  // The pill subscribes to the export itself; the toolbar only places it, so a byte tick
  // never re-renders the toolbar.
  it('places the USB export pill it is given', () => {
    renderBar({ usbPill: <span data-testid="pill-slot">USB 7/12</span> })
    expect(screen.getByTestId('pill-slot')).toHaveTextContent('USB 7/12')
  })

  // The group on the right is set against the window's edge, so only what is to its left gives
  // way: the running work, the pills and the buttons stay where the DJ aims at them.
  it('says the last thing done before the running work, so nothing in the bar moves for it', () => {
    renderBar({
      line: <span data-testid="line-slot" />,
      importing: { done: 1, total: 9 },
      recorderPill: <span data-testid="recorder-slot" />,
      newTracksPill: <span data-testid="new-slot" />,
      queuePill: <span data-testid="queue-slot" />,
    })
    const order = [...document.querySelectorAll('[data-testid]')].map((e) =>
      e.getAttribute('data-testid'),
    )
    const at = (id: string): number => order.indexOf(id)
    expect(at('toolbar-review')).toBeLessThan(at('line-slot'))
    expect(at('line-slot')).toBeLessThan(at('sweeps-pill'))
    expect(at('sweeps-pill')).toBeLessThan(at('recorder-slot'))
    expect(at('recorder-slot')).toBeLessThan(at('new-slot'))
    expect(at('new-slot')).toBeLessThan(at('queue-slot'))
  })

  // Another view (the Music review) can own the screen's main action; the convert button
  // would then act on a list the user cannot see.
  it('shows a given main action in place of Convert, even with no tracks', () => {
    renderBar({ trackCount: 0, primary: <button type="button" data-testid="other-action" /> })
    expect(screen.getByTestId('other-action')).toBeInTheDocument()
    expect(screen.queryByTestId('convert-all')).toBeNull()
    cleanup()
    renderBar({ primary: <button type="button" data-testid="other-action" /> })
    expect(screen.getByTestId('other-action')).toBeInTheDocument()
    expect(screen.queryByTestId('convert-all')).toBeNull()
  })

  // The two sweep buttons flip meaning mid-run: the same control must start the sweep
  // when idle and cancel it while running, or a misfired 500-track sweep could not be
  // stopped from where it was started.
  it('starts the analyze sweep when idle and cancels it while running', () => {
    const idle = renderBar()
    fireEvent.click(screen.getByTestId('analyze-quality'))
    expect(idle.onAnalyzeAll).toHaveBeenCalledOnce()
    cleanup()

    const running = renderBar({ analysis: { done: 2, total: 10 } })
    fireEvent.click(screen.getByTestId('analyze-quality'))
    expect(running.onCancelAnalyze).toHaveBeenCalledOnce()
    expect(running.onAnalyzeAll).not.toHaveBeenCalled()
  })

  it('starts the auto-match sweep when idle and cancels it while running', () => {
    const idle = renderBar()
    fireEvent.click(screen.getByTestId('auto-match'))
    expect(idle.onAutoMatch).toHaveBeenCalledOnce()
    cleanup()

    const running = renderBar({ matching: { done: 1, total: 4 } })
    fireEvent.click(screen.getByTestId('auto-match'))
    expect(running.onCancelAutoMatch).toHaveBeenCalledOnce()
  })

  // Mid-run a press cancels, but the name still offered to start the sweep: a screen
  // reader user heard "Analyze quality of all tracks" and stopped a 500-track run.
  it('names the sweep buttons as cancel controls while they run', () => {
    renderBar()
    expect(screen.getByTestId('auto-match')).toHaveAccessibleName(
      `${i18n.t('header.autoMatch')} · 3 tracks in the list`,
    )
    expect(screen.getByTestId('analyze-quality')).toHaveAccessibleName(
      `${i18n.t('header.analyzeQuality')} · 3 tracks in the list`,
    )
    cleanup()
    renderBar({ matching: { done: 1, total: 4 }, analysis: { done: 2, total: 10 } })
    expect(screen.getByTestId('auto-match')).toHaveAccessibleName(i18n.t('header.cancelAutoMatch'))
    expect(screen.getByTestId('analyze-quality')).toHaveAccessibleName(
      i18n.t('header.cancelAnalyze'),
    )
  })

  // The three buttons never said which tracks they took, and the DJ had to guess between the
  // open playlist, the selection and the whole library.
  it('says which tracks each sweep takes before it is pressed', () => {
    renderBar({
      bulkScope: '2 selected',
      matchScope: '1 track in “Prepare”',
      reviewScope: '4 tracks in “Prepare”',
    })
    expect(screen.getByTestId('analyze-quality')).toHaveAccessibleName(
      'Analyze quality · 2 selected',
    )
    expect(screen.getByTestId('auto-match')).toHaveAccessibleName(
      'Auto-match · 1 track in “Prepare”',
    )
    expect(screen.getByTestId('toolbar-review')).toHaveAccessibleName(
      'Review metadata · 4 tracks in “Prepare”',
    )
  })

  // A sweep with nothing to do must not be startable: no usable source means nothing can be
  // queried at all, and an all-analyzed list has nothing left to measure.
  it('disables the sweeps when they have nothing to work on', () => {
    renderBar({ canAutoMatch: false, allAnalyzed: true })
    expect(screen.getByTestId('auto-match')).toBeDisabled()
    expect(screen.getByTestId('analyze-quality')).toBeDisabled()
  })

  it('says everything is already analyzed instead of greying Analyze out unexplained', () => {
    renderBar({ allAnalyzed: true })
    const button = screen.getByTestId('analyze-quality')
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleName(i18n.t('header.allAnalyzed'))
    cleanup()
    renderBar({ allAnalyzed: false })
    expect(screen.getByTestId('analyze-quality')).toHaveAccessibleName(
      `${i18n.t('header.analyzeQuality')} · 3 tracks in the list`,
    )
  })

  // An icon alone did not say what the sparkle did; the word does, in every state.
  it('names auto-match with a visible word', () => {
    renderBar()
    expect(screen.getByTestId('auto-match')).toHaveTextContent(i18n.t('header.autoMatchLabel'))
  })

  it('names the quality sweep with a visible word, like its sibling auto-match', () => {
    renderBar()
    expect(screen.getByTestId('analyze-quality')).toHaveTextContent(
      i18n.t('header.analyzeQualityLabel'),
    )
  })

  // Auto-match on but no usable token is a silent dead end: the sweep can't run and the
  // only hint was a tooltip on a greyed-out button. Surface it as a live "add a token"
  // affordance that isn't disabled and takes the user straight to where they fix it.
  it('offers a clickable fix when auto-match is on but the token is missing', () => {
    const props = renderBar({ needsToken: true, canAutoMatch: false })
    const button = screen.getByTestId('auto-match')
    expect(button).not.toBeDisabled()
    fireEvent.click(button)
    expect(props.onFixToken).toHaveBeenCalledOnce()
    // It must not misfire the sweep it can't run.
    expect(props.onAutoMatch).not.toHaveBeenCalled()
  })

  it('says the quality sweep goes slower while a DJ program is open, so a count that ticks slowly is not taken for a hang', () => {
    renderBar({ analysis: { done: 0, total: 4 }, analysisSlowed: true })
    const slowed = said('header.sweepAnalyzeSlowed', 0, 4)
    expect(screen.getByRole('status').textContent).toBe(slowed)
    expect(screen.getByTestId('analyze-slowed')).toBeInTheDocument()
    fireEvent.focus(screen.getByTestId('analyze-quality'))
    expect(screen.getByRole('tooltip')).toHaveTextContent(slowed)
  })

  it('keeps the running count while the window is in front', () => {
    renderBar({ analysis: { done: 1, total: 4 }, analysisSlowed: false })
    expect(screen.queryByTestId('analyze-slowed')).toBeNull()
    fireEvent.focus(screen.getByTestId('analyze-quality'))
    expect(screen.getByRole('tooltip')).toHaveTextContent(said('header.sweepAnalyze', 1, 4))
  })

  it('tells the details pass apart from the quality pass, since its count starts over', () => {
    renderBar({ analysis: { done: 1, total: 4, stage: 'details' }, analysisSlowed: false })
    fireEvent.focus(screen.getByTestId('analyze-quality'))
    expect(screen.getByRole('tooltip')).toHaveTextContent(said('header.sweepAnalyzeDetails', 1, 4))
  })

  it('says why Match cannot run without a Discogs token and takes the user to add one', () => {
    const props = renderBar({ tokenMissing: true, canAutoMatch: false })
    const button = screen.getByTestId('auto-match')
    expect(button).not.toBeDisabled()
    expect(button).toHaveAccessibleName(i18n.t('header.autoMatchNoToken'))
    expect(button).toHaveTextContent(i18n.t('header.autoMatchLabel'))
    fireEvent.click(button)
    expect(props.onFixToken).toHaveBeenCalledOnce()
    expect(props.onAutoMatch).not.toHaveBeenCalled()
  })

  it('keeps the sweep buttons as words while they run, since a bare 118/1842 said nothing about what it counted', () => {
    renderBar({ matching: { done: 1, total: 4 }, analysis: { done: 2, total: 10 } })
    expect(screen.getByTestId('auto-match')).toHaveTextContent(i18n.t('header.autoMatchLabel'))
    expect(screen.getByTestId('auto-match')).not.toHaveTextContent(/\d/)
    expect(screen.getByTestId('analyze-quality')).toHaveTextContent(
      i18n.t('header.analyzeQualityLabel'),
    )
    expect(screen.getByTestId('analyze-quality')).not.toHaveTextContent(/\d/)
  })

  // The right group is set against the window's edge, so whatever appears inside it pushes
  // everything to its left. The sweeps pill comes and goes most often, with every import,
  // analysis or match, so it leads the group and pushes nothing when it appears.
  it('leads the right group with the sweeps pill so it moves nothing when a sweep starts', () => {
    renderBar({
      usbPill: <span data-testid="usb-slot" />,
      matching: { done: 1, total: 10 },
    })
    expect(
      screen.getByTestId('sweeps-pill').compareDocumentPosition(screen.getByTestId('usb-slot')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('gathers every running sweep in one pill that shows how far the leading one is', () => {
    renderBar()
    expect(screen.queryByTestId('sweeps-pill')).toBeNull()
    cleanup()
    renderBar({ importing: { done: 1842, total: 5303 }, matching: { done: 118, total: 1842 } })
    const pill = screen.getByTestId('sweeps-pill')
    expect(within(pill).getByTestId('sweep-icon-import')).toBeInTheDocument()
    expect(within(pill).getByTestId('sweep-icon-match')).toBeInTheDocument()
    expect(within(pill).queryByTestId('sweep-icon-analyze')).toBeNull()
    expect(within(pill).getByTestId('sweeps-percent')).toHaveTextContent(
      new Intl.NumberFormat(i18n.language, { style: 'percent' }).format(1842 / 5303),
    )
  })

  it('opens one row per sweep with its count in words against a total that does not move', () => {
    renderBar({ importing: { done: 1842, total: 5303 }, matching: { done: 118, total: 1842 } })
    expect(screen.queryByTestId('sweeps-menu')).toBeNull()
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    expect(screen.getByTestId('sweep-import')).toHaveTextContent(i18n.t('header.sweepImport'))
    expect(screen.getByTestId('sweep-import')).toHaveTextContent(count(1842, 5303))
    expect(screen.getByTestId('sweep-match')).toHaveTextContent(i18n.t('header.sweepMatch'))
    expect(screen.getByTestId('sweep-match')).toHaveTextContent(count(118, 5303))
    expect(screen.getByTestId('sweep-match')).toHaveTextContent(
      i18n.t('header.sweepWaiting', { count: 1724, formatted: formatCount(1724, i18n.language) }),
    )
  })

  it('stops each sweep from its own row', () => {
    const props = renderBar({
      importing: { done: 5, total: 9 },
      analysis: { done: 2, total: 10 },
      matching: { done: 1, total: 4 },
    })
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    fireEvent.click(screen.getByTestId('sweep-import-stop'))
    expect(props.onCancelImport).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByTestId('sweep-analyze-stop'))
    expect(props.onCancelAnalyze).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByTestId('sweep-match-stop'))
    expect(props.onCancelAutoMatch).toHaveBeenCalledOnce()
  })

  it('closes the sweeps menu with Escape', () => {
    renderBar({ importing: { done: 5, total: 9 } })
    fireEvent.click(screen.getByTestId('sweeps-pill'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('sweeps-menu')).toBeNull()
  })

  it('announces every sweep through one persistent status region outside the buttons', () => {
    const region = (): HTMLElement => screen.getByRole('status')
    renderBar()
    expect(region()).toHaveTextContent('')
    expect(region().closest('button')).toBeNull()
    cleanup()
    renderBar({
      batching: true,
      batchProgress: { done: 3, total: 12 },
      importing: { done: 5, total: 9 },
      matching: { done: 1, total: 4 },
      trimming: { done: 1, total: 2 },
      analysis: { done: 2, total: 10 },
    })
    expect([...region().children].map((r) => r.textContent)).toEqual([
      i18n.t('header.convertingCount', { done: 3, total: 12 }),
      said('header.sweepImport', 5, 9),
      said('header.sweepAnalyze', 2, 10),
      said('header.sweepMatch', 1, 8),
      said('header.sweepTrim', 1, 2),
    ])
  })

  it('announces how far the run has got, once', () => {
    renderBar({ batching: true, batchProgress: { done: 12, total: 40 } })
    const name = i18n.t('header.convertingCount', { done: 12, total: 40 })
    expect(screen.getByRole('status').textContent).toBe(name)
  })

  it('announces an update, not a conversion, when the batch only rewrites tags', () => {
    renderBar({ batching: true, batchUpdating: true, batchProgress: { done: 1, total: 2 } })
    expect(screen.getByRole('status').textContent).toBe(
      i18n.t('header.updatingCount', { done: 1, total: 2 }),
    )
  })

  // The three sweeps read in the order the work happens: judge the files, fill their tags,
  // then fix what is still wrong. Review used to sit two levels down in the list's menu,
  // the least visible of the three although it is where every fix ends up.
  it('lays the sweeps out as analyze, then auto-match, then review', () => {
    renderBar()
    const analyze = screen.getByTestId('analyze-quality')
    const match = screen.getByTestId('auto-match')
    const review = screen.getByTestId('toolbar-review')
    expect(analyze.compareDocumentPosition(match) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(match.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('opens the review from the bar, and greys it while there is nothing it may review', () => {
    const props = renderBar()
    const review = screen.getByTestId('toolbar-review')
    expect(review).toHaveAccessibleName(`${i18n.t('header.menu.review')} · 3 tracks in the list`)
    expect(review).toHaveTextContent(i18n.t('header.reviewLabel'))
    fireEvent.click(review)
    expect(props.onReview).toHaveBeenCalledOnce()
    cleanup()
    renderBar({ canReview: false })
    expect(screen.getByTestId('toolbar-review')).toBeDisabled()
  })

  // A bare magnifier read as "search", with the list's own search field right below it;
  // naming it and showing its chord tells it apart and teaches the shortcut.
  it('names the palette in words and shows its chord, so it is not taken for the list search', () => {
    renderBar({ hintFor: (id) => (id === 'palette' ? '⌘K' : '') })
    const palette = screen.getByTestId('open-palette')
    expect(palette).toHaveAccessibleName(i18n.t('header.palette'))
    expect(palette).toHaveTextContent(i18n.t('header.paletteLabel'))
    expect(palette).toHaveTextContent('⌘K')
  })

  // A narrow bar has no room for the chord beside the word, and this is where it is learnt then.
  it('shows the chord of the palette in its tooltip too', () => {
    renderBar({ hintFor: (id) => (id === 'palette' ? '⌘K' : '') })
    fireEvent.keyDown(document.body, { key: 'Tab' })
    fireEvent.focus(screen.getByTestId('open-palette'))
    expect(screen.getByRole('tooltip')).toHaveTextContent('⌘K')
  })

  // The button already sits on the bar; a frame around it and around its chord boxed in what
  // the hover already marks, so at rest it is only text.
  // ⌘K already waits for a review to close; the button beside it opened the palette over it,
  // and Convert all from there ran on the list behind while the review wrote the same files.
  it('switches the palette button off while a panel covers the list', () => {
    const onPalette = vi.fn()
    renderBar({ onPalette, paletteOff: true })
    const palette = screen.getByTestId('open-palette')
    expect(palette).toBeDisabled()
    fireEvent.click(palette)
    expect(onPalette).not.toHaveBeenCalled()
  })

  it('draws no frame around the palette button or its chord', () => {
    renderBar({ hintFor: (id) => (id === 'palette' ? '⌘K' : '') })
    const palette = screen.getByTestId('open-palette')
    expect(palette.className).not.toMatch(/\bborder\b/)
    const chord = palette.querySelector('kbd')
    expect(chord?.className).not.toMatch(/\bborder\b/)
    expect(chord).toHaveClass('text-fg-faint')
  })

  // The chord already shows ⌘, and a magnifier reads as the list search: the icon the word
  // leaves behind in a narrow bar is a prompt.
  it('has a prompt for the palette where its word does not fit', () => {
    renderBar({ hintFor: (id) => (id === 'palette' ? '⌘K' : '') })
    const palette = screen.getByTestId('open-palette')
    expect(within(palette).getByTestId('palette-icon')).toBeInTheDocument()
    expect(palette.textContent?.match(/⌘/g)).toHaveLength(1)
  })

  it('opens the palette and the activity log from the bar', () => {
    const props = renderBar()
    fireEvent.click(screen.getByTestId('open-palette'))
    fireEvent.click(screen.getByTestId('open-activity'))
    expect(props.onPalette).toHaveBeenCalledOnce()
    expect(props.onActivity).toHaveBeenCalledOnce()
  })

  it('keeps three app icons, since Stats lives in Settings and feedback in Help', () => {
    renderBar()
    expect(screen.getByTestId('open-activity')).toBeInTheDocument()
    expect(screen.getByTestId('open-settings')).toBeInTheDocument()
    expect(screen.getByTestId('open-help')).toBeInTheDocument()
    expect(screen.queryByTestId('open-stats')).toBeNull()
    expect(screen.queryByTestId('open-feedback')).toBeNull()
  })

  // The help only opened by typing "ayuda" into the command palette, so a DJ who had never
  // opened the palette had no way to learn it existed; it sits in the bar like the rest.
  it('opens the help from the bar, where a first-time user looks for it', () => {
    const props = renderBar()
    fireEvent.click(screen.getByTestId('open-help'))
    expect(props.onHelp).toHaveBeenCalledOnce()
  })

  // The backups icon counted every copy Surco keeps, so it climbed with each conversion
  // and never came down until they expired: a user who updated one track twice read it
  // as the file going to the trash. The backups live on the track rows, the palette and
  // the View menu now; the bar has no icon and nothing counting up.
  it('has no backups button or running count', () => {
    renderBar()
    expect(screen.queryByTestId('open-trash')).toBeNull()
    expect(screen.queryByTestId('trash-count')).toBeNull()
  })

  // The dot is the only always-visible signal that background work is running while
  // the activity panel is closed.
  it('marks the activity button while background work runs', () => {
    renderBar({ activityRunning: true })
    expect(screen.getByTestId('activity-running')).toBeInTheDocument()
    cleanup()
    renderBar()
    expect(screen.queryByTestId('activity-running')).toBeNull()
  })

  it('keeps the sweep buttons as they are at rest, so the pill alone tells of the work', () => {
    renderBar()
    const rest = ['analyze-quality', 'auto-match'].map((id) => screen.getByTestId(id).className)
    cleanup()
    renderBar({ analysis: { done: 2, total: 10 }, matching: { done: 1, total: 4 } })
    expect(['analyze-quality', 'auto-match'].map((id) => screen.getByTestId(id).className)).toEqual(
      rest,
    )
  })
})
