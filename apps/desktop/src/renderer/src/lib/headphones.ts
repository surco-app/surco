import type { HeadphonesOutput } from '../../../shared/types'
import { audioOutputId, type DeviceGroup, onAudioOutput, sharesRoomDevice } from './audioOutput'

let chosen: HeadphonesOutput | null = null
// Null until the first enumeration answers.
let outputs: DeviceGroup[] | null = null
const listeners = new Set<(output: HeadphonesOutput | null) => void>()

// Settings come back as a new object on every read: only a different output is a new choice,
// or the headphones would be cut and routed again each time.
const same = (a: HeadphonesOutput | null, b: HeadphonesOutput | null): boolean =>
  a?.kind === b?.kind && (a?.kind !== 'device' || a.id === (b as typeof a).id)

export function setHeadphones(output: HeadphonesOutput | null): void {
  if (same(output, chosen)) return
  chosen = output
  for (const listener of listeners) listener(cueOutput())
}

export function headphonesOutput(): HeadphonesOutput | null {
  return chosen
}

// Headphones on the device the room plays on would play the cue in the room, so the mixer treats
// them as none while they share it, and until the devices are known.
export function cueOutput(): HeadphonesOutput | null {
  if (chosen?.kind !== 'device') return chosen
  return outputs === null || sharesRoomDevice(outputs, audioOutputId(), chosen.id) ? null : chosen
}

// Which device is the room's moves with the room's choice, with devices coming and going and
// with the system default, so whoever routes the cue is told each time that may have changed.
export function watchRoomDevice(onChange: () => void): () => void {
  const media = navigator.mediaDevices
  const offRoom = onAudioOutput(onChange)
  if (!media) {
    outputs = []
    onChange()
    return () => {
      outputs = null
      offRoom()
    }
  }
  let alive = true
  let latest = 0
  const refresh = (): void => {
    const mine = ++latest
    media
      .enumerateDevices()
      .then((all) => {
        if (!alive || mine !== latest) return
        outputs = all.filter((d) => d.kind === 'audiooutput')
        onChange()
      })
      .catch(() => {})
  }
  refresh()
  media.addEventListener('devicechange', refresh)
  return () => {
    alive = false
    outputs = null
    media.removeEventListener('devicechange', refresh)
    offRoom()
  }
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
  outputs = null
  listeners.clear()
}
