import { useEffect, useState } from 'react'

export interface AudioSink {
  readonly sinkId: string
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

// setSinkId with the id a sink already has resolves without doing anything, and Chromium does not
// reroute a sink whose explicit device vanished, so presence decides where each sink belongs.
function reconcile(): void {
  if (chosen === '') return
  const attempted = chosen
  navigator.mediaDevices
    .enumerateDevices()
    .then((all) => {
      if (chosen !== attempted) return
      const present = all.some((d) => d.kind === 'audiooutput' && d.deviceId === attempted)
      const target = present ? attempted : ''
      for (const sink of sinks) {
        if (sink.sinkId !== target) sink.setSinkId(target).catch(() => {})
      }
    })
    .catch(() => {})
}

// Plugging the device back in is what returns the sound to it.
function listenForDeviceChanges(): void {
  const devices = navigator.mediaDevices
  if (!devices || listening === devices) return
  listening?.removeEventListener('devicechange', reconcile)
  devices.addEventListener('devicechange', reconcile)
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

// Null until the first enumeration answers, so a saved device is not taken for unplugged meanwhile.
export function useOutputDevices(): OutputDevice[] | null {
  const [devices, setDevices] = useState<OutputDevice[] | null>(null)
  useEffect(() => {
    const media = navigator.mediaDevices
    if (!media) {
      setDevices([])
      return
    }
    let alive = true
    let latest = 0
    const refresh = (): void => {
      const mine = ++latest
      media
        .enumerateDevices()
        .then((all) => {
          if (!alive || mine !== latest) return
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
  listening?.removeEventListener('devicechange', reconcile)
  listening = null
  sinks.clear()
  chosen = ''
}
