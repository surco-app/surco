// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SegmentedControl } from './SegmentedControl'

afterEach(cleanup)

function renderControl(value = 'b'): { onChange: ReturnType<typeof vi.fn> } {
  const onChange = vi.fn()
  render(
    <SegmentedControl
      options={['a', 'b', 'c'] as const}
      value={value}
      onChange={onChange}
      testidPrefix="seg"
      labelFor={(id) => id.toUpperCase()}
    />,
  )
  return { onChange }
}

describe('SegmentedControl grouping', () => {
  // Three pressed/unpressed buttons in a row gave VoiceOver no hint they were one choice;
  // a named group says what is being chosen before the options ("Theme, group, Dark").
  it('groups its options under the given name', () => {
    render(
      <SegmentedControl
        options={['a', 'b'] as const}
        value="a"
        onChange={vi.fn()}
        testidPrefix="seg"
        labelFor={(id) => id}
        label="Theme"
      />,
    )
    expect(screen.getByRole('group', { name: 'Theme' })).toContainElement(
      screen.getByTestId('seg-b'),
    )
  })
})

describe('SegmentedControl track', () => {
  // Flat like djay: the row is told apart by its raised active segment alone, so the
  // track paints no box of its own (no filled field, no border) that would add nothing.
  it('paints no box around the row', () => {
    renderControl()
    const group = screen.getByRole('group')
    expect(group.className).not.toMatch(/\bborder\b/)
    expect(group.className).not.toContain('bg-[var(--color-field)]')
  })

  // A dense row sits in a 32 px toolbar beside other controls (the cue editor's Bar and
  // Beat). Pinned to the top there, the raised segment touched the bar's upper edge and
  // left a gap below, so its labels read higher than the jump picker next to it.
  it('centres a dense row on the toolbar line instead of pinning it to the top', () => {
    render(
      <SegmentedControl
        options={['a', 'b'] as const}
        value="a"
        onChange={vi.fn()}
        testidPrefix="seg"
        labelFor={(id) => id}
        dense
      />,
    )
    const group = screen.getByRole('group')
    expect(group.className).toMatch(/\bself-center\b/)
    expect(group.className).not.toMatch(/\bself-start\b/)
  })

  // Settings stack their rows in a flex column, whose default stretch would pull the
  // row out to the panel's full width.
  it('keeps a settings row at its own width in a column', () => {
    renderControl()
    expect(screen.getByRole('group').className).toMatch(/\bself-start\b/)
  })
})

describe('SegmentedControl alignment', () => {
  // With no box there is nothing to pad: the first segment's edge lines up with the
  // heading above it. The raised copy and the width sizer mirror the row, so all three
  // must drop the padding together or the highlight would drift off its segment.
  it('adds no outer padding to the row, its highlight copy or its sizer', () => {
    renderControl()
    for (const el of [
      screen.getByRole('group'),
      screen.getByTestId('seg-highlight'),
      screen.getByTestId('seg-measure'),
    ]) {
      expect(el.className).not.toMatch(/(^|\s)p-\[3px\]/)
    }
  })
})

describe('SegmentedControl sliding highlight', () => {
  // The raised segment is a separate overlay clipped to the active option, so it can
  // TRAVEL between segments instead of teleporting — the visual claim that the row is
  // one setting moving between values. It duplicates every label, so it must be
  // invisible to assistive tech or each option would be announced twice.
  it('renders the highlight overlay hidden from assistive tech', () => {
    renderControl()
    const overlay = screen.getByTestId('seg-highlight')
    expect(overlay).toHaveAttribute('aria-hidden', 'true')
    expect(overlay).toHaveTextContent('ABC')
  })

  // The overlay is painted state, not a control: if it captured the pointer, clicks on
  // "the active segment's pixels" would hit the copy instead of the real button.
  it('keeps the overlay transparent to the pointer', () => {
    renderControl()
    expect(screen.getByTestId('seg-highlight').style.pointerEvents).toBe('none')
  })

  // Reported: a control that mounts before it has real geometry (a hidden step, a
  // modal mid-entrance) measured zeros, which as a clip means "everything raised" —
  // the highlight covered the whole track, then slid to the active segment when the
  // real measurement landed. Until one lands, no highlight and no transition: the
  // slide is for changing VALUE, never for arriving on screen.
  it('hides the highlight and disables its slide while unmeasured', () => {
    renderControl()
    const overlay = screen.getByTestId('seg-highlight')
    expect(overlay.style.visibility).toBe('hidden')
    expect(overlay).toHaveAttribute('data-settled', 'false')
  })

  // Two regressions in one measurement. Rects alone: the settings modal pops in at
  // scale(0.98), viewport rects shrink with it while clip-path applies in unscaled
  // local space, and the ~2% skew stuck for good (ResizeObserver ignores transforms)
  // — a sliver of the neighbouring copy stayed visible. Integer offsetLeft/offsetWidth
  // alone: real layout is fractional, and the rounding cut the raised segment's right
  // ring flat. So: fractional rect deltas, rescaled into local space by the layout
  // width — exact under any uniform ancestor scale.
  it('rescales fractional rect measurements into unscaled local space', () => {
    const original = Element.prototype.getBoundingClientRect
    // The overlay laid out 300px wide but currently painted at scale 0.98 from x=1000;
    // button "c" spans [201, 297] in local space.
    const scaled = (localLeft: number, localRight: number): DOMRect =>
      ({
        left: 1000 + localLeft * 0.98,
        right: 1000 + localRight * 0.98,
        width: (localRight - localLeft) * 0.98,
        top: 0,
        bottom: 31.36,
        height: 31.36,
        x: 1000 + localLeft * 0.98,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect
    Element.prototype.getBoundingClientRect = function () {
      const id = (this as Element).getAttribute?.('data-testid') ?? ''
      if (id === 'seg-highlight') return scaled(0, 300)
      if (id === 'seg-a') return scaled(3, 99)
      if (id === 'seg-b') return scaled(101, 199)
      if (id === 'seg-c') return scaled(201, 297)
      return scaled(0, 0)
    }
    try {
      const onChange = vi.fn()
      const control = (value: string): React.JSX.Element => (
        <SegmentedControl
          options={['a', 'b', 'c'] as const}
          value={value}
          onChange={onChange}
          testidPrefix="seg"
          labelFor={(id) => id.toUpperCase()}
        />
      )
      const { rerender } = render(control('b'))
      const overlayEl = screen.getByTestId('seg-highlight')
      // The true layout width comes from computed style: fractional, unaffected by
      // transforms. offsetWidth would round 300 → fine here, but 527.65 → 528 in the
      // real app, and that lie skewed the factor and shaved the ring (see below).
      const realGCS = window.getComputedStyle.bind(window)
      const spy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el, pseudo) =>
          el === overlayEl ? ({ width: '300px' } as CSSStyleDeclaration) : realGCS(el, pseudo),
        )
      try {
        rerender(control('c'))
        const m = overlayEl.style.clipPath.match(/inset\(0px ([\d.]+)px 0px ([\d.]+)px round/)
        expect(m).not.toBeNull()
        expect(Number(m?.[1])).toBeCloseTo(3, 1)
        expect(Number(m?.[2])).toBeCloseTo(201, 1)
        expect(overlayEl.style.visibility).not.toBe('hidden')
      } finally {
        spy.mockRestore()
      }
    } finally {
      Element.prototype.getBoundingClientRect = original
    }
  })

  // Reported as "still minimally cut": with NO transform in play, the factor must be
  // exactly 1 or the boundary creeps into the raised segment and shaves its ring's
  // antialiasing. offsetWidth rounds the true layout width (527.65 → 528) and that
  // 0.07% lie moved the right edge ~0.2px inward. The fractional computed-style width
  // keeps the clip byte-identical to the rect deltas.
  it('clips exactly on the button bounds when nothing is transformed', () => {
    const original = Element.prototype.getBoundingClientRect
    const rect = (left: number, right: number): DOMRect =>
      ({
        left,
        right,
        width: right - left,
        top: 0,
        bottom: 32,
        height: 32,
        x: left,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect
    Element.prototype.getBoundingClientRect = function () {
      const id = (this as Element).getAttribute?.('data-testid') ?? ''
      if (id === 'seg-highlight') return rect(484, 1011.6484375)
      if (id === 'seg-b') return rect(649.3984375, 732.265625)
      return rect(0, 0.0001)
    }
    const onChange = vi.fn()
    const control = (value: string): React.JSX.Element => (
      <SegmentedControl
        options={['a', 'b', 'c'] as const}
        value={value}
        onChange={onChange}
        testidPrefix="seg"
        labelFor={(id) => id.toUpperCase()}
      />
    )
    const { rerender } = render(control('a'))
    const overlayEl = screen.getByTestId('seg-highlight')
    const realGCS = window.getComputedStyle.bind(window)
    const spy = vi
      .spyOn(window, 'getComputedStyle')
      .mockImplementation((el, pseudo) =>
        el === overlayEl
          ? ({ width: '527.6484375px' } as CSSStyleDeclaration)
          : realGCS(el, pseudo),
      )
    try {
      rerender(control('b'))
      const m = overlayEl.style.clipPath.match(/inset\(0px ([\d.]+)px 0px ([\d.]+)px round/)
      expect(m).not.toBeNull()
      expect(Number(m?.[1])).toBeCloseTo(1011.6484375 - 732.265625, 6)
      expect(Number(m?.[2])).toBeCloseTo(649.3984375 - 484, 6)
    } finally {
      spy.mockRestore()
      Element.prototype.getBoundingClientRect = original
    }
  })

  // In a narrow panel the four loudness presets ran past the panel edge ("Personalizado" cut
  // off). The row now wraps instead, so the raised copy must clip to the active segment's
  // row as well as its column, or it would paint every row's segment in that column.
  it('wraps onto another row when the options do not fit, and clips the highlight to the active row', () => {
    const original = Element.prototype.getBoundingClientRect
    const rect = (left: number, right: number, top: number, bottom: number): DOMRect =>
      ({
        left,
        right,
        top,
        bottom,
        width: right - left,
        height: bottom - top,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect
    Element.prototype.getBoundingClientRect = function () {
      const id = (this as Element).getAttribute?.('data-testid') ?? ''
      if (id === 'seg-highlight') return rect(0, 300, 0, 70)
      if (id === 'seg-c') return rect(3, 120, 37, 67)
      return rect(0, 0.0001, 0, 0.0001)
    }
    const realGCS = window.getComputedStyle.bind(window)
    const spy = vi
      .spyOn(window, 'getComputedStyle')
      .mockImplementation((el, pseudo) =>
        (el as Element).getAttribute?.('data-testid') === 'seg-highlight'
          ? ({ width: '300px', height: '70px' } as CSSStyleDeclaration)
          : realGCS(el, pseudo),
      )
    try {
      renderControl('c')
      expect(screen.getByRole('group')).toHaveAttribute('data-wrap', 'true')
      expect(screen.getByTestId('seg-highlight')).toHaveAttribute('data-wrap', 'true')
      expect(screen.getByTestId('seg-highlight').style.clipPath).toBe(
        'inset(37px 180px 3px 3px round 6px)',
      )
    } finally {
      spy.mockRestore()
      Element.prototype.getBoundingClientRect = original
    }
  })

  // aria-pressed stays on the real buttons — the overlay never becomes the source of
  // truth for which option is active.
  it('still toggles through the real buttons', () => {
    const { onChange } = renderControl()
    fireEvent.click(screen.getByTestId('seg-c'))
    expect(onChange).toHaveBeenCalledWith('c')
    expect(screen.getByTestId('seg-b')).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('SegmentedControl in a narrow panel', () => {
  // A row that does not fit used to wrap and leave its last option alone on a second line
  // ("Benutzerdefiniert" under three presets). It lays out as an even grid of two rows
  // instead, and goes back to one row as soon as the panel is wide enough.
  function withWidths(natural: number, available: number, each: number[] = []) {
    const offset = vi
      .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        if (this.dataset.testid === 'seg-measure') return natural
        const row = this.parentElement
        return row?.dataset.testid === 'seg-measure'
          ? (each[[...row.children].indexOf(this)] ?? 0)
          : 0
      })
    const client = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.querySelector('[data-testid="seg-measure"]') ? available : 0
      })
    return () => {
      offset.mockRestore()
      client.mockRestore()
    }
  }
  const four = () =>
    render(
      <div>
        <SegmentedControl
          options={['a', 'b', 'c', 'd'] as const}
          value="a"
          onChange={vi.fn()}
          testidPrefix="seg"
          labelFor={(id) => id}
          label="Preset"
        />
      </div>,
    )

  it('sets its options as an even grid of two rows when one row would not fit', () => {
    const restore = withWidths(445, 353)
    four()
    const group = screen.getByRole('group', { name: 'Preset' })
    expect(group).toHaveAttribute('data-layout', 'grid')
    expect(group.style.gridTemplateColumns).toBe('repeat(2, minmax(0, 1fr))')
    restore()
  })

  // Narrowing the window turned the row into a grid as wide and as tall as the wrapped row it
  // replaced, so nothing measured the raised segment again and it stayed where the option had
  // been, beside its own label.
  it('moves the raised segment with its option when the row becomes a grid of the same size', () => {
    const watchers: { target: Element; run: () => void }[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        run: () => void
        constructor(run: () => void) {
          this.run = run
        }
        observe(target: Element) {
          watchers.push({ target, run: this.run })
        }
        disconnect() {}
      },
    )
    const style = window.getComputedStyle.bind(window)
    const computed = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const of = style(el, pseudo)
      return (el as HTMLElement).dataset?.testid === 'seg-highlight'
        ? ({ ...of, width: '400px' } as CSSStyleDeclaration)
        : of
    })
    const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.getAttribute('data-testid') === 'seg-highlight') return new DOMRect(0, 0, 400, 66)
      const inGrid = this.parentElement?.getAttribute('data-layout') === 'grid'
      return new DOMRect(0, 0, inGrid ? 199 : 50, 32)
    })
    let restore = withWidths(300, 353)
    four()
    const highlight = screen.getByTestId('seg-highlight')
    expect(highlight.style.clipPath).toContain('350px')
    restore()
    restore = withWidths(445, 353)
    const room = screen.getByRole('group', { name: 'Preset' }).parentElement
    act(() => {
      for (const w of watchers) if (w.target === room) w.run()
    })
    expect(screen.getByRole('group', { name: 'Preset' })).toHaveAttribute('data-layout', 'grid')
    expect(highlight.style.clipPath).toContain('201px')
    restore()
    box.mockRestore()
    computed.mockRestore()
    vi.unstubAllGlobals()
  })

  // The volume options of the editor, in the widths San Francisco gives their labels.
  it.each<[string, number[], Record<number, [columns: number, tight: boolean]>]>([
    [
      'ca',
      [19, 39, 94, 51, 84],
      { 197: [2, true], 260: [2, false], 320: [2, false], 395: [3, false], 438: [3, false] },
    ],
    [
      'de',
      [25, 51, 94, 51, 79],
      { 197: [2, true], 260: [2, false], 320: [2, false], 395: [3, false], 438: [3, false] },
    ],
    [
      'en',
      [21, 51, 94, 51, 50],
      { 197: [2, true], 260: [2, false], 320: [2, false], 395: [3, false], 438: [1, false] },
    ],
    [
      'es',
      [19, 47, 94, 51, 91],
      { 197: [2, true], 260: [2, false], 320: [2, false], 395: [3, false], 438: [3, false] },
    ],
    [
      'fr',
      [64, 39, 94, 51, 83],
      { 197: [2, true], 260: [2, false], 320: [2, false], 395: [3, false], 438: [3, false] },
    ],
    [
      'it',
      [19, 55, 94, 51, 95],
      { 197: [2, true], 260: [2, false], 320: [2, false], 395: [3, false], 438: [3, false] },
    ],
    [
      'ja',
      [27, 59, 121, 62, 54],
      { 197: [2, true], 260: [2, true], 320: [2, false], 395: [2, false], 438: [3, false] },
    ],
    [
      'pt-BR',
      [65, 47, 94, 51, 91],
      { 197: [2, true], 260: [2, false], 320: [2, false], 395: [3, false], 438: [3, false] },
    ],
  ])(
    'gives the %s volume options only the columns their longest label fits in',
    (_, labels, at) => {
      const natural = labels.reduce((sum, w) => sum + w + 32, 0) + 2 * (labels.length - 1)
      const options = labels.map((_, i) => `o${i}`)
      for (const [room, [columns, tight]] of Object.entries(at)) {
        const restore = withWidths(
          natural,
          Number(room),
          labels.map((w) => w + 32),
        )
        render(
          <div>
            <SegmentedControl
              options={options}
              value="o0"
              onChange={vi.fn()}
              testidPrefix="seg"
              labelFor={(id) => id}
              label="Volume"
            />
          </div>,
        )
        const group = screen.getByRole('group', { name: 'Volume' })
        expect(group.style.gridTemplateColumns, room).toBe(
          columns === 1 ? '' : `repeat(${columns}, minmax(0, 1fr))`,
        )
        expect(screen.getByTestId('seg-o0').classList.contains('text-xs'), room).toBe(tight)
        restore()
        cleanup()
      }
    },
  )

  // The same options in the editor, where one row reads as one choice: before breaking in two
  // they give up their padding, and then a step of type.
  it.each<[string, number[], Record<number, 'row' | 'text-sm' | 'text-xs' | 'grid'>]>([
    ['en', [21, 51, 94, 51, 50], { 438: 'row', 395: 'text-sm', 320: 'text-xs', 260: 'grid' }],
    ['de', [25, 51, 94, 51, 79], { 468: 'row', 395: 'text-sm', 320: 'grid' }],
    ['fr', [64, 39, 94, 51, 83], { 432: 'text-sm', 395: 'text-xs', 320: 'grid' }],
    ['pt-BR', [65, 47, 94, 51, 91], { 438: 'text-sm', 432: 'text-xs', 395: 'text-xs' }],
  ])('keeps the %s volume options in one row when asked to stay snug', (_, labels, at) => {
    const natural = labels.reduce((sum, w) => sum + w + 32, 0) + 2 * (labels.length - 1)
    for (const [room, want] of Object.entries(at)) {
      const restore = withWidths(
        natural,
        Number(room),
        labels.map((w) => w + 32),
      )
      render(
        <div>
          <SegmentedControl
            options={labels.map((_, i) => `o${i}`)}
            value="o0"
            onChange={vi.fn()}
            testidPrefix="seg"
            labelFor={(id) => id}
            label="Volume"
            snug
          />
        </div>,
      )
      const layout = screen.getByRole('group', { name: 'Volume' }).getAttribute('data-layout')
      expect(layout, room).toBe(want.startsWith('text') ? 'snug' : want)
      if (want.startsWith('text')) expect(screen.getByTestId('seg-o0'), room).toHaveClass(want)
      restore()
      cleanup()
    }
  })

  it('keeps one row while it fits', () => {
    const restore = withWidths(300, 353)
    four()
    expect(screen.getByRole('group', { name: 'Preset' })).toHaveAttribute('data-layout', 'row')
    restore()
  })
  // With no border the row is exactly as wide as its natural width; a spare 2 px
  // margin (the old border) would tip a row sized to its content into two rows.
  it('keeps one row when the panel is exactly as wide as the row', () => {
    const restore = withWidths(300, 300)
    four()
    expect(screen.getByRole('group', { name: 'Preset' })).toHaveAttribute('data-layout', 'row')
    restore()
  })
  // A short row left a dead strip to its right in a wide panel (the language row in
  // Settings). Asked to fill, it stretches its segments across the panel, and still
  // falls back to two rows when even the natural widths don't fit.
  const fourFilling = () =>
    render(
      <div>
        <SegmentedControl
          options={['a', 'b', 'c', 'd'] as const}
          value="a"
          onChange={vi.fn()}
          testidPrefix="seg"
          labelFor={(id) => id}
          label="Preset"
          fill
        />
      </div>,
    )

  it('stretches across the panel when asked to fill and it fits', () => {
    const restore = withWidths(300, 353)
    fourFilling()
    expect(screen.getByRole('group', { name: 'Preset' })).toHaveAttribute('data-layout', 'fill')
    restore()
  })

  it('still sets two rows when asked to fill but one row would not fit', () => {
    const restore = withWidths(445, 353)
    fourFilling()
    expect(screen.getByRole('group', { name: 'Preset' })).toHaveAttribute('data-layout', 'grid')
    restore()
  })
})

// When a neighbour takes two lines every segment grows to its height, and the raised copy wrote
// its label at the top while the button keeps it in the middle.
describe('SegmentedControl raised label', () => {
  it('centres its label in the segment as the button does', () => {
    renderControl()
    for (const copy of screen.getByTestId('seg-highlight').children)
      expect(copy).toHaveClass('flex', 'items-center', 'justify-center')
  })
})

describe('SegmentedControl with an option off', () => {
  // The cue editor keeps Bar in view but off while the grid is Surco's own: hiding it would
  // hide that a bar exists at all, and picking it would place marks on bars nobody counted.
  it('keeps the option in the row, marked off, and ignores a click on it', () => {
    const onChange = vi.fn()
    render(
      <SegmentedControl
        options={['a', 'b'] as const}
        value="b"
        onChange={onChange}
        testidPrefix="seg"
        labelFor={(id) => id}
        disabled={(id) => id === 'a'}
      />,
    )
    expect(screen.getByTestId('seg-a')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('seg-b')).not.toHaveAttribute('aria-disabled')
    fireEvent.click(screen.getByTestId('seg-a'))
    expect(onChange).not.toHaveBeenCalled()
  })

  // Tab landing on an option that does nothing left the keyboard stuck there.
  it('leaves the option that is off out of the Tab order', () => {
    render(
      <SegmentedControl
        options={['a', 'b'] as const}
        value="b"
        onChange={vi.fn()}
        testidPrefix="seg"
        labelFor={(id) => id}
        disabled={(id) => id === 'a'}
      />,
    )
    expect(screen.getByTestId('seg-a')).toHaveAttribute('tabindex', '-1')
    expect(screen.getByTestId('seg-b')).not.toHaveAttribute('tabindex')
  })
})
