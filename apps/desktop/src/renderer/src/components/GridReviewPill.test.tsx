// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { GridAside, GridReviewEntry } from '../../../shared/gridReview'
import '../i18n'
import { GridReviewPill } from './GridReviewPill'

afterEach(cleanup)

const GRID = { bpm: 120, anchorMs: 0 }

const adjusted: GridReviewEntry['state'] = {
  kind: 'adjusted',
  beforeMs: 38,
  afterMs: 3,
  zones: 1,
  was: { grid: GRID, cues: [], flowId: '' },
  left: { grid: GRID, cues: [] },
}

const aside = (reason: GridAside): GridReviewEntry['state'] => ({ kind: 'aside', reason })

describe('GridReviewPill', () => {
  // The two figures are what Surco measured before and after its own save: they are what
  // lets the DJ trust, or doubt, a grid they did not see change.
  it('shows how far off the grid was and how far off Surco left it', () => {
    render(<GridReviewPill state={adjusted} />)
    const pill = screen.getByTestId('grid-review-pill')
    expect(pill).toHaveTextContent('38 → 3 ms')
    expect(pill).toHaveAttribute('data-state', 'adjusted')
  })

  // «→ 3 ms» would read as a figure gone missing: with one figure the pill says that one.
  it('shows only the figure Surco has when the grid before was not measured', () => {
    render(<GridReviewPill state={{ ...adjusted, beforeMs: null }} />)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent(/^3 ms$/)
  })

  it('shows the mark alone when neither figure was measured', () => {
    render(<GridReviewPill state={{ ...adjusted, beforeMs: null, afterMs: null }} />)
    const pill = screen.getByTestId('grid-review-pill')
    expect(pill).toHaveAttribute('data-state', 'adjusted')
    expect(pill).toHaveTextContent('')
  })

  it('shows the mark alone for a grid no better whose figure was not measured', () => {
    render(<GridReviewPill state={aside({ kind: 'noBetter', beforeMs: null, afterMs: null })} />)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('')
  })

  it('shows how far off a grid still is when the adjustment did not improve it', () => {
    render(<GridReviewPill state={aside({ kind: 'noBetter', beforeMs: 31, afterMs: 29 })} />)
    const pill = screen.getByTestId('grid-review-pill')
    expect(pill).toHaveTextContent('31 ms')
    expect(pill).toHaveAttribute('data-state', 'aside')
  })

  it('shows how far off the batch read a grid it left for the editor', () => {
    render(<GridReviewPill state={aside({ kind: 'editor', beforeMs: 59.7 })} />)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('60 ms')
    cleanup()
    render(<GridReviewPill state={aside({ kind: 'editor', beforeMs: null })} />)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('')
  })

  it('shows how far a cue would have jumped, whichever way', () => {
    render(<GridReviewPill state={aside({ kind: 'cueJump', ms: -41.6 })} />)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent(/^42 ms$/)
  })

  it('names the tempo when the two tempos are what disagree', () => {
    render(<GridReviewPill state={aside({ kind: 'tempo', heardBpm: 126, programBpm: 63 })} />)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('tempo')
  })

  // Measured, as the tempo is: the analysis and the file are of two lengths. Told as a tempo
  // it would send the DJ to fix a grid that is not of this audio at all.
  it('names the other audio when the program analysed another one', () => {
    render(<GridReviewPill state={aside({ kind: 'otherAudio' })} />)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent(/^other audio$/)
  })

  it('names the other audio when the analysis sits a few frames off the file', () => {
    render(<GridReviewPill state={aside({ kind: 'shiftedAudio' })} />)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent(/^other audio$/)
  })

  // A grid Surco could not judge, or a save the program did not take, has no figure and is
  // not about the tempo: saying either would be a claim nobody measured.
  it.each<GridAside>([{ kind: 'gate', key: 'editor.cues.gridProvisional' }, { kind: 'unsaved' }])(
    'shows only the amber mark for a grid set aside with nothing measured ($kind)',
    (reason) => {
      render(<GridReviewPill state={aside(reason)} />)
      const pill = screen.getByTestId('grid-review-pill')
      expect(pill).toHaveAttribute('data-state', 'aside')
      expect(pill).toHaveTextContent('')
    },
  )
})
