import { describe, expect, it } from 'vitest'
import type { LostTrack } from '../../../shared/lostFiles'
import type { SourcePlaylistEntry } from '../../../shared/types'
import { linksOfLost, lostInView } from './lostFilesView'

const lost = (id: string, path: string): LostTrack => ({
  contentId: id,
  title: `Title ${id}`,
  artist: 'Marea',
  path,
})
const entry = (path: string | null, linkId: string): SourcePlaylistEntry => ({
  path,
  separator: false,
  meta: {},
  linkId,
})

describe('the lost tracks on screen', () => {
  const tracks = [lost('1', '/m/Café.mp3'), lost('2', '/m/two.mp3')]

  it('keeps to the open playlist, whichever way each side spells the file', () => {
    const entries = [entry('/m/Café.mp3', 'a'), entry(null, 'b')]
    expect(lostInView(tracks, entries, '').map((t) => t.contentId)).toEqual(['1'])
    expect(lostInView(tracks, null, '')).toHaveLength(2)
  })

  it('follows the search box, over the name and the place', () => {
    expect(lostInView(tracks, null, 'marea TWO').map((t) => t.contentId)).toEqual(['2'])
    // As the box finds the rows of the list, with or without its accent.
    expect(lostInView(tracks, null, 'cafe').map((t) => t.contentId)).toEqual(['1'])
    expect(lostInView(tracks, null, 'CAFÉ').map((t) => t.contentId)).toEqual(['1'])
  })

  it('takes out of a playlist every row that holds the track', () => {
    const entries = [entry('/m/two.mp3', 'a'), entry('/m/x.mp3', 'b'), entry('/m/two.mp3', 'c')]
    expect(linksOfLost([tracks[1]], entries)).toEqual(['a', 'c'])
  })
})
