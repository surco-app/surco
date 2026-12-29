// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveBindings } from '../../../shared/shortcutDefaults'
import type { Command } from '../lib/commands'
import { claimKeys } from '../lib/spaceClaim'
import { useKeyboardShortcuts } from './useKeyboardShortcuts'

// Hooks from a previous test must not stay subscribed to window: a leftover handler
// preventDefaults the shared event and the one under test then ignores it.
afterEach(cleanup)

function press(init: KeyboardEventInit): void {
  window.dispatchEvent(new KeyboardEvent('keydown', init))
}

function setup(overlayOpen: boolean): {
  language: () => void
  play: () => void
  stepTrack: ReturnType<typeof vi.fn>
  columnPrev: () => void
} {
  const language = vi.fn()
  const play = vi.fn()
  const stepTrack = vi.fn()
  const columnPrev = vi.fn()
  const commands: Command[] = [
    { id: 'toggle-language', title: '', enabled: true, group: 'app', run: language },
    { id: 'play', title: '', enabled: true, group: 'playback', run: play },
    { id: 'focus-column-prev', title: '', enabled: true, group: 'navigate', run: columnPrev },
  ]
  renderHook(() =>
    useKeyboardShortcuts({
      isMac: true,
      overlayOpen,
      paletteOpen: false,
      bindings: resolveBindings(),
      getCommands: () => commands,
      onTogglePalette: () => {},
      onEscape: () => {},
      onStepTrack: stepTrack,
    }),
  )
  return { language, play, stepTrack, columnPrev }
}

// The onboarding wizard (and every other modal) sets overlayOpen, which is meant to keep
// track shortcuts from acting on the list behind the dialog. The language toggle is global
// UI chrome, though — it has to keep working over the wizard so both locales can be reached
// before any track is loaded.
describe('useKeyboardShortcuts language toggle over an overlay', () => {
  it('runs the language toggle even while an overlay owns the screen', () => {
    const { language } = setup(true)
    press({ key: 'l', metaKey: true, shiftKey: true })
    expect(language).toHaveBeenCalledTimes(1)
  })

  it('still swallows ordinary track shortcuts while an overlay is open', () => {
    const { play } = setup(true)
    press({ key: ' ' })
    expect(play).not.toHaveBeenCalled()
  })
})

// Japanese, Chinese and Korean users close a composition with Escape and confirm it with
// Return or Space: those presses belong to the input method, not to the app.
describe('useKeyboardShortcuts during IME composition', () => {
  it('does not run Escape while a composition is open', () => {
    const onEscape = vi.fn()
    renderHook(() =>
      useKeyboardShortcuts({
        isMac: true,
        overlayOpen: false,
        paletteOpen: false,
        bindings: resolveBindings(),
        getCommands: () => [],
        onTogglePalette: () => {},
        onEscape,
        onStepTrack: () => {},
      }),
    )
    press({ key: 'Escape', isComposing: true })
    expect(onEscape).not.toHaveBeenCalled()
    press({ key: 'Escape' })
    expect(onEscape).toHaveBeenCalledTimes(1)
  })

  it('does not play on a Space that confirms a composition', () => {
    const { play } = setup(false)
    press({ key: ' ', isComposing: true })
    expect(play).not.toHaveBeenCalled()
  })
})

// A full-screen overlay (Music or list review, Originals, USB export) can be mid-apply
// with no modal up. ⌘K opening the palette there let Convert all run on the list behind
// it, so the palette only opens over nothing, and only closes when it is the overlay.
describe('useKeyboardShortcuts ⌘K over an overlay', () => {
  function setupPalette(overlayOpen: boolean, paletteOpen: boolean): ReturnType<typeof vi.fn> {
    const toggle = vi.fn()
    renderHook(() =>
      useKeyboardShortcuts({
        isMac: true,
        overlayOpen,
        paletteOpen,
        bindings: resolveBindings(),
        getCommands: () => [],
        onTogglePalette: toggle,
        onEscape: () => {},
        onStepTrack: () => {},
      }),
    )
    return toggle
  }

  it('does not open the palette while an overlay owns the screen', () => {
    const toggle = setupPalette(true, false)
    press({ key: 'k', metaKey: true })
    expect(toggle).not.toHaveBeenCalled()
  })

  it('still closes the palette when the palette itself is the open overlay', () => {
    const toggle = setupPalette(true, true)
    press({ key: 'k', metaKey: true })
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it('opens the palette over the bare list', () => {
    const toggle = setupPalette(false, false)
    press({ key: 'k', metaKey: true })
    expect(toggle).toHaveBeenCalledTimes(1)
  })
})

// A popover (the sort dropdown, the track context menu) that preventDefaults a key owns
// that press; the global handler must not also run a track command for it, or arrowing
// inside the popover moves the list selection behind it.
describe('useKeyboardShortcuts keys already handled below', () => {
  it('ignores a keydown a component already defaultPrevented', () => {
    const { play } = setup(false)
    const e = new KeyboardEvent('keydown', { key: ' ', cancelable: true })
    e.preventDefault()
    window.dispatchEvent(e)
    expect(play).not.toHaveBeenCalled()
  })

  it('still runs the command for an unhandled press', () => {
    const { play } = setup(false)
    press({ key: ' ', cancelable: true })
    expect(play).toHaveBeenCalledTimes(1)
  })
})

// Ctrl+↑/↓ steps the selection even mid-edit, using the literal Control key so it never
// collides with macOS's ⌘↑/↓ caret jumps. It's handled outside the chord table so the
// typing guard can't suppress it.
describe('useKeyboardShortcuts Ctrl+arrow track stepping', () => {
  it('steps to the next track on Ctrl+ArrowDown and the previous on Ctrl+ArrowUp', () => {
    const { stepTrack } = setup(false)
    press({ key: 'ArrowDown', ctrlKey: true })
    expect(stepTrack).toHaveBeenCalledWith(1)
    press({ key: 'ArrowUp', ctrlKey: true })
    expect(stepTrack).toHaveBeenCalledWith(-1)
  })

  // ⌘↑/↓ (mod) must stay the field's caret jump on macOS, so a Meta-held arrow never steps.
  it('does not step when Meta (⌘) is held instead of Ctrl', () => {
    const { stepTrack } = setup(false)
    press({ key: 'ArrowDown', metaKey: true })
    press({ key: 'ArrowUp', metaKey: true })
    expect(stepTrack).not.toHaveBeenCalled()
  })

  // While a modal owns the screen the list is inert, so stepping is swallowed too.
  it('does not step while an overlay is open', () => {
    const { stepTrack } = setup(true)
    press({ key: 'ArrowDown', ctrlKey: true })
    expect(stepTrack).not.toHaveBeenCalled()
  })
})

// A section with its own transport (click repair's audition) claims Space while
// it is open. The whole point of the claim is that ONE press can't both start
// its check and the mini-player playing the whole track underneath.
describe('useKeyboardShortcuts space claim', () => {
  it('gives Space to a claiming section instead of the player, and returns it after', () => {
    const { play } = setup(false)
    const claimed = vi.fn()
    const release = claimKeys({ play: claimed })
    press({ key: ' ' })
    expect(claimed).toHaveBeenCalledTimes(1)
    expect(play).not.toHaveBeenCalled()
    // Released (section folded or unmounted): the player gets its key back.
    release()
    press({ key: ' ' })
    expect(claimed).toHaveBeenCalledTimes(1)
    expect(play).toHaveBeenCalledTimes(1)
  })

  // Two claimants can be registered at once (a section remounting registers its new
  // claim before the old one releases). If the one on top does not claim Space (repair
  // is Off, so it has nothing to play), the key must still not fall through to the
  // mini-player while the claimant BELOW is auditioning — that is the whole track
  // blaring under a live transport, the exact thing the claim exists to stop.
  it('keeps Space off the player when a lower claimant still holds it', () => {
    const { play } = setup(false)
    const below = vi.fn()
    const releaseBelow = claimKeys({ play: below })
    const releaseTop = claimKeys({})
    press({ key: ' ' })
    expect(below).toHaveBeenCalledTimes(1)
    expect(play).not.toHaveBeenCalled()
    releaseTop()
    releaseBelow()
  })
})

// The scope chain through the real DOM, not a synthetic pair of nodes: the hook reads
// document.activeElement, so this is the only test that says the fix reaches the user.
// TrimSection declares scope 'trim' inside Editor's 'editor', and with the focus on the
// trim handle ⌘] — declared 'editor' — used to resolve to nothing: the key reached this
// listener and died. Leaving the section made it work again, which is what made it read
// as a flaky app rather than a shortcut with a scope bug.
describe('useKeyboardShortcuts inside a nested scope', () => {
  it('runs an outer-scope command with the focus in the inner scope', () => {
    const sectionNext = vi.fn()
    const commands: Command[] = [
      { id: 'section-next', title: '', enabled: true, group: 'navigate', run: sectionNext },
    ]
    renderHook(() =>
      useKeyboardShortcuts({
        isMac: true,
        overlayOpen: false,
        paletteOpen: false,
        bindings: resolveBindings(),
        getCommands: () => commands,
        onTogglePalette: () => {},
        onEscape: () => {},
        onStepTrack: () => {},
      }),
    )

    const editor = document.createElement('div')
    editor.setAttribute('data-shortcut-scope', 'editor')
    const trim = document.createElement('div')
    trim.setAttribute('data-shortcut-scope', 'trim')
    const handle = document.createElement('button')
    trim.appendChild(handle)
    editor.appendChild(trim)
    document.body.appendChild(editor)
    handle.focus()
    expect(document.activeElement).toBe(handle)

    press({ key: ']', metaKey: true })

    expect(sectionNext).toHaveBeenCalledTimes(1)
    editor.remove()
  })
})

// Space is how a keyboard user presses a button. With play bound to bare Space and
// preventDefaulted here, every tabbed-to button only answered to Enter, and pressing
// Space on "Remove" started the player instead. A mouse click also leaves the focus on
// the button, though, and a DJ who clicks a filter and then hits Space to audition
// expects the track to play, so only a keyboard-visible focus takes the key back.
describe('useKeyboardShortcuts Space on a focused button', () => {
  function focusButton(role: string | null, keyboardFocus: boolean): HTMLButtonElement {
    const button = document.createElement('button')
    if (role) button.setAttribute('role', role)
    document.body.appendChild(button)
    button.focus()
    const matches = button.matches.bind(button)
    Object.defineProperty(button, 'matches', {
      value: (selector: string) =>
        selector === ':focus-visible' ? keyboardFocus : matches(selector),
    })
    return button
  }

  it('leaves Space to a button reached by keyboard', () => {
    const { play } = setup(false)
    const button = focusButton(null, true)
    const e = new KeyboardEvent('keydown', { key: ' ', cancelable: true })
    window.dispatchEvent(e)
    expect(play).not.toHaveBeenCalled()
    expect(e.defaultPrevented).toBe(false)
    button.remove()
  })

  it('still plays when the button only holds focus from a mouse click', () => {
    const { play } = setup(false)
    const button = focusButton(null, false)
    press({ key: ' ', cancelable: true })
    expect(play).toHaveBeenCalledTimes(1)
    button.remove()
  })

  it('still plays from a track row, which is a button acting as a list option', () => {
    const { play } = setup(false)
    const row = focusButton('option', true)
    press({ key: ' ', cancelable: true })
    expect(play).toHaveBeenCalledTimes(1)
    row.remove()
  })

  it('keeps Space off a claiming section when a button reached by keyboard holds it', () => {
    setup(false)
    const claimed = vi.fn()
    const release = claimKeys({ play: claimed })
    const button = focusButton(null, true)
    press({ key: ' ', cancelable: true })
    expect(claimed).not.toHaveBeenCalled()
    release()
    button.remove()
  })
})

// Trashing the flagged rips opens its dialog only after asking each disk about its Trash, so
// a held chord's key repeat landed before the dialog and asked again. Other chords keep repeating.
describe('useKeyboardShortcuts key repeat on trashing the flagged rips', () => {
  it('asks to trash the flagged rips once for a held chord and still repeats other chords', () => {
    const trashSuspects = vi.fn()
    const language = vi.fn()
    const commands: Command[] = [
      { id: 'trash-suspects', title: '', enabled: true, group: 'library', run: trashSuspects },
      { id: 'toggle-language', title: '', enabled: true, group: 'app', run: language },
    ]
    renderHook(() =>
      useKeyboardShortcuts({
        isMac: true,
        overlayOpen: false,
        paletteOpen: false,
        bindings: resolveBindings(),
        getCommands: () => commands,
        onTogglePalette: () => {},
        onEscape: () => {},
        onStepTrack: () => {},
      }),
    )
    press({ key: 'Backspace', metaKey: true, shiftKey: true })
    press({ key: 'Backspace', metaKey: true, shiftKey: true, repeat: true })
    press({ key: 'Backspace', metaKey: true, shiftKey: true, repeat: true })
    expect(trashSuspects).toHaveBeenCalledTimes(1)
    press({ key: 'l', metaKey: true, shiftKey: true })
    press({ key: 'l', metaKey: true, shiftKey: true, repeat: true })
    expect(language).toHaveBeenCalledTimes(2)
  })
})

// The playlists popover is a list of checkboxes. Read as a text field, the focused one held
// back ⌘Z, so the tick just made could not be undone without clicking elsewhere first. Space
// stays with the checkbox, or ticking from the keyboard would start the player instead.
describe('useKeyboardShortcuts with focus on a checkbox', () => {
  function setupWithUndo(): { undo: () => void; play: () => void } {
    const undo = vi.fn()
    const play = vi.fn()
    const commands: Command[] = [
      { id: 'undo-meta', title: '', enabled: true, group: 'tags', run: undo },
      { id: 'play', title: '', enabled: true, group: 'playback', run: play },
    ]
    renderHook(() =>
      useKeyboardShortcuts({
        isMac: true,
        overlayOpen: false,
        paletteOpen: false,
        bindings: resolveBindings(),
        getCommands: () => commands,
        onTogglePalette: () => {},
        onEscape: () => {},
        onStepTrack: () => {},
      }),
    )
    return { undo, play }
  }
  function focusInput(type: string): HTMLInputElement {
    const input = document.createElement('input')
    input.type = type
    document.body.appendChild(input)
    input.focus()
    return input
  }

  it('undoes with ⌘Z while a checkbox holds the focus', () => {
    const { undo } = setupWithUndo()
    const box = focusInput('checkbox')
    press({ key: 'z', metaKey: true, cancelable: true })
    expect(undo).toHaveBeenCalledTimes(1)
    box.remove()
  })

  it('still leaves ⌘Z to a text field, whose own undo takes back the typing', () => {
    const { undo } = setupWithUndo()
    const field = focusInput('text')
    press({ key: 'z', metaKey: true, cancelable: true })
    expect(undo).not.toHaveBeenCalled()
    field.remove()
  })

  // The playlists tree moves its focus between row checkboxes. Bare keys there are the tree's
  // own, and k or End taking the list selection elsewhere remounted the editor and closed
  // the popover under the user.
  it('keeps bare list keys away from the list while a checkbox holds the focus', () => {
    const prev = vi.fn()
    const bottom = vi.fn()
    const commands: Command[] = [
      { id: 'prev', title: '', enabled: true, group: 'navigate', run: prev },
      { id: 'list-bottom', title: '', enabled: true, group: 'navigate', run: bottom },
    ]
    renderHook(() =>
      useKeyboardShortcuts({
        isMac: true,
        overlayOpen: false,
        paletteOpen: false,
        bindings: resolveBindings(),
        getCommands: () => commands,
        onTogglePalette: () => {},
        onEscape: () => {},
        onStepTrack: () => {},
      }),
    )
    const box = focusInput('checkbox')
    press({ key: 'k', cancelable: true })
    press({ key: 'End', cancelable: true })
    expect(prev).not.toHaveBeenCalled()
    expect(bottom).not.toHaveBeenCalled()
    box.remove()
  })

  it('leaves Space to the checkbox so it ticks instead of playing', () => {
    const { play } = setupWithUndo()
    const box = focusInput('checkbox')
    const e = new KeyboardEvent('keydown', { key: ' ', cancelable: true })
    window.dispatchEvent(e)
    expect(play).not.toHaveBeenCalled()
    expect(e.defaultPrevented).toBe(false)
    box.remove()
  })
})

describe('useKeyboardShortcuts column jump from a field', () => {
  function focusInput(value: string, caret: number): HTMLInputElement {
    const input = document.createElement('input')
    input.value = value
    document.body.appendChild(input)
    input.focus()
    input.setSelectionRange(caret, caret)
    return input
  }

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('leaves Cmd-Left to the caret while it is not at the start of the field', () => {
    const { columnPrev } = setup(false)
    focusInput('abc', 1)
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowLeft',
      metaKey: true,
      cancelable: true,
    })
    window.dispatchEvent(event)
    expect(columnPrev).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('jumps to the previous column with Cmd-Left once the caret is at the start', () => {
    const { columnPrev } = setup(false)
    focusInput('abc', 0)
    press({ key: 'ArrowLeft', metaKey: true, cancelable: true })
    expect(columnPrev).toHaveBeenCalledTimes(1)
  })
})

// Holding ⇧← in the player would reload the picked row over and over: a player key acts once
// per press, whoever runs it.
describe('useKeyboardShortcuts player keys held down', () => {
  it('loads the picked row once while ⇧← is held', () => {
    const load = vi.fn()
    renderHook(() =>
      useKeyboardShortcuts({
        isMac: true,
        overlayOpen: false,
        paletteOpen: false,
        bindings: resolveBindings(),
        getCommands: () => [
          { id: 'player-load-a', title: '', enabled: true, group: 'playback', run: load },
        ],
        onTogglePalette: () => {},
        onEscape: () => {},
        onStepTrack: () => {},
        player: true,
      }),
    )
    for (const repeat of [false, true, true]) press({ key: 'ArrowLeft', shiftKey: true, repeat })
    expect(load).toHaveBeenCalledOnce()
  })
})

describe('useKeyboardShortcuts prepare key', () => {
  // Held on a row, P would ask the store for the same tracks many times a second.
  it('sends once for a held P', () => {
    const run = vi.fn()
    renderHook(() =>
      useKeyboardShortcuts({
        isMac: true,
        overlayOpen: false,
        paletteOpen: false,
        bindings: resolveBindings(),
        getCommands: () => [
          { id: 'add-to-prepare', title: '', enabled: true, group: 'library', run },
        ],
        onTogglePalette: () => {},
        onEscape: () => {},
        onStepTrack: vi.fn(),
      }),
    )
    const row = document.createElement('button')
    row.setAttribute('data-shortcut-scope', 'track-list')
    document.body.appendChild(row)
    row.focus()
    const presses = [false, true, true, true].map(
      (repeat) => new KeyboardEvent('keydown', { key: 'p', repeat, cancelable: true }),
    )
    for (const event of presses) window.dispatchEvent(event)
    row.remove()
    expect(run).toHaveBeenCalledOnce()
    expect(presses.every((e) => e.defaultPrevented)).toBe(true)
  })
})
