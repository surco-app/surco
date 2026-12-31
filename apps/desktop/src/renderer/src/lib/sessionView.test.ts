import { describe, expect, it } from 'vitest'
import { createAppStore } from './appStore'
import { parseSessionView, sessionViewOf, viewPatch } from './sessionView'
import { EMPTY_FILTER } from './triage'

describe('sessionView', () => {
  it('reads back the view it wrote, so a reopened crate shows the list as it was left', () => {
    const store = createAppStore()
    store.setState({
      search: 'dub',
      sortBy: 'bpm',
      sortDir: 'desc',
      libraryFilter: 'notInLibrary',
      formatFilter: 'FLAC',
      listenFilter: 'unplayed',
      selectionFilter: 'selected',
      starsFilter: 'stars4',
      playedPaths: new Set(['/music/a.wav']),
    })
    const view = JSON.parse(
      JSON.stringify(
        sessionViewOf(store.getState(), '/music/b.wav', { path: '/music/b.wav', time: 199.5 }, [
          '/music/a.wav',
          '/music/b.wav',
        ]),
      ),
    )
    expect(parseSessionView(view)).toEqual({
      selectedPath: '/music/b.wav',
      selectedPaths: ['/music/a.wav', '/music/b.wav'],
      playback: { path: '/music/b.wav', time: 199.5 },
      search: 'dub',
      sortBy: 'bpm',
      sortDir: 'desc',
      filters: {
        ...EMPTY_FILTER,
        library: 'notInLibrary',
        format: 'FLAC',
        listen: 'unplayed',
        selection: 'selected',
        stars: 'stars4',
      },
      played: ['/music/a.wav'],
    })
  })

  // An update installs on quit, so the next morning's launch can be a version that renamed
  // or retired a filter. A value it no longer knows would match no row and greet the user
  // with an empty list, so only that axis is let go and the rest of the view still applies.
  it('drops a filter or sort this version does not know, keeping the rest', () => {
    expect(
      parseSessionView({
        search: 'dub',
        sortBy: 'mood',
        sortDir: 'sideways',
        filters: { quality: 'retired', library: 'notInLibrary', tags: 42 },
        selectedPath: 7,
        selectedPaths: ['/music/a.wav', false],
        playback: { path: '/music/b.wav', time: -3 },
        played: ['/music/a.wav', 4, null],
      }),
    ).toEqual({
      selectedPath: null,
      selectedPaths: ['/music/a.wav'],
      playback: null,
      search: 'dub',
      sortBy: 'import',
      sortDir: 'asc',
      filters: { ...EMPTY_FILTER, library: 'notInLibrary' },
      played: ['/music/a.wav'],
    })
  })

  // Versions before «Best with A» saved two filters against deck A. They hide nothing now,
  // so a view saved with them on must open as if they were off, never with an empty list.
  it('lets go of the retired filters against A without touching the rest of the view', () => {
    const view = parseSessionView({
      sortBy: 'fit',
      filters: { keyFits: 'keyFits', bpmNear: 'bpmNear', library: 'notInLibrary' },
    })
    expect(view?.filters).toEqual({ ...EMPTY_FILTER, library: 'notInLibrary' })
    expect(view?.sortBy).toBe('import')
    expect(viewPatch(view as NonNullable<typeof view>)).not.toHaveProperty('keyFitsFilter')
    expect(viewPatch(view as NonNullable<typeof view>)).not.toHaveProperty('bpmNearFilter')
  })

  // Fit ranks against a deck and the decks open empty: a view saved on it, or on the order it
  // replaced, would reopen on an order Lista does not offer.
  it('opens a view saved on fit, or on the retired best with A, on the drop order', () => {
    expect(parseSessionView({ sortBy: 'fit', sortDir: 'asc' })?.sortBy).toBe('import')
    expect(parseSessionView({ sortBy: 'bestWithA', sortDir: 'asc' })?.sortBy).toBe('import')
  })

  it('keeps the padded bits and upsampled filters on reopen instead of letting them go as unknown', () => {
    expect(parseSessionView({ filters: { attention: 'paddedBits' } })?.filters.attention).toBe(
      'paddedBits',
    )
    expect(parseSessionView({ filters: { attention: 'upsampled' } })?.filters.attention).toBe(
      'upsampled',
    )
  })

  it('does not bring back an Auto mark filter on reopen, since the marks live in memory and the filter would open on an empty list', () => {
    for (const attention of [
      'autoMarkProposed',
      'autoMarkMarked',
      'autoMarkNone',
      'autoMarkUnanalysed',
    ])
      expect(parseSessionView({ filters: { attention } })?.filters.attention).toBeNull()
  })

  // The session keeps no notes, so it would open on an empty list.
  it('does not bring back the filter of tracks with warnings', () => {
    expect(parseSessionView({ filters: { attention: 'outcomes' } })?.filters.attention).toBeNull()
  })

  it('keeps the plays sort on reopen instead of falling back to the import order', () => {
    expect(parseSessionView({ sortBy: 'plays', sortDir: 'asc' })).toMatchObject({
      sortBy: 'plays',
      sortDir: 'asc',
    })
  })

  it('keeps the loudness sort on reopen instead of falling back to the import order', () => {
    expect(parseSessionView({ sortBy: 'loudness', sortDir: 'desc' })).toMatchObject({
      sortBy: 'loudness',
      sortDir: 'desc',
    })
  })

  // The tracks already heard come back with the list, so a crate gone through over several
  // days picks up with the same ones still to hear.
  it('brings back which tracks were heard', () => {
    const view = parseSessionView({ played: ['/music/a.wav'] })
    expect(view && viewPatch(view).playedPaths).toEqual(new Set(['/music/a.wav']))
    expect(parseSessionView({ played: 'all' })?.played).toEqual([])
  })

  it('brings the year back with the order', () => {
    const store = createAppStore()
    store.setState({ sortBy: 'plays', playsYears: [2026] })
    const written = JSON.parse(JSON.stringify(sessionViewOf(store.getState(), null, null, [])))
    const view = parseSessionView(written)
    expect(view?.playsYear).toBe(2026)
    expect(view && viewPatch(view).playsYears).toEqual([2026])
  })

  it('brings several years back', () => {
    const store = createAppStore()
    store.setState({ sortBy: 'plays', playsYears: [2025, 2023] })
    const written = JSON.parse(JSON.stringify(sessionViewOf(store.getState(), null, null, [])))
    const view = parseSessionView(written)
    expect(view && viewPatch(view).playsYears).toEqual([2025, 2023])
  })

  it('opens a view saved before the years on all time', () => {
    const view = parseSessionView({ sortBy: 'plays' })
    expect(view && viewPatch(view).playsYears).toEqual([])
  })

  it('lets go of a year that is not one', () => {
    for (const playsYear of ['2026', 20.5, null, [], [2026, '2025']])
      expect(parseSessionView({ playsYear })).not.toHaveProperty('playsYear')
  })

  it('has no view to apply from a session saved before views were', () => {
    expect(parseSessionView(undefined)).toBeNull()
    expect(parseSessionView('list')).toBeNull()
  })
})
