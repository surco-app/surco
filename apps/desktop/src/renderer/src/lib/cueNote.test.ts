import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { cueNotes } from './cueNote'

const tr = ((key: string, values?: object) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as unknown as TFunction
const notes = (
  ...args: Parameters<typeof cueNotes> extends [infer P, infer S, ...unknown[]] ? [P, S?] : never
) => cueNotes(args[0], args[1], 10, tr, 'en')

// With four reasons behind one filter, a row that does not say why it is there cannot be acted
// on: the DJ would open each track to find out.
describe('cueNotes', () => {
  it('says nothing of a track whose cues are in place', () => {
    expect(notes({ gridDriftMs: 4 })).toEqual([])
    expect(notes(undefined)).toEqual([])
  })

  it('names the silence with how long before the music the cue sits', () => {
    expect(notes({}, 1500)).toEqual([
      { text: 'trackList.cueSilenceShort', title: 'trackList.cueSilence {"seconds":"1.5"}' },
    ])
  })

  it('gives the distance of a cue off the beat past the tolerance', () => {
    expect(notes({ gridDriftMs: 37.1 })).toEqual([
      { text: '37 ms', title: 'trackList.cueOffBeat {"ms":37}' },
    ])
  })

  it('tells quieter of cues off the 1 of the bar, and that the grid may be the one shifted when all are', () => {
    expect(notes({ cueOffBar: 'some' })).toEqual([
      { text: 'trackList.cueOffBarShort', title: 'trackList.cueOffBarSome', soft: true },
    ])
    expect(notes({ cueOffBar: 'all' })[0].title).toBe('trackList.cueOffBarAll')
  })

  it('gives every reason a track has, what is heard at the decks first', () => {
    expect(notes({ gridDriftMs: 50, cueOffBar: 'some' }, 900).map((n) => n.text)).toEqual([
      'trackList.cueSilenceShort',
      '50 ms',
      'trackList.cueOffBarShort',
    ])
  })
})
