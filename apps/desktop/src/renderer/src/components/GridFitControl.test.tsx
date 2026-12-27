// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import type { GridAdjustResult } from '../lib/gridAdjust'
import { gridResultView } from '../lib/gridResultView'
import { hoverTooltip } from '../test/tooltip'
import { GridFitControl } from './GridFitControl'

beforeAll(async () => {
  await i18n.changeLanguage('es')
})

afterEach(cleanup)

type At = Parameters<typeof gridResultView>[3]
const AT: At = {
  result: null,
  measuring: false,
  otherAudio: false,
  gate: null,
  noKicks: false,
  off: null,
}
const review = (reason: Extract<GridAdjustResult, { kind: 'review' }>['reason']): Partial<At> => ({
  result: { kind: 'review', reason },
})

// Every state the judgement and the editor can bring today, as the sketch's gallery lists them.
const STATES: [string, Partial<At>, { lit?: boolean; busy?: boolean; disabled?: boolean }][] = [
  ['idle', {}, {}],
  ['off', { off: 18 }, { lit: true }],
  ['offTempo', { off: 'tempo' }, { lit: true }],
  ['measuring', { measuring: true }, { busy: true }],
  ['on', { result: { kind: 'fine' } }, {}],
  ['adjusted', { result: { kind: 'adjusted', draft: {} as never, beforeMs: 12, afterMs: 2 } }, {}],
  ['noBetter', review({ kind: 'noBetter', beforeMs: 20, afterMs: 20 }), {}],
  ['tempo', review({ kind: 'tempo', heardBpm: 138, programBpm: 146.2 }), {}],
  ['cueJump', review({ kind: 'cueJump', ms: 40 }), {}],
  ['split', review({ kind: 'split' }), {}],
  ['unmeasured', { result: { kind: 'unmeasured' } }, {}],
  ['otherAudio', { otherAudio: true }, { disabled: true }],
]

function show(at: Partial<At>, folded: boolean, over: (typeof STATES)[number][2] = {}) {
  const view = gridResultView(i18n.getFixedT('es'), 'es', '201', { ...AT, ...at })
  const onPress = vi.fn()
  const tree = (
    <GridFitControl
      testid="fit"
      view={view}
      folded={folded}
      lit={over.lit ?? false}
      busy={over.busy ?? false}
      disabled={over.disabled ?? false}
      label={view.sentence}
      answered={0}
      onPress={onPress}
    />
  )
  const shown = render(tree)
  return { view, onPress, unmount: shown.unmount, rerender: shown.rerender }
}

describe('GridFitControl', () => {
  // The owner's rule: no control grows, shrinks or pushes the wave when its state changes. The
  // button says what came of Cuadrar inside one box, the same in every state; only colour and
  // content move.
  it.each([
    ['folded', true],
    ['full screen', false],
  ])('keeps the button in one box through every state, %s', (_name, folded) => {
    const boxes = new Set<string>()
    for (const [, at, over] of STATES) {
      const { unmount } = show(at, folded, over)
      boxes.add(screen.getByTestId('fit').className)
      unmount()
    }
    expect(boxes.size).toBe(1)
    const [box] = boxes
    expect(box).toContain(folded ? 'h-6' : 'h-7')
    expect(box).not.toMatch(/w-\[/)
  })

  // The state is told by the icon's tone beside the word and by the tooltip, never by words in
  // the button: the same compact button in every width, so a state never changes what the DJ reads.
  it.each(STATES)(
    'shows %s as the icon’s tone beside the word Cuadrar, named Cuadrar and described by the whole sentence',
    (kind, at, over) => {
      const { view } = show(at, false, over)
      const button = screen.getByTestId('fit')
      expect(button).toHaveAccessibleName('Cuadrar')
      expect(button).toHaveAccessibleDescription(view.sentence)
      const slot = screen.getByTestId('fit-slot')
      expect(button).toContainElement(slot)
      expect(slot).toHaveAttribute('data-kind', kind)
      expect(slot).toHaveAttribute('data-tone', view.tone)
      const label = screen.getByTestId('fit-label')
      expect(label).not.toHaveClass('hidden')
      expect(label.className).not.toContain('min-[')
      expect(screen.queryByTestId('fit-slot-words')).toBeNull()
    },
  )

  // A grid off the beats asks for the press and says by how much in the same button.
  it('asks to align a grid off the beats with the bars beside the word', () => {
    show({ off: 18 }, false, { lit: true })
    expect(screen.getByTestId('fit')).toHaveTextContent(/^Cuadrar$/)
    expect(screen.getByTestId('fit-slot-icon')).toHaveAttribute('data-icon', 'grid')
  })

  // The verdict stays on screen under the pointer that pressed; only a pointer that comes to the
  // button afterwards sees the action again, as a button that has answered still takes a press.
  it('shows the action again to a pointer that comes back after the verdict, not to the one that pressed', () => {
    const control = (answered: number) => {
      const view = gridResultView(i18n.getFixedT('es'), 'es', '201', {
        ...AT,
        result: { kind: 'fine' },
      })
      return (
        <GridFitControl
          testid="fit"
          view={view}
          folded={false}
          lit={false}
          busy={false}
          disabled={false}
          label={view.sentence}
          answered={answered}
          onPress={vi.fn()}
        />
      )
    }
    const shown = render(control(0))
    const button = screen.getByTestId('fit')
    fireEvent.pointerEnter(button)
    shown.rerender(control(1))
    expect(screen.getByTestId('fit-slot')).toHaveAttribute('data-kind', 'on')
    fireEvent.pointerLeave(button)
    fireEvent.pointerEnter(button)
    expect(screen.getByTestId('fit-slot')).toHaveAttribute('data-kind', 'idle')
    expect(screen.getByTestId('fit-slot-icon')).toHaveAttribute('data-icon', 'grid')
    fireEvent.pointerLeave(button)
    expect(screen.getByTestId('fit-slot')).toHaveAttribute('data-kind', 'on')
  })

  // Dimmed says it cannot be used. Measuring it is in use: a second press waits, the word stays
  // at full strength, and the slot says what it is doing.
  it('takes no second press while measuring and is not dimmed for it', () => {
    const { onPress } = show({ measuring: true }, true, { busy: true })
    const button = screen.getByTestId('fit')
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('fit-label')).not.toHaveClass('opacity-40')
    fireEvent.click(button)
    expect(onPress).not.toHaveBeenCalled()
    expect(screen.getByTestId('fit-slot-icon')).toHaveAttribute('data-icon', 'working')
  })

  // The bars breathe as the old working dot did; reduced motion stills them (.auto-working).
  it('moves the measuring icon only through the class reduced motion stills', () => {
    show({ measuring: true }, true, { busy: true })
    expect(screen.getByTestId('fit-slot-icon').querySelector('.auto-working')).toBeInTheDocument()
  })

  // Other audio: the button stays where it is, its word dimmed, and says why.
  it('stays visible but dimmed on other audio, with the icon saying so', () => {
    show({ otherAudio: true }, true, { disabled: true })
    expect(screen.getByTestId('fit')).toBeDisabled()
    expect(screen.getByTestId('fit')).not.toHaveAttribute('aria-busy')
    expect(screen.getByTestId('fit-slot-icon')).toHaveAttribute('data-icon', 'other')
    expect(screen.getByTestId('fit-slot')).toHaveAttribute('data-tone', 'warn')
    expect(screen.getByTestId('fit-label')).toHaveClass('opacity-40')
    expect(screen.getByTestId('fit-slot-icon')).not.toHaveClass('opacity-40')
    expect(screen.getByTestId('fit')).not.toHaveClass(
      '[&:disabled:not([aria-busy=true])]:opacity-40',
    )
  })

  // A disabled button takes no pointer, so a tooltip inside it never shows. Other audio's way
  // out, analysing the file again in the program, is in the sentence: it shows over the button
  // and over the words beside it.
  it.each([
    ['button', 'fit'],
    ['slot', 'fit-slot'],
  ])('shows the whole sentence over the %s, also while the button is off', (_name, over) => {
    const { view } = show({ otherAudio: true }, true, { disabled: true })
    const control = screen.getByTestId('fit-control')
    expect(control).toContainElement(screen.getByTestId(over))
    expect(hoverTooltip(control)).toBe(view.sentence)
  })

  // The slot is not read aloud, so each press of Cuadrar that comes back with a verdict is
  // announced once, whether Surco measured or the fit was already in hand on opening, when no
  // «Midiendo» shows in between. A track opened, the editor opening again on what it said, or a
  // render for anything else announces nothing.
  it('announces the verdict once per press that answers, measured or not, and nothing on opening', () => {
    const control = (at: Partial<At>, answered: number) => {
      const view = gridResultView(i18n.getFixedT('es'), 'es', '201', { ...AT, ...at })
      return (
        <GridFitControl
          testid="fit"
          view={view}
          folded
          lit={false}
          busy={at.measuring ?? false}
          disabled={false}
          label={view.sentence}
          answered={answered}
          onPress={vi.fn()}
        />
      )
    }
    const ON = 'La rejilla ya iba con los golpes. No se ha tocado'
    const shown = render(control({ result: { kind: 'fine' } }, 4))
    const said = screen.getByTestId('fit-announce')
    expect(said).toHaveAttribute('aria-live', 'polite')
    expect(said).toHaveTextContent(/^$/)
    shown.rerender(control({ result: { kind: 'fine' }, off: 3 }, 4))
    expect(said).toHaveTextContent(/^$/)
    shown.rerender(control({ result: { kind: 'fine' } }, 5))
    expect(said).toHaveTextContent(ON)
    const first = said.textContent
    shown.rerender(control({ result: { kind: 'fine' }, off: 3 }, 5))
    expect(said.textContent).toBe(first)
    shown.rerender(control({ result: { kind: 'fine' } }, 6))
    expect(said).toHaveTextContent(ON)
    expect(said.textContent).not.toBe(first)
    shown.rerender(control({ measuring: true }, 6))
    expect(said).toHaveTextContent(/^$/)
    shown.rerender(control({ result: { kind: 'unmeasured' } }, 7))
    expect(said).toHaveTextContent('Sin golpes que medir')
    shown.unmount()
    render(control({ result: { kind: 'fine' } }, 7))
    expect(screen.getByTestId('fit-announce')).toHaveTextContent(/^$/)
  })

  // A press on a lit button measures inside the accent fill: the state's own tone, faint grey,
  // all but vanished on it, so a lit button draws what it says in the fill's own ink.
  it('draws what it says in the fill’s ink while lit, never the state’s tone over the accent', () => {
    show({ measuring: true }, true, { lit: true, busy: true })
    expect(screen.getByTestId('fit')).toHaveAttribute('data-needs-fix', 'true')
    expect(screen.getByTestId('fit-slot-icon')).not.toHaveClass('text-fg-faint')
  })

  // Lit means off the beats. A verdict that the grid is already on them stands against that, so
  // the button does not stay lit beside «Ya cuadra», whatever the reading before the press said.
  it('is not lit beside a verdict that the grid is already on the beats', () => {
    show({ result: { kind: 'fine' } }, true, { lit: true })
    expect(screen.getByTestId('fit')).not.toHaveAttribute('data-needs-fix')
    cleanup()
    show({ off: 18 }, true, { lit: true })
    expect(screen.getByTestId('fit')).toHaveAttribute('data-needs-fix', 'true')
  })

  // The grid it replaced is shown while the DJ points at Cuadrar, by pointer or by a keyboard
  // focus that shows. A click's focus shows none, so it keeps nothing shown once the pointer goes.
  it('tells when the pointer or a keyboard focus is on it, and when it goes', () => {
    const view = gridResultView(i18n.getFixedT('es'), 'es', '201', AT)
    const onPoint = vi.fn<(by: 'hover' | 'focus', on: boolean) => void>()
    render(
      <GridFitControl
        testid="fit"
        view={view}
        folded
        lit={false}
        busy={false}
        disabled={false}
        label={view.sentence}
        answered={0}
        onPress={vi.fn()}
        onPoint={onPoint}
      />,
    )
    const button = screen.getByTestId('fit')
    fireEvent.pointerEnter(button)
    fireEvent.pointerLeave(button)
    button.focus()
    button.blur()
    expect(onPoint.mock.calls).toEqual([
      ['hover', true],
      ['hover', false],
      ['focus', true],
      ['focus', false],
    ])
    onPoint.mockClear()
    vi.spyOn(button, 'matches').mockReturnValue(false)
    button.focus()
    expect(onPoint).toHaveBeenCalledWith('focus', false)
    expect(onPoint).not.toHaveBeenCalledWith('focus', true)
  })

  const pointed = (
    over: { busy?: boolean; disabled?: boolean },
    onPoint: (by: 'hover' | 'focus', on: boolean) => void,
  ) => {
    const view = gridResultView(i18n.getFixedT('es'), 'es', '201', AT)
    return (
      <GridFitControl
        testid="fit"
        view={view}
        folded
        lit={false}
        busy={over.busy ?? false}
        disabled={over.disabled ?? false}
        label={view.sentence}
        answered={0}
        onPress={vi.fn()}
        onPoint={onPoint}
      />
    )
  }
  const under = (states: string[]) =>
    vi
      .spyOn(HTMLButtonElement.prototype, 'matches')
      .mockImplementation((selector) => states.includes(selector))
  // The button's box on screen, and the pointer moved to a spot in the window.
  const BOX = { left: 100, top: 40, width: 80, height: 24 }
  const rectOf = (box: typeof BOX) => ({
    ...box,
    x: box.left,
    y: box.top,
    right: box.left + box.width,
    bottom: box.top + box.height,
    toJSON: () => ({}),
  })
  const boxed = (box = BOX) =>
    vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockReturnValue(rectOf(box))
  // jsdom has no PointerEvent: a mouse event of the pointer's type carries where it is.
  const moveTo = (clientX: number, clientY: number) =>
    act(() => {
      document.body.dispatchEvent(
        new MouseEvent('pointermove', { clientX, clientY, bubbles: true }),
      )
    })
  const outOfWindow = () =>
    act(() => {
      document.body.dispatchEvent(
        new MouseEvent('pointerout', { relatedTarget: null, bubbles: true }),
      )
    })
  afterEach(() => {
    outOfWindow()
    vi.restoreAllMocks()
  })

  // Cuadrar's own save mounts the editor anew under the pointer that pressed. The button that
  // comes in under a still pointer hears no pointerenter, and Chromium reads :hover false on it
  // until the pointer moves: the grid it replaced went after the moment while the DJ still
  // pointed at it. Where the pointer last moved tells, busy or not.
  it('says on coming in that the pointer is on it where the pointer last moved inside its box', () => {
    boxed()
    moveTo(120, 50)
    for (const over of [{}, { busy: true }]) {
      const onPoint = vi.fn<(by: 'hover' | 'focus', on: boolean) => void>()
      render(pointed(over, onPoint)).unmount()
      expect(onPoint.mock.calls).toEqual([
        ['hover', true],
        ['hover', false],
      ])
    }
    moveTo(20, 50)
    const onPoint = vi.fn<(by: 'hover' | 'focus', on: boolean) => void>()
    render(pointed({}, onPoint))
    expect(onPoint).not.toHaveBeenCalled()
  })

  // Laid out where it stays only once painted, as a header that settles, it is read again then.
  it('reads again once painted whether the pointer is on it', () => {
    boxed().mockReturnValueOnce(rectOf({ ...BOX, left: 300 }))
    moveTo(120, 50)
    const onPoint = vi.fn<(by: 'hover' | 'focus', on: boolean) => void>()
    render(pointed({}, onPoint))
    expect(onPoint.mock.calls).toEqual([['hover', true]])
  })

  // Never left pointed at: the pointer moving off it, out of the window, or the button going,
  // each says it is over, whether or not the button heard the pointer leave.
  it('says the pointing is over once the pointer moves off it or out of the window, or it goes', () => {
    boxed()
    for (const away of [() => moveTo(20, 50), outOfWindow]) {
      moveTo(120, 50)
      const onPoint = vi.fn<(by: 'hover' | 'focus', on: boolean) => void>()
      const view = render(pointed({}, onPoint))
      moveTo(130, 52)
      away()
      expect(onPoint.mock.calls).toEqual([
        ['hover', true],
        ['hover', false],
      ])
      onPoint.mockClear()
      view.unmount()
      expect(onPoint).not.toHaveBeenCalled()
    }
  })

  it('says on coming in whether a keyboard focus is already on it, and that it is over when it goes', () => {
    const matches = under([':focus-visible'])
    const onPoint = vi.fn<(by: 'hover' | 'focus', on: boolean) => void>()
    const view = render(pointed({}, onPoint))
    matches.mockRestore()
    expect(onPoint.mock.calls).toEqual([['focus', true]])
    onPoint.mockClear()
    view.unmount()
    expect(onPoint.mock.calls).toEqual([['focus', false]])
  })

  it('says nothing on coming in or going where nothing pointed at it', () => {
    const matches = under([])
    const onPoint = vi.fn<(by: 'hover' | 'focus', on: boolean) => void>()
    render(pointed({}, onPoint)).unmount()
    matches.mockRestore()
    expect(onPoint).not.toHaveBeenCalled()
  })

  // A focused button that turns disabled hears no blur in Chromium: a Cuadrar pressed from the
  // keyboard that turns busy kept its focus told for good, and the grid it replaced with it.
  // Back on, it reads the focus again. The pointer on it is still on it, busy or not.
  it('says the keyboard focus is over while busy or off, and reads it again once it takes a press', () => {
    const onPoint = vi.fn<(by: 'hover' | 'focus', on: boolean) => void>()
    const view = render(pointed({}, onPoint))
    const button = screen.getByTestId('fit')
    fireEvent.pointerEnter(button)
    button.focus()
    onPoint.mockClear()
    view.rerender(pointed({ busy: true }, onPoint))
    expect(onPoint.mock.calls).toEqual([['focus', false]])
    onPoint.mockClear()
    const matches = under([':focus-visible'])
    view.rerender(pointed({}, onPoint))
    matches.mockRestore()
    expect(onPoint.mock.calls).toEqual([['focus', true]])
    onPoint.mockClear()
    view.rerender(pointed({ disabled: true }, onPoint))
    expect(onPoint.mock.calls).toEqual([['focus', false]])
  })
})
