import { useCallback, useEffect, useRef, useState } from 'react'
import { mediaUrl } from '../../../shared/media'
import { playRouted, routeAudio } from '../lib/audioOutput'
import { holdForAudition } from '../lib/auditionHolds'

type AbSide = 'original' | 'repaired'

// How far the silent leg may drift before it is snapped back. Small enough that a switch
// always lands on the same musical instant (a click is milliseconds wide, so a drifted
// A/B would compare two different moments and prove nothing); large enough that the
// correction is not re-seeking on every tick, which would stutter the audio it fixes.
const MAX_DRIFT_SEC = 0.02

interface Ab {
  side: AbSide
  playing: boolean
  at: number
  toggle: () => void
  play: () => void
  pause: () => void
  seek: (sec: number) => void
  ready: boolean
  // The audio is on its way: false once it lands, fails or a conversion takes the file.
  loading: boolean
  // A leg would not load or died; the next play tries again.
  failed: boolean
}

// The A/B: the original and the repaired render as two elements playing the SAME
// position at the same time, where the toggle only swaps which one is audible.
//
// Both stay running because that is the whole point of an A/B — stopping one and
// restarting the other drops a gap into the middle of the comparison, and the ear
// loses the reference across it. The repair's real failure (a softened snare attack,
// a dulled transient) is a subtle difference, and subtle differences only survive an
// instant switch. Muting is that switch: no seek, no buffer, no gap.
export function useDeclickAb(originalPath: string, repairedPath: string | null): Ab {
  const originalRef = useRef<HTMLAudioElement | null>(null)
  const repairedRef = useRef<HTMLAudioElement | null>(null)
  const frame = useRef<number | null>(null)
  // Whether the pair should be sounding, read once a pending switch of output lands.
  const rolling = useRef(false)
  // The frame loop's body, published by the effect that owns the pair so play() can
  // start it without re-creating the elements.
  const pinRef = useRef<(() => void) | null>(null)
  // Reloads the legs a conversion made let go of, published like pinRef for play().
  const rearmRef = useRef<(() => void) | null>(null)
  const [side, setSide] = useState<AbSide>('repaired')
  const [playing, setPlaying] = useState(false)
  const [at, setAt] = useState(0)
  const [ready, setReady] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  // The playhead, readable from the load handler without making the pair's effect depend
  // on it — which would tear down and rebuild both elements on every frame of a scrub.
  const atRef = useRef(0)
  atRef.current = at

  useEffect(() => {
    if (!repairedPath) {
      setReady(false)
      return
    }
    setLoading(true)
    setFailed(false)
    const original = new Audio(mediaUrl(originalPath))
    const repaired = new Audio(mediaUrl(repairedPath))
    originalRef.current = original
    repairedRef.current = repaired
    const unroutes = [routeAudio(original), routeAudio(repaired)]
    // The pair starts on the repaired leg (what the user asked to hear); the other is
    // silent but running, so switching to it is instant.
    original.volume = 0
    repaired.volume = 1
    let released = false
    // The repaired element drives the clock: one source of truth, so the two can never
    // fight over the playhead.
    repaired.ontimeupdate = () => {
      if (!released) setAt(repaired.currentTime)
    }
    // And the silent leg is pinned to the AUDIBLE one on every frame. Two elements buffer
    // and schedule independently, so play() on both does not start them together —
    // measured ~450 ms apart in the real app. Correcting only on timeupdate left ~44 ms
    // (it fires ~4×/s, so the gap reopens between ticks), and pinning to a fixed leg left
    // ~33 ms the moment the user switched sides, because the anchor was then the silent
    // one. A drifted A/B compares two different moments of the song while still *sounding*
    // like a comparison — the one failure this feature cannot afford, since the clicks it
    // exists to judge are milliseconds wide.
    // Started by play() and stopped by the pair falling silent. It used to re-arm the
    // next frame BEFORE the paused check, so the loop ran at 60fps for the whole life
    // of the section — compositor awake, renderer never idle — to correct a drift that
    // cannot happen while both legs are stopped. Correcting first and re-arming last
    // keeps the fix on every frame that does run, including the one already scheduled
    // when playback stops.
    const pin = (): void => {
      const heard = original.volume > 0 ? original : repaired
      const muted = heard === original ? repaired : original
      if (Math.abs(muted.currentTime - heard.currentTime) > MAX_DRIFT_SEC)
        muted.currentTime = heard.currentTime
      if (heard.paused) {
        frame.current = null
        return
      }
      frame.current = requestAnimationFrame(pin)
    }
    pinRef.current = pin
    repaired.onended = () => {
      setPlaying(false)
      original.pause()
      // The loop would fall out on its own next frame (both legs are paused now), but
      // cancelling here keeps frame.current honest for the next play().
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
    }
    let loaded = 0
    const onLoad = (): void => {
      loaded++
      if (loaded < 2) return
      // The cursor the user aimed before asking for the render (or across a preset
      // change) is honoured, not silently reset to the top of the track: they pointed at
      // the passage they wanted to judge, and that is where the preview must start.
      // A seek is only legal once the element knows its duration, hence: here.
      if (atRef.current > 0) {
        original.currentTime = atRef.current
        repaired.currentTime = atRef.current
      }
      setReady(true)
      setLoading(false)
    }
    original.onloadedmetadata = onLoad
    repaired.onloadedmetadata = onLoad
    const silence = (): void => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
      original.pause()
      repaired.pause()
      setPlaying(false)
    }
    // The original stays open for the whole life of the section, playing or not, and on
    // Windows that stream blocks a conversion's rename of the file. Both legs let go, since
    // with nothing to repair the second one plays the original too. The pair stays ready
    // and the next play reloads them: rebuilding it here would reopen the file mid-rename,
    // and a conversion that leaves the path as it was would never rebuild it at all.
    const letGo = (): void => {
      silence()
      released = true
      setLoading(false)
      for (const leg of [original, repaired]) {
        leg.removeAttribute('src')
        leg.load()
      }
    }
    // A leg that fails (the original rewritten to another sample format while the pair
    // plays has its next range refused) leaves the comparison meaningless: the pair stops,
    // rather than showing playing over a dead leg, and lets go of both so the next play
    // reloads them together instead of starting the live leg against a dead one.
    const fail = (): void => {
      letGo()
      setFailed(true)
    }
    original.onerror = fail
    repaired.onerror = fail
    const unhold = holdForAudition(originalPath, letGo)
    rearmRef.current = () => {
      if (!released) return
      released = false
      loaded = 0
      setLoading(true)
      setFailed(false)
      original.src = mediaUrl(originalPath)
      repaired.src = mediaUrl(repairedPath)
    }
    // Closing lets go the same way: a paused element keeps the stream open, and with the
    // hold gone a later conversion would have nothing to stop.
    return () => {
      unhold()
      for (const unroute of unroutes) unroute()
      letGo()
      pinRef.current = null
      rearmRef.current = null
      originalRef.current = null
      repairedRef.current = null
      setReady(false)
      setFailed(false)
      setSide('repaired')
    }
  }, [originalPath, repairedPath])

  const toggle = useCallback(() => {
    setSide((s) => {
      const next: AbSide = s === 'repaired' ? 'original' : 'repaired'
      // Volume, not pause: the inaudible leg keeps rolling in lockstep so the switch
      // back is instant too.
      if (originalRef.current) originalRef.current.volume = next === 'original' ? 1 : 0
      if (repairedRef.current) repairedRef.current.volume = next === 'repaired' ? 1 : 0
      return next
    })
  }, [])

  const play = useCallback(() => {
    const original = originalRef.current
    const repaired = repairedRef.current
    if (!original || !repaired) return
    rearmRef.current?.()
    // Re-align before rolling: a paused pair can drift if one leg was still buffering
    // when the other stopped, and an A/B comparing two different instants is a lie.
    original.currentTime = repaired.currentTime
    rolling.current = true
    const still = (): boolean => rolling.current
    void Promise.all([playRouted(original, still), playRouted(repaired, still)])
      .then(() => {
        if (!rolling.current) return
        setPlaying(true)
        // Start the drift correction now that there is drift to correct. Guarded so a
        // second play() (the button pressed twice, a resume after end) cannot leave two
        // loops running against each other.
        if (frame.current === null && pinRef.current)
          frame.current = requestAnimationFrame(pinRef.current)
      })
      .catch(() => setPlaying(false))
  }, [])

  const pause = useCallback(() => {
    rolling.current = false
    originalRef.current?.pause()
    repairedRef.current?.pause()
    // Cancelled here rather than left for the loop to notice on its next frame: the
    // point is not to schedule that frame at all.
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
    setPlaying(false)
  }, [])

  // Both legs move together — this is what a click mark's "jump here" and a scrub across
  // the wave call, and the pair must land on the same instant or the comparison there is
  // meaningless.
  //
  // It also works BEFORE a preview exists: the user can aim the cursor at the passage
  // they care about and only then ask for the render, and the position is remembered
  // (`at`, applied on load below) rather than silently dropped.
  const seek = useCallback((sec: number) => {
    setAt(sec)
    const original = originalRef.current
    const repaired = repairedRef.current
    if (!original || !repaired) return
    original.currentTime = sec
    repaired.currentTime = sec
  }, [])

  return { side, playing, at, toggle, play, pause, seek, ready, loading, failed }
}
