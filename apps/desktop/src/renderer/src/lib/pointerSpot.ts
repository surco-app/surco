// Where the pointer last was in the window. A control that comes in under a still pointer, as
// the cue editor mounts anew on a save, hears no pointerenter, and Chromium reads :hover false
// on it until the pointer moves again: where the pointer last moved tells whether it is on it.
let spot: { x: number; y: number } | null = null
const listeners = new Set<() => void>()

const tell = () => {
  for (const listener of listeners) listener()
}
const moved = (e: PointerEvent) => {
  spot = { x: e.clientX, y: e.clientY }
  tell()
}
// Out of the window, the pointer is on nothing of it.
const left = (e: PointerEvent) => {
  if (e.relatedTarget !== null) return
  spot = null
  tell()
}

// Heard from the start, so the spot is known before any control asks for it. Not where there is
// no page, as in main's own code that shares the renderer's.
if (typeof document !== 'undefined') {
  for (const type of ['pointermove', 'pointerdown'] as const)
    document.addEventListener(type, moved, true)
  document.addEventListener('pointerout', left, true)
}

export function watchPointer(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function pointerOn(el: Element): boolean {
  if (!spot) return false
  const box = el.getBoundingClientRect()
  return (
    box.width > 0 &&
    box.height > 0 &&
    spot.x >= box.left &&
    spot.x < box.right &&
    spot.y >= box.top &&
    spot.y < box.bottom
  )
}
