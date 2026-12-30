import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { silenceNotes } from './silenceNote'

const tr = ((key: string, values?: object) =>
  `${key} ${JSON.stringify(values)}`) as unknown as TFunction

// The filter says a track has silence to cut and not where: without it on the row the DJ would
// open each track to know what cutting it takes.
describe('silenceNotes', () => {
  it('gives each end its seconds and its side, the start first', () => {
    expect(silenceNotes({ start: 2.14, end: 8.4 }, tr, 'es')).toEqual([
      {
        text: '2,1\u00a0s',
        title: 'trim.row.foundStart {"start":"2,1\u00a0s"}',
        side: 'start',
        soft: true,
      },
      {
        text: '8,4\u00a0s',
        title: 'trim.row.foundEnd {"end":"8,4\u00a0s"}',
        side: 'end',
        soft: true,
      },
    ])
  })

  it('says nothing of an end with no silence, nor of a track with none', () => {
    expect(silenceNotes({ end: 3 }, tr, 'en').map((n) => n.side)).toEqual(['end'])
    expect(silenceNotes(undefined, tr, 'en')).toEqual([])
  })
})
