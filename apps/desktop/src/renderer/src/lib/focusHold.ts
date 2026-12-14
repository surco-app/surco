// Stepping to another track rebuilds the editor column, and the focus a section held dies with
// it. A section that plays the track itself (the cue editor) must keep it: Space on the list
// starts the mini-player, not the section's own preview. So the section leaving with the focus
// says so here, the step leaves the focus alone, and the section mounted for the next track
// takes it back. Module level because nothing of the editor survives the step to remember it.
// The DJ putting the focus anywhere, or pressing the mouse, ends the hold: it never takes a
// focus they chose. So does a next track with no such section to hand it to, or every step
// after it would leave the list without its focus.
let held = false
const listeners = new Set<() => void>()

function set(next: boolean): void {
  if (held === next) return
  held = next
  for (const listener of listeners) listener()
}

export function releaseHeldFocus(): void {
  set(false)
  document.removeEventListener('focusin', releaseHeldFocus, true)
  document.removeEventListener('pointerdown', releaseHeldFocus, true)
}

export function holdFocus(): void {
  set(true)
  document.addEventListener('focusin', releaseHeldFocus, true)
  document.addEventListener('pointerdown', releaseHeldFocus, true)
}

// Whether the focus is waiting for the next section, for the section that must answer its keys
// while it loads.
export function focusPending(): boolean {
  return held
}

export function subscribeFocusHold(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// Whether a step must leave the focus where it is: in a section that holds it, marked in the
// page, or with nobody while that section is rebuilt.
export function focusHeld(): boolean {
  return held || !!document.activeElement?.closest('[data-holds-focus]')
}

export function takeHeldFocus(el: HTMLElement): void {
  if (!held) return
  el.focus({ preventScroll: true })
  releaseHeldFocus()
}
