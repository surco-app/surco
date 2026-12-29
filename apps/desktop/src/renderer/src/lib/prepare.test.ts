import { describe, expect, it } from 'vitest'
import type { SourcePlaylistEntry } from '../../../shared/types'
import { preparedEntriesFor } from './prepare'

const row = (path: string, contentId?: string): SourcePlaylistEntry => ({
  path,
  separator: false,
  meta: {},
  ...(contentId !== undefined && { contentId }),
})

describe('preparedEntriesFor', () => {
  // The order is the set the DJ is building; the rows are the library's own, so their cues and
  // tags are the ones every other list shows.
  it('lists the tracks in the order they went in, as the library holds them', () => {
    const all = [row('/m/c.flac'), row('/m/a.flac'), row('/m/b.flac')]
    const listed = preparedEntriesFor(all, [{ path: '/m/b.flac' }, { path: '/m/a.flac' }])
    expect(listed.map((e) => e.path)).toEqual(['/m/b.flac', '/m/a.flac'])
    expect(listed[0]).toBe(all[2])
    expect(listed[1]).toBe(all[1])
  })

  it('leaves out a track the library no longer has', () => {
    const all = [row('/m/a.flac')]
    expect(preparedEntriesFor(all, [{ path: '/m/a.flac' }, { path: '/m/gone.flac' }])).toEqual(all)
  })

  it('finds a relocated track by its id', () => {
    const all = [row('/nas/a.flac', 'engine:1')]
    const listed = preparedEntriesFor(all, [{ contentId: 'engine:1', path: '/m/a.flac' }])
    expect(listed.map((e) => e.path)).toEqual(['/nas/a.flac'])
  })

  // A program's id can be a row number, which another library gives to another file.
  it('never shows a track of another library that shares the id', () => {
    const all = [row('/other/z.flac', 'engine:1')]
    expect(preparedEntriesFor(all, [{ contentId: 'engine:1', path: '/m/a.flac' }])).toEqual([])
  })

  it('lists once a track two entries lead to', () => {
    const all = [row('/nas/a.flac', 'engine:1')]
    const listed = preparedEntriesFor(all, [
      { contentId: 'engine:1', path: '/m/a.flac' },
      { path: '/nas/a.flac' },
    ])
    expect(listed).toEqual(all)
  })
})
