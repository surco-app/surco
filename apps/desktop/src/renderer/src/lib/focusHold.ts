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

// A save of the track mounts the editor anew on it too, and the focus dies with the control it
// was on, Cuadrar or Undo pressed from the keyboard, often one turned busy by that very press.
// The editor mounted on the same track gives the focus back to that control, by its test id,
// once it takes a press again; meanwhile the editor holds it, for its keys. The DJ putting the
// focus anywhere, or pressing the mouse, ends that wait as it ends the hold.
type FocusedControl = { contentId: string; testid: string }
let control: FocusedControl | null = null

function set(next: boolean): void {
  if (held === next) return
  held = next
  for (const listener of listeners) listener()
}

function listen(on: boolean): void {
  const method = on ? 'addEventListener' : 'removeEventListener'
  document[method]('focusin', releaseHeldFocus, true)
  document[method]('pointerdown', releaseHeldFocus, true)
}

export function releaseHeldFocus(): void {
  set(false)
  control = null
  listen(false)
}

// A hold with no control named keeps the one still waiting: the editor holding the focus for
// it is mounted anew once more.
export function holdFocus(on?: FocusedControl): void {
  if (on) control = on
  set(true)
  listen(true)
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

// The control is given back only on the track it was on: a step to another track hands the
// focus to its editor, as always.
export function takeHeldFocus(
  el: HTMLElement,
  contentId?: string,
  find?: (testid: string) => HTMLElement | null,
): void {
  if (!held) return
  const waiting = control?.contentId === contentId ? control : null
  el.focus({ preventScroll: true })
  releaseHeldFocus()
  if (!waiting || !find) return
  control = waiting
  listen(true)
  giveFocusBack(find)
}

// A control gone, or off for good, leaves the focus with the editor, as a disabled control
// takes none; one only busy is waited for.
export function giveFocusBack(find: (testid: string) => HTMLElement | null): void {
  if (held || !control) return
  const target = find(control.testid)
  if (target?.matches(':disabled') && target.getAttribute('aria-busy') === 'true') return
  releaseHeldFocus()
  target?.focus({ preventScroll: true })
}
