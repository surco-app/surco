import { expect, it } from 'vitest'
import type { TrackItem } from '../types'
import { libraryToCompare, tracksToCompare } from './tracksToCompare'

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

// Vicent typed the name of a track of his and was offered nothing: only the list on screen was looked in.
it('offers the tracks of the programs, by artist and title, and not the ones with no file', () => {
  const offered = libraryToCompare([
    [
      { contentId: '1', path: '/m/so.aiff', title: 'So Right', artist: '2 Black 4 U' },
      { contentId: '2', path: null, title: 'Streamed', artist: 'X' },
      { contentId: '3', path: '/m/raw.wav', title: '', artist: '' },
    ],
    [{ contentId: '/m/so.aiff', path: '/m/so.aiff', title: 'So Right', artist: '2 Black 4 U' }],
  ])
  expect(offered).toEqual([
    { path: '/m/so.aiff', name: '2 Black 4 U - So Right' },
    { path: '/m/raw.wav', name: 'raw.wav' },
  ])
})

// Two programs write the same accented name each its own way, and the few places of the menu went to one track.
it('takes a file written in two ways by two programs for one', () => {
  const nfc = '/m/Canci\u00f3n.aiff'
  const offered = libraryToCompare([
    [{ contentId: '1', path: nfc, title: 'Canción', artist: 'DJ' }],
    [{ contentId: '2', path: nfc.normalize('NFD').toUpperCase(), title: 'Canción', artist: 'DJ' }],
  ])
  expect(offered).toEqual([{ path: nfc, name: 'DJ - Canción' }])
})
