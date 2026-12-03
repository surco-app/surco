// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type React from 'react'
import { useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { FieldInsertMenu, type InsertSource } from './FieldInsertMenu'
import { ModalShell } from './ModalShell'

afterEach(cleanup)

const SOURCES: InsertSource[] = [
  { key: 'year', label: 'Year', value: '2025' },
  { key: 'artist', label: 'Artist', value: 'DJ Pepito' },
]

function Harness({
  sources = SOURCES,
  initial = 'Pepito de los palotes',
  cleanResult,
  fieldName = 'title',
  restore,
}: {
  sources?: InsertSource[]
  initial?: string
  cleanResult?: string
  fieldName?: string
  restore?: { value: string; onRestore: () => void }
}): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [value, setValue] = useState(initial)
  return (
    <span className="relative">
      <input
        data-testid="host"
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <FieldInsertMenu
        fieldName={fieldName}
        sources={sources}
        value={value}
        cleanResult={cleanResult}
        restore={restore}
        inputRef={ref}
        triggerRef={triggerRef}
        onChange={setValue}
      />
    </span>
  )
}

function host(): HTMLInputElement {
  return screen.getByTestId('host') as HTMLInputElement
}

function openMenu(fieldName = 'title'): void {
  const trigger = screen.getByTestId(`field-insert-${fieldName}`)
  fireEvent.mouseDown(trigger)
  fireEvent.click(trigger)
}

describe('FieldInsertMenu restore row', () => {
  // The way back to what the release replaced leads the menu, above the inserts: it is the
  // one row that undoes rather than adds.
  it('lists the restore first, with the value it puts back', () => {
    render(<Harness restore={{ value: 'My Title', onRestore: vi.fn() }} />)
    openMenu()
    const items = screen.getAllByRole('menuitem')
    expect(items[0]).toHaveAttribute('data-testid', 'field-insert-option-restore')
    expect(items[0]).toHaveTextContent('Restore')
    expect(items[0]).toHaveTextContent('My Title')
  })

  // The editor's restore records the Undo step and writes the value; writing it here as
  // well would land the value twice, once without that step.
  it('hands the pick to the editor without writing the field itself, and closes', async () => {
    const onRestore = vi.fn()
    render(<Harness restore={{ value: 'My Title', onRestore }} />)
    openMenu()
    fireEvent.click(screen.getByTestId('field-insert-option-restore'))
    expect(onRestore).toHaveBeenCalledTimes(1)
    expect(host()).toHaveValue('Pepito de los palotes')
    expect(screen.queryByTestId('field-insert-menu')).toBeNull()
    await waitFor(() => expect(host()).toHaveFocus())
  })

  // An emptied field has no inserts or transforms left, and the restore alone keeps the menu.
  it('opens with only the restore when nothing else applies', () => {
    render(<Harness sources={[]} initial="" restore={{ value: 'My Title', onRestore: vi.fn() }} />)
    openMenu()
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
  })
})

describe('FieldInsertMenu dividers', () => {
  it('marks the line between restore, inserts and transforms as a separator for screen readers', () => {
    render(<Harness restore={{ value: 'My Title', onRestore: vi.fn() }} />)
    openMenu()
    expect(screen.getAllByRole('separator')).toHaveLength(2)
  })
})

describe('FieldInsertMenu', () => {
  // The whole point of the menu is letting the user compose a field from the
  // others without retyping: each option must show which field it is AND what
  // will be inserted, so picking is a single informed click.
  it('lists each source field with its current value', () => {
    render(<Harness />)
    openMenu()
    const menu = screen.getByTestId('field-insert-menu')
    expect(menu).toBeInTheDocument()
    expect(screen.getByTestId('field-insert-option-year')).toHaveTextContent('Year')
    expect(screen.getByTestId('field-insert-option-year')).toHaveTextContent('2025')
    expect(screen.getByTestId('field-insert-option-artist')).toHaveTextContent('DJ Pepito')
  })

  // The menu hangs below the button's right edge, so it has to scale out of that corner;
  // growing from its centre makes it look detached from the button that opened it.
  it('grows the menu out of the corner that touches its trigger', () => {
    render(<Harness />)
    openMenu()
    expect(screen.getByTestId('field-insert-menu')).toHaveAttribute('data-opens', 'down')
  })

  it('grows the menu out of the bottom corner when it flips above a trigger at the window bottom', () => {
    window.innerHeight = 900
    render(<Harness />)
    const field = screen.getByTestId('host').parentElement as HTMLElement
    field.getBoundingClientRect = () =>
      ({ top: 850, bottom: 886, left: 700, right: 1100, width: 400, height: 36 }) as DOMRect
    openMenu()
    expect(screen.getByTestId('field-insert-menu')).toHaveAttribute('data-opens', 'up')
  })

  // Inserting at the caret (not always appending) is what lets users build
  // "Pepito 2025 de los palotes"-style values; focus must come back to the
  // input with the caret after the insertion so they can keep typing.
  it('inserts the picked value at the caret and returns focus to the input', async () => {
    render(<Harness />)
    const el = host()
    el.focus()
    el.setSelectionRange(6, 6)
    openMenu()
    fireEvent.click(screen.getByTestId('field-insert-option-year'))
    expect(el).toHaveValue('Pepito2025 de los palotes')
    await waitFor(() => {
      expect(el).toHaveFocus()
      expect(el.selectionStart).toBe(10)
    })
  })

  it('replaces the selected text with the picked value', () => {
    render(<Harness />)
    const el = host()
    el.focus()
    el.setSelectionRange(0, 6)
    openMenu()
    fireEvent.click(screen.getByTestId('field-insert-option-year'))
    expect(el).toHaveValue('2025 de los palotes')
  })

  // An unfocused input reports caret 0, but nobody opening the menu cold wants
  // the value PREPENDED — the common intent ("add the year to the title") is to
  // append, so that is the default when no caret was placed.
  it('appends at the end when the input was never focused', () => {
    render(<Harness />)
    openMenu()
    fireEvent.click(screen.getByTestId('field-insert-option-year'))
    expect(host()).toHaveValue('Pepito de los palotes2025')
  })

  it('moves focus to the first option on open and cycles with arrow keys across inserts and transforms alike', () => {
    render(<Harness />)
    openMenu()
    expect(screen.getByTestId('field-insert-option-year')).toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('field-insert-menu'), { key: 'ArrowDown' })
    expect(screen.getByTestId('field-insert-option-artist')).toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('field-insert-menu'), { key: 'End' })
    expect(screen.getByTestId('field-insert-option-case-upper')).toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('field-insert-menu'), { key: 'ArrowDown' })
    expect(screen.getByTestId('field-insert-option-year')).toHaveFocus()
  })

  it('closes on Escape without changing the value and refocuses the input', () => {
    render(<Harness />)
    openMenu()
    fireEvent.keyDown(screen.getByTestId('field-insert-menu'), { key: 'Escape' })
    expect(screen.queryByTestId('field-insert-menu')).toBeNull()
    expect(host()).toHaveValue('Pepito de los palotes')
    expect(host()).toHaveFocus()
  })

  it('closes when the backdrop is clicked', () => {
    render(<Harness />)
    openMenu()
    fireEvent.click(screen.getByTestId('field-insert-backdrop'))
    expect(screen.queryByTestId('field-insert-menu')).toBeNull()
  })

  // Tab used to walk out of the open menu onto the invisible full-screen backdrop and
  // on through the form with the menu still hanging open. Tab closes it and hands focus
  // back to the field, and the backdrop (a pointer-only click catcher) is out of the Tab
  // order altogether.
  it('closes on Tab and returns focus to the field', () => {
    render(<Harness />)
    openMenu()
    fireEvent.keyDown(screen.getByTestId('field-insert-option-year'), { key: 'Tab' })
    expect(screen.queryByTestId('field-insert-menu')).toBeNull()
    expect(host()).toHaveFocus()
  })

  it('closes on Shift+Tab too and stays on the field', () => {
    render(<Harness />)
    openMenu()
    const carriedOn = fireEvent.keyDown(screen.getByTestId('field-insert-option-year'), {
      key: 'Tab',
      shiftKey: true,
    })
    expect(carriedOn).toBe(false)
    expect(screen.queryByTestId('field-insert-menu')).toBeNull()
    expect(host()).toHaveFocus()
  })

  it('keeps the backdrop out of the Tab order', () => {
    render(<Harness />)
    openMenu()
    expect(screen.getByTestId('field-insert-backdrop')).toHaveAttribute('tabindex', '-1')
  })

  // The editor's global shortcuts listen for arrows and Escape on the window; a key the
  // menu already handled must stop here, or ArrowDown also stepped the track list.
  it('keeps the keys it handles from reaching the global shortcuts', () => {
    const onWindowKey = vi.fn()
    window.addEventListener('keydown', onWindowKey)
    try {
      render(<Harness />)
      openMenu()
      const menu = screen.getByTestId('field-insert-menu')
      for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Escape']) {
        if (!screen.queryByTestId('field-insert-menu')) openMenu()
        fireEvent.keyDown(screen.queryByTestId('field-insert-menu') ?? menu, { key })
      }
      expect(onWindowKey).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', onWindowKey)
    }
  })
})

describe('FieldInsertMenu case transforms', () => {
  // The same menu that composes a field also fixes its case: rip tags often
  // arrive ALL CAPS, and each option previews its result so picking is one
  // informed click, exactly like the insert rows.
  it('offers case transforms on the current value, each with a preview of the result', () => {
    render(<Harness initial="PEPITO DE LOS PALOTES" />)
    openMenu()
    const title = screen.getByTestId('field-insert-option-case-title')
    expect(title).toHaveTextContent('Pepito De Los Palotes')
    fireEvent.click(title)
    expect(host().value).toBe('Pepito De Los Palotes')
  })

  it('replaces the whole value when a transform is picked, regardless of where the caret was', () => {
    render(<Harness initial="Pepito de los palotes" />)
    const input = host()
    input.focus()
    input.setSelectionRange(2, 2)
    openMenu()
    fireEvent.click(screen.getByTestId('field-insert-option-case-upper'))
    expect(host().value).toBe('PEPITO DE LOS PALOTES')
  })

  // A transform that changes nothing is a dead action — offering "UPPERCASE" on
  // an already-uppercase field would only make the menu feel broken.
  it('hides the transforms that would not change the value', () => {
    render(<Harness initial="PEPITO DE LOS PALOTES" />)
    openMenu()
    expect(screen.queryByTestId('field-insert-option-case-upper')).toBeNull()
    expect(screen.getByTestId('field-insert-option-case-lower')).toBeInTheDocument()
  })

  // Formatting needs no other filled field, so the trigger must exist even when
  // there is nothing to insert — the menu then offers only the transforms.
  it('opens with only transforms when no insert source has a value', () => {
    render(<Harness sources={[]} initial="PEPITO" />)
    openMenu()
    expect(screen.getByTestId('field-insert-option-case-title')).toBeInTheDocument()
  })

  it('renders nothing when there is neither a value to format nor a source to insert', () => {
    render(<Harness sources={[]} initial="" />)
    expect(screen.queryByTestId('field-insert-title')).toBeNull()
  })

  // The "without version" row rewrites the field with the pre-resolved clean value
  // (the editor strips the mix parenthetical), previewing it like the case rows.
  it('offers the clean result as a transform and applies it on pick', () => {
    render(<Harness initial="My Weapon (Original mix)" cleanResult="My Weapon" />)
    openMenu()
    const clean = screen.getByTestId('field-insert-option-clean')
    expect(clean).toHaveTextContent('My Weapon')
    fireEvent.click(clean)
    expect(host().value).toBe('My Weapon')
  })

  // The editor only passes cleanResult when there is something to strip, so an
  // empty field can still surface the row — its value comes from another field
  // (the title), not from this one.
  it('shows the clean row even when the field itself is empty', () => {
    render(<Harness sources={[]} initial="" cleanResult="My Weapon" />)
    openMenu()
    expect(screen.getByTestId('field-insert-option-clean')).toHaveTextContent('My Weapon')
  })

  // No cleanResult means nothing to strip; the row must not appear.
  it('omits the clean row when no clean result is provided', () => {
    render(<Harness initial="My Weapon" />)
    openMenu()
    expect(screen.queryByTestId('field-insert-option-clean')).toBeNull()
  })
})

describe('FieldInsertMenu strip numbering', () => {
  // The reported case: a rip title with a separator-less leading number and no tagged
  // track position. The in-field menu strips it (loose form), previewing the result so
  // the one-click clean is informed — this is exactly what ⌘K leaves alone in bulk.
  it('offers a strip-numbering row on the title that previews and applies the clean value', () => {
    render(<Harness initial="01 Label Red (Apokaliptip Remix)" />)
    openMenu()
    const row = screen.getByTestId('field-insert-option-strip-numbering')
    expect(row).toHaveTextContent('Label Red (Apokaliptip Remix)')
    fireEvent.click(row)
    expect(host().value).toBe('Label Red (Apokaliptip Remix)')
  })

  // The reported second case: the position and the title BOTH start with a number
  // ("02 3 Heads Label Red"). The row must strip only the "02" and keep "3 Heads" — the
  // preview proves it before the click.
  it('strips only the position when the title itself starts with a number', () => {
    render(<Harness initial="02 3 Heads Label Red" />)
    openMenu()
    const row = screen.getByTestId('field-insert-option-strip-numbering')
    expect(row).toHaveTextContent('3 Heads Label Red')
    fireEvent.click(row)
    expect(host().value).toBe('3 Heads Label Red')
  })

  // A dead row is worse than no row: an un-numbered title must not offer a strip that
  // changes nothing, mirroring how the case rows self-hide.
  it('hides the strip-numbering row when the title carries no numbering', () => {
    render(<Harness initial="Label Red" />)
    openMenu()
    expect(screen.queryByTestId('field-insert-option-strip-numbering')).toBeNull()
  })

  // The band-name trap: "3 Heads" has a leading digit but no zero and no separator, so
  // it is a title, not a position. The row must not appear — offering "3 Heads → Heads"
  // would invite mangling the tag.
  it('does not offer the row for a bare number that is part of the title', () => {
    render(<Harness initial="3 Heads" />)
    openMenu()
    expect(screen.queryByTestId('field-insert-option-strip-numbering')).toBeNull()
  })

  // A parenthesized position with a zero inside ("(02) Heads Label Red"): the closing
  // paren makes it unambiguous numbering, so the row appears and previews the clean value.
  it('offers the row for a parenthesized zero-padded position', () => {
    render(<Harness initial="(02) Heads Label Red (Apokaliptip Remix)" />)
    openMenu()
    const row = screen.getByTestId('field-insert-option-strip-numbering')
    expect(row).toHaveTextContent('Heads Label Red (Apokaliptip Remix)')
    fireEvent.click(row)
    expect(host().value).toBe('Heads Label Red (Apokaliptip Remix)')
  })

  // Only titles wear rip numbering; offering the row on artist/album/genre would be
  // noise, so the field name gates it even when the value happens to start with a number.
  it('never offers the strip-numbering row on a non-title field', () => {
    render(<Harness fieldName="artist" initial="01 DJ Pepito" />)
    openMenu('artist')
    expect(screen.queryByTestId('field-insert-option-strip-numbering')).toBeNull()
  })
})

// Settings > Naming offers 35 fields: about 1000 px of menu with no scroll of its own, cut
// at 726 px by the Settings pane on a 900 px window, so half the fields were out of reach
// unless the whole pane was scrolled under it. Out of the pane and placed in the window
// under its field, it gets the room the window has and scrolls inside it.
describe('FieldInsertMenu placement', () => {
  const many: InsertSource[] = Array.from({ length: 35 }, (_, i) => ({
    key: `f${i}`,
    label: `Field ${i}`,
    value: `v${i}`,
  }))

  function openIn900(): HTMLElement {
    window.innerHeight = 900
    render(
      <div data-testid="settings-pane">
        <Harness sources={many} />
      </div>,
    )
    const field = screen.getByTestId('host').parentElement as HTMLElement
    field.getBoundingClientRect = () =>
      ({ top: 130, bottom: 166, left: 700, right: 1100, width: 400, height: 36 }) as DOMRect
    fireEvent.click(screen.getByTestId('field-insert-title'))
    return screen.getByTestId('field-insert-menu')
  }

  it('opens outside the pane that would clip it', () => {
    const menu = openIn900()
    expect(screen.getByTestId('settings-pane')).not.toContainElement(menu)
    expect(screen.getByTestId('settings-pane')).not.toContainElement(
      screen.getByTestId('field-insert-backdrop'),
    )
  })

  // Out of the pane it is also out of the Settings dialog: a backdrop under the dialog's
  // overlay let a click beside the menu land on Settings instead of closing the menu, and a
  // click on the dimmed edge close Settings with it.
  it('keeps its backdrop over the dialog it opened from', () => {
    const layer = (el: Element): number => Number((el as HTMLElement).style.zIndex)
    render(
      <ModalShell onClose={vi.fn()} backdropTestId="shell-backdrop" className="w-80">
        <Harness sources={many} />
      </ModalShell>,
    )
    fireEvent.click(screen.getByTestId('field-insert-title'))
    const overlay = screen.getByTestId('shell-backdrop').parentElement as Element
    expect(layer(screen.getByTestId('field-insert-backdrop'))).toBeGreaterThanOrEqual(
      layer(overlay),
    )
  })

  it('fits the menu in the window under its field', () => {
    const style = openIn900().style
    expect(Number.parseFloat(style.top)).toBeGreaterThanOrEqual(166)
    expect(Number.parseFloat(style.maxHeight)).toBeLessThanOrEqual(900 - 166)
  })
})

// ↓ at the end of the text, or Space on the «…», opens the menu from the keyboard, and a
// keystroke expects its answer on the next frame: no pop there. The click keeps it.
describe('FieldInsertMenu entrance', () => {
  it('opens without the pop when a key opened it', () => {
    render(<Harness />)
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('field-insert-title'))
    expect(screen.getByTestId('field-insert-menu')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click opened it', () => {
    render(<Harness />)
    fireEvent.pointerDown(window)
    openMenu()
    expect(screen.getByTestId('field-insert-menu')).toHaveAttribute('data-bare', 'false')
  })
})
