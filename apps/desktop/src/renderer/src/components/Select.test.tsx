// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Clock } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { ModalShell } from './ModalShell'
import { Select, type SelectOption } from './Select'

afterEach(cleanup)

const options = [
  { value: 'import', label: 'Default' },
  { value: 'name', label: 'Name' },
  { value: 'artist', label: 'Artist' },
]

function renderSelect(value = 'import') {
  const onChange = vi.fn()
  render(<Select value={value} options={options} onChange={onChange} label="Sort" testid="sort" />)
  return onChange
}

describe('Select', () => {
  // The whole reason this exists: the native <select> pops the OS menu, which
  // ignores the app's palette and clashes with the dark UI.
  it('shows the current option on the trigger and no native select', () => {
    renderSelect('name')
    expect(screen.getByTestId('sort')).toHaveTextContent('Name')
    expect(document.querySelector('select')).toBeNull()
  })

  // The aria-label replaced the visible text, so VoiceOver said "Sort, pop-up button" and
  // never which order was active; a sighted user reads both, a blind one needs both too.
  it('names the trigger with its label and the current value', () => {
    renderSelect('name')
    expect(screen.getByTestId('sort')).toHaveAccessibleName('Sort: Name')
  })

  // Tab out of an open menu used to leave the listbox floating with the focus elsewhere,
  // detached from anything the keyboard user is doing.
  it('closes the menu when the focus leaves it with Tab', () => {
    renderSelect('name')
    fireEvent.click(screen.getByTestId('sort'))
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    fireEvent.blur(screen.getByTestId('sort-option-name'), { relatedTarget: outside })
    expect(screen.queryByTestId('sort-listbox')).toBeNull()
    outside.remove()
  })

  // The options are buttons, so Tab walked from one option to the next and kept the menu
  // open until it ran off the last one; a portaled menu then went on from the end of the
  // page. Tab means the next control: the menu closes and the move goes on from the
  // trigger, both ways, inline or portaled.
  it.each([
    { name: 'Tab', shiftKey: false, portal: false },
    { name: 'Shift+Tab', shiftKey: true, portal: false },
    { name: 'Tab', shiftKey: false, portal: true },
    { name: 'Shift+Tab', shiftKey: true, portal: true },
  ])(
    'closes on $name and lets it carry on from the trigger (portaled: $portal)',
    ({ shiftKey, portal }) => {
      render(
        <Select
          value="import"
          options={options}
          onChange={vi.fn()}
          label="Sort"
          testid="sort"
          portal={portal}
        />,
      )
      fireEvent.click(screen.getByTestId('sort'))
      const carriedOn = fireEvent.keyDown(screen.getByTestId('sort-option-import'), {
        key: 'Tab',
        shiftKey,
      })
      expect(carriedOn).toBe(true)
      expect(screen.queryByTestId('sort-listbox')).toBeNull()
      expect(screen.getByTestId('sort')).toHaveFocus()
    },
  )

  it('opens a listbox on click and marks the current option as selected', () => {
    renderSelect('name')
    fireEvent.click(screen.getByTestId('sort'))
    expect(screen.getByTestId('sort-listbox')).toBeInTheDocument()
    expect(screen.getByTestId('sort-option-name')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('sort-option-import')).toHaveAttribute('aria-selected', 'false')
  })

  it('marks its listbox as a dropdown menu so keyboard focus fills the row like a native menu', () => {
    renderSelect('name')
    fireEvent.click(screen.getByTestId('sort'))
    expect(screen.getByTestId('sort-listbox')).toHaveAttribute('data-menu')
  })

  // Options can carry a leading glyph so the sort menu reads at a glance, like the
  // quality filter's buckets — an option without one stays text-only.
  it('renders an option icon when the option carries one', () => {
    const onChange = vi.fn()
    render(
      <Select
        value="time"
        options={[
          { value: 'time', label: 'Time', icon: Clock },
          { value: 'name', label: 'Name' },
        ]}
        onChange={onChange}
        label="Sort"
        testid="sort"
      />,
    )
    fireEvent.click(screen.getByTestId('sort'))
    // The icon's svg sits alongside the selection-tick svg, so the iconed option carries
    // two graphics where the plain one carries only the tick.
    const iconed = screen.getByTestId('sort-option-time')
    expect(iconed.querySelectorAll('svg')).toHaveLength(2)
    expect(screen.getByTestId('sort-option-name').querySelectorAll('svg')).toHaveLength(1)
    // Layout mirrors the quality filter's buckets: the mode icon leads, the selection tick
    // trails on the right — so the option's first and last children are both graphics.
    expect(iconed.firstElementChild?.tagName.toLowerCase()).toBe('svg')
    expect(iconed.lastElementChild?.tagName.toLowerCase()).toBe('svg')
  })

  // A bare ";" in a menu says little; the separator menu shows what each choice writes.
  it('shows an option hint beside its label', () => {
    render(
      <Select
        value="semicolon"
        options={[
          { value: 'comma', label: ',', hint: 'Pop, House' },
          { value: 'semicolon', label: ';', hint: 'Pop; House' },
        ]}
        onChange={vi.fn()}
        label="Genre separator"
        testid="sep"
      />,
    )
    fireEvent.click(screen.getByTestId('sep'))
    expect(screen.getByTestId('sep-option-comma')).toHaveTextContent('Pop, House')
    expect(screen.getByTestId('sep')).toHaveTextContent(';')
    expect(screen.getByTestId('sep')).not.toHaveTextContent('Pop; House')
  })

  // A menu inside a narrow list row can show a shorter trigger than its option label,
  // while a screen reader still hears the full one.
  it('shows the short trigger label when the chosen option has one', () => {
    render(
      <Select
        value="custom"
        options={[
          { value: 'comma', label: ',' },
          { value: 'custom', label: 'Other', short: '' },
        ]}
        onChange={vi.fn()}
        label="Genre separator"
        testid="sep"
      />,
    )
    expect(screen.getByTestId('sep')).not.toHaveTextContent('Other')
    expect(screen.getByTestId('sep')).toHaveAccessibleName('Genre separator: Other')
  })

  // A terse menu (a separator's ",", ";", "/") needs its question on it: the heading says
  // what is being picked without a tooltip floating beside the open menu.
  it('heads the open menu with its label when asked to', () => {
    render(
      <Select
        value="comma"
        options={[{ value: 'comma', label: ',' }]}
        onChange={vi.fn()}
        label="Genre separator"
        testid="sep"
        heading
      />,
    )
    fireEvent.click(screen.getByTestId('sep'))
    expect(screen.getByTestId('sep-listbox')).toHaveTextContent('Genre separator')
  })

  it('reports the picked value and closes', () => {
    const onChange = renderSelect()
    fireEvent.click(screen.getByTestId('sort'))
    fireEvent.click(screen.getByTestId('sort-option-artist'))
    expect(onChange).toHaveBeenCalledWith('artist')
    expect(screen.queryByTestId('sort-listbox')).toBeNull()
  })

  // The open dropdown owns its keys. Any that leak to the window-level shortcut
  // handler move the track selection (or toggle the player) behind the popover —
  // and a selection change remounts the editor under the user.
  it('keeps its keys from reaching window-level shortcut handlers', () => {
    renderSelect('name')
    const seen = vi.fn()
    window.addEventListener('keydown', seen)
    fireEvent.click(screen.getByTestId('sort'))
    const listbox = screen.getByTestId('sort-listbox')
    fireEvent.keyDown(listbox, { key: 'ArrowDown' })
    fireEvent.keyDown(listbox, { key: 'Enter' })
    fireEvent.keyDown(listbox, { key: ' ' })
    fireEvent.keyDown(listbox, { key: 'Escape' })
    expect(seen).not.toHaveBeenCalled()
    window.removeEventListener('keydown', seen)
  })

  // Opening on the current option keeps the keyboard flow of a native select:
  // arrows continue from what is chosen, not from the top of the list.
  it('moves focus to the selected option on open and walks the list with arrows', () => {
    renderSelect('name')
    fireEvent.click(screen.getByTestId('sort'))
    expect(screen.getByTestId('sort-option-name')).toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('sort-listbox'), { key: 'ArrowDown' })
    expect(screen.getByTestId('sort-option-artist')).toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('sort-listbox'), { key: 'ArrowUp' })
    expect(screen.getByTestId('sort-option-name')).toHaveFocus()
  })

  it('closes on Escape without picking, returning focus to the trigger', () => {
    const onChange = renderSelect()
    fireEvent.click(screen.getByTestId('sort'))
    fireEvent.keyDown(screen.getByTestId('sort-listbox'), { key: 'Escape' })
    expect(screen.queryByTestId('sort-listbox')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByTestId('sort')).toHaveFocus()
  })

  it('closes on a click outside without picking', () => {
    const onChange = renderSelect()
    fireEvent.click(screen.getByTestId('sort'))
    fireEvent.click(screen.getByTestId('sort-backdrop'))
    expect(screen.queryByTestId('sort-listbox')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })
})

// The full-width menu is fixed-positioned, so a trigger near the bottom of the window
// dropped its menu past the viewport edge: unreachable, because scrolling the page does
// not move a fixed element. The last row of the album-match picker is exactly that case,
// and it left that row's picker unusable.
describe('Select full-width menu placement', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({
    value: String(i),
    label: `Track ${i + 1}`,
  }))

  function openAt(bottom: number, viewport = 800): HTMLElement {
    window.innerHeight = viewport
    render(
      <Select value="0" options={many} onChange={vi.fn()} label="Track" testid="pick" fullWidth />,
    )
    const trigger = screen.getByTestId('pick')
    trigger.getBoundingClientRect = () =>
      ({ top: bottom - 32, bottom, left: 20, width: 200, height: 32 }) as DOMRect
    fireEvent.click(trigger)
    return screen.getByTestId('pick-listbox')
  }

  // Anchored by its bottom edge just above the trigger's top (760), which on an 800-tall
  // window is 800 - 760 + gap up from the floor: the menu grows upward, into the room.
  it('flips the menu above a trigger sitting at the bottom of the window', () => {
    const style = openAt(792).style
    expect(style.top).toBe('')
    expect(Number.parseFloat(style.bottom)).toBe(800 - 760 + 4)
  })

  it('shifts the menu left when its measured width would cross the right edge of the window', () => {
    const widthOf = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
    const innerWidth = window.innerWidth
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get: () => 240,
    })
    window.innerWidth = 400
    try {
      render(
        <Select
          value="0"
          options={many}
          onChange={vi.fn()}
          label="Track"
          testid="pick"
          fullWidth
        />,
      )
      const trigger = screen.getByTestId('pick')
      trigger.getBoundingClientRect = () =>
        ({ top: 100, bottom: 132, left: 350, right: 390, width: 40, height: 32 }) as DOMRect
      fireEvent.click(trigger)
      expect(screen.getByTestId('pick-listbox').style.left).toBe('152px')
    } finally {
      window.innerWidth = innerWidth
      if (widthOf) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', widthOf)
      else Reflect.deleteProperty(HTMLElement.prototype, 'offsetWidth')
    }
  })

  it('still drops below the trigger when there is room underneath', () => {
    const style = openAt(132).style
    expect(style.bottom).toBe('')
    expect(Number.parseFloat(style.top)).toBeGreaterThanOrEqual(132)
  })

  // Whichever way it opens, the menu may not grow past the edge it is anchored to.
  it('caps a flipped menu to the room above the trigger', () => {
    expect(Number.parseFloat(openAt(792).style.maxHeight)).toBeLessThanOrEqual(792 - 32)
  })

  it('caps a dropped menu to the room below the trigger', () => {
    expect(Number.parseFloat(openAt(132).style.maxHeight)).toBeLessThanOrEqual(800 - 132)
  })

  // The placement is measured once, when the menu opens. Anything that moves the trigger
  // afterwards leaves the menu stranded away from it — pointing at nothing, and in the
  // album-match column (its own scroller) covering rows it no longer belongs to. Closing
  // is what a native select does, and it beats chasing the trigger every frame.
  it('closes when the window is resized under an open menu', () => {
    openAt(132)
    fireEvent(window, new Event('resize'))
    expect(screen.queryByTestId('pick-listbox')).toBeNull()
  })

  // An inline menu hangs from its trigger and moves with it, so a scroll has nothing to
  // strand. In Settings the separator picker sat near the panel's bottom edge, and
  // scrolling the panel to see its options closed it every time.
  it('keeps an inline menu open while the panel around it scrolls', () => {
    renderSelect()
    fireEvent.click(screen.getByTestId('sort'))
    fireEvent.scroll(document.body)
    expect(screen.getByTestId('sort-listbox')).toBeInTheDocument()
  })

  // ↓ on a closed select opens it, like a native one. Unhandled, it bubbled to the
  // search results around the album-match rows and moved the focus to the first album;
  // j/k inside the open menu likewise reached the global shortcuts behind it.
  it('opens on the arrow keys and keeps every key it gets from the panel around it', () => {
    const outer = vi.fn()
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: a stand-in for the results panel's key handler
      <div onKeyDown={outer}>
        <Select value="import" options={options} onChange={vi.fn()} label="Sort" testid="sort" />
      </div>,
    )
    fireEvent.keyDown(screen.getByTestId('sort'), { key: 'ArrowDown' })
    expect(screen.getByTestId('sort-listbox')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByTestId('sort-listbox'), { key: 'j' })
    expect(outer).not.toHaveBeenCalled()
  })

  // Captured on the way down, so a scroll inside the editor's own column counts too, not
  // just one on the window: that inner scroller is what moves the album-match rows.
  it('closes when an ancestor scrolls its trigger away under an open menu', () => {
    openAt(132)
    screen.getByTestId('pick').getBoundingClientRect = () =>
      ({ top: 60, bottom: 92, left: 20, width: 200, height: 32 }) as DOMRect
    fireEvent.scroll(document.body)
    expect(screen.queryByTestId('pick-listbox')).toBeNull()
  })

  // A scroll somewhere else, or the browser's scroll anchoring keeping the trigger where it
  // was while something above it loads, strands nothing: the flow picker opened right after a
  // track loaded closed under the DJ's click as the editor settled.
  it('stays open when a scroll leaves its trigger where it was', () => {
    openAt(132)
    fireEvent.scroll(document.body)
    expect(screen.getByTestId('pick-listbox')).toBeInTheDocument()
  })

  // artexjay, 12/10: on a deluxe release the album-match picker closed as soon as he
  // scrolled its tracklist with the wheel, the scrollbar or the arrows. The menu's own
  // scroll was caught with the ancestors' and dismissed it.
  it('stays open while its own list scrolls', () => {
    const list = openAt(132)
    fireEvent.scroll(list)
    expect(screen.getByTestId('pick-listbox')).toBeInTheDocument()
  })

  // Focusing an option lets the browser scroll every ancestor to show it, and an ancestor's
  // scroll closes the menu: opening on a track far down the list closed it at once, the
  // "sometimes it does not appear" of the same report. Only the list may move.
  it('focuses options without scrolling anything outside the menu', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const list = openAt(132)
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    const optionCalls = focus.mock.contexts
      .map((el, i) => [el, focus.mock.calls[i][0]] as const)
      .filter(([el]) => (el as HTMLElement).getAttribute('role') === 'option')
    expect(optionCalls.length).toBeGreaterThanOrEqual(2)
    for (const [, opts] of optionCalls) expect(opts).toEqual({ preventScroll: true })
    focus.mockRestore()
  })

  // The album-match rows rebuild their options on every render, and a render while the
  // menu was open pulled the focus, and the list with it, back to the assigned track.
  it('keeps the focused option when the options are rebuilt while open', () => {
    window.innerHeight = 800
    const props = { value: '0', onChange: vi.fn(), label: 'Track', testid: 'pick', fullWidth: true }
    const { rerender } = render(<Select {...props} options={many} />)
    fireEvent.click(screen.getByTestId('pick'))
    const list = screen.getByTestId('pick-listbox')
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(document.activeElement).toHaveTextContent('Track 3')
    rerender(<Select {...props} options={many.map((o) => ({ ...o }))} />)
    expect(document.activeElement).toHaveTextContent('Track 3')
  })

  // Only while it is open: a stray scroll must not fight the click that opens it.
  it('leaves the trigger alone when nothing is open', () => {
    render(
      <Select value="0" options={many} onChange={vi.fn()} label="Track" testid="quiet" fullWidth />,
    )
    fireEvent(window, new Event('resize'))
    fireEvent.scroll(document.body)
    expect(screen.getByTestId('quiet')).toHaveAttribute('aria-expanded', 'false')
  })
})

// The track list's sort sits in its sticky header, which carries a layer of its own: a menu
// and backdrop left inside it were trapped there, so the player's close button, the
// column's resize handle and the trim controls stayed above the backdrop and took the click
// that should have closed the menu. Portaled, both leave whatever layer the trigger is in.
describe('Select portaled menu', () => {
  it('renders its menu and backdrop outside the layer around the trigger', () => {
    render(
      <div data-testid="layered-header">
        <Select
          value="import"
          options={options}
          onChange={vi.fn()}
          label="Sort"
          testid="sort"
          portal
        />
      </div>,
    )
    fireEvent.click(screen.getByTestId('sort'))
    const header = screen.getByTestId('layered-header')
    expect(header).not.toContainElement(screen.getByTestId('sort-listbox'))
    expect(header).not.toContainElement(screen.getByTestId('sort-backdrop'))
  })

  // In the body it sits beside any open dialog rather than inside it, so its backdrop has
  // to sit over the dialog's overlay or a click beside the menu lands in the dialog.
  it('keeps its backdrop over a dialog it opens from', () => {
    const layer = (el: Element): number => Number((el as HTMLElement).style.zIndex)
    render(
      <ModalShell onClose={vi.fn()} backdropTestId="shell-backdrop" className="w-80">
        <Select
          value="import"
          options={options}
          onChange={vi.fn()}
          label="Sort"
          testid="sort"
          portal
        />
      </ModalShell>,
    )
    fireEvent.click(screen.getByTestId('sort'))
    const overlay = screen.getByTestId('shell-backdrop').parentElement as Element
    expect(layer(screen.getByTestId('sort-backdrop'))).toBeGreaterThanOrEqual(layer(overlay))
  })

  it('puts a lead word before the value on the trigger and keeps the accessible name as label and value', () => {
    render(
      <Select
        value="name"
        options={options}
        onChange={vi.fn()}
        label="Sort"
        testid="sort"
        lead="By"
      />,
    )
    expect(screen.getByTestId('sort')).toHaveTextContent('ByName')
    expect(screen.getByTestId('sort')).toHaveAccessibleName('Sort: Name')
  })

  it('draws a line before an option that starts another group, which the arrows step over', () => {
    render(
      <Select
        value="import"
        options={[...options, { value: 'none', label: 'None', divided: true }]}
        onChange={vi.fn()}
        label="Sort"
        testid="sort"
      />,
    )
    fireEvent.click(screen.getByTestId('sort'))
    expect(screen.getByTestId('sort-separator').nextElementSibling).toBe(
      screen.getByTestId('sort-option-none'),
    )
    screen.getByTestId('sort-option-artist').focus()
    fireEvent.keyDown(screen.getByTestId('sort-listbox'), { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByTestId('sort-option-none'))
  })

  it('runs an action option without making it the chosen value', () => {
    const onChange = vi.fn<(value: string) => void>()
    render(
      <Select
        value="import"
        options={[...options, { value: 'wipe', label: 'Wipe', divided: true }]}
        onChange={onChange}
        label="Sort"
        testid="sort"
      />,
    )
    fireEvent.click(screen.getByTestId('sort'))
    expect(screen.getByTestId('sort-option-wipe')).toHaveAttribute('aria-selected', 'false')
    fireEvent.click(screen.getByTestId('sort-option-wipe'))
    expect(onChange).toHaveBeenCalledWith('wipe')
    expect(screen.getByTestId('sort')).toHaveTextContent('Default')
  })

  it('does nothing when a disabled option is picked', () => {
    const onChange = vi.fn<(value: string) => void>()
    render(
      <Select
        value="import"
        options={[...options, { value: 'wipe', label: 'Wipe', disabled: true }]}
        onChange={onChange}
        label="Sort"
        testid="sort"
      />,
    )
    fireEvent.click(screen.getByTestId('sort'))
    expect(screen.getByTestId('sort-option-wipe')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByTestId('sort-option-wipe'))
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('Select disabled options', () => {
  // Like a macOS menu, the arrows stop on an option that cannot be picked, so the keyboard
  // user finds it; Enter on it does nothing and the menu stays open.
  it('stops the arrows, Home and End on a disabled option, which does nothing when picked', () => {
    const onChange = vi.fn<(value: string) => void>()
    render(
      <Select
        value="import"
        options={[
          { value: 'locked-first', label: 'Locked first', disabled: true },
          { value: 'import', label: 'Default' },
          { value: 'locked', label: 'Locked', disabled: true },
          { value: 'name', label: 'Name' },
          { value: 'locked-last', label: 'Locked last', disabled: true },
        ]}
        onChange={onChange}
        label="Sort"
        testid="sort"
      />,
    )
    fireEvent.click(screen.getByTestId('sort'))
    const list = screen.getByTestId('sort-listbox')
    expect(screen.getByTestId('sort-option-import')).toHaveFocus()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(screen.getByTestId('sort-option-locked')).toHaveFocus()
    // jsdom does not turn Enter into a click: this checks no menu key handler acts, and the click below is what guards activation.
    fireEvent.keyDown(screen.getByTestId('sort-option-locked'), { key: 'Enter' })
    fireEvent.click(screen.getByTestId('sort-option-locked'))
    expect(onChange).not.toHaveBeenCalled()
    expect(list).toBeInTheDocument()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(screen.getByTestId('sort-option-name')).toHaveFocus()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(screen.getByTestId('sort-option-locked-last')).toHaveFocus()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(screen.getByTestId('sort-option-locked-first')).toHaveFocus()
    fireEvent.keyDown(list, { key: 'ArrowUp' })
    expect(screen.getByTestId('sort-option-locked-last')).toHaveFocus()
    fireEvent.keyDown(list, { key: 'Home' })
    expect(screen.getByTestId('sort-option-locked-first')).toHaveFocus()
    fireEvent.keyDown(list, { key: 'End' })
    expect(screen.getByTestId('sort-option-locked-last')).toHaveFocus()
  })
})

describe('Select counts', () => {
  // The track list's filter reads "All 4", its count set apart in the digits' own tone; the
  // source menu beside it said "All (5)", so two columns of one toolbar spoke two formats.
  it("sets an option's count apart from its label, on the trigger and in the menu", () => {
    render(
      <Select
        value="all"
        options={[
          { value: 'all', label: 'All', count: 5 },
          { value: 'discogs', label: 'Discogs', count: 3 },
        ]}
        onChange={vi.fn()}
        label="Source"
        testid="source"
      />,
    )
    expect(screen.getByTestId('source-count')).toHaveTextContent('5')
    expect(screen.getByTestId('source')).not.toHaveTextContent('(')
    expect(screen.getByTestId('source')).toHaveAccessibleName('Source: All 5')
    fireEvent.click(screen.getByTestId('source'))
    expect(screen.getByTestId('source-option-discogs-count')).toHaveTextContent('3')
  })
})

// A label as wide as the widest option, measured by the browser, not guessed from the length
// of its text: ch is the width of a zero, and a script like Japanese or a run of capitals is
// wider or narrower than that, so the trigger would grow or cut its text when another is picked.
describe('Select steady', () => {
  const sizersOf = (el: HTMLElement) =>
    [...el.querySelectorAll('[data-sizer]')].map((n) => n.getAttribute('data-sizer'))

  it('holds a hidden copy of every option as it is shown, so the trigger takes the widest', () => {
    render(
      <Select
        value="name"
        options={[...options, { value: 'long', label: 'Longest label', short: 'Long' }]}
        onChange={() => {}}
        label="Sort"
        testid="sort"
        steady
      />,
    )
    expect(sizersOf(screen.getByTestId('sort'))).toEqual(['Default', 'Name', 'Artist', 'Long'])
    expect(screen.getByTestId('sort')).toHaveTextContent(/^Name$/)
  })

  it('adds nothing when the width is free to follow the option', () => {
    renderSelect()
    expect(sizersOf(screen.getByTestId('sort'))).toEqual([])
  })

  it('keeps room for a text no option holds', () => {
    render(
      <Select
        value="name"
        options={options}
        onChange={() => {}}
        label="Sort"
        testid="sort"
        steady
        room="Plays 2000"
      />,
    )
    expect(sizersOf(screen.getByTestId('sort'))).toEqual([
      'Default',
      'Name',
      'Artist',
      'Plays 2000',
    ])
  })
})

// A menu opened with Space or Return answers on the next frame: a keystroke gets no pop.
// The click keeps it.
describe('Select entrance', () => {
  it('opens without the pop when a key opened it', () => {
    renderSelect()
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('sort'))
    expect(screen.getByTestId('sort-listbox')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click opened it', () => {
    renderSelect()
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('sort'))
    expect(screen.getByTestId('sort-listbox')).toHaveAttribute('data-bare', 'false')
  })

  // The accent fill of a focused option drowned the colours a drawn row carries; a plain
  // option keeps the fill of a native menu.
  it('marks a drawn row for the quiet focus and leaves a plain option to the accent fill', () => {
    render(
      <Select
        value="drawn"
        options={[
          {
            value: 'drawn',
            label: 'Drawn',
            row: () => ({ node: <span>Drawn</span>, label: 'Drawn' }),
          },
          { value: 'plain', label: 'Plain' },
        ]}
        onChange={() => {}}
        label="Flow"
        testid="flow"
      />,
    )
    fireEvent.click(screen.getByTestId('flow'))
    expect(screen.getByTestId('flow-option-drawn')).toHaveAttribute('data-quiet-focus')
    expect(screen.getByTestId('flow-option-plain')).not.toHaveAttribute('data-quiet-focus')
  })
})

describe('Select narrowing what was chosen', () => {
  const narrowed = [
    { value: 'plays', label: 'Plays' },
    { value: 'all', label: 'All time', checked: false },
    { value: '2026', label: '2026', checked: true },
  ]

  function renderNarrowed() {
    render(
      <Select
        value="plays"
        options={narrowed}
        onChange={() => {}}
        label="Sort"
        testid="sort"
        shown="Plays 2026"
      />,
    )
    return screen.getByTestId('sort')
  }

  it('marks a second option the caller checks, for a menu that narrows what was chosen', () => {
    fireEvent.click(renderNarrowed())
    const option = (value: string) => screen.getByTestId(`sort-option-${value}`)
    expect(option('plays')).toHaveAttribute('aria-selected', 'true')
    expect(option('2026')).toHaveAttribute('aria-selected', 'true')
    expect(option('all')).toHaveAttribute('aria-selected', 'false')
    expect(option('2026').querySelector('svg')).not.toHaveClass('invisible')
    expect(option('all').querySelector('svg')).toHaveClass('invisible')
  })

  // jsdom lays nothing out: each option is one row tall, and the menu shows `shownRows` of them.
  function withRows(rows: number, shownRows: number, check: () => void) {
    const spies = [
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        const all = this.closest('[role="listbox"]')?.querySelectorAll('[role="option"]')
        return [...(all ?? [])].indexOf(this) * rows
      }),
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(rows),
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(rows * shownRows),
    ]
    try {
      check()
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  }

  function openWith(options: SelectOption[]) {
    render(
      <Select value="plays" options={options} onChange={() => {}} label="Sort" testid="sort" />,
    )
    fireEvent.click(screen.getByTestId('sort'))
    return screen.getByTestId('sort-listbox')
  }

  // In a short window the menu scrolls, and opening it on the chosen option left every option
  // that narrows it below the fold.
  it('scrolls a short menu to the options that narrow the chosen one', () => {
    withRows(28, 2, () => {
      const list = openWith([
        { value: 'name', label: 'Name' },
        { value: 'plays', label: 'Plays' },
        { value: 'all', label: 'All time', checked: true },
        { value: '2026', label: '2026', checked: false },
      ])
      expect(list.scrollTop).toBe(28)
      expect(screen.getByTestId('sort-option-plays')).toHaveFocus()
    })
  })

  // With more years than the menu holds, scrolling to the last left an old checked one unseen.
  it('scrolls to the checked narrowing option when it is past the fold', () => {
    const years = Array.from({ length: 15 }, (_, i) => String(2026 - i))
    withRows(28, 10, () => {
      const list = openWith([
        { value: 'plays', label: 'Plays' },
        { value: 'all', label: 'All time', checked: false },
        ...years.map((year) => ({ value: year, label: year, checked: year === '2012' })),
      ])
      expect(list.scrollTop).toBe(17 * 28 - 10 * 28)
    })
  })

  // "All time" or "2026" read alone say nothing about plays.
  it('names the narrowing options after the option they narrow, for a screen reader', () => {
    openWith([{ value: 'name', label: 'Name' }, ...narrowed])
    const group = screen.getByRole('group', { name: 'Plays' })
    expect(
      within(group)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['All time', '2026'])
    expect(within(group).getByRole('option', { name: '2026' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('says on the trigger, and out loud, what the caller shows instead of the option', () => {
    const trigger = renderNarrowed()
    expect(trigger).toHaveTextContent(/^Plays 2026$/)
    expect(trigger).toHaveAccessibleName('Sort: Plays 2026')
  })
})

describe('Select groups', () => {
  // Two inputs of a computer can share a name, and each brings its own channels.
  it('titles each group over its first option, and reads the options as before', () => {
    render(
      <Select
        value="a1"
        options={[
          { value: 'a1', label: 'Mixer 1/2', title: 'Mixer' },
          { value: 'a2', label: 'Mixer 3/4' },
          { value: 'b1', label: 'Webcam 1', title: 'Webcam' },
        ]}
        onChange={vi.fn()}
        label="Input"
        testid="input"
      />,
    )
    fireEvent.click(screen.getByTestId('input'))
    const list = screen.getByTestId('input-listbox')
    expect(list).toHaveTextContent('MixerMixer 1/2Mixer 3/4WebcamWebcam 1')
    expect(within(list).getAllByRole('option')).toHaveLength(3)
  })
})

describe('Select switched off', () => {
  it('opens neither with a click nor with the arrows', () => {
    render(
      <Select
        disabled
        value="name"
        options={options}
        onChange={vi.fn()}
        label="Sort"
        testid="sort"
      />,
    )
    expect(screen.getByTestId('sort')).toBeDisabled()
    fireEvent.click(screen.getByTestId('sort'))
    fireEvent.keyDown(screen.getByTestId('sort'), { key: 'ArrowDown' })
    expect(screen.queryByTestId('sort-listbox')).toBeNull()
  })
})

describe('Select with nothing to show', () => {
  it('keeps its chevron at the right end', () => {
    render(
      <Select fullWidth value="" options={[]} onChange={vi.fn()} label="Input" testid="input" />,
    )
    expect(screen.getByTestId('input-label')).toBeEmptyDOMElement()
  })
})

describe('Select with a tail', () => {
  // A long device name hid the channels behind its ellipsis, which are what was chosen.
  it('keeps the tail out of the text that is cut, and reads the whole label', () => {
    render(
      <Select
        value="a"
        options={[{ value: 'a', label: 'Mixer · 1/2', short: 'Mixer', tail: '· 1/2' }]}
        onChange={vi.fn()}
        label="Input"
        testid="input"
      />,
    )
    expect(screen.getByTestId('input-label')).toHaveTextContent(/^Mixer$/)
    expect(screen.getByTestId('input-tail')).toHaveTextContent('· 1/2')
    expect(screen.getByTestId('input')).toHaveAccessibleName('Input: Mixer · 1/2')
  })

  // The gap between the pieces of the button came on top of the space of the text itself.
  it('sets the tail a plain space after the text', () => {
    render(
      <Select
        value="a"
        options={[{ value: 'a', label: 'Mixer · 1/2', short: 'Mixer', tail: '· 1/2' }]}
        onChange={vi.fn()}
        label="Input"
        testid="input"
      />,
    )
    expect(screen.getByTestId('input').textContent).toBe('Mixer · 1/2')
  })
})
