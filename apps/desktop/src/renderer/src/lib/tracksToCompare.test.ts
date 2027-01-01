import { expect, it } from 'vitest'
import type { TrackItem } from '../types'
import { tracksToCompare } from './tracksToCompare'

const track = (id: string, title = ''): TrackItem =>
  ({
    id,
    inputPath: `/m/${id}.aiff`,
    fileName: `${id}.aiff`,
    meta: { title, artist: title && 'DJ' },
  }) as TrackItem

// The selected track is most likely the record on the deck, and the editor holds its own copy of it.
it('offers the selected track first, and once', () => {
  const offered = tracksToCompare(track('b', 'Two'), [
    track('a', 'One'),
    track('b', 'Two'),
    track('c'),
  ])
  expect(offered).toEqual([
    { path: '/m/b.aiff', name: 'DJ - Two' },
    { path: '/m/a.aiff', name: 'DJ - One' },
    { path: '/m/c.aiff', name: 'c.aiff' },
  ])
})
