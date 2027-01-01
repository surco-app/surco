// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import '../i18n'
import { Pill } from './Pill'

afterEach(cleanup)

const pill = (
  <Pill
    testid="some"
    said="Something waits"
    actions={
      <button type="button" data-testid="beside">
        Load
      </button>
    }
    menu={() => (
      <button type="button" data-testid="inside">
        Load
      </button>
    )}
  >
    1
  </Pill>
)

// Left on the page, the keyboard would start again from the top of the window.
describe('the focus of a pill', () => {
  it('goes back to its face when Escape closes the menu it was in', () => {
    render(pill)
    fireEvent.click(screen.getByTestId('some-face'))
    act(() => screen.getByTestId('inside').focus())
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('some-menu')).toBeNull()
    expect(screen.getByTestId('some-face')).toHaveFocus()
  })

  // Another pill at its right, or a narrower window, takes its words away: the button is still in
  // the page, and the browser lets go of it.
  it('goes to its face when the button it was on is no longer drawn', async () => {
    render(pill)
    const beside = screen.getByTestId('beside')
    act(() => beside.focus())
    beside.style.display = 'none'
    await act(async () => beside.blur())
    expect(screen.getByTestId('some-face')).toHaveFocus()
  })

  it('goes where the DJ takes it when the button is still there', async () => {
    render(pill)
    const beside = screen.getByTestId('beside')
    act(() => beside.focus())
    await act(async () => beside.blur())
    expect(document.body).toHaveFocus()
  })
})
