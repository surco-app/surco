// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { unknownStores } from '../../../shared/recovery'
import i18n from '../i18n'
import { recoveryText } from '../lib/recovery'
import { installApi } from '../test/api'
import { RecoveryDialog } from './RecoveryDialog'

afterEach(cleanup)

const HOLD = { broke: unknownStores('rekordbox'), waits: true }

const open = () => {
  const copyText = vi.fn(async () => {})
  installApi({ copyText })
  const onClose = vi.fn()
  render(<RecoveryDialog program="rekordbox" hold={HOLD} onClose={onClose} />)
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
  expect(copyText).toHaveBeenCalledExactlyOnceWith(recoveryText(i18n.t, 'rekordbox', HOLD))
  expect(await screen.findByTestId('recovery-copied')).toBeInTheDocument()
})

it('closes with its button', () => {
  const { onClose } = open()
  fireEvent.click(screen.getByTestId('recovery-close'))
  expect(onClose).toHaveBeenCalledOnce()
})

// The text sends the DJ to the last step: hidden under the edge, nobody would know it is there.
it('says there are more steps below until the last one is in view', () => {
  open()
  const body = screen.getByTestId('recovery-body')
  Object.defineProperty(body, 'clientHeight', { configurable: true, value: 400 })
  Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 600 })
  fireEvent.scroll(body)
  expect(screen.getByTestId('recovery-scroll-fade')).toBeVisible()
  body.scrollTop = 200
  fireEvent.scroll(body)
  expect(screen.getByTestId('recovery-scroll-fade')).not.toBeVisible()
})
