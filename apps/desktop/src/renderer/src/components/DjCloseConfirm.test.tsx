// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import type { DjApi, DjConfirmClose } from '../../../shared/djApi'
import { djReads, installApi } from '../test/api'
import { DjCloseConfirm } from './DjCloseConfirm'

afterEach(cleanup)

let ask: (question: DjConfirmClose) => void = () => {}
let withdraw: (id: number) => void = () => {}
const answer = vi.fn<DjApi['answerConfirmClose']>()

beforeEach(() => {
  answer.mockClear()
  installApi({
    dj: {
      ...djReads(),
      onConfirmClose: (cb) => {
        ask = cb
        return () => {
          ask = () => {}
        }
      },
      onConfirmCloseWithdrawn: (cb) => {
        withdraw = cb
        return () => {
          withdraw = () => {}
        }
      },
      answerConfirmClose: answer,
    },
  })
})

const QUESTION: DjConfirmClose = {
  id: 7,
  title: 'Close rekordbox?',
  message: 'Surco needs it closed to write your cues.',
  confirmLabel: 'Close rekordbox',
  cancelLabel: 'Not now',
}

function askNow(question: DjConfirmClose = QUESTION) {
  render(<DjCloseConfirm />)
  act(() => ask(question))
}

describe('DjCloseConfirm', () => {
  // Closing rekordbox mid-set stops the music, so the question has to be in Surco's own
  // dialog with the main process's wording and buttons, and only a click on confirm closes.
  it('shows the question the main process asked with its own buttons', () => {
    askNow()
    expect(screen.getByText('Close rekordbox?')).toBeInTheDocument()
    expect(screen.getByTestId('confirm-message')).toHaveTextContent(
      'Surco needs it closed to write your cues.',
    )
    expect(screen.getByTestId('confirm-ok')).toHaveTextContent('Close rekordbox')
    expect(screen.getByTestId('confirm-cancel')).toHaveTextContent('Not now')
    expect(screen.getByTestId('confirm-ok')).toHaveAttribute('data-destructive', 'false')
  })

  it('answers yes once when the DJ confirms, so the program closes and the write goes on', async () => {
    askNow()
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(answer).toHaveBeenCalledTimes(1)
    expect(answer).toHaveBeenCalledWith(7, true)
    await waitFor(() => expect(screen.queryByText('Close rekordbox?')).not.toBeInTheDocument())
  })

  // A page too busy to show the question in time gets it after the native box already
  // answered it; showing it then would ask twice and its answer would close nothing.
  it('drops a question the main process took back, without answering it', async () => {
    askNow()
    act(() => withdraw(7))
    await waitFor(() => expect(screen.queryByText('Close rekordbox?')).not.toBeInTheDocument())
    expect(answer).not.toHaveBeenCalled()
  })

  it('answers no when the DJ cancels, so the program keeps playing', () => {
    askNow()
    fireEvent.click(screen.getByTestId('confirm-cancel'))
    expect(answer).toHaveBeenCalledTimes(1)
    expect(answer).toHaveBeenCalledWith(7, false)
  })

  it('answers no on Escape, so a reflex key never closes the program', () => {
    askNow()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(answer).toHaveBeenCalledWith(7, false)
  })

  // The question can come from a write started in a sheet (Copies, Music review) whose own
  // Escape listens on window in capture too; one Escape must answer only the question.
  it('keeps Escape from also closing the sheet the question came from', () => {
    render(<DjCloseConfirm />)
    const sheet = vi.fn()
    window.addEventListener('keydown', sheet, true)
    try {
      act(() => ask(QUESTION))
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
      expect(answer).toHaveBeenCalledWith(7, false)
      expect(sheet).not.toHaveBeenCalled()
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(sheet).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener('keydown', sheet, true)
    }
  })

  // A no cancels the export or the restore that asked, so a stray click beside the dialog
  // must not answer for the DJ; only the two buttons and Escape do.
  it('keeps the question up on a click outside the dialog', () => {
    askNow()
    fireEvent.click(screen.getByTestId('confirm-backdrop'))
    expect(answer).not.toHaveBeenCalled()
    expect(screen.getByText('Close rekordbox?')).toBeInTheDocument()
  })

  it('asks a second question after the first is answered, so two programs never share one answer', async () => {
    askNow()
    act(() =>
      ask({ ...QUESTION, id: 8, title: 'Close Engine DJ?', confirmLabel: 'Close Engine DJ' }),
    )
    fireEvent.click(screen.getByTestId('confirm-cancel'))
    expect(answer).toHaveBeenCalledWith(7, false)
    await waitFor(() => expect(screen.getByText('Close Engine DJ?')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(answer).toHaveBeenLastCalledWith(8, true)
  })
})
