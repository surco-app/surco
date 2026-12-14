import type { HeadphonesOutput } from '../../../shared/types'
import { audioOutputId } from './audioOutput'

let chosen: HeadphonesOutput | null = null
const listeners = new Set<(output: HeadphonesOutput | null) => void>()

// Settings come back as a new object on every read: only a different output is a new choice,
// or the headphones would be cut and routed again each time.
const same = (a: HeadphonesOutput | null, b: HeadphonesOutput | null): boolean =>
  a?.kind === b?.kind && (a?.kind !== 'device' || a.id === (b as typeof a).id)

export function setHeadphones(output: HeadphonesOutput | null): void {
  if (same(output, chosen)) return
  chosen = output
  for (const listener of listeners) listener(output)
}

export function headphonesOutput(): HeadphonesOutput | null {
  return chosen
}

// Headphones on the room's own device would play the cue in the room, so the mixer treats them as
// none while both are on it.
export function cueOutput(): HeadphonesOutput | null {
  return chosen?.kind === 'device' && chosen.id === audioOutputId() ? null : chosen
}

export function onHeadphones(listener: (output: HeadphonesOutput | null) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Test seam for the choice, which outlives renders by design.
export function resetHeadphones(): void {
  chosen = null
  listeners.clear()
}
