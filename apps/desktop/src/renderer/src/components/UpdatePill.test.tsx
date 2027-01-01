// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { installApi } from '../test/api'
import { UpdatePill } from './UpdatePill'

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

function setup() {
  let ready: (version: string) => void = () => {}
  let broke: (error: string) => void = () => {}
  let unchecked: (status: number | null) => void = () => {}
  const api = installApi({
    onUpdateDownloaded: (cb) => {
      ready = cb
      return () => {}
    },
    onUpdateError: (cb) => {
      broke = cb
      return () => {}
    },
    onUpdateCheckFailed: (cb) => {
      unchecked = cb
      return () => {}
    },
    installUpdate: vi.fn(async () => {}),
    checkForUpdates: vi.fn(async () => {}),
  })
  const store = createActionLineStore()
  render(
    <ActionLineContext value={store}>
      <UpdatePill />
    </ActionLineContext>,
  )
  return {
    api,
    heard: () => store.getState().announcements.map((a) => a.text),
    ready: (version: string) => act(() => ready(version)),
    broke: (error: string) => act(() => broke(error)),
    unchecked: (status: number | null) => act(() => unchecked(status)),
  }
}

const openMenu = (): HTMLElement => {
  fireEvent.click(screen.getByTestId('update-face'))
  return screen.getByTestId('update-menu')
}

describe('UpdatePill', () => {
  it('is not there with nothing to install and nothing wrong', () => {
    setup()
    expect(screen.queryByTestId('update')).toBeNull()
  })

  it('offers to restart into the version already downloaded, and says so aloud', () => {
    const { api, ready, heard } = setup()
    ready('1.62.0')
    expect(screen.getByTestId('update-face')).toHaveTextContent('1.62.0')
    expect(screen.getByTestId('update-face')).toHaveAccessibleName('Version 1.62.0 is ready')
    expect(heard()).toEqual([{ key: 'update.ready', values: { version: '1.62.0' } }])
    fireEvent.click(screen.getByTestId('update-restart'))
    expect(api.installUpdate).toHaveBeenCalledOnce()
  })

  // In the narrow bar the pill is its icon alone, and the menu is the only way left.
  it('has the version and Restart in its menu too', () => {
    const { api, ready } = setup()
    ready('1.62.0')
    expect(openMenu()).toHaveTextContent('Version 1.62.0 is ready')
    fireEvent.click(screen.getByTestId('update-menu-restart'))
    expect(api.installUpdate).toHaveBeenCalledOnce()
  })

  // A launch check that downloaded an update and a later check that failed once shared one
  // place, so the failure took away the only way to install what was ready.
  it('keeps the way to install a version when a later check fails', () => {
    const { api, ready, unchecked } = setup()
    ready('1.62.0')
    unchecked(504)
    expect(screen.getByTestId('update')).toHaveAttribute('data-tone', 'warn')
    expect(screen.getByTestId('update-face')).toHaveTextContent('1.62.0')
    const menu = openMenu()
    expect(menu).toHaveTextContent('Version 1.62.0 is ready')
    expect(menu).toHaveTextContent('Could not check for updates')
    fireEvent.click(screen.getByTestId('update-restart'))
    expect(api.installUpdate).toHaveBeenCalledOnce()
  })

  // The raw HTTP answer, with its page and headers, was once shown whole.
  it('says a check failed in a short line with the status apart, and tries again', () => {
    const { api, unchecked } = setup()
    unchecked(504)
    expect(screen.queryByTestId('update-restart')).toBeNull()
    const menu = openMenu()
    expect(within(menu).getByText('Could not check for updates')).toBeInTheDocument()
    expect(within(menu).getByText('GitHub responded 504')).toBeInTheDocument()
    fireEvent.click(within(menu).getByRole('button', { name: 'Retry' }))
    expect(api.checkForUpdates).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('update')).toBeNull()
  })

  it('says an update that failed to download with its reason, until it is closed', () => {
    const { broke } = setup()
    broke('ENOSPC')
    const menu = openMenu()
    expect(menu).toHaveTextContent('Could not update')
    expect(menu).toHaveTextContent('ENOSPC')
    fireEvent.click(within(menu).getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('update')).toBeNull()
  })

  it('keeps the keyboard in the pill when the failure is closed and a version remains', () => {
    const { ready, broke } = setup()
    ready('1.62.0')
    broke('ENOSPC')
    const close = within(openMenu()).getByRole('button', { name: 'Close' })
    act(() => close.focus())
    fireEvent.click(close)
    expect(screen.getByTestId('update-face')).toHaveFocus()
  })

  // Left there, it would say that there is no update beside the one just downloaded.
  it('forgets a failure once a version is ready', () => {
    const { ready, broke } = setup()
    broke('ECONNRESET')
    ready('1.62.0')
    expect(screen.getByTestId('update')).not.toHaveAttribute('data-tone')
  })

  // The launch check can fail before the settings bring the DJ's language.
  it('follows a change of language while it is on screen', async () => {
    const { ready, unchecked } = setup()
    ready('1.62.0')
    unchecked(null)
    await act(() => i18n.changeLanguage('es'))
    expect(screen.getByTestId('update-face')).toHaveAccessibleName(
      'No se pudo comprobar si hay actualizaciones · La versión 1.62.0 está lista',
    )
    expect(screen.getByTestId('update-restart')).toHaveTextContent('Reiniciar')
  })
})
