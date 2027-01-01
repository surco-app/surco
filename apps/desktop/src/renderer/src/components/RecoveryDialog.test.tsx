// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { recoveryText } from '../lib/recovery'
import { installApi } from '../test/api'
import { RecoveryDialog } from './RecoveryDialog'

afterEach(cleanup)

const open = () => {
  const copyText = vi.fn(async () => {})
  installApi({ copyText })
  const onClose = vi.fn()
  render(<RecoveryDialog program="rekordbox" about="library" onClose={onClose} />)
  return { copyText, onClose }
}

it('says the steps one under another, in the order they have to be done', () => {
  open()
  const steps = within(screen.getByTestId('recovery-steps')).getAllByRole('listitem')
  expect(steps.map((step) => step.textContent)).toEqual([
    expect.stringContaining('master.db-wal'),
    expect.stringContaining('master.db.surco-backup'),
    expect.stringContaining('Apply now'),
  ])
  expect(screen.getByRole('dialog')).toHaveAccessibleName('Before you open rekordbox')
})

// The DJ does it with the program closed and the finder in front, or asks somebody for help.
it('copies the whole of it and says so on its button', async () => {
  const { copyText } = open()
  fireEvent.click(screen.getByTestId('recovery-copy'))
  expect(copyText).toHaveBeenCalledExactlyOnceWith(recoveryText(i18n.t, 'rekordbox', 'library'))
  expect(await screen.findByTestId('recovery-copied')).toBeInTheDocument()
})

it('closes with its button', () => {
  const { onClose } = open()
  fireEvent.click(screen.getByTestId('recovery-close'))
  expect(onClose).toHaveBeenCalledOnce()
})
