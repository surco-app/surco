import { describe, expect, it } from 'vitest'
import {
  DEFAULT_COLUMNS,
  FIT_MAX_PX,
  fitWidth,
  gridTemplate,
  MENU_GROUPS,
  SORT_OF,
  shownColumns,
  toggleColumn,
} from './playerColumns'

describe('player columns', () => {
  // The wave beside each title is how a DJ spots a track's shape at a glance, so the player
  // shows it to anyone who never touched the menu, next to the columns the list always had.
  it('draws the preview and the usual columns for a user who never picked columns', () => {
    expect(gridTemplate(shownColumns(undefined), {})).toBe(
      '2rem 1.75rem minmax(0,8rem) minmax(8rem,3fr) minmax(5rem,2fr) minmax(min(3.5rem,max(0rem,100% - 47rem)),1.25fr) 3.5rem 4.75rem 4.5rem 1.5rem 7rem',
    )
  })

  // A hand-edited settings file must not leave the row without its title or break on a stale id.
  it('drops ids it does not know and keeps title and cover a hand-edited file left out', () => {
    expect(shownColumns(['artist', 'tempoWobble', 'year'])).toEqual([
      'order',
      'cover',
      'title',
      'artist',
      'year',
    ])
  })

  // The cells are drawn in row order, so the saved order cannot decide where a column lands.
  it('returns ids in row order whatever order they were saved in', () => {
    expect(shownColumns(['dateAdded', 'key', 'artist', 'preview'])).toEqual([
      'order',
      'cover',
      'preview',
      'title',
      'artist',
      'key',
      'type',
      'dateAdded',
    ])
  })

  // Most DJs never look at plays, so the column waits in the menu, beside the other fact that
  // comes from the program's library.
  it('keeps the plays off until the DJ turns them on, right after the date added', () => {
    expect(DEFAULT_COLUMNS).not.toContain('plays')
    const menu = MENU_GROUPS.flat()
    expect(menu.indexOf('plays')).toBe(menu.indexOf('dateAdded') + 1)
    expect(toggleColumn(DEFAULT_COLUMNS, 'plays')).toContain('plays')
    expect(shownColumns(['fit', 'plays', 'dateAdded']).slice(-3)).toEqual([
      'dateAdded',
      'plays',
      'fit',
    ])
  })

  // The type icon sits beside the key today, so it follows it.
  it('shows the type icon only with the key', () => {
    expect(shownColumns(['type'])).not.toContain('type')
    expect(shownColumns(['key'])).toContain('type')
  })

  // Without a title or a cover the row stops being a track.
  it('never hides title or cover', () => {
    expect(toggleColumn(DEFAULT_COLUMNS, 'title')).toEqual(DEFAULT_COLUMNS)
    expect(toggleColumn(DEFAULT_COLUMNS, 'cover')).toEqual(DEFAULT_COLUMNS)
  })

  it('adds a hidden column and removes a shown one', () => {
    expect(toggleColumn(DEFAULT_COLUMNS, 'year')).toContain('year')
    expect(toggleColumn(DEFAULT_COLUMNS, 'genre')).not.toContain('genre')
  })

  // At 1280 px with every column on, the fixed widths alone overflowed the list and cut off the
  // right-hand columns. The optional ones give way after the text columns; the core ones never do.
  it('lets the optional figure columns give way and keeps the core ones fixed', () => {
    const all = shownColumns(MENU_GROUPS.flat())
    const tracks = gridTemplate(all, {}).split(/ (?![^(]*\))/)
    const at = (id: string): string => tracks[all.indexOf(id as never)]
    expect(at('preview')).toBe('minmax(0,8rem)')
    for (const id of ['year', 'rating', 'fileType', 'bitrate', 'sampleRate', 'dateAdded', 'plays'])
      expect(at(id)).toMatch(/^minmax\(0,[\d.]+rem\)$/)
    expect(at('time')).toBe('3.5rem')
    expect(at('fit')).toBe('7rem')
  })

  // A fitted width must not stop the column from giving way when the room runs short.
  it('gives a fitted text column its width, still free to give way', () => {
    expect(gridTemplate(['order', 'cover', 'title', 'comment', 'fit'], { comment: 210 })).toContain(
      'minmax(0,210px)',
    )
  })

  // Fitting the title must not let it shrink below its floor, or it would give way before the other columns.
  it('keeps the floor of a fitted title and artist', () => {
    const grid = gridTemplate(['order', 'cover', 'title', 'artist', 'fit'], {
      title: 300,
      artist: 200,
    })
    expect(grid).toContain('minmax(8rem,300px)')
    expect(grid).toContain('minmax(5rem,200px)')
  })

  // At two letters a genre says nothing, so the preview makes room for it, down to half
  // of its own width: a wave gone from the row would be a worse loss than the genre.
  it('keeps a genre readable out of the room of the preview', () => {
    expect(gridTemplate(['order', 'cover', 'preview', 'title', 'genre', 'time'], {})).toContain(
      'minmax(min(3.5rem,max(0rem,100% - 21.75rem)),1.25fr)',
    )
  })

  // Taken from the stars it cut the fifth one, and a track rated five read as four.
  it('leaves the figure columns whole before the genre takes any room', () => {
    expect(gridTemplate(['order', 'cover', 'title', 'genre', 'rating'], {})).toContain(
      'minmax(min(3.5rem,max(0rem,100% - 18.25rem)),1.25fr)',
    )
  })

  it('holds a genre fitted narrower than that to the width the DJ gave it', () => {
    expect(gridTemplate(['order', 'cover', 'title', 'genre'], { genre: 40 })).toContain(
      'minmax(min(40px,3.5rem,max(0rem,100% - 13.25rem)),40px)',
    )
  })

  // Hiding the key hides the type icon that rides with it.
  it('removes the type icon when the key is toggled off', () => {
    expect(toggleColumn(DEFAULT_COLUMNS, 'key')).not.toContain('type')
  })

  // One very long comment must not take the whole list.
  it('caps a fitted column so one long comment cannot take the list', () => {
    expect(fitWidth(['x'.repeat(400)], (s) => s.length * 7, 40)).toBe(FIT_MAX_PX)
  })

  // A library playlist can hold hundreds of thousands of rows; spreading them into Math.max
  // overflows the call stack, and the double-click would fit nothing.
  it('fits a column of a playlist far longer than the call stack takes as arguments', () => {
    const texts = Array.from({ length: 200_000 }, (_, i) => (i === 199_999 ? 'abcd' : 'a'))
    expect(fitWidth(texts, (s) => s.length * 10, 20)).toBe(48)
  })

  it('keeps the header label readable and adds breathing room to the longest text', () => {
    expect(fitWidth(['ab'], (s) => s.length * 10, 60)).toBe(60)
    expect(fitWidth(['ab', 'abcd'], (s) => s.length * 10, 20)).toBe(48)
  })

  it('sorts by the columns the list can already rank and not by the rest', () => {
    expect(SORT_OF.time).toBe('duration')
    expect(SORT_OF.order).toBe('import')
    expect(SORT_OF.comment).toBeUndefined()
  })
})
