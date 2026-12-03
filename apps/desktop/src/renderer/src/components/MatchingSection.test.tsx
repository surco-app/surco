// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PairSuggestion } from '../../../shared/matchingSuggestions'
import type { CollectionTrack } from '../../../shared/types'
import i18n from '../i18n'
import type { MatchingPartner } from '../lib/matchingPartners'
import { SettingsProvider } from '../lib/settingsContext'
import { hoverTooltip } from '../test/tooltip'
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
  { contentId: '6', path: '/m/yoake.wav', title: '夜明けのダンスフロア', artist: '坂本龍一' },
]

type Suggested = PairSuggestion & { track: CollectionTrack }

const suggest = (track: CollectionTrack, times: number): Suggested => ({
  track,
  times,
  pair: ['1', track.contentId],
})

function setup(
  partners: MatchingPartner[],
  open = true,
  suggested: Suggested[] = [],
  extra: Partial<React.ComponentProps<typeof MatchingSection>> = {},
) {
  const handlers = {
    onPick: vi.fn(),
    onRemove: vi.fn(),
    onToggle: vi.fn(),
    onAdd: vi.fn(),
    onDismiss: vi.fn(),
  }
  render(
    <MatchingSection
      partners={partners}
      open={open}
      program="rekordbox"
      selfIds={['1']}
      collection={COLLECTION}
      suggested={suggested}
      {...handlers}
      {...extra}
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
  it("shows a partner's key in the notation the user chose, like the list does", () => {
    render(
      <SettingsProvider settings={{ keyNotation: 'camelot' }}>
        <MatchingSection
          partners={[{ ...TAKE, key: 'Am' }]}
          program="rekordbox"
          open
          selfIds={['1']}
          collection={COLLECTION}
          onPick={vi.fn()}
          onRemove={vi.fn()}
          onToggle={vi.fn()}
          onAdd={vi.fn()}
          onDismiss={vi.fn()}
        />
      </SettingsProvider>,
    )
    expect(screen.getByTestId('matching-partner-key')).toHaveTextContent('8A')
  })

  it('names the program being searched, not always rekordbox', () => {
    setup([], true, [], { program: 'Traktor' })
    const field = screen.getByTestId('matching-search')
    expect(field).toHaveAttribute('placeholder', 'Search Traktor')
    expect(field).toHaveAttribute('aria-label', 'Search Traktor')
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

  it('finds a track whose title is in a non-Latin script', () => {
    setup([])
    search('夜明け')
    expect(screen.getAllByTestId('matching-result').map((r) => r.textContent)).toEqual([
      expect.stringContaining('夜明けのダンスフロア'),
    ])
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
    screen.getByTestId('matching-search').focus()
    search('acid')
    fireEvent.blur(screen.getByTestId('matching-search'))
    expect(screen.queryByTestId('matching-result')).not.toBeInTheDocument()
  })

  it('does not take the focus when a track opens, so the editor shortcuts keep working', () => {
    setup([])
    expect(screen.getByTestId('matching-search')).not.toHaveFocus()
  })

  it('lists the tracks the DJ often plays with this one and pairs one in a click', () => {
    const { onAdd } = setup([], true, [suggest(COLLECTION[2], 17), suggest(COLLECTION[3], 13)])
    const rows = screen.getAllByTestId('matching-suggested')
    expect(rows[0]).toHaveTextContent('Acid Groove')
    expect(rows[0]).toHaveTextContent('17')
    fireEvent.click(within(rows[1]).getByTestId('matching-suggestion-match'))
    expect(onAdd).toHaveBeenCalledWith(COLLECTION[3])
  })

  // The same pair reads the same in the editor as in the list's suggestions: a bare count and
  // the two icon buttons, with the sentence left to the screen reader.
  it('shows a suggestion like the list does, a short count and a way to dismiss it', () => {
    const { onDismiss } = setup([], true, [suggest(COLLECTION[2], 3)])
    const row = screen.getByTestId('matching-suggested')
    const times = within(row).getByTestId('matching-suggestion-times')
    expect(times).toHaveTextContent('3×')
    expect(times).toHaveTextContent('played back to back 3 times')
    fireEvent.click(within(row).getByTestId('matching-suggestion-dismiss'))
    expect(onDismiss).toHaveBeenCalledWith(suggest(COLLECTION[2], 3))
  })

  it('names the track a suggestion button acts on, since the icon alone does not', () => {
    setup([], true, [suggest(COLLECTION[2], 3)])
    expect(screen.getByTestId('matching-suggestion-match')).toHaveAccessibleName(
      expect.stringContaining('Acid Groove'),
    )
    expect(screen.getByTestId('matching-suggestion-dismiss')).toHaveAccessibleName(
      expect.stringContaining('Acid Groove'),
    )
  })

  it('leaves no stray separator after a suggested track with no artist', () => {
    setup([], true, [suggest({ ...COLLECTION[2], artist: '' }, 3)])
    expect(screen.getByTestId('matching-suggested')).not.toHaveTextContent('·')
  })

  // Counters are kept to playlist track counts: a folded section says nothing more than its name.
  it('shows no partner count while folded', () => {
    setup([TAKE], false)
    expect(screen.getByTestId('matching-section')).not.toHaveTextContent(/\d/)
  })

  describe('keyboard', () => {
    const EYES: MatchingPartner = {
      contentId: '4',
      path: '/m/eyes.wav',
      title: 'In My Eyes',
      artist: 'Milk Inc.',
      key: '',
    }
    const field = () => screen.getByTestId('matching-search')
    const key = (k: string) => fireEvent.keyDown(document.activeElement as Element, { key: k })

    function mount(partners: MatchingPartner[], suggested: Suggested[] = []) {
      const handlers = {
        onPick: vi.fn(),
        onRemove: vi.fn(),
        onToggle: vi.fn(),
        onAdd: vi.fn(),
        onDismiss: vi.fn(),
      }
      const element = (p: MatchingPartner[], s: Suggested[] = suggested) => (
        <MatchingSection
          partners={p}
          open
          program="rekordbox"
          selfIds={['1']}
          collection={COLLECTION}
          suggested={s}
          {...handlers}
        />
      )
      const { rerender } = render(element(partners))
      return {
        ...handlers,
        rerender: (p: MatchingPartner[], s?: Suggested[]) => rerender(element(p, s)),
      }
    }

    // In the editor Tab moves from field to field: stepping through every partner, its
    // remove button, every suggestion and every result made the section a Tab trap.
    it('is a single Tab stop on its search, whatever it lists', () => {
      render(
        <>
          <input data-testid="before" />
          <MatchingSection
            partners={[TAKE]}
            open
            program="rekordbox"
            selfIds={['1']}
            collection={COLLECTION}
            suggested={[suggest(COLLECTION[3], 4)]}
            onPick={vi.fn()}
            onRemove={vi.fn()}
            onToggle={vi.fn()}
            onAdd={vi.fn()}
            onDismiss={vi.fn()}
          />
          <input data-testid="after" />
        </>,
      )
      search('acid')
      const order = Array.from(
        document.querySelectorAll<HTMLElement>('button, input, [tabindex]'),
      ).filter((el) => el.tabIndex >= 0 && !el.matches(':disabled'))
      const from = order.indexOf(screen.getByTestId('before'))
      const at = order.indexOf(field())
      const crossed = order.slice(from + 1, at)
      expect(crossed.every((el) => el.hasAttribute('data-section-header'))).toBe(true)
      expect(order[at + 1]).toBe(screen.getByTestId('after'))
    })

    it('leaves a focused row alone on ⌥↓, which steps to the next track', () => {
      mount([TAKE, EYES])
      field().focus()
      key('ArrowDown')
      const carriedOn = fireEvent.keyDown(document.activeElement as Element, {
        key: 'ArrowDown',
        altKey: true,
      })
      expect(carriedOn).toBe(true)
      expect(screen.getAllByTestId('matching-partner')[0]).toHaveFocus()
    })

    // A click leaves the focus where the pointer put it: moved into the search, the editor's
    // one-key shortcuts would type into it instead.
    it('does not move the focus into the section after a removal made with the mouse', () => {
      const { rerender } = mount([TAKE])
      const remove = screen.getByTestId('matching-partner-remove')
      fireEvent.pointerDown(remove)
      remove.focus()
      fireEvent.click(remove)
      rerender([])
      expect(field()).not.toHaveFocus()
      expect(document.activeElement).toBe(document.body)
    })

    it('does not put the caret in the search after a result picked with the mouse', () => {
      const { onAdd } = mount([])
      search('e')
      const [first] = screen.getAllByTestId('matching-result')
      fireEvent.pointerDown(first)
      first.focus()
      fireEvent.click(first)
      expect(onAdd).toHaveBeenCalledWith(COLLECTION[1])
      expect(field()).not.toHaveFocus()
    })

    // A removal that fails leaves its row; a later change elsewhere must not pull the focus.
    it('forgets a removal once the list changes and its row is still there', () => {
      const { rerender } = mount([TAKE, EYES])
      field().focus()
      key('ArrowDown')
      key('Delete')
      rerender([TAKE])
      ;(document.activeElement as HTMLElement).blur()
      rerender([])
      expect(document.activeElement).toBe(document.body)
    })

    it('forgets a removal once the focus moves on to another row', () => {
      const { rerender } = mount([TAKE, EYES])
      field().focus()
      key('ArrowDown')
      key('Delete')
      key('ArrowDown')
      ;(document.activeElement as HTMLElement).blur()
      rerender([EYES])
      expect(document.activeElement).toBe(document.body)
    })

    it('announces its results as a list the search controls', () => {
      mount([])
      expect(field()).toHaveAttribute('aria-expanded', 'false')
      expect(field()).not.toHaveAttribute('aria-controls')
      search('e')
      expect(field()).toHaveAttribute('aria-expanded', 'true')
      const list = screen.getByRole('listbox')
      expect(field()).toHaveAttribute('aria-controls', list.id)
      expect(screen.getAllByRole('option')).toHaveLength(3)
    })

    it('pairs the result picked with the arrows and Return, then hands the focus back to the search for the next one', () => {
      const { onAdd } = mount([])
      field().focus()
      search('e')
      key('ArrowDown')
      key('ArrowDown')
      key('Enter')
      expect(onAdd).toHaveBeenCalledWith(COLLECTION[2])
      expect(field()).toHaveFocus()
      expect(field()).toHaveValue('')
    })

    it('pairs the first result on Return from the search, as a search field picks its top hit', () => {
      const { onAdd } = mount([])
      field().focus()
      search('e')
      key('Enter')
      expect(onAdd).toHaveBeenCalledWith(COLLECTION[1])
      expect(field()).toHaveFocus()
    })

    it('goes back to the search with ↑ from the first result or with Escape, keeping what was typed', () => {
      mount([])
      field().focus()
      search('e')
      key('ArrowDown')
      key('ArrowUp')
      expect(field()).toHaveFocus()
      key('ArrowDown')
      key('ArrowDown')
      key('Escape')
      expect(field()).toHaveFocus()
      expect(field()).toHaveValue('e')
    })

    it('walks the partners and then the suggestions with ↓ while nothing is typed', () => {
      const { onPick, onAdd } = mount([TAKE], [suggest(COLLECTION[3], 4)])
      field().focus()
      key('ArrowDown')
      expect(screen.getByTestId('matching-partner')).toHaveFocus()
      key('Enter')
      expect(onPick).toHaveBeenCalledWith(TAKE)
      key('ArrowDown')
      expect(screen.getByTestId('matching-suggestion-match')).toHaveFocus()
      key('Enter')
      expect(onAdd).toHaveBeenCalledWith(COLLECTION[3])
    })

    // Delete takes a suggestion away as it takes a partner away, so the row in focus goes the
    // same way whichever kind it is.
    it('dismisses the suggestion in focus with Delete and moves on to the next one', () => {
      const acid = suggest(COLLECTION[2], 5)
      const eyes = suggest(COLLECTION[3], 4)
      const { onDismiss, onAdd, rerender } = mount([], [acid, eyes])
      field().focus()
      key('ArrowDown')
      key('Delete')
      expect(onDismiss).toHaveBeenCalledWith(acid)
      expect(onAdd).not.toHaveBeenCalled()
      rerender([], [eyes])
      expect(screen.getByTestId('matching-suggestion-match')).toHaveFocus()
      expect(screen.getByTestId('matching-suggested')).toHaveTextContent('In My Eyes')
    })

    it('lands on the search after dismissing the only suggestion with Backspace', () => {
      const acid = suggest(COLLECTION[2], 5)
      const { onDismiss, rerender } = mount([], [acid])
      field().focus()
      key('ArrowDown')
      key('Backspace')
      expect(onDismiss).toHaveBeenCalledWith(acid)
      rerender([], [])
      expect(field()).toHaveFocus()
    })

    it('unpairs a partner with Delete and moves on to the next partner, so the focus never drops out of the section', () => {
      const { onRemove, rerender } = mount([TAKE, EYES])
      field().focus()
      key('ArrowDown')
      key('Delete')
      expect(onRemove).toHaveBeenCalledWith(TAKE)
      rerender([EYES])
      expect(screen.getByTestId('matching-partner')).toHaveFocus()
      expect(screen.getByTestId('matching-partner')).toHaveTextContent('In My Eyes')
    })

    it('falls back to the previous partner when the last one in the list goes', () => {
      const { rerender } = mount([TAKE, EYES])
      field().focus()
      key('ArrowDown')
      key('ArrowDown')
      key('Backspace')
      rerender([TAKE])
      expect(screen.getByTestId('matching-partner')).toHaveFocus()
    })

    it('lands on the search after unpairing the only partner', () => {
      const { onRemove, rerender } = mount([TAKE])
      field().focus()
      key('ArrowDown')
      key('Backspace')
      expect(onRemove).toHaveBeenCalledWith(TAKE)
      rerender([])
      expect(field()).toHaveFocus()
    })

    it('keeps the remove button out of the Tab order and names the partner it removes', () => {
      mount([TAKE])
      const remove = screen.getByTestId('matching-partner-remove')
      expect(remove).toHaveAttribute('tabindex', '-1')
      expect(remove).toHaveAccessibleName('Remove · Take Me Home')
    })

    // ⌘Tab to another app blurs the field too, and the DJ comes back to find the search
    // they were in the middle of wiped.
    it('keeps the query when the whole window loses the focus', () => {
      mount([])
      search('acid')
      const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
      fireEvent.blur(field())
      hasFocus.mockRestore()
      expect(field()).toHaveValue('acid')
      expect(screen.getByTestId('matching-result')).toBeInTheDocument()
    })
  })

  it('shows no suggestion heading when there is nothing to suggest', () => {
    setup([])
    expect(screen.queryByTestId('matching-suggested')).not.toBeInTheDocument()
  })

  it('offers no pairing among the selection for a single track, which has nothing to pair with', () => {
    setup([TAKE])
    expect(screen.queryByTestId('matching-pair-selection')).not.toBeInTheDocument()
  })

  describe('with several tracks selected', () => {
    function several(
      onPair: (() => void) | null,
      partners: MatchingPartner[] = [TAKE],
      paired = onPair === null,
    ) {
      const handlers = {
        onPick: vi.fn(),
        onRemove: vi.fn(),
        onToggle: vi.fn(),
        onAdd: vi.fn(),
        onDismiss: vi.fn(),
      }
      render(
        <MatchingSection
          partners={partners}
          open
          program="rekordbox"
          selfIds={['1', '3', '4', '6']}
          collection={COLLECTION}
          pairSelection={{ count: 4, onPair, paired }}
          {...handlers}
        />,
      )
      return handlers
    }
    const field = () => screen.getByTestId('matching-search')
    const key = (k: string) => fireEvent.keyDown(document.activeElement as Element, { key: k })

    // The count would be one more number on screen; a screen reader still hears how many.
    it('pairs the selection among themselves, naming how many only to a screen reader', () => {
      const onPair = vi.fn()
      several(onPair)
      const button = screen.getByTestId('matching-pair-selection')
      expect(button).toHaveTextContent(/^Pair together$/)
      expect(button).toHaveAccessibleName('Pair the 4 together')
      fireEvent.click(button)
      expect(onPair).toHaveBeenCalledTimes(1)
    })

    it('keeps the pairing reachable but off once the selection is already paired, and says why', () => {
      several(null)
      field().focus()
      key('ArrowDown')
      const button = screen.getByTestId('matching-pair-selection')
      expect(button).toHaveFocus()
      expect(button).toHaveAttribute('aria-disabled', 'true')
      expect(button).toHaveAccessibleDescription('Already paired together')
    })

    // Two rows of the same track have nothing to pair, but saying they are paired would be wrong.
    it('keeps the pairing off without claiming the selection is paired when there is nothing to pair', () => {
      several(null, [TAKE], false)
      field().focus()
      key('ArrowDown')
      const button = screen.getByTestId('matching-pair-selection')
      expect(button).toHaveAttribute('aria-disabled', 'true')
      expect(button).not.toHaveAccessibleDescription()
    })

    it('walks the pairing and then the shared partners with the arrows, leaving the search the one Tab stop', () => {
      const onPair = vi.fn()
      several(onPair)
      expect(screen.getByTestId('matching-pair-selection')).toHaveAttribute('tabindex', '-1')
      field().focus()
      key('ArrowDown')
      expect(screen.getByTestId('matching-pair-selection')).toHaveFocus()
      key('ArrowDown')
      expect(screen.getByTestId('matching-partner')).toHaveFocus()
      key('ArrowUp')
      key('Enter')
      expect(onPair).toHaveBeenCalledTimes(1)
    })

    it('leaves every selected track out of the search, since none can be its own partner', () => {
      several(vi.fn(), [])
      search('acid')
      expect(screen.queryByTestId('matching-result')).not.toBeInTheDocument()
      search('eyes')
      expect(screen.queryByTestId('matching-result')).not.toBeInTheDocument()
    })
  })

  it('still names rekordbox in the rekordbox tab', () => {
    setup([])
    expect(screen.getByTestId('matching-search')).toHaveAttribute('placeholder', 'Search rekordbox')
  })

  it('offers the matching action as an icon with an accessible name, so cards keep room for key and tempo', () => {
    setup([], true, [suggest(COLLECTION[2], 3)])
    const button = screen.getByTestId('matching-suggestion-match')
    expect(button).toHaveAccessibleName(`${i18n.t('trackList.context.matching')} · Acid Groove`)
    expect(button).not.toHaveTextContent(i18n.t('trackList.context.matching'))
  })

  it('shows five sound-alikes without the tracks already paired, since a pair already made adds nothing', () => {
    setup([TAKE], true, [], { similar: ALIKE, seedKey: '8A', seedBpm: 124 })
    expect(screen.getByTestId('matching-similar')).toBeInTheDocument()
    const cards = screen.getAllByTestId('matching-similar-match')
    expect(cards).toHaveLength(5)
    expect(screen.getByTestId('matching-similar')).not.toHaveTextContent('Take Me Home')
  })

  // A track already offered under the suggestions is one click away there; listed again it
  // takes the place of a sound-alike the DJ has not seen yet.
  it('leaves the suggested tracks out of the sound-alikes and still shows five new ones', () => {
    setup([], true, [suggest(ALIKE[0], 4)], { similar: ALIKE })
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
      selfIds: [decomposed],
      similar: [{ contentId: composed, path: '/m/cafe.wav', title: 'Cafe', artist: 'X' }],
    })
    expect(screen.queryByTestId('matching-similar')).not.toBeInTheDocument()
  })

  // The search stays the section's one Tab stop with the sound-alikes and the invite shown;
  // they are walked with the arrows after the suggestions.
  it('keeps the sound-alikes and the invite out of the Tab order and walks them with the arrows', () => {
    setup([], true, [suggest(COLLECTION[2], 3)], { similar: ALIKE, onShowSimilar: vi.fn() })
    for (const el of [
      ...screen.getAllByTestId('matching-similar-match'),
      screen.getByTestId('matching-similar-more'),
    ])
      expect(el.tabIndex).toBe(-1)
    screen.getByTestId('matching-search').focus()
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByTestId('matching-suggestion-match'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getAllByTestId('matching-similar-match')[0])
    cleanup()
    setup([], true, [], { similarInvite: true })
    expect(screen.getByTestId('matching-similar-enable').tabIndex).toBe(-1)
    expect(screen.getByTestId('matching-similar-dismiss').tabIndex).toBe(-1)
  })

  // A click leaves the focus where the pointer put it: moved into the search, the editor's
  // one-key shortcuts would type into it.
  it('leaves the focus alone when the invite answered with the mouse goes', () => {
    const element = (invite: boolean) => (
      <MatchingSection
        partners={[]}
        open
        program="rekordbox"
        selfIds={['1']}
        collection={COLLECTION}
        similarInvite={invite}
        onDismissSimilar={vi.fn()}
        onPick={vi.fn()}
        onRemove={vi.fn()}
        onToggle={vi.fn()}
        onAdd={vi.fn()}
        onDismiss={vi.fn()}
      />
    )
    const { rerender } = render(element(true))
    const dismiss = screen.getByTestId('matching-similar-dismiss')
    fireEvent.pointerDown(dismiss)
    dismiss.focus()
    fireEvent.click(dismiss)
    rerender(element(false))
    expect(document.activeElement).not.toBe(screen.getByTestId('matching-search'))
  })

  // The invite goes once answered; from the keyboard the focus would drop to the page, where
  // the next key reaches the app's shortcuts instead of the section.
  it('hands the focus to the search when the invite answered from the keyboard goes', () => {
    const element = (invite: boolean) => (
      <MatchingSection
        partners={[]}
        open
        program="rekordbox"
        selfIds={['1']}
        collection={COLLECTION}
        similarInvite={invite}
        onEnableSimilar={vi.fn()}
        onDismissSimilar={vi.fn()}
        onPick={vi.fn()}
        onRemove={vi.fn()}
        onToggle={vi.fn()}
        onAdd={vi.fn()}
        onDismiss={vi.fn()}
      />
    )
    for (const [steps, testid] of [
      [1, 'matching-similar-enable'],
      [2, 'matching-similar-dismiss'],
    ] as const) {
      const { rerender } = render(element(true))
      screen.getByTestId('matching-search').focus()
      for (let i = 0; i < steps; i++)
        fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' })
      expect(document.activeElement).toBe(screen.getByTestId(testid))
      fireEvent.keyDown(document.activeElement as Element, { key: 'Enter' })
      rerender(element(false))
      expect(document.activeElement).toBe(screen.getByTestId('matching-search'))
      cleanup()
    }
  })

  // A view opened from the section is left the way the section is walked: Esc from a row comes
  // back to the search, and Esc in the empty search leaves the view.
  it('leaves the open view with Esc in the empty search, and only then', () => {
    const onLeave = vi.fn()
    setup([], true, [], { onLeave })
    const field = screen.getByTestId('matching-search')
    search('acid')
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(onLeave).not.toHaveBeenCalled()
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(onLeave).toHaveBeenCalledTimes(1)
  })

  // A free-text key tag (Mixed In Key writes «F#m (11A) Energy 7») is no key the column can
  // name, and the pill has to cut it; hovering it reads it whole, as in the list.
  it('lets the DJ read a sound-alike key the pill had to cut, and stays quiet on a real key', () => {
    setup([], true, [], {
      similar: [
        { ...ALIKE[0], key: 'F#m (11A) Energy 7' },
        { ...ALIKE[1], key: '3B' },
      ],
    })
    const [free, real] = screen.getAllByTestId('matching-similar-key')
    expect(hoverTooltip(free)).toBe('F#m (11A) Energy 7')
    expect(hoverTooltip(real)).toBeNull()
  })

  // Only an answer hands the focus on: an invite the DJ only walked past, then left, goes
  // later without pulling the focus back into the section.
  it('leaves the focus alone when the invite goes without having been answered', () => {
    const element = (invite: boolean) => (
      <MatchingSection
        partners={[]}
        open
        program="rekordbox"
        selfIds={['1']}
        collection={COLLECTION}
        similarInvite={invite}
        onEnableSimilar={vi.fn()}
        onDismissSimilar={vi.fn()}
        onPick={vi.fn()}
        onRemove={vi.fn()}
        onToggle={vi.fn()}
        onAdd={vi.fn()}
        onDismiss={vi.fn()}
      />
    )
    const { rerender } = render(element(true))
    screen.getByTestId('matching-search').focus()
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByTestId('matching-similar-enable'))
    ;(document.activeElement as HTMLElement).blur()
    rerender(element(false))
    expect(document.activeElement).not.toBe(screen.getByTestId('matching-search'))
  })
})
