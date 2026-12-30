// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { GENRE_TAGS } from '../lib/bulkEdit'
import { flushPendingEdits } from '../lib/pendingEdits'
import { Field } from './Field'

afterEach(cleanup)

// WHY these tests exist: on a big crate every keystroke that reaches the global track
// array re-runs an O(number of tracks) derived pipeline (duplicate scan, tallies,
// filter+sort), so typing lagged the more tracks were loaded. Field now buffers its
// own text and only commits to that global state when the user pauses or leaves the
// field — so the expensive walk runs once per edit, not once per keystroke.
describe('Field committing', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('shows each keystroke immediately without committing on every one', () => {
    const onChange = vi.fn()
    render(<Field name="title" label="Title" value="" onChange={onChange} />)
    const input = screen.getByTestId('field-title') as HTMLInputElement

    fireEvent.change(input, { target: { value: 'A' } })
    fireEvent.change(input, { target: { value: 'Ab' } })
    fireEvent.change(input, { target: { value: 'Abc' } })

    // The user sees their text land instantly — the field is responsive regardless of
    // how many tracks the pending commit would make the app walk.
    expect(input.value).toBe('Abc')
    // But the global array is not touched mid-burst: the O(n) pipeline stays idle.
    expect(onChange).not.toHaveBeenCalled()
  })

  it('commits once after the user pauses', () => {
    const onChange = vi.fn()
    render(<Field name="title" label="Title" value="" onChange={onChange} />)
    const input = screen.getByTestId('field-title')

    fireEvent.change(input, { target: { value: 'A' } })
    fireEvent.change(input, { target: { value: 'Ab' } })
    vi.runAllTimers()

    // One commit for the whole burst — not one per keystroke.
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('Ab')
  })

  it('commits immediately on blur so a pending edit is never lost', () => {
    const onChange = vi.fn()
    render(<Field name="title" label="Title" value="" onChange={onChange} />)
    const input = screen.getByTestId('field-title')

    fireEvent.change(input, { target: { value: 'Hola' } })
    fireEvent.blur(input)

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('Hola')
  })

  it('adopts an external value change when the field is not being edited', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <Field name="title" label="Title" value="First" onChange={onChange} />,
    )
    const input = screen.getByTestId('field-title') as HTMLInputElement

    // An undo, an applied Discogs release or a landed match rewrites the value from
    // outside while the field sits untouched; the field must show the new value.
    rerender(<Field name="title" label="Title" value="Reverted" onChange={onChange} />)

    expect(input.value).toBe('Reverted')
  })

  it('keeps the in-flight edit when a match lands on the row mid-typing', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <Field name="title" label="Title" value="Original" onChange={onChange} />,
    )
    const input = screen.getByTestId('field-title') as HTMLInputElement

    // User types (not yet committed); meanwhile the background auto-match sweep lands and
    // rewrites this same track's title. The user's words are newer and must win — the
    // whole point of typing during a probe is not to have it silently reverted.
    fireEvent.change(input, { target: { value: 'Hand Typed' } })
    rerender(<Field name="title" label="Title" value="Matched Title" onChange={onChange} />)

    expect(input.value).toBe('Hand Typed')
  })

  // ⌘⏎ converts the open track and moves on in the same keystroke, inside the typing pause.
  // The command asks for pending text first, or the file is written with the old value.
  it('commits text still in its pause when a command asks for it', () => {
    const onChange = vi.fn()
    render(<Field name="title" label="Title" value="" onChange={onChange} />)
    fireEvent.change(screen.getByTestId('field-title'), { target: { value: 'Typed' } })

    flushPendingEdits()

    expect(onChange).toHaveBeenCalledWith('Typed')
    vi.runAllTimers()
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  // A field that goes away mid-pause (its section hidden, the editor closing) keeps what
  // was typed instead of silently dropping it.
  it('commits text still in its pause when the field unmounts', () => {
    const onChange = vi.fn()
    const { unmount } = render(<Field name="title" label="Title" value="" onChange={onChange} />)
    fireEvent.change(screen.getByTestId('field-title'), { target: { value: 'Typed' } })

    unmount()

    expect(onChange).toHaveBeenCalledWith('Typed')
    vi.runAllTimers()
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})

// The form is keyboard-first, so Enter should behave like it does everywhere else the
// user types a value and moves on: commit what's typed and jump to the next field, so a
// whole release is entered without touching the mouse or waiting on the pause-debounce.
describe('Field Enter commits and advances', () => {
  it('commits the draft and moves focus to the next field on Enter', () => {
    const onChange = vi.fn()
    render(
      <div>
        <Field name="title" label="Title" value="" onChange={onChange} />
        <Field name="artist" label="Artist" value="" onChange={() => {}} />
      </div>,
    )
    const title = screen.getByTestId('field-title') as HTMLInputElement
    const artist = screen.getByTestId('field-artist')
    title.focus()

    fireEvent.change(title, { target: { value: 'Song' } })
    fireEvent.keyDown(title, { key: 'Enter' })

    // The keystroke is committed at once (no waiting on the debounce)...
    expect(onChange).toHaveBeenCalledWith('Song')
    // ...and focus has moved on, so the next value can be typed immediately.
    expect(artist).toHaveFocus()
  })

  it('commits on Enter even when it is the last field with nowhere to advance', () => {
    const onChange = vi.fn()
    render(<Field name="title" label="Title" value="" onChange={onChange} />)
    const input = screen.getByTestId('field-title')

    fireEvent.change(input, { target: { value: 'Solo' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onChange).toHaveBeenCalledWith('Solo')
  })
})

// The BPM/Key chips come from an audio probe that resolves after the form is on screen.
// Without a placeholder the detected chip popped into empty space; a loading chip holds
// its spot so the swap is seamless, and it must vanish the instant the real chip lands.
describe('Field suggestion loading chip', () => {
  it('shows a placeholder chip while a suggestion is being detected', () => {
    render(<Field name="bpm" label="BPM" value="" onChange={() => {}} suggesting />)
    expect(screen.getByTestId('suggestion-loading-bpm')).toBeInTheDocument()
  })

  it('replaces the placeholder with the real chip once the suggestion lands', () => {
    const { rerender } = render(
      <Field name="bpm" label="BPM" value="" onChange={() => {}} suggesting />,
    )
    expect(screen.getByTestId('suggestion-loading-bpm')).toBeInTheDocument()

    // The probe resolved: a real suggestion arrives and `suggesting` clears.
    rerender(<Field name="bpm" label="BPM" value="" onChange={() => {}} suggestions={['128']} />)
    expect(screen.queryByTestId('suggestion-loading-bpm')).toBeNull()
    expect(screen.getByTestId('chip-128')).toBeInTheDocument()
  })

  it('fades the detected chips in when they replace the placeholder, so the suggestion arrives instead of cutting over it', () => {
    const { rerender } = render(
      <Field name="bpm" label="BPM" value="" onChange={() => {}} suggesting />,
    )
    rerender(<Field name="bpm" label="BPM" value="" onChange={() => {}} suggestions={['128']} />)
    expect(screen.getByTestId('suggestions-bpm')).toHaveAttribute('data-arriving')
  })

  it('shows chips already detected at once, since no placeholder stood in for them', () => {
    render(<Field name="bpm" label="BPM" value="" onChange={() => {}} suggestions={['128']} />)
    expect(screen.getByTestId('suggestions-bpm')).not.toHaveAttribute('data-arriving')
  })

  it('keeps the suggestion line reserved for an audio field with nothing detected yet', () => {
    render(<Field name="bpm" label="BPM" value="" onChange={() => {}} audioDerived />)
    expect(screen.getByTestId('suggestion-slot-bpm')).toBeInTheDocument()
  })

  // The genres of a release land seconds after the track opens. With no place kept for them the
  // line they take pushed every field under it down while the DJ was reaching for one.
  it('keeps the suggestion line reserved for the genres a release will bring', () => {
    const { rerender } = render(
      <Field name="genre" label="Genre" value="" onChange={() => {}} reserveSuggestions />,
    )
    const slot = screen.getByTestId('suggestion-slot-genre')
    const kept = (slot.closest('[data-chip-line]') as HTMLElement).className
    rerender(
      <Field
        name="genre"
        label="Genre"
        value=""
        onChange={() => {}}
        reserveSuggestions
        suggestions={['Trance']}
      />,
    )
    expect(screen.queryByTestId('suggestion-slot-genre')).toBeNull()
    expect(screen.getByTestId('suggestions-genre').className).toBe(kept)
  })

  it('lets the genres that land late take the kept line and no more', () => {
    const { rerender } = render(
      <Field
        name="genre"
        label="Genre"
        value="House, Trance"
        onChange={() => {}}
        reserveSuggestions
      />,
    )
    window.localStorage.setItem('surco.chips.open.genre', '1')
    rerender(
      <Field
        name="genre"
        label="Genre"
        value="House, Trance"
        onChange={() => {}}
        reserveSuggestions
        suggestions={['House', 'Trance']}
      />,
    )
    window.localStorage.removeItem('surco.chips.open.genre')
    expect(screen.getByTestId('field-suggestions')).toHaveAttribute('data-expanded', 'false')
  })

  it('never shows the reserved slot together with the loading chip or the detected chips', () => {
    const { rerender } = render(
      <Field name="bpm" label="BPM" value="" onChange={() => {}} audioDerived suggesting />,
    )
    expect(screen.queryByTestId('suggestion-slot-bpm')).toBeNull()
    expect(screen.getByTestId('suggestion-loading-bpm')).toBeInTheDocument()
    rerender(
      <Field
        name="bpm"
        label="BPM"
        value=""
        onChange={() => {}}
        audioDerived
        suggestions={['128']}
      />,
    )
    expect(screen.queryByTestId('suggestion-slot-bpm')).toBeNull()
    expect(screen.queryByTestId('suggestion-loading-bpm')).toBeNull()
    expect(screen.getByTestId('chip-128')).toBeInTheDocument()
  })

  it('shows no placeholder when nothing is being detected', () => {
    render(<Field name="title" label="Title" value="" onChange={() => {}} />)
    expect(screen.queryByTestId('suggestion-loading-title')).toBeNull()
  })
})

// jsdom no hace layout: para ejercitar el corte medido se inyectan anchos — el contenedor
// de chips por su testid, cualquier otro elemento (chips reales y fila de medición) con un
// ancho fijo por chip.
function mockChipWidths(containerWidth: number, chipWidth: number): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const width = this.dataset.testid === 'field-suggestions' ? containerWidth : chipWidth
    return {
      width,
      height: 0,
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      toJSON: () => ({}),
    } as DOMRect
  })
}

const FIVE = ['Electronic', 'asia records', 'eurobeat', 'happy music', 'italo dance']

// WHY: el corte fijo en 2 chips saltaba a una segunda línea en columnas estrechas y
// desperdiciaba hueco en las anchas; ahora el corte se mide. Colapsada, la fila es UNA
// línea siempre; cuántos chips enseña depende del ancho real.
describe('Field suggestion chips layout', () => {
  afterEach(() => vi.restoreAllMocks())

  it('la fila colapsada es una sola línea sin scroll horizontal', () => {
    render(<Field name="genre" label="Genre" value="" onChange={() => {}} suggestions={FIVE} />)
    const container = screen.getByTestId('field-suggestions')
    expect(container).toHaveAttribute('data-expanded', 'false')
  })

  it('corta donde el ancho manda y agrupa el resto en +N', () => {
    // chips de 80, contenedor 260: caben 2 + "+N" (80+6+80+6+80 = 252 ≤ 260)
    mockChipWidths(260, 80)
    render(<Field name="genre" label="Genre" value="" onChange={() => {}} suggestions={FIVE} />)
    expect(screen.getByTestId('chip-Electronic')).toBeInTheDocument()
    expect(screen.getByTestId('chip-asia records')).toBeInTheDocument()
    expect(screen.queryByTestId('chip-eurobeat')).not.toBeInTheDocument()
    expect(screen.getByTestId('chip-more')).toHaveTextContent('+3')
  })

  it('con más ancho enseña más chips antes del +N', () => {
    // contenedor 400: k=3 → 240+12+6+80 = 338 ≤ 400; k=4 → 424 > 400
    mockChipWidths(400, 80)
    render(<Field name="genre" label="Genre" value="" onChange={() => {}} suggestions={FIVE} />)
    expect(screen.getByTestId('chip-eurobeat')).toBeInTheDocument()
    expect(screen.queryByTestId('chip-happy music')).not.toBeInTheDocument()
    expect(screen.getByTestId('chip-more')).toHaveTextContent('+2')
  })

  it('despliega el resto en varias líneas al pulsar +N', () => {
    mockChipWidths(260, 80)
    render(<Field name="genre" label="Genre" value="" onChange={() => {}} suggestions={FIVE} />)
    fireEvent.click(screen.getByTestId('chip-more'))
    expect(screen.getByTestId('chip-happy music')).toBeInTheDocument()
    expect(screen.getByTestId('chip-italo dance')).toBeInTheDocument()
    expect(screen.queryByTestId('chip-more')).not.toBeInTheDocument()
    expect(screen.getByTestId('field-suggestions')).toHaveAttribute('data-expanded', 'true')
  })

  it('no muestra +N cuando todos caben', () => {
    mockChipWidths(1000, 80)
    render(<Field name="genre" label="Genre" value="" onChange={() => {}} suggestions={FIVE} />)
    expect(screen.getByTestId('chip-italo dance')).toBeInTheDocument()
    expect(screen.queryByTestId('chip-more')).not.toBeInTheDocument()
  })

  it('sin medida fiable (jsdom sin mock) muestra todos y ningún +N', () => {
    render(<Field name="genre" label="Genre" value="" onChange={() => {}} suggestions={FIVE} />)
    expect(screen.getByTestId('chip-italo dance')).toBeInTheDocument()
    expect(screen.queryByTestId('chip-more')).not.toBeInTheDocument()
  })
})

// A genre chip used to replace the field, so a release tagged "Pop" and "Indie Pop" on
// Discogs could only keep one. With a tag list it adds instead, joined by the list's own
// separator, and a chip already in the value reads as on.
describe('Field tag list chips', () => {
  it('adds a second genre instead of replacing the first', () => {
    const onChange = vi.fn()
    render(
      <Field
        name="genre"
        label="Genre"
        value="Pop"
        onChange={onChange}
        suggestions={['Pop', 'Indie Pop']}
        tagList={GENRE_TAGS}
      />,
    )
    expect(screen.getByTestId('chip-Pop')).toHaveAttribute('data-state', 'on')
    fireEvent.click(screen.getByTestId('chip-Indie Pop'))
    expect(onChange).toHaveBeenCalledWith('Pop, Indie Pop')
  })
})

// The label used to wrap the input together with the { } menu button and the chips, so a
// screen reader announced "Genre Pop Indie Pop" for the field: the name has to be the
// label alone, and the chips stay separate controls.
describe('Field accessible name', () => {
  it('names the input by its label only, not by the chips and menu around it', () => {
    render(
      <Field
        name="genre"
        label="Genre"
        value="Pop"
        onChange={() => {}}
        suggestions={['Pop', 'Indie Pop']}
        tagList={GENRE_TAGS}
        insertSources={[{ key: 'artist', label: 'Artist', value: 'Alex' }]}
      />,
    )
    expect(screen.getByRole('textbox', { name: 'Genre' })).toBe(screen.getByTestId('field-genre'))
  })
})

// An empty required field is not a mistake the user made, so it must not be announced as
// "invalid entry"; and the amber dot that marks it is purely visual. Assistive tech needs
// the same two facts the dot gives: the field is required, and it still blocks converting.
describe('Field required state', () => {
  it('announces a required field as required, not as invalid', () => {
    render(<Field name="artist" label="Artist" value="Alex" onChange={() => {}} required />)
    const input = screen.getByTestId('field-artist')
    expect(input).toHaveAttribute('aria-required', 'true')
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(input).not.toHaveAccessibleDescription()
  })

  it('explains an empty required field in words, not only with the amber dot', () => {
    render(<Field name="artist" label="Artist" value="" onChange={() => {}} required invalid />)
    const input = screen.getByTestId('field-artist')
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(input).toHaveAccessibleDescription('Required: fill it in before converting')
  })
})

describe('Field cleaned note', () => {
  // A cleaned field and a field a release rewrote go back the same way: one arrow, with
  // what the clean-up changed in its tooltip instead of a second line of text under the box.
  it('puts the clean-up reasons on the restore arrow instead of a line under the field', () => {
    render(
      <Field
        name="title"
        label="Title"
        value="Alpha"
        onChange={vi.fn()}
        restore={{ value: 'Alpha ', reasons: 'removed a trailing space', onRestore: vi.fn() }}
      />,
    )
    expect(screen.getByTestId('field-restore-title')).toHaveAccessibleDescription(
      'removed a trailing space',
    )
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => screen.getByTestId('field-restore-title').focus())
    expect(screen.getByRole('tooltip')).toHaveTextContent('removed a trailing space')
    expect(screen.queryByTestId('field-cleaned-title')).toBeNull()
  })
})

describe('Field restore arrow', () => {
  // The arrow puts back a value the DJ cannot see in the box any more; naming it on the
  // button lets them know what they get before pressing.
  it('names the value it puts back', () => {
    render(
      <Field
        name="title"
        label="Title"
        value="Release Title"
        onChange={vi.fn()}
        restore={{ value: 'Supercool (Original Mix)', onRestore: vi.fn() }}
      />,
    )
    expect(screen.getByTestId('field-restore-title')).toHaveAccessibleName(
      'Restore · Supercool (Original Mix)',
    )
  })

  it('hands the click to the editor, which owns the Undo step', () => {
    const onRestore = vi.fn()
    const onChange = vi.fn()
    render(
      <Field
        name="title"
        label="Title"
        value="Release Title"
        onChange={onChange}
        restore={{ value: 'My Title', onRestore }}
      />,
    )
    fireEvent.click(screen.getByTestId('field-restore-title'))
    expect(onRestore).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  // The box shows what the track holds: a restore that wrote nothing (the clean-up was
  // already undone elsewhere) must not leave a value in the box the track does not have.
  it('shows the previous value only once the editor has written it', () => {
    const restore = { value: 'My Title', onRestore: vi.fn() }
    const { rerender } = render(
      <Field
        name="title"
        label="Title"
        value="Release Title"
        onChange={vi.fn()}
        restore={restore}
      />,
    )
    fireEvent.click(screen.getByTestId('field-restore-title'))
    expect(screen.getByTestId('field-title')).toHaveValue('Release Title')
    rerender(
      <Field name="title" label="Title" value="My Title" onChange={vi.fn()} restore={restore} />,
    )
    expect(screen.getByTestId('field-title')).toHaveValue('My Title')
  })

  // The field menu lists the restore with the rest of the field's actions, so on a field
  // that has one the arrow would only be one more Tab stop.
  it('stays out of the tab order on a field whose menu restores it', () => {
    render(
      <Field
        name="title"
        label="Title"
        value="Release Title"
        onChange={vi.fn()}
        insertSources={[]}
        restore={{ value: 'My Title', onRestore: vi.fn() }}
      />,
    )
    expect(screen.getByTestId('field-restore-title')).toHaveAttribute('tabindex', '-1')
  })

  // Tab walks the fields alone, so a form of twenty fields is not sixty stops. Year, Genre,
  // Key, BPM and the rest have no menu, and the arrow is still a click away.
  it('stays out of the tab order on a field without a menu', () => {
    render(
      <Field
        name="genre"
        label="Genre"
        value="Electronic"
        onChange={vi.fn()}
        restore={{ value: 'House', onRestore: vi.fn() }}
      />,
    )
    expect(screen.getByTestId('field-restore-genre')).toHaveAttribute('tabindex', '-1')
  })

  // The same action from the menu leaves focus in the field; the arrow unmounts once the
  // value is back and must not drop focus on the page body.
  it('leaves focus in the field after restoring', () => {
    render(
      <Field
        name="title"
        label="Title"
        value="Release Title"
        onChange={vi.fn()}
        restore={{ value: 'My Title', onRestore: vi.fn() }}
      />,
    )
    fireEvent.click(screen.getByTestId('field-restore-title'))
    expect(screen.getByTestId('field-title')).toHaveFocus()
  })

  // The editor offers the arrow only while the field still holds what the release wrote.
  // Text typed and not yet committed must neither take the arrow away on the press nor be
  // written over the restored value once its pause runs out.
  it('restores over text still in its pause', () => {
    vi.useFakeTimers()
    const RELEASE = 'Release Title'
    function Editor() {
      const [value, setValue] = useState(RELEASE)
      return (
        <Field
          name="title"
          label="Title"
          value={value}
          onChange={setValue}
          restore={
            value === RELEASE
              ? { value: 'My Title', onRestore: () => setValue('My Title') }
              : undefined
          }
        />
      )
    }
    render(<Editor />)
    const input = screen.getByTestId('field-title') as HTMLInputElement
    input.focus()
    fireEvent.change(input, { target: { value: 'Release Titlex' } })
    const arrow = screen.getByTestId('field-restore-title')
    if (fireEvent.mouseDown(arrow)) act(() => input.blur())
    if (screen.queryByTestId('field-restore-title')) fireEvent.click(arrow)
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(input.value).toBe('My Title')
    vi.useRealTimers()
  })

  // The box of a year or a BPM keeps room for its arrow from the start, so nothing around it
  // moves when the arrow comes and no field after it on the row is covered.
  it('keeps the arrow of a short box inside it', () => {
    const onRestore = vi.fn()
    render(
      <Field
        name="year"
        label="Year"
        value="2018"
        width="short"
        onChange={vi.fn()}
        restore={{ value: '2017', onRestore }}
      />,
    )
    const arrow = screen.getByTestId('field-restore-year')
    expect(screen.getByTestId('field-column-year')).toContainElement(arrow)
    expect(screen.getByTestId('field-year')).toHaveAccessibleName('Year')
    fireEvent.click(arrow)
    expect(onRestore).toHaveBeenCalledTimes(1)
  })

  it('draws no arrow on a field with nothing to restore', () => {
    render(<Field name="title" label="Title" value="Release Title" onChange={vi.fn()} />)
    expect(screen.queryByTestId('field-restore-title')).toBeNull()
  })

  // A release that emptied a field leaves nothing to insert or format, but the menu must
  // still open, since it lists the restore with the rest of the field's actions.
  it('keeps the field menu on an empty field that can be restored', () => {
    render(
      <Field
        name="title"
        label="Title"
        value=""
        onChange={vi.fn()}
        insertSources={[]}
        restore={{ value: 'My Title', onRestore: vi.fn() }}
      />,
    )
    expect(screen.getByTestId('field-insert-title')).toBeInTheDocument()
  })
})

// Across a selection, "Multiple values" was only the placeholder, which a screen reader
// drops as soon as the field is focused, so an empty field read as "no value on any track"
// and typing into it looked harmless while it overwrites every track's own value.
describe('Field mixed values', () => {
  it('describes a field whose tracks disagree as holding multiple values', () => {
    render(<Field name="genre" label="Genre" value="" onChange={() => {}} mixed />)
    expect(screen.getByTestId('field-genre')).toHaveAccessibleDescription('Multiple values')
  })

  it('does not overwrite every selected track when tabbing out of a mixed field without typing', () => {
    const onChange = vi.fn()
    render(<Field name="artist" label="Artist" value="" onChange={onChange} mixed />)
    const input = screen.getByTestId('field-artist')

    fireEvent.focus(input)
    fireEvent.blur(input)

    expect(onChange).not.toHaveBeenCalled()
  })

  it('moves on with Enter without writing anything when nothing was typed', () => {
    const onChange = vi.fn()
    render(
      <div>
        <Field name="artist" label="Artist" value="" onChange={onChange} mixed />
        <Field name="album" label="Album" value="" onChange={() => {}} mixed />
      </div>,
    )
    const artist = screen.getByTestId('field-artist')
    artist.focus()

    fireEvent.keyDown(artist, { key: 'Enter' })

    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByTestId('field-album')).toHaveFocus()
  })

  it('still commits typed text on blur', () => {
    const onChange = vi.fn()
    render(<Field name="artist" label="Artist" value="" onChange={onChange} mixed />)
    const input = screen.getByTestId('field-artist')

    fireEvent.change(input, { target: { value: 'Daft Punk' } })
    fireEvent.blur(input)

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('Daft Punk')
  })
})

describe('Field with a bounded width', () => {
  // Short fields share a row, and the detected BPM chip belongs to the BPM box: if it sat in
  // the row it would drift under whichever field came first and read as that field's value.
  it("keeps a short field's chip under its own box, apart from the fields that follow it", () => {
    render(
      <Field
        name="bpm"
        label="BPM"
        value=""
        onChange={() => {}}
        width="short"
        suggestions={['128']}
        trailing={<input data-testid="field-key" />}
      />,
    )
    const column = screen.getByTestId('field-column-bpm')
    expect(column).toContainElement(screen.getByTestId('field-bpm'))
    expect(column).toContainElement(screen.getByTestId('chip-128'))
    expect(column).not.toContainElement(screen.getByTestId('field-key'))
  })

  // A field joined onto a row has no cell of its own in the form's label column, so its
  // label has to stay beside its box and still name it.
  it('keeps an inline field labelled by the caption beside it', () => {
    render(<Field name="key" label="Key" value="4A" onChange={() => {}} width="short" inline />)
    const input = screen.getByLabelText('Key')
    expect(input).toBe(screen.getByTestId('field-key'))
  })
})

describe('Field audio-derived suggestion', () => {
  it('names the audio as the origin so the figure does not read as a preset', () => {
    render(
      <Field
        name="bpm"
        label="BPM"
        value=""
        onChange={() => {}}
        suggestions={['134']}
        audioDerived
      />,
    )
    expect(screen.getByTestId('chip-134')).toHaveAccessibleName(/audio.*134/i)
  })

  it('keeps a value that already equals the detected figure instead of clearing the field', () => {
    const onChange = vi.fn()
    render(
      <Field
        name="bpm"
        label="BPM"
        value=""
        onChange={onChange}
        suggestions={['134']}
        audioDerived
      />,
    )
    fireEvent.click(screen.getByTestId('chip-134'))
    fireEvent.click(screen.getByTestId('chip-134'))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('134')
    expect((screen.getByTestId('field-bpm') as HTMLInputElement).value).toBe('134')
  })

  it('still toggles a genre preset off when it equals the value', () => {
    const onChange = vi.fn()
    render(
      <Field
        name="genre"
        label="Genre"
        value="House"
        onChange={onChange}
        suggestions={['House']}
      />,
    )
    fireEvent.click(screen.getByTestId('chip-House'))
    expect(onChange).toHaveBeenCalledWith('')
  })
})

// A mixed field in a multi-select showed a blank box: the values it held were only
// reachable by clicking through the rows. The chevron lists them, most common first, and
// picking one writes it to every selected track like typing it would.
describe('Field mixed values', () => {
  const values = [
    { value: 'Oliver Gil', count: 3 },
    { value: 'Aaron Sevilla', count: 1 },
  ]

  it('lists the values the selection holds with how many tracks carry each', () => {
    render(
      <Field name="artist" label="Artist" value="" mixed mixedValues={values} onChange={vi.fn()} />,
    )
    fireEvent.click(screen.getByTestId('field-values-artist'))
    const options = screen.getAllByRole('option')
    expect(options.slice(0, 2).map((o) => o.textContent)).toEqual(['Oliver Gil3', 'Aaron Sevilla1'])
  })

  // Mixed fields used to be the one place where emptying every track meant clicking row by
  // row; the list ends with an explicit way to blank them all at once.
  it('ends the list with a clear-in-all option that writes an empty value', () => {
    const onChange = vi.fn()
    render(
      <Field
        name="artist"
        label="Artist"
        value=""
        mixed
        mixedValues={values}
        onChange={onChange}
      />,
    )
    fireEvent.click(screen.getByTestId('field-values-artist'))
    fireEvent.click(screen.getByTestId('field-values-clear-artist'))
    expect(onChange).toHaveBeenCalledWith('')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  // A listbox may only hold options; a separator inside it is read by VoiceOver as one
  // more item, so the line before Clear in all is drawn but not announced.
  it('keeps the line before clear-in-all out of the listbox items', () => {
    render(
      <Field name="artist" label="Artist" value="" mixed mixedValues={values} onChange={vi.fn()} />,
    )
    fireEvent.click(screen.getByTestId('field-values-artist'))
    const listbox = screen.getByRole('listbox')
    expect(within(listbox).queryAllByRole('separator')).toHaveLength(0)
    expect(within(listbox).getAllByRole('option')).toHaveLength(values.length + 1)
  })

  it('marks the values list as a dropdown menu so keyboard focus fills the row like a native menu', () => {
    render(
      <Field name="artist" label="Artist" value="" mixed mixedValues={values} onChange={vi.fn()} />,
    )
    fireEvent.click(screen.getByTestId('field-values-artist'))
    expect(screen.getByRole('listbox')).toHaveAttribute('data-menu')
  })

  it('writes the picked value and closes the list', () => {
    const onChange = vi.fn()
    render(
      <Field
        name="artist"
        label="Artist"
        value=""
        mixed
        mixedValues={values}
        onChange={onChange}
      />,
    )
    fireEvent.click(screen.getByTestId('field-values-artist'))
    fireEvent.click(screen.getByRole('option', { name: /Aaron Sevilla/ }))
    expect(onChange).toHaveBeenCalledWith('Aaron Sevilla')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('offers no list when the field is not mixed', () => {
    render(<Field name="artist" label="Artist" value="X" onChange={vi.fn()} />)
    expect(screen.queryByTestId('field-values-artist')).toBeNull()
  })

  // Opened from the keyboard, the list left the focus on the chevron, so its values were
  // only reachable with the mouse. It takes the focus on the first value, the arrows walk
  // it like every other menu and stay away from the editor's shortcuts behind it.
  it('moves the focus into the list and walks it with the arrows, Home and End', () => {
    render(
      <Field name="artist" label="Artist" value="" mixed mixedValues={values} onChange={vi.fn()} />,
    )
    fireEvent.click(screen.getByTestId('field-values-artist'))
    const list = screen.getByTestId('field-values-artist-listbox')
    const seen = vi.fn()
    window.addEventListener('keydown', seen)
    expect(screen.getByTestId('field-values-artist-option-0')).toHaveFocus()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(screen.getByTestId('field-values-artist-option-1')).toHaveFocus()
    fireEvent.keyDown(list, { key: 'End' })
    expect(screen.getByTestId('field-values-clear-artist')).toHaveFocus()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(screen.getByTestId('field-values-artist-option-0')).toHaveFocus()
    fireEvent.keyDown(list, { key: 'ArrowUp' })
    expect(screen.getByTestId('field-values-clear-artist')).toHaveFocus()
    fireEvent.keyDown(list, { key: 'Home' })
    expect(screen.getByTestId('field-values-artist-option-0')).toHaveFocus()
    window.removeEventListener('keydown', seen)
    expect(seen).not.toHaveBeenCalled()
  })

  // Tab means the next control, not the next value: the list closes and the browser's own
  // Tab carries on from the field it hangs from, both ways. The chevron is out of the tab
  // order, so a focus left on it would be a ring the user never sees.
  it.each([
    ['Tab', false],
    ['Shift+Tab', true],
  ])('closes on %s and lets it carry on from the field', (_name, shiftKey) => {
    render(
      <Field name="artist" label="Artist" value="" mixed mixedValues={values} onChange={vi.fn()} />,
    )
    fireEvent.click(screen.getByTestId('field-values-artist'))
    const carriedOn = fireEvent.keyDown(screen.getByTestId('field-values-artist-listbox'), {
      key: 'Tab',
      shiftKey,
    })
    expect(carriedOn).toBe(true)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByTestId('field-artist')).toHaveFocus()
  })

  // Opened with ↓ from the text, the list hands the caret back where the user was typing
  // when it closes, as the field's insert menu does.
  it('gives the focus back to the field when Escape closes the list', () => {
    render(
      <Field name="artist" label="Artist" value="" mixed mixedValues={values} onChange={vi.fn()} />,
    )
    const input = screen.getByTestId('field-artist')
    input.focus()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(screen.getByTestId('field-values-artist-option-0'), { key: 'Escape' })
    expect(input).toHaveFocus()
  })

  it('gives the focus back to the field when a value is picked', () => {
    render(
      <Field name="artist" label="Artist" value="" mixed mixedValues={values} onChange={vi.fn()} />,
    )
    const input = screen.getByTestId('field-artist')
    input.focus()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.click(screen.getByTestId('field-values-artist-option-0'))
    expect(input).toHaveFocus()
  })

  // Coming back from its own list is not a new visit: a value picked there is the DJ's
  // choice, so emptying the field after it clears the selection instead of taking the pick back.
  it('does not take a picked value back when the field is emptied after the list closes', () => {
    const onChange = vi.fn()
    const onRevert = vi.fn(() => true)
    render(
      <Field
        name="artist"
        label="Artist"
        value=""
        mixed
        mixedValues={values}
        onChange={onChange}
        onRevert={onRevert}
      />,
    )
    const input = screen.getByTestId('field-artist')
    input.focus()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.click(screen.getByTestId('field-values-artist-option-0'))
    fireEvent.change(input, { target: { value: 'x' } })
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)
    expect(onRevert).not.toHaveBeenCalled()
  })

  // Escape closes the list and stops there: reaching the app's own Escape would clear the
  // track selection and unmount the editor the user was filling in.
  it('closes on Escape without letting the key reach the app', () => {
    render(
      <Field name="artist" label="Artist" value="" mixed mixedValues={values} onChange={vi.fn()} />,
    )
    fireEvent.click(screen.getByTestId('field-values-artist'))
    const seen = vi.fn()
    window.addEventListener('keydown', seen)
    fireEvent.keyDown(screen.getByTestId('field-values-artist-option-0'), { key: 'Escape' })
    window.removeEventListener('keydown', seen)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(seen).not.toHaveBeenCalled()
  })
})

describe('Field read-only', () => {
  afterEach(cleanup)

  // Quality with its Auto on shows what the next save writes; the field says so instead of
  // letting the user type a value that save would replace.
  it('cannot be typed over and says where its value comes from', () => {
    render(<Field name="quality" label="Quality" value="Good" onChange={vi.fn()} readOnly />)
    const input = screen.getByTestId('field-quality')
    expect(input).toHaveAttribute('readonly')
    expect(input).toHaveAccessibleDescription('Filled from the quality analysis')
  })

  // The quality note is false for Title or BPM over a selection, so a field that is read-only
  // for another reason brings its own words.
  it('announces the note it is given instead of the quality one', () => {
    render(
      <Field name="title" label="Title" value="" onChange={vi.fn()} readOnly readOnlyNote="Own" />,
    )
    expect(screen.getByTestId('field-title')).toHaveAccessibleDescription('Own')
  })

  // pointerenter does not bubble, so a real pointer reaches the Tooltip through the element
  // that holds it, not the input inside.
  const hoverBox = (name: string): void => {
    const box = screen.getByTestId(`field-${name}`).parentElement as HTMLElement
    for (const type of ['pointerenter', 'pointermove']) {
      box.dispatchEvent(new MouseEvent(type, { clientX: 10, clientY: 10 }))
    }
  }

  // The placeholder is cut with an ellipsis in a narrow form, so the whole text rides in a
  // tooltip, on a mixed field and on a per-track one alike.
  it.each([
    ['mixed', { mixed: true }],
    ['read-only', { readOnly: true }],
  ])('keeps the whole list of differing values in a tooltip on a %s field', (_, props) => {
    vi.useFakeTimers()
    render(
      <Field
        name="artist"
        label="Artist"
        value=""
        onChange={vi.fn()}
        placeholder="A · B · C"
        placeholderTooltip
        {...props}
      />,
    )
    hoverBox('artist')
    act(() => vi.advanceTimersByTime(400))
    expect(screen.getByRole('tooltip')).toHaveTextContent('A · B · C')
    vi.useRealTimers()
  })

  // A bare "4 values" is already all there is to say; a tooltip would only repeat it.
  it('adds no tooltip when the placeholder is only a count', () => {
    vi.useFakeTimers()
    render(
      <Field
        name="artist"
        label="Artist"
        value=""
        onChange={vi.fn()}
        mixed
        placeholder="4 values"
      />,
    )
    hoverBox('artist')
    act(() => vi.advanceTimersByTime(400))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    vi.useRealTimers()
  })
})

describe('Field direction', () => {
  it('lets an Arabic or Hebrew value run right to left, so a cut hides its end and not its start', () => {
    render(
      <Field
        name="comment"
        label="Comment"
        value="تسجيل حي من حفلة القاهرة 2026 (النسخة الكاملة)"
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByTestId('field-comment')).toHaveAttribute('dir', 'auto')
  })
})

describe('Field cut value', () => {
  const hover = (name: string): void => {
    const box = screen.getByTestId(`field-${name}`).parentElement as HTMLElement
    fireEvent.pointerEnter(box)
    box.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 10 }))
  }
  const cut = (name: string, scroll: number, client: number): void => {
    const input = screen.getByTestId(`field-${name}`)
    Object.defineProperty(input, 'scrollWidth', { configurable: true, value: scroll })
    Object.defineProperty(input, 'clientWidth', { configurable: true, value: client })
  }

  it('shows the whole value on hover when the box had to cut it, so "Ab minor / G# minor" is never left as "Ab mi…"', () => {
    vi.useFakeTimers()
    render(
      <Field
        name="key"
        label="Key"
        value="Ab minor / G# minor"
        onChange={vi.fn()}
        width="medium"
      />,
    )
    cut('key', 180, 120)
    hover('key')
    act(() => vi.advanceTimersByTime(400))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Ab minor / G# minor')
    vi.useRealTimers()
  })

  it('stays quiet over a value that fits, since repeating it adds nothing', () => {
    vi.useFakeTimers()
    render(<Field name="key" label="Key" value="8A" onChange={vi.fn()} width="medium" />)
    cut('key', 40, 120)
    hover('key')
    act(() => vi.advanceTimersByTime(400))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    vi.useRealTimers()
  })
})

describe('Field with several lines', () => {
  it('keeps the line breaks of a comment instead of gluing its lines together', () => {
    render(
      <Field
        name="comment"
        label="Comment"
        value={'Line one\nLine two'}
        onChange={vi.fn()}
        multiline
      />,
    )
    const box = screen.getByTestId('field-comment') as HTMLTextAreaElement
    expect(box.tagName).toBe('TEXTAREA')
    expect(box.value).toBe('Line one\nLine two')
  })

  it('breaks the line with Return, as a multi-line box does on macOS, and leaves moving on to Tab', () => {
    const onChange = vi.fn()
    render(
      <div>
        <Field name="comment" label="Comment" value="" onChange={onChange} multiline />
        <Field name="bpm" label="BPM" value="" onChange={vi.fn()} />
      </div>,
    )
    const box = screen.getByTestId('field-comment')
    box.focus()
    fireEvent.change(box, { target: { value: 'Cue at 1:32' } })
    expect(fireEvent.keyDown(box, { key: 'Enter' })).toBe(true)
    expect(box).toHaveFocus()
    fireEvent.blur(box)
    expect(onChange).toHaveBeenCalledWith('Cue at 1:32')
  })

  it('is reached by Enter from the field before it', () => {
    render(
      <div>
        <Field name="title" label="Title" value="" onChange={vi.fn()} />
        <Field name="comment" label="Comment" value="" onChange={vi.fn()} multiline />
      </div>,
    )
    const title = screen.getByTestId('field-title')
    title.focus()
    fireEvent.keyDown(title, { key: 'Enter' })
    expect(screen.getByTestId('field-comment')).toHaveFocus()
  })
})

describe('Field with several lines and its menu', () => {
  it('pins the { } menu to the first line, so it does not float in the middle of a long note', () => {
    render(
      <Field
        name="comment"
        label="Comment"
        value={'Line one\nLine two\nLine three'}
        onChange={vi.fn()}
        multiline
        insertSources={[{ key: 'title', label: 'Title', value: 'Song' }]}
      />,
    )
    const trigger = screen.getByTestId('field-insert-comment')
    expect(trigger).toHaveAttribute('data-first-line', 'true')
  })
})

describe('Field marked as mixed', () => {
  it('says what the mark stands for on hover and to a screen reader on the values button', () => {
    vi.useFakeTimers()
    render(
      <Field
        name="year"
        label="Year"
        value=""
        onChange={vi.fn()}
        width="short"
        mixed
        mixedValues={[
          { value: '2001', count: 1 },
          { value: '2002', count: 2 },
        ]}
        placeholder="≠"
        placeholderHint="2002 · 2001"
        placeholderTooltip
      />,
    )
    expect(screen.getByTestId('field-year')).toHaveAttribute('placeholder', '≠')
    expect(screen.getByTestId('field-values-year')).toHaveAccessibleName('Year: 2002 · 2001')
    const box = screen.getByTestId('field-year').parentElement as HTMLElement
    for (const type of ['pointerenter', 'pointermove']) {
      box.dispatchEvent(new MouseEvent(type, { clientX: 10, clientY: 10 }))
    }
    act(() => vi.advanceTimersByTime(400))
    expect(screen.getByRole('tooltip')).toHaveTextContent('2002 · 2001')
    vi.useRealTimers()
  })
})

// A field typed back to what it held is no edit: committing it anyway left a ⌘Z step that
// changes nothing and threw away the redo the DJ still had.
describe('Field typed back to its value', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('commits nothing when the text goes back to what the field held', () => {
    const onChange = vi.fn()
    render(<Field name="artist" label="Artist" value="Alpha" onChange={onChange} />)
    const input = screen.getByTestId('field-artist')

    fireEvent.change(input, { target: { value: 'Alphax' } })
    fireEvent.change(input, { target: { value: 'Alpha' } })
    act(() => vi.advanceTimersByTime(200))

    expect(onChange).not.toHaveBeenCalled()
  })

  // Three tracks with three artists show a blank box. Typing in it writes every track after
  // the pause; deleting it again used to write that blank over all three, wiping the artists
  // the DJ never meant to touch. Emptied, the box takes back what it wrote instead.
  it('takes back its write instead of emptying every track when a mixed field is typed and emptied again', () => {
    const onChange = vi.fn()
    const onRevert = vi.fn()
    const { rerender } = render(
      <Field name="artist" label="Artist" value="" mixed onChange={onChange} onRevert={onRevert} />,
    )
    const input = screen.getByTestId('field-artist')

    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'x' } })
    act(() => vi.advanceTimersByTime(200))
    expect(onChange).toHaveBeenCalledWith('x')
    rerender(
      <Field
        name="artist"
        label="Artist"
        value="x"
        mixed={false}
        onChange={onChange}
        onRevert={onRevert}
      />,
    )
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)

    expect(onRevert).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalledWith('')
  })

  // Clear in all is the DJ asking for the blank on every track: a later emptied draft in the
  // same visit keeps that choice instead of bringing back the values they cleared.
  it('keeps a chosen Clear in all when the draft typed after it is emptied', () => {
    const onChange = vi.fn()
    const onRevert = vi.fn()
    const values = [
      { value: 'Alpha', count: 1 },
      { value: 'Beta', count: 1 },
    ]
    const { rerender } = render(
      <Field
        name="artist"
        label="Artist"
        value=""
        mixed
        mixedValues={values}
        onChange={onChange}
        onRevert={onRevert}
      />,
    )
    const input = screen.getByTestId('field-artist')

    fireEvent.focus(input)
    fireEvent.click(screen.getByTestId('field-values-artist'))
    fireEvent.click(screen.getByTestId('field-values-clear-artist'))
    expect(onChange).toHaveBeenLastCalledWith('')
    rerender(
      <Field name="artist" label="Artist" value="" onChange={onChange} onRevert={onRevert} />,
    )
    fireEvent.change(input, { target: { value: 'y' } })
    act(() => vi.advanceTimersByTime(200))
    rerender(
      <Field name="artist" label="Artist" value="y" onChange={onChange} onRevert={onRevert} />,
    )
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)

    expect(onChange).toHaveBeenLastCalledWith('')
    expect(onChange).toHaveBeenCalledTimes(3)
    expect(onRevert).not.toHaveBeenCalled()
  })

  // The list opened with a click on the chevron, before the box was ever focused. Escape
  // lands the focus in the box for the first time, so it is a visit like any other: a draft
  // written on a pause and emptied again is taken back, not written blank over every track.
  it('takes back a typed write emptied again after the list opened from the chevron closes', () => {
    const onChange = vi.fn()
    const onRevert = vi.fn(() => true)
    render(
      <Field
        name="artist"
        label="Artist"
        value=""
        mixed
        mixedValues={[
          { value: 'Alpha', count: 1 },
          { value: 'Beta', count: 1 },
        ]}
        onChange={onChange}
        onRevert={onRevert}
      />,
    )
    const input = screen.getByTestId('field-artist')

    fireEvent.click(screen.getByTestId('field-values-artist'))
    fireEvent.keyDown(screen.getByTestId('field-values-artist-option-0'), { key: 'Escape' })
    expect(input).toHaveFocus()
    fireEvent.change(input, { target: { value: 'x' } })
    act(() => vi.advanceTimersByTime(200))
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)

    expect(onRevert).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalledWith('')
  })

  // The write may no longer be the newest step to take back. Then the tracks still hold
  // what the pause wrote, and a blank box would claim they had been emptied.
  it('shows what the tracks hold again when its write could not be taken back', () => {
    const onChange = vi.fn()
    const onRevert = vi.fn(() => false)
    const { rerender } = render(
      <Field name="artist" label="Artist" value="" mixed onChange={onChange} onRevert={onRevert} />,
    )
    const input = screen.getByTestId('field-artist') as HTMLInputElement

    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'x' } })
    act(() => vi.advanceTimersByTime(200))
    rerender(
      <Field
        name="artist"
        label="Artist"
        value="x"
        mixed={false}
        onChange={onChange}
        onRevert={onRevert}
      />,
    )
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)

    expect(onRevert).toHaveBeenCalledTimes(1)
    expect(input.value).toBe('x')
  })

  it('still empties a field the tracks agreed on when the DJ deletes it', () => {
    const onChange = vi.fn()
    const onRevert = vi.fn()
    render(
      <Field name="artist" label="Artist" value="Alpha" onChange={onChange} onRevert={onRevert} />,
    )
    const input = screen.getByTestId('field-artist')

    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)

    expect(onChange).toHaveBeenCalledWith('')
    expect(onRevert).not.toHaveBeenCalled()
  })
})

// The form is filled from the keyboard: Return and Tab walk the text fields, and the
// buttons inside a box are reached from the box itself, so they never cost a stop.
describe('Field keyboard walk', () => {
  // The Compilation checkbox sits between Album and Year: a Return that landed on it left
  // the DJ on a box that takes no text, and the next Return did nothing.
  it('carries Return from Album past the Compilation checkbox to Year', () => {
    render(
      <div>
        <Field name="album" label="Album" value="" onChange={vi.fn()} />
        <input type="checkbox" data-testid="field-compilation" />
        <Field name="year" label="Year" value="" onChange={vi.fn()} />
      </div>,
    )
    const album = screen.getByTestId('field-album')
    album.focus()
    fireEvent.keyDown(album, { key: 'Enter' })
    expect(screen.getByTestId('field-year')).toHaveFocus()
  })

  // Only boxes that take text are stops for Return: a slider or a choice named field-… would
  // leave the DJ on a control that the next Return cannot fill.
  it.each(['range', 'radio'])('carries Return past a %s input to the next text box', (type) => {
    render(
      <div>
        <Field name="album" label="Album" value="" onChange={vi.fn()} />
        <input type={type} data-testid="field-other" />
        <Field name="year" label="Year" value="" onChange={vi.fn()} />
      </div>,
    )
    const album = screen.getByTestId('field-album')
    album.focus()
    fireEvent.keyDown(album, { key: 'Enter' })
    expect(screen.getByTestId('field-year')).toHaveFocus()
  })

  it('keeps the buttons inside the boxes out of the tab order', () => {
    render(
      <div>
        <Field
          name="title"
          label="Title"
          value="Song"
          onChange={vi.fn()}
          insertSources={[{ key: 'artist', label: 'Artist', value: 'Alex' }]}
          formatAction={{ onApply: vi.fn(), disabled: false }}
          restore={{ value: 'Old', onRestore: vi.fn() }}
        />
        <Field
          name="artist"
          label="Artist"
          value=""
          mixed
          mixedValues={[{ value: 'A', count: 2 }]}
          onChange={vi.fn()}
        />
      </div>,
    )
    for (const id of [
      'field-insert-title',
      'field-format-title',
      'field-restore-title',
      'field-values-artist',
    ])
      expect(screen.getByTestId(id)).toHaveAttribute('tabindex', '-1')
  })

  // Out of the tab order, the field menu needs its own key: ↓ with the caret at the end of
  // the text, as a macOS combo box opens its list. ⌥↓ stays the step to the next track.
  it('opens the field menu with Down at the end of the text and puts the focus on its first item', () => {
    render(
      <Field
        name="title"
        label="Title"
        value="Song"
        onChange={vi.fn()}
        insertSources={[{ key: 'artist', label: 'Artist', value: 'Alex' }]}
      />,
    )
    const title = screen.getByTestId('field-title') as HTMLInputElement
    title.focus()
    title.setSelectionRange(4, 4)
    const carriedOn = fireEvent.keyDown(title, { key: 'ArrowDown' })
    expect(carriedOn).toBe(false)
    const menu = screen.getByTestId('field-insert-menu')
    expect(within(menu).getAllByRole('menuitem')[0]).toHaveFocus()
  })

  it('opens the values list of a mixed field with Down', () => {
    render(
      <Field
        name="artist"
        label="Artist"
        value=""
        mixed
        mixedValues={[{ value: 'Oliver Gil', count: 3 }]}
        onChange={vi.fn()}
      />,
    )
    const artist = screen.getByTestId('field-artist')
    artist.focus()
    fireEvent.keyDown(artist, { key: 'ArrowDown' })
    expect(screen.getByTestId('field-values-artist-listbox')).toBeInTheDocument()
    expect(screen.getByTestId('field-values-artist-option-0')).toHaveFocus()
  })

  // Opening the list moves the focus off the box, and that blur wrote the half-typed «Fo»
  // over every selected track before the DJ had finished the word.
  it('does not open the values list of a mixed field over text still being typed', () => {
    const onChange = vi.fn()
    render(
      <Field
        name="album"
        label="Album"
        value=""
        mixed
        mixedValues={[
          { value: 'Foo', count: 3 },
          { value: 'Bar', count: 2 },
        ]}
        onChange={onChange}
      />,
    )
    const album = screen.getByTestId('field-album')
    album.focus()
    fireEvent.change(album, { target: { value: 'Fo' } })
    fireEvent.keyDown(album, { key: 'ArrowDown' })
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByTestId('field-values-album-listbox')).toBeNull()
    expect(album).toHaveFocus()
  })

  // Mid-text, ↓ is the caret's own move to the end of the line.
  it('leaves Down to the caret when it is not at the end of the text', () => {
    render(
      <Field
        name="title"
        label="Title"
        value="Song"
        onChange={vi.fn()}
        insertSources={[{ key: 'artist', label: 'Artist', value: 'Alex' }]}
      />,
    )
    const title = screen.getByTestId('field-title') as HTMLInputElement
    title.focus()
    title.setSelectionRange(2, 2)
    expect(fireEvent.keyDown(title, { key: 'ArrowDown' })).toBe(true)
    expect(screen.queryByTestId('field-insert-menu')).toBeNull()
  })

  // With nothing to open, ↓ keeps its own meaning in the box, so the field must not swallow it.
  it('leaves Down alone on a field with nothing to open', () => {
    render(<Field name="year" label="Year" value="2018" onChange={vi.fn()} />)
    const year = screen.getByTestId('field-year')
    year.focus()
    expect(fireEvent.keyDown(year, { key: 'ArrowDown' })).toBe(true)
  })

  // In a note of several lines ↓ walks the lines.
  it('leaves Down to the lines of a multi-line field before the end of its text', () => {
    render(
      <Field
        name="comment"
        label="Comment"
        value={'Line one\nLine two'}
        multiline
        onChange={vi.fn()}
        insertSources={[{ key: 'title', label: 'Title', value: 'Song' }]}
      />,
    )
    const comment = screen.getByTestId('field-comment') as HTMLTextAreaElement
    comment.focus()
    comment.setSelectionRange(8, 8)
    expect(fireEvent.keyDown(comment, { key: 'ArrowDown' })).toBe(true)
    expect(screen.queryByTestId('field-insert-menu')).toBeNull()
  })

  // Tab only walks the fields, so the Comment's menu needs ↓ like a one-line box; past the
  // last line there are no lines left for ↓ to walk.
  it('opens the menu of a multi-line field with Down at the end of all its text', () => {
    render(
      <Field
        name="comment"
        label="Comment"
        value={'Line one\nLine two'}
        multiline
        onChange={vi.fn()}
        insertSources={[{ key: 'title', label: 'Title', value: 'Song' }]}
      />,
    )
    const comment = screen.getByTestId('field-comment') as HTMLTextAreaElement
    comment.focus()
    comment.setSelectionRange(17, 17)
    expect(fireEvent.keyDown(comment, { key: 'ArrowDown' })).toBe(false)
    const menu = screen.getByTestId('field-insert-menu')
    expect(within(menu).getAllByRole('menuitem')[0]).toHaveFocus()
  })

  // Year, Genre, Key or BPM have no menu, and the arrow is out of the tab order, so without
  // ↓ a restore was out of reach of the keyboard.
  it('moves the focus to the restore arrow with Down at the end of a field without a menu', () => {
    render(
      <Field
        name="year"
        label="Year"
        value="2018"
        width="short"
        onChange={vi.fn()}
        restore={{ value: '2016', onRestore: vi.fn() }}
      />,
    )
    const year = screen.getByTestId('field-year') as HTMLInputElement
    year.focus()
    year.setSelectionRange(4, 4)
    expect(fireEvent.keyDown(year, { key: 'ArrowDown' })).toBe(false)
    expect(screen.getByTestId('field-restore-year')).toHaveFocus()
  })

  it('leaves Down to the caret before the end of a field with a restore arrow', () => {
    render(
      <Field
        name="genre"
        label="Genre"
        value="House"
        onChange={vi.fn()}
        restore={{ value: 'Techno', onRestore: vi.fn() }}
      />,
    )
    const genre = screen.getByTestId('field-genre') as HTMLInputElement
    genre.focus()
    genre.setSelectionRange(2, 2)
    expect(fireEvent.keyDown(genre, { key: 'ArrowDown' })).toBe(true)
    expect(genre).toHaveFocus()
  })

  // Moving the focus off the box writes what is typed, which can take the arrow away before
  // it is pressed; the text is written first, on its pause or Return.
  it('keeps the focus in the box over text still being typed', () => {
    render(
      <Field
        name="genre"
        label="Genre"
        value="House"
        onChange={vi.fn()}
        restore={{ value: 'Techno', onRestore: vi.fn() }}
      />,
    )
    const genre = screen.getByTestId('field-genre')
    genre.focus()
    fireEvent.change(genre, { target: { value: 'Hou' } })
    fireEvent.keyDown(genre, { key: 'ArrowDown' })
    expect(genre).toHaveFocus()
  })

  // Escape goes back to the box and stops there: reaching the app's own Escape would clear
  // the selection and close the editor.
  it.each(['Escape', 'ArrowUp'])(
    'brings the focus back to the field with %s from the arrow',
    (key) => {
      render(
        <Field
          name="genre"
          label="Genre"
          value="House"
          onChange={vi.fn()}
          restore={{ value: 'Techno', onRestore: vi.fn() }}
        />,
      )
      const genre = screen.getByTestId('field-genre')
      genre.focus()
      fireEvent.keyDown(genre, { key: 'ArrowDown' })
      const seen = vi.fn()
      window.addEventListener('keydown', seen)
      fireEvent.keyDown(screen.getByTestId('field-restore-genre'), { key })
      window.removeEventListener('keydown', seen)
      expect(genre).toHaveFocus()
      expect(seen).not.toHaveBeenCalled()
    },
  )

  it('restores the value when Return presses the focused arrow', () => {
    const onRestore = vi.fn()
    render(
      <Field
        name="genre"
        label="Genre"
        value="House"
        onChange={vi.fn()}
        restore={{ value: 'Techno', onRestore }}
      />,
    )
    const genre = screen.getByTestId('field-genre')
    genre.focus()
    fireEvent.keyDown(genre, { key: 'ArrowDown' })
    const arrow = screen.getByTestId('field-restore-genre')
    expect(arrow.tagName).toBe('BUTTON')
    fireEvent.click(arrow)
    expect(onRestore).toHaveBeenCalledTimes(1)
    expect(genre).toHaveFocus()
  })

  it.each([
    ['Option', { altKey: true }],
    ['Command', { metaKey: true }],
    ['Shift', { shiftKey: true }],
    ['an IME composing', { isComposing: true }],
  ])('leaves Down alone with %s', (_name, extra) => {
    render(
      <Field
        name="title"
        label="Title"
        value="Song"
        onChange={vi.fn()}
        insertSources={[{ key: 'artist', label: 'Artist', value: 'Alex' }]}
      />,
    )
    const title = screen.getByTestId('field-title')
    title.focus()
    fireEvent.keyDown(title, { key: 'ArrowDown', ...extra })
    expect(screen.queryByTestId('field-insert-menu')).toBeNull()
  })
})

describe('Field format braces', () => {
  // A disabled button takes no hover and no focus, so the DJ never learnt why the braces
  // were off. They stay reachable, do nothing, and say the reason.
  it('says why they are off instead of going dead', () => {
    const onApply = vi.fn()
    render(
      <Field
        name="title"
        label="Title"
        value="(B2) Song"
        onChange={vi.fn()}
        formatAction={{ onApply, disabled: true, disabledReason: 'Already formatted' }}
      />,
    )
    const braces = screen.getByTestId('field-format-title')
    expect(braces).toHaveAttribute('aria-disabled', 'true')
    expect(braces).not.toHaveAttribute('disabled')
    fireEvent.click(braces)
    expect(onApply).not.toHaveBeenCalled()
    act(() => braces.focus())
    expect(braces).toHaveAccessibleDescription('Already formatted')
  })
})

// ↓ at the end of a mixed field opens its values list from the keyboard, and a keystroke
// expects its answer on the next frame: no pop there. The click on the chevron keeps it.
describe('Field values list entrance', () => {
  const values = [
    { value: 'Oliver Gil', count: 3 },
    { value: 'Aaron Sevilla', count: 1 },
  ]

  it('opens without the pop when ↓ at the end of the text opened it', () => {
    render(
      <Field name="artist" label="Artist" value="" mixed mixedValues={values} onChange={vi.fn()} />,
    )
    fireEvent.keyDown(screen.getByTestId('field-artist'), { key: 'ArrowDown' })
    expect(screen.getByTestId('field-values-artist-listbox')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click on the chevron opened it', () => {
    render(
      <Field name="artist" label="Artist" value="" mixed mixedValues={values} onChange={vi.fn()} />,
    )
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('field-values-artist'))
    expect(screen.getByTestId('field-values-artist-listbox')).toHaveAttribute('data-bare', 'false')
  })
})

// A short code box or a catalogue number is not prose: the red squiggle under a valid
// label code or ISRC reads as an error.
describe('Field spellcheck', () => {
  it('turns it off for a bounded width box', () => {
    render(<Field name="year" label="Year" value="2025" width="short" onChange={vi.fn()} />)
    expect(screen.getByTestId('field-year')).toHaveAttribute('spellcheck', 'false')
  })

  it('turns it off for catalogue number and ISRC even without a width', () => {
    render(
      <>
        <Field name="catalogNumber" label="Cat" value="X1" onChange={vi.fn()} />
        <Field name="isrc" label="ISRC" value="X2" onChange={vi.fn()} />
      </>,
    )
    expect(screen.getByTestId('field-catalogNumber')).toHaveAttribute('spellcheck', 'false')
    expect(screen.getByTestId('field-isrc')).toHaveAttribute('spellcheck', 'false')
  })

  it('leaves it to the browser for a title', () => {
    render(<Field name="title" label="Title" value="Hello" onChange={vi.fn()} />)
    expect(screen.getByTestId('field-title')).not.toHaveAttribute('spellcheck')
  })
})

describe('Field box', () => {
  const REST = ['border-[var(--color-line-strong)]', 'bg-[var(--color-field-rest)]']

  // Rows told apart by a line, with the box only under the pointer, read as cramped text and
  // not as places to write: every field shows its box, and only the title and artist go without.
  it('shows its box at rest, empty or not, and leaves the title and the artist without one', () => {
    render(
      <>
        <Field name="album" label="Album" value="" onChange={vi.fn()} />
        <Field name="year" label="Year" value="1998" onChange={vi.fn()} width="short" />
        <Field name="comment" label="Comment" value="" onChange={vi.fn()} multiline />
        <Field name="title" label="Title" value="Pray" onChange={vi.fn()} heading="title" />
        <Field name="artist" label="Artist" value="Tina" onChange={vi.fn()} heading="artist" />
      </>,
    )
    for (const name of ['album', 'year', 'comment'])
      expect(screen.getByTestId(`field-${name}`), name).toHaveClass(...REST)
    for (const name of ['title', 'artist']) {
      expect(screen.getByTestId(`field-${name}`), name).toHaveClass('border-transparent')
      for (const c of REST) expect(screen.getByTestId(`field-${name}`), name).not.toHaveClass(c)
    }
  })

  // The app's own focus ring is wide enough to reach the next field in the compact form.
  it('says it has the focus with its border and not with the ring', () => {
    render(
      <>
        <Field name="title" label="Title" value="" onChange={vi.fn()} heading="title" />
        <Field name="artist" label="Artist" value="" onChange={vi.fn()} heading="artist" />
        <Field name="album" label="Album" value="" onChange={vi.fn()} />
      </>,
    )
    for (const name of ['title', 'artist', 'album'])
      expect(screen.getByTestId(`field-${name}`), name).toHaveClass(
        'focus:border-[var(--color-accent)]',
        'focus-visible:shadow-none',
      )
  })

  it('draws the box of a field that cannot be written in dashed', () => {
    render(<Field name="quality" label="Quality" value="Good" onChange={vi.fn()} readOnly />)
    expect(screen.getByTestId('field-quality')).toHaveClass('border-dashed', ...REST)
  })
})

// A click that misses the box by a little, on the label or between chips, still writes in it.
describe('Field row', () => {
  const press = (el: Element): boolean => fireEvent.mouseDown(el, { button: 0 })
  const row = (name: string): HTMLElement =>
    screen.getByTestId(`field-${name}`).closest('[data-field-row]') as HTMLElement

  it('writes in its box wherever the row is clicked, with the caret at the end', () => {
    render(<Field name="album" label="Album" value="Pray" onChange={vi.fn()} />)
    const box = screen.getByTestId('field-album') as HTMLInputElement
    expect(press(row('album'))).toBe(false)
    expect(box).toHaveFocus()
    expect(box.selectionStart).toBe(4)
  })

  it('leaves its buttons, its chips and the menu it opens elsewhere alone', () => {
    render(
      <Field
        name="album"
        label="Album"
        value="Pray"
        onChange={vi.fn()}
        suggestions={['Pray']}
        insertSources={[{ key: 'title', label: 'Title', value: 'Song' }]}
      />,
    )
    expect(press(screen.getByTestId('chip-Pray'))).toBe(true)
    expect(press(screen.getByTestId('field-insert-album'))).toBe(true)
    fireEvent.click(screen.getByTestId('field-insert-album'))
    expect(press(screen.getByTestId('field-insert-menu'))).toBe(true)
  })

  it('answers for the field under the pointer when two share the row', () => {
    render(
      <Field
        name="bpm"
        label="BPM"
        value="134"
        onChange={vi.fn()}
        width="short"
        trailing={
          <Field name="key" label="Key" value="8A" onChange={vi.fn()} width="word" inline />
        }
      />,
    )
    press(screen.getByText('Key'))
    expect(screen.getByTestId('field-key')).toHaveFocus()
    press(row('bpm'))
    expect(screen.getByTestId('field-bpm')).toHaveFocus()
  })

  // A dashed border alone is easy to miss, so a lock says it too.
  it('wears a lock when it cannot be written in', () => {
    render(<Field name="quality" label="Quality" value="Good" onChange={vi.fn()} readOnly />)
    expect(screen.getByTestId('field-locked-quality')).toHaveAttribute('aria-hidden', 'true')
  })
})

describe('Field of several lines', () => {
  const comment = 'Samples "Night Train"\n\n1996 The copyright in this sound recording'
  const field = (
    <Field name="comment" label="Comment" value={comment} onChange={vi.fn()} multiline />
  )

  // Cut through the middle of a line it looked broken, and nothing said that it went on.
  it('ends in an ellipsis at rest when it is longer than its box, and scrolls once written in', () => {
    const heights = [
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(300),
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(150),
    ]
    render(field)
    for (const h of heights) h.mockRestore()
    const box = screen.getByTestId('field-comment')
    const cut = screen.getByTestId('field-cut-comment')
    expect(cut).toHaveAttribute('aria-hidden', 'true')
    // Figures as wide as the box draws them, and no scroll bar in it, or the lines break elsewhere.
    expect(cut).toHaveClass('absolute', 'line-clamp-7', 'tabular-nums')
    expect(box).toHaveClass('[scrollbar-width:none]')
    expect(cut.textContent).toBe(comment)
    expect(box).toHaveClass('text-transparent', 'overflow-y-hidden')
    act(() => box.focus())
    expect(screen.queryByTestId('field-cut-comment')).toBeNull()
    expect(box).not.toHaveClass('text-transparent')
    expect(box).not.toHaveClass('overflow-y-hidden')
    box.scrollTop = 40
    // Another app in front: the box blurs and is still the one written in.
    fireEvent.blur(box)
    expect(box).toHaveFocus()
    expect(box.scrollTop).toBe(40)
    expect(screen.queryByTestId('field-cut-comment')).toBeNull()
    act(() => box.blur())
    expect(box.scrollTop).toBe(0)
    expect(screen.getByTestId('field-cut-comment')).toBeInTheDocument()
  })

  it('draws nothing over a comment that fits', () => {
    render(field)
    expect(screen.queryByTestId('field-cut-comment')).toBeNull()
    expect(screen.getByTestId('field-comment')).not.toHaveClass('text-transparent')
  })
})

describe('Field in the heading', () => {
  const heading = (over: Partial<React.ComponentProps<typeof Field>> = {}) => (
    <Field name="title" label="Title" value="" onChange={vi.fn()} heading="title" {...over} />
  )

  // What the cover draws on the title's button line looks for this mark to leave it free.
  it('marks its row as the one of the title', () => {
    render(heading())
    expect(screen.getByTestId('field-title').closest('[data-field-row]')).toHaveAttribute(
      'data-heading',
      'title',
    )
  })

  it('shows its name in grey while it is empty, and keeps it as its accessible name', () => {
    render(heading())
    expect(screen.getByTestId('field-title')).toHaveAttribute('placeholder', 'Title')
    expect(screen.getByRole('textbox', { name: 'Title' })).toBeInTheDocument()
  })

  // No label is in sight there, so a bare «5 values» would not say of what.
  it('names itself beside a count of differing values, and shows the values alone', () => {
    const { rerender } = render(heading({ mixed: true, placeholder: '5 values' }))
    expect(screen.getByTestId('field-title')).toHaveAttribute('placeholder', 'Title · 5 values')
    rerender(heading({ mixed: true, placeholder: 'One · Two', placeholderTooltip: true }))
    expect(screen.getByTestId('field-title')).toHaveAttribute('placeholder', 'One · Two')
  })

  const breakInput = (inputType: string, data: string | null = null) =>
    new InputEvent('beforeinput', { inputType, data, bubbles: true, cancelable: true })

  // Typed in through the browser's own command, which is what leaves the caret after the text
  // and lets ⌘Z take the paste back.
  function insertsText(): ReturnType<typeof vi.fn> {
    const insert = vi.fn((_: string, __: boolean, text: string) => {
      const box = document.activeElement as HTMLTextAreaElement
      box.setRangeText(text, box.selectionStart, box.selectionEnd, 'end')
      fireEvent.input(box)
      return true
    })
    Object.defineProperty(document, 'execCommand', { value: insert, configurable: true })
    return insert
  }

  it.each([
    ['at the end', 'Pray\n', 'Tina Pray Mix', 9],
    ['at both ends, with their spaces', ' \r\n Pray \n\n', 'Tina Pray Mix', 9],
    ['in the middle', 'Pray \r\n  Again', 'Tina Pray Again Mix', 15],
    ['of nothing but breaks', '\n\n', 'Tina  Mix', 5],
  ])('pastes a text with breaks %s as one line, with the caret after it', (_, text, whole, at) => {
    const insert = insertsText()
    render(heading({ value: 'Tina  Mix' }))
    const title = screen.getByTestId('field-title') as HTMLTextAreaElement
    title.focus()
    title.setSelectionRange(5, 5)
    expect(fireEvent(title, breakInput('insertFromPaste', text))).toBe(false)
    expect(title).toHaveValue(whole)
    expect(title.selectionStart).toBe(at)
    for (const [command, , given] of insert.mock.calls)
      expect([command, given]).toEqual(['insertText', expect.not.stringMatching(/^\s|\s$|[\r\n]/)])
  })

  it('leaves a paste of one line to the browser', () => {
    const insert = insertsText()
    render(heading({ value: 'Tina' }))
    const title = screen.getByTestId('field-title')
    expect(fireEvent(title, breakInput('insertFromPaste', ' Pray '))).toBe(true)
    expect(insert).not.toHaveBeenCalled()
  })

  it('drops the breaks at the ends of a text that reaches the box by any other way', () => {
    render(heading())
    const title = screen.getByTestId('field-title')
    fireEvent.change(title, { target: { value: 'Pray\n' } })
    expect(title).toHaveValue('Pray')
    fireEvent.change(title, { target: { value: 'Pray ' } })
    expect(title).toHaveValue('Pray ')
  })

  it('inserts a comment of two lines as one, with the caret after it', async () => {
    const onChange = vi.fn()
    render(
      heading({
        value: 'Pray',
        onChange,
        insertSources: [{ key: 'comment', label: 'Comment', value: 'Side A\nPromo\n' }],
      }),
    )
    fireEvent.click(screen.getByTestId('field-insert-title'))
    fireEvent.click(screen.getByTestId('field-insert-option-comment'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('PraySide A Promo')
    const title = screen.getByTestId('field-title') as HTMLTextAreaElement
    await waitFor(() => expect(title).toHaveFocus())
    expect(title.selectionStart).toBe('PraySide A Promo'.length)
  })

  it.each([
    ['cleanResult', 'field-insert-option-clean'],
    ['formatResult', 'field-insert-option-title-format'],
  ])('writes no break from the %s of the menu', (prop, id) => {
    const onChange = vi.fn()
    render(heading({ value: 'Pray\nMix', onChange, insertSources: [], [prop]: 'Pray\nAgain' }))
    fireEvent.click(screen.getByTestId('field-insert-title'))
    fireEvent.click(screen.getByTestId(id))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('Pray Again')
  })

  it('wraps a long title, but Enter still moves on and no line break gets in', () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    render(
      <div>
        {heading({ onChange })}
        <Field name="artist" label="Artist" value="" onChange={vi.fn()} heading="artist" />
      </div>,
    )
    const title = screen.getByTestId('field-title')
    expect(title.tagName).toBe('TEXTAREA')
    expect(screen.getByTestId('field-artist').tagName).toBe('INPUT')
    title.focus()
    fireEvent.change(title, { target: { value: 'Pray\nW.I.P.' } })
    expect(title).toHaveValue('Pray W.I.P.')
    for (const inputType of ['insertLineBreak', 'insertParagraph'])
      expect(fireEvent(title, breakInput(inputType)), inputType).toBe(false)
    expect(fireEvent(title, breakInput('insertText', 'a'))).toBe(true)
    // A Return with a modifier may be a command of the app, so the key itself goes on.
    for (const held of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey'])
      expect(fireEvent.keyDown(title, { key: 'Enter', [held]: true }), held).toBe(true)
    fireEvent.keyDown(title, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('Pray W.I.P.')
    expect(screen.getByTestId('field-artist')).toHaveFocus()
    vi.useRealTimers()
  })

  // Two lines are kept for every title, so a longer one says it goes on and gives it all on hover.
  it('tells of a title longer than its two lines and shows it whole on hover', () => {
    vi.useFakeTimers()
    const heights = [
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(72),
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(52),
    ]
    const whole = 'Tina Cousins - Pray (W.I.P. In The Church Mix) [Remastered Extended Version]'
    render(heading({ value: whole }))
    expect(screen.getByTestId('field-cut-title')).toHaveAttribute('aria-hidden', 'true')
    const box = screen.getByTestId('field-title').parentElement as HTMLElement
    fireEvent.pointerEnter(box)
    box.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 10 }))
    act(() => vi.advanceTimersByTime(400))
    expect(screen.getByRole('tooltip')).toHaveTextContent(whole)
    for (const h of heights) h.mockRestore()
    vi.useRealTimers()
  })

  // Several long titles of a selection were cut at the second line with nothing to say so.
  it('tells of differing titles longer than its two lines too', () => {
    const heights = [
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(72),
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(52),
    ]
    const whole = 'Pray (W.I.P. In The Church Mix) · Mysterious Times · Forever'
    render(heading({ mixed: true, placeholder: whole, placeholderTooltip: true }))
    expect(screen.getByTestId('field-cut-title')).toHaveTextContent(whole)
    for (const h of heights) h.mockRestore()
  })

  // The artist and everything under it stay where they are from one track to the next.
  it('keeps the room of two lines for a short title as for a long one', () => {
    const inFlow = (row: Element) =>
      [row, ...row.querySelectorAll('*')]
        .filter((e) => !e.closest('.absolute, .sr-only'))
        .map((e) =>
          `${e.tagName} ${e.className}`
            .replace(/(\S*text-transparent|overflow-y-hidden)/g, '')
            .trim(),
        )
    const { rerender } = render(heading({ value: 'Pray' }))
    const row = screen.getByTestId('field-title').closest('[data-field-row]') as HTMLElement
    const short = inFlow(row)
    // Its buttons, two lines of 24 px, the padding and the border.
    expect(row).toHaveClass('min-h-[78px]')
    const heights = [
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(72),
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(52),
    ]
    rerender(heading({ value: 'Tina Cousins - Pray (W.I.P. In The Church Mix) [Extended]' }))
    for (const h of heights) h.mockRestore()
    expect(screen.getByTestId('field-cut-title')).toBeInTheDocument()
    expect(inFlow(row)).toEqual(short)
  })

  it('says nothing of a title that fits', () => {
    render(heading({ value: 'Pray' }))
    expect(screen.queryByTestId('field-cut-title')).toBeNull()
  })

  it('keeps the required mark, the restore arrow, the menu and the braces', () => {
    render(
      heading({
        invalid: true,
        required: true,
        restore: { value: 'Pray', onRestore: vi.fn() },
        insertSources: [{ key: 'artist', label: 'Artist', value: 'Tina' }],
        formatAction: { onApply: vi.fn(), disabled: false },
      }),
    )
    for (const id of ['required', 'restore', 'insert', 'format'])
      expect(screen.getByTestId(`field-${id}-title`)).toBeInTheDocument()
    expect(screen.getByTestId('field-title')).toHaveAccessibleDescription()
  })
})
