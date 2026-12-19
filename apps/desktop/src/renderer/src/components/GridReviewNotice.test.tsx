// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GridReviewEntry } from '../../../shared/gridReview'
import i18n from '../i18n'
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

function show(entry: GridReviewEntry, over: { busy?: boolean; notBack?: boolean } = {}) {
  const onBack = vi.fn()
  const onDone = vi.fn()
  render(
    <GridReviewNotice
      entry={entry}
      busy={over.busy ?? false}
      notBack={over.notBack ?? false}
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

  // Cuadrar tells its state by an icon alone, never by words, so the notice's line and its
  // other-audio pill are the only words for the reason, in every width.
  it('keeps the line and the pill visible in every width', () => {
    show(aside)
    expect(screen.getByTestId('grid-review-line').className).not.toMatch(/:hidden/)
    expect(screen.getByTestId('grid-review-pill').className).not.toMatch(/:hidden/)
    cleanup()
    show({ ...aside, state: { kind: 'aside', reason: { kind: 'otherAudio' } } })
    expect(screen.getByTestId('grid-review-pill').className).not.toMatch(/:hidden/)
    expect(screen.getByTestId('grid-review-line').className).not.toMatch(/:hidden/)
    expect(screen.getByTestId('grid-review-line')).toHaveTextContent(
      'Analyse it again in rekordbox',
    )
  })
})
