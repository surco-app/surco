// Whether the last thing the user did was press a key rather than point, read by surfaces
// that answer a keystroke without an entrance (see ModalShell). Tracked in the capture phase
// so a handler that stops propagation can't hide the input from it.
let keyboard = false

// The keys that carry the focus from one control to another. Escape and Enter also end with
// the focus somewhere (a closing menu gives it back to its button), but the user asked for
// the close, not for that control.
const FOCUS_KEYS = new Set([
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])
// True until the first input: a focus nothing has explained yet may come from assistive tech.
let focusKey = true
let pickKey = false

// SplitButton reads this, and node-only tests import modules that import SplitButton.
if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      keyboard = true
      focusKey = FOCUS_KEYS.has(e.key)
      pickKey = e.key === 'Enter' || e.key === ' '
    },
    true,
  )
  window.addEventListener(
    'pointerdown',
    () => {
      keyboard = false
      focusKey = false
      pickKey = false
    },
    true,
  )
}

export function lastInputWasKeyboard(): boolean {
  return keyboard
}

export function lastInputMovesFocus(): boolean {
  return focusKey
}

// For a shortcut that jumps to another part of the window: it can be bound to any key.
export function markFocusMove(): void {
  focusKey = true
}

export function lastInputWasKeyboardPick(): boolean {
  return pickKey
}
