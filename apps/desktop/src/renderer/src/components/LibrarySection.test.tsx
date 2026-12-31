// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { hoverTooltip } from '../test/tooltip'
import { type LibraryRow, LibrarySection } from './LibrarySection'

beforeAll(() => i18n.changeLanguage('es'))
afterEach(cleanup)

function row(over: Partial<LibraryRow> = {}): LibraryRow {
  return {
    id: 'appleMusic',
    name: 'Música',
    format: 'FLAC 44,1 kHz',
    verdict: 'here',
    comparable: true,
    comparison: <div data-testid="comparison">numbers</div>,
    comparisonOpen: false,
    onToggleComparison: vi.fn(),
    ...over,
  }
}

function mount(
  props: Partial<Parameters<typeof LibrarySection>[0]> = {},
  only: Partial<LibraryRow> = {},
) {
  const single = row(only)
  render(<LibrarySection open onToggle={() => {}} rows={[single]} {...props} />)
  return { onToggleComparison: single.onToggleComparison }
}

// A second copy in another state keeps each row's own pill: a state every row shares goes
// once in the header instead.
function mountApart(only: Partial<LibraryRow> = {}) {
  const first = row(only)
  const other = row({
    id: 'rekordbox',
    name: 'rekordbox',
    verdict: only.verdict === 'measuring' ? 'same' : 'measuring',
  })
  render(<LibrarySection open onToggle={() => {}} rows={[first, other]} />)
  return within(screen.getAllByTestId('library-row')[0]).getByTestId('library-row-state')
}

describe('LibrarySection', () => {
  // A glyph beside the title did not read as "the same copy": each copy now says its relation
  // to this file in a short word, on its own row, next to its format.
  it.each([
    ['same', 'Son el mismo'],
    ['here', 'La nueva es mejor'],
    ['library', 'La nueva es peor'],
    ['even', 'Misma calidad'],
    ['missing', 'No se encuentra'],
    ['unreadable', 'No se puede leer'],
    ['unmeasurable', 'No se puede medir'],
  ] as const)('says the %s state in words on the row', (verdict, words) => {
    const pill = mountApart({ verdict })
    expect(pill).toHaveTextContent(words)
    expect(pill).toHaveAccessibleName(words)
    expect(pill).toHaveAttribute('data-state', verdict)
  })

  // A spinner reads as «still working» on its own; the word beside it made a pending row
  // look as loud as a settled one. A screen reader still hears it.
  it('says comparing with a spinner alone, named for a screen reader', () => {
    const pill = mountApart({ verdict: 'measuring' })
    expect(pill).toHaveTextContent(/^$/)
    expect(pill).toHaveAccessibleName('Comparando')
    expect(pill.querySelector('svg')).not.toBeNull()
  })

  // Another version is told apart from a copy that is merely alike, and its length is what
  // tells it apart at a glance: 8:03 here against 7:28 in the library. The length sits with
  // the format, the copy's facts, so the state stays one short word like every other.
  it('names another version and sets the library copy length beside its format', () => {
    const pill = mountApart({ verdict: 'different', durationSec: 448.6, format: 'WAV 16/44,1' })
    expect(pill).toHaveTextContent(/^Otra versión$/)
    expect(pill).toHaveAttribute('data-state', 'different')
    const libraryRow = screen.getAllByTestId('library-row')[0]
    expect(within(libraryRow).getByTestId('library-row-format')).toHaveTextContent('WAV 16/44,1')
    expect(within(libraryRow).getByTestId('library-row-duration')).toHaveTextContent('7:28')
  })

  // A copy that will be compared has its format line from the start, even before the format is
  // read, so the row does not grow and push every section below when the format lands.
  it('keeps the format line of a copy that will be compared before its format is known', () => {
    mount({}, { verdict: 'measuring', format: '' })
    expect(screen.getByTestId('library-row-meta')).toBeInTheDocument()
    expect(screen.queryByTestId('library-row-format')).toBeNull()
  })

  // The same length as this file says nothing: only another version shows it.
  it.each(['same', 'here', 'library', 'even'] as const)(
    'leaves the length out of a %s copy',
    (verdict) => {
      mountApart({ verdict, durationSec: 300 })
      const libraryRow = screen.getAllByTestId('library-row')[0]
      expect(within(libraryRow).queryByTestId('library-row-duration')).toBeNull()
    },
  )

  it('names another version without a length it does not know', () => {
    expect(mountApart({ verdict: 'different' })).toHaveAccessibleName('Otra versión')
  })

  // A copy that will be compared keeps its slot before anything is known, not even its
  // format, so neither the chip nor, at a narrow width, the second line appears late.
  it('keeps the state place on a copy that will be compared before anything is known', () => {
    mount({}, { verdict: null, format: '', comparable: true })
    expect(screen.queryByTestId('library-row-state')).toBeNull()
    expect(screen.getByTestId('library-row-state-slot')).toBeInTheDocument()
    expect(screen.getByTestId('library-row-chevron-slot')).toBeInTheDocument()
  })

  // Every row has the same places whatever its state, so no row grows or breaks onto a
  // second line on its own when a search, a measurement or a verdict lands: a copy that is
  // this very file, one still searching, one settled and one lacking the track are all as
  // wide, and they break together or not at all.
  it('gives every row the same places whatever its state', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'searching', format: '' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'same' }),
        row({ id: 'traktor', name: 'Traktor', verdict: 'absent', format: '' }),
        row({
          id: 'serato',
          name: 'Serato',
          verdict: null,
          format: 'WAV',
          comparable: false,
          comparison: undefined,
        }),
      ],
    })
    for (const libraryRow of screen.getAllByTestId('library-row')) {
      const names = within(libraryRow).getAllByTestId('library-row-name-sizer')
      expect(names.map((name) => name.textContent)).toEqual([
        'Apple Music',
        'rekordbox',
        'Traktor',
        'Serato',
      ])
      // A row that lacks the track has no format to line up: its state takes that place.
      expect(within(libraryRow).queryAllByTestId('library-row-meta-sizer')).toHaveLength(
        libraryRow.dataset.row === 'traktor' ? 0 : 2,
      )
      expect(within(libraryRow).getByTestId('library-row-state-slot')).toBeInTheDocument()
      expect(within(libraryRow).getByTestId('library-row-chevron-slot')).toBeInTheDocument()
    }
  })

  // The figures sit in the table; why they decide (a lossy source, a limiter) rides the pill
  // for a screen reader and the tooltip, so the row keeps one short word.
  it('names the reason with the state when there is one', () => {
    const pill = mountApart({ verdict: 'library', detail: 'La nueva tiene pérdida (MP3).' })
    expect(pill).toHaveTextContent(/^La nueva es peor$/)
    expect(pill).toHaveAccessibleName('La nueva es peor. La nueva tiene pérdida (MP3).')
    expect(hoverTooltip(pill)).toBe('La nueva es peor. La nueva tiene pérdida (MP3).')
  })

  // Japanese closes a sentence with 。, so the state and its reason join the way each
  // language punctuates, not with an ASCII period glued in by code.
  it('joins the state and its reason with the language own full stop', async () => {
    await i18n.changeLanguage('ja')
    try {
      const name =
        mountApart({ verdict: 'library', detail: '理由' }).getAttribute('aria-label') ?? ''
      expect(name.endsWith('。理由')).toBe(true)
    } finally {
      await i18n.changeLanguage('es')
    }
  })

  // The two greens and the amber used to be told apart by shape; now the word does it, so
  // the amber is never carried by colour alone.
  it('keeps every settled state in words of its own', () => {
    const words = (['same', 'here', 'library', 'different', 'even'] as const).map((verdict) => {
      const text = mountApart({ verdict }).textContent
      cleanup()
      return text
    })
    expect(new Set(words).size).toBe(5)
  })

  // Nothing moves when the measurement lands: the state's place is as wide as the widest state of the language, so neither the
  // name nor the format truncates differently once the verdict arrives. The place is unseen
  // now that the state is plain text, so a short state no longer sits in an empty box.
  it('keeps a place on every row as wide as any state', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'measuring' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'different', durationSec: 448 }),
        row({ id: 'serato', name: 'Serato', verdict: 'same' }),
      ],
    })
    for (const libraryRow of screen.getAllByTestId('library-row')) {
      const slot = within(libraryRow).getByTestId('library-row-state-slot')
      const sizers = within(slot).getAllByTestId('library-row-state-sizer')
      expect(sizers.map((sizer) => sizer.textContent)).toContain('Otra versión')
      expect(sizers.map((sizer) => sizer.textContent)).toContain('No se puede medir')
      for (const sizer of sizers) expect(sizer).toHaveAttribute('aria-hidden', 'true')
      expect(slot).toContainElement(within(libraryRow).getByTestId('library-row-state'))
    }
  })

  // The last thing on a row is always words, flush with its edge: the format, which stays when
  // a shared state goes up to the header, or the state of a row that has no format. One still
  // searching may land a format, so its end is kept for it.
  it('ends every row with its format, or with its state when it has none', () => {
    const ends = () =>
      screen.getAllByTestId('library-row-state-slot').map((slot) => slot.dataset.end === 'true')
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'absent', format: '' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'different', durationSec: 407 }),
      ],
    })
    expect(ends()).toEqual([true, false])
    cleanup()
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'searching', format: '' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'same' }),
      ],
    })
    expect(ends()).toEqual([false, false])
  })

  // At the end of the row, a chevron only some rows have left a gap after the state of the
  // others, which read as out of line. Beside the name it marks the row that opens instead.
  it('sets the chevron right after the name, away from the state', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'absent', comparison: undefined }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'different' }),
      ],
    })
    for (const libraryRow of screen.getAllByTestId('library-row')) {
      const chevron = within(libraryRow).getByTestId('library-row-chevron-slot')
      expect(within(libraryRow).getByTestId('library-row-name').nextElementSibling).toBe(chevron)
    }
  })

  // The chevron only appears once the comparison can open; its place is kept from the start,
  // so a tight name is not cut anew when "Comparing" turns into the result.
  it('keeps the chevron place on a row whose state opens nothing yet', () => {
    mount({}, { verdict: 'measuring', comparison: undefined })
    const waiting = screen.getByTestId('library-row-chevron-slot')
    expect(waiting.querySelector('svg')).toBeNull()
    cleanup()
    mount({}, { verdict: 'here' })
    expect(screen.getByTestId('library-row-chevron-slot').querySelector('svg')).not.toBeNull()
  })

  // An identical copy has nothing to weigh: the editor hands it no comparison, so its row is
  // not a control that opens nothing.
  it('never makes an identical copy a button', () => {
    mount({}, { verdict: 'same', comparison: undefined })
    expect(screen.getByTestId('library-row').tagName).not.toBe('BUTTON')
  })

  // Open, the rows say each copy's state; the header saying it again was the same thing twice.
  it('keeps the header free of a state while the section is open', () => {
    mountApart({ verdict: 'library' })
    expect(screen.queryByTestId('library-verdict')).toBeNull()
  })

  // Folded, the rows are hidden, so the header carries the state that most needs the reader.
  it('carries the most urgent state in the header when folded', () => {
    mount({
      open: false,
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'same' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'different', durationSec: 300 }),
        row({ id: 'serato', name: 'Serato', verdict: 'here' }),
      ],
    })
    const pill = screen.getByTestId('library-verdict')
    expect(pill).toHaveAttribute('data-state', 'here')
    expect(pill).toHaveAccessibleName('La nueva es mejor')
  })

  // With several programs "better there" cannot say where, so the folded header names it.
  it('names the program holding the better copy when folded over several rows', () => {
    mount({
      open: false,
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'here' }),
        row({ id: 'engine', name: 'Engine DJ', verdict: 'library', detail: 'Razón.' }),
      ],
    })
    const pill = screen.getByTestId('library-verdict')
    expect(pill).toHaveTextContent(/^Mejor copia en Engine DJ$/)
    expect(pill).toHaveAccessibleName('Mejor copia en Engine DJ. Razón.')
  })

  // A row that is the open file itself is never blank: it says so, beside its format, and it is
  // a state of its own that never rides up to the header with the others.
  it('says on its own row that a copy is the open file, beside its format, and opens nothing', () => {
    mount(
      {},
      { verdict: 'thisFile', comparable: false, comparison: undefined, format: 'AIFF 16/44,1' },
    )
    const pill = screen.getByTestId('library-row-state')
    expect(pill).toHaveTextContent('Es este archivo')
    expect(pill).toHaveAttribute('data-state', 'thisFile')
    expect(screen.getByTestId('library-row-format')).toHaveTextContent('AIFF 16/44,1')
    expect(screen.getByTestId('library-row').tagName).not.toBe('BUTTON')
    expect(screen.queryByTestId('library-verdict')).toBeNull()
  })

  it('keeps the open file own state on its row when every row is that file', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'thisFile', comparison: undefined }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'thisFile', comparison: undefined }),
      ],
    })
    expect(screen.getAllByTestId('library-row-state')).toHaveLength(2)
    expect(screen.queryByTestId('library-verdict')).toBeNull()
  })

  // «Not found» is about that copy, not about the file: it stays on its row and is neither
  // hoisted to the header nor offers a comparison there is nothing to compare.
  it.each(['missing', 'unreadable'] as const)(
    'keeps a %s copy on its row without a header state or a comparison',
    (verdict) => {
      mount({
        rows: [
          row({ id: 'appleMusic', name: 'Apple Music', verdict, comparison: undefined }),
          row({ id: 'rekordbox', name: 'rekordbox', verdict, comparison: undefined }),
        ],
      })
      expect(screen.getAllByTestId('library-row-state')).toHaveLength(2)
      expect(screen.queryByTestId('library-verdict')).toBeNull()
      expect(screen.getAllByTestId('library-row')[0].tagName).not.toBe('BUTTON')
    },
  )

  it('says the file is worse plainly when folded over one row', () => {
    mount({ open: false }, { verdict: 'library' })
    expect(screen.getByTestId('library-verdict')).toHaveTextContent(/^La nueva es peor$/)
  })

  it('says another version in the folded header without a length when the rows differ in state', () => {
    mount({
      open: false,
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'different', durationSec: 300 }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'same' }),
      ],
    })
    expect(screen.getByTestId('library-verdict')).toHaveTextContent(/^Otra versión$/)
  })

  // Open, the row already shows the length beside its format; folded, the header is all
  // there is, so it carries the length itself.
  it('says another version with its length in the header only while folded', () => {
    mount({}, { verdict: 'different', durationSec: 300 })
    expect(screen.getByTestId('library-verdict')).toHaveTextContent(/^Otra versión$/)
    expect(screen.getByTestId('library-row-duration')).toHaveTextContent('5:00')
    cleanup()
    mount({ open: false }, { verdict: 'different', durationSec: 300 })
    expect(screen.getByTestId('library-verdict')).toHaveTextContent(/^Otra versión · 5:00$/)
  })

  // The same state on every row was said once per row; said once in the header, the rows keep
  // only what tells them apart: the program and the format.
  it('says a state shared by every row once in the header, open or folded', () => {
    const rows = [
      row({ id: 'appleMusic', name: 'Apple Music', verdict: 'here' }),
      row({ id: 'rekordbox', name: 'rekordbox', verdict: 'here' }),
    ]
    for (const open of [true, false]) {
      render(<LibrarySection open={open} onToggle={() => {}} rows={rows} />)
      expect(screen.getAllByTestId('library-verdict')).toHaveLength(1)
      expect(screen.getByTestId('library-verdict')).toHaveTextContent(/^La nueva es mejor$/)
      expect(screen.queryByTestId('library-row-state')).toBeNull()
      cleanup()
    }
  })

  // A state that goes up to the header takes its place with it: kept, it cut the program's name
  // and hid the whole format in a narrow panel, beside an empty gap. The format is the last
  // thing on the row, so in a wide one nothing moves.
  it.each(['same', 'measuring'] as const)(
    'gives the place of a %s state that went up to the header to the name and the format',
    (verdict) => {
      mount({
        rows: [
          row({ id: 'appleMusic', name: 'Apple Music', verdict }),
          row({ id: 'rekordbox', name: 'rekordbox', verdict }),
        ],
      })
      expect(screen.getByTestId('library-verdict')).toHaveAttribute('data-state', verdict)
      expect(screen.queryAllByTestId('library-row-state-slot')).toHaveLength(0)
      expect(screen.getAllByTestId('library-row-format')).toHaveLength(2)
    },
  )

  it('brings the state place back in every row when the states differ', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'here' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'library' }),
      ],
    })
    expect(screen.getAllByTestId('library-row-state-slot')).toHaveLength(2)
  })

  // Different states keep one pill per row and nothing beside the title while it is open.
  it('keeps one pill per row and an empty open header when the states differ', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'here' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'library' }),
      ],
    })
    expect(screen.getAllByTestId('library-row-state')).toHaveLength(2)
    expect(screen.queryByTestId('library-verdict')).toBeNull()
  })

  // While only some copies are still being measured the header must not settle on a shared
  // state and jump when the others land: each row keeps its own pill.
  it('keeps each row its own pill while only some rows are still comparing', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'measuring' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'here' }),
      ],
    })
    expect(screen.getAllByTestId('library-row-state')).toHaveLength(2)
    expect(screen.queryByTestId('library-verdict')).toBeNull()
  })

  // The common case, one copy, goes from «Comparando» to its verdict in one place: the header,
  // so nothing in the section changes size when the measurement lands.
  it('says comparing once in the header when every row is comparing', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'measuring' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'measuring' }),
      ],
    })
    expect(screen.getByTestId('library-verdict')).toHaveAccessibleName('Comparando')
    expect(screen.queryByTestId('library-row-state')).toBeNull()
  })

  // The header keeps its pill line from the start whenever a verdict can land there, so the
  // title does not grow when the pill arrives.
  it('keeps the header place of a verdict that has not arrived yet', () => {
    mount({}, { verdict: null, comparable: true })
    expect(screen.getByTestId('library-verdict-slot')).toBeInTheDocument()
    expect(screen.queryByTestId('library-verdict')).toBeNull()
  })

  // Rows that settled on different states will never hoist a state to the header, so a place
  // kept there for it showed as an empty gap under the title in a narrow panel.
  it('keeps no header place once the open rows settled on different states', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'here' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'same' }),
      ],
    })
    expect(screen.queryByTestId('library-verdict-slot')).toBeNull()
  })

  it('keeps the header place while an open row can still bring the rows to one state', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'here' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'measuring' }),
      ],
    })
    expect(screen.getByTestId('library-verdict-slot')).toBeInTheDocument()
  })

  // Two settled copies that disagree can never be joined by a third, so keeping the place
  // while the third compares only showed the gap and then shrank the section under the reader.
  it('keeps no header place once two settled rows disagree while another still compares', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'here' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'same' }),
        row({ id: 'traktor', name: 'Traktor', verdict: 'measuring' }),
      ],
    })
    expect(screen.queryByTestId('library-verdict-slot')).toBeNull()
  })

  it('keeps no header place when no copy will ever be compared', () => {
    mount({}, { verdict: 'thisFile', comparable: false, comparison: undefined })
    expect(screen.queryByTestId('library-verdict-slot')).toBeNull()
  })

  it('says a copy that cannot be measured on its own row, never hoisted', () => {
    const pill = mountApart({ verdict: 'unmeasurable' })
    expect(pill).toHaveTextContent('No se puede medir')
    expect(pill).toHaveAttribute('data-state', 'unmeasurable')
  })

  // The library holds the track more than once and cannot tell which entry is this copy: the
  // row counts them, in gray, and that says nothing about this file, so it never goes up.
  it('says how many copies the library holds on its own row, never hoisted', () => {
    mount(
      {},
      {
        verdict: 'several',
        copies: [row({ verdict: null }), row({ verdict: null })],
        format: '',
        comparable: false,
        comparison: undefined,
      },
    )
    const pill = screen.getByTestId('library-row-state')
    expect(pill).toHaveTextContent('2 copias')
    expect(pill).toHaveAccessibleName('2 copias')
    expect(pill).toHaveAttribute('data-state', 'several')
    expect(screen.queryByTestId('library-verdict')).toBeNull()
  })

  // Folded beside a copy that was compared, the count still says nothing about this file: the
  // header leaves it on its row and says what the compared copy found, never a raw key.
  it('leaves the copy count out of the folded header and says the compared copy state', () => {
    mount({
      open: false,
      rows: [
        row({
          verdict: 'several',
          copies: [row({ verdict: null }), row({ verdict: null })],
          format: '',
          comparable: false,
          comparison: undefined,
        }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'even' }),
      ],
    })
    const pill = screen.getByTestId('library-verdict')
    expect(pill).toHaveAttribute('data-state', 'even')
    expect(pill).toHaveTextContent(/^Misma calidad$/)
  })

  // The rows lose their pills when the state goes up, so their reasons go up with it.
  it('joins every row reason in the shared header state', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'library', detail: 'Razón uno.' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'library', detail: 'Razón dos.' }),
      ],
    })
    expect(screen.getByTestId('library-verdict')).toHaveAccessibleName(
      'La nueva es peor. Razón uno. Razón dos.',
    )
  })

  it('compares lengths as they are shown, not as floats, to decide a shared state', () => {
    mount({
      open: false,
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'different', durationSec: 300.2 }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'different', durationSec: 300.4 }),
      ],
    })
    expect(screen.getByTestId('library-verdict')).toHaveTextContent('Otra versión · 5:00')
  })

  it('names the program when a folded header covers a better copy among different states', () => {
    mount({
      open: false,
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'same' }),
        row({ id: 'engine', name: 'Engine DJ', verdict: 'library' }),
      ],
    })
    expect(screen.getByTestId('library-verdict')).toHaveTextContent(/^Mejor copia en Engine DJ$/)
  })

  it('says the file is worse, not a program, when every folded row says it', () => {
    mount({
      open: false,
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'library' }),
        row({ id: 'engine', name: 'Engine DJ', verdict: 'library' }),
      ],
    })
    expect(screen.getByTestId('library-verdict')).toHaveTextContent(/^La nueva es peor$/)
  })

  it('shows no folded state until there is one', () => {
    mount({ open: false }, { verdict: null })
    expect(screen.queryByTestId('library-verdict')).not.toBeInTheDocument()
  })

  // The row carries the same mark the library wears in the sidebar, so it is recognised
  // before it is read.
  it.each([
    ['appleMusic', 'Apple Music'],
    ['rekordbox', 'rekordbox'],
    ['engine', 'Engine DJ'],
    ['traktor', 'Traktor'],
    ['serato', 'Serato'],
    ['virtualdj', 'VirtualDJ'],
  ] as const)('leads the row with the %s sidebar glyph', (id, name) => {
    mount({}, { id, name })
    expect(screen.getByTestId('library-row-icon')).toHaveAccessibleName(name)
    expect(screen.getByTestId('library-row-icon')).toHaveAttribute('data-source', id)
  })

  // The format is a fact about the copy, not a state: it reads as plain text under the name,
  // so each row carries a single mark that asks to be read, its state.
  it('sets the copy format under the program name', () => {
    mount({}, { format: 'AIFF 24/48' })
    expect(screen.getByTestId('library-row-format')).toHaveTextContent('AIFF 24/48')
  })

  it('opens the comparison from the row', () => {
    const { onToggleComparison } = mount({}, { comparisonOpen: false })
    expect(screen.queryByTestId('comparison')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('library-row'))
    expect(onToggleComparison).toHaveBeenCalledTimes(1)
    cleanup()
    mount({}, { comparisonOpen: true })
    expect(screen.getByTestId('comparison')).toBeInTheDocument()
    expect(screen.getByTestId('library-row')).toHaveAttribute('aria-expanded', 'true')
  })

  it('renders a plain row without format, state or chevron', () => {
    mount({}, { format: '', verdict: null, comparable: false, comparison: undefined })
    const plain = screen.getByTestId('library-row')
    expect(plain.tagName).not.toBe('BUTTON')
    const icon = screen.getByTestId('library-row-icon')
    const seen = [...plain.querySelectorAll('svg')].filter(
      (svg) => !icon.contains(svg) && !svg.closest('[data-testid="library-row-state-sizer"]'),
    )
    expect(seen).toEqual([])
    expect(screen.queryByTestId('library-row-format')).toBeNull()
    expect(plain).toHaveTextContent('Música')
  })

  // One list, a row per program split by hairlines, flat on the panel like Properties.
  it('stacks every row in one list', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'here' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'same', comparison: undefined }),
        row({
          id: 'traktor',
          name: 'Traktor',
          verdict: null,
          comparable: false,
          comparison: undefined,
        }),
      ],
    })
    const card = screen.getByTestId('library-rows')
    for (const libraryRow of screen.getAllByTestId('library-row')) {
      expect(libraryRow.parentElement).toBe(card)
    }
  })

  // Every other section of the editor runs to the panel's edge, and the fields under it grow
  // with the window: capped at 520 px the list stopped halfway across a wide panel.
  it('lets the list grow with the panel instead of stopping at a fixed width', () => {
    mount({ rows: [row({ id: 'appleMusic', name: 'Apple Music', verdict: 'here' })] })
    expect(screen.getByTestId('library-rows').className).not.toMatch(/(^|\s)max-w-/)
  })

  it('shows no chevron on a row that opens nothing, and keeps its place', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'here' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'same', comparison: undefined }),
      ],
    })
    const [opens, still] = screen.getAllByTestId('library-row')
    expect(opens.tagName).toBe('BUTTON')
    expect(still.tagName).not.toBe('BUTTON')
    expect(within(still).getByTestId('library-row-chevron-slot').querySelector('svg')).toBeNull()
  })

  it('gives the shared header state the same verdict as the row states because both are the same datum', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', verdict: 'here' }),
        row({ id: 'rekordbox', name: 'rekordbox', verdict: 'here' }),
      ],
    })
    const header = screen.getByTestId('library-verdict').getAttribute('data-state')
    cleanup()
    mountApart({ verdict: 'here' })
    const rowPill = within(screen.getAllByTestId('library-row')[0]).getByTestId('library-row-state')
    expect(header).toBe('here')
    expect(rowPill).toHaveAttribute('data-state', header)
  })

  // The comparison opens inside the card right under its row, so its figures belong to that
  // copy and not to the next program down.
  it('opens a comparison inside the card right under its row', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music', comparisonOpen: true }),
        row({ id: 'rekordbox', name: 'rekordbox' }),
      ],
    })
    const [music, rekordbox] = screen.getAllByTestId('library-row')
    const box = document.getElementById(music.getAttribute('aria-controls') ?? '')
    expect(box).toContainElement(screen.getByTestId('comparison'))
    expect(box?.parentElement).toBe(screen.getByTestId('library-rows'))
    expect(music.nextElementSibling).toBe(box)
    expect(box?.nextElementSibling).toBe(rekordbox)
  })

  it('renders one row per program in the given order', () => {
    mount({
      rows: [
        row({ id: 'appleMusic', name: 'Apple Music' }),
        row({ id: 'rekordbox', name: 'rekordbox' }),
        row({ id: 'traktor', name: 'Traktor' }),
      ],
    })
    const rows = screen.getAllByTestId('library-row')
    expect(rows.map((r) => r.getAttribute('data-row'))).toEqual([
      'appleMusic',
      'rekordbox',
      'traktor',
    ])
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Apple Music'),
      expect.stringContaining('rekordbox'),
      expect.stringContaining('Traktor'),
    ])
  })

  it('opens each comparison on its own', () => {
    const music = row({
      id: 'appleMusic',
      comparison: <div data-testid="comparison-music">music</div>,
      comparisonOpen: true,
    })
    const rekordbox = row({
      id: 'rekordbox',
      name: 'rekordbox',
      comparison: <div data-testid="comparison-rekordbox">rekordbox</div>,
    })
    mount({ rows: [music, rekordbox] })
    expect(screen.getByTestId('comparison-music')).toBeInTheDocument()
    expect(screen.queryByTestId('comparison-rekordbox')).not.toBeInTheDocument()
    const [musicRow, rekordboxRow] = screen.getAllByTestId('library-row')
    expect(musicRow).toHaveAttribute('aria-expanded', 'true')
    expect(rekordboxRow).toHaveAttribute('aria-expanded', 'false')
    expect(musicRow.getAttribute('aria-controls')).not.toBe(
      rekordboxRow.getAttribute('aria-controls'),
    )
    fireEvent.click(rekordboxRow)
    expect(rekordbox.onToggleComparison).toHaveBeenCalledTimes(1)
    expect(music.onToggleComparison).not.toHaveBeenCalled()
  })

  // Not that the DJ lacks it, nor a copy that cannot be read: the whole library went unread. It
  // asks for a look, and folded the section still says it, naming what it will do about it.
  it('says a library that could not be read, open and folded, and what comes next', () => {
    const rows = [
      row({
        verdict: 'unread',
        format: '',
        comparable: false,
        comparison: undefined,
        detail: 'Surco lo vuelve a intentar.',
      }),
      row({ id: 'rekordbox', name: 'rekordbox', verdict: 'same' }),
    ]
    mount({ rows })
    const state = within(screen.getAllByTestId('library-row')[0]).getByTestId('library-row-state')
    expect(state).toHaveTextContent(/^No se puede leer$/)
    expect(state).toHaveAccessibleName('No se puede leer. Surco lo vuelve a intentar.')
    expect(hoverTooltip(state)).toBe('No se puede leer. Surco lo vuelve a intentar.')
    cleanup()
    mount({ rows, open: false })
    expect(screen.getByTestId('library-verdict')).toHaveAttribute('data-state', 'unread')
    cleanup()
    mount({ rows: rows.slice(0, 1), open: false })
    expect(screen.getByTestId('library-verdict')).toHaveTextContent(/^No se puede leer$/)
  })

  describe('a library without the track', () => {
    const absent = (over: Partial<LibraryRow> = {}) =>
      row({ verdict: 'absent', format: '', comparable: false, comparison: undefined, ...over })
    const searching = (over: Partial<LibraryRow> = {}) =>
      row({ verdict: 'searching', format: '', comparable: false, comparison: undefined, ...over })

    // A library the DJ sends to but that lacks the track still answers, so the section never
    // vanishes and drags the editor up: the row says it plainly, with nothing to weigh.
    it('says on its row that the DJ does not have it, with no format, comparison or chevron', () => {
      mount({
        rows: [
          absent({ id: 'appleMusic', name: 'Apple Music' }),
          row({ id: 'rekordbox', name: 'rekordbox', verdict: 'same' }),
        ],
      })
      const libraryRow = screen.getAllByTestId('library-row')[0]
      const state = within(libraryRow).getByTestId('library-row-state')
      expect(state).toHaveAttribute('data-state', 'absent')
      expect(state).toHaveTextContent(/^No la tienes$/)
      expect(state).toHaveAccessibleName('No la tienes')
      expect(libraryRow.tagName).not.toBe('BUTTON')
      expect(within(libraryRow).queryByTestId('library-row-format')).toBeNull()
      expect(
        within(libraryRow).getByTestId('library-row-chevron-slot').querySelector('svg'),
      ).toBeNull()
    })

    // Rows keep their shape while the search lands: the chevron place is there whether the
    // row ends up with a copy or without one, and a row that lacks the track says so in place.
    it.each([
      ['searching', searching],
      ['absent', absent],
    ])('keeps the chevron place of a %s row so the list never changes size', (_, make) => {
      mount({ rows: [make({ id: 'appleMusic', name: 'Apple Music' })] })
      const libraryRow = screen.getByTestId('library-row')
      expect(within(libraryRow).getByTestId('library-row-chevron-slot')).toBeInTheDocument()
    })

    it('keeps the state place of a row that lacks the track', () => {
      mount({ rows: [absent({ id: 'appleMusic', name: 'Apple Music' })] })
      const libraryRow = screen.getByTestId('library-row')
      expect(within(libraryRow).getByTestId('library-row-state-slot')).toBeInTheDocument()
    })

    // A search still running may land a format, so its place shows a placeholder bar where
    // the figures will land, as Properties does while it reads a track.
    it('keeps the format place of a searching row with a placeholder bar', () => {
      mount({ rows: [searching({ id: 'appleMusic', name: 'Apple Music' })] })
      const meta = screen.getByTestId('library-row-meta')
      expect(within(meta).getByTestId('library-row-format-skeleton')).toBeInTheDocument()
    })

    // The format is the figure the DJ weighs, so it is never cut for a state beside it: its
    // place is as wide as the longest format in this language, the same in every row, so the
    // formats line up and nothing moves when one lands.
    // Another version puts its length before the format: left out of the width, it pushed that
    // row's state out of line with the others.
    it('reserves the width of the longest format in every row, searching or settled', () => {
      mount({
        rows: [
          searching({ id: 'appleMusic', name: 'Apple Music' }),
          row({
            id: 'rekordbox',
            name: 'rekordbox',
            verdict: 'same',
            format: 'MP3 · 320 kbps · 44,1 kHz',
          }),
        ],
      })
      for (const libraryRow of screen.getAllByTestId('library-row')) {
        const sizers = within(libraryRow).getAllByTestId('library-row-meta-sizer')
        expect(sizers.map((sizer) => sizer.textContent)).toEqual([
          '00:00 · AIFF · 24 bits · 192 kHz',
          'MP3 · 320 kbps · 44,1 kHz',
        ])
      }
    })

    // In a narrow panel the state used to fall under the format's empty place, out of line with
    // the program it speaks of. Now the format gives way instead, a whole figure at a time from
    // the end, so its length, which tells another version apart, comes first and goes last.
    it('sets the format in whole figures behind the length, so a narrow row drops the last ones', () => {
      mountApart({ verdict: 'different', durationSec: 448, format: 'WAV · 24 bits · 96 kHz' })
      const libraryRow = screen.getAllByTestId('library-row')[0]
      const figures = within(libraryRow).getAllByTestId('library-row-figure')
      expect(figures.map((figure) => figure.textContent)).toEqual([
        '7:28',
        ' · WAV',
        ' · 24 bits',
        ' · 96 kHz',
      ])
    })

    // A tied copy can be named by its file, far longer than any program: counted in the program
    // rows it took the whole line and pushed their states out of a narrow panel.
    it('leaves the tied copies names out of the width of the program rows', () => {
      mount({
        rows: [
          row({
            name: 'Apple Music',
            verdict: 'several',
            comparison: undefined,
            copies: [row({ name: 'Artist - Title (Extended Mix).wav' }), row({ name: 'WAV' })],
            copiesOpen: true,
          }),
          row({ id: 'rekordbox', name: 'rekordbox' }),
        ],
      })
      for (const libraryRow of screen.getAllByTestId('library-row')) {
        const names = within(libraryRow).getAllByTestId('library-row-name-sizer')
        expect(names.map((name) => name.textContent)).toEqual(['Apple Music', 'rekordbox'])
      }
      // Nor does one copy's file name take the room of another copy's folder.
      for (const copy of screen.getAllByTestId('library-copy-row')) {
        expect(within(copy).queryByTestId('library-row-name-sizer')).toBeNull()
      }
    })

    // A copy that is the same opens no comparison, so the figures a narrow row dropped could be
    // read nowhere: resting on the name or the format says them all, and only when some are out.
    it('says the whole format on hover when the row had to drop part of it', () => {
      mount({}, { verdict: 'same', comparison: undefined, format: 'WAV · 24 bits · 96 kHz' })
      const format = screen.getByTestId('library-row-format')
      for (const cuttable of screen.getByTestId('library-row').querySelectorAll('[data-cuttable]'))
        if (cuttable !== format) Object.defineProperty(cuttable, 'clientWidth', { value: 80 })
      const size = (box: { scrollHeight: number; clientHeight: number; clientWidth: number }) => {
        for (const [key, value] of Object.entries(box))
          Object.defineProperty(format, key, { configurable: true, value })
      }
      const facts = screen.getByTestId('library-row-facts')
      size({ scrollHeight: 48, clientHeight: 16, clientWidth: 40 })
      expect(hoverTooltip(facts)).toBe('Música · WAV · 24 bits · 96 kHz')
      size({ scrollHeight: 16, clientHeight: 16, clientWidth: 140 })
      expect(hoverTooltip(facts)).toBeNull()
    })

    // A tied copy is told from the others by its folder, the last of its words: it is cut with
    // an ellipsis instead of leaving whole.
    it('keeps the folder of a tied copy when its row is narrow', () => {
      mount({
        rows: [
          row({
            verdict: 'several',
            comparison: undefined,
            copies: [
              row({ name: '', format: 'WAV · Techno' }),
              row({ name: '', format: 'WAV · House' }),
            ],
            copiesOpen: true,
          }),
        ],
      })
      const [copy] = screen.getAllByTestId('library-copy-row')
      expect(within(copy).getByTestId('library-row-format')).toHaveTextContent('WAV · Techno')
      expect(within(copy).queryByTestId('library-row-figure')).toBeNull()
    })

    it('drops the placeholder bar once the format lands', () => {
      mount({}, { verdict: 'same', format: 'WAV · 16 bits · 44,1 kHz' })
      expect(screen.queryByTestId('library-row-format-skeleton')).toBeNull()
    })

    // Every library searching is one wait: a spinner per row said the same thing twice, so
    // the header says it once, as it does when every copy is comparing. It says searching,
    // not comparing, which would claim a copy was found.
    it('shows one spinner in the header, named for a screen reader, when every row is searching', () => {
      mount({
        rows: [
          searching({ id: 'appleMusic', name: 'Apple Music' }),
          searching({ id: 'rekordbox', name: 'rekordbox' }),
        ],
      })
      expect(screen.queryAllByTestId('library-row-state')).toHaveLength(0)
      const header = screen.getByTestId('library-verdict')
      expect(header).toHaveAttribute('data-state', 'searching')
      expect(header).toHaveTextContent(/^$/)
      expect(header).toHaveAccessibleName('Buscando')
      expect(header.querySelector('svg')).not.toBeNull()
    })

    // Only when no library has it does the section say so as a whole, open or folded.
    it.each([true, false])(
      'says in the header that the track is not in the library when every row lacks it (open %s)',
      (open) => {
        mount({
          open,
          rows: [
            absent({ id: 'appleMusic', name: 'Apple Music' }),
            absent({ id: 'rekordbox', name: 'rekordbox' }),
          ],
        })
        const header = screen.getByTestId('library-verdict')
        expect(header).toHaveAttribute('data-state', 'absent')
        expect(header).toHaveTextContent(/^No está en tu biblioteca$/)
        if (open) {
          for (const state of screen.getAllByTestId('library-row-state')) {
            expect(state).toHaveTextContent(/^No la tienes$/)
          }
        }
      },
    )

    // A library still searching may yet lack the track too, and then the header says so: its
    // place stays so the title does not grow when the last search lands.
    it('keeps the header place while one library searches and the others lack the track', () => {
      mount({
        rows: [
          absent({ id: 'appleMusic', name: 'Apple Music' }),
          searching({ id: 'rekordbox', name: 'rekordbox' }),
        ],
      })
      expect(screen.getByTestId('library-verdict-slot')).toBeInTheDocument()
      expect(screen.queryByTestId('library-verdict')).toBeNull()
    })

    // One library lacking the track says nothing about the copy another holds, so the header
    // speaks for the copy that is there.
    it('leaves a lacking library out of the folded header when another row has a verdict', () => {
      mount({
        open: false,
        rows: [
          absent({ id: 'appleMusic', name: 'Apple Music' }),
          row({ id: 'rekordbox', name: 'rekordbox', verdict: 'same' }),
        ],
      })
      expect(screen.getByTestId('library-verdict')).toHaveAttribute('data-state', 'same')
    })

    it('keeps each row its own state open when only some libraries lack the track', () => {
      mount({
        rows: [
          absent({ id: 'appleMusic', name: 'Apple Music' }),
          row({ id: 'rekordbox', name: 'rekordbox', verdict: 'same' }),
        ],
      })
      expect(screen.getAllByTestId('library-row-state')).toHaveLength(2)
      expect(screen.queryByTestId('library-verdict')).toBeNull()
    })

    // The new words land in places already as wide as them, so nothing beside them moves.
    it('reserves the width of the new words in the row and the header', () => {
      mount({
        rows: [
          searching({ id: 'appleMusic', name: 'Apple Music' }),
          absent({ id: 'rekordbox', name: 'rekordbox' }),
        ],
      })
      const rowSizers = within(screen.getAllByTestId('library-row')[0]).getAllByTestId(
        'library-row-state-sizer',
      )
      expect(rowSizers.map((sizer) => sizer.textContent)).toContain('No la tienes')
      const headerSizers = screen.getAllByTestId('library-verdict-sizer')
      expect(headerSizers.map((sizer) => sizer.textContent)).toContain('No está en tu biblioteca')
    })
  })

  describe('tied Music copies', () => {
    function copy(over: Partial<LibraryRow> = {}): LibraryRow {
      return row({ name: 'AIFF 16/44,1', format: 'Strobe EP', verdict: 'same', ...over })
    }

    function tied(copies: LibraryRow[], over: Partial<LibraryRow> = {}): LibraryRow {
      return row({
        name: 'Apple Music',
        format: '',
        verdict: 'several',
        comparison: undefined,
        copies,
        copiesOpen: false,
        onToggleCopies: vi.fn(),
        ...over,
      })
    }

    // Music holding the track twice used to end on «2 copies» with nothing to open: the DJ
    // could not learn which copy was better. The row now unfolds into its copies.
    it('unfolds the tied copies from their row', () => {
      const group = tied([copy(), copy()])
      mount({ rows: [group] })
      const button = screen.getByTestId('library-row')
      expect(button.tagName).toBe('BUTTON')
      expect(button).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByTestId('library-copy-row')).toBeNull()
      fireEvent.click(button)
      expect(group.onToggleCopies).toHaveBeenCalledTimes(1)
    })

    // Each copy is told apart by what it is and where it lives, and weighed on its own.
    it('lists each copy with its format, folder and state once unfolded', () => {
      mount({
        rows: [
          tied(
            [
              copy({ name: 'AIFF 16/44,1', format: 'Strobe EP', verdict: 'library' }),
              copy({ name: 'MP3 320', format: 'Descargas', verdict: 'here' }),
            ],
            { copiesOpen: true },
          ),
        ],
      })
      expect(screen.getByTestId('library-row')).toHaveAttribute('aria-expanded', 'true')
      const [aiff, mp3] = screen.getAllByTestId('library-copy-row')
      expect(aiff).toHaveTextContent('AIFF 16/44,1')
      expect(within(aiff).getByTestId('library-row-format')).toHaveTextContent('Strobe EP')
      expect(within(aiff).getByTestId('library-row-state')).toHaveAttribute('data-state', 'library')
      expect(within(aiff).queryByTestId('library-row-icon')).toBeNull()
      expect(mp3).toHaveTextContent('MP3 320')
      expect(within(mp3).getByTestId('library-row-state')).toHaveAttribute('data-state', 'here')
    })

    // Its length is what tells another version apart, with or without a format beside it.
    it('shows the length of a copy whose format is unknown', () => {
      mount({
        rows: [
          tied([copy({ verdict: 'different', durationSec: 448, format: '' })], {
            copiesOpen: true,
          }),
        ],
      })
      const copyRow = screen.getByTestId('library-copy-row')
      expect(within(copyRow).getByTestId('library-row-meta')).toHaveTextContent(/^7:28$/)
    })

    it('holds the place of a format a copy is still waiting for', () => {
      mount({
        rows: [
          tied([copy({ verdict: 'measuring', comparable: true, format: '' })], {
            copiesOpen: true,
          }),
        ],
      })
      const copyRow = screen.getByTestId('library-copy-row')
      expect(within(copyRow).getByTestId('library-row-format-skeleton')).toBeInTheDocument()
    })

    it('opens the comparison of one copy right under it', () => {
      const first = copy({
        comparison: <div data-testid="comparison-first">first</div>,
        comparisonOpen: true,
      })
      const second = copy({ comparison: <div data-testid="comparison-second">second</div> })
      mount({ rows: [tied([first, second], { copiesOpen: true })] })
      const [firstRow, secondRow] = screen.getAllByTestId('library-copy-row')
      expect(firstRow).toHaveAttribute('aria-expanded', 'true')
      const box = document.getElementById(firstRow.getAttribute('aria-controls') ?? '')
      expect(box).toContainElement(screen.getByTestId('comparison-first'))
      expect(firstRow.nextElementSibling).toBe(box)
      expect(screen.queryByTestId('comparison-second')).toBeNull()
      fireEvent.click(secondRow)
      expect(second.onToggleComparison).toHaveBeenCalledTimes(1)
      expect(first.onToggleComparison).not.toHaveBeenCalled()
    })

    // Beside a row in another state, the tied row keeps a pill of its own instead of handing
    // its state to the header.
    function tiedState(copies: LibraryRow[]): HTMLElement {
      mount({
        rows: [tied(copies), row({ id: 'rekordbox', name: 'rekordbox', verdict: 'unmeasurable' })],
      })
      return within(screen.getAllByTestId('library-row')[0]).getByTestId('library-row-state')
    }

    // Folded, the row says what matters: a better copy anywhere in Music is worth unfolding for.
    it('says the new one is worse while folded when any copy is better', () => {
      const pill = tiedState([copy({ verdict: 'here' }), copy({ verdict: 'library' })])
      expect(pill).toHaveAttribute('data-state', 'library')
    })

    it('says the state every copy shares while folded', () => {
      const pill = tiedState([copy({ verdict: 'here' }), copy({ verdict: 'here' })])
      expect(pill).toHaveAttribute('data-state', 'here')
    })

    it.each([
      ['the copies disagree', 'here', 'even'],
      ['the copies are still being compared', 'measuring', 'measuring'],
    ] as const)('counts the copies while folded when %s', (_, a, b) => {
      const pill = tiedState([copy({ verdict: a }), copy({ verdict: b })])
      expect(pill).toHaveAttribute('data-state', 'several')
      expect(pill).toHaveTextContent('2 copias')
    })

    // Folded, the header is all the DJ reads: a better copy said without why, or another
    // version without its length, leaves them unfolding to learn what the header should say.
    it('takes the reason of the better tied copy up to the folded header', () => {
      mount({
        open: false,
        rows: [
          tied([
            copy({ verdict: 'here' }),
            copy({ verdict: 'library', detail: 'La nueva tiene pérdida (MP3).' }),
          ]),
        ],
      })
      expect(screen.getByTestId('library-verdict')).toHaveAccessibleName(
        /La nueva tiene pérdida \(MP3\)\.$/,
      )
    })

    it('takes the length the tied copies share up to the folded header as another version', () => {
      mount({
        open: false,
        rows: [
          tied([
            copy({ verdict: 'different', durationSec: 448 }),
            copy({ verdict: 'different', durationSec: 448 }),
          ]),
        ],
      })
      expect(screen.getByTestId('library-verdict')).toHaveTextContent('7:28')
    })

    it('leaves the length out when the tied copies are other versions of different lengths', () => {
      mount({
        open: false,
        rows: [
          tied([
            copy({ verdict: 'different', durationSec: 448 }),
            copy({ verdict: 'different', durationSec: 300 }),
          ]),
        ],
      })
      const pill = screen.getByTestId('library-verdict')
      expect(pill).toHaveAttribute('data-state', 'different')
      expect(pill).not.toHaveTextContent(/\d:\d\d/)
    })

    // The header sums up every library, so a better copy among the tied ones reaches it too.
    it('takes the better copy among the tied ones up to the folded header', () => {
      mount({
        open: false,
        rows: [
          tied([copy({ verdict: 'same' }), copy({ verdict: 'library' })]),
          row({ id: 'rekordbox', name: 'rekordbox', verdict: 'here' }),
        ],
      })
      expect(screen.getByTestId('library-verdict')).toHaveTextContent(
        /^Mejor copia en Apple Music$/,
      )
    })
  })
})
