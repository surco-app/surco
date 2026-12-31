// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { MoveToModal, type MoveToProps } from './MoveToModal'

afterEach(cleanup)

const rows = [
  { key: 'a', title: 'Easy Lady', artist: 'L. Dedalo' },
  { key: 'b', title: 'Lie To Me', artist: 'Anneke' },
  { key: 'c', title: 'Masia', artist: 'Machaca' },
]

function open(over: Partial<MoveToProps> = {}) {
  const onMove = vi.fn()
  const onClose = vi.fn()
  render(
    <MoveToModal
      list={{ rows, order: ['a', 's1', 'b', 'c'] }}
      picked={['c']}
      onMove={onMove}
      onClose={onClose}
      {...over}
    />,
  )
  return { onMove, onClose, input: screen.getByTestId('move-to-input') }
}

describe('MoveToModal', () => {
  // Asked from the keyboard, answered from the keyboard: the number and Return, nothing else.
  it('moves to the number typed with Return and closes', () => {
    const { onMove, onClose, input } = open()
    expect(input).toHaveFocus()
    fireEvent.change(input, { target: { value: '2' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onMove).toHaveBeenCalledWith({ after: 'a', before: 's1', position: 2 }, false)
    expect(onClose).toHaveBeenCalled()
  })

  it('names the playlist when the tracks come from elsewhere, with no block to choose', () => {
    open({ picked: [], adding: { count: 1, name: 'Bolo', playlist: '90s' } })
    expect(screen.getByTestId('move-to-title')).toHaveTextContent('Add “Bolo” to “90s”')
    expect(screen.queryByTestId('move-to-scope-block')).toBeNull()
  })

  // The number alone does not say where it lands: the DJ reads the track it will follow.
  it('names the track it will go after, with the position it will take', () => {
    const { input } = open()
    fireEvent.change(input, { target: { value: 'dedalo' } })
    expect(screen.getByTestId('move-to-option')).toHaveTextContent('2after Easy LadyL. Dedalo')
  })

  it('goes to the place picked with the arrows', () => {
    const { onMove, input } = open()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ after: 'b' }), false)
  })

  // Return also accepts what a Japanese keyboard is composing: it is still the search being
  // typed, not the answer.
  it('waits for the text being composed before taking Return', () => {
    const { onMove, input } = open()
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(onMove).not.toHaveBeenCalled()
  })

  it('moves nothing and stays open when no track matches', () => {
    const { onMove, onClose, input } = open()
    fireEvent.change(input, { target: { value: 'zzz' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onMove).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  // The block says how many tracks go with it before anything moves, and the field keeps the
  // focus so the place can be typed straight after.
  it('moves the whole block when asked, saying how many tracks go', () => {
    const { onMove, input } = open()
    expect(screen.getByTestId('move-to-title')).toHaveTextContent('Masia')
    fireEvent.click(screen.getByTestId('move-to-scope-block'))
    expect(screen.getByTestId('move-to-title')).toHaveTextContent('Move 2 tracks')
    expect(input).toHaveFocus()
    fireEvent.change(input, { target: { value: '1' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ after: null }), true)
  })

  it('offers no block in a playlist without separators, where it would be all of it', () => {
    open({ list: { rows, order: ['a', 'b', 'c'] } })
    expect(screen.queryByTestId('move-to-scope-block')).not.toBeInTheDocument()
  })
})
