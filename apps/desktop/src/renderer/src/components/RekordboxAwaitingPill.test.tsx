// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import type { AwaitingState } from '../../../shared/types'
import { RekordboxAwaitingPill } from './RekordboxAwaitingPill'

afterEach(cleanup)

const STATE: AwaitingState = { tracks: 12, withCues: 3, paths: ['/m/a.wav'] }

function setup(
  state = STATE,
  extra: { running?: boolean; canOpen?: boolean; canShow?: boolean } = {},
) {
  const onShow = vi.fn()
  const onOpen = vi.fn()
  render(
    <RekordboxAwaitingPill
      state={state}
      running={extra.running ?? false}
      canOpen={extra.canOpen ?? true}
      canShow={extra.canShow ?? true}
      onShow={onShow}
      onOpen={onOpen}
    />,
  )
  return { onShow, onOpen }
}

describe('RekordboxAwaitingPill', () => {
  it('is not there when no track waits', () => {
    setup({ tracks: 0, withCues: 0, paths: [] })
    expect(screen.queryByTestId('rekordbox-awaiting-pill')).toBeNull()
  })

  it('shows how many tracks wait as a bare number, with the words only for screen readers', () => {
    setup()
    const pill = screen.getByTestId('rekordbox-awaiting-pill')
    expect(pill).toHaveTextContent(/^12$/)
    expect(pill).toHaveAttribute(
      'aria-label',
      '12 tracks are waiting for rekordbox to analyze them',
    )
  })

  it('opens on a click and closes on Escape and on a click outside', () => {
    setup()
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    expect(screen.getByTestId('rekordbox-awaiting-menu')).toHaveTextContent(
      '12 tracks not analyzed in rekordbox',
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('rekordbox-awaiting-menu')).toBeNull()
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    fireEvent.pointerDown(screen.getByTestId('rekordbox-awaiting-menu'))
    expect(screen.getByTestId('rekordbox-awaiting-menu')).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByTestId('rekordbox-awaiting-menu')).toBeNull()
  })

  it('says how many have cues, and nothing about cues when none do', () => {
    setup()
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    expect(screen.getByTestId('rekordbox-awaiting-with-cues')).toHaveTextContent(
      "3 have cues set on Surco's grid. They will adjust on their own once rekordbox analyzes them.",
    )
    cleanup()
    setup({ tracks: 2, withCues: 0, paths: [] })
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    expect(screen.queryByTestId('rekordbox-awaiting-with-cues')).toBeNull()
  })

  it('reports the menu opening so the caller can ask whether rekordbox is open', () => {
    const onMenuOpen = vi.fn()
    render(
      <RekordboxAwaitingPill
        state={STATE}
        running={false}
        canOpen
        canShow
        onShow={vi.fn()}
        onOpen={vi.fn()}
        onMenuOpen={onMenuOpen}
      />,
    )
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    expect(onMenuOpen).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    expect(onMenuOpen).toHaveBeenCalledTimes(1)
  })

  it('asks to show the tracks and closes', () => {
    const { onShow } = setup()
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-show'))
    expect(onShow).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('rekordbox-awaiting-menu')).toBeNull()
  })

  it('asks to open rekordbox', () => {
    const { onOpen } = setup()
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-open'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('keeps the open button there and dimmed while rekordbox is open', () => {
    const { onOpen } = setup(STATE, { running: true })
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    const open = screen.getByTestId('rekordbox-awaiting-open')
    expect(open).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(open)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('keeps the open button there and dimmed on a platform with no launcher', () => {
    const { onOpen } = setup(STATE, { canOpen: false })
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    const open = screen.getByTestId('rekordbox-awaiting-open')
    expect(open).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(open)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('keeps the show button there and dimmed when the rekordbox tab is hidden, since there is no tab to show the tracks in', () => {
    const { onShow } = setup(STATE, { canShow: false })
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    const show = screen.getByTestId('rekordbox-awaiting-show')
    expect(show).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(show)
    expect(onShow).not.toHaveBeenCalled()
    expect(screen.getByTestId('rekordbox-awaiting-menu')).toBeInTheDocument()
  })

  it('closes when the last track stops waiting', () => {
    const view = render(
      <RekordboxAwaitingPill
        state={STATE}
        running={false}
        canOpen
        canShow
        onShow={vi.fn()}
        onOpen={vi.fn()}
      />,
    )
    fireEvent.click(screen.getAllByTestId('rekordbox-awaiting-pill')[0])
    const none = { tracks: 0, withCues: 0, paths: [] }
    view.rerender(
      <RekordboxAwaitingPill
        state={none}
        running={false}
        canOpen
        canShow
        onShow={vi.fn()}
        onOpen={vi.fn()}
      />,
    )
    view.rerender(
      <RekordboxAwaitingPill
        state={STATE}
        running={false}
        canOpen
        canShow
        onShow={vi.fn()}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('rekordbox-awaiting-menu')).toBeNull()
  })
})

// A keystroke gets its menu on the next frame; a click keeps the pop.
describe('RekordboxAwaitingPill menu entrance', () => {
  it('opens without the pop when a key opened it', () => {
    setup()
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    expect(screen.getByTestId('rekordbox-awaiting-menu')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click opened it', () => {
    setup()
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('rekordbox-awaiting-pill'))
    expect(screen.getByTestId('rekordbox-awaiting-menu')).toHaveAttribute('data-bare', 'false')
  })
})
