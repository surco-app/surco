// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BatchDoneLine } from './BatchDoneLine'

afterEach(cleanup)

describe('BatchDoneLine', () => {
  it('says what the batch did, so the DJ knows it is already saved', () => {
    render(<BatchDoneLine testid="done" text="3 cues guardados en 1 pista" />)

    expect(screen.getByTestId('done')).toHaveTextContent('3 cues guardados en 1 pista')
    expect(screen.getByRole('status')).toBe(screen.getByTestId('done'))
  })

  // A green ✓ on «Recorte aplicado en 0 pistas» reads as a success for a run that did nothing.
  it('draws the ✓ only when the batch did something', () => {
    const { rerender } = render(<BatchDoneLine testid="done" text="Hecho" />)
    expect(screen.getByTestId('done-check')).toBeInTheDocument()
    rerender(<BatchDoneLine testid="done" text="Nada" empty />)
    expect(screen.queryByTestId('done-check')).toBeNull()
    expect(screen.getByTestId('done')).toHaveTextContent('Nada')
  })

  it('offers no Deshacer when there is nothing to undo', () => {
    render(<BatchDoneLine testid="done" text="Hecho" />)

    expect(screen.queryByTestId('done-undo')).toBeNull()
  })

  it('undoes the batch from its own line, so the way back sits beside what was done', () => {
    const onUndo = vi.fn()
    render(<BatchDoneLine testid="done" text="Hecho" undoLabel="Deshacer" onUndo={onUndo} />)

    const undo = screen.getByTestId('done-undo')
    expect(undo).toHaveTextContent('Deshacer')
    fireEvent.click(undo)
    expect(onUndo).toHaveBeenCalledOnce()
  })

  it('takes no Deshacer without its label, so the button is never empty', () => {
    // @ts-expect-error an onUndo with no undoLabel would draw an empty button
    render(<BatchDoneLine testid="done" text="Hecho" onUndo={() => {}} />)
  })

  it('turns Deshacer off while busy, so a second click does not undo twice', () => {
    const onUndo = vi.fn()
    render(<BatchDoneLine testid="done" text="Hecho" undoLabel="Deshacer" onUndo={onUndo} busy />)

    expect(screen.getByTestId('done-undo')).toBeDisabled()
  })
})
