import { type Clock, moved, positionAt, voiceKind } from './deckClock'
import { createStretch } from './stretch'

export interface DeckVoice {
  currentTime: number
  playbackRate: number
  preservesPitch: boolean
  readonly paused: boolean
  readonly duration: number
  onended: (() => void) | null
  // The file failing after the voice was built; a voice decoded in memory never reads it again.
  onerror: ((error: Error) => void) | null
  play(): Promise<void>
  pause(): void
  setLoop(loop: { start: number; end: number } | null): void
  readonly output: AudioNode
  dispose(): void
}

export const CROSSFADE_SEC = 0.02
// The stretcher holds this much around the playhead instead of a second whole copy of the track.
export const WINDOW_SEC = { ahead: 30, behind: 5 }
// Whole chunks keep the window within 40 s and let dropBuffers free exactly what was asked.
const CHUNK_SEC = 1
const REFILL_MS = 1000

type Loop = { start: number; end: number }

export async function createDeckVoice(
  ctx: AudioContext,
  pcm: { left: Float32Array; right: Float32Array; sampleRate: number },
): Promise<DeckVoice> {
  const stretch = await createStretch(ctx)
  const length = pcm.left.length
  const rate = pcm.sampleRate
  const duration = length / rate
  const buffer = ctx.createBuffer(2, length, rate)
  buffer.copyToChannel(pcm.left as Float32Array<ArrayBuffer>, 0)
  buffer.copyToChannel(pcm.right as Float32Array<ArrayBuffer>, 1)
  const left = buffer.getChannelData(0)
  const right = buffer.getChannelData(1)

  // The worklet counts its buffers in samples at the context's rate. A file at another rate
  // is fed as it is: positions and rate are scaled into that count and the pitch it would
  // then be heard at is shifted back.
  const scale = rate / ctx.sampleRate
  const semitones = 12 * Math.log2(scale)

  const out = ctx.createGain()
  const plainGain = ctx.createGain()
  const lockedGain = ctx.createGain()
  plainGain.connect(out)
  lockedGain.connect(out)
  stretch.node.connect(lockedGain)

  let clock: Clock = { pos: 0, at: ctx.currentTime, rate: 1, running: false }
  let keyLock = true
  let loop: Loop | null = null
  let plain: AudioBufferSourceNode | null = null
  let marker: ConstantSourceNode | null = null
  let refilling: ReturnType<typeof setInterval> | undefined
  // Track sample at the worklet's buffer time 0, and the track samples it holds. Its buffers
  // can only grow at the end, so a jump outside them starts it again from a new base.
  let base = 0
  let heldFrom = 0
  let heldTo = 0

  // Wrapped before it is clamped: a loop near the end goes round past the track's length.
  const here = (): number => {
    const p = positionAt(clock, ctx.currentTime, Number.POSITIVE_INFINITY)
    const wrapped =
      loop && p >= loop.end ? loop.start + ((p - loop.start) % (loop.end - loop.start)) : p
    return Math.min(duration, wrapped)
  }
  const kind = (): 'plain' | 'locked' => voiceKind(keyLock, clock.rate)
  const bufferSec = (sec: number): number => (sec * rate - base) / ctx.sampleRate

  const refill = (): boolean => {
    const pos = Math.round(here() * rate)
    const from = Math.max(
      0,
      Math.round((loop ? Math.min(loop.start, here()) : here()) * rate) - WINDOW_SEC.behind * rate,
    )
    const to = Math.min(length, pos + WINDOW_SEC.ahead * rate)
    const chunk = CHUNK_SEC * rate
    const reset = from < heldFrom || from > heldTo
    if (reset) {
      void stretch.dropBuffers()
      base = heldFrom = heldTo = from
    }
    while (heldTo < to) {
      const end = Math.min(length, heldTo + chunk)
      void stretch.addBuffers([left.slice(heldTo, end), right.slice(heldTo, end)])
      heldTo = end
    }
    const dropTo = base + Math.floor((from - base) / chunk) * chunk
    if (dropTo > heldFrom) {
      heldFrom = dropTo
      void stretch.dropBuffers((dropTo - base) / ctx.sampleRate)
    }
    return reset
  }

  const startLocked = (when: number): void =>
    stretch.schedule({
      output: when,
      active: true,
      input: bufferSec(clock.pos),
      rate: clock.rate * scale,
      semitones,
      loopStart: loop ? bufferSec(loop.start) : 0,
      loopEnd: loop ? bufferSec(loop.end) : 0,
    })
  const stopLocked = (when: number): void => stretch.schedule({ output: when, active: false })

  const stopPlain = (when: number): void => {
    plain?.stop(when)
    plain = null
  }
  const startPlain = (when: number): void => {
    stopPlain(when)
    plain = ctx.createBufferSource()
    plain.buffer = buffer
    plain.playbackRate.value = clock.rate
    if (loop) {
      plain.loop = true
      plain.loopStart = loop.start
      plain.loopEnd = loop.end
    }
    plain.connect(plainGain)
    plain.start(when, clock.pos)
  }

  const start = (now: number): void => {
    const locked = kind() === 'locked'
    for (const [gain, on] of [
      [plainGain, !locked],
      [lockedGain, locked],
    ] as const) {
      gain.gain.cancelScheduledValues(now)
      gain.gain.setValueAtTime(on ? 1 : 0, now)
    }
    if (locked) startLocked(now)
    else startPlain(now)
  }

  const fade = (gain: GainNode, to: number, now: number): void => {
    gain.gain.cancelAndHoldAtTime(now)
    gain.gain.linearRampToValueAtTime(to, now + CROSSFADE_SEC)
  }
  const swap = (now: number): void => {
    if (kind() === 'locked') {
      startLocked(now)
      stopPlain(now + CROSSFADE_SEC)
      fade(lockedGain, 1, now)
      fade(plainGain, 0, now)
    } else {
      startPlain(now)
      stopLocked(now + CROSSFADE_SEC)
      fade(plainGain, 1, now)
      fade(lockedGain, 0, now)
    }
  }

  const disarm = (): void => {
    if (!marker) return
    marker.onended = null
    // Left to its old end it would run on silently; the hook moves the rate on every sync bend.
    marker.stop()
    marker.disconnect()
    marker = null
  }
  // The stretcher has no ended event, and a timer would run on while the context sleeps: a
  // silent source stopped at the end in context time ends exactly when the track does.
  const arm = (now: number): void => {
    disarm()
    if (!clock.running || loop || clock.rate <= 0) return
    const m = ctx.createConstantSource()
    m.offset.value = 0
    m.connect(out)
    m.onended = () => {
      if (marker !== m) return
      const at = ctx.currentTime
      clock = moved(clock, at, { pos: duration, running: false })
      halt(at)
      voice.onended?.()
    }
    m.start(now)
    m.stop(now + (duration - clock.pos) / clock.rate)
    marker = m
  }

  const halt = (now: number): void => {
    stopPlain(now)
    stopLocked(now)
    disarm()
    clearInterval(refilling)
  }

  // Every change of rate, key lock, place or loop counts the position up to now first, so the
  // clock only ever extrapolates over a stretch played at one rate.
  const change = (
    now: number,
    next: Partial<Pick<Clock, 'pos' | 'rate'>>,
    apply: (was: 'plain' | 'locked') => void,
  ): void => {
    const was = kind()
    clock = moved(clock, now, { pos: here(), ...next })
    apply(was)
    if (clock.running) arm(now)
  }

  refill()

  const voice: DeckVoice = {
    get currentTime() {
      return here()
    },
    set currentTime(t: number) {
      const now = ctx.currentTime
      change(now, { pos: Math.max(0, Math.min(duration, t)) }, () => {
        refill()
        if (clock.running) start(now)
      })
    },
    get playbackRate() {
      return clock.rate
    },
    set playbackRate(r: number) {
      if (r === clock.rate) return
      const now = ctx.currentTime
      change(now, { rate: r }, (was) => {
        if (!clock.running) return
        if (kind() !== was) swap(now)
        else if (was === 'locked') startLocked(now)
        else if (plain) plain.playbackRate.value = r
      })
    },
    get preservesPitch() {
      return keyLock
    },
    set preservesPitch(on: boolean) {
      if (on === keyLock) return
      const now = ctx.currentTime
      change(now, {}, (was) => {
        keyLock = on
        if (clock.running && kind() !== was) swap(now)
      })
    },
    get paused() {
      return !clock.running
    },
    duration,
    onended: null,
    onerror: null,
    play() {
      if (clock.running) return Promise.resolve()
      const now = ctx.currentTime
      // Like the media element the hook was written against, a voice that ran out starts over.
      clock = moved(clock, now, { pos: clock.pos >= duration ? 0 : clock.pos, running: true })
      refill()
      start(now)
      arm(now)
      refilling = setInterval(() => {
        if (!refill() || kind() !== 'locked') return
        const at = ctx.currentTime
        clock = moved(clock, at, { pos: here() })
        startLocked(at)
      }, REFILL_MS)
      return Promise.resolve()
    },
    pause() {
      if (!clock.running) return
      const now = ctx.currentTime
      clock = moved(clock, now, { pos: here(), running: false })
      halt(now)
    },
    setLoop(next) {
      const now = ctx.currentTime
      change(now, {}, () => {
        loop = next
        const pos = clock.pos
        clock = moved(clock, now, { pos: here() })
        refill()
        if (!clock.running) return
        if (clock.pos !== pos) {
          start(now)
          return
        }
        if (plain) {
          plain.loop = !!next
          if (next) {
            plain.loopStart = next.start
            plain.loopEnd = next.end
          }
        }
        if (kind() === 'locked') startLocked(now)
      })
    },
    output: out,
    dispose() {
      const now = ctx.currentTime
      clock = moved(clock, now, { pos: here(), running: false })
      const last = plain
      halt(now)
      last?.disconnect()
      plainGain.disconnect()
      lockedGain.disconnect()
      out.disconnect()
      stretch.dispose()
    },
  }
  return voice
}
