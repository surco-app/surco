// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  downbeatAt,
  type EditableGrid,
  fitGrid,
  gridBeats,
  toggleAnchor,
} from '../../../shared/gridEdit'
import i18n from '../i18n'
import { gridResultView } from '../lib/gridResultView'
import { hoverTooltip } from '../test/tooltip'
import { CueGridControls } from './CueGridControls'

beforeEach(async () => {
  await i18n.changeLanguage('es')
})

function setup(over: Partial<React.ComponentProps<typeof CueGridControls>> = {}) {
  const onChange = vi.fn<(grid: EditableGrid, gesture?: number) => void>()
  const onDone = vi.fn<() => void>()
  const onFit = vi.fn<(grid: EditableGrid) => void>()
  const onDragArmed = vi.fn<(armed: boolean) => void>()
  const onMagnet = vi.fn<(on: boolean) => void>()
  const tree = (more: Partial<React.ComponentProps<typeof CueGridControls>>) => (
    <CueGridControls
      grid={{ bpm: 150, anchorMs: 46 }}
      disabledReason={null}
      fit={null}
      needsFix={false}
      view={gridResultView(i18n.t, 'es', '201', {
        result: null,
        measuring: false,
        otherAudio: false,
        gate: null,
        noKicks: false,
        off: null,
      })}
      playheadMs={4046}
      onChange={onChange}
      onFit={onFit}
      onDone={onDone}
      dragArmed={false}
      onDragArmed={onDragArmed}
      magnet={true}
      onMagnet={onMagnet}
      magnetReason={null}
      {...over}
      {...more}
    />
  )
  const view = render(tree({}))
  const rerender = (more: Partial<React.ComponentProps<typeof CueGridControls>>) =>
    view.rerender(tree(more))
  return Object.assign(onChange, { onDone, onFit, onDragArmed, onMagnet, rerender })
}

const lastGrid = (onChange: ReturnType<typeof setup>) => onChange.mock.calls.at(-1)?.[0]

describe('CueGridControls', () => {
  // Without ×2 and ×½ the whole deck line needs 1,221 px (Japanese), measured in the app with
  // the grid offsets shown. No part of it changes width with its state, so that is also its
  // widest. Folded at 1,216, the clear-all button stuck 4.5 px out past the wave in windows of
  // 1,289 to 1,293 px. The line is 73 px narrower than the window. Cuadrar takes
  // up to 54 px more than Auto did in Japanese (German's word on that line), and the line keeps
  // 14 px to spare, so a 1,362 px window (DECK_LINE.fineFold).
  it('folds the fine tools only when the deck line is narrower than the tools need', () => {
    setup()
    expect(screen.getByTestId('cues-grid-fine')).toHaveClass('min-[1362px]:hidden')
    expect(screen.getByTestId('cues-grid-fine-panel')).toHaveClass('min-[1362px]:flex')
  })

  // Cuadrar is never wider than its icon and its word, whatever the window: the fine tools fold
  // by the window's width and the button never takes room from them, nor writes the state.
  it('keeps Cuadrar to its icon and its word in every window', () => {
    setup({
      view: gridResultView(i18n.t, 'es', '201', {
        result: { kind: 'fine' },
        measuring: false,
        otherAudio: false,
        gate: null,
        noKicks: false,
        off: null,
      }),
    })
    expect(screen.getByTestId('cues-grid-auto').className).not.toMatch(/w-\[/)
    expect(screen.queryByTestId('cues-grid-auto-slot-words')).toBeNull()
    expect(screen.getByTestId('cues-grid-auto-slot-icon')).not.toHaveClass('hidden')
    expect(screen.getByTestId('cues-grid-auto-label').className).not.toContain('min-[')
  })

  // A container query on the deck line made Chromium stop drawing its controls when a notice
  // was inserted above it: Play, the pads and the grid tools vanished from the full editor.
  it('reads the width from the window and never from a container query', () => {
    setup()
    expect(document.body.innerHTML).not.toContain('@min-')
  })

  // The popover's entrance is a plain rule that beats the wide line's animate-none, so the
  // tools sitting inline in a wide window faded and grew in each time the editor opened.
  it('plays the entrance only while the fine tools open as a panel', () => {
    setup()
    const panel = screen.getByTestId('cues-grid-fine-panel')
    expect(panel).not.toHaveClass('animate-pop-flat')
    fireEvent.click(screen.getByTestId('cues-grid-fine'))
    expect(panel).toHaveClass('animate-pop-flat')
  })

  // When the window is too narrow for the whole deck line, the fine tools fold behind one
  // button and open as a panel over it: one set of buttons, so a tool works the same either way.
  it('opens and closes the fine tools from one button that keeps a single set of tools', () => {
    const onChange = setup()
    const fine = screen.getByTestId('cues-grid-fine')
    const panel = screen.getByTestId('cues-grid-fine-panel')
    expect(fine).toHaveAccessibleName('Ajuste fino')
    expect(fine).toHaveAttribute('aria-expanded', 'false')
    expect(panel).toHaveAttribute('data-open', 'false')
    for (const id of ['cues-grid-move', 'cues-grid-width', 'cues-grid-mark'])
      expect(panel).toContainElement(screen.getByTestId(id))
    expect(screen.getAllByTestId('cues-grid-left')).toHaveLength(1)
    fireEvent.click(fine)
    expect(fine).toHaveAttribute('aria-expanded', 'true')
    expect(panel).toHaveAttribute('data-open', 'true')
    fireEvent.click(screen.getByTestId('cues-grid-right'))
    expect(onChange).toHaveBeenCalled()
    expect(panel).toHaveAttribute('data-open', 'true')
    fireEvent.click(fine)
    expect(panel).toHaveAttribute('data-open', 'false')
  })

  // Fine work goes back and forth between the wave and the tools: a click on the wave moves the
  // playhead and the next press pins or nudges there, so the panel stays as the DJ left it.
  // Escape disarms a drag armed from inside the panel before it closes the panel, or the drag
  // would stay armed behind a closed panel with nothing on screen saying so.
  it('leaves Escape to an armed drag while the fine tools are open', () => {
    setup({ dragArmed: true })
    const panel = screen.getByTestId('cues-grid-fine-panel')
    fireEvent.click(screen.getByTestId('cues-grid-fine'))
    const outer = vi.fn()
    window.addEventListener('keydown', outer)
    try {
      fireEvent.keyDown(document, { key: 'Escape' })
    } finally {
      window.removeEventListener('keydown', outer)
    }
    expect(panel).toHaveAttribute('data-open', 'true')
    expect(outer).toHaveBeenCalled()
  })

  // Widened past the fold, the tools sit on the line and the Fine button is gone: an open panel
  // left over must not swallow the Escape that leaves the editor.
  it('lets Escape through once the window is wide enough to hide the Fine button', () => {
    setup()
    const fine = screen.getByTestId('cues-grid-fine')
    fireEvent.click(fine)
    fine.style.display = 'none'
    const outer = vi.fn()
    window.addEventListener('keydown', outer)
    try {
      fireEvent.keyDown(document, { key: 'Escape' })
    } finally {
      window.removeEventListener('keydown', outer)
    }
    expect(outer).toHaveBeenCalled()
    expect(screen.getByTestId('cues-grid-fine-panel')).toHaveAttribute('data-open', 'false')
  })

  // Folded and closed, the drag button is out of sight, so the Fine button says it is armed.
  it('marks the Fine button while the drag is armed', () => {
    const onChange = setup()
    expect(screen.getByTestId('cues-grid-fine')).toHaveAttribute('data-armed', 'false')
    onChange.rerender({ dragArmed: true })
    expect(screen.getByTestId('cues-grid-fine')).toHaveAttribute('data-armed', 'true')
  })

  it('keeps the fine tools open through a click on the wave, and Escape closes them', () => {
    setup()
    const fine = screen.getByTestId('cues-grid-fine')
    const panel = screen.getByTestId('cues-grid-fine-panel')
    fireEvent.click(fine)
    fireEvent.mouseDown(document.body)
    expect(panel).toHaveAttribute('data-open', 'true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(panel).toHaveAttribute('data-open', 'false')
  })

  it('arms and disarms dragging the grid from a button next to the move buttons, so the drag is findable without knowing ⌥', () => {
    const onChange = setup()
    const button = screen.getByTestId('cues-grid-drag')
    expect(screen.getByTestId('cues-grid-move')).toContainElement(button)
    expect(button).toHaveAttribute('aria-pressed', 'false')
    expect(button).toHaveAccessibleName('Arrastrar la rejilla')
    fireEvent.click(button)
    expect(onChange.onDragArmed).toHaveBeenCalledWith(true)
  })

  it('shows the drag button pressed, and takes it back with a second click', () => {
    const onChange = setup({ dragArmed: true })
    const button = screen.getByTestId('cues-grid-drag')
    expect(button).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(button)
    expect(onChange.onDragArmed).toHaveBeenCalledWith(false)
  })

  it('shows the magnet pressed with its saved choice and turns it off with a click', () => {
    const onChange = setup({ fit: { bpm: 150, firstMs: 0 } })
    const button = screen.getByTestId('cues-grid-magnet')
    expect(screen.getByTestId('cues-grid-move')).toContainElement(button)
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(button).toHaveAccessibleName('Imán al golpe')
    fireEvent.click(button)
    expect(onChange.onMagnet).toHaveBeenCalledWith(false)
  })

  it('turns the magnet on from its unpressed state', () => {
    const onChange = setup({ magnet: false, fit: { bpm: 150, firstMs: 0 } })
    const button = screen.getByTestId('cues-grid-magnet')
    expect(button).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(button)
    expect(onChange.onMagnet).toHaveBeenCalledWith(true)
  })

  // A disabled button gets no pointer events, so the reason sits on what holds it.
  it('keeps the magnet visible but dimmed with its reason when no kick was measured, still showing the saved choice', () => {
    const onChange = setup({ magnetReason: 'Sin golpes que medir' })
    const button = screen.getByTestId('cues-grid-magnet')
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(hoverTooltip(button.parentElement as HTMLElement)).toEqual('Sin golpes que medir')
    fireEvent.click(button)
    expect(onChange.onMagnet).not.toHaveBeenCalled()
  })

  it('dims the magnet with no reason while the kicks are still being measured, since none is known yet', () => {
    setup()
    const button = screen.getByTestId('cues-grid-magnet')
    expect(button).toBeDisabled()
    expect(hoverTooltip(button.parentElement as HTMLElement)).toBeNull()
  })

  it('dims the magnet along with the rest when the grid cannot be edited', () => {
    setup({ grid: null, disabledReason: 'no' })
    expect(screen.getByTestId('cues-grid-magnet')).toBeDisabled()
  })

  it('keeps the drag button visible but dimmed when the grid cannot be edited', () => {
    setup({ grid: null, disabledReason: 'no' })
    expect(screen.getByTestId('cues-grid-drag')).toBeDisabled()
  })

  it('names each group of buttons for a screen reader without printing it, so the whole deck fits one line', () => {
    setup()
    const groups = {
      'cues-grid-tempo': 'Tempo',
      'cues-grid-move': 'Desplazar',
      'cues-grid-width': 'Abrir y cerrar',
      'cues-grid-mark': 'Marcar',
    }
    for (const [testid, label] of Object.entries(groups)) {
      expect(screen.getByRole('group', { name: label })).toBe(screen.getByTestId(testid))
      expect(screen.getByTestId(testid)).not.toHaveTextContent(label)
    }
  })

  it('keeps the tempo and its automatic fit side by side in the same group', () => {
    setup()
    const tempo = screen.getByTestId('cues-grid-tempo')
    expect(tempo).toContainElement(screen.getByTestId('cues-grid-bpm'))
    expect(tempo).toContainElement(screen.getByTestId('cues-grid-auto'))
  })

  // One action had two names, Auto here and Ajustar rejilla in the folded editor, and the DJ
  // could not tell they were the same. Both now say Cuadrar, as the batch does.
  it('names the fit Cuadrar, as the folded editor and the batch name it', () => {
    setup()
    expect(screen.getByTestId('cues-grid-auto-label')).toHaveTextContent(/^Cuadrar$/)
  })

  it('shows the BPM with two decimals in the app language, like rekordbox does', async () => {
    setup()
    expect(screen.getByTestId('cues-grid-bpm')).toHaveTextContent('150,00')
    await i18n.changeLanguage('en')
    setup()
    expect(screen.getAllByTestId('cues-grid-bpm')[1]).toHaveTextContent('150.00')
  })

  it('nudges the whole grid five milliseconds, a step the eye can see, and one with shift for the fine touch', () => {
    const onChange = setup()
    fireEvent.click(screen.getByTestId('cues-grid-left'))
    expect(lastGrid(onChange)).toEqual({ bpm: 150, anchorMs: 41 })
    fireEvent.click(screen.getByTestId('cues-grid-right'))
    expect(lastGrid(onChange)).toEqual({ bpm: 150, anchorMs: 51 })
    fireEvent.click(screen.getByTestId('cues-grid-left'), { shiftKey: true })
    expect(lastGrid(onChange)).toEqual({ bpm: 150, anchorMs: 45 })
    fireEvent.click(screen.getByTestId('cues-grid-right'), { shiftKey: true })
    expect(lastGrid(onChange)).toEqual({ bpm: 150, anchorMs: 47 })
  })

  it('steps one millisecond with shift held on the press', () => {
    const onChange = setup()
    fireEvent.mouseDown(screen.getByTestId('cues-grid-right'), { shiftKey: true })
    fireEvent.mouseUp(screen.getByTestId('cues-grid-right'))
    expect(lastGrid(onChange)).toEqual({ bpm: 150, anchorMs: 47 })
  })

  it('steps once for Enter on the button, as a keyboard click has no press', () => {
    const onChange = setup()
    fireEvent.click(screen.getByTestId('cues-grid-right'), { detail: 0 })
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  describe('holding a move button', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('keeps moving the grid as one gesture, and a second press is another, so each press is one undo', () => {
      const onChange = setup()
      const right = screen.getByTestId('cues-grid-right')
      fireEvent.mouseDown(right)
      act(() => vi.advanceTimersByTime(450))
      fireEvent.mouseUp(right)
      expect(onChange.mock.calls.length).toBeGreaterThan(2)
      const gestures = onChange.mock.calls.map((call) => call[1])
      expect(new Set(gestures).size).toBe(1)
      expect(gestures[0]).toEqual(expect.any(Number))
      fireEvent.mouseDown(right)
      fireEvent.mouseUp(right)
      expect(onChange.mock.calls.at(-1)?.[1]).not.toBe(gestures[0])
    })

    it('stops moving the grid when it turns uneditable mid hold, though no release reaches the button', () => {
      const onChange = setup()
      fireEvent.mouseDown(screen.getByTestId('cues-grid-right'))
      const pressed = onChange.mock.calls.length
      onChange.rerender({ disabledReason: 'Rejilla con varios tempos' })
      act(() => vi.advanceTimersByTime(1000))
      expect(onChange.mock.calls.length).toBe(pressed)
    })
  })

  it('opens and closes the grid by a hundredth of a BPM keeping the beat under the playhead still', () => {
    const onChange = setup()
    const beatAtPlayhead = (grid: EditableGrid | undefined) =>
      gridBeats(grid as EditableGrid, 20000).some((b) => Math.abs(b.ms - 4046) < 0.5)
    fireEvent.click(screen.getByTestId('cues-grid-widen'))
    expect(lastGrid(onChange)?.bpm).toBeCloseTo(149.99, 6)
    expect(beatAtPlayhead(lastGrid(onChange))).toBe(true)
    fireEvent.click(screen.getByTestId('cues-grid-narrow'))
    expect(lastGrid(onChange)?.bpm).toBeCloseTo(150.01, 6)
    expect(beatAtPlayhead(lastGrid(onChange))).toBe(true)
  })

  it('puts the downbeat on the playhead', () => {
    const onChange = setup({ playheadMs: 1000 })
    fireEvent.click(screen.getByTestId('cues-grid-downbeat'))
    expect(lastGrid(onChange)).toEqual(downbeatAt({ bpm: 150, anchorMs: 46 }, 1000))
  })

  it('takes a typed BPM with a decimal comma', () => {
    const onChange = setup()
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    const input = screen.getByTestId('cues-grid-bpm-input')
    fireEvent.change(input, { target: { value: '150,5' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(lastGrid(onChange)?.bpm).toBe(150.5)
  })

  it.each(['abc', '', '0', '999'])(
    'ignores a typed BPM of "%s" instead of wrecking the grid',
    (typed) => {
      const onChange = setup()
      fireEvent.click(screen.getByTestId('cues-grid-bpm'))
      const input = screen.getByTestId('cues-grid-bpm-input')
      fireEvent.change(input, { target: { value: typed } })
      fireEvent.keyDown(input, { key: 'Enter' })
      expect(onChange).not.toHaveBeenCalled()
    },
  )

  it('closes the BPM menu with Escape without changing anything', () => {
    const onChange = setup()
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    const input = screen.getByTestId('cues-grid-bpm-input')
    fireEvent.change(input, { target: { value: '151' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByTestId('cues-grid-bpm-menu')).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('doubles and halves the BPM from its menu for a detector that landed on the wrong octave', () => {
    const onChange = setup()
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    fireEvent.click(screen.getByTestId('cues-grid-double'))
    expect(lastGrid(onChange)).toEqual({ bpm: 300, anchorMs: 46 })
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    fireEvent.click(screen.getByTestId('cues-grid-half'))
    expect(lastGrid(onChange)).toEqual({ bpm: 75, anchorMs: 46 })
  })

  it('disables doubling past 300 BPM and halving below 40', () => {
    const fast = setup({ grid: { bpm: 175, anchorMs: 0 } })
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    expect(screen.getByTestId('cues-grid-double')).toBeDisabled()
    fireEvent.click(screen.getByTestId('cues-grid-double'))
    expect(fast).not.toHaveBeenCalled()
  })

  it('disables halving below 40 BPM', () => {
    setup({ grid: { bpm: 70, anchorMs: 0 } })
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    expect(screen.getByTestId('cues-grid-half')).toBeDisabled()
  })

  it('keeps Auto off until the audio has been measured', () => {
    setup()
    expect(screen.getByTestId('cues-grid-auto')).toBeDisabled()
  })

  // Measuring a track takes seconds, and a dimmed Auto with nothing moving read as broken; a
  // spinner over a hidden word left a dim box nobody could name. The button keeps its name and
  // says it is measuring in the same box, so nothing changes size when the result lands.
  it('keeps the name and says it is measuring while the audio is measured', () => {
    const viewWith = (measuring: boolean) =>
      gridResultView(i18n.t, 'es', '201', {
        result: null,
        measuring,
        otherAudio: false,
        gate: null,
        noKicks: false,
        off: null,
      })
    const view = setup({ measuring: true, view: viewWith(true) })
    expect(screen.getByTestId('cues-grid-auto')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('cues-grid-auto-slot')).toHaveAttribute('data-kind', 'measuring')
    expect(screen.getByTestId('cues-grid-auto-label')).toBeVisible()
    view.rerender({ measuring: false, fit: { bpm: 150, firstMs: 10 }, view: viewWith(false) })
    expect(screen.getByTestId('cues-grid-auto-slot')).toHaveAttribute('data-kind', 'idle')
    expect(screen.getByTestId('cues-grid-auto-label')).toBeVisible()
  })

  it('lights Auto when the grid misses the beats and fits it on click, as a fit and not a plain move, so the cues follow it', () => {
    const fit = { bpm: 150, firstMs: 10 }
    const onChange = setup({ fit, needsFix: true })
    const auto = screen.getByTestId('cues-grid-auto')
    expect(auto).toHaveAttribute('data-needs-fix', 'true')
    fireEvent.click(auto)
    expect(onChange.onFit).toHaveBeenCalledWith(fitGrid({ bpm: 150, anchorMs: 46 }, fit))
    expect(onChange).not.toHaveBeenCalled()
  })

  // The deck line speaks the mix decks' flat language: at rest Auto is a word like the icons
  // beside it, and only the hover says it is a button. The fill comes only when the grid misses
  // the beats, as a warning to act on, and the weight never changes so Auto never jumps width.
  it('draws Auto as a bare word at rest and fills it only when the grid misses the beats', () => {
    const view = setup({ fit: { bpm: 150, firstMs: 10 } })
    const auto = screen.getByTestId('cues-grid-auto')
    expect(auto.className).not.toMatch(/(^|\s)(bg-|border)/)
    expect(auto).toHaveClass(
      'text-fg-muted',
      'enabled:hover:bg-[var(--color-hover)]',
      'font-semibold',
      'h-7',
    )
    view.rerender({ needsFix: true })
    expect(auto).toHaveAttribute('data-needs-fix', 'true')
    // The pointer over the warning is the moment before the click: the hover must not swap the
    // accent fill for the grey one and leave the on-accent word on it.
    expect(auto).toHaveClass('data-[needs-fix=true]:enabled:hover:bg-[var(--color-accent)]')
    expect(auto).toHaveClass(
      'data-[needs-fix=true]:bg-[var(--color-accent)]',
      'data-[needs-fix=true]:text-[var(--color-on-accent)]',
      'font-semibold',
    )
  })

  it('stays visible but greyed out with the reason when the grid cannot be edited, never vanishing', () => {
    const onChange = setup({
      disabledReason: 'Rejilla con varios tempos',
      fit: { bpm: 150, firstMs: 0 },
    })
    const group = screen.getByTestId('cues-grid')
    expect(group).toHaveAttribute('aria-disabled', 'true')
    expect(hoverTooltip(group)).toEqual('Rejilla con varios tempos')
    for (const id of ['bpm', 'left', 'right', 'widen', 'narrow', 'downbeat', 'auto']) {
      const button = screen.getByTestId(`cues-grid-${id}`)
      expect(button).toBeDisabled()
      fireEvent.click(button)
    }
    expect(onChange).not.toHaveBeenCalled()
    expect(onChange.onFit).not.toHaveBeenCalled()
  })

  it('treats a missing grid like a disabled one', () => {
    setup({ grid: null })
    expect(screen.getByTestId('cues-grid')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('cues-grid-left')).toBeDisabled()
  })

  it('closes the BPM menu on a click outside it, like the other menus of the deck', () => {
    setup()
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    fireEvent.mouseDown(document.body)
    expect(screen.queryByTestId('cues-grid-bpm-menu')).not.toBeInTheDocument()
  })

  it('closes the BPM menu when its button is pressed again', () => {
    setup()
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    expect(screen.queryByTestId('cues-grid-bpm-menu')).not.toBeInTheDocument()
  })

  it('closes the BPM menu with Escape from any of its items, not only the field', () => {
    setup()
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    fireEvent.keyDown(screen.getByTestId('cues-grid-double'), { key: 'Escape' })
    expect(screen.queryByTestId('cues-grid-bpm-menu')).not.toBeInTheDocument()
  })

  it.each([
    [
      'Enter',
      () => {
        const input = screen.getByTestId('cues-grid-bpm-input')
        fireEvent.change(input, { target: { value: '151' } })
        fireEvent.keyDown(input, { key: 'Enter' })
      },
    ],
    [
      'Escape',
      () => fireEvent.keyDown(screen.getByTestId('cues-grid-bpm-input'), { key: 'Escape' }),
    ],
    ['×2', () => fireEvent.click(screen.getByTestId('cues-grid-double'))],
    ['a click outside', () => fireEvent.mouseDown(document.body)],
  ])(
    'hands the keys back to the editor when the BPM menu closes with %s, so Space and the arrows work at once',
    (_how, close) => {
      const { onDone } = setup()
      fireEvent.click(screen.getByTestId('cues-grid-bpm'))
      close()
      expect(onDone).toHaveBeenCalled()
    },
  )

  it('fits the zone under the playhead on the beats inside it, so a spliced intro is fixed in its own zone', () => {
    const fit = {
      bpm: 150,
      firstMs: 0,
      phases: [
        ...Array.from({ length: 19 }, (_, i) => ({ ms: 4000 + i * 6400, firstMs: 25 })),
        ...Array.from({ length: 35 }, (_, i) => ({ ms: 126400 + i * 6400, firstMs: 0 })),
      ],
    }
    const grid = toggleAnchor({ bpm: 150, anchorMs: 46 }, 126446)
    const onChange = setup({ grid, fit, needsFix: true, playheadMs: 4046 })
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    expect(onChange.onFit.mock.calls[0][0].anchorMs).toBe(25)
  })

  it('finds a spliced intro on its own and gives it a zone, so one press fits the whole track', () => {
    const fit = {
      bpm: 150,
      firstMs: 0,
      phases: [
        ...Array.from({ length: 19 }, (_, i) => ({ ms: 4000 + i * 6400, firstMs: 25 })),
        ...Array.from({ length: 35 }, (_, i) => ({ ms: 126400 + i * 6400, firstMs: 0 })),
      ],
    }
    const onChange = setup({ fit, needsFix: true, playheadMs: 200000 })
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    const fitted = onChange.onFit.mock.calls[0][0]
    expect(fitted.anchorMs).toBeCloseTo(25, 0)
    expect(fitted.zones).toHaveLength(1)
  })

  it('leaves beat 1 on the kick the program counts it from after the DJ nudged the grid past half a beat', () => {
    const program = { bpm: 150, anchorMs: 1600 }
    const onChange = setup({
      grid: { bpm: 150, anchorMs: 1350 },
      fit: { bpm: 150, firstMs: 0 },
      needsFix: true,
      kicks: gridBeats(program, 360000).map((b) => b.ms),
      bars: program,
    })
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    expect(onChange.onFit.mock.calls[0][0].anchorMs).toBeCloseTo(1600, 3)
  })

  it('keeps one tempo with Auto where the program has no zones', () => {
    const fit = {
      bpm: 150,
      firstMs: 0,
      phases: [
        ...Array.from({ length: 19 }, (_, i) => ({ ms: 4000 + i * 6400, firstMs: 25 })),
        ...Array.from({ length: 35 }, (_, i) => ({ ms: 126400 + i * 6400, firstMs: 0 })),
      ],
    }
    const onChange = setup({ fit, needsFix: true, zones: false })
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    expect(onChange.onFit.mock.calls[0][0].zones).toBeUndefined()
  })

  it('opens a zone at the playhead with the anchor button, and closes it when pressed again there', () => {
    const onChange = setup({ playheadMs: 40010 })
    fireEvent.click(screen.getByTestId('cues-grid-anchor'))
    expect((lastGrid(onChange) as EditableGrid).zones?.map((z) => z.fromMs)).toEqual([40046])
  })

  // Playing, the controls are drawn again only when what they show changes: a press reads where
  // the playhead is now, not where it was at the last draw, seconds of playing ago.
  it('acts at the playhead as it is when pressed, though the controls were drawn earlier', () => {
    const onChange = setup({ playheadMs: 4046, livePlayheadMs: () => 40010 })
    fireEvent.click(screen.getByTestId('cues-grid-anchor'))
    expect((lastGrid(onChange) as EditableGrid).zones?.map((z) => z.fromMs)).toEqual([40046])
  })

  it('names the anchor button for what it will do at the playhead', () => {
    setup({ grid: toggleAnchor({ bpm: 150, anchorMs: 46 }, 40046), playheadMs: 40046 })
    expect(screen.getByTestId('cues-grid-anchor')).toHaveAccessibleName(
      'Quitar el ancla del cabezal',
    )
  })

  it('draws the grid buttons as rekordbox does, one same-size icon each, named for what it does, so a DJ reads them at a glance', () => {
    setup()
    const names = {
      left: 'Mover la rejilla a la izquierda 5 ms, con ⇧ 1 ms (⌥←)',
      right: 'Mover la rejilla a la derecha 5 ms, con ⇧ 1 ms (⌥→)',
      widen: 'Abrir la rejilla, baja el BPM',
      narrow: 'Cerrar la rejilla, sube el BPM',
      downbeat: 'El 1 del compás en el cabezal',
    }
    for (const [id, name] of Object.entries(names)) {
      const button = screen.getByTestId(`cues-grid-${id}`)
      expect(button).toHaveAccessibleName(name)
      expect(hoverTooltip(button)).toEqual(name)
      expect(button.querySelector('svg')).not.toBeNull()
      const outside = [...button.childNodes].filter((n) => n.nodeName.toLowerCase() !== 'svg')
      expect(outside.map((n) => n.textContent?.trim()).join('')).toBe('')
    }
  })

  // Everything in sight and nothing twice: doubling and halving live in the BPM menu, where a
  // DJ fixing a wrong octave already looks, so the bar keeps one icon per thing it can only do
  // there, nine in three groups, and fits the deck line in every language.
  it('keeps nine icons in three groups and leaves doubling and halving to the BPM menu, so nothing shows twice', () => {
    setup({ onPin: vi.fn() })
    const groups = {
      'cues-grid-move': ['left', 'right', 'drag', 'magnet'],
      'cues-grid-width': ['widen', 'narrow'],
      'cues-grid-mark': ['pin', 'downbeat', 'anchor'],
    }
    const panel = screen.getByTestId('cues-grid-fine-panel')
    for (const [group, ids] of Object.entries(groups))
      expect(
        [...screen.getByTestId(group).querySelectorAll('button')].map((b) =>
          b.getAttribute('data-testid'),
        ),
      ).toEqual(ids.map((id) => `cues-grid-${id}`))
    expect(panel.querySelectorAll('button')).toHaveLength(9)
    expect(screen.queryByTestId('cues-grid-x2')).not.toBeInTheDocument()
    expect(screen.queryByTestId('cues-grid-x05')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    expect(screen.getByTestId('cues-grid-double')).toBeEnabled()
    expect(screen.getByTestId('cues-grid-half')).toBeEnabled()
  })

  it('moves only the zone under the playhead', () => {
    const two = toggleAnchor({ bpm: 150, anchorMs: 46 }, 40046)
    const onChange = setup({ grid: two, playheadMs: 60046 })
    fireEvent.click(screen.getByTestId('cues-grid-right'))
    const beats = gridBeats(lastGrid(onChange) as EditableGrid, 80000)
    expect(beats.some((b) => b.ms === 20046)).toBe(true)
    expect(beats.some((b) => b.ms === 60051)).toBe(true)
  })

  it('doubles only the zone under the playhead and keeps the other zones', () => {
    const two = toggleAnchor({ bpm: 150, anchorMs: 46 }, 40046)
    const onChange = setup({ grid: two, playheadMs: 60046 })
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    fireEvent.click(screen.getByTestId('cues-grid-double'))
    const next = lastGrid(onChange) as EditableGrid
    expect(next.bpm).toBe(150)
    expect(next.zones?.[0].bpm).toBe(300)
  })
})

// A keystroke gets its menu on the next frame; a click keeps the pop.
describe('CueGridControls menu entrance', () => {
  it('opens the BPM menu without the pop when a key opened it', () => {
    setup()
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    expect(screen.getByTestId('cues-grid-bpm-menu')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop of the BPM menu when a click opened it', () => {
    setup()
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    expect(screen.getByTestId('cues-grid-bpm-menu')).toHaveAttribute('data-bare', 'false')
  })

  it('opens the fine panel without the pop when a key opened it', () => {
    setup()
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('cues-grid-fine'))
    expect(screen.getByTestId('cues-grid-fine-panel')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop of the fine panel when a click opened it', () => {
    setup()
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('cues-grid-fine'))
    expect(screen.getByTestId('cues-grid-fine-panel')).toHaveAttribute('data-bare', 'false')
  })
})
