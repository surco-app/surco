// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { NewTracksPill } from './NewTracksPill'

afterEach(cleanup)

type Offers = ComponentProps<typeof NewTracksPill>['offers']
const HOUSE = { root: 'C:\\Music\\House', paths: ['C:\\Music\\House\\a.wav'] }
const INCOMING = { root: '/Users/dj/Incoming', paths: ['/b.wav', '/c.wav'] }

function setup(offers: Offers) {
  const store = createActionLineStore()
  const onLoad = vi.fn()
  const onDecline = vi.fn()
  const pill = (next: Offers) => (
    <ActionLineContext value={store}>
      <NewTracksPill offers={next} onLoad={onLoad} onDecline={onDecline} />
    </ActionLineContext>
  )
  const { rerender } = render(pill(offers))
  return {
    onLoad,
    onDecline,
    offer: (next: Offers) => rerender(pill(next)),
    heard: () => store.getState().announcements.map((a) => a.text),
  }
}

describe('NewTracksPill', () => {
  it('is not there with nothing to offer', () => {
    setup([])
    expect(screen.queryByTestId('new-tracks')).toBeNull()
  })

  it('adds up the folders in one figure and names each in its tooltip', () => {
    setup([HOUSE, INCOMING])
    expect(screen.getByTestId('new-tracks-face')).toHaveTextContent('3 new')
    expect(screen.getByTestId('new-tracks-face')).toHaveAccessibleName(
      '1 new track in “House” · 2 new tracks in “Incoming”',
    )
  })

  // In the narrow bar only the icon and the figure are left, so the menu has to do it all.
  it.each(['new-tracks', 'new-tracks-menu'])('loads and declines from %s', (from) => {
    const { onLoad, onDecline } = setup([INCOMING])
    fireEvent.click(screen.getByTestId('new-tracks-face'))
    expect(screen.getByTestId('new-tracks-menu')).toHaveTextContent('2 new tracks in “Incoming”')
    fireEvent.click(screen.getByTestId(`${from}-load`))
    expect(onLoad).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByTestId(`${from}-decline`))
    expect(onDecline).toHaveBeenCalledOnce()
  })

  it('says aloud that more came, and not that some were loaded by hand', () => {
    const { offer, heard } = setup([INCOMING])
    offer([{ ...INCOMING, paths: ['/b.wav'] }])
    expect(heard()).toEqual(['2 new tracks in “Incoming”'])
    offer([INCOMING, HOUSE])
    expect(heard()).toHaveLength(2)
  })
})
