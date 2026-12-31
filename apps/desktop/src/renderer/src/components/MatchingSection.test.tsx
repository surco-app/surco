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
import { MatchingSection } from './MatchingSection'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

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
      pairsRead
      suggested={suggested}
      {...handlers}
      {...extra}
    />,
  )
  return handlers
}

const search = (text: string) => {
  fireEvent.change(screen.getByTestId('matching-search'), { target: { value: text } })
}

describe('MatchingSection', () => {
  // Folded, it was the only section that said nothing: a track with pairs read like one without.
  it('names the tracks it is paired with while folded', () => {
    setup([TAKE, { ...TAKE, contentId: '3', title: 'Acid Groove' }], false)
    expect(screen.getByTestId('matching-summary')).toHaveTextContent(/^Take Me Home · Acid Groove$/)
    expect(screen.getByTestId('matching-summary')).not.toHaveAttribute('data-tone')
    cleanup()
    setup([], false)
    expect(screen.getByTestId('matching-summary')).toHaveTextContent(/^No pairs$/)
    expect(screen.getByTestId('matching-summary')).toHaveAttribute('data-tone', 'muted')
  })

  it('does not say there are no pairs before they have been read', () => {
    setup([], false, [], { pairsRead: false })
    expect(screen.queryByTestId('matching-summary')).toBeNull()
  })

  // The pairs of the track in the editor are not those of the selection.
  it('says of several tracks only that they are paired together already', () => {
    setup([TAKE], false, [], { pairSelection: { count: 3, onPair: vi.fn(), paired: false } })
    expect(screen.queryByTestId('matching-summary')).toBeNull()
    cleanup()
    setup([TAKE], false, [], { pairSelection: { count: 3, onPair: null, paired: true } })
    expect(screen.getByTestId('matching-summary')).toHaveTextContent('Already paired together')
  })

  it("shows a partner's key in the notation the user chose, like the list does", () => {
    render(
      <SettingsProvider settings={{ keyNotation: 'camelot' }}>
        <MatchingSection
          partners={[{ ...TAKE, key: 'Am' }]}
          program="rekordbox"
          open
          selfIds={['1']}
          collection={COLLECTION}
          pairsRead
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

  // The place of the remove button, unseen until the row is pointed at, came after the key and
  // left every key short of the edge the other rows of the editor end at. Moved out of the
  // button to fix that, the key was a part of the row where a click opened nothing.
  it('ends each partner in its key, still part of what a click opens', () => {
    const { onPick } = setup([TAKE])
    const key = screen.getByTestId('matching-partner-key')
    expect(screen.getByTestId('matching-partner').lastElementChild).toBe(key)
    // The remove button takes the key's place under the pointer: with a column of its own, empty
    // the rest of the time, it cut every title short in a narrow editor.
    expect(key).toHaveClass('col-start-2', 'group-hover:opacity-0')
    expect(screen.getByTestId('matching-partner')).toHaveClass('col-start-1', 'col-end-3')
    expect(screen.getByTestId('matching-partner-remove')).toHaveClass('col-start-2')
    fireEvent.click(key)
    expect(onPick).toHaveBeenCalledWith(TAKE)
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

  // With the partners first, the field moved with how many there were.
  it('puts the search above the partners and the suggestions', () => {
    setup([TAKE], true, [suggest(COLLECTION[2], 3)])
    const follows = (id: string) =>
      screen.getByTestId('matching-search').compareDocumentPosition(screen.getByTestId(id)) &
      Node.DOCUMENT_POSITION_FOLLOWING
    expect(follows('matching-partner')).toBeTruthy()
    expect(follows('matching-suggested')).toBeTruthy()
  })

  describe('floating results', () => {
    const at = (top: number) =>
      vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(300, top, 400, 30))
    const list = () => screen.getByTestId('matching-results')

    it('draws them over what follows, so the partners do not move while typing', () => {
      setup([TAKE])
      const section = screen.getByTestId('matching-section')
      const before = section.querySelectorAll('*').length
      search('e')
      expect(section.querySelectorAll('*')).toHaveLength(before)
      expect(section).not.toContainElement(list())
      expect(list()).toHaveClass('fixed')
    })

    it('hangs them from the field, as wide as it', () => {
      at(100)
      setup([])
      search('e')
      expect(list()).toHaveStyle({ top: '134px', left: '300px', width: '400px' })
    })

    // Fixed to the window, nothing scrolls it back into sight from past the edge.
    it('opens them upwards from a field at the bottom of the window', () => {
      at(window.innerHeight - 40)
      setup([])
      search('e')
      expect(list()).toHaveStyle({ bottom: '44px' })
      expect(list().style.top).toBe('')
      expect(Number.parseInt(list().style.maxHeight, 10)).toBeLessThan(window.innerHeight - 40)
      expect(list()).toHaveClass('overflow-y-auto')
    })

    it('follows the field when the editor scrolls, and closes once it scrolls out of sight', () => {
      const rect = at(100)
      setup([])
      const editor = screen.getByTestId('matching-section').parentElement as HTMLElement
      editor.getBoundingClientRect = () => new DOMRect(0, 50, 900, 600)
      search('e')
      rect.mockReturnValue(new DOMRect(300, 70, 400, 30))
      fireEvent.scroll(editor)
      expect(list()).toHaveStyle({ top: '104px' })
      rect.mockReturnValue(new DOMRect(300, 0, 400, 30))
      fireEvent.scroll(editor)
      expect(screen.queryByTestId('matching-results')).not.toBeInTheDocument()
    })

    it('stays open when something else on the page scrolls', () => {
      at(100)
      setup([])
      const list2 = document.createElement('div')
      list2.getBoundingClientRect = () => new DOMRect(0, 400, 200, 300)
      document.body.append(list2)
      search('e')
      fireEvent.scroll(list2)
      expect(list()).toBeInTheDocument()
      list2.remove()
    })

    // ⌘[ and ⌘] step between sections from anywhere the editor's scope covers.
    it('keeps the editor shortcuts with the focus on a result', () => {
      setup([])
      search('e')
      expect(list()).toHaveAttribute('data-shortcut-scope', 'editor')
    })

    it('closes them with a click anywhere else, even with the focus on a result', () => {
      setup([])
      const field = screen.getByTestId('matching-search')
      field.focus()
      search('e')
      fireEvent.keyDown(field, { key: 'ArrowDown' })
      fireEvent.pointerDown(screen.getAllByTestId('matching-result')[0])
      expect(list()).toBeInTheDocument()
      fireEvent.pointerDown(document.body)
      expect(screen.queryByTestId('matching-results')).not.toBeInTheDocument()
      expect(field).toHaveValue('')
    })

    it('closes them when the focus leaves from a result', () => {
      setup([])
      const field = screen.getByTestId('matching-search')
      field.focus()
      search('e')
      fireEvent.keyDown(field, { key: 'ArrowDown' })
      fireEvent.blur(screen.getAllByTestId('matching-result')[0])
      expect(screen.queryByTestId('matching-results')).not.toBeInTheDocument()
    })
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

  // Counters are kept to playlist track counts: a folded section names the partners.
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
          pairsRead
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
            pairsRead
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
          pairsRead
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

  // Matching keeps to the pairs the DJ plays: the saved ones and the ones the history
  // suggests. What only sounds alike is found in the player, against whatever is on A.
  it('offers only saved and suggested pairs', () => {
    setup([TAKE], true, [suggest(COLLECTION[2], 3)], { onTry: vi.fn() })
    const rows = screen.getByTestId('matching-section').querySelectorAll('[data-matching-row]')
    expect(rows).toHaveLength(2)
    expect(screen.queryByTestId('matching-similar')).toBeNull()
    expect(document.querySelector('[data-maximize-for="matching"]')).toBeNull()
    expect(screen.getByTestId('matching-mix')).toHaveAccessibleName(
      `${i18n.t('editor.matchingMix')} · Acid Groove`,
    )
  })

  // Hearing a pair takes the decks, and the decks live in the player: the section hands the
  // pair over and App puts the editor's track on A and the pair on B there.
  it('hands the pair to onTry', () => {
    const onTry = vi.fn()
    setup([], true, [suggest(COLLECTION[2], 3)], { onTry })
    fireEvent.click(screen.getByTestId('matching-mix'))
    expect(onTry).toHaveBeenCalledWith(COLLECTION[2])
  })

  // Play kept a place of its own while unseen, and in a narrow editor the name beside it was
  // down to four letters. It takes the count's place instead, so nothing changes width.
  it('shows play in the place of the count while the row is pointed at', () => {
    setup([], true, [suggest(COLLECTION[2], 3)], { onTry: vi.fn() })
    const play = screen.getByTestId('matching-mix')
    const times = screen.getByTestId('matching-suggestion-times')
    expect(play.parentElement).toBe(times.parentElement)
    expect(play).toHaveClass('col-start-1', 'row-start-1')
    expect(times).toHaveClass('col-start-1', 'row-start-1', 'group-hover/row:opacity-0')
  })

  it('keeps the count in sight where there is no play to take its place', () => {
    setup([], true, [suggest(COLLECTION[2], 3)])
    expect(screen.getByTestId('matching-suggestion-times')).not.toHaveClass(
      'group-hover/row:opacity-0',
    )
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

  it('offers no mix where there is no track to mix with', () => {
    setup([], true, [suggest(COLLECTION[2], 3)])
    expect(screen.queryByTestId('matching-mix')).not.toBeInTheDocument()
  })

  // A Similar to view open beside the editor is left the way the section is walked: Esc from a
  // row comes back to the search, and Esc in the empty search leaves the view.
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
})

// A keystroke gets its menu on the next frame; a click keeps the pop.
describe('MatchingSection menu entrance', () => {
  it('lists the results without the pop when a key brought them', () => {
    setup([])
    fireEvent.keyDown(window, { key: 'Enter' })
    search('e')
    expect(screen.getByTestId('matching-results')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop of the results when the pointer brought them', () => {
    setup([])
    fireEvent.pointerDown(window)
    search('e')
    expect(screen.getByTestId('matching-results')).toHaveAttribute('data-bare', 'false')
  })
})
