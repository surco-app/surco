// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CollectionTrack } from '../../../shared/types'
import i18n from '../i18n'
import { MatchingSuggestions, MatchingSuggestionsToggle } from './MatchingSuggestions'

afterEach(cleanup)

const track = (contentId: string, title: string, artist = 'DJ'): CollectionTrack => ({
  contentId,
  path: `/m/${contentId}.wav`,
  title,
  artist,
})

const TRACKS = new Map(
  [
    track('1', 'In The Evening', 'Sheryl Lee Ralph'),
    track('2', 'Get Down', 'Avant Garde'),
    ...Array.from({ length: 14 }, (_, i) => track(`t${i}`, `Track ${i}`)),
  ].map((t) => [t.contentId, t]),
)

const many = Array.from({ length: 7 }, (_, i) => ({
  pair: [`t${2 * i}`, `t${2 * i + 1}`] as [string, string],
  times: 10 - i,
}))

function setup(suggestions = [{ pair: ['1', '2'] as [string, string], times: 27 }], open = true) {
  const handlers = { onMatch: vi.fn(), onDismiss: vi.fn(), onFocusList: vi.fn() }
  render(
    <MatchingSuggestions suggestions={suggestions} tracks={TRACKS} open={open} {...handlers} />,
  )
  return handlers
}

describe('MatchingSuggestions', () => {
  it('shows the two tracks and how many times they were played back to back', () => {
    setup()
    const card = screen.getByTestId('matching-suggestion')
    expect(card).toHaveTextContent('In The Evening')
    expect(card).toHaveTextContent('Get Down')
    expect(card).toHaveTextContent('27')
  })

  it('shortens the count to a figure and still says it in full to a screen reader', () => {
    setup()
    const times = screen.getByTestId('matching-suggestion-times')
    expect(times).toHaveTextContent('27×')
    expect(times).toHaveTextContent(i18n.t('sources.matchingTimes', { count: 27 }))
  })

  it('names its two icon buttons with both tracks, so rows of one list are told apart', () => {
    setup()
    expect(screen.getByTestId('matching-suggestion-match')).toHaveAccessibleName(
      `${i18n.t('trackList.context.matching')} · In The Evening · Get Down`,
    )
    expect(screen.getByTestId('matching-suggestion-dismiss')).toHaveAccessibleName(
      `${i18n.t('sources.matchingDismiss')} · In The Evening · Get Down`,
    )
  })

  it('gives each row buttons with a different name', () => {
    setup(many.slice(0, 2))
    const [first, second] = screen.getAllByTestId('matching-suggestion-match')
    expect(first.getAttribute('aria-label')).not.toBe(second.getAttribute('aria-label'))
  })

  it('pairs the two tracks in one click', () => {
    const { onMatch } = setup()
    fireEvent.click(screen.getByTestId('matching-suggestion-match'))
    expect(onMatch).toHaveBeenCalledWith({ pair: ['1', '2'], times: 27 })
  })

  // In the player the pair is heard where it was suggested: one track on each deck, from a
  // click on the two names, without first finding each one in the list.
  it('puts the pair on the decks from a click on its two tracks in the player', () => {
    const onTry = vi.fn()
    render(
      <MatchingSuggestions
        suggestions={[{ pair: ['1', '2'], times: 27 }]}
        tracks={TRACKS}
        open
        onMatch={vi.fn()}
        onDismiss={vi.fn()}
        onFocusList={vi.fn()}
        onTry={onTry}
      />,
    )
    const pair = screen.getByTestId('matching-suggestion-try')
    expect(pair).toHaveAccessibleName(
      `${i18n.t('sources.matchingLoadDecks')} · In The Evening · Get Down`,
    )
    fireEvent.click(pair)
    expect(onTry).toHaveBeenCalledWith({ pair: ['1', '2'], times: 27 })
  })

  // A pair with a track the decks cannot take would look pressable and load nothing.
  it('leaves as plain text a pair the decks cannot take', () => {
    render(
      <MatchingSuggestions
        suggestions={many.slice(0, 2)}
        tracks={TRACKS}
        open
        onMatch={vi.fn()}
        onDismiss={vi.fn()}
        onFocusList={vi.fn()}
        onTry={vi.fn()}
        canTry={(s) => s.pair[0] !== 't0'}
      />,
    )
    const [first, second] = screen.getAllByTestId('matching-suggestion')
    expect(within(first).queryByTestId('matching-suggestion-try')).not.toBeInTheDocument()
    expect(within(second).getByTestId('matching-suggestion-try')).toBeInTheDocument()
  })

  // Lista has no decks: a click there would load nothing the DJ could hear.
  it('leaves the two tracks as plain text outside the player', () => {
    setup()
    expect(screen.queryByTestId('matching-suggestion-try')).not.toBeInTheDocument()
  })

  describe('focus after acting on a row', () => {
    const press = (el: HTMLElement) => {
      el.focus()
      fireEvent.keyDown(el, { key: 'Enter' })
      fireEvent.click(el)
    }
    function mount(suggestions: { pair: [string, string]; times: number }[]) {
      const list = document.createElement('button')
      document.body.append(list)
      const handlers = { onMatch: vi.fn(), onDismiss: vi.fn(), onFocusList: () => list.focus() }
      const element = (s: typeof suggestions) => (
        <MatchingSuggestions suggestions={s} tracks={TRACKS} open {...handlers} />
      )
      const { rerender } = render(element(suggestions))
      return { list, rerender: (s: typeof suggestions) => rerender(element(s)) }
    }

    it('falls back to the row before when the last one goes', () => {
      const { rerender } = mount(many.slice(0, 2))
      press(screen.getAllByTestId('matching-suggestion-match')[1])
      rerender(many.slice(0, 1))
      expect(screen.getByTestId('matching-suggestion-match')).toHaveFocus()
    })

    // A click leaves the focus where the pointer put it, as it always did.
    it('does not move the focus after a row is paired with the mouse', () => {
      const { list, rerender } = mount(many.slice(0, 2))
      const [first] = screen.getAllByTestId('matching-suggestion-match')
      fireEvent.pointerDown(first)
      first.focus()
      fireEvent.click(first)
      rerender(many.slice(1, 2))
      expect(document.activeElement).toBe(document.body)
      list.remove()
    })

    it('forgets a pairing that did not happen once the rows change and its row is still there', () => {
      const { list, rerender } = mount(many.slice(0, 3))
      press(screen.getAllByTestId('matching-suggestion-match')[0])
      rerender([many[0], many[2]])
      ;(document.activeElement as HTMLElement).blur()
      rerender([many[2]])
      expect(document.activeElement).toBe(document.body)
      list.remove()
    })

    it('moves to the next row after pairing one, so a run of them goes by on the keyboard', () => {
      const { rerender } = mount(many.slice(0, 3))
      const [first] = screen.getAllByTestId('matching-suggestion-match')
      press(first)
      rerender(many.slice(1, 3))
      expect(screen.getAllByTestId('matching-suggestion-match')[0]).toHaveFocus()
    })

    it('moves to the next row after dismissing one', () => {
      const { rerender } = mount(many.slice(0, 2))
      const [first] = screen.getAllByTestId('matching-suggestion-dismiss')
      press(first)
      rerender(many.slice(1, 2))
      expect(screen.getByTestId('matching-suggestion-dismiss')).toHaveFocus()
    })

    it('hands the focus to the track list once the only row is paired, never to the page', () => {
      const { list, rerender } = mount([{ pair: ['1', '2'], times: 27 }])
      const match = screen.getByTestId('matching-suggestion-match')
      press(match)
      rerender([])
      expect(document.activeElement).not.toBe(document.body)
      expect(list).toHaveFocus()
      list.remove()
    })
  })

  it('dismisses a suggestion the DJ does not want', () => {
    const { onDismiss, onMatch } = setup()
    fireEvent.click(screen.getByTestId('matching-suggestion-dismiss'))
    expect(onDismiss).toHaveBeenCalledWith({ pair: ['1', '2'], times: 27 })
    expect(onMatch).not.toHaveBeenCalled()
  })

  it('shows three at first and the rest on demand, so the blocks stay in reach', () => {
    setup(many)
    expect(screen.getAllByTestId('matching-suggestion')).toHaveLength(3)
    fireEvent.click(screen.getByTestId('matching-suggestions-more'))
    expect(screen.getAllByTestId('matching-suggestion')).toHaveLength(6)
    fireEvent.click(screen.getByTestId('matching-suggestions-more'))
    expect(screen.getAllByTestId('matching-suggestion')).toHaveLength(7)
    expect(screen.queryByTestId('matching-suggestions-more')).not.toBeInTheDocument()
  })

  it('takes no room at all while closed, so the blocks start right under the toolbar', () => {
    setup(many, false)
    expect(screen.queryByTestId('matching-suggestions')).not.toBeInTheDocument()
    expect(screen.queryByTestId('matching-suggestion')).not.toBeInTheDocument()
  })

  it('says what its rows are with a title that is no longer a control', () => {
    setup(many)
    const title = screen.getByRole('heading', { name: i18n.t('sources.matchingSuggested') })
    expect(title.querySelector('button')).toBeNull()
    expect(title).not.toHaveTextContent('7')
  })

  it('leaves out a pair whose tracks it cannot name yet, instead of a blank card', () => {
    setup([
      { pair: ['1', 'unknown'], times: 9 },
      { pair: ['1', '2'], times: 4 },
    ])
    expect(screen.getAllByTestId('matching-suggestion')).toHaveLength(1)
    expect(screen.getByTestId('matching-suggestion')).toHaveTextContent('Get Down')
  })

  it('renders nothing when there is nothing to suggest', () => {
    setup([])
    expect(screen.queryByTestId('matching-suggestions')).not.toBeInTheDocument()
  })
})

describe('MatchingSuggestionsToggle', () => {
  it('opens and closes the suggestions from the toolbar and says which way it is', () => {
    const onToggle = vi.fn()
    const { rerender } = render(<MatchingSuggestionsToggle open onToggle={onToggle} />)
    const toggle = screen.getByTestId('matching-suggestions-toggle')
    expect(toggle).toHaveAccessibleName(i18n.t('sources.matchingSuggested'))
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(toggle)
    expect(onToggle).toHaveBeenCalledOnce()
    rerender(<MatchingSuggestionsToggle open={false} onToggle={onToggle} />)
    expect(screen.getByTestId('matching-suggestions-toggle')).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('stays in place but out of use while a search hides the suggestions', () => {
    render(<MatchingSuggestionsToggle open disabled onToggle={vi.fn()} />)
    expect(screen.getByTestId('matching-suggestions-toggle')).toBeDisabled()
  })

  // Matching's suggestions load after the list: a toggle that appeared from nothing could push
  // the list's own buttons onto a second line. Its place is kept, unseen and out of reach,
  // until there is something to toggle.
  it('keeps its place, unseen and out of the tab order, while the suggestions are not there', () => {
    render(<MatchingSuggestionsToggle open pending onToggle={vi.fn()} />)
    expect(screen.queryByTestId('matching-suggestions-toggle')).toBeNull()
    const place = screen.getByTestId('matching-suggestions-toggle-place')
    expect(place).toHaveAttribute('aria-hidden', 'true')
    expect(within(place).queryByRole('button', { hidden: true })).toBeNull()
  })
})
