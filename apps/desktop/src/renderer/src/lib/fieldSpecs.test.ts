import { describe, expect, it, vi } from 'vitest'
import type { BpmResult, KeyResult, MetaTextKey, TrackMetadata } from '../../../shared/types'
import type { TrackItem } from '../types'
import { BULK_FIELDS, GENRE_TAGS, GROUPING_TAGS } from './bulkEdit'
import { type BuildFieldSpecsParams, buildFieldSpecs } from './fieldSpecs'
import { FIELD_DEFS } from './fields'

// Mirrors the maps Editor.tsx builds with useMemo: one onChange per possible key,
// closing over the given setField/onChangeAllMeta so a test can still assert what
// each field's onChange was called with.
function singleOnChangeFrom(
  setField: (key: MetaTextKey, value: string) => void,
): Map<MetaTextKey, (v: string) => void> {
  return new Map(FIELD_DEFS.map((def) => [def.key, (v: string) => setField(def.key, v)]))
}
function bulkOnChangeFrom(
  onChangeAllMeta: (patch: Partial<TrackMetadata>) => void,
): Map<MetaTextKey, (v: string) => void> {
  return new Map(BULK_FIELDS.map((key) => [key, (v: string) => onChangeAllMeta({ [key]: v })]))
}

function track(id: string, meta: Partial<TrackMetadata> = {}): TrackItem {
  return {
    id,
    inputPath: `/music/${id}.wav`,
    fileName: `${id}.wav`,
    query: '',
    status: 'idle',
    listLabel: id,
    meta: {
      title: '',
      artist: '',
      album: '',
      albumArtist: '',
      year: '',
      genre: '',
      grouping: '',
      comment: '',
      trackNumber: '',
      discNumber: '',
      bpm: '',
      key: '',
      publisher: '',
      catalogNumber: '',
      remixArtist: '',
      ...meta,
    } as TrackMetadata,
  }
}

// The translator only ever receives a key here, so echoing it keeps assertions legible.
const tr = (key: string): string => key

function params(over: Partial<BuildFieldSpecsParams> = {}): BuildFieldSpecsParams {
  return {
    isMulti: false,
    selectedTracks: undefined,
    visibleFields: ['title', 'genre', 'grouping', 'bpm', 'key'],
    requiredFields: [],
    item: track('a', { title: 'Song', genre: 'Techno' }),
    genreChips: ['Techno', 'House'],
    groupingPresets: ['Bases', 'Vocals'],
    genreTags: GENRE_TAGS,
    groupingTags: GROUPING_TAGS,
    detectedBpm: undefined,
    detectedKey: undefined,
    keyNotation: 'camelot',
    insertSources: [{ key: 'artist', label: 'Artist', value: 'X' }],
    albumCleanResult: undefined,
    titleFormatResult: undefined,
    tr,
    singleOnChange: singleOnChangeFrom(vi.fn()),
    bulkOnChange: bulkOnChangeFrom(vi.fn()),
    bulkOnRevert: new Map(),
    customFields: [],
    customValues: {},
    customOnChange: new Map(),
    customBulkOnChange: new Map(),
    fullReleaseDate: false,
    ...over,
  }
}

describe('buildFieldSpecs onChange identity', () => {
  // Field.tsx is memoized on its onChange prop: a fresh function per rebuild
  // defeats that memo and re-renders every field on every keystroke, even the
  // ones whose value didn't change. buildFieldSpecs must read each field's
  // onChange out of the pre-built map (Editor.tsx's singleOnChange/bulkOnChange)
  // rather than closing over the key inline, so calling it twice with the SAME
  // map — as two rebuilds triggered by unrelated item.meta changes would — hands
  // back the same function reference for a field whose key didn't move.
  it('returns the same onChange reference across two calls given the same map', () => {
    const shared = singleOnChangeFrom(vi.fn())
    const first = buildFieldSpecs(
      params({ visibleFields: ['title', 'artist'], singleOnChange: shared }),
    )
    const second = buildFieldSpecs(
      params({ visibleFields: ['title', 'artist'], singleOnChange: shared }),
    )
    expect(first.find((s) => s.key === 'title')?.onChange).toBe(
      second.find((s) => s.key === 'title')?.onChange,
    )
    expect(first.find((s) => s.key === 'artist')?.onChange).toBe(
      second.find((s) => s.key === 'artist')?.onChange,
    )
  })

  it('does the same for bulk mode against bulkOnChange', () => {
    const shared = bulkOnChangeFrom(vi.fn())
    const tracks = [track('a', { genre: 'Techno' }), track('b', { genre: 'Techno' })]
    const first = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: tracks,
        visibleFields: ['genre'],
        bulkOnChange: shared,
      }),
    )
    const second = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: tracks,
        visibleFields: ['genre'],
        bulkOnChange: shared,
      }),
    )
    expect(first.find((s) => s.key === 'genre')?.onChange).toBe(
      second.find((s) => s.key === 'genre')?.onChange,
    )
  })
})

describe('buildFieldSpecs (single mode)', () => {
  it('reads each visible field off the open track and writes edits through setField', () => {
    const setField = vi.fn()
    const specs = buildFieldSpecs(
      params({ visibleFields: ['title'], singleOnChange: singleOnChangeFrom(setField) }),
    )
    expect(specs).toHaveLength(1)
    expect(specs[0]).toMatchObject({ key: 'title', value: 'Song', label: 'fields.title' })
    specs[0].onChange('New')
    expect(setField).toHaveBeenCalledWith('title', 'New')
  })

  // With its Auto on, Quality shows what the next save writes, the analysis' word, and
  // typing over it would be lost to that same save. Off, it is a plain field like any other.
  it('shows Quality as the analysis fills it, read-only, while its Auto is on', () => {
    const item = track('a', { title: 'Song', quality: 'Doubtful' })
    const auto = buildFieldSpecs(
      params({ visibleFields: ['quality'], item, analyzedQuality: 'Good' }),
    )[0]
    expect(auto).toMatchObject({ value: 'Good', readOnly: true })
    const off = buildFieldSpecs(params({ visibleFields: ['quality'], item }))[0]
    expect(off).toMatchObject({ value: 'Doubtful' })
    expect(off.readOnly).toBeFalsy()
  })

  it('flags a required field that is empty as invalid', () => {
    const specs = buildFieldSpecs(
      params({
        visibleFields: ['title', 'artist'],
        requiredFields: ['artist'],
        item: track('a', { title: 'Song', artist: '' }),
      }),
    )
    expect(specs.find((s) => s.key === 'title')?.invalid).toBe(false)
    expect(specs.find((s) => s.key === 'artist')?.invalid).toBe(true)
  })

  // Only a release brings suggestions after the track is on screen; the grouping's own are the
  // user's list, there from the start or never.
  it('keeps a line for the genres still to come, and none for a field that will bring no more', () => {
    const specs = buildFieldSpecs(params({ genreChips: [] }))
    expect(specs.find((s) => s.key === 'genre')?.reserveSuggestions).toBe(true)
    expect(specs.find((s) => s.key === 'grouping')?.reserveSuggestions).toBe(false)
  })

  it('offers genre and grouping chips, and the detected bpm/key as suggestions', () => {
    const detectedBpm = { bpm: 127.6 } as BpmResult
    const detectedKey = { camelot: '8A', name: 'A minor' } as KeyResult
    const specs = buildFieldSpecs(params({ detectedBpm, detectedKey }))
    expect(specs.find((s) => s.key === 'genre')?.suggestions).toEqual(['Techno', 'House'])
    expect(specs.find((s) => s.key === 'grouping')?.suggestions).toEqual(['Bases', 'Vocals'])
    // The tag layer stores whole bpm, so the chip rounds.
    expect(specs.find((s) => s.key === 'bpm')?.suggestions).toEqual(['128'])
    expect(specs.find((s) => s.key === 'key')?.suggestions).toEqual(['8A'])
  })

  it('lets genre and grouping chips add tags, each with its own separator', () => {
    const specs = buildFieldSpecs(params())
    expect(specs.find((s) => s.key === 'genre')?.tagList).toBe(GENRE_TAGS)
    expect(specs.find((s) => s.key === 'grouping')?.tagList).toBe(GROUPING_TAGS)
    expect(specs.find((s) => s.key === 'bpm')?.tagList).toBeUndefined()
  })

  // A field the user added in Settings → Fields sits in the form where they put it, under
  // the name they gave it, holding what the file carries, and an edit reaches it by key.
  it('builds a custom field from its settings entry, value and writer', () => {
    const write = vi.fn()
    const specs = buildFieldSpecs(
      params({
        visibleFields: ['title', 'vinylCondition'],
        requiredFields: ['vinylCondition'],
        customFields: [{ key: 'vinylCondition', label: 'Estado del vinilo' }],
        customValues: { vinylCondition: '' },
        customOnChange: new Map([['vinylCondition', write]]),
      }),
    )
    expect(specs.map((s) => s.key)).toEqual(['title', 'vinylCondition'])
    const custom = specs[1]
    expect(custom).toMatchObject({ label: 'Estado del vinilo', value: '', invalid: true })
    custom.onChange('VG+')
    expect(write).toHaveBeenCalledWith('VG+')
  })

  it('offers the musical key name when that notation is selected', () => {
    const detectedKey = { camelot: '8A', name: 'A minor' } as KeyResult
    const specs = buildFieldSpecs(params({ detectedKey, keyNotation: 'musical' }))
    expect(specs.find((s) => s.key === 'key')?.suggestions).toEqual(['A minor'])
  })

  it('hands the title-format proposal to the title spec only', () => {
    // The ⋯ menu offers "apply the title format" as a whole-value rewrite, exactly
    // like the case transforms; only the title composes itself from the pattern.
    const specs = buildFieldSpecs(
      params({ visibleFields: ['title', 'artist'], titleFormatResult: '(A2) Song' }),
    )
    expect(specs.find((s) => s.key === 'title')?.formatResult).toBe('(A2) Song')
    expect(specs.find((s) => s.key === 'artist')?.formatResult).toBeUndefined()
  })

  it('hands the title-format button to the title spec only', () => {
    // The one-click format button lives in the title box; no other field rebuilds itself from the pattern.
    const titleFormatAction = { onApply: vi.fn(), disabled: false }
    const specs = buildFieldSpecs(params({ visibleFields: ['title', 'artist'], titleFormatAction }))
    expect(specs.find((s) => s.key === 'title')?.formatAction).toBe(titleFormatAction)
    expect(specs.find((s) => s.key === 'artist')?.formatAction).toBeUndefined()
  })

  // A box as wide as the title told the user nothing about what fits in it and cost a whole
  // row per four-digit year. The width comes from what the tag can hold, never from the
  // value, so an empty field is as wide as a filled one and nothing jumps while typing.
  // Free text with no reliable limit (catalog numbers, countries, media types) stays long.
  it('sizes the fields with a bounded value by what their tag holds', () => {
    const specs = buildFieldSpecs(
      params({
        visibleFields: [
          'title',
          'year',
          'bpm',
          'key',
          'trackNumber',
          'isrc',
          'catalogNumber',
          'country',
        ],
      }),
    )
    const width = (key: string) => specs.find((s) => s.key === key)?.width
    expect(width('year')).toBe('short')
    expect(width('bpm')).toBe('short')
    expect(width('key')).toBe('word')
    expect(width('trackNumber')).toBe('short')
    expect(width('isrc')).toBe('medium')
    expect(width('title')).toBeUndefined()
    expect(width('catalogNumber')).toBeUndefined()
    expect(width('country')).toBeUndefined()
  })

  // "2020-12-01" does not fit the box sized for "2020"; with the full release date on, the
  // year field takes the width of the other bounded ten-character values.
  it('widens the year field to fit a full release date', () => {
    const single = buildFieldSpecs(params({ visibleFields: ['year'], fullReleaseDate: true }))
    const bulk = buildFieldSpecs(
      params({
        visibleFields: ['year'],
        fullReleaseDate: true,
        isMulti: true,
        selectedTracks: [track('a', {}), track('b', {})],
      }),
    )
    expect([single[0]?.width, bulk[0]?.width]).toEqual(['medium', 'medium'])
  })

  it('exposes insert sources on the free-text fields only, never on structured or chip-driven ones', () => {
    // The { } menu composes one field out of others and fixes text case — that
    // only makes sense where the value IS free text (title, artist, comment,
    // publisher…). Structured single values (year, BPM, key, track numbers,
    // ISRC…) would happily swallow a pasted title, genre/grouping are picked
    // from their suggestion chips, and compilation is a checkbox flag.
    const specs = buildFieldSpecs(
      params({
        visibleFields: [
          'title',
          'publisher',
          'mixName',
          'year',
          'bpm',
          'key',
          'trackNumber',
          'genre',
          'grouping',
          'compilation',
        ],
      }),
    )
    for (const key of ['title', 'publisher', 'mixName']) {
      expect(specs.find((s) => s.key === key)?.insertSources, key).toHaveLength(1)
    }
    for (const key of ['year', 'bpm', 'key', 'trackNumber', 'genre', 'grouping', 'compilation']) {
      expect(specs.find((s) => s.key === key)?.insertSources, key).toBeUndefined()
    }
  })
})

describe('buildFieldSpecs (bulk mode)', () => {
  // "Multiple values" said the tracks disagree but not on what, so checking an artist
  // across a selection meant clicking through every row. The field now carries the values
  // it holds, most common first, for the form to offer as picks.
  it('lists the values a mixed field holds, most common first, and counts them', () => {
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [
          track('a', { artist: 'Aaron Sevilla' }),
          track('b', { artist: 'Oliver Gil' }),
          track('c', { artist: 'Oliver Gil' }),
          track('d', { artist: '' }),
        ],
        visibleFields: ['artist'],
      }),
    )
    const artist = specs.find((s) => s.key === 'artist')
    expect(artist?.mixedValues).toEqual([
      { value: 'Oliver Gil', count: 2 },
      { value: 'Aaron Sevilla', count: 1 },
    ])
    expect(artist?.placeholder).toBe('Oliver Gil · Aaron Sevilla · editor.emptyValue')
  })

  // WHY: a read-only field with nothing in any track drew an invisible box, so the row looked
  // broken and the number button beside it seemed to float. The marker says "nothing here".
  it('shows the empty marker in a per-track field that is empty on every selected track', () => {
    const spec = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a', {}), track('b', {})],
        visibleFields: ['trackNumber'],
      }),
    ).find((s) => s.key === 'trackNumber')
    expect(spec?.placeholder).toBe('editor.emptyValue')
  })

  // A count tells the user nothing about what is there; two or three names fit and say it.
  it('lists up to three differing values in the placeholder, most common first', () => {
    const build = (artists: string[]) =>
      buildFieldSpecs(
        params({
          isMulti: true,
          selectedTracks: artists.map((artist, i) => track(`t${i}`, { artist })),
          visibleFields: ['artist'],
        }),
      ).find((s) => s.key === 'artist')
    expect(build(['A', 'B', 'B'])?.placeholder).toBe('B · A')
    expect(build(['A', 'B', 'C'])?.placeholder).toBe('A · B · C')
    expect(build(['A', 'B', 'C', 'D'])?.placeholder).toBe('editor.valuesCount')
  })

  // "A" alone would read as a value every track shares, when some have nothing there.
  it('lists a track with nothing as a value of its own and counts it towards the limit', () => {
    const build = (artists: string[]) =>
      buildFieldSpecs(
        params({
          isMulti: true,
          selectedTracks: artists.map((artist, i) => track(`t${i}`, { artist })),
          visibleFields: ['artist'],
        }),
      ).find((s) => s.key === 'artist')
    expect(build(['A', '', 'A'])).toMatchObject({
      placeholder: 'A · editor.emptyValue',
      placeholderTooltip: true,
    })
    expect(build(['A', 'B', 'C', ''])).toMatchObject({
      placeholder: 'editor.valuesCount',
      placeholderTooltip: false,
    })
  })

  // A box sized for "2001" cut even "3 values" to "3 …" and two years to "2…". There the box
  // shows the mixed mark and the count rides in the tooltip; a bare number would read as the
  // value itself. In a full-width box the count reads whole and a tooltip would repeat it.
  it('marks a fixed-width box as mixed and keeps the count in its tooltip', () => {
    const tracks = [
      track('a', { year: '2001', trackNumber: '1', artist: 'A' }),
      track('b', { year: '2002', trackNumber: '2', artist: 'B' }),
      track('c', { artist: 'C' }),
      track('d', { year: '2002', trackNumber: '2', artist: 'D' }),
      track('e', { year: '2003', trackNumber: '3', artist: 'E' }),
    ]
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: tracks,
        visibleFields: ['year', 'trackNumber', 'artist'],
      }),
    )
    const tooltipOf = (key: string) => {
      const spec = specs.find((s) => s.key === key)
      return {
        placeholder: spec?.placeholder,
        placeholderHint: spec?.placeholderHint,
        placeholderTooltip: spec?.placeholderTooltip,
      }
    }
    expect(tooltipOf('year')).toEqual({
      placeholder: '≠',
      placeholderHint: 'editor.valuesCount',
      placeholderTooltip: true,
    })
    expect(tooltipOf('trackNumber')).toEqual({
      placeholder: '≠',
      placeholderHint: 'editor.valuesCount',
      placeholderTooltip: true,
    })
    expect(tooltipOf('artist')).toEqual({
      placeholder: 'editor.valuesCount',
      placeholderHint: undefined,
      placeholderTooltip: false,
    })
  })

  it('offers no values when the selection agrees', () => {
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a', { artist: 'X' }), track('b', { artist: 'X' })],
        visibleFields: ['artist'],
      }),
    )
    expect(specs.find((s) => s.key === 'artist')?.mixedValues).toBeUndefined()
  })

  it('reads the selection common value and writes through onChangeAllMeta', () => {
    const onChangeAllMeta = vi.fn()
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a', { genre: 'Techno' }), track('b', { genre: 'Techno' })],
        visibleFields: ['genre'],
        bulkOnChange: bulkOnChangeFrom(onChangeAllMeta),
      }),
    )
    const genre = specs.find((s) => s.key === 'genre')
    expect(genre?.value).toBe('Techno')
    genre?.onChange('House')
    expect(onChangeAllMeta).toHaveBeenCalledWith({ genre: 'House' })
  })

  it('shows how many values the selection holds when it disagrees', () => {
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a', { genre: 'Techno' }), track('b', { genre: 'House' })],
        visibleFields: ['genre'],
      }),
    )
    const genre = specs.find((s) => s.key === 'genre')
    expect(genre?.value).toBe('')
    expect(genre?.placeholder).toBe('Techno · House')
  })

  // "Multiple values" does not fit a box sized for four digits and got cut to "Multi", and
  // two years to "2…". A short box shows the mixed mark and names the years in its tooltip;
  // the words still reach a screen reader through the mixed flag.
  it('marks a short field whose selection disagrees with the mixed mark', () => {
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a', { year: '2007' }), track('b', { year: '2008' })],
        visibleFields: ['year'],
      }),
    )
    const year = specs.find((s) => s.key === 'year')
    expect(year?.width).toBe('short')
    expect(year?.placeholder).toBe('≠')
    expect(year?.placeholderHint).toBe('2007 · 2008')
    expect(year?.mixed).toBe(true)
  })

  // The placeholder vanishes from a screen reader's view once the field has focus and is
  // never read as the field's state, so the spec flags the disagreement for the Field to
  // describe in words; an empty value must not read as "these tracks have no genre".
  it('flags the field as mixed when the selection disagrees, and only then', () => {
    const build = (genres: string[]) =>
      buildFieldSpecs(
        params({
          isMulti: true,
          selectedTracks: genres.map((g, i) => track(String(i), { genre: g })),
          visibleFields: ['genre'],
        }),
      ).find((s) => s.key === 'genre')
    expect(build(['Techno', 'House'])?.mixed).toBe(true)
    expect(build(['Techno', 'Techno'])?.mixed).toBeFalsy()
  })

  // WHY: grouping is the one release-level field that legitimately differs inside a
  // release (vocal cuts vs. beats), so the bulk form hands it the tracks themselves
  // instead of a shared blank that a chip click would stamp on every one.
  it('hands grouping the selected tracks and a per-track writer in bulk mode', () => {
    const onChangeTracksMeta = vi.fn()
    const a = track('a', { grouping: 'Bases' })
    const b = track('b', { grouping: 'Vocals' })
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [a, b],
        visibleFields: ['grouping', 'genre'],
        onChangeTracksMeta,
      }),
    )
    const grouping = specs.find((s) => s.key === 'grouping')
    expect(grouping?.perTrack?.tracks).toEqual([a, b])
    expect(grouping?.perTrack?.onChangeTracks).toBe(onChangeTracksMeta)
    expect(grouping?.perTrack?.list).toBe(GROUPING_TAGS)
    expect(grouping?.placeholder).toBeUndefined()
  })

  // A user asked for every Discogs genre and style of a release, not just one. Genre now
  // works like grouping: several tags, and across a selection a chip marks all, some or
  // none of the tracks instead of stamping one value over what each track had.
  it('hands genre the selected tracks and its own tag list in bulk mode', () => {
    const onChangeTracksMeta = vi.fn()
    const a = track('a', { genre: 'Pop, Indie Pop' })
    const b = track('b', { genre: 'Pop' })
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [a, b],
        visibleFields: ['genre'],
        onChangeTracksMeta,
      }),
    )
    const genre = specs.find((s) => s.key === 'genre')
    expect(genre?.perTrack?.list).toBe(GENRE_TAGS)
    expect(genre?.perTrack?.tracks).toEqual([a, b])
  })

  // Across a selection a custom field reads like a managed one: the shared value, or the
  // "multiple values" hint when the tracks disagree, and an edit reaches every track.
  it('builds a custom field over the selection from each track own value', () => {
    const write = vi.fn()
    const vinyl = { key: 'vinylCondition', label: 'Estado del vinilo' }
    const a = { ...track('a'), foreignTags: [{ name: 'VINYLCONDITION', value: 'NM' }] }
    const b = { ...track('b', { custom: { vinylCondition: 'NM' } }) }
    const c = { ...track('c', { custom: { vinylCondition: 'VG' } }) }
    const d = { ...track('d', { custom: { vinylCondition: 'NM' } }) }
    const build = (selectedTracks: TrackItem[]) =>
      buildFieldSpecs(
        params({
          isMulti: true,
          selectedTracks,
          visibleFields: ['vinylCondition'],
          customFields: [vinyl],
          customBulkOnChange: new Map([['vinylCondition', write]]),
        }),
      ).find((s) => s.key === 'vinylCondition')
    expect(build([a, b])).toMatchObject({ label: 'Estado del vinilo', value: 'NM' })
    expect(build([a, c])).toMatchObject({
      value: '',
      placeholder: 'NM · VG',
      mixed: true,
    })
    expect(build([a, c, d])?.mixedValues).toEqual([
      { value: 'NM', count: 2 },
      { value: 'VG', count: 1 },
    ])
    build([a, b])?.onChange('VG+')
    expect(write).toHaveBeenCalledWith('VG+')
  })

  // A release shares its style, country, copyright, disc total, media type and Discogs ids,
  // so a selection from one record must edit them together instead of hiding them. The
  // shared row of disc number and total is checked in Editor.test.tsx.
  it('builds the release-level disc fields over a selection, each writing to every track', () => {
    const keys = [
      'discTotal',
      'style',
      'copyright',
      'country',
      'mediaType',
      'discogsReleaseId',
      'discogsUrl',
    ] as const
    const write = vi.fn()
    const a = track('a')
    const b = track('b')
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [a, b],
        visibleFields: ['discNumber', ...keys],
        bulkOnChange: bulkOnChangeFrom(write),
      }),
    )
    expect(specs.map((s) => s.key)).toEqual(['discNumber', ...keys])
    for (const key of keys) {
      specs.find((s) => s.key === key)?.onChange('x')
      expect(write).toHaveBeenLastCalledWith({ [key]: 'x' })
    }
  })

  // The order in Ajustes → Editor is the user's: a shift+click must not move fields around
  // under their cursor, so the selection form lists them as the single form does, with
  // managed, custom and playlist fields interleaved where the user put them.
  it('keeps the user order of the visible fields across managed, custom and playlist keys', () => {
    const playlists = {
      rekordbox: {
        tree: [],
        options: [],
        single: { value: [], onChange: vi.fn() },
        bulk: { states: [], onToggle: vi.fn() },
        library: 'rekordbox' as const,
      },
    }
    const visibleFields = ['genre', 'vinylCondition', 'artist', 'rekordboxPlaylists', 'album']
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a'), track('b')],
        visibleFields,
        customFields: [{ key: 'vinylCondition', label: 'Estado del vinilo' }],
        playlists,
      }),
    )
    expect(specs.map((s) => s.key)).toEqual(visibleFields)
  })

  // A user selects the album's tracks and wants every one tagged "of 12": the selection
  // already knows the count, so the field offers it instead of making them count rows.
  it('offers the selection size as the total tracks and writes it to every track', () => {
    const onChangeAllMeta = vi.fn()
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a'), track('b'), track('c')],
        visibleFields: ['trackTotal'],
        bulkOnChange: bulkOnChangeFrom(onChangeAllMeta),
      }),
    )
    const total = specs.find((s) => s.key === 'trackTotal')
    expect(total?.suggestions).toEqual(['3'])
    total?.onChange('3')
    expect(onChangeAllMeta).toHaveBeenCalledWith({ trackTotal: '3' })
  })

  it('offers Comment across a selection so a download-site note can be wiped from every track at once', () => {
    const onChangeAllMeta = vi.fn()
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [
          track('a', { comment: 'from site A' }),
          track('b', { comment: 'from site B' }),
        ],
        visibleFields: ['comment'],
        bulkOnChange: bulkOnChangeFrom(onChangeAllMeta),
      }),
    )
    const comment = specs.find((s) => s.key === 'comment')
    expect(comment?.mixed).toBe(true)
    comment?.onChange('')
    expect(onChangeAllMeta).toHaveBeenCalledWith({ comment: '' })
  })

  // A selection form with the same fields in the same order as one track: the per-track
  // fields stay where the user put them, but writing one value into every track would
  // overwrite what makes each track different.
  it('honours the visible-fields setting and keeps per-track fields in place, read-only', () => {
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a')],
        visibleFields: ['title', 'grouping'],
      }),
    )
    expect(specs.map((s) => s.key)).toEqual(['title', 'grouping'])
    expect(specs[0].readOnly).toBe(true)
    expect(specs[1].readOnly).toBeUndefined()
  })

  it('shows differing titles as blank with a count of values, without a way to pick one', () => {
    const onChangeAllMeta = vi.fn()
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a', { title: 'One' }), track('b', { title: 'Two' })],
        visibleFields: ['title'],
        bulkOnChange: new Map([['title', onChangeAllMeta]]),
      }),
    )
    expect(specs[0]).toMatchObject({ readOnly: true, value: '' })
    expect(specs[0].mixed).toBeUndefined()
    expect(specs[0].placeholder).toBe('One · Two')
    expect(specs[0].readOnlyNote).toBe('editor.perTrackOnly')
    expect(specs[0].mixedValues).toBeUndefined()
    specs[0].onChange('x')
    expect(onChangeAllMeta).not.toHaveBeenCalled()
  })

  it('marks a box with a width as mixed and names up to three values in its tooltip', () => {
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a', { bpm: '120' }), track('b', { bpm: '128' })],
        visibleFields: ['bpm'],
      }),
    )
    expect(specs[0]).toMatchObject({
      readOnly: true,
      value: '',
      placeholder: '≠',
      placeholderHint: '120 · 128',
    })
    const three = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [
          track('a', { year: '2019' }),
          track('b', { year: '2020' }),
          track('c', { year: '2021' }),
        ],
        visibleFields: ['year'],
      }),
    )
    expect(three[0]).toMatchObject({ placeholder: '≠', placeholderHint: '2019 · 2020 · 2021' })
  })

  it('shows the common BPM read-only and keeps the width that pairs it with Key', () => {
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a', { bpm: '128' }), track('b', { bpm: '128' })],
        visibleFields: ['bpm'],
      }),
    )
    expect(specs[0]).toMatchObject({ readOnly: true, value: '128' })
    expect(specs[0].placeholder).toBeUndefined()
    expect(specs[0].width).toBe(FIELD_DEFS.find((d) => d.key === 'bpm')?.width)
  })
})

describe('the Playlists field of each library', () => {
  const spec = {
    tree: [],
    options: [{ id: '3000', name: 'Makina', path: '' }],
    single: { value: [{ id: '3000', name: 'Makina' }], onChange: vi.fn() },
    bulk: { states: [], onToggle: vi.fn() },
  }
  const playlists = { rekordbox: { ...spec, library: 'rekordbox' as const } }

  it('takes its place among the shown fields in the user order from Campos', () => {
    const specs = buildFieldSpecs(
      params({ visibleFields: ['title', 'rekordboxPlaylists', 'genre'], playlists }),
    )
    expect(specs.map((s) => s.key)).toEqual(['title', 'rekordboxPlaylists', 'genre'])
    expect(specs[1].playlists).toMatchObject({ multi: false, options: spec.options })
    expect(specs[1].required).toBeUndefined()
  })

  it('is left out without a collection although the key stays in visibleFields for later', () => {
    const specs = buildFieldSpecs(params({ visibleFields: ['title', 'rekordboxPlaylists'] }))
    expect(specs.map((s) => s.key)).toEqual(['title'])
  })

  it('is offered in bulk for a selection', () => {
    const specs = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a'), track('b')],
        visibleFields: ['genre', 'rekordboxPlaylists'],
        playlists,
      }),
    )
    expect(specs.at(-1)).toMatchObject({ key: 'rekordboxPlaylists', playlists: { multi: true } })
  })

  it('draws each library where the user put it, single and in bulk, and leaves out a library not found', () => {
    const all = {
      ...playlists,
      traktor: { ...spec, library: 'traktor' as const, disabled: 'unconfirmed' as const },
      engine: { ...spec, library: 'engine' as const },
    }
    const visibleFields = ['enginePlaylists', 'title', 'traktorPlaylists', 'rekordboxPlaylists']
    expect(buildFieldSpecs(params({ visibleFields, playlists: all })).map((s) => s.key)).toEqual(
      visibleFields,
    )
    const bulk = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a'), track('b')],
        visibleFields,
        playlists: { traktor: all.traktor, engine: all.engine },
      }),
    )
    expect(bulk.map((s) => [s.key, s.label, s.playlists?.disabled])).toEqual([
      ['enginePlaylists', 'fields.enginePlaylists', undefined],
      ['title', 'fields.title', undefined],
      ['traktorPlaylists', 'fields.traktorPlaylists', 'unconfirmed'],
    ])
  })
})

describe('a BPM of zero', () => {
  it('reads as empty, since tools write 0 when they never measured one and the detected tempo should be the offer', () => {
    const specs = buildFieldSpecs(
      params({ item: track('a', { bpm: '0' }), visibleFields: ['bpm'] }),
    )
    expect(specs[0].value).toBe('')
  })

  it('leaves a real tempo as it is', () => {
    const specs = buildFieldSpecs(
      params({ item: track('a', { bpm: '100' }), visibleFields: ['bpm'] }),
    )
    expect(specs[0].value).toBe('100')
  })
})

describe('a multi-line Comment', () => {
  it('asks for a multi-line box on one track and across a selection alike', () => {
    const single = buildFieldSpecs(params({ visibleFields: ['comment', 'title'] }))
    expect(single.find((s) => s.key === 'comment')?.multiline).toBe(true)
    expect(single.find((s) => s.key === 'title')?.multiline).toBeFalsy()
    const multi = buildFieldSpecs(
      params({
        isMulti: true,
        selectedTracks: [track('a', { comment: 'x' }), track('b', { comment: 'y' })],
        visibleFields: ['comment'],
      }),
    )
    expect(multi.find((s) => s.key === 'comment')?.multiline).toBe(true)
  })
})
