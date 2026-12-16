import { describe, expect, it } from 'vitest'
import i18n from '../i18n'
import { gridAsideReason } from './gridAsideReason'

describe('gridAsideReason', () => {
  // The DJ reads this line to know why Surco left the track: it has to name the lock and
  // the program it was put in, or the track looks like one Surco could not measure.
  it('names the program the grid is locked in', () => {
    const tr = i18n.getFixedT('en')
    expect(gridAsideReason(tr, 'en', '201', { kind: 'locked' })).toBe('Locked in rekordbox')
  })

  // Told like its neighbours, as what the adjustment would do, so the DJ opens the track
  // knowing Auto will offer a grid in stretches.
  it('says the adjustment would split the grid into stretches', () => {
    expect(gridAsideReason(i18n.getFixedT('en'), 'en', '201', { kind: 'split' })).toBe(
      'The adjustment splits it into stretches',
    )
  })

  // The only thing that mends it is the program analysing the file again: the line names the
  // program and asks for that, and not for a look at the grid.
  it('says which program analysed another audio and that the track wants analysing there again', () => {
    expect(gridAsideReason(i18n.getFixedT('en'), 'en', '201', { kind: 'otherAudio' })).toBe(
      'rekordbox analysed other audio. Analyse it again there.',
    )
  })
})
