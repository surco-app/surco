import {
  type Clock,
  contextNow,
  DECLICK_SEC,
  heardNow,
  moved,
  positionAt,
  startLeadSec,
  startTime,
  LOCK_BAND,
  LOCK_HOLD_SEC,
  voiceKind,
} from './deckClock'
import type { DeckPcm, FillingPcm } from './loadDeckPcm'
import { createStretch, type Stretch } from './stretch'
import { createStretchWindow } from './stretchWindow'

export interface DeckVoice {
  // Where the deck is at the instant a change made now is heard: what both decks are read at, so
  // one placed from the other's reading lands in its beat.
  currentTime: number
  // Where the sound is now, for drawing: a change not heard yet does not show.
  readonly soundingTime: number
  playbackRate: number
  // The deck's own tempo as a rate: its fader, or for a synced follower the tempo it is matched
  // to, without sync's per-beat ratio and bend. It alone picks the voice: sync's rate on an
  // exactly matched pair lands on 1 on some beats and off it on others, and choosing by it ran a
  // crossfade and a stretcher start every few beats, right after the kick.
  tempo: number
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
  // Why the voice cannot hold the key though its track is in memory: the stretcher could not be
  // made. It plays plain, at the tempo asked, the pitch moving with it.
  readonly noKeyLock: Error | null
  // Lets go of everything, and says from what context time the voice is silent: whatever it
  // feeds is to stay connected until then.
  dispose(): number
}

export const CROSSFADE_SEC = 0.02
export { DECLICK_SEC }

const REFILL_MS = 1000
// A jump gives the stretcher only the seconds it sounds before the next refill, and a playing
// deck's refill comes at whatever phase PLAY set: a moment after the last jump the window is
// filled anyway, so a busy main thread cannot run it dry. Each jump restarts the wait, so a
// scrub's moves are still fed only what they sound.
const TOP_UP_MS = 150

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

export async function createDeckVoice(
  ctx: AudioContext,
  pcm: DeckPcm | FillingPcm,
): Promise<DeckVoice> {
  // The stretcher is a worklet and its WASM, which the plain voice needs neither of: one that
  // cannot be made costs the deck its key lock, not its sound.
  let stretch: Stretch | null = null
  let noKeyLock: Error | null = null
  try {
    stretch = await createStretch(ctx)
  } catch (e) {
    noKeyLock = e instanceof Error ? e : new Error(String(e))
  }
  // Played as decoded, never copied, and while it is still decoded into. The buffer may run past
  // the track into room never written: the deck ends at the frames that came, and the plain
  // source never gets there. Where they end is known once the decode is done: until then the
  // track lasts the room, and nothing ends it.
  const { buffer } = pcm
  const rate = buffer.sampleRate
  const filling = 'whole' in pcm ? pcm : null
  const decoded = (): boolean => !filling || filling.done
  const duration = (): number => (decoded() ? pcm.frames : buffer.length) / rate
  let disposed = false
  // A decode behind the deck playing it is said once: it never happens in practice.
  let behind = false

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
  stretch?.node.connect(lockedGain)
  const plainLevel = level(plainGain)
  const lockedLevel = level(lockedGain)

  let clock: Clock = { pos: 0, at: ctx.currentTime, rate: 1, running: false }
  let keyLock = true
  let tempo = 1
  // At a tempo of 1, whether the rate handed to the voice is off 1 by more than an ear lets by,
  // and from when, in context time, it has been back near 1 (see LOCK_BAND).
  let offOne = false
  let backSince: number | null = null
  let settling: ReturnType<typeof setTimeout> | undefined
  let loop: Loop | null = null
  // The clocks set ahead of the context, each with its loop, from the one being heard on: what
  // is drawn reads the one whose time has come.
  let heard: { clock: Clock; loop: Loop | null }[] = [{ clock, loop }]
  const set = (next: Clock): void => {
    clock = next
    // What the drawing reads: the instant now heard. Pruned at the context's own time, a start
    // rendered but not heard yet was dropped and the deck drawn before it.
    const now = heardNow(ctx)
    // A suspended context's time stands still, so none of the places a scrub sets while the
    // mixer rests is ever heard: only the newest is drawn, and each move would be kept.
    const from =
      ctx.state === 'running' ? heard.findLastIndex((h) => h.clock.at <= now) : heard.length - 1
    heard = [...heard.slice(Math.max(0, from)), { clock, loop }]
  }
  let plain: AudioBufferSourceNode | null = null
  let marker: ConstantSourceNode | null = null
  let refilling: ReturnType<typeof setInterval> | undefined
  let topping: ReturnType<typeof setTimeout> | undefined
  const held =
    stretch &&
    createStretchWindow(ctx, stretch, {
      left: buffer.getChannelData(0),
      right: buffer.getChannelData(1),
      rate,
      length: () => pcm.frames,
      done: decoded,
    })

  // Wrapped before it is clamped: a loop near the end goes round past the track's length.
  const placeAt = (c: Clock, l: Loop | null, at: number): number => {
    const p = positionAt(c, at, Number.POSITIVE_INFINITY)
    const wrapped = l && p >= l.end ? l.start + ((p - l.start) % (l.end - l.start)) : p
    return Math.min(duration(), wrapped)
  }
  const here = (at = ahead()): number => placeAt(clock, loop, at)
  const kind = (): 'plain' | 'locked' => voiceKind(keyLock && !!stretch, tempo, offOne)

  const refill = (): boolean => {
    const reset = held?.refill(here(), loop) ?? false
    if (reset) {
      clearTimeout(topping)
      topping = setTimeout(keepUp, TOP_UP_MS)
    }
    return reset
  }
  // A window started afresh under a playing stretcher is read from where the deck is now.
  const keepUp = (): void => {
    const sounding = here()
    if (!decoded() && !behind && clock.running && sounding * rate > pcm.frames) {
      behind = true
      window.api.logError(
        `mix deck: a decode fell behind its deck, decoded to ${(pcm.frames / rate).toFixed(1)} s with the deck at ${sounding.toFixed(1)} s`,
      )
    }
    if (!refill() || !clock.running || kind() !== 'locked') return
    const at = startTime(ctx)
    set(moved(clock, at, { pos: here(at) }))
    start(at)
  }

  const startLocked = (when: number): void => {
    if (!stretch || !held) return
    stretch.schedule({
      output: when,
      active: true,
      input: held.bufferSec(clock.pos),
      rate: clock.rate * scale,
      semitones,
      loopStart: loop ? held.bufferSec(loop.start) : 0,
      loopEnd: loop ? held.bufferSec(loop.end) : 0,
    })
  }
  const stopLocked = (when: number): void => stretch?.schedule({ output: when, active: false })

  // A swap crossing out of the plain voice leaves its source playing to the crossfade's end: a
  // swap back before then would sound it with the new one, the same audio twice. It is only
  // ever stopped sooner: a stop moved later would sound it again past a pause's fade.
  let fading: { source: AudioBufferSourceNode; end: number } | null = null
  const stopPlain = (when: number): void => {
    plain?.stop(when)
    plain = null
  }
  const startPlain = (when: number): void => {
    stopPlain(when)
    if (fading && when < fading.end) fading.source.stop(when)
    fading = null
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
      fading = plain && { source: plain, end: now + CROSSFADE_SEC }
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
    if (!decoded() || !clock.running || loop || clock.rate <= 0) return
    const m = ctx.createConstantSource()
    m.offset.value = 0
    m.connect(out)
    m.onended = () => {
      if (marker !== m) return
      const at = ctx.currentTime
      set(moved(clock, at, { pos: duration(), running: false }))
      halt(at)
      voice.onended?.()
    }
    m.start(now)
    m.stop(now + (duration() - clock.pos) / clock.rate)
    marker = m
  }

  const halt = (now: number): void => {
    stopPlain(now)
    stopLocked(now)
    disarm()
    clearInterval(refilling)
  }

  // The plain voice comes back at the instant the hold ends: a change made at or after it finds
  // the rate settled, unless it takes the rate off 1 again itself, which keeps the stretcher on
  // rather than hand the plain voice a moment it gives straight back. The clock is counted up to
  // that instant first: the plain source starts from where the deck is then, not from where it
  // was at the last change, a hold or more behind.
  const settleBy = (when: number, rate = clock.rate): void => {
    if (backSince === null || when < backSince + LOCK_HOLD_SEC) return
    if (Math.abs(rate - 1) > LOCK_BAND) return
    const was = kind()
    offOne = false
    backSince = null
    clearTimeout(settling)
    if (!clock.running || kind() === was) return
    set(moved(clock, when, { pos: here(when) }))
    swap(when)
  }
  // The rate a nudge or sync left near 1 may change no more: once the hold's end is as near as
  // the start lead, the plain voice is set to come back then, or at the first instant it still
  // can if the page came late. Never sooner: a change set ahead of the ones the page goes on making
  // would have them count the deck's place back from it.
  const settleSoon = (): void => {
    clearTimeout(settling)
    if (backSince === null) return
    const end = backSince + LOCK_HOLD_SEC
    const wait = (end - startTime(ctx)) * 1000
    if (wait > 0) settling = setTimeout(settleSoon, wait)
    else change(Math.max(end, startTime(ctx)), {}, () => {})
  }
  const follow = (r: number, when: number): void => {
    if (Math.abs(r - 1) > LOCK_BAND) {
      offOne = true
      backSince = null
      clearTimeout(settling)
    } else if (offOne && backSince === null) {
      backSince = when
      settleSoon()
    }
  }

  // Every change of rate, key lock, place or loop counts the position up to now first, so the
  // clock only ever extrapolates over a stretch played at one rate.
  const change = (
    when: number,
    next: Partial<Pick<Clock, 'pos' | 'rate'>>,
    apply: (was: 'plain' | 'locked') => void,
  ): void => {
    settleBy(when, next.rate)
    const was = kind()
    set(moved(clock, when, { pos: here(when), ...next }))
    apply(was)
    if (clock.running) arm(when)
  }

  void filling?.whole.then(() => {
    if (disposed || !clock.running) return
    const at = startTime(ctx)
    set(moved(clock, at, { pos: here(at) }))
    arm(at)
  })

  refill()

  const voice: DeckVoice = {
    get currentTime() {
      return here()
    },
    // A playing deck runs on where it was until a change is heard; a stopped one sounds nowhere,
    // so it shows the newest place at once, held there until a start set on it is heard. Not past
    // that start: a pause right after it is heard later, and shown first the deck stepped back.
    get soundingTime() {
      const now = heardNow(ctx)
      const i = Math.max(
        0,
        heard.findLastIndex((e) => e.clock.at <= now),
      )
      const h = heard[i]
      if (h.clock.running) return placeAt(h.clock, h.loop, now)
      const next = heard.slice(i + 1)
      const shown = next.find((e) => e.clock.running) ?? next.at(-1) ?? h
      return placeAt(shown.clock, shown.loop, Math.max(now, shown.clock.at))
    },
    set currentTime(t: number) {
      const when = startTime(ctx)
      change(when, { pos: Math.max(0, Math.min(duration(), t)) }, () => {
        refill()
        if (clock.running) start(when)
      })
    },
    get playbackRate() {
      return clock.rate
    },
    // A grid with two beats on one instant gives sync a tempo of 0/0: no rate the clock can count.
    set playbackRate(r: number) {
      if (r === clock.rate || !Number.isFinite(r)) return
      const when = startTime(ctx)
      change(when, { rate: r }, (was) => {
        follow(r, when)
        if (!clock.running) return
        if (kind() !== was) swap(when)
        else if (was === 'locked') startLocked(when)
        else plain?.playbackRate.setValueAtTime(r, when)
      })
    },
    get tempo() {
      return tempo
    },
    set tempo(t: number) {
      if (t === tempo || !Number.isFinite(t)) return
      const when = startTime(ctx)
      change(when, {}, (was) => {
        tempo = t
        // A tempo that comes to 1 with the rate at it, the fader back at 0, plays plain at once.
        offOne = Math.abs(clock.rate - 1) > LOCK_BAND
        backSince = null
        clearTimeout(settling)
        if (clock.running && kind() !== was) swap(when)
      })
    },
    get preservesPitch() {
      return keyLock && !!stretch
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
    get duration() {
      return duration()
    },
    onended: null,
    onerror: null,
    play() {
      if (clock.running) return Promise.resolve()
      const when = startTime(ctx)
      settleBy(when)
      // Like the media element the hook was written against, a voice that ran out starts over.
      set(moved(clock, when, { pos: clock.pos >= duration() ? 0 : clock.pos, running: true }))
      refill()
      start(when)
      arm(when)
      refilling = setInterval(keepUp, REFILL_MS)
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
      // The source takes a write at once, while the clock counts the old loop up to `when`: an
      // out falling in between goes round on the clock and not on the source, a loop's length
      // off. Then the source is started again at `when`, where the clock has it. Only a plain
      // source with a loop that really changes: the restart dips the sound at the loop's in, and
      // the same loop again, or the stretcher told the change at `when`, go round right as they are.
      const now = contextNow(ctx)
      const same = loop?.start === next?.start && loop?.end === next?.end
      const wraps =
        !!loop &&
        !same &&
        kind() === 'plain' &&
        clock.running &&
        placeAt(clock, loop, now) + (when - now) * clock.rate >= loop.end
      change(when, {}, () => {
        loop = next
        const pos = clock.pos
        set(moved(clock, when, { pos: here(when) }))
        refill()
        if (!clock.running) return
        if (clock.pos !== pos || wraps) {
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
    noKeyLock,
    // Loading over a playing deck, or leaving the player mid-play, cut the waveform wherever it
    // stood: the voice fades out into a stop a lead ahead, as a pause does, and is cut from the
    // graph once that is heard. A context not running renders nothing to click.
    dispose() {
      disposed = true
      const running = ctx.state === 'running'
      const when = running ? startTime(ctx) : ctx.currentTime
      const last = plain
      if (running) {
        fadeOut(plainLevel, when)
        fadeOut(lockedLevel, when)
      }
      halt(when)
      clearTimeout(topping)
      clearTimeout(settling)
      held?.dispose()
      const cut = (): void => {
        last?.disconnect()
        plainGain.disconnect()
        lockedGain.disconnect()
        out.disconnect()
        stretch?.dispose()
      }
      // A start lead on: the main thread reads the context up to a callback behind.
      if (running) setTimeout(cut, (when - contextNow(ctx) + startLeadSec(ctx)) * 1000)
      else cut()
      return when
    },
  }
  return voice
}
