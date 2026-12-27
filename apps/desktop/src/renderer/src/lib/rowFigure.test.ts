import { describe, expect, it } from 'vitest'
import { figureOfSort, nextFigure, rowFigureOf } from './rowFigure'

const ALL = { addedDates: true, plays: true }

describe('figureOfSort', () => {
  // A DJ who sorts by BPM wants to read each row's BPM: the order is only useful when the
  // value it sorts on can be seen beside every title.
  it('shows the value the list is sorted on', () => {
    expect(figureOfSort('bpm', ALL)).toBe('bpm')
    expect(figureOfSort('year', ALL)).toBe('year')
    expect(figureOfSort('rating', ALL)).toBe('rating')
    expect(figureOfSort('loudness', ALL)).toBe('loudness')
    expect(figureOfSort('dateAdded', ALL)).toBe('dateAdded')
    expect(figureOfSort('plays', ALL)).toBe('plays')
  })

  // Andrea sorted by genre and could not see where one genre ends and the next begins: these are
  // the sorts whose value the row says nowhere else.
  it('shows the genre, the album and the track number when sorted on them', () => {
    expect(figureOfSort('genre', ALL)).toBe('genre')
    expect(figureOfSort('album', ALL)).toBe('album')
    expect(figureOfSort('trackNumber', ALL)).toBe('trackNumber')
  })

  // The sorts the row already shows elsewhere (title, artist, key, format, quality) leave
  // the duration, which is what the slot always held.
  it('keeps the duration for sorts with nothing of their own to show there', () => {
    for (const sort of ['import', 'name', 'artist', 'key', 'format', 'quality'] as const) {
      expect(figureOfSort(sort, ALL)).toBe('duration')
    }
  })

  // A list left sorted by date added after leaving the playlist has no dates to show: an
  // empty slot on every row would hide the duration for nothing.
  it('keeps the duration when sorted by date added in a list without dates', () => {
    expect(figureOfSort('dateAdded', { addedDates: false, plays: true })).toBe('duration')
  })

  it('keeps the duration when sorted by plays in a list nobody has played', () => {
    expect(figureOfSort('plays', { addedDates: true, plays: false })).toBe('duration')
  })
})

describe('rowFigureOf', () => {
  it('keeps the figure the DJ clicked to over the one the sort brings', () => {
    expect(rowFigureOf('year', 'bpm', ALL)).toBe('year')
    expect(rowFigureOf('plays', 'bpm', ALL)).toBe('plays')
    expect(rowFigureOf(undefined, 'bpm', ALL)).toBe('bpm')
  })

  // The click was made on another playlist: holding to it here would leave a dash on every row.
  it('goes back to the value of the sort where the playlist has none for the clicked figure', () => {
    expect(rowFigureOf('plays', 'bpm', { addedDates: true, plays: false })).toBe('bpm')
    expect(rowFigureOf('dateAdded', 'bpm', { addedDates: false, plays: true })).toBe('bpm')
  })
})

describe('nextFigure', () => {
  it('walks every figure and comes back to the duration', () => {
    const seen = ['duration']
    let figure = nextFigure('duration', ALL)
    while (figure !== 'duration') {
      seen.push(figure)
      figure = nextFigure(figure, ALL)
    }
    expect(seen).toEqual([
      'duration',
      'bpm',
      'year',
      'rating',
      'genre',
      'album',
      'trackNumber',
      'loudness',
      'dateAdded',
      'plays',
    ])
  })

  // Outside a playlist there is no date a track was added, so that stop would be an empty
  // slot the DJ has to click past.
  it('skips the date added where the list has none', () => {
    expect(nextFigure('loudness', { addedDates: false, plays: false })).toBe('duration')
    expect(nextFigure('loudness', { addedDates: false, plays: true })).toBe('plays')
  })

  // With no track played, that stop would be a dash on every row.
  it('skips the plays where no track has any', () => {
    expect(nextFigure('dateAdded', { addedDates: true, plays: false })).toBe('duration')
  })
})
