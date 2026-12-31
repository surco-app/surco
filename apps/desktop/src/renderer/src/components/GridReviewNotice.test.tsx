// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GridReviewEntry } from '../../../shared/gridReview'
import i18n from '../i18n'
import { hoverTooltip } from '../test/tooltip'
import { GridReviewNotice } from './GridReviewNotice'

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

const GRID = { bpm: 120, anchorMs: 0 }
const AT = new Date(2026, 11, 15, 10).getTime()

const adjusted = (zones = 1): GridReviewEntry => ({
  collection: '',
  contentId: '8',
  path: '/m/a.flac',
  label: 'a',
  at: AT,
  state: {
    kind: 'adjusted',
    beforeMs: 38,
    afterMs: 3,
    zones,
    was: { grid: GRID, cues: [], flowId: '' },
    left: { grid: GRID, cues: [] },
  },
})

const aside: GridReviewEntry = {
  collection: '',
  contentId: '7',
  path: '/m/c.flac',
  label: 'c',
  at: AT,
  state: { kind: 'aside', reason: { kind: 'tempo', heardBpm: 126, programBpm: 63 } },
}

function show(
  entry: GridReviewEntry,
  over: { busy?: boolean; notBack?: boolean; notReviewed?: boolean } = {},
) {
  const onBack = vi.fn()
  const onDone = vi.fn()
  render(
    <GridReviewNotice
      entry={entry}
      busy={over.busy ?? false}
      notBack={over.notBack ?? false}
      notReviewed={over.notReviewed}
      onBack={onBack}
      onDone={onDone}
    />,
  )
  return { onBack, onDone }
}

describe('GridReviewNotice', () => {
  // The DJ did not see this grid change: the notice on the track is where they learn that it
  // did, when, by how much, and that the grid they had is one press away.
  it('says that Surco adjusted this grid and when, with the figures and the way back', async () => {
    await i18n.changeLanguage('es')
    const { onBack, onDone } = show(adjusted())
    const notice = screen.getByTestId('grid-review-notice')
    expect(notice).toHaveAttribute('data-state', 'adjusted')
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('38 → 3 ms')
    expect(notice).toHaveAccessibleName('Surco cuadró esta rejilla el 15 dic')
    expect(screen.getByTestId('grid-review-line')).toHaveTextContent(/^15 dic$/)
    expect(screen.getByTestId('grid-review-back')).toHaveTextContent('Volver a la anterior')
    expect(screen.getByTestId('grid-review-done')).toHaveTextContent('Revisada')
    fireEvent.click(screen.getByTestId('grid-review-back'))
    expect(onBack).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('grid-review-done'))
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  // A grid in stretches is one the DJ checks in more than one place.
  it('says in how many stretches the grid was left, only when it is more than one', async () => {
    await i18n.changeLanguage('es')
    show(adjusted(3))
    expect(screen.getByTestId('grid-review-line')).toHaveTextContent(/^15 dic · 3 tramos$/)
  })

  it('writes the date as the language of the app does', () => {
    show(adjusted())
    expect(screen.getByTestId('grid-review-line')).toHaveTextContent(/^Dec 15$/)
  })

  // Nothing was written to a grid set aside, so there is nothing to go back to: only why
  // Surco left it, and Reviewed.
  it('gives the reason of a grid Surco set aside, with no way back', () => {
    show(aside)
    expect(screen.getByTestId('grid-review-notice')).toHaveAttribute('data-state', 'aside')
    expect(screen.getByTestId('grid-review-line')).toHaveTextContent(
      'Surco hears 126 BPM and rekordbox says 63',
    )
    expect(screen.queryByTestId('grid-review-back')).toBeNull()
    expect(screen.getByTestId('grid-review-done')).toBeEnabled()
  })

  // Over a lit Cuadrar that does square it, «does not improve it» read as a lie: the line sends
  // the DJ to the button beside it, and the pill keeps the figure the batch read.
  it('sends a track the batch left for the editor to Cuadrar, in each language', async () => {
    const editor: GridReviewEntry = {
      ...aside,
      state: { kind: 'aside', reason: { kind: 'editor', beforeMs: 60 } },
    }
    show(editor)
    expect(screen.getByTestId('grid-review-line')).toHaveTextContent(/^Align it in the editor$/)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('60 ms')
    expect(screen.getByTestId('grid-review-done')).toBeEnabled()
    cleanup()
    await i18n.changeLanguage('es')
    show(editor)
    expect(screen.getByTestId('grid-review-line')).toHaveTextContent(/^Cuádrala en el editor$/)
  })

  // Hidden while saving, the words would make the line jump; pressed twice, the save would
  // run over itself.
  it('keeps both actions in place and disabled while the way back is being saved', () => {
    show(adjusted(), { busy: true })
    expect(screen.getByTestId('grid-review-back')).toBeDisabled()
    expect(screen.getByTestId('grid-review-done')).toBeDisabled()
  })

  it('says the grid did not go back when the track changed since Surco saved it', () => {
    show(adjusted(), { notBack: true })
    expect(screen.getByTestId('grid-review-not-back')).toHaveTextContent(
      '1 could not be put back because it changed since',
    )
    expect(screen.queryByTestId('grid-review-line')).toBeNull()
  })

  it('says the track could not be reviewed in the place of its line', () => {
    show(aside, { notReviewed: true })
    expect(screen.getByTestId('grid-review-not-reviewed')).toHaveTextContent(
      "Couldn't mark it as reviewed",
    )
    expect(screen.queryByTestId('grid-review-line')).toBeNull()
    expect(screen.getByTestId('grid-review-done')).toBeEnabled()
  })

  // Another audio's notice wraps its line under the pill, and the way back can still fail
  // there: what failed goes in the line's place, or the press looked like it did nothing.
  it('says the grid did not go back on a notice that wraps its line too', () => {
    const otherAudio: GridReviewEntry = {
      ...aside,
      state: { kind: 'aside', reason: { kind: 'otherAudio' } },
    }
    render(
      <GridReviewNotice
        entry={otherAudio}
        busy={false}
        notBack
        canGoBack
        onBack={vi.fn()}
        onDone={vi.fn()}
      />,
    )
    const notBack = screen.getByTestId('grid-review-not-back')
    expect(notBack).toHaveTextContent('1 could not be put back because it changed since')
    expect(notBack).toHaveClass('whitespace-normal')
    expect(screen.queryByTestId('grid-review-line')).toBeNull()
  })

  // A reason cut to «Cuadr…» says nothing and reads as a fault: in a folded editor too narrow
  // for it, the line goes whole out of sight, on a second line of a box one line tall, and the
  // pill and the actions keep their place.
  it('shows the reason whole or drops it out of sight, never cut', () => {
    show(aside)
    const line = screen.getByTestId('grid-review-line')
    expect(line.className).not.toMatch(/truncate/)
    expect(line.className).toMatch(/whitespace-nowrap/)
    const room = screen.getByTestId('grid-review-line-room')
    expect(room).toContainElement(line)
    expect(room.className).toMatch(/\bh-7\b/)
    expect(room.className).toMatch(/\bflex-wrap\b/)
    expect(room.className).toMatch(/\boverflow-hidden\b/)
    expect(room.className).toMatch(/\bcontent-start\b/)
  })

  // Out of sight, the reason is still the pill's: read with its figure and shown on hover.
  it('names the pill with its figure and the reason', () => {
    show({ ...aside, state: { kind: 'aside', reason: { kind: 'cueJump', ms: 60 } } })
    expect(screen.getByTestId('grid-review-pill')).toHaveAccessibleName(
      '60 ms · A cue would move 60 ms',
    )
  })

  // Over a reason that is on screen the tooltip only says it again.
  it('shows the reason on the pill only while the line is out of sight', () => {
    show(aside)
    const pill = screen.getByTestId('grid-review-pill')
    const room = screen.getByTestId('grid-review-line-room')
    Object.defineProperty(room, 'clientHeight', { configurable: true, value: 28 })
    Object.defineProperty(room, 'scrollHeight', { configurable: true, value: 28 })
    expect(hoverTooltip(pill)).toBeNull()
    Object.defineProperty(room, 'scrollHeight', { configurable: true, value: 44 })
    expect(hoverTooltip(pill)).toBe('Surco hears 126 BPM and rekordbox says 63')
  })

  it('says that Surco adjusted the grid on the pill when the date is out of sight', async () => {
    await i18n.changeLanguage('es')
    show(adjusted(3))
    const room = screen.getByTestId('grid-review-line-room')
    Object.defineProperty(room, 'clientHeight', { configurable: true, value: 28 })
    Object.defineProperty(room, 'scrollHeight', { configurable: true, value: 44 })
    expect(hoverTooltip(screen.getByTestId('grid-review-pill'))).toBe(
      'Surco cuadró esta rejilla el 15 dic · 3 tramos',
    )
  })

  // At 1080 px the words did not fit and nothing told the press had failed: the pill says it, in
  // its own mark, and they come up under it once.
  it('raises on the pill what failed when the line does not fit, and not over words in sight', () => {
    const heights = { client: 28, scroll: 44 }
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => heights.client)
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => heights.scroll)
    show(adjusted(), { notReviewed: true })
    expect(screen.getByRole('tooltip')).toHaveTextContent("Couldn't mark it as reviewed")
    expect(screen.getByTestId('grid-review-pill')).toHaveAttribute('data-warn')
    cleanup()
    heights.scroll = 28
    show(adjusted(), { notReviewed: true })
    expect(screen.queryByRole('tooltip')).toBeNull()
    vi.restoreAllMocks()
  })

  // The line is the only thing the DJ can act on for another audio, so it never drops: it goes
  // under the pill, whole.
  it('keeps the line of another audio in sight in every width', () => {
    show({ ...aside, state: { kind: 'aside', reason: { kind: 'otherAudio' } } })
    expect(screen.getByTestId('grid-review-pill').className).not.toMatch(/:hidden/)
    expect(screen.getByTestId('grid-review-line').className).not.toMatch(/:hidden/)
    expect(screen.getByTestId('grid-review-line')).toHaveTextContent(
      'Analyse it again in rekordbox',
    )
  })
})
