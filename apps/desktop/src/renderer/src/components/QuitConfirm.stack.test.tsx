// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { startDraft } from '../../../shared/cueDraft'
import { MIX_IN } from '../../../shared/cueFlows'
import type { DjApi, DjConfirmClose } from '../../../shared/djApi'
import type { QuitApi, QuitAsk } from '../../../shared/quitApi'
import { cueDraftKey, keepDraft, resetCueSession } from '../lib/cueSession'
import type { CueDraftsSaveAll } from '../lib/saveCueDrafts'
import { djReads, installApi } from '../test/api'
import { DjCloseConfirm } from './DjCloseConfirm'
import { QuitConfirm } from './QuitConfirm'

const saveAllCueDrafts = vi.hoisted(() => vi.fn<() => Promise<CueDraftsSaveAll>>())
vi.mock('../lib/saveCueDrafts', () => ({
  saveAllCueDrafts,
  quitSaveRunning: () => false,
  quitSaveSettled: async () => {},
  readsOtherAudio: () => false,
}))

let askQuit: (question: QuitAsk) => void = () => {}
let askDj: (question: DjConfirmClose) => void = () => {}
const answerQuit = vi.fn<QuitApi['answer']>()
const answerDj = vi.fn<DjApi['answerConfirmClose']>()

beforeEach(() => {
  answerQuit.mockClear()
  answerDj.mockClear()
  saveAllCueDrafts.mockReset()
  installApi({
    quit: {
      onAsk: (cb) => {
        askQuit = cb
        return () => {}
      },
      onWithdrawn: () => () => {},
      seen: () => {},
      answer: answerQuit,
    },
    dj: {
      ...djReads(),
      onConfirmClose: (cb) => {
        askDj = cb
        return () => {}
      },
      onConfirmCloseWithdrawn: () => () => {},
      answerConfirmClose: answerDj,
    },
  })
  const contentId = 'engine:1'
  keepDraft(contentId, cueDraftKey(contentId, 'f0', null), startDraft([], MIX_IN.id), {
    path: '/m/a.wav',
    label: 'A',
    fingerprint: 'f0',
  })
})

afterEach(() => {
  cleanup()
  resetCueSession()
})

const DJ_QUESTION: DjConfirmClose = {
  id: 7,
  title: 'Close Engine DJ?',
  message: 'Surco needs it closed to write your cues.',
  confirmLabel: 'Close Engine DJ',
  cancelLabel: 'Not now',
}

// Mounted in App's order: the DJ question comes after, so it shows on top of the quit dialog.
function mountAsApp(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <QuitConfirm trackOf={() => undefined} nowPlaying={() => []} />
      <DjCloseConfirm />
    </QueryClientProvider>,
  )
  act(() => askQuit({ id: 4, running: 0, exporting: false, playing: false, recording: false }))
}

describe('QuitConfirm under a DJ close question', () => {
  // Saving the cues can make main ask to close Engine DJ; the DJ answers the question on top,
  // and the quit dialog underneath has to stay up waiting for its save.
  it('gives Escape to the DJ question raised by the save', async () => {
    mountAsApp()
    saveAllCueDrafts.mockReturnValue(new Promise(() => {}))
    fireEvent.click(screen.getByTestId('quit-save'))
    act(() => askDj(DJ_QUESTION))
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(answerDj).toHaveBeenCalledWith(7, false)
    expect(answerQuit).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByText('Close Engine DJ?')).not.toBeInTheDocument())
    expect(screen.getByTestId('quit-dialog')).toBeInTheDocument()
  })

  it('gives Escape to the DJ question even when no save is running', () => {
    mountAsApp()
    act(() => askDj(DJ_QUESTION))
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(answerDj).toHaveBeenCalledWith(7, false)
    expect(answerQuit).not.toHaveBeenCalled()
    expect(screen.getByTestId('quit-dialog')).toBeInTheDocument()
  })
})
