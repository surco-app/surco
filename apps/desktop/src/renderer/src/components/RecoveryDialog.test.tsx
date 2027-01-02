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
    expect.stringContaining('master.db.surco-backup'),
    expect.stringContaining('Apply now'),
  ])
  expect(screen.getByRole('dialog')).toHaveAccessibleName('Before you open rekordbox')
})

it('names the tracks that moved since under the steps, and not as one more', () => {
  render(
    <RecoveryDialog
      program="rekordbox"
      hold={{ ...HOLD, moved: [{ path: '/m/Side A.aiff' }] }}
      onClose={vi.fn()}
    />,
  )
  expect(within(screen.getByTestId('recovery-steps')).getAllByRole('listitem')).toHaveLength(2)
  expect(screen.getByTestId('recovery-after')).toHaveTextContent('Side A.aiff')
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

it('closes with the ✕ of its header like any other window, and opens on the button that says so', () => {
  const { onClose } = open()
  expect(screen.getByTestId('recovery-close')).toHaveFocus()
  fireEvent.click(screen.getByTestId('recovery-dismiss'))
  expect(onClose).toHaveBeenCalledOnce()
})

// Scrolled down to the last step, the window still says which program must stay closed.
it('keeps its title out of what scrolls', () => {
  open()
  expect(screen.getByTestId('recovery-body')).not.toContainElement(
    screen.getByRole('heading', { name: 'Before you open rekordbox' }),
  )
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

// Found at a glance among long paths: of each copy, when it is from, and under it where it is.
it('tells the time of each copy apart from the paths under it', () => {
  installApi({})
  const copies = [1, 2, 3].map((n) => ({ path: `/${n}/database V2`, at: Date.UTC(2027, 0, n, 9) }))
  const files = [{ path: '/_Serato_/database V2', copies }]
  render(
    <RecoveryDialog
      program="serato"
      hold={{ broke: [{ store: 'library', files }], waits: true }}
      onClose={() => {}}
    />,
  )
  const [step] = within(screen.getByTestId('recovery-steps')).getAllByRole('listitem')
  expect(
    within(step)
      .getAllByTestId('recovery-path')
      .map((path) => path.textContent),
  ).toEqual(['/_Serato_/database V2', '/1/database V2', '/2/database V2', '/3/database V2'])
  for (const line of within(step).getAllByTestId('recovery-line').slice(2))
    expect(line).toHaveTextContent(/^before the failure on Jan \d, 2027/)
})
