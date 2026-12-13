import { useEffect, useState } from 'react'

export interface AudioSink {
  setSinkId(id: string): Promise<void>
}

export interface OutputDevice {
  id: string
  label: string
}

const sinks = new Set<AudioSink>()
let chosen = ''
let listening: EventTarget | null = null

// An unplugged device plays through the system output instead of going silent.
function apply(sink: AudioSink): void {
  const attempted = chosen
  sink.setSinkId(attempted).catch(() => {
    if (chosen === attempted) sink.setSinkId('').catch(() => {})
  })
}

function applyAll(): void {
  if (chosen === '') return
  for (const sink of sinks) apply(sink)
}

// Plugging the device back in is what returns the sound to it.
function listenForDeviceChanges(): void {
  const devices = navigator.mediaDevices
  if (!devices || listening === devices) return
  listening?.removeEventListener('devicechange', applyAll)
  devices.addEventListener('devicechange', applyAll)
  listening = devices
}

export function routeAudio(sink: AudioSink): () => void {
  listenForDeviceChanges()
  sinks.add(sink)
  if (chosen !== '') apply(sink)
  return () => {
    sinks.delete(sink)
  }
}

export function setAudioOutput(id: string): void {
  listenForDeviceChanges()
  if (id === chosen) return
  chosen = id
  for (const sink of sinks) apply(sink)
}

export function outputLabel(raw: string): string {
  return raw.replace(/ \((?:[0-9a-f]{4}:[0-9a-f]{4}|built-in)\)$/i, '')
}

const PSEUDO_DEVICES = new Set(['default', 'communications', ''])

export function useOutputDevices(): OutputDevice[] {
  const [devices, setDevices] = useState<OutputDevice[]>([])
  useEffect(() => {
    const media = navigator.mediaDevices
    if (!media) return
    let alive = true
    const refresh = (): void => {
      media
        .enumerateDevices()
        .then((all) => {
          if (!alive) return
          setDevices(
            all
              .filter((d) => d.kind === 'audiooutput' && !PSEUDO_DEVICES.has(d.deviceId))
              .map((d) => ({ id: d.deviceId, label: outputLabel(d.label) })),
          )
        })
        .catch(() => {})
    }
    refresh()
    media.addEventListener('devicechange', refresh)
    return () => {
      alive = false
      media.removeEventListener('devicechange', refresh)
    }
  }, [])
  return devices
}

// Test seam for the routing, which outlives renders by design.
export function resetAudioOutput(): void {
  listening?.removeEventListener('devicechange', applyAll)
  listening = null
  sinks.clear()
  chosen = ''
}
