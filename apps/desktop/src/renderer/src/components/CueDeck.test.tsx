// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type React from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { CueJumpBars } from '../../../shared/cueJump'
import type { CueQuantize } from '../../../shared/cueQuantize'
import i18n from '../i18n'
import { hoverTooltip } from '../test/tooltip'
import { CueDeck, CueMoves, CuePlayButton } from './CueDeck'
import { LIFT_MOVED } from './ToastStack'

function setup(over: Partial<React.ComponentProps<typeof CueDeck>> = {}) {
  const handlers = {
    onPlay: vi.fn<() => void>(),
    onPad: vi.fn<(kind: number) => void>(),
    onRecolour: vi.fn<(key: string, color: number) => void>(),
    onMemory: vi.fn<() => void>(),
    onMemoryStep: vi.fn<(dir: 1 | -1) => void>(),
    onMemoryRemove: vi.fn<() => void>(),
  }
  render(
    <CueDeck
      cues={[
        { key: 'a', kind: 1, color: 42 },
        { key: 'p', kind: 0, color: null },
      ]}
      selected="a"
      locked={[]}
      playing={false}
      loading={false}
      canRemoveMemory
      {...handlers}
      {...over}
    />,
  )
  return handlers
}

function setupMoves(over: Partial<React.ComponentProps<typeof CueMoves>> = {}) {
  const handlers = {
    onJumpBars: vi.fn<(bars: CueJumpBars) => void>(),
    onQuantize: vi.fn<(unit: CueQuantize) => void>(),
  }
  render(<CueMoves jumpBars={16} quantize="bar" {...handlers} {...over} />)
  return handlers
}

describe('CueDeck', () => {
  // The deck runs along the foot of the maximized editor; a notice standing there hid its
  // pads and tools, so the bar tells the toast pile to climb above it.
  it('lifts the toast pile above the bar, telling it when the bar comes and goes', () => {
    const moved = vi.fn()
    window.addEventListener(LIFT_MOVED, moved)
    setup()
    expect(screen.getByTestId('cues-deck')).toHaveAttribute('data-toast-lift')
    expect(moved).toHaveBeenCalledTimes(1)
    cleanup()
    expect(moved).toHaveBeenCalledTimes(2)
    window.removeEventListener(LIFT_MOVED, moved)
  })

  it('opens no palette on a pad where the library keeps no colour (Traktor)', () => {
    setup({ onRecolour: undefined })
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    expect(screen.queryByTestId('cues-pad-colours')).not.toBeInTheDocument()
  })

  it('shows only the pads the library has buttons for, so a Traktor track offers A to G', () => {
    setup({ kinds: [1, 2, 3, 5, 6, 7, 8] })
    expect(screen.getByTestId('cues-pad-G')).toBeInTheDocument()
    expect(screen.queryByTestId('cues-pad-H')).not.toBeInTheDocument()
  })

  it('shows pads A to H, filled with their colour where a hot cue is and empty where none is, with no key hints', () => {
    setup()
    for (const letter of 'ABCDEFGH')
      expect(screen.getByTestId(`cues-pad-${letter}`)).toBeInTheDocument()
    expect(screen.getByTestId('cues-pad-A')).toHaveAttribute('data-set', 'true')
    expect(screen.getByTestId('cues-pad-A-chip')).toHaveStyle({ backgroundColor: '#e62828' })
    expect(screen.getByTestId('cues-pad-A').textContent).toBe('A')
    expect(screen.getByTestId('cues-pad-H').textContent).toBe('H')
    expect(screen.getByTestId('cues-pad-B')).toHaveAttribute('data-set', 'false')
    expect(screen.getByTestId('cues-pad-B').style.backgroundColor).toBe('')
  })

  // The ✕ sits on the dark scrim, not on the cue's colour, so it takes the scrim's own ink
  // in both themes instead of the dark letter a light pad gets.
  it('draws the delete ✕ in the ink of the scrim it sits on', () => {
    setup({ onDelete: vi.fn() })
    fireEvent.mouseEnter(screen.getByTestId('cues-pad-A'))
    const badge = screen.getByTestId('cues-pad-A-delete')
    expect(badge).toHaveClass('bg-scrim', 'text-on-scrim')
    expect(badge.querySelector('svg')).toHaveAttribute('stroke', 'currentColor')
  })

  // The maximized editor speaks the mix decks' language. Eight pads painted edge to edge in
  // their colours were the loudest thing on screen; as on a deck, a set pad is a quiet tile with
  // its letter on a chip of the cue's colour, in the ink that reads on it, and an empty one is
  // only a faint outline, so which slots hold a cue still reads at a glance.
  it('draws a set pad as a quiet tile with its letter on a chip of its colour, and an empty one as an outline', () => {
    setup({ cues: [{ key: 'g', kind: 1, color: 22 }] })
    const set = screen.getByTestId('cues-pad-A')
    expect(set).toHaveClass('bg-[var(--color-panel-2)]')
    expect(set.style.backgroundColor).toBe('')
    const chip = screen.getByTestId('cues-pad-A-chip')
    expect(chip).toHaveTextContent('A')
    expect(chip).toHaveStyle({ backgroundColor: '#28e214', color: '#000000' })
    const empty = screen.getByTestId('cues-pad-B')
    expect(empty).toHaveClass('shadow-[inset_0_0_0_1px_var(--color-line)]')
    expect(empty.className).not.toMatch(/border/)
    expect(screen.queryByTestId('cues-pad-B-chip')).toBeNull()
  })

  // In the dark theme --color-hover and --color-panel-2 are the same #292e42, so a set pad that
  // hovered to the hover token did not change at all and gave no sign it was a button.
  it('lights a set pad on hover with a tone other than its tile', () => {
    setup({ cues: [{ key: 'g', kind: 1, color: 22 }] })
    const set = screen.getByTestId('cues-pad-A')
    expect(set).toHaveClass('hover:bg-[var(--color-line-strong)]')
    expect(set.className).not.toContain('hover:bg-[var(--color-hover)]')
  })

  it('marks the pad of the selected hot cue', () => {
    setup()
    expect(screen.getByTestId('cues-pad-A')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('cues-pad-B')).toHaveAttribute('aria-pressed', 'false')
  })

  it('hands the rekordbox letter of the pad, so D is kind 5', () => {
    const { onPad } = setup()
    fireEvent.click(screen.getByTestId('cues-pad-D'))
    expect(onPad).toHaveBeenCalledWith(5)
  })

  it('opens rekordbox picker on a right click on a pad with a hot cue and recolours it', () => {
    const { onRecolour } = setup()
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    expect(screen.getByTestId('cues-pad-colours')).toBeInTheDocument()
    expect(screen.getByTestId('cue-palette-42')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('cue-palette-5'))
    expect(onRecolour).toHaveBeenCalledWith('a', 5)
    expect(screen.queryByTestId('cues-pad-colours')).toBeNull()
  })

  it('opens no picker on an empty pad or on a loop', () => {
    setup({ locked: ['a'] })
    fireEvent.contextMenu(screen.getByTestId('cues-pad-B'))
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    expect(screen.queryByTestId('cues-pad-colours')).toBeNull()
  })

  it('closes the picker with Escape or a click elsewhere', () => {
    setup()
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('cues-pad-colours')).toBeNull()
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    fireEvent.mouseDown(document.body)
    expect(screen.queryByTestId('cues-pad-colours')).toBeNull()
  })

  it('keeps Escape from the window listener that restores the maximized section', () => {
    setup()
    const onWindowKey = vi.fn<(e: KeyboardEvent) => void>()
    window.addEventListener('keydown', onWindowKey)
    fireEvent.contextMenu(screen.getByTestId('cues-pad-A'))
    fireEvent.keyDown(document, { key: 'Escape' })
    window.removeEventListener('keydown', onWindowKey)
    expect(onWindowKey).not.toHaveBeenCalled()
  })

  it('walks the CALLs with ‹ › and puts one at the playhead with + CALL', () => {
    const h = setup()
    expect(screen.getByTestId('cues-memory')).toHaveTextContent('CALL')
    expect(screen.getByTestId('cues-memory')).toHaveAccessibleName('Add a CALL at the playhead')
    fireEvent.click(screen.getByTestId('cues-memory'))
    fireEvent.click(screen.getByTestId('cues-memory-prev'))
    fireEvent.click(screen.getByTestId('cues-memory-next'))
    expect(h.onMemory).toHaveBeenCalledTimes(1)
    expect(h.onMemoryStep.mock.calls).toEqual([[-1], [1]])
  })

  // The deck is drawn flat, as the mix decks are: + CALL is a word between its arrows, like
  // Auto in the grid tools, and only the hover says it is a button. A box made it the one tray
  // left in the row. It keeps the height of the arrows beside it, so the row never moves.
  it('draws + CALL as a word with no box, lit only on hover, at the height of its arrows', () => {
    setup()
    const call = screen.getByTestId('cues-memory')
    expect(call.className).not.toMatch(/(^|\s)(bg-|border)/)
    expect(call).toHaveClass('text-fg-muted', 'hover:bg-[var(--color-hover)]', 'h-7')
  })

  // With no box, the hover is the only sign + CALL is a button, so it must not light while
  // + CALL is off: a lit word that does nothing reads as broken.
  it('keeps + CALL unlit under the pointer while it is off', () => {
    setup()
    expect(screen.getByTestId('cues-memory')).toHaveClass(
      'aria-disabled:hover:bg-transparent',
      'aria-disabled:hover:text-fg-muted',
    )
  })

  // A set pad that lights under the pointer while the program's analysis is of another audio
  // reads as a pad that would jump there, and it does nothing.
  it('keeps a set pad unlit under the pointer while the pads are off', () => {
    setup({ cues: [{ key: 'g', kind: 1, color: 22 }], padsOff: 'Off' })
    expect(screen.getByTestId('cues-pad-A').className).not.toMatch(/(^|\s)hover:bg-/)
  })

  it('names the ✕ in its tooltip as deleting this CALL, so it never reads as the trash that clears every cue', () => {
    setup()
    expect(hoverTooltip(screen.getByTestId('cues-memory-remove'))).toBe('Delete this CALL')
  })

  it('removes the current CALL with the ✕ after ›, and greys it out when there is none', () => {
    const h = setup()
    expect(screen.getByTestId('cues-memory-remove')).toHaveAccessibleName('Delete this CALL')
    expect(screen.getByTestId('cues-memory-next').nextElementSibling).toBe(
      screen.getByTestId('cues-memory-remove'),
    )
    fireEvent.click(screen.getByTestId('cues-memory-remove'))
    expect(h.onMemoryRemove).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('cues-deck')).not.toHaveTextContent('MEMORY')
  })

  it('does nothing from the ✕ and says so with aria-disabled when no CALL is there', () => {
    const h = setup({ canRemoveMemory: false })
    expect(screen.getByTestId('cues-memory-remove')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByTestId('cues-memory-remove'))
    expect(h.onMemoryRemove).not.toHaveBeenCalled()
  })

  // rekordbox shows only the first 10 CALLs of a track, so + CALL greys out at ten as the pads
  // do once the letters are taken, instead of adding a CALL the deck would never show.
  it('does nothing from + CALL and says so with aria-disabled when no CALL fits', () => {
    const h = setup({ canAddMemory: false })
    expect(screen.getByTestId('cues-memory')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByTestId('cues-memory'))
    expect(h.onMemory).not.toHaveBeenCalled()
  })

  it('plays and pauses with its button and says which one it will do', () => {
    const { onPlay } = setup()
    expect(screen.getByTestId('cues-play')).toHaveAccessibleName('Play')
    fireEvent.click(screen.getByTestId('cues-play'))
    expect(onPlay).toHaveBeenCalledTimes(1)
  })

  it('says Pause while the track sounds', () => {
    setup({ playing: true })
    expect(screen.getByTestId('cues-play')).toHaveAccessibleName('Pause')
  })

  // From a NAS the first sound can take seconds after Play. The button shows the press was
  // heard and the track is coming, instead of a Pause that claims it already sounds.
  describe('while the track is coming', () => {
    it('shows a spinner in place of the icon, keeping the button its size, while loading', () => {
      setup({ playing: true, loading: true })
      const play = screen.getByTestId('cues-play')
      expect(play).toHaveAttribute('aria-busy', 'true')
      expect(screen.getByTestId('cues-play-spinner')).toBeInTheDocument()
      expect(screen.getByTestId('cues-play-icon')).toHaveStyle({ visibility: 'hidden' })
    })

    it('drops the spinner the moment the track sounds', () => {
      const button = (loading: boolean) => (
        <CuePlayButton playing loading={loading} onClick={vi.fn()} className="" />
      )
      const { rerender } = render(button(true))
      expect(screen.getByTestId('cues-play-spinner')).toBeInTheDocument()
      rerender(button(false))
      expect(screen.queryByTestId('cues-play-spinner')).toBeNull()
      expect(screen.getByTestId('cues-play')).toHaveAccessibleName('Pause')
    })

    it('still cancels on a press while loading', () => {
      const { onPlay } = setup({ playing: true, loading: true })
      fireEvent.click(screen.getByTestId('cues-play'))
      expect(onPlay).toHaveBeenCalledTimes(1)
    })
  })

  it('picks the jump from a menu of 8, 16, 32 and 64 bars', () => {
    const { onJumpBars } = setupMoves()
    expect(screen.getByTestId('cues-jump')).toHaveTextContent('16 bars')
    fireEvent.click(screen.getByTestId('cues-jump'))
    const names = within(screen.getByTestId('cues-jump-listbox'))
      .getAllByRole('option')
      .map((o) => o.textContent)
    expect(names).toEqual(['8 bars', '16 bars', '32 bars', '64 bars'])
    fireEvent.click(screen.getByTestId('cues-jump-option-32'))
    expect(onJumpBars).toHaveBeenCalledWith(32)
  })

  // A Q with a menu hid that Beat exists at all: a DJ who wanted a mark off the bar lines
  // could not find how. Both units in view say there is a choice and which one is on.
  it('shows Bar and Beat side by side, the one in use pressed, and picks the beat with one click', () => {
    const { onQuantize } = setupMoves()
    const group = screen.getByRole('group', { name: 'Quantize' })
    expect(group).toContainElement(screen.getByTestId('cues-quantize-bar'))
    expect(screen.getByTestId('cues-quantize-bar')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('cues-quantize-beat')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByTestId('cues-quantize-beat'))
    expect(onQuantize).toHaveBeenCalledWith('beat')
  })

  it('gives the keys back to the editor after a quantize pick, so the arrows work without a click', () => {
    const onDone = vi.fn()
    setupMoves({ onDone })
    fireEvent.click(screen.getByTestId('cues-quantize-beat'))
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('saves nothing when the unit already on is clicked, and still gives the keys back', () => {
    const onDone = vi.fn()
    const { onQuantize } = setupMoves({ onDone })
    fireEvent.click(screen.getByTestId('cues-quantize-bar'))
    expect(onQuantize).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('keeps Bar in view but off when no bar can be told, and a click on it changes nothing', () => {
    const { onQuantize } = setupMoves({ quantize: 'beat', barQuantize: false })
    expect(screen.getByTestId('cues-quantize-bar')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByTestId('cues-quantize-bar'))
    expect(onQuantize).not.toHaveBeenCalled()
  })

  it('says Compás and Golpe in Spanish, as Vicent counts', async () => {
    await i18n.changeLanguage('es')
    try {
      setupMoves({ quantize: 'beat' })
      expect(screen.getByRole('group', { name: 'Cuantizar' })).toHaveTextContent('CompásGolpe')
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  // Bar and Beat alone read like a view switch. Beside the jump, in one group, an icon of a
  // mark held on the grid names them, as the arrows name the jump, without a word on screen.
  it('gathers the jump and the quantize in one group and names Bar and Beat with an icon', () => {
    setupMoves()
    const moves = screen.getByTestId('cues-moves')
    expect(moves).toContainElement(screen.getByTestId('cues-jump'))
    expect(moves).toContainElement(screen.getByTestId('cues-quantize-bar'))
    expect(screen.getByTestId('cues-quantize-icon')).toBeInTheDocument()
    expect(moves).not.toHaveTextContent('Quantize')
  })

  // The maximized editor is drawn flat, as the mix decks are: a tray behind the jump and the
  // quantize made one more box among the header's controls. They stand apart by space alone,
  // at the same height, so nothing around them moves.
  it('lays the jump and the quantize out with no tray behind them, at the height they had', () => {
    setupMoves()
    const moves = screen.getByTestId('cues-moves')
    expect(moves.className).not.toMatch(/\bbg-|\brounded/)
    expect(moves).toHaveClass('h-8')
  })

  // The word Jump took room on a crowded bar; the arrows icon names the ← → keys it sets.
  it('names the jump for screen readers without the word on screen', () => {
    setupMoves()
    expect(screen.getByTestId('cues-jump')).toHaveAccessibleName(/Jump/)
    expect(screen.getByTestId('cues-moves')).not.toHaveTextContent('Jump')
  })

  // The maximized editor speaks the mix decks' language: Play is the one outlined control, a
  // ring inside the box so it adds no width and keeps the focus ring. The editor has no deck, so
  // the ring takes the accent where a deck takes its own colour.
  it('outlines Play in the accent with no fill, as a deck outlines its own', () => {
    setup()
    const play = screen.getByTestId('cues-play')
    expect(play).toHaveClass(
      'text-[var(--color-accent)]',
      'shadow-[inset_0_0_0_1.5px_var(--color-accent)]',
      'focus-visible:shadow-[inset_0_0_0_1.5px_var(--color-accent),var(--ring)]',
    )
    expect(play.className).not.toMatch(/(^|\s)bg-/)
  })

  it('draws Play and Pause with filled icons', () => {
    setup()
    const play = screen.getByTestId('cues-play')
    expect(play.querySelector('svg')).toHaveAttribute('fill', 'currentColor')
  })

  it('puts the grid row in the same line as the cue pads, after the CALL controls', () => {
    setup({ gridControls: <span data-testid="grid-slot" /> })
    const slot = screen.getByTestId('grid-slot')
    const remove = screen.getByTestId('cues-memory-remove')
    expect(remove.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByTestId('cues-deck')).toContainElement(slot)
  })

  it('leaves the line as it was when there is no grid row, as in the small editor', () => {
    setup()
    expect(screen.queryByTestId('cues-deck-grid')).not.toBeInTheDocument()
  })
})
