// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GROUPING_TAGS } from '../lib/bulkEdit'
import type { FieldSpec } from '../lib/fieldSpecs'
import type { TrackItem } from '../types'
import { MetadataForm } from './MetadataForm'

afterEach(cleanup)

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, o?: { count?: number }) => (o?.count != null ? `${o.count} filled` : k),
  }),
}))

// The Field/CoverPicker/StarRating children pull in heavy deps and aren't under test here;
// stub them to plain nodes so the test exercises only MetadataForm's grouping/fold logic.
vi.mock('./Field', async (original) => ({
  ...(await original<typeof import('./Field')>()),
  Field: ({
    name,
    value,
    inline,
    trailing,
    multiline,
    heading,
  }: {
    name: string
    value: string
    inline?: boolean
    trailing?: React.ReactNode
    multiline?: boolean
    heading?: string
  }) => (
    <div
      data-testid={`field-${name}`}
      data-inline={inline ? 'true' : undefined}
      data-multiline={multiline ? 'true' : undefined}
      data-heading={heading}
    >
      {value}
      {trailing}
    </div>
  ),
}))
vi.mock('./CoverPicker', () => ({ CoverPicker: () => <div data-testid="cover" /> }))
vi.mock('./StarRating', () => ({
  StarRating: ({
    labelledBy,
    value,
    mixed,
  }: {
    labelledBy?: string
    value: string
    mixed?: boolean
  }) => (
    <fieldset
      data-testid="stars"
      aria-labelledby={labelledBy}
      data-value={value}
      data-mixed={mixed ? 'true' : 'false'}
    />
  ),
}))
vi.mock('./TagListBulkField', () => ({
  TagListBulkField: ({ presets }: { presets: string[] }) => (
    <div data-testid="grouping-bulk">{presets.join(',')}</div>
  ),
}))

vi.mock('./PlaylistsField', () => ({
  PlaylistsField: ({ library }: { library: string }) => (
    <div data-testid="playlists-field" data-library={library} />
  ),
  PlaylistsBulkField: () => <div data-testid="playlists-bulk" />,
}))

const spec = (key: string, value = ''): FieldSpec =>
  ({ key, label: key, value, placeholder: '', onChange: vi.fn() }) as unknown as FieldSpec

const item = { meta: {} } as unknown as TrackItem

function renderForm(fields: FieldSpec[]): void {
  render(
    <MetadataForm
      item={item}
      isMulti={false}
      selectedTracks={undefined}
      release={null}
      coverDims={null}
      setCoverDims={vi.fn()}
      onChange={vi.fn()}
      onRate={vi.fn()}
      fields={fields}
    />,
  )
}

const testids = (within: HTMLElement): (string | null)[] =>
  [...within.querySelectorAll('[data-testid^="field-"]')].map((n) => n.getAttribute('data-testid'))

// Title and artist say which track is open, so they stand beside the cover wherever the user
// placed them in Settings; the order of everything else is the user's.
describe('MetadataForm heading', () => {
  it('puts the title and then the artist beside the cover, whatever their place in the list', () => {
    renderForm([spec('bpm', '134'), spec('artist', 'A'), spec('year', '1998'), spec('title', 'T')])
    const heading = screen.getByTestId('metadata-heading')
    expect(testids(heading)).toEqual(['field-title', 'field-artist'])
    expect(screen.getByTestId('field-title')).toHaveAttribute('data-heading', 'title')
    expect(screen.getByTestId('field-artist')).toHaveAttribute('data-heading', 'artist')
    expect(testids(screen.getByTestId('metadata-rows'))).toEqual(['field-bpm', 'field-year'])
  })

  it('shows only the ones the user keeps visible, and nothing when both are hidden', () => {
    renderForm([spec('artist', 'A'), spec('album', 'B')])
    expect(testids(screen.getByTestId('metadata-heading'))).toEqual(['field-artist'])
    // The title keeps the room of what goes beside the cover; without it the artist lay under.
    expect(screen.getByTestId('metadata-heading')).toHaveClass('@[17rem]:pt-6')
    cleanup()
    renderForm([spec('album', 'B')])
    expect(screen.queryByTestId('metadata-heading')).toBeNull()
  })
})

describe('MetadataForm', () => {
  // The form is a flat list now: every shown field renders in the order it arrives
  // (the user's own field order), with no group headers or collapse toggles between
  // them. Grouping the fields into collapsible sections fought the user's manual
  // ordering — a field dragged across a group boundary snapped back — so it's gone.
  // It renders inline in the editor's single scroll too — no capped inner scroller,
  // so a long field set never traps the wheel in a second scroll region.
  it('renders every field in the order received, with no group headers or inner scroller', () => {
    renderForm([spec('catalogNumber', 'C'), spec('title', 'X'), spec('bpm')])
    expect(screen.getByTestId('field-catalogNumber')).toBeInTheDocument()
    expect(screen.getByTestId('field-title')).toBeInTheDocument()
    expect(screen.getByTestId('field-bpm')).toBeInTheDocument()
    expect(screen.queryByTestId('field-group-catalog')).toBeNull()
    expect(screen.queryByTestId('field-group-body-identity')).toBeNull()
    expect(screen.queryByTestId('metadata-fields')).toBeNull()
  })

  // The rest of the list keeps the user's order as it is, with no re-bucketing.
  it('keeps the order of the fields under the heading verbatim across group boundaries', () => {
    renderForm([
      spec('title', 'X'),
      spec('catalogNumber', 'C'),
      spec('artist', 'A'),
      spec('album', 'B'),
      spec('bpm', '1'),
      spec('genre', 'G'),
    ])
    expect(testids(screen.getByTestId('metadata-rows'))).toEqual([
      'field-catalogNumber',
      'field-album',
      'field-bpm',
      'field-genre',
    ])
  })

  it('renders a per-track spec as the bulk grouping field, laid out in the form grid like a text field, instead of a text field', () => {
    renderForm([
      spec('genre', 'Techno'),
      {
        ...spec('grouping'),
        suggestions: ['Bases', 'Vocals'],
        perTrack: { list: GROUPING_TAGS, tracks: [], onChangeTracks: vi.fn() },
      },
    ])
    expect(screen.getByTestId('grouping-bulk')).toHaveTextContent('Bases,Vocals')
    expect(screen.queryByTestId('field-grouping')).toBeNull()
    expect(screen.getByTestId('grouping-bulk').parentElement).toBe(
      screen.getByTestId('field-genre').parentElement,
    )
  })

  // A selection where only some tracks are compilations showed a plain empty box, which
  // reads as "none of them is"; ticking it then stamps every track. The box has to say
  // "mixed" the way the text fields say "multiple values".
  it('shows the compilation box as mixed when the selection disagrees', () => {
    renderForm([{ ...spec('compilation'), mixed: true }])
    expect(screen.getByTestId('field-compilation')).toBePartiallyChecked()
  })

  it('shows the compilation box as a plain unticked box when no track is one', () => {
    renderForm([spec('compilation')])
    expect(screen.getByTestId('field-compilation')).not.toBePartiallyChecked()
    expect(screen.getByTestId('field-compilation')).not.toBeChecked()
  })

  // The row crosses the whole form, so a stray click far from the box marked the track.
  it('ticks the compilation only from its box and its name', () => {
    const onChange = vi.fn()
    renderForm([{ ...spec('compilation'), onChange }])
    const box = screen.getByRole('checkbox', { name: 'compilation' })
    fireEvent.click(screen.getByText('compilation').parentElement as HTMLElement)
    fireEvent.click(box.parentElement as HTMLElement)
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('compilation'))
    fireEvent.click(box)
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  // Pairing any two short fields that happened to follow each other put "Disc no." beside
  // "Total tracks" and "Total discs" beside "BPM": a row that reads as one fact but holds
  // two unrelated ones. Only fields that complete each other share a row, and only when
  // the user's order already puts them together, so that order is never rearranged.
  it('shares a row only between fields that belong together', () => {
    renderForm([
      { ...spec('trackNumber', '4'), width: 'short' },
      { ...spec('trackTotal', '10'), width: 'short' },
      { ...spec('discNumber', '1'), width: 'short' },
      { ...spec('discTotal', '1'), width: 'short' },
      spec('comment'),
      { ...spec('bpm', '140'), width: 'short' },
      { ...spec('key', '11B'), width: 'short' },
    ])
    const rowStarts = screen
      .getAllByTestId(/^field-/)
      .filter((n) => !n.hasAttribute('data-inline'))
      .map((n) => n.getAttribute('data-testid'))
    expect(rowStarts).toEqual([
      'field-trackNumber',
      'field-discNumber',
      'field-comment',
      'field-bpm',
    ])
    expect(screen.getByTestId('field-trackNumber')).toContainElement(
      screen.getByTestId('field-trackTotal'),
    )
    expect(screen.getByTestId('field-discNumber')).toContainElement(
      screen.getByTestId('field-discTotal'),
    )
    expect(screen.getByTestId('field-bpm')).toContainElement(screen.getByTestId('field-key'))
  })

  it('keeps short fields that do not belong together on rows of their own', () => {
    renderForm([
      { ...spec('year', '2007'), width: 'short' },
      { ...spec('bpm', '145'), width: 'short' },
      { ...spec('discNumber', '1'), width: 'short' },
      { ...spec('trackTotal', '4'), width: 'short' },
      { ...spec('discTotal', '1'), width: 'short' },
    ])
    expect(screen.queryAllByTestId(/^field-/).filter((n) => n.hasAttribute('data-inline'))).toEqual(
      [],
    )
  })

  // The rating is a fact about the record, like its artwork, and above the form it cost a
  // whole row before the first field. Under the cover it rides the artwork column, so the
  // fields column opens straight on the first field the user edits.
  it('keeps the rating in the artwork column, apart from the fields', () => {
    renderForm([spec('title', 'In My Dreams')])
    const artwork = screen.getByTestId('cover').parentElement
    expect(artwork).toContainElement(screen.getByTestId('stars'))
    expect(artwork).not.toContainElement(screen.getByTestId('field-title'))
  })

  // The stars are only meaningful next to the "Rating" caption the form draws; the caption
  // has to be their group's name, or a screen reader reads bare star counts.
  it('names the star group by the rating caption', () => {
    renderForm([])
    expect(screen.getByRole('group', { name: 'fields.rating' })).toBe(screen.getByTestId('stars'))
  })
})

// Selecting a whole library hands the form every track: spreading 200,000 ratings into
// Math.max threw a RangeError and took the editor down with it.
describe('the rating of a huge selection', () => {
  it('shows the highest rating of the selection as mixed', () => {
    const tracks = Array.from(
      { length: 200_000 },
      (_, i) => ({ meta: { rating: i === 123_456 ? '5' : String(i % 4) } }) as unknown as TrackItem,
    )
    render(
      <MetadataForm
        item={item}
        isMulti
        selectedTracks={tracks}
        release={null}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={vi.fn()}
        onRate={vi.fn()}
        fields={[]}
      />,
    )
    const stars = screen.getByTestId('stars')
    expect(stars).toHaveAttribute('data-value', '5')
    expect(stars).toHaveAttribute('data-mixed', 'true')
  })
})

describe('the rekordbox Playlists field', () => {
  const playlists = {
    library: 'rekordbox' as const,
    tree: [],
    options: [],
    single: { value: [], onChange: vi.fn() },
    bulk: { states: [], onToggle: vi.fn() },
  }

  it('draws the single field for one track and the bulk one for a selection', () => {
    renderForm([{ ...spec('rekordboxPlaylists'), playlists: { ...playlists, multi: false } }])
    expect(screen.getByTestId('playlists-field')).toBeInTheDocument()
    cleanup()
    renderForm([{ ...spec('rekordboxPlaylists'), playlists: { ...playlists, multi: true } }])
    expect(screen.getByTestId('playlists-bulk')).toBeInTheDocument()
  })

  // Which lists a track is in is not a tag of the file, so the programs go together under all the
  // tags, in the user's order among themselves.
  it('groups the playlists of every program under the last tag', () => {
    const of = (library: 'rekordbox' | 'traktor'): FieldSpec => ({
      ...spec(`${library}Playlists`),
      playlists: { ...playlists, library, multi: false },
    })
    renderForm([of('traktor'), spec('album', 'B'), of('rekordbox'), spec('comment', 'C')])
    const group = screen.getByRole('group', { name: 'editor.playlists.group' })
    expect(group).toBe(screen.getByTestId('metadata-playlists'))
    expect(screen.getAllByTestId('playlists-field').map((n) => n.dataset.library)).toEqual([
      'traktor',
      'rekordbox',
    ])
    for (const field of screen.getAllByTestId('playlists-field'))
      expect(group).toContainElement(field)
    expect(
      screen.getByTestId('field-comment').compareDocumentPosition(group) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('draws no playlists group without a program to show', () => {
    renderForm([spec('album', 'B')])
    expect(screen.queryByTestId('metadata-playlists')).toBeNull()
  })

  it('hands the multi-line request down to the field', () => {
    renderForm([{ ...spec('comment', 'a'), multiline: true }, spec('title', 'b')])
    expect(screen.getByTestId('field-comment')).toHaveAttribute('data-multiline', 'true')
    expect(screen.getByTestId('field-title')).not.toHaveAttribute('data-multiline')
  })
})
