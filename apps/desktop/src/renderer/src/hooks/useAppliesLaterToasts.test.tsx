// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import type { DjApi } from '../../../shared/djApi'
import type { CueProgram } from '../../../shared/djProgram'
import { ToastStack } from '../components/ToastStack'
import { announceAppliesLater, askToApply } from '../lib/appliesLater'
import { type AppStore, createAppStore, useAppStore } from '../lib/appStore'
import { dismissToast, dismissToastByUser } from '../lib/toastQueue'
import { useAppliesLaterToasts } from './useAppliesLaterToasts'

afterEach(cleanup)

const quitProgram = vi.fn(async (_program: CueProgram) => true)
const askToApplyApi = vi.fn<DjApi['askToApply']>(async (programs) =>
  Object.fromEntries(programs.map((p) => [p, 'later' as const])),
)

beforeEach(() => {
  quitProgram.mockClear()
  askToApplyApi.mockClear()
  ;(window as unknown as { api: unknown }).api = {
    dj: { askToApply: askToApplyApi, quitProgram },
  }
})

function Host({ store }: { store: AppStore }) {
  useAppliesLaterToasts(store)
  const toasts = useAppStore(store, (s) => s.toasts)
  return (
    <ToastStack
      toasts={toasts}
      onExpire={(id) => dismissToast(store, id)}
      onClose={(id) => dismissToastByUser(store, id)}
    />
  )
}

function mount(): AppStore {
  const store = createAppStore()
  render(<Host store={store} />)
  return store
}

describe('useAppliesLaterToasts', () => {
  // Saving with rekordbox open used to stop the DJ with a dialog. Now the save goes on and
  // the change waits for rekordbox to close, so the notice has to say so and still give
  // the one-click way to close it that the dialog offered.
  it('tells that a save waits for an open rekordbox and offers to close it, without asking', async () => {
    mount()
    await act(() => askToApply(['rekordbox']))
    expect(screen.getByTestId('applies-later-rekordbox-message')).toHaveTextContent(
      'Applies when rekordbox closes',
    )
    expect(screen.getByTestId('applies-later-rekordbox-action')).toHaveTextContent('Close now')
  })

  it('closes the program when the DJ presses Close now, and the notice goes', async () => {
    const store = mount()
    await act(() => askToApply(['traktor']))
    await act(async () => {
      fireEvent.click(screen.getByTestId('applies-later-traktor-action'))
    })
    expect(quitProgram).toHaveBeenCalledExactlyOnceWith('traktor')
    expect(store.getState().toasts).toEqual([])
  })

  // quitProgram answers false when the program stayed open, say it refused or the DJ kept it
  // playing; the change still waits, so the notice has to come back rather than vanish.
  it('brings the notice back when the program did not close', async () => {
    quitProgram.mockResolvedValueOnce(false)
    const store = mount()
    await act(() => askToApply(['rekordbox']))
    await act(async () => {
      fireEvent.click(screen.getByTestId('applies-later-rekordbox-action'))
    })
    expect(quitProgram).toHaveBeenCalledExactlyOnceWith('rekordbox')
    expect(store.getState().toasts).toEqual([
      expect.objectContaining({ key: 'applies-later-rekordbox' }),
    ])
  })

  // Serato's and VirtualDJ's quit only waits for the DJ to close them, so a Close now
  // there would be a button that does nothing.
  it.each(['serato', 'virtualdj'] as const)(
    'offers no Close now for %s, which Surco cannot close',
    async (program) => {
      mount()
      await act(() => askToApply([program]))
      expect(screen.getByTestId(`applies-later-${program}`)).toBeInTheDocument()
      expect(screen.queryByTestId(`applies-later-${program}-action`)).not.toBeInTheDocument()
    },
  )

  it('keeps one notice per program however many times the DJ saves', async () => {
    mount()
    await act(() => askToApply(['rekordbox']))
    await act(() => askToApply(['rekordbox']))
    await act(async () => announceAppliesLater('rekordbox'))
    expect(screen.getAllByTestId('applies-later-rekordbox')).toHaveLength(1)
  })

  it('gives each waiting program its own notice', async () => {
    mount()
    await act(() => askToApply(['rekordbox', 'engine']))
    expect(screen.getByTestId('applies-later-engine-message')).toHaveTextContent(
      'Applies when Engine DJ closes',
    )
    expect(screen.getByTestId('applies-later-rekordbox')).toBeInTheDocument()
  })

  it('says nothing for a program that is closed, since the change is already in', async () => {
    askToApplyApi.mockResolvedValueOnce({ rekordbox: 'now' })
    mount()
    await act(() => askToApply(['rekordbox']))
    expect(screen.queryByTestId('applies-later-rekordbox')).not.toBeInTheDocument()
  })

  it('says nothing when nobody knows whether the program is open, so a closed one is never called open', async () => {
    askToApplyApi.mockResolvedValueOnce({ rekordbox: 'unknown' })
    mount()
    await act(() => askToApply(['rekordbox']))
    expect(screen.queryByTestId('applies-later-rekordbox')).not.toBeInTheDocument()
  })

  it('hands the answers back to the caller as the bridge gave them', async () => {
    mount()
    await expect(askToApply(['serato'])).resolves.toEqual({ serato: 'later' })
  })
})
