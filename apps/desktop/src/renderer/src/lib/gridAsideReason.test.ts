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

  // How Surco lays the grid is not the DJ's to read: a fit that would split it asks them for
  // the same thing as any other the batch leaves to the editor.
  it('asks for the editor when the adjustment would split the grid', () => {
    expect(gridAsideReason(i18n.getFixedT('en'), 'en', '201', { kind: 'split' })).toBe(
      'Align it in the editor',
    )
  })

  // The only thing that mends it is the program analysing the file again. The pill beside it
  // already says other audio, so the line only asks for that, in the program it names.
  it('asks for the track to be analysed again in the program, the pill naming the reason', () => {
    expect(gridAsideReason(i18n.getFixedT('en'), 'en', '201', { kind: 'otherAudio' })).toBe(
      'Analyse it again in rekordbox',
    )
  })

  // A few frames off, the DJ can relocate it or review it as it is: no new analysis is asked.
  it('says the program analysed other audio when the analysis sits a few frames off the file', () => {
    expect(gridAsideReason(i18n.getFixedT('en'), 'en', '201', { kind: 'shiftedAudio' })).toBe(
      'rekordbox analysed other audio',
    )
  })
})
