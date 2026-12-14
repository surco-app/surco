// Stepping to another track rebuilds the editor column, and the focus a section held dies with
// it. A section that plays the track itself (the cue editor) must keep it: Space on the list
// starts the mini-player, not the section's own preview. So the section leaving with the focus
// says so here, the step leaves the focus alone, and the section mounted for the next track
// takes it back. Module level because nothing of the editor survives the step to remember it.
// The DJ putting the focus anywhere, or pressing the mouse, ends the hold: it never takes a
// focus they chose.
let held = false

function release(): void {
  held = false
  document.removeEventListener('focusin', release, true)
  document.removeEventListener('pointerdown', release, true)
}

export function holdFocus(): void {
  held = true
  document.addEventListener('focusin', release, true)
  document.addEventListener('pointerdown', release, true)
}

// Whether a step must leave the focus where it is: in a section that holds it, marked in the
// page, or with nobody while that section is rebuilt.
export function focusHeld(): boolean {
  return held || !!document.activeElement?.closest('[data-holds-focus]')
}

export function takeHeldFocus(el: HTMLElement | null): void {
  if (!held) return
  el?.focus({ preventScroll: true })
  release()
}
