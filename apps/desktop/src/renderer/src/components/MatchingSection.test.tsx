// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CollectionTrack } from '../../../shared/types'
import i18n from '../i18n'
import type { MatchingPartner } from '../lib/matchingPartners'
import { MatchingSection } from './MatchingSection'

afterEach(cleanup)

const TAKE: MatchingPartner = {
  contentId: '2',
  path: '/m/take.wav',
  title: 'Take Me Home',
  artist: 'Wonder Blue',
  key: '2A',
}

const COLLECTION: CollectionTrack[] = [
  { contentId: '1', path: '/m/let.wav', title: 'Let Yourself Go', artist: 'DLM' },
  { contentId: '2', path: '/m/take.wav', title: 'Take Me Home', artist: 'Wonder Blue' },
  { contentId: '3', path: '/m/acid.wav', title: 'Acid Groove', artist: 'Panic Mode' },
  { contentId: '4', path: '/m/eyes.wav', title: 'In My Eyes', artist: 'Milk Inc.' },
  { contentId: '5', path: null, title: 'Acid Stream', artist: 'Spotify' },
]

function setup(
  partners: MatchingPartner[],
  open = true,
  suggested: { track: CollectionTrack; times: number }[] = [],
  similar: Partial<React.ComponentProps<typeof MatchingSection>> = {},
) {
  const handlers = { onPick: vi.fn(), onRemove: vi.fn(), onToggle: vi.fn(), onAdd: vi.fn() }
  render(
    <MatchingSection
      partners={partners}
      open={open}
      selfId="1"
      program="rekordbox"
      collection={COLLECTION}
      suggested={suggested}
      {...handlers}
      {...similar}
    />,
  )
  return handlers
}

const ALIKE: CollectionTrack[] = [
  { contentId: '10', path: '/m/a.wav', title: 'Alike A', artist: 'Ann', key: '8A', bpm: 124 },
  { contentId: '11', path: '/m/b.wav', title: 'Alike B', artist: 'Bob', key: '3B', bpm: 90 },
  { contentId: '12', path: '/m/c.wav', title: 'Alike C', artist: 'Cy' },
  { contentId: '13', path: '/m/d.wav', title: 'Alike D', artist: 'Di' },
  { contentId: '14', path: '/m/e.wav', title: 'Alike E', artist: 'Ed' },
  { contentId: '15', path: '/m/f.wav', title: 'Alike F', artist: 'Flo' },
  { contentId: '2', path: '/m/take.wav', title: 'Take Me Home', artist: 'Wonder Blue' },
]

const search = (text: string) => {
  fireEvent.change(screen.getByTestId('matching-search'), { target: { value: text } })
}

describe('MatchingSection', () => {
  it('names the open program in the search field so a Traktor user is not told to search rekordbox', () => {
    setup([], true, [], { program: 'traktor' })
    const field = screen.getByTestId('matching-search')
    expect(field).toHaveAttribute('placeholder', 'Search Traktor')
    expect(field).toHaveAttribute('aria-label', 'Search Traktor')
  })

  it('still names rekordbox in the rekordbox tab', () => {
    setup([])
    expect(screen.getByTestId('matching-search')).toHaveAttribute('placeholder', 'Search rekordbox')
  })

  it('lists the tracks the DJ paired with this one in rekordbox', () => {
    setup([TAKE])
    expect(screen.getByTestId('matching-partner')).toHaveTextContent('Take Me Home')
    expect(screen.getByTestId('matching-partner')).toHaveTextContent('Wonder Blue')
    expect(screen.getByTestId('matching-partner')).toHaveTextContent('2A')
  })

  it('jumps to a partner when the DJ picks it, to hear or edit the other half of the pair', () => {
    const { onPick } = setup([TAKE])
    fireEvent.click(screen.getByTestId('matching-partner'))
    expect(onPick).toHaveBeenCalledWith(TAKE)
  })

  it('unpairs a partner, the same way pressing the button again does in rekordbox', () => {
    const { onRemove, onPick } = setup([TAKE])
    fireEvent.click(screen.getByTestId('matching-partner-remove'))
    expect(onRemove).toHaveBeenCalledWith(TAKE)
    expect(onPick).not.toHaveBeenCalled()
  })

  it('keeps the search in view even on a track with no partner yet, so pairing never costs a click to reveal it', () => {
    setup([])
    expect(screen.getByTestId('matching-search')).toBeInTheDocument()
    expect(screen.queryByTestId('matching-partner')).not.toBeInTheDocument()
  })

  it('finds a track of the collection by artist or title, ignoring accents and case', () => {
    setup([])
    search('panic acíd')
    expect(screen.getAllByTestId('matching-result').map((r) => r.textContent)).toEqual([
      expect.stringContaining('Acid Groove'),
    ])
  })

  it('pairs the chosen track with this one', () => {
    const { onAdd } = setup([])
    search('eyes')
    fireEvent.click(screen.getByTestId('matching-result'))
    expect(onAdd).toHaveBeenCalledWith(COLLECTION[3])
    expect(screen.getByTestId('matching-search')).toHaveValue('')
    expect(screen.queryByTestId('matching-result')).not.toBeInTheDocument()
  })

  it('leaves out the track itself, its partners and streamed tracks, which cannot be paired', () => {
    setup([TAKE])
    search('e')
    const shown = screen.getAllByTestId('matching-result').map((r) => r.textContent)
    expect(shown.some((s) => s?.includes('Let Yourself Go'))).toBe(false)
    expect(shown.some((s) => s?.includes('Take Me Home'))).toBe(false)
    expect(shown.some((s) => s?.includes('Acid Stream'))).toBe(false)
    expect(shown.some((s) => s?.includes('Acid Groove'))).toBe(true)
  })

  it('clears the search with Escape without pairing anything', () => {
    const { onAdd } = setup([])
    search('acid')
    fireEvent.keyDown(screen.getByTestId('matching-search'), { key: 'Escape' })
    expect(screen.getByTestId('matching-search')).toHaveValue('')
    expect(screen.queryByTestId('matching-result')).not.toBeInTheDocument()
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('keeps Escape inside the field only while there is text to clear, so an empty field never swallows the key', () => {
    setup([])
    const onKeyDown = vi.fn()
    document.addEventListener('keydown', onKeyDown)
    fireEvent.keyDown(screen.getByTestId('matching-search'), { key: 'Escape' })
    expect(onKeyDown).toHaveBeenCalledTimes(1)
    search('acid')
    fireEvent.keyDown(screen.getByTestId('matching-search'), { key: 'Escape' })
    expect(onKeyDown).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', onKeyDown)
  })

  it('drops the results when focus leaves the search, so a half-typed query never hangs open under the section', () => {
    setup([])
    search('acid')
    fireEvent.blur(screen.getByTestId('matching-search'))
    expect(screen.queryByTestId('matching-result')).not.toBeInTheDocument()
  })

  it('does not take the focus when a track opens, so the editor shortcuts keep working', () => {
    setup([])
    expect(screen.getByTestId('matching-search')).not.toHaveFocus()
  })

  it('lists the tracks the DJ often plays with this one and pairs one in a click', () => {
    const { onAdd } = setup([], true, [
      { track: COLLECTION[2], times: 17 },
      { track: COLLECTION[3], times: 13 },
    ])
    const rows = screen.getAllByTestId('matching-suggested')
    expect(rows[0]).toHaveTextContent('Acid Groove')
    expect(rows[0]).toHaveTextContent('17')
    fireEvent.click(screen.getAllByTestId('matching-suggested-match')[1])
    expect(onAdd).toHaveBeenCalledWith(COLLECTION[3])
  })

  it('shows no suggestion heading when there is nothing to suggest', () => {
    setup([])
    expect(screen.queryByTestId('matching-suggested')).not.toBeInTheDocument()
  })

  it('offers the matching action as an icon with an accessible name, so cards keep room for key and tempo', () => {
    setup([], true, [{ track: COLLECTION[2], times: 3 }])
    const button = screen.getByTestId('matching-suggested-match')
    expect(button).toHaveAccessibleName(i18n.t('trackList.context.matching'))
    expect(button).not.toHaveTextContent(i18n.t('trackList.context.matching'))
  })

  it('shows five sound-alikes without the tracks already paired, since a pair already made adds nothing', () => {
    setup([TAKE], true, [], { similar: ALIKE, seedKey: '8A', seedBpm: 124 })
    expect(screen.getByTestId('matching-similar')).toBeInTheDocument()
    const cards = screen.getAllByTestId('matching-similar-match')
    expect(cards).toHaveLength(5)
    expect(screen.getByTestId('matching-similar')).not.toHaveTextContent('Take Me Home')
  })

  // A track already offered under «Las pinchas con este tema» is one click away there; listed
  // again it takes the place of a sound-alike the DJ has not seen yet.
  it('leaves the suggested tracks out of the sound-alikes and still shows five new ones', () => {
    setup([], true, [{ track: ALIKE[0], times: 4 }], { similar: ALIKE })
    const group = screen.getByTestId('matching-similar')
    expect(group).not.toHaveTextContent('Alike A')
    expect(screen.getAllByTestId('matching-similar-match')).toHaveLength(5)
    expect(group).toHaveTextContent('Alike F')
  })

  it('pairs a sound-alike with one click', () => {
    const { onAdd } = setup([], true, [], { similar: ALIKE })
    fireEvent.click(screen.getAllByTestId('matching-similar-match')[1])
    expect(onAdd).toHaveBeenCalledWith(ALIKE[1])
  })

  it('marks a key that mixes with the chosen one, so the DJ sees compatible tracks at a glance', () => {
    setup([], true, [], { similar: ALIKE, seedKey: '9A', seedBpm: 124 })
    const keys = screen.getAllByTestId('matching-similar-key')
    expect(keys[0]).toHaveAttribute('data-fits', 'true')
    expect(keys[1]).toHaveAttribute('data-fits', 'false')
  })

  it('dims a tempo too far from the chosen one', () => {
    setup([], true, [], { similar: ALIKE, seedKey: '9A', seedBpm: 124 })
    const bpms = screen.getAllByTestId('matching-similar-bpm')
    expect(bpms[0]).toHaveAttribute('data-near', 'true')
    expect(bpms[0]).toHaveTextContent('124')
    expect(bpms[1]).toHaveAttribute('data-near', 'false')
  })

  it('shows more only when the view that lists them exists', () => {
    setup([], true, [], { similar: ALIKE })
    expect(screen.queryByTestId('matching-similar-more')).not.toBeInTheDocument()
    cleanup()
    const onShowSimilar = vi.fn()
    setup([], true, [], { similar: ALIKE, onShowSimilar })
    fireEvent.click(screen.getByTestId('matching-similar-more'))
    expect(onShowSimilar).toHaveBeenCalled()
  })

  it('draws neither group nor text while there is nothing to show, so nothing flashes in and out', () => {
    setup([], true, [], { similar: [] })
    expect(screen.queryByTestId('matching-similar')).not.toBeInTheDocument()
    cleanup()
    setup([], true, [], {})
    expect(screen.queryByTestId('matching-similar')).not.toBeInTheDocument()
    expect(screen.queryByTestId('matching-similar-invite')).not.toBeInTheDocument()
  })

  it('invites to turn the feature on instead of the group, and acts on both buttons', () => {
    const onEnableSimilar = vi.fn()
    const onDismissSimilar = vi.fn()
    setup([], true, [], { similar: ALIKE, similarInvite: true, onEnableSimilar, onDismissSimilar })
    expect(screen.getByTestId('matching-similar-invite')).toBeInTheDocument()
    expect(screen.queryByTestId('matching-similar')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('matching-similar-enable'))
    expect(onEnableSimilar).toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('matching-similar-dismiss'))
    expect(onDismissSimilar).toHaveBeenCalled()
  })

  it('never lists the chosen track itself when its path is stored decomposed', () => {
    const decomposed = 'Caf\u0065\u0301'
    const composed = 'Caf\u00e9'
    setup([], true, [], {
      selfId: decomposed,
      similar: [{ contentId: composed, path: '/m/cafe.wav', title: 'Cafe', artist: 'X' }],
    })
    expect(screen.queryByTestId('matching-similar')).not.toBeInTheDocument()
  })
})
