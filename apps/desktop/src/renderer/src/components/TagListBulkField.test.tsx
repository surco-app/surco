// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TrackMetadata } from '../../../shared/types'
import { GENRE_TAGS, GROUPING_TAGS } from '../lib/bulkEdit'
import { flushPendingEdits } from '../lib/pendingEdits'
import type { TrackItem } from '../types'
import { SuggestionChips } from './SuggestionChips'
import { TagListBulkField } from './TagListBulkField'

afterEach(cleanup)

const overflow = vi.hoisted(() => ({ visibleCount: Number.POSITIVE_INFINITY }))
vi.mock('../hooks/useChipOverflow', () => ({
  useChipOverflow: (suggestions: string[]) => ({
    containerRef: { current: null },
    measureRef: { current: null },
    visibleCount: Math.min(overflow.visibleCount, suggestions.length),
  }),
}))
afterEach(() => {
  overflow.visibleCount = Number.POSITIVE_INFINITY
  window.localStorage.clear()
})

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, o?: { value?: string; count?: number; total?: number }) =>
      o?.total != null
        ? `${k}:${o.value}:${o.count}/${o.total}`
        : o?.count != null
          ? `${k}:${o.count}`
          : k,
  }),
}))

function track(id: string, meta: Partial<TrackMetadata>, listLabel = id): TrackItem {
  return {
    id,
    inputPath: `/${id}.flac`,
    fileName: `${id}.flac`,
    listLabel,
    query: '',
    meta: { grouping: '', ...meta } as TrackMetadata,
    status: 'idle',
  }
}

const a1 = track('a1', { trackNumber: 'A1', title: 'All I Want', grouping: 'Cantaditas, Discazos' })
const a2 = track('a2', { trackNumber: 'A2', title: 'Funk The Beat', grouping: 'Cantaditas' })
const b1 = track('b1', { title: '', grouping: 'Bases' }, 'jungle.flac')

function renderField(tracks: TrackItem[] = [a1, a2, b1]) {
  const onChangeTracks = vi.fn()
  const { rerender } = render(
    <TagListBulkField
      label="Grouping"
      list={GROUPING_TAGS}
      presets={['Bases', 'Cantaditas']}
      tracks={tracks}
      onChangeTracks={onChangeTracks}
    />,
  )
  return {
    onChangeTracks,
    rerender: (next: TrackItem[]) =>
      rerender(
        <TagListBulkField
          label="Grouping"
          list={GROUPING_TAGS}
          presets={['Bases', 'Cantaditas']}
          tracks={next}
          onChangeTracks={onChangeTracks}
        />,
      ),
  }
}

function summaryOrder(): string[] {
  return screen
    .getAllByTestId(/^chip-(Bases|Cantaditas|Discazos)$/)
    .map((c) => c.getAttribute('data-testid')?.replace('chip-', '') ?? '')
}

function rowOrder(id: string): string[] {
  return screen
    .getAllByTestId(new RegExp(`^chip-${id}-`))
    .map((c) => c.getAttribute('data-testid')?.replace(`chip-${id}-`, '') ?? '')
}

function openRows(): void {
  fireEvent.click(screen.getByTestId('grouping-per-track-toggle'))
}

// The genres of a release land seconds after the selection is on screen, and must not push the
// fields under them down. A tag the DJ adds by hand is another matter: nothing else shows it.
describe('TagListBulkField with genres that arrive late', () => {
  function genreField(presets: string[], genres: string[], id = 'g') {
    return (
      <TagListBulkField
        label="Genre"
        list={GENRE_TAGS}
        presets={presets}
        tracks={genres.map((genre, i) => track(`${id}${i}`, { genre }))}
        onChangeTracks={() => {}}
      />
    )
  }

  it('keeps their line from the start', () => {
    const { rerender } = render(genreField([], ['', '']))
    expect(screen.getByTestId('suggestion-slot-genre')).toBeInTheDocument()
    rerender(genreField(['Trance'], ['', '']))
    expect(screen.queryByTestId('suggestion-slot-genre')).toBeNull()
    expect(screen.getByTestId('chip-Trance')).toBeInTheDocument()
  })

  // With no tag anywhere the first one typed opened its line and pushed the form down.
  it('keeps the line of the grouping while no track has any, for the first one added', () => {
    const grouping = (value: string) => (
      <TagListBulkField
        label="Grouping"
        list={GROUPING_TAGS}
        presets={[]}
        tracks={['1', '2'].map((id) => track(id, { grouping: value }))}
        onChangeTracks={() => {}}
      />
    )
    const { rerender } = render(grouping(''))
    expect(screen.getByTestId('suggestion-slot-grouping')).toBeInTheDocument()
    rerender(grouping('Bases'))
    expect(screen.queryByTestId('suggestion-slot-grouping')).toBeNull()
    expect(screen.getByTestId('chip-Bases')).toBeInTheDocument()
    rerender(grouping(''))
    expect(screen.getByTestId('suggestion-slot-grouping')).toBeInTheDocument()
  })

  it('leaves them behind "+N" in a row left open before, until it is opened here', () => {
    overflow.visibleCount = 1
    window.localStorage.setItem('surco.chips.open.genre', '1')
    const { rerender } = render(genreField(['Trance'], ['', '']))
    rerender(genreField(['Trance', 'House'], ['', '']))
    expect(screen.queryByTestId('chip-House')).toBeNull()
    rerender(genreField(['Trance', 'House'], ['Acid', 'Acid'], 'other'))
    expect(screen.getByTestId('chip-House')).toBeInTheDocument()
  })

  it('leaves them behind "+N" too when there was no genre to show before them', () => {
    overflow.visibleCount = 1
    window.localStorage.setItem('surco.chips.open.genre', '1')
    const { rerender } = render(genreField([], ['', '']))
    rerender(genreField(['Trance', 'House'], ['', '']))
    expect(screen.queryByTestId('chip-House')).toBeNull()
  })

  it('keeps an open row open when a tag is added by hand', () => {
    overflow.visibleCount = 1
    window.localStorage.setItem('surco.chips.open.genre', '1')
    const { rerender } = render(genreField(['Trance', 'House'], ['', '']))
    rerender(genreField(['Trance', 'House'], ['Acid', 'Acid']))
    expect(screen.getByTestId('chip-House')).toBeInTheDocument()
  })

  it('still shows every tag added by hand to the whole selection after they arrived', () => {
    overflow.visibleCount = 1
    const { rerender } = render(genreField([], ['', '']))
    rerender(genreField(['Trance', 'House'], ['', '']))
    rerender(genreField(['Trance', 'House'], ['Acid, Rave', 'Acid, Rave']))
    expect(screen.getByTestId('chip-Acid')).toBeInTheDocument()
    expect(screen.getByTestId('chip-Rave')).toBeInTheDocument()
  })
})

describe('TagListBulkField', () => {
  // WHY: the old bulk field showed "multiple values" and a chip click stamped one tag on
  // every track, wiping what each had. The summary row must tell all/some/none apart so
  // the user sees a partial tag before touching it.
  it('summarises each tag across the selection as on, partial or off', () => {
    renderField()
    expect(screen.getByTestId('chip-Cantaditas')).toHaveAttribute('data-state', 'some')
    expect(screen.getByTestId('chip-Bases')).toHaveAttribute('data-state', 'some')
    expect(screen.getByTestId('chip-Discazos')).toHaveAttribute('data-state', 'some')
  })

  // A partial tag was a dashed outline and an absent one a solid outline, so the tag no
  // track carried looked the more present of the two. A partial chip now tells on how many
  // tracks it sits, and an absent one reads as something to add.
  it('counts a partial tag across the selection and marks an absent one as an addition', () => {
    render(
      <TagListBulkField
        label="Grouping"
        list={GROUPING_TAGS}
        presets={['Bases', 'Cantaditas', 'Vocals']}
        tracks={[a1, a2, b1]}
        onChangeTracks={vi.fn()}
      />,
    )
    expect(screen.getByTestId('chip-Cantaditas')).toHaveAttribute(
      'aria-label',
      'fields.suggestionShare:Cantaditas:2/3',
    )
    expect(screen.getByTestId('chip-Vocals')).toHaveAttribute('data-state', 'off')
    expect(screen.getByTestId('chip-Vocals')).toHaveTextContent(/^Vocals$/)
  })

  // With 308 tracks the genre row opened on tags one or two tracks carried, ahead of the
  // genre half of them shared. What most of the selection carries is what the user came for.
  it('leads the row with the tags most of the selection carries', () => {
    render(
      <TagListBulkField
        label="Grouping"
        list={GROUPING_TAGS}
        presets={['Cantaditas', 'Bases']}
        tracks={[
          track('x1', { grouping: 'Bases' }),
          track('x2', { grouping: 'Bases' }),
          track('x3', { grouping: 'Cantaditas' }),
        ]}
        onChangeTracks={vi.fn()}
      />,
    )
    expect(summaryOrder()).toEqual(['Bases', 'Cantaditas'])
  })

  it('completes a partial tag on the tracks missing it without touching the rest', () => {
    const { onChangeTracks } = renderField()
    fireEvent.click(screen.getByTestId('chip-Cantaditas'))
    expect(onChangeTracks).toHaveBeenCalledWith([
      { id: 'b1', meta: { grouping: 'Bases, Cantaditas' } },
    ])
  })

  it('removes a tag every track carries from all of them', () => {
    const { onChangeTracks } = renderField([a1, a2])
    expect(screen.getByTestId('chip-Cantaditas')).toHaveAttribute('data-state', 'on')
    fireEvent.click(screen.getByTestId('chip-Cantaditas'))
    expect(onChangeTracks).toHaveBeenCalledWith([
      { id: 'a1', meta: { grouping: 'Discazos' } },
      { id: 'a2', meta: { grouping: '' } },
    ])
  })

  it('toggles a tag on one track from its own row and leaves the others alone', () => {
    const { onChangeTracks } = renderField()
    openRows()
    expect(screen.getByTestId('chip-a2-Cantaditas')).toHaveAttribute('data-state', 'on')
    fireEvent.click(screen.getByTestId('chip-a2-Bases'))
    expect(onChangeTracks).toHaveBeenCalledWith([
      { id: 'a2', meta: { grouping: 'Cantaditas, Bases' } },
    ])
  })

  it('names each row by track number and title, falling back to the list label', () => {
    renderField()
    openRows()
    expect(screen.getByTestId('grouping-track-a1')).toHaveTextContent('A1')
    expect(screen.getByTestId('grouping-track-a1')).toHaveTextContent('All I Want')
    expect(screen.getByTestId('grouping-track-b1')).toHaveTextContent('jungle.flac')
  })

  // WHY: a tag typed by hand on one track (not a preset) must still show up, or the
  // bulk view would hide it and offer no way to take it off.
  it('offers tags the selection already carries even when they are not presets', () => {
    renderField()
    openRows()
    expect(screen.getByTestId('chip-a1-Discazos')).toHaveAttribute('data-state', 'on')
    expect(screen.getByTestId('chip-b1-Discazos')).toHaveAttribute('data-state', 'off')
  })

  // WHY: four tracks already cost a third of the column in chips; a twelve-cut release
  // would push every field below out of sight. The summary row stays put and the per-track
  // rows open only when the user asks. The chips' "1/2" already says how many tracks differ.
  it('starts folded, with the summary row visible and no count of what varies', () => {
    renderField()
    expect(screen.getByTestId('chip-Cantaditas')).toBeInTheDocument()
    expect(screen.queryByTestId('grouping-track-a1')).toBeNull()
    const toggle = screen.getByTestId('grouping-per-track-toggle')
    expect(toggle).toHaveTextContent('editor.groupingPerTrack')
    expect(toggle).not.toHaveTextContent('editor.groupingVarying')
    expect(toggle).not.toHaveTextContent('editor.groupingSame')
  })

  // WHY: a selection is the same form as one track, so the label must not head a block of its
  // own and must not repeat that the field covers every track (the title already counts them).
  // This checks structure only: the label is a direct child of the field root, which joins the
  // form grid like a single track's Field. That it lands in the label column is shown by the
  // screenshots, since the column is CSS and jsdom has no layout.
  it('puts the label straight under the field root and does not say "all tracks"', () => {
    renderField()
    const root = screen.getByTestId('grouping-bulk')
    const label = within(root).getByText('Grouping')
    expect(label.parentElement).toBe(root.firstElementChild)
    expect(root).not.toHaveTextContent('editor.groupingAllTracks')
  })

  // WHY: a tag on every track and a tag on a lone track are the same fact to the person
  // reading the row, so they must read as the same state, not a dashed look for one view.
  it('gives an applied-in-all tag the state a single track gives an applied tag', () => {
    renderField([a2, track('a3', { grouping: 'Cantaditas' })])
    render(
      <SuggestionChips
        scope="single"
        suggestions={['Cantaditas']}
        isOn={() => true}
        onPick={() => {}}
      />,
    )
    const inAll = screen.getByTestId('chip-Cantaditas')
    const single = screen.getByTestId('chip-single-Cantaditas')
    expect(single).toHaveAttribute('data-state', 'on')
    expect(single).toHaveAttribute('aria-pressed', 'true')
    expect(inAll).toHaveAttribute('data-state', 'on')
  })

  it('opens the per-track rows on demand and keeps them open', () => {
    renderField()
    openRows()
    expect(screen.getByTestId('grouping-track-a1')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('chip-a1-Bases'))
    expect(screen.getByTestId('grouping-track-b1')).toBeInTheDocument()
  })

  // WHY: the rows collapse to one line with a measured "+N", and the indent makes them
  // narrower than the summary row. A tag the track carries must never fall behind that
  // "+N", or the row would read as untagged. Active tags go first, then the rest in
  // preset order.
  it('orders each row with its active tags first, and the summary with all before some before none', () => {
    renderField([a1, a2])
    openRows()
    const row = screen
      .getAllByTestId(/^chip-a1-/)
      .map((c) => c.getAttribute('data-testid')?.replace('chip-a1-', ''))
    expect(row).toEqual(['Cantaditas', 'Discazos', 'Bases'])
    const summary = screen
      .getAllByTestId(/^chip-(Bases|Cantaditas|Discazos)$/)
      .map((c) => c.getAttribute('data-testid')?.replace('chip-', ''))
    expect(summary).toEqual(['Cantaditas', 'Discazos', 'Bases'])
  })

  it('keeps the pills where they are while the same selection is being edited', () => {
    const { rerender } = renderField([a1, a2])
    openRows()
    expect(summaryOrder()).toEqual(['Cantaditas', 'Discazos', 'Bases'])
    rerender([
      track('a1', { ...a1.meta, grouping: 'Cantaditas, Discazos, Bases' }),
      track('a2', { ...a2.meta, grouping: 'Cantaditas, Bases' }),
    ])
    expect(summaryOrder()).toEqual(['Cantaditas', 'Discazos', 'Bases'])
    expect(rowOrder('a1')).toEqual(['Cantaditas', 'Discazos', 'Bases'])
  })

  it('re-sorts the pills when a different selection comes in', () => {
    const { rerender } = renderField([a1, a2])
    expect(summaryOrder()).toEqual(['Cantaditas', 'Discazos', 'Bases'])
    rerender([b1])
    expect(summaryOrder()).toEqual(['Bases', 'Cantaditas'])
  })

  // Every track row repeats the same chips ("Bases", "Cantaditas"), so out of their
  // visual row a screen reader heard a dozen identical toggles with no track attached.
  // Each row is a group named by its track, and the summary one by the field's label.
  it('groups each row of chips under the name of the track it edits', () => {
    renderField()
    expect(
      within(screen.getByRole('group', { name: /^Grouping/ })).getByTestId('chip-Bases'),
    ).toBeInTheDocument()
    openRows()
    const row = screen.getByRole('group', { name: /All I Want/ })
    expect(within(row).getByTestId('chip-a1-Bases')).toBeInTheDocument()
    expect(within(row).queryByTestId('chip-a2-Bases')).toBeNull()
  })

  // aria-expanded says the toggle opens something; aria-controls says what, so assistive
  // tech can take the user straight to the rows it revealed.
  it('points the per-track toggle at the rows it opens', () => {
    renderField()
    openRows()
    const toggle = screen.getByTestId('grouping-per-track-toggle')
    const body = document.getElementById(toggle.getAttribute('aria-controls') ?? '')
    expect(body).not.toBeNull()
    expect(within(body as HTMLElement).getByTestId('grouping-track-a1')).toBeInTheDocument()
  })
})

describe('the text box above the chips', () => {
  function typed(box: HTMLElement, value: string) {
    fireEvent.change(box, { target: { value } })
  }

  it('shows its box while nothing is typed, as every other field does', () => {
    renderField()
    expect(screen.getByTestId('field-grouping')).toHaveClass(
      'border-[var(--color-line-strong)]',
      'bg-[var(--color-field-rest)]',
    )
  })

  // Aiming at a chip of the tenth track and missing it took the focus and the scroll up.
  it('writes in its box where its row is clicked, and not from the tracks under it', () => {
    renderField()
    fireEvent.click(screen.getByTestId('grouping-per-track-toggle'))
    const box = screen.getByTestId('field-grouping')
    for (const at of [
      screen.getByTestId('grouping-track-a2'),
      screen.getByTestId('grouping-per-track-toggle').parentElement as HTMLElement,
    ]) {
      expect(fireEvent.mouseDown(at, { button: 0 })).toBe(true)
      expect(box).not.toHaveFocus()
    }
    fireEvent.mouseDown(screen.getByText('Grouping'), { button: 0 })
    expect(box).toHaveFocus()
  })

  it('adds what is typed to every track on Enter and empties the box', () => {
    const { onChangeTracks } = renderField()
    const box = screen.getByTestId('field-grouping') as HTMLInputElement
    typed(box, 'Techno')
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onChangeTracks).toHaveBeenCalledTimes(1)
    expect(onChangeTracks).toHaveBeenCalledWith([
      { id: 'a1', meta: { grouping: 'Cantaditas, Discazos, Techno' } },
      { id: 'a2', meta: { grouping: 'Cantaditas, Techno' } },
      { id: 'b1', meta: { grouping: 'Bases, Techno' } },
    ])
    expect(box.value).toBe('')
  })

  it('adds once when Enter moves the focus on, though leaving the box also adds', () => {
    const onChangeTracks = vi.fn()
    render(
      <>
        <TagListBulkField
          label="Grouping"
          list={GROUPING_TAGS}
          presets={[]}
          tracks={[a1, a2]}
          onChangeTracks={onChangeTracks}
        />
        <input data-testid="field-next" />
      </>,
    )
    const box = screen.getByTestId('field-grouping')
    box.focus()
    typed(box, 'Techno')
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(screen.getByTestId('field-next')).toHaveFocus()
    expect(onChangeTracks).toHaveBeenCalledTimes(1)
  })

  it('adds what is typed when the box loses the focus', () => {
    const { onChangeTracks } = renderField()
    const box = screen.getByTestId('field-grouping')
    typed(box, 'Techno')
    fireEvent.blur(box)
    expect(onChangeTracks).toHaveBeenCalledTimes(1)
  })

  it('does not add while still typing', () => {
    const { onChangeTracks } = renderField()
    const box = screen.getByTestId('field-grouping')
    typed(box, 'Tech')
    typed(box, 'Techno')
    expect(onChangeTracks).not.toHaveBeenCalled()
  })

  // With one track a field keeps what is typed through Escape and writes it on leaving; the
  // box over several tracks behaves the same, so the two views never disagree on a key.
  it('keeps what is typed through Escape and adds it when the box loses the focus', () => {
    const { onChangeTracks } = renderField([a1, a2])
    const box = screen.getByTestId('field-grouping') as HTMLInputElement
    typed(box, 'Techno')
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(box.value).toBe('Techno')
    expect(onChangeTracks).not.toHaveBeenCalled()
    fireEvent.blur(box)
    expect(onChangeTracks).toHaveBeenCalledTimes(1)
    expect(onChangeTracks).toHaveBeenCalledWith([
      { id: 'a1', meta: { grouping: 'Cantaditas, Discazos, Techno' } },
      { id: 'a2', meta: { grouping: 'Cantaditas, Techno' } },
    ])
  })

  // ⌘⏎ converts with what is on screen: the command asks every box with text in flight to
  // write it first, or the files go out without the tag the DJ just typed.
  it('adds what is typed when a command asks for pending edits', () => {
    const { onChangeTracks } = renderField([a1, a2])
    const box = screen.getByTestId('field-grouping') as HTMLInputElement
    typed(box, 'Techno')
    act(() => flushPendingEdits())
    expect(onChangeTracks).toHaveBeenCalledWith([
      { id: 'a1', meta: { grouping: 'Cantaditas, Discazos, Techno' } },
      { id: 'a2', meta: { grouping: 'Cantaditas, Techno' } },
    ])
    expect(box.value).toBe('')
  })

  // The box can go away with no blur, when the field is hidden or the editor closes; the
  // tag typed in it was lost, where a field with one track writes it on the way out.
  it('adds what is typed when the box goes away', () => {
    const onChangeTracks = vi.fn()
    const { unmount } = render(
      <TagListBulkField
        label="Grouping"
        list={GROUPING_TAGS}
        presets={[]}
        tracks={[a1, a2]}
        onChangeTracks={onChangeTracks}
      />,
    )
    typed(screen.getByTestId('field-grouping'), 'Techno')
    unmount()
    expect(onChangeTracks).toHaveBeenCalledTimes(1)
    expect(onChangeTracks).toHaveBeenCalledWith([
      { id: 'a1', meta: { grouping: 'Cantaditas, Discazos, Techno' } },
      { id: 'a2', meta: { grouping: 'Cantaditas, Techno' } },
    ])
  })

  // The selection flushes before it moves, so a selection changed from the keyboard, with
  // no blur, keeps the text on the tracks it was typed for and leaves the new ones alone.
  it('adds what is typed to the old selection when the selection moves', () => {
    const { onChangeTracks, rerender } = renderField([a1, a2])
    const box = screen.getByTestId('field-grouping') as HTMLInputElement
    typed(box, 'Techno')
    act(() => flushPendingEdits())
    rerender([b1])
    fireEvent.blur(box)
    expect(onChangeTracks).toHaveBeenCalledTimes(1)
    expect(onChangeTracks).toHaveBeenCalledWith([
      { id: 'a1', meta: { grouping: 'Cantaditas, Discazos, Techno' } },
      { id: 'a2', meta: { grouping: 'Cantaditas, Techno' } },
    ])
  })

  it.each([
    ['an IME composing', { key: 'Enter', isComposing: true }],
    ['⌘', { key: 'Enter', metaKey: true }],
    ['Ctrl', { key: 'Enter', ctrlKey: true }],
    ['Alt', { key: 'Enter', altKey: true }],
    ['Shift', { key: 'Enter', shiftKey: true }],
  ])('does not add on %s', (_name, press) => {
    const { onChangeTracks } = renderField()
    const box = screen.getByTestId('field-grouping')
    typed(box, 'Techno')
    fireEvent.keyDown(box, press)
    expect(onChangeTracks).not.toHaveBeenCalled()
  })

  it('does not add to the new tracks what was typed for the previous selection', () => {
    const { onChangeTracks, rerender } = renderField([a1, a2])
    const box = screen.getByTestId('field-grouping') as HTMLInputElement
    typed(box, 'Techno')
    rerender([b1])
    expect(box.value).toBe('')
    fireEvent.blur(box)
    expect(onChangeTracks).not.toHaveBeenCalled()
  })

  it('does not call out when nothing is typed', () => {
    const { onChangeTracks } = renderField()
    const box = screen.getByTestId('field-grouping')
    fireEvent.keyDown(box, { key: 'Enter' })
    fireEvent.blur(box)
    expect(onChangeTracks).not.toHaveBeenCalled()
  })
})
