import { useEffect, useMemo, useState } from 'react'

export interface AudioSink {
  readonly sinkId: string
  setSinkId(id: string): Promise<void>
}

export type SinkPhase = 'before' | 'after'

export interface OutputDevice {
  id: string
  label: string
}

const sinks = new Set<AudioSink>()
const followers = new Set<() => void>()
const switchers = new Set<(phase: SinkPhase, sink: AudioSink) => void>()
let chosen = ''
let listening: EventTarget | null = null
let reconciling = 0
// sinkId only changes once a switch lands, which takes a while on an AudioContext, so a switch
// still on its way is what a sink is compared by.
let wanted = new WeakMap<AudioSink, string>()
let landing = new WeakMap<AudioSink, Promise<void>>()

// A switch that failed is forgotten, so the next devicechange compares the sink by where it
// really plays and tries again. A device just plugged in may refuse it for a moment. Whoever
// routes audio on the sink is told before setSinkId is called and once the switch settles,
// resolved, refused or changing nothing, since no sinkchange follows those. A switch replaced
// by a newer one settles silently: the newer one is what lands.
function send(sink: AudioSink, id: string): Promise<void> {
  // A sink that is already there and has nothing on its way switches nothing: whoever routes
  // audio on it would cut the room twice for no reason.
  const quiet = sink.sinkId === id && !landing.has(sink)
  wanted.set(sink, id)
  if (!quiet) for (const listener of switchers) listener('before', sink)
  const switching = sink.setSinkId(id)
  const settled: Promise<void> = switching
    .then(
      () => {},
      () => {
        if (wanted.get(sink) === id) wanted.delete(sink)
      },
    )
    .then(() => {
      if (landing.get(sink) !== settled) return
      landing.delete(sink)
      if (!quiet) for (const listener of switchers) listener('after', sink)
    })
  landing.set(sink, settled)
  return switching
}

export function onSinkSwitch(listener: (phase: SinkPhase, sink: AudioSink) => void): () => void {
  switchers.add(listener)
  return () => {
    switchers.delete(listener)
  }
}

export function isSwitching(sink: AudioSink): boolean {
  return landing.has(sink)
}

// A sound made on demand would start on its previous output while its switch is on the way.
// With nothing on the way it plays at once, as before there was any choice. `still` is asked
// once the switch lands, as a pause in the meantime must leave it silent.
export function playRouted(
  el: AudioSink & { play(): Promise<void> },
  still: () => boolean,
): Promise<void> {
  const pending = landing.get(el)
  return pending ? pending.then(() => (still() ? el.play() : undefined)) : el.play()
}

// An unplugged device plays through the system output instead of going silent.
function apply(sink: AudioSink): void {
  const attempted = chosen
  send(sink, attempted).catch(() => {
    if (chosen === attempted) send(sink, '').catch(() => {})
  })
}

// setSinkId with the id a sink already has resolves without doing anything, and Chromium does not
// reroute a sink whose explicit device vanished, so presence decides where each sink belongs.
function reconcile(): void {
  if (chosen === '') return
  const attempted = chosen
  const mine = ++reconciling
  navigator.mediaDevices
    .enumerateDevices()
    .then((all) => {
      if (chosen !== attempted || mine !== reconciling) return
      const present = all.some((d) => d.kind === 'audiooutput' && d.deviceId === attempted)
      const target = present ? attempted : ''
      for (const sink of sinks) {
        if ((wanted.get(sink) ?? sink.sinkId) !== target) send(sink, target).catch(() => {})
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

export function audioOutputId(): string {
  return chosen
}

export function onAudioOutput(listener: () => void): () => void {
  followers.add(listener)
  return () => {
    followers.delete(listener)
  }
}

export function setAudioOutput(id: string): void {
  listenForDeviceChanges()
  if (id === chosen) return
  chosen = id
  for (const follower of followers) follower()
  for (const sink of sinks) apply(sink)
}

export function outputLabel(raw: string): string {
  return raw.replace(/ \((?:[0-9a-f]{4}:[0-9a-f]{4}|built-in)\)$/i, '')
}

// The DOM typings predate sinkId in the AudioContext constructor.
// A device that cannot be opened counts as stereo, so a failed probe never keeps the settings waiting.
export async function outputChannels(id: string): Promise<number> {
  let context: AudioContext | null = null
  try {
    context = new AudioContext(id === '' ? undefined : ({ sinkId: id } as AudioContextOptions))
    return context.destination.maxChannelCount
  } catch {
    return 2
  } finally {
    await context?.close().catch(() => {})
  }
}

const PSEUDO_DEVICES = new Set(['default', 'communications', ''])

export interface DeviceGroup {
  deviceId: string
  groupId: string
  label: string
}

// An explicit device that is plugged in is the room's by its id alone: Chromium may give two
// outputs of one piece of hardware (speakers and jack) the same group. Only the system output
// has to be resolved to a real device. Its label is the device's name behind a prefix that
// Chromium may translate («Default - », «Predeterminado - »), so the device whose name ends it,
// the longest when names nest, is the one; failing that the group when one device holds it. A
// system output that cannot be resolved counts as every device, the side where nothing is cued
// in the room.
export function sharesRoomDevice(all: DeviceGroup[], roomId: string, id: string): boolean {
  if (id === roomId) return true
  if (roomId !== '' && all.some((d) => d.deviceId === roomId)) return false
  const system = all.find((d) => d.deviceId === 'default')
  if (!system) return false
  const real = all.filter((d) => !PSEUDO_DEVICES.has(d.deviceId))
  const named = outputLabel(system.label)
  const names = real
    .map((d) => ({ id: d.deviceId, name: outputLabel(d.label) }))
    .filter((d) => d.name !== '' && (named === d.name || named.endsWith(` - ${d.name}`)))
  const longest = Math.max(0, ...names.map((d) => d.name.length))
  const byName = names.filter((d) => d.name.length === longest)
  const byGroup = system.groupId === '' ? [] : real.filter((d) => d.groupId === system.groupId)
  if (byName.length === 1) return byName[0].id === id
  if (byGroup.length === 1) return byGroup[0].deviceId === id
  return true
}

// Null until the first enumeration answers, so a saved device is not taken for unplugged meanwhile.
function useAudioOutputs(): MediaDeviceInfo[] | null {
  const [outputs, setOutputs] = useState<MediaDeviceInfo[] | null>(null)
  useEffect(() => {
    const media = navigator.mediaDevices
    if (!media) {
      setOutputs([])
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
          setOutputs(all.filter((d) => d.kind === 'audiooutput'))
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
  return outputs
}

export function useOutputDevices(): OutputDevice[] | null {
  const outputs = useAudioOutputs()
  return useMemo(
    () =>
      outputs
        ? outputs
            .filter((d) => !PSEUDO_DEVICES.has(d.deviceId))
            .map((d) => ({ id: d.deviceId, label: outputLabel(d.label) }))
        : null,
    [outputs],
  )
}

export function useSharesRoom(roomId: string): (id: string) => boolean {
  const outputs = useAudioOutputs()
  return (id) => outputs !== null && sharesRoomDevice(outputs, roomId, id)
}

// Test seam for the routing, which outlives renders by design.
export function resetAudioOutput(): void {
  listening?.removeEventListener('devicechange', reconcile)
  listening = null
  sinks.clear()
  followers.clear()
  switchers.clear()
  chosen = ''
  reconciling = 0
  wanted = new WeakMap()
  landing = new WeakMap()
}
