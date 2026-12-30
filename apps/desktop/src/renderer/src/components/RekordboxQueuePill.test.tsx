// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import type { RekordboxQueueState } from '../../../shared/types'
import { SERATO_QUEUE_WORDS } from '../lib/rekordboxQueueText'
import { RekordboxQueuePill } from './RekordboxQueuePill'

afterEach(cleanup)

const STATE: RekordboxQueueState = {
  tracks: 1,
  changes: 1,
  items: [
    {
      key: 'track:/m/a.wav',
      label: 'Sister Nancy - Bam Bam',
      parts: [{ kind: 'collection' }, { kind: 'playlists', names: ['Makina', 'Cierre'] }],
    },
    { key: 'edit:e1', label: 'House', parts: [{ kind: 'tree', edit: 'rename' }] },
  ],
}

function setup(state = STATE) {
  const onApplyNow = vi.fn()
  const onDiscard = vi.fn()
  render(<RekordboxQueuePill state={state} onApplyNow={onApplyNow} onDiscard={onDiscard} />)
  return { onApplyNow, onDiscard }
}

describe('RekordboxQueuePill', () => {
  // Once the program is found closed the queue is being written: a clock would say it waits.
  it('spins a wheel in place of its clock while it writes', () => {
    setup({ ...STATE, writing: true })
    expect(screen.getByTestId('rekordbox-queue-pill-writing')).toBeInTheDocument()
    expect(screen.queryByTestId('rekordbox-queue-pill-waiting')).toBeNull()
  })

  it('keeps its clock while what it holds waits for the program to close', () => {
    setup()
    expect(screen.getByTestId('rekordbox-queue-pill-waiting')).toBeInTheDocument()
    expect(screen.queryByTestId('rekordbox-queue-pill-writing')).toBeNull()
  })

  it('keeps its clock on a queue on hold, which writes nothing until the DJ chooses', () => {
    setup({ ...STATE, writing: true, halted: true })
    expect(screen.getByTestId('rekordbox-queue-pill-waiting')).toBeInTheDocument()
  })

  // The pill says it waits until the program closes, then that it writes: two lengths, and the
  // title bar's pills to its left slid along when the words changed. Its place holds both for
  // what it carries, so the change of words moves nothing.
  it('is as wide while it waits as while it writes what it carries', () => {
    setup({ ...STATE, tracks: 3 })
    const sizers = screen.getAllByTestId('rekordbox-queue-pill-sizer')
    expect(sizers.map((sizer) => sizer.textContent)).toEqual([
      '3 tracks wait for you to close rekordbox',
      'Writing 3 tracks to rekordbox',
    ])
    for (const sizer of sizers) expect(sizer).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('rekordbox-queue-pill')).not.toContainElement(sizers[0])
  })

  it('is not there when nothing waits', () => {
    setup({ tracks: 0, changes: 0, items: [] })
    expect(screen.queryByTestId('rekordbox-queue-pill')).toBeNull()
  })

  it('explains a queue on hold and that only Apply now or Discard moves it', () => {
    setup({ ...STATE, halted: true })
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    expect(screen.getByTestId('rekordbox-queue-halted')).toHaveTextContent(
      'The last change could not be saved or undone. Surco will not touch the collection until you choose Apply now or Discard. Apply now replaces the backup copy master.db.surco-backup, so if anything looks wrong, restore from it first',
    )
  })

  it('offers only Discard on a held queue with nothing left in it, since Discard is what lifts the hold', () => {
    setup({ tracks: 0, changes: 0, items: [], halted: true })
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    expect(screen.queryByTestId('rekordbox-queue-apply')).toBeNull()
    expect(screen.getByTestId('rekordbox-queue-discard')).toBeInTheDocument()
  })

  it('counts what waits for another collection apart from what this one will get', () => {
    setup({ ...STATE, elsewhere: 2 })
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    expect(screen.getByTestId('rekordbox-queue-elsewhere')).toHaveTextContent(
      '2 changes wait for another rekordbox collection. They will be applied when you go back to it',
    )
    expect(screen.getByTestId('rekordbox-queue-item-edit:e1')).toBeInTheDocument()
  })

  it('shows what waits for another collection when nothing waits for this one, so it can be discarded', () => {
    setup({ tracks: 0, changes: 0, items: [], elsewhere: 1 })
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    expect(screen.getByTestId('rekordbox-queue-elsewhere')).toHaveTextContent(
      '1 change waits for another rekordbox collection. It will be applied when you go back to it',
    )
    expect(screen.queryByTestId('rekordbox-queue-apply')).toBeNull()
    expect(screen.getByTestId('rekordbox-queue-discard')).toBeInTheDocument()
  })

  it('counts the waiting tracks', () => {
    setup()
    expect(screen.getByTestId('rekordbox-queue-pill')).toHaveTextContent(
      '1 track waits for you to close rekordbox',
    )
  })

  it('lists each track and what happens to it so the DJ checks what will land before closing rekordbox', () => {
    setup()
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    expect(screen.getByTestId('rekordbox-queue-item-track:/m/a.wav')).toHaveTextContent(
      'Sister Nancy - Bam Bam',
    )
    expect(screen.getByTestId('rekordbox-queue-item-track:/m/a.wav')).toHaveTextContent(
      'added to the collection, to Makina, Cierre',
    )
    expect(screen.getByTestId('rekordbox-queue-item-edit:e1')).toHaveTextContent('House')
  })

  it('words what waits for Serato in library and crates', () => {
    render(
      <RekordboxQueuePill
        state={{
          ...STATE,
          items: [
            { key: 'track:/m/a.wav', label: 'Bam Bam', parts: [{ kind: 'collection' }] },
            { key: 'track:/m/b.wav', label: 'Tengo', parts: [{ kind: 'playlists', names: [] }] },
          ],
        }}
        onApplyNow={vi.fn()}
        onDiscard={vi.fn()}
        words={SERATO_QUEUE_WORDS}
      />,
    )
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    expect(screen.getByTestId('rekordbox-queue-item-track:/m/a.wav')).toHaveTextContent(
      'added to the library',
    )
    expect(screen.getByTestId('rekordbox-queue-item-track:/m/b.wav')).toHaveTextContent(
      'out of its crates',
    )
  })

  it('applies now from the menu', () => {
    const { onApplyNow } = setup()
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    fireEvent.click(screen.getByTestId('rekordbox-queue-apply'))
    expect(onApplyNow).toHaveBeenCalled()
  })

  it('asks before discarding because the edits go back to what rekordbox says and that cannot be undone', () => {
    const { onDiscard } = setup()
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard'))
    expect(onDiscard).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard-no'))
    expect(onDiscard).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard'))
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard-yes'))
    expect(onDiscard).toHaveBeenCalled()
  })

  it('closes the menu on Escape', () => {
    setup()
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('rekordbox-queue-menu')).toBeNull()
  })

  it('closes the menu on a pointer press outside it but not inside', () => {
    setup()
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    fireEvent.pointerDown(screen.getByTestId('rekordbox-queue-menu'))
    expect(screen.getByTestId('rekordbox-queue-menu')).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByTestId('rekordbox-queue-menu')).toBeNull()
  })

  it('does not come back already open after the queue empties and fills again', () => {
    const view = render(
      <RekordboxQueuePill state={STATE} onApplyNow={vi.fn()} onDiscard={vi.fn()} />,
    )
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard'))
    const empty = { tracks: 0, changes: 0, items: [] }
    view.rerender(<RekordboxQueuePill state={empty} onApplyNow={vi.fn()} onDiscard={vi.fn()} />)
    view.rerender(<RekordboxQueuePill state={STATE} onApplyNow={vi.fn()} onDiscard={vi.fn()} />)
    expect(screen.queryByTestId('rekordbox-queue-menu')).toBeNull()
  })

  it('keeps Escape to itself so the app behind does not also react', () => {
    setup()
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    window.removeEventListener('keydown', behind)
    expect(behind).not.toHaveBeenCalled()
  })
})

// A keystroke gets its menu on the next frame; a click keeps the pop.
describe('RekordboxQueuePill menu entrance', () => {
  it('opens without the pop when a key opened it', () => {
    setup()
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    expect(screen.getByTestId('rekordbox-queue-menu')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click opened it', () => {
    setup()
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('rekordbox-queue-pill'))
    expect(screen.getByTestId('rekordbox-queue-menu')).toHaveAttribute('data-bare', 'false')
  })
})
