import { describe, expect, it } from 'vitest'
import { figureOfSort, nextFigure } from './rowFigure'

describe('figureOfSort', () => {
  // A DJ who sorts by BPM wants to read each row's BPM: the order is only useful when the
  // value it sorts on can be seen beside every title.
  it('shows the value the list is sorted on', () => {
    expect(figureOfSort('bpm')).toBe('bpm')
    expect(figureOfSort('year')).toBe('year')
    expect(figureOfSort('rating')).toBe('rating')
    expect(figureOfSort('loudness')).toBe('loudness')
    expect(figureOfSort('dateAdded')).toBe('dateAdded')
  })

  // Text sorts and the ones the row already shows elsewhere (key, format, quality) leave
  // the duration, which is what the slot always held.
  it('keeps the duration for sorts with nothing of their own to show there', () => {
    for (const sort of [
      'import',
      'name',
      'artist',
      'album',
      'genre',
      'key',
      'format',
      'quality',
    ] as const) {
      expect(figureOfSort(sort)).toBe('duration')
    }
  })
})

describe('nextFigure', () => {
  it('walks every figure and comes back to the duration', () => {
    const seen = ['duration']
    let figure = nextFigure('duration', true)
    while (figure !== 'duration') {
      seen.push(figure)
      figure = nextFigure(figure, true)
    }
    expect(seen).toEqual(['duration', 'bpm', 'year', 'rating', 'loudness', 'dateAdded'])
  })

  // Outside a playlist there is no date a track was added, so that stop would be an empty
  // slot the DJ has to click past.
  it('skips the date added where the list has none', () => {
    expect(nextFigure('loudness', false)).toBe('duration')
  })
})
