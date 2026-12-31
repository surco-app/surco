import { useEffect } from 'react'
import type { Chord } from '../../../shared/shortcuts'
import { type Command, runCommand } from '../lib/commands'
import {
  activeScope,
  caretAtEdge,
  keyToCommandId,
  ownsKeystroke,
  pressesOnSpace,
} from '../lib/keymap'
import { modalOpen } from '../lib/modalPresence'
import { isClaimable, runKeyClaim } from '../lib/spaceClaim'
import { useLatest } from './useLatest'

interface Params {
  isMac: boolean
  // Whether any modal/overlay owns the screen, so global track shortcuts are swallowed
  // and don't act on the list behind the dialog.
  overlayOpen: boolean
  // Whether the palette is that overlay, so ⌘K can still close it.
  paletteOpen: boolean
  bindings: Map<string, Chord>
  // Builds the current command registry on demand. App keeps it lazy (not rebuilt every
  // render); the listener subscribes once and calls this at fire time for the latest state.
  getCommands: () => Command[]
  // ⌘K / Ctrl+K — toggles the command palette.
  onTogglePalette: () => void
  // Escape — closes the topmost open overlay (the priority chain lives in App).
  onEscape: () => void
  // Ctrl+↑/↓ — step the selection to the prev/next track. Handled here (not via the chord
  // table) because it must fire while a metadata field is focused, using the literal
  // Control key so it never collides with ⌘↑/↓ (start/end of a field) on macOS.
  onStepTrack: (dir: -1 | 1) => void
  // The player mode, whose keys work wherever the focus is: it has no element of its own to
  // hold it, so its scope rides at the end of the chain instead of being read off the DOM.
  player?: boolean
}

// The single global keydown handler: ⌘K toggles the palette, Escape closes the top
// overlay, and otherwise a bound key runs its command — unless an overlay is open or
// the user is typing. Subscribes once and reads the latest params through a ref, so App
// no longer mirrors each piece of state into a ref of its own.
export function useKeyboardShortcuts(params: Params): void {
  const latest = useLatest(params)
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      // A component that already handled this press (an open dropdown or context menu
      // moving its own focus) owns it — running a track command too would move the
      // selection behind the popover.
      if (e.defaultPrevented) return
      // The input method owns Escape, Return and Space while a composition is open.
      if (e.isComposing) return
      const p = latest.current
      // Some windows live inside a panel (deleting a playlist, quitting, a cover) and App does
      // not know of them.
      const overlayOpen = p.overlayOpen || modalOpen()
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        // Over a review or export overlay the palette would run commands on the list behind it.
        if (overlayOpen && !p.paletteOpen) return
        p.onTogglePalette()
        return
      }
      if (e.key === 'Escape') {
        p.onEscape()
        return
      }
      // Ctrl+↑/↓ steps tracks even mid-edit (the literal Control key, not ⌘, so it doesn't
      // fight macOS's ⌘↑/↓ caret jumps). Held out of the chord table so the typing guard
      // below can't suppress it. Meta must be up, or ⌃⌘↑ would double-fire.
      if (e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (overlayOpen) return
        e.preventDefault()
        if (runKeyClaim(e.key === 'ArrowDown' ? 'next' : 'prev')) return
        p.onStepTrack(e.key === 'ArrowDown' ? 1 : -1)
        return
      }
      if (e.key === ' ' && pressesOnSpace(document.activeElement)) return
      const typing = ownsKeystroke(document.activeElement, e)
      const scope = activeScope(document.activeElement)
      const id = keyToCommandId(
        e,
        typing,
        p.bindings,
        p.isMac,
        p.player ? [...scope, 'player'] : scope,
      )
      if (!id) return
      // Inside a text field these keys move the caret; the column only changes from its edge.
      if (
        (id === 'focus-column-prev' || id === 'focus-column-next') &&
        !caretAtEdge(document.activeElement, id === 'focus-column-prev' ? 'start' : 'end')
      ) {
        return
      }
      // A section that owns a key while it is open answers it here, before the global
      // registry: click repair claims Space so one press never starts BOTH its check and
      // the mini-player, and the silence editor claims its per-side trim actions so they
      // act on the open track with no focus anywhere. Nothing claimed → the global
      // command runs as always.
      // A held player key would toggle a deck many times a second or reload the same row: it
      // acts once per press.
      // A held P would ask for the same tracks over and over.
      if (e.repeat && (id.startsWith('player-') || id === 'add-to-prepare')) {
        e.preventDefault()
        return
      }
      if (
        !overlayOpen &&
        isClaimable(id) &&
        runKeyClaim(id, { shift: e.shiftKey, repeat: e.repeat })
      ) {
        e.preventDefault()
        return
      }
      // The language toggle is global UI chrome, not a list action, so it stays live even
      // over a modal — the onboarding wizard has no other way to reach the second locale.
      // Every other command is swallowed while an overlay owns the screen.
      if (overlayOpen && id !== 'toggle-language') return
      e.preventDefault()
      if (e.repeat && id === 'trash-suspects') return
      runCommand(p.getCommands(), id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [latest])
}
