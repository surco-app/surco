// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CustomField, TrackMetadata } from '../../../shared/types'
import i18n from './../i18n'
import { RenameModal } from './RenameModal'

afterEach(cleanup)

const chips = (): string[] =>
  screen.getAllByTestId('rename-chip').map((chip) => chip.textContent ?? '')

function caretAt(node: Node, offset: number): void {
  const range = document.createRange()
  range.setStart(node, offset)
  range.collapse(true)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

const META = { artist: 'Aladino', title: 'Make It Right Now' } as TrackMetadata

function renderModal(
  over: {
    initialFormat?: string
    meta?: Partial<TrackMetadata>
    customFields?: CustomField[]
  } = {},
): {
  onApply: ReturnType<typeof vi.fn>
  onClose: ReturnType<typeof vi.fn>
} {
  const onApply = vi.fn()
  const onClose = vi.fn()
  render(
    <RenameModal
      meta={{ ...META, ...over.meta }}
      initialFormat={over.initialFormat ?? '{artist} - {title}'}
      extension="aiff"
      customFields={over.customFields ?? []}
      onApply={onApply}
      onClose={onClose}
    />,
  )
  return { onApply, onClose }
}

const selectAll = (field: HTMLElement): void => {
  const range = document.createRange()
  range.selectNodeContents(field)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

// The field rebuilds itself from the pattern on every chip edit, which wipes the browser's own
// undo: ⌘Z did nothing after a chip was inserted, deleted or text pasted. Surco keeps the
// steps itself, and a copy carries the fields as {field} so pasting it brings the chips back.
describe('RenameModal undo and clipboard', () => {
  const undo = (field: HTMLElement) => fireEvent.keyDown(field, { key: 'z', metaKey: true })
  const redo = (field: HTMLElement) =>
    fireEvent.keyDown(field, { key: 'z', metaKey: true, shiftKey: true })

  it('undoes and redoes a chip inserted from the list', () => {
    renderModal()
    const field = screen.getByTestId('rename-format')
    caretAt(field, 0)
    fireEvent.click(screen.getByTestId('rename-token-bpm'))
    undo(field)
    expect(chips()).toEqual(['Artist', 'Title'])
    redo(field)
    expect(chips()).toEqual(['BPM', 'Artist', 'Title'])
  })

  it('undoes typed text', () => {
    renderModal({ initialFormat: '{artist}' })
    const field = screen.getByTestId('rename-format')
    field.append(' (edit)')
    fireEvent.input(field)
    undo(field)
    expect(field.textContent).toBe('Artist')
    expect(screen.getByTestId('rename-preview')).toHaveTextContent('Aladino.aiff')
  })

  it('undoes a chip deleted with Backspace', () => {
    renderModal()
    const field = screen.getByTestId('rename-format')
    caretAt(field, field.childNodes.length)
    fireEvent.keyDown(field, { key: 'Backspace' })
    undo(field)
    expect(chips()).toEqual(['Artist', 'Title'])
  })

  it('undoes a paste', () => {
    renderModal({ initialFormat: '{artist}' })
    const field = screen.getByTestId('rename-format')
    caretAt(field, field.childNodes.length)
    fireEvent.paste(field, { clipboardData: { getData: () => ' - {title}' } })
    expect(chips()).toEqual(['Artist', 'Title'])
    undo(field)
    expect(chips()).toEqual(['Artist'])
    expect(field.textContent).toBe('Artist')
  })

  it('copies the fields as {field}, not as their names', () => {
    renderModal()
    const field = screen.getByTestId('rename-format')
    selectAll(field)
    const setData = vi.fn()
    fireEvent.copy(field, { clipboardData: { setData } })
    expect(setData).toHaveBeenCalledWith('text/plain', '{artist} - {title}')
  })

  it('cuts the fields as {field} and takes them out of the pattern, undoably', () => {
    renderModal()
    const field = screen.getByTestId('rename-format')
    selectAll(field)
    const setData = vi.fn()
    fireEvent.cut(field, { clipboardData: { setData } })
    expect(setData).toHaveBeenCalledWith('text/plain', '{artist} - {title}')
    expect(field.textContent).toBe('')
    undo(field)
    expect(chips()).toEqual(['Artist', 'Title'])
  })
})

describe('RenameModal', () => {
  // The user's own fields are tokens like Surco's: a chip under their name inserts the
  // key, and the preview fills it from the track.
  it('offers a custom field as a token and previews its value', () => {
    renderModal({
      initialFormat: '{artist}',
      meta: { custom: { vinylCondition: 'VG+' } },
      customFields: [{ key: 'vinylCondition', label: 'Estado del vinilo' }],
    })
    const chip = screen.getByTestId('rename-token-vinylCondition')
    expect(chip).toHaveTextContent('Estado del vinilo')
    fireEvent.click(chip)
    expect(screen.getByTestId('rename-preview')).toHaveTextContent('AladinoVG+')
  })

  // 35 chips in one heap weighed ISRC the same as Artist. The everyday fields come grouped
  // and in sight; the catalogue and credits wait behind one button, counted, so the dialog
  // opens on what a file name is actually built from.
  it('shows the everyday fields in named groups and keeps the catalogue ones behind a button', () => {
    renderModal()
    expect(screen.getByTestId('rename-group-identity')).toHaveTextContent('Basics')
    expect(screen.getByTestId('rename-group-dj')).toHaveTextContent('For DJing')
    expect(screen.getByTestId('rename-token-artist')).toBeInTheDocument()
    expect(screen.getByTestId('rename-token-bpm')).toBeInTheDocument()
    expect(screen.queryByTestId('rename-token-isrc')).toBeNull()
    const more = screen.getByTestId('rename-more-fields')
    expect(more).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('rename-group-catalog')).toHaveTextContent('Release and credits')
    fireEvent.click(screen.getByTestId('rename-token-isrc'))
    expect(chips()).toEqual(['Artist', 'Title', 'ISRC'])
  })

  // With every field listed the dialog outgrew the smallest window and Apply went out through
  // its bottom edge. The fields scroll; the pattern, the preview and the buttons stay in sight.
  it('scrolls its fields inside the dialog and keeps the preview and Apply out of the scroll', () => {
    renderModal()
    const list = screen.getByTestId('rename-fields')
    expect(list).toHaveClass('min-h-0', 'overflow-y-auto')
    expect(list).toContainElement(screen.getByTestId('rename-more-fields'))
    for (const id of ['rename-format', 'rename-preview', 'rename-apply'])
      expect(list).not.toContainElement(screen.getByTestId(id))
    // A pattern of two lines was squeezed along with the fields and spilled out of its box.
    expect(screen.getByTestId('rename-format')).toHaveClass('shrink-0')
  })

  it('exposes an accessible name on the dialog', () => {
    renderModal()
    expect(screen.getByRole('dialog')).toHaveAccessibleName()
  })

  it('lets the title and the token groups explain the dialog without a subtitle restating them', () => {
    renderModal()
    expect(screen.queryByText(/Combine text and metadata/)).toBeNull()
  })

  // The pattern field is the whole dialog; with only a placeholder a screen reader
  // announced a bare "edit text" and the placeholder vanished as soon as it was typed in.
  it('names the format field for assistive tech', () => {
    renderModal()
    expect(screen.getByTestId('rename-format')).toHaveAccessibleName(
      i18n.t('settings.filenameFormat'),
    )
  })

  // Enter in the pattern field submits the dialog's form instead of doing nothing.
  it('applies the rendered name when the form is submitted (Enter)', () => {
    const { onApply, onClose } = renderModal()
    fireEvent.submit(screen.getByTestId('rename-format').closest('form') as HTMLFormElement)
    expect(onApply).toHaveBeenCalledWith('Aladino - Make It Right Now')
    expect(onClose).toHaveBeenCalled()
  })

  // The dialog opens seeded with the saved pattern so the common case is one click,
  // and the preview proves what the name becomes for THIS track before committing.
  it('seeds the saved pattern and previews it against the track', () => {
    renderModal()
    expect(chips()).toEqual(['Artist', 'Title'])
    expect(screen.getByTestId('rename-preview')).toHaveTextContent(
      'Aladino - Make It Right Now.aiff',
    )
  })

  // Chips are the no-typing path to a valid token; inserting one must extend the
  // pattern (and thus the preview) rather than replace it.
  it('appends a field token when its chip is clicked', () => {
    renderModal({ initialFormat: '{artist}' })
    fireEvent.click(screen.getByTestId('rename-token-title'))
    expect(chips()).toEqual(['Artist', 'Title'])
    expect(screen.getByTestId('rename-preview')).toHaveTextContent('AladinoMake It Right Now.aiff')
  })

  // "{artist} - {title}" asked the user to read and type a template syntax; like Finder's
  // Rename → Format, each field is one chip under its own name and only the free text is text.
  it('shows each field of the pattern as a chip under its name, with the free text between them as text', () => {
    renderModal()
    const field = screen.getByTestId('rename-format')
    expect(field).toHaveTextContent('Artist - Title')
    expect(field).not.toHaveTextContent('{')
  })

  // A chip is one thing to the user, so one Backspace takes all of it; leaving "{artis" behind
  // would hand them back the syntax the chips exist to hide.
  it('removes a whole chip with one Backspace right after it', () => {
    renderModal()
    const field = screen.getByTestId('rename-format')
    caretAt(field, field.childNodes.length)
    fireEvent.keyDown(field, { key: 'Backspace' })
    expect(chips()).toEqual(['Artist'])
    expect(field.textContent).toBe('Artist - ')
  })

  // The field chips are how the user builds the name without typing braces, so one has to land
  // where the caret is, not always at the end.
  it('inserts a field chip at the caret', () => {
    renderModal()
    const field = screen.getByTestId('rename-format')
    caretAt(field, 0)
    fireEvent.click(screen.getByTestId('rename-token-bpm'))
    expect(chips()).toEqual(['BPM', 'Artist', 'Title'])
  })

  // Free text is typed as usual and lands in the name as typed.
  it('keeps typed text as text in the name', () => {
    renderModal({ initialFormat: '{artist}' })
    const field = screen.getByTestId('rename-format')
    field.append(' (edit)')
    fireEvent.input(field)
    expect(chips()).toEqual(['Artist'])
    expect(screen.getByTestId('rename-preview')).toHaveTextContent('Aladino (edit).aiff')
  })

  // Someone who knows the syntax can still type a field in braces; it becomes its chip.
  it('turns a field typed in braces into its chip', () => {
    renderModal({ initialFormat: '' })
    const field = screen.getByTestId('rename-format')
    field.append('{title}')
    fireEvent.input(field)
    expect(chips()).toEqual(['Title'])
  })

  // Enter means "apply" in a one-line name field; a line break can't be in a file name.
  it('applies on Enter instead of breaking the line', () => {
    const { onApply } = renderModal()
    fireEvent.keyDown(screen.getByTestId('rename-format'), { key: 'Enter' })
    expect(onApply).toHaveBeenCalledWith('Aladino - Make It Right Now')
  })

  // Japanese input confirms a word with Enter while it composes: that Enter belongs to the
  // input method, and applying there renamed the track to a half-typed name.
  it('does not apply on the Enter that confirms an input method word', () => {
    const { onApply } = renderModal()
    fireEvent.keyDown(screen.getByTestId('rename-format'), { key: 'Enter', isComposing: true })
    expect(onApply).not.toHaveBeenCalled()
  })

  // Apply is the whole point: it writes the rendered name back (without extension,
  // which the field appends) and dismisses the dialog.
  it('applies the rendered name and closes', () => {
    const { onApply, onClose } = renderModal()
    fireEvent.click(screen.getByTestId('rename-apply'))
    expect(onApply).toHaveBeenCalledWith('Aladino - Make It Right Now')
    expect(onClose).toHaveBeenCalled()
  })

  it('closes without applying when cancelled', () => {
    const { onApply, onClose } = renderModal()
    fireEvent.click(screen.getByTestId('rename-cancel'))
    expect(onApply).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  // An empty render would rename the file to just its extension, so Apply is blocked
  // until the pattern produces something.
  it('disables apply when the pattern renders empty', () => {
    renderModal({ initialFormat: '', meta: { artist: '', title: '' } })
    expect(screen.getByTestId('rename-apply')).toBeDisabled()
  })
})
