import type { DeckVoice } from './deckVoice'

// 11 min: 233 MB of stereo float at 44.1 kHz, 253 MB at 48 kHz; confirmed or moved by the
// measurement of Task 7. A longer track (a recorded set) streams through a media element.
export const MAX_VOICE_SEC = 660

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

  let loop: Loop | null = null
  let frame: number | null = null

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
      if (el.currentTime >= loop.end) el.currentTime = wrapped(el.currentTime)
      watch()
    })
  }

  const letGo = (): void => {
    unwatch()
    el.onloadedmetadata = null
    el.onerror = null
    el.onended = null
    el.pause()
    el.removeAttribute('src')
    el.load()
  }

  const voice: DeckVoice = {
    get currentTime() {
      return wrapped(el.currentTime)
    },
    set currentTime(t: number) {
      el.currentTime = t
    },
    get playbackRate() {
      return el.playbackRate
    },
    set playbackRate(r: number) {
      el.playbackRate = r
    },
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
    async play() {
      await el.play()
      watch()
    },
    pause() {
      unwatch()
      el.pause()
    },
    setLoop(next) {
      loop = next
      if (next) watch()
      else unwatch()
    },
    output: source,
    dispose() {
      letGo()
      source.disconnect()
    },
  }

  return new Promise((resolve, reject) => {
    const abandon = (): void => {
      letGo()
      source.disconnect()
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
      el.onerror = null
      el.onended = () => {
        // A loop closed at the track's end goes round, as the memory voice's does, instead of
        // the deck stopping.
        if (loop) {
          el.currentTime = loop.start
          void voice.play()
          return
        }
        unwatch()
        voice.onended?.()
      }
      resolve(voice)
    }
    el.onerror = () => {
      signal?.removeEventListener('abort', abandon)
      const code = el.error?.code
      letGo()
      source.disconnect()
      reject(new Error(`the media element could not read the file (code ${code ?? '?'})`))
    }
  })
}
