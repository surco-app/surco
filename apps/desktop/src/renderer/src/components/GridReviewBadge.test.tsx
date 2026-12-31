// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GridReviewEntry } from '../../../shared/gridReview'
import i18n from '../i18n'
import { GridReviewBadge } from './GridReviewBadge'

afterEach(async () => {
  cleanup()
  vi.restoreAllMocks()
  await i18n.changeLanguage('en')
})

const GRID = { bpm: 120, anchorMs: 0 }
const AT = new Date(2026, 11, 15, 10).getTime()

const adjusted: GridReviewEntry = {
  collection: '',
  contentId: '8',
  path: '/m/a.flac',
  label: 'a',
  at: AT,
  state: {
    kind: 'adjusted',
    beforeMs: 38,
    afterMs: 3,
    zones: 1,
    was: { grid: GRID, cues: [], flowId: '' },
    left: { grid: GRID, cues: [] },
  },
}

const aside: GridReviewEntry = {
  ...adjusted,
  contentId: '7',
  state: { kind: 'aside', reason: { kind: 'cueJump', ms: 60 } },
}

const otherAudio: GridReviewEntry = {
  ...aside,
  state: { kind: 'aside', reason: { kind: 'otherAudio' } },
}

function show(
  entry: GridReviewEntry,
  over: {
    busy?: boolean
    notBack?: boolean
    notReviewed?: boolean
    canGoBack?: boolean
    room?: number
  } = {},
) {
  const onBack = vi.fn()
  const onDone = vi.fn()
  const onGone = vi.fn()
  const slot = document.createElement('span')
  Object.defineProperty(slot, 'clientWidth', { configurable: true, value: over.room ?? 200 })
  document.body.appendChild(slot)
  const props = {
    entry,
    busy: over.busy ?? false,
    notBack: over.notBack ?? false,
    notReviewed: over.notReviewed,
    canGoBack: over.canGoBack,
    onBack,
    onDone,
    onGone,
  }
  const view = render(<GridReviewBadge {...props} />, { container: slot })
  return { onBack, onDone, onGone, view, props }
}

const sizerWidth = (px: number) =>
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.dataset.testid === 'grid-review-sizer' ? px : 0
  })

const open = () => fireEvent.click(screen.getByTestId('grid-review-open'))

describe('GridReviewBadge', () => {
  // Folded, a row between the buttons and the wave pushed the wave 36 px down whenever a
  // track had something to review. The pill alone says it, from the header.
  it('is a pill that names what it measured and why, and opens a menu', () => {
    show(aside)
    const button = screen.getByTestId('grid-review-open')
    expect(button).toHaveAttribute('aria-haspopup', 'menu')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveAccessibleName('60 ms · A cue would move 60 ms')
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('60 ms')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('tells the reason whole in the menu, with the actions the row offers', () => {
    const { onDone } = show(aside)
    open()
    const menu = screen.getByRole('menu')
    expect(menu).toHaveAccessibleName('A cue would move 60 ms')
    expect(screen.getByTestId('grid-review-line')).toHaveTextContent(/^A cue would move 60 ms$/)
    expect(screen.queryByTestId('grid-review-back')).toBeNull()
    const done = screen.getByTestId('grid-review-done')
    expect(done).toHaveAttribute('role', 'menuitem')
    expect(done).toHaveTextContent('Reviewed')
    expect(done).toHaveFocus()
    fireEvent.click(done)
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('offers the way back to a grid Surco saved, and says when and in how many stretches', async () => {
    await i18n.changeLanguage('es')
    const { onBack } = show({ ...adjusted, state: { ...adjusted.state, zones: 3 } } as never)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('38 → 3 ms')
    open()
    expect(screen.getByTestId('grid-review-line')).toHaveTextContent(
      /^Surco cuadró esta rejilla el 15 dic · 3 tramos$/,
    )
    fireEvent.click(screen.getByTestId('grid-review-back'))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  // Only analysing it again in the program mends another audio: no Reviewed, and the pill
  // still says it in words, so it is told apart from a grid off by some ms.
  it('says what to do about another audio, with no Reviewed', () => {
    show(otherAudio)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('other audio')
    open()
    expect(screen.getByTestId('grid-review-line')).toHaveTextContent(
      'Analyse it again in rekordbox',
    )
    expect(screen.queryByTestId('grid-review-done')).toBeNull()
    expect(screen.queryByTestId('grid-review-back')).toBeNull()
    expect(screen.getByRole('menu')).toHaveFocus()
  })

  it('goes back from another audio when Surco saved the grid it holds', () => {
    show(otherAudio, { canGoBack: true })
    open()
    expect(screen.getByTestId('grid-review-back')).toBeInTheDocument()
  })

  it('holds the actions while the way back is being saved', () => {
    const { onBack } = show(adjusted, { busy: true })
    open()
    const back = screen.getByTestId('grid-review-back')
    expect(back).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(back)
    expect(onBack).not.toHaveBeenCalled()
    expect(screen.getByTestId('grid-review-done')).toHaveAttribute('aria-disabled', 'true')
  })

  it('says in the menu, first, that the grid did not go back', () => {
    show(adjusted, { notBack: true })
    open()
    const menu = screen.getByTestId('grid-review-menu')
    expect(menu.firstElementChild).toHaveAttribute('data-testid', 'grid-review-not-back')
    expect(screen.getByTestId('grid-review-not-back')).toHaveTextContent(
      '1 could not be put back because it changed since',
    )
  })

  // The menu closes as Reviewed is pressed and a grid set aside was in the warn tone already: with
  // the words only on hover, the press looked like it did nothing.
  it('shows once under the pill of a grid set aside that Reviewed did not go through', async () => {
    const { view, props } = show(aside)
    expect(screen.queryByRole('tooltip')).toBeNull()
    view.rerender(<GridReviewBadge {...props} notReviewed />)
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      i18n.t('editor.cues.gridReview.notReviewed'),
    )
  })

  it('tells by the closed pill, and first in the menu, that the track could not be reviewed', () => {
    show(adjusted, { notReviewed: true })
    expect(screen.getByTestId('grid-review-pill')).toHaveAttribute('data-warn', 'true')
    expect(screen.getByTestId('grid-review-open')).toHaveAccessibleName(
      /Couldn't mark it as reviewed$/,
    )
    open()
    expect(screen.getByTestId('grid-review-menu').firstElementChild).toBe(
      screen.getByTestId('grid-review-not-reviewed'),
    )
  })

  // The menu closes as Back is pressed, and a way back that skips the track is no failed save:
  // without this the closed pill looked as before, as if the press had done nothing.
  it('tells by the closed pill that the grid did not go back, in its tone and its name', () => {
    sizerWidth(58)
    show(adjusted, { notBack: true, room: 200 })
    const pill = screen.getByTestId('grid-review-pill')
    expect(pill).toHaveAttribute('data-warn', 'true')
    expect(pill.className).toMatch(/text-warn/)
    expect(pill).toHaveTextContent('38 → 3 ms')
    expect(screen.getByTestId('grid-review-open')).toHaveAccessibleName(
      /^38 → 3 ms · 1 could not be put back because it changed since/,
    )
  })

  it('keeps the pill as wide as before when it tells the grid did not go back', () => {
    sizerWidth(58)
    show(adjusted, { notBack: true, room: 200 })
    const sizer = screen.getByTestId('grid-review-pill-sizer')
    expect(sizer.className).toBe(screen.getByTestId('grid-review-pill').className)
  })

  it('closes on Escape and hands the focus back to the pill', () => {
    show(aside)
    open()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByTestId('grid-review-open')).toHaveFocus()
  })

  // Where its figure does not fit beside the title the pill keeps its mark alone, never cut,
  // and is still named whole.
  it('keeps the mark alone where the figure has no room', () => {
    sizerWidth(58)
    show(aside, { room: 57 })
    expect(screen.getByTestId('grid-review-pill')).toHaveAttribute('data-bare', 'true')
    expect(screen.getByTestId('grid-review-open')).toHaveAccessibleName(
      '60 ms · A cue would move 60 ms',
    )
  })

  // Bare, its words gone, another audio would look like a grid some ms off: it takes the mark
  // Cuadrar shows for another audio.
  it('tells another audio apart by its mark where its words have no room', () => {
    sizerWidth(89)
    show(otherAudio, { room: 70 })
    const pill = screen.getByTestId('grid-review-pill')
    expect(pill).toHaveAttribute('data-bare', 'true')
    expect(pill.querySelector('[data-icon=other]')).not.toBeNull()
    expect(screen.getByTestId('grid-review-open')).toHaveAccessibleName(
      'other audio · Analyse it again in rekordbox',
    )
  })

  it('shows the figure where it fits', () => {
    sizerWidth(58)
    show(aside, { room: 58 })
    expect(screen.getByTestId('grid-review-pill')).not.toHaveAttribute('data-bare')
  })

  // Reviewed or a save takes the notice away with its menu open: the focus it held goes to the
  // editor instead of the page.
  it('hands the focus on when it goes while it holds it', () => {
    const { onGone, view } = show(aside)
    open()
    view.unmount()
    expect(onGone).toHaveBeenCalledTimes(1)
  })

  it('leaves the focus alone when it goes without holding it', () => {
    const { onGone, view } = show(aside)
    view.unmount()
    expect(onGone).not.toHaveBeenCalled()
  })
})
