import { playheadSmoother } from '../playheadSmoother'
import { contextNow, heardNow, startLeadSec } from './deckClock'
import type { DeckVoice } from './deckVoice'

// 11 min at 44.1 kHz: 233 MB of stereo float. Counted in frames, as the decode is at the
// context's rate, which is the system device's (a chosen output is resampled from it), so a deck
// holds the same at every rate, up to about 606 s at 48 kHz and 303 s at 96 kHz. A longer track (a recorded set) streams through a
// media element.
export const MAX_VOICE_FRAMES = 660 * 44_100

type Loop = { start: number; end: number }

// The decks' old path behind the voice's surface, for a track too long to decode into memory.
// Ready once the element knows its duration, as a seek is only legal from then on.
export function createElementVoice(
  ctx: AudioContext,
  url: string,
  signal?: AbortSignal,
): Promise<DeckVoice> {
  const el = new Audio()
  // Web Audio outputs silence for media it may not read: CORS mode, set before the source, is
  // what lets it hear the file.
  el.crossOrigin = 'anonymous'
  // Chromium's own stretch is the only key lock an element has, and the decks do not trust it:
  // the pitch moves with the tempo.
  el.preservesPitch = false
  el.src = url
  const source = ctx.createMediaElementSource(el)

  // Taken afresh, as the memory voice takes it: a pair of the two kinds is read on one lead.
  const ahead = (): number => (el.paused ? 0 : startLeadSec(ctx) * el.playbackRate)
  let loop: Loop | null = null
  let frame: number | null = null
  // The element's time moves in steps of its audio callbacks; what is drawn moves evenly between
  // them. Every move the voice makes itself starts it again from the reading, a loop's turn too,
  // whose step back may be shorter than what reads as a jump.
  const shown = playheadSmoother()
  let released = false

  // Wrapped before the frame sends the element back: the place never reads past the loop's end.
  const wrapped = (t: number): number =>
    loop && t >= loop.end ? loop.start + ((t - loop.start) % (loop.end - loop.start)) : t

  const unwatch = (): void => {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
  }
  // The element cannot loop a region: each frame sends it back once past the loop's end, about
  // a frame (~16 ms) late at most, with the overshoot carried so the loop never slips off the
  // grid. Sample-exact looping needs the track decoded in memory, which is what this avoids.
  const watch = (): void => {
    if (frame !== null || !loop || el.paused) return
    frame = requestAnimationFrame(() => {
      frame = null
      if (!loop || el.paused) return
      if (el.currentTime >= loop.end) {
        el.currentTime = wrapped(el.currentTime)
        shown.reset()
      }
      watch()
    })
  }

  const letGo = (): void => {
    released = true
    unwatch()
    el.onloadedmetadata = null
    el.onerror = null
    el.onended = null
    el.pause()
    el.removeAttribute('src')
    el.load()
    source.disconnect()
  }
  const failure = (): Error =>
    new Error(`the media element could not read the file (code ${el.error?.code ?? '?'})`)

  const voice: DeckVoice = {
    // Playing, read one start lead on, as the memory voice reads, so sync holds a pair of the two
    // kinds on one instant, and written the same way, so a reading given back moves nothing.
    // Stopped, the element stands where it reads: PLAY sounds from there at once, a cue from the
    // cue itself.
    get currentTime() {
      return wrapped(el.currentTime + ahead())
    },
    set currentTime(t: number) {
      el.currentTime = Math.max(0, t - ahead())
      shown.reset()
    },
    // The element's time is what goes into the graph; the speakers play it one output latency
    // later, and the memory voice draws what they play: a pair of the two kinds draws one instant.
    get soundingTime() {
      if (el.paused) return wrapped(el.currentTime)
      const behind = (contextNow(ctx) - heardNow(ctx)) * el.playbackRate
      const at = shown.at(el.currentTime * 1000, performance.now(), el.playbackRate) / 1000
      const heard = at - behind
      if (loop && at >= loop.start && heard < loop.start) return heard + (loop.end - loop.start)
      return wrapped(Math.max(0, heard))
    },
    get playbackRate() {
      return el.playbackRate
    },
    // The element throws on a rate that is no number, as sync's 0/0 on a grid with two beats on
    // one instant: it plays on at the one it has.
    set playbackRate(r: number) {
      if (Number.isFinite(r)) el.playbackRate = r
    },
    // One voice and no key lock: the tempo picks nothing.
    tempo: 1,
    get preservesPitch() {
      return false
    },
    set preservesPitch(_on: boolean) {},
    get paused() {
      return el.paused
    },
    get duration() {
      return el.duration
    },
    onended: null,
    onerror: null,
    async play() {
      shown.reset()
      await el.play()
      watch()
    },
    // The element is moved on to where it was read, so the reading holds across the pause. Never
    // onto its end: an element standing there has ended, and PLAY starts it over from 0.
    pause() {
      unwatch()
      if (el.paused) return
      const end = Math.max(el.currentTime, el.duration - 1 / ctx.sampleRate)
      const at = Math.min(end, wrapped(el.currentTime + ahead()))
      el.pause()
      el.currentTime = at
    },
    setLoop(next) {
      loop = next
      if (next) watch()
      else unwatch()
    },
    output: source,
    noKeyLock: null,
    // The element stops the moment it is paused: there is no sound ahead to fade.
    dispose() {
      letGo()
      return ctx.currentTime
    },
  }

  return new Promise((resolve, reject) => {
    const abandon = (): void => {
      letGo()
      reject(signal?.reason ?? new Error('abandoned'))
    }
    if (signal?.aborted) {
      abandon()
      return
    }
    signal?.addEventListener('abort', abandon, { once: true })
    el.onloadedmetadata = () => {
      signal?.removeEventListener('abort', abandon)
      el.onloadedmetadata = null
      // Chromium does not pause on a read failing mid-play: left alone the deck would read as
      // playing in silence. The element is left as it is, so the deck can still read where it
      // was before it lets go of it.
      el.onerror = () => {
        if (released) return
        el.onerror = null
        voice.onerror?.(failure())
      }
      el.onended = () => {
        // A loop closed at the track's end goes round, as the memory voice's does, instead of
        // the deck stopping.
        if (loop) {
          el.currentTime = loop.start
          // A pause landing before this play settles turns it down: the deck stopped on purpose.
          // Any other refusal leaves the deck silent while it reads as playing.
          voice.play().catch((e: unknown) => {
            if (released || (e instanceof DOMException && e.name === 'AbortError')) return
            voice.onerror?.(e instanceof Error ? e : new Error(String(e)))
          })
          return
        }
        unwatch()
        voice.onended?.()
      }
      resolve(voice)
    }
    el.onerror = () => {
      signal?.removeEventListener('abort', abandon)
      const error = failure()
      letGo()
      reject(error)
    }
  })
}
