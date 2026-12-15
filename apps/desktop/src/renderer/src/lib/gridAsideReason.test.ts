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
})
