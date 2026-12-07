// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { PlayerSwitch } from './PlayerSwitch'

afterEach(cleanup)

describe('PlayerSwitch', () => {
  // One switch, two ways of seeing the tab: the pressed side says which one is on screen.
  it('marks the mode on screen and asks for the other one', () => {
    const onChange = vi.fn()
    render(<PlayerSwitch on={false} onChange={onChange} />)
    expect(screen.getByTestId('player-switch-list')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('player-switch-player')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('player-switch-list')).toHaveTextContent(i18n.t('player.list'))
    fireEvent.click(screen.getByTestId('player-switch-player'))
    expect(onChange).toHaveBeenCalledWith(true)
  })

  // A click leaves the focus where it was, as a macOS toolbar control does: kept on the
  // switch, the next key, such as the one that loads a deck, lit its keyboard ring.
  it('takes no focus from a pointer click', () => {
    render(<PlayerSwitch on={false} onChange={vi.fn()} />)
    for (const mode of ['player', 'list'])
      expect(fireEvent.mouseDown(screen.getByTestId(`player-switch-${mode}`))).toBe(false)
  })

  // A tab whose tracks the decks cannot read keeps the switch in view, dimmed, and says why
  // instead of hiding it.
  it('dims the player in a tab that cannot use it and says why', () => {
    const onChange = vi.fn()
    render(<PlayerSwitch on={false} onChange={onChange} disabled disabledReason="Not here" />)
    const player = screen.getByTestId('player-switch-player')
    expect(player).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('group', { name: 'Not here' })).toContainElement(player)
    fireEvent.click(player)
    expect(onChange).not.toHaveBeenCalled()
  })
})
