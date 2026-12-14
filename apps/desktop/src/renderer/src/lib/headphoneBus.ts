import type { HeadphonesOutput } from '../../../shared/types'
import type { AudioSink } from './audioOutput'

type Which = 'a' | 'b'

export interface HeadphoneBus {
  input(which: Which): AudioNode
  setCue(which: Which, on: boolean): void
  setMix(mix: number): void
  setLevel(level: number): void
  route(output: HeadphonesOutput | null): void
  // Whether the cue really has somewhere to play: a device only once its context was sent there.
  live(): boolean
  onLive(listener: () => void): () => void
  suspend(): void
  resume(): void
  dispose(): void
}

const START_MIX = 0.5
const START_LEVEL = 0.75

// The mixer's ear: CUE on each channel and MIX between them and the room, as on a DJM. A
// channel connects to its tap after its EQ and before its fader and the crossfader, so a
// track is heard in the headphones while it is still silent in the room.
export function createHeadphoneBus(ctx: AudioContext, master: AudioNode): HeadphoneBus {
  const destination = ctx.destination
  const before = {
    channelCount: destination.channelCount,
    channelCountMode: destination.channelCountMode,
    channelInterpretation: destination.channelInterpretation,
  }
  const taps: Record<Which, GainNode> = { a: ctx.createGain(), b: ctx.createGain() }
  const cue = ctx.createGain()
  const room = ctx.createGain()
  const level = ctx.createGain()
  taps.a.gain.value = 0
  taps.b.gain.value = 0
  taps.a.connect(cue)
  taps.b.connect(cue)
  cue.connect(level)
  room.connect(level)
  level.gain.value = START_LEVEL

  const setMix = (mix: number): void => {
    cue.gain.value = Math.cos((mix * Math.PI) / 2)
    room.gain.value = Math.sin((mix * Math.PI) / 2)
  }
  setMix(START_MIX)

  let routed: AudioNode[] = []
  let phones: { ctx: AudioContext; source: AudioNode | null } | null = null
  let opening = 0
  let checking = 0
  let listening: { devices: MediaDevices; check: () => void } | null = null
  let live = false
  const liveListeners = new Set<() => void>()
  const setLive = (now: boolean): void => {
    if (now === live) return
    live = now
    for (const listener of liveListeners) listener()
  }

  const closePhones = (): void => {
    opening++
    if (!phones) return
    phones.source?.disconnect()
    phones.ctx.close().catch(() => {})
    phones = null
    setLive(false)
  }

  // The headphones never fall back to the system output: that is the room's, and what is
  // being cued must not reach the dance floor. A device that refuses leaves them silent.
  const openPhones = (id: string, stream: MediaStream): void => {
    const mine = ++opening
    const second = new AudioContext({ latencyHint: 'interactive' })
    const opened = { ctx: second, source: null as AudioNode | null }
    phones = opened
    if (ctx.state !== 'running') second.suspend().catch(() => {})
    ;(second as AudioContext & AudioSink).setSinkId(id).then(
      () => {
        if (mine !== opening) return
        opened.source = second.createMediaStreamSource(stream)
        opened.source.connect(second.destination)
        setLive(true)
      },
      () => {
        if (mine === opening) closePhones()
      },
    )
  }

  // Chromium does not reroute a context whose device vanished, so presence decides: gone, the
  // context is closed; back, it is made again.
  const follow = (id: string, stream: MediaStream): void => {
    const devices = navigator.mediaDevices
    if (!devices) return
    const check = (): void => {
      const mine = ++checking
      devices
        .enumerateDevices()
        .then((all) => {
          if (mine !== checking || listening?.check !== check) return
          const present = all.some((d) => d.kind === 'audiooutput' && d.deviceId === id)
          if (present && !phones) openPhones(id, stream)
          if (!present && phones) closePhones()
        })
        .catch(() => {})
    }
    devices.addEventListener('devicechange', check)
    listening = { devices, check }
  }

  // A splitter takes its channels as they come, so a mono room (one deck playing a mono file)
  // would leave its right channel silent on the interface, where the system output spreads it
  // to both. A two-channel gain read as speakers spreads it first, as strip.spread does.
  const stereo = (): GainNode => {
    const spread = ctx.createGain()
    spread.channelCount = 2
    spread.channelCountMode = 'explicit'
    spread.channelInterpretation = 'speakers'
    return spread
  }

  const unroute = (): void => {
    master.disconnect()
    level.disconnect()
    for (const node of routed) node.disconnect()
    routed = []
    destination.channelCount = before.channelCount
    destination.channelCountMode = before.channelCountMode
    destination.channelInterpretation = before.channelInterpretation
    listening?.devices.removeEventListener('devicechange', listening.check)
    listening = null
    closePhones()
  }

  const route = (output: HeadphonesOutput | null): void => {
    unroute()
    setLive(
      output?.kind === 'split' || (output?.kind === 'channels' && destination.maxChannelCount >= 4),
    )
    if (output?.kind === 'channels' && destination.maxChannelCount >= 4) {
      destination.channelCount = 4
      destination.channelCountMode = 'explicit'
      destination.channelInterpretation = 'discrete'
      const merger = ctx.createChannelMerger(4)
      const roomSpread = stereo()
      const phonesSpread = stereo()
      const roomLR = ctx.createChannelSplitter(2)
      const phonesLR = ctx.createChannelSplitter(2)
      master.connect(roomSpread).connect(roomLR)
      roomLR.connect(merger, 0, 0)
      roomLR.connect(merger, 1, 1)
      master.connect(room)
      level.connect(phonesSpread).connect(phonesLR)
      phonesLR.connect(merger, 0, 2)
      phonesLR.connect(merger, 1, 3)
      merger.connect(destination)
      routed = [merger, roomSpread, phonesSpread, roomLR, phonesLR]
      return
    }
    if (output?.kind === 'split') {
      destination.channelCount = 2
      destination.channelCountMode = 'explicit'
      destination.channelInterpretation = 'discrete'
      // Each input of a merger is one channel, and a merger reads as speakers by default, so a
      // stereo signal into it is mixed down to (L + R) / 2 and neither side loses half the track.
      const merger = ctx.createChannelMerger(2)
      master.connect(merger, 0, 0)
      master.connect(room)
      level.connect(merger, 0, 1)
      merger.connect(destination)
      routed = [merger]
      return
    }
    master.connect(destination)
    if (output?.kind !== 'device') return
    const stream = ctx.createMediaStreamDestination()
    master.connect(room)
    level.connect(stream)
    routed = [stream]
    follow(output.id, stream.stream)
    openPhones(output.id, stream.stream)
  }

  return {
    input: (which) => taps[which],
    setCue: (which, on) => {
      taps[which].gain.value = on ? 1 : 0
    },
    setMix,
    setLevel: (value) => {
      level.gain.value = value
    },
    route,
    live: () => live,
    onLive: (listener) => {
      liveListeners.add(listener)
      return () => {
        liveListeners.delete(listener)
      }
    },
    suspend: () => {
      phones?.ctx.suspend().catch(() => {})
    },
    resume: () => {
      phones?.ctx.resume().catch(() => {})
    },
    dispose: () => {
      unroute()
      liveListeners.clear()
      for (const node of [taps.a, taps.b, cue, room]) node.disconnect()
    },
  }
}
