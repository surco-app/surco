import {
  type Clock,
  contextNow,
  DECLICK_SEC,
  moved,
  positionAt,
  startLeadSec,
  startTime,
  voiceKind,
} from './deckClock'
import type { DeckPcm } from './loadDeckPcm'
import { createStretch } from './stretch'

export interface DeckVoice {
  // Where the deck is at the instant a change made now is heard: what both decks are read at, so
  // one placed from the other's reading lands in its beat.
  currentTime: number
  // Where the sound is now, for drawing: a change not heard yet does not show.
  readonly soundingTime: number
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
export { DECLICK_SEC }
// The stretcher holds this much around the playhead instead of a second whole copy of the track.
export const WINDOW_SEC = { ahead: 30, behind: 5 }
// Whole chunks keep the window within 40 s and let dropBuffers free exactly what was asked.
const CHUNK_SEC = 1
const REFILL_MS = 1000

type Loop = { start: number; end: number }

type Point = { t: number; v: number }
// Ramps from `from` through the points given, in order.
type Level = (from: number, ...to: Point[]) => void

// A ramp runs from the event before it, and Chromium's cancelAndHoldAtTime holds nothing when no
// event follows its time: a fade put after one that ended seconds before ramped from that end,
// and the deck dropped to near silence the moment it was scheduled. Every change is anchored at
// its start with the level the gain has there, counted from what was scheduled on it.
function level(gain: GainNode): Level {
  let points: Point[] = [{ t: 0, v: gain.gain.value }]
  const at = (t: number): number => {
    const i = points.findLastIndex((p) => p.t <= t)
    if (i < 0) return points[0].v
    const [a, b] = [points[i], points[i + 1]]
    return b ? a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t) : a.v
  }
  return (from, ...to) => {
    const v = at(from)
    gain.gain.cancelAndHoldAtTime(from)
    gain.gain.setValueAtTime(v, from)
    for (const p of to) gain.gain.linearRampToValueAtTime(p.v, p.t)
    points = [...points.filter((p) => p.t < from).slice(-1), { t: from, v }, ...to]
  }
}

export async function createDeckVoice(ctx: AudioContext, pcm: DeckPcm): Promise<DeckVoice> {
  const stretch = await createStretch(ctx)
  // Played as decoded, never copied. The buffer may run past the track into room never
  // written: the deck ends at the frames that came, and the plain source never gets there.
  const { buffer, frames: length } = pcm
  const rate = buffer.sampleRate
  const duration = length / rate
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
  const ahead = (): number => contextNow(ctx) + startLeadSec(ctx)
  plainGain.connect(out)
  lockedGain.connect(out)
  stretch.node.connect(lockedGain)
  const plainLevel = level(plainGain)
  const lockedLevel = level(lockedGain)

  let clock: Clock = { pos: 0, at: ctx.currentTime, rate: 1, running: false }
  let keyLock = true
  let loop: Loop | null = null
  // The clocks set ahead of the context, each with its loop, from the one being heard on: what
  // is drawn reads the one whose time has come.
  let heard: { clock: Clock; loop: Loop | null }[] = [{ clock, loop }]
  const set = (next: Clock): void => {
    clock = next
    const now = ctx.currentTime
    const from = heard.findLastIndex((h) => h.clock.at <= now)
    heard = [...heard.slice(Math.max(0, from)), { clock, loop }]
  }
  let plain: AudioBufferSourceNode | null = null
  let marker: ConstantSourceNode | null = null
  let refilling: ReturnType<typeof setInterval> | undefined
  // Track sample at the worklet's buffer time 0, and the track samples it holds. Its buffers
  // can only grow at the end, so a jump outside them puts a new window after them, on a new base.
  let base = 0
  let heldFrom = 0
  let heldTo = 0
  // The windows jumps left behind, oldest first: where each ends in buffer samples, and the
  // context time from which nothing reads it any more. Each is heard until the jump after it is,
  // however briefly (a scrub jumps on every mouse move), and no longer.
  let stale: { to: number; after: number }[] = []
  const dropStale = (): void => {
    const now = contextNow(ctx)
    const done = stale.findLastIndex((s) => s.after <= now)
    if (done < 0) return
    void stretch.dropBuffers(stale[done].to / ctx.sampleRate)
    stale = stale.slice(done + 1)
  }

  // Wrapped before it is clamped: a loop near the end goes round past the track's length.
  const placeAt = (c: Clock, l: Loop | null, at: number): number => {
    const p = positionAt(c, at, Number.POSITIVE_INFINITY)
    const wrapped = l && p >= l.end ? l.start + ((p - l.start) % (l.end - l.start)) : p
    return Math.min(duration, wrapped)
  }
  const here = (at = ahead()): number => placeAt(clock, loop, at)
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
    dropStale()
    if (reset) {
      // What sounds now goes on reading the old window until the jump is heard, a start lead on
      // (one more for a start moved to a fresh reading): dropped at once, those milliseconds read
      // the old place out of the new window's audio. Paused too: the stop it fades out into is
      // no further off.
      const end = heldTo - base
      stale.push({ to: end, after: ahead() + startLeadSec(ctx) })
      base = from - end
      heldFrom = heldTo = from
    }
    while (heldTo < to) {
      const end = Math.min(length, heldTo + chunk)
      void stretch.addBuffers([left.slice(heldTo, end), right.slice(heldTo, end)])
      heldTo = end
    }
    const dropTo = base + Math.floor((from - base) / chunk) * chunk
    // Buffers go from the front: trimming this window would take the ones still sounding with it.
    if (dropTo > heldFrom && stale.length === 0) {
      heldFrom = dropTo
      void stretch.dropBuffers((dropTo - base) / ctx.sampleRate)
    }
    dropStale()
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

  // Never from before the context's time: what is rendered can no longer be faded.
  const fadeFrom = (when: number): number => Math.max(ctx.currentTime, when - DECLICK_SEC)
  const fadeOut = (gain: Level, when: number): void => gain(fadeFrom(when), { t: when, v: 0 })
  // From silence or from other audio alike: whatever sounds, the voice crossed out mid-fade too,
  // fades out into `when` and the new audio fades in from it, starting on its sample.
  const start = (when: number): void => {
    const locked = kind() === 'locked'
    const [on, off] = locked ? [lockedLevel, plainLevel] : [plainLevel, lockedLevel]
    fadeOut(off, when)
    on(fadeFrom(when), { t: when, v: 0 }, { t: when + DECLICK_SEC, v: 1 })
    if (locked) startLocked(when)
    else startPlain(when)
  }

  const fade = (gain: Level, to: number, when: number): void =>
    gain(when, { t: when + CROSSFADE_SEC, v: to })
  const swap = (now: number): void => {
    if (kind() === 'locked') {
      startLocked(now)
      stopPlain(now + CROSSFADE_SEC)
      fade(lockedLevel, 1, now)
      fade(plainLevel, 0, now)
    } else {
      startPlain(now)
      stopLocked(now + CROSSFADE_SEC)
      fade(plainLevel, 1, now)
      fade(lockedLevel, 0, now)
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
      set(moved(clock, at, { pos: duration, running: false }))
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
    when: number,
    next: Partial<Pick<Clock, 'pos' | 'rate'>>,
    apply: (was: 'plain' | 'locked') => void,
  ): void => {
    const was = kind()
    set(moved(clock, when, { pos: here(when), ...next }))
    apply(was)
    if (clock.running) arm(when)
  }

  refill()

  const voice: DeckVoice = {
    get currentTime() {
      return here()
    },
    // A playing deck runs on where it was until a change is heard; a stopped one sounds nowhere,
    // so it shows the newest place at once, held there until a start set on it is heard.
    get soundingTime() {
      const now = contextNow(ctx)
      const h = heard.findLast((e) => e.clock.at <= now) ?? heard[0]
      if (h.clock.running) return placeAt(h.clock, h.loop, now)
      const last = heard[heard.length - 1]
      return placeAt(last.clock, last.loop, Math.max(now, last.clock.at))
    },
    set currentTime(t: number) {
      const when = startTime(ctx)
      change(when, { pos: Math.max(0, Math.min(duration, t)) }, () => {
        refill()
        if (clock.running) start(when)
      })
    },
    get playbackRate() {
      return clock.rate
    },
    set playbackRate(r: number) {
      if (r === clock.rate) return
      const when = startTime(ctx)
      change(when, { rate: r }, (was) => {
        if (!clock.running) return
        if (kind() !== was) swap(when)
        else if (was === 'locked') startLocked(when)
        else plain?.playbackRate.setValueAtTime(r, when)
      })
    },
    get preservesPitch() {
      return keyLock
    },
    set preservesPitch(on: boolean) {
      if (on === keyLock) return
      const when = startTime(ctx)
      change(when, {}, (was) => {
        keyLock = on
        if (clock.running && kind() !== was) swap(when)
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
      const when = startTime(ctx)
      // Like the media element the hook was written against, a voice that ran out starts over.
      set(moved(clock, when, { pos: clock.pos >= duration ? 0 : clock.pos, running: true }))
      refill()
      start(when)
      arm(when)
      refilling = setInterval(() => {
        if (!refill() || kind() !== 'locked') return
        const at = startTime(ctx)
        set(moved(clock, at, { pos: here(at) }))
        start(at)
      }, REFILL_MS)
      return Promise.resolve()
    },
    pause() {
      if (!clock.running) return
      const when = startTime(ctx)
      set(moved(clock, when, { pos: here(when), running: false }))
      // Both: a pause inside a swap's crossfade finds both sounding.
      fadeOut(plainLevel, when)
      fadeOut(lockedLevel, when)
      halt(when)
    },
    setLoop(next) {
      const when = startTime(ctx)
      change(when, {}, () => {
        loop = next
        const pos = clock.pos
        set(moved(clock, when, { pos: here(when) }))
        refill()
        if (!clock.running) return
        if (clock.pos !== pos) {
          start(when)
          return
        }
        if (plain) {
          plain.loop = !!next
          if (next) {
            plain.loopStart = next.start
            plain.loopEnd = next.end
          }
        }
        if (kind() === 'locked') startLocked(when)
      })
    },
    output: out,
    dispose() {
      const now = ctx.currentTime
      set(moved(clock, now, { pos: here(), running: false }))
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
