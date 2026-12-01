import { useCallback, useEffect, useRef, useState } from 'react'
import { mediaUrl } from '../../../shared/media'
import { holdForAudition } from '../lib/auditionHolds'

export interface CueAudition {
  playing: boolean
  // Show the spinner now: Play was asked for and the element has gone without sound for
  // longer than PLAY_SPINNER_DELAY_MS (still fetching, seconds from a NAS; stalled; or a
  // seek that has not landed). Showing Pause meanwhile would be a lie.
  loading: boolean
  toggle: (fromMs: number) => void
  seek: (ms: number) => void
  pause: () => void
  stop: () => void
}

// How long a wait for sound may last before Play shows its spinner. A local file sounds
// within ~10 ms and a seek on it lands in a few: a spinner flashing on every press or every
// step of a scrub would be noise. From a NAS the wait lasts seconds, and that is the one the
// spinner is for.
export const PLAY_SPINNER_DELAY_MS = 150

// MediaError.MEDIA_ERR_NETWORK: what an element reports when a range it asked for is refused.
const MEDIA_ERR_NETWORK = 2

const elementSec = (ms: number, leadMs: number): number => Math.max(0, ms - leadMs) / 1000

export function useCueAudition(
  path: string,
  active: boolean,
  onPosition: (ms: number) => void,
  leadMs = 0,
): CueAudition {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const ready = useRef(false)
  const wanted = useRef(false)
  const frame = useRef<number | null>(null)
  const soundingPath = useRef(path)
  const wantedMs = useRef(0)
  const latest = useRef(onPosition)
  latest.current = onPosition
  const lead = useRef(leadMs)
  lead.current = leadMs
  const unhold = useRef<(() => void) | null>(null)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const sounding = useRef(false)
  const playsInFlight = useRef(0)
  const waitTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const waitingFor = useRef<'sound' | 'seek' | null>(null)
  const restart = useRef<(fromMs: number) => void>(() => {})

  const unfollow = useCallback((): void => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
  }, [])

  const endWait = useCallback((): void => {
    if (waitTimer.current !== null) clearTimeout(waitTimer.current)
    waitTimer.current = null
    waitingFor.current = null
    setLoading(false)
  }, [])

  // A wait reaches the button only once it has outlasted the delay. A new seek restarts its
  // timer, so a chain of seeks from a scrub, each overtaking the last before it lands (and
  // Chromium then never says the earlier ones landed), shows nothing.
  const beginWait = useCallback((kind: 'sound' | 'seek', still: () => boolean): void => {
    if (waitTimer.current !== null) clearTimeout(waitTimer.current)
    waitingFor.current = kind
    waitTimer.current = setTimeout(() => {
      waitTimer.current = null
      if (wanted.current && waitingFor.current === kind && still()) setLoading(true)
    }, PLAY_SPINNER_DELAY_MS)
  }, [])

  const stop = useCallback((): void => {
    unfollow()
    endWait()
    sounding.current = false
    unhold.current?.()
    unhold.current = null
    wanted.current = false
    ready.current = false
    const audio = audioRef.current
    audioRef.current = null
    if (audio) {
      audio.onloadedmetadata = null
      audio.onended = null
      audio.onerror = null
      audio.onplaying = null
      audio.onwaiting = null
      audio.onseeking = null
      audio.onseeked = null
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    setPlaying(false)
  }, [unfollow, endWait])

  const pause = useCallback((): void => {
    unfollow()
    endWait()
    sounding.current = false
    wanted.current = false
    audioRef.current?.pause()
    setPlaying(false)
  }, [unfollow, endWait])

  const follow = useCallback((audio: HTMLAudioElement): void => {
    const tick = () => {
      if (audioRef.current !== audio || !wanted.current) return
      latest.current(audio.currentTime * 1000 + lead.current)
      frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
  }, [])

  const sound = useCallback(
    (audio: HTMLAudioElement): void => {
      audio.currentTime = elementSec(wantedMs.current, lead.current)
      playsInFlight.current++
      audio
        .play()
        .finally(() => {
          playsInFlight.current--
        })
        .then(() => {
          if (audioRef.current === audio && wanted.current) follow(audio)
        })
        .catch((e: unknown) => {
          if (audioRef.current !== audio || !wanted.current) return
          // A pause (the DJ cancelling a press still waiting for data) or a newer play()
          // rejects the pending one with AbortError: no failure, and stopping would throw
          // away what the element already downloaded. Paused by something else (a media key,
          // the system's media controls) with no newer play on its way, the hook follows it
          // to rest, or Play would wait for a sound that never comes.
          if ((e as { name?: string } | null)?.name === 'AbortError') {
            if (audio.paused && playsInFlight.current === 0) pause()
            return
          }
          stop()
        })
    },
    [follow, stop, pause],
  )

  const load = useCallback((): HTMLAudioElement => {
    if (audioRef.current) return audioRef.current
    const audio = new Audio(mediaUrl(path))
    audio.preload = 'auto'
    audioRef.current = audio
    ready.current = false
    unhold.current = holdForAudition(path, stop)
    soundingPath.current = path
    audio.onloadedmetadata = () => {
      if (audioRef.current !== audio) return
      ready.current = true
      if (wanted.current) sound(audio)
    }
    audio.onended = () => pause()
    // A WAV or AIFF rewritten at the same path so that what this element decodes changed has
    // its next range refused (a network error), rather than decoded with the old header. A
    // sounding track is reloaded once from where it was, onto the rewritten file; a paused
    // one stays paused and loads afresh on the next Play. Any other error (a damaged rip
    // fails again where it is damaged), or a second refusal before it sounds again, stops.
    audio.onerror = () => {
      const refused = audio.error?.code === MEDIA_ERR_NETWORK
      const resume = refused && wanted.current && sounding.current
      const at = audio.currentTime * 1000 + lead.current
      stop()
      if (resume) restart.current(at)
    }
    audio.onplaying = () => {
      if (audioRef.current !== audio) return
      sounding.current = true
      endWait()
    }
    // A stall of the sounding track. A wait that comes with a seek is the seek's own, below,
    // and one already armed (Play still waiting for its first sound) keeps its start.
    audio.onwaiting = () => {
      if (audioRef.current !== audio || !wanted.current || audio.seeking) return
      if (waitingFor.current === null) beginWait('sound', () => true)
    }
    // The seek Play makes before the first sound is part of that Play's wait, not one of these.
    audio.onseeking = () => {
      if (audioRef.current !== audio || !wanted.current || !sounding.current) return
      beginWait('seek', () => audio.seeking)
    }
    audio.onseeked = () => {
      if (audioRef.current === audio && waitingFor.current === 'seek') endWait()
    }
    return audio
  }, [path, stop, pause, sound, beginWait, endWait])

  const start = useCallback(
    (fromMs: number): void => {
      for (const other of document.querySelectorAll('audio')) other.pause()
      const audio = load()
      wantedMs.current = fromMs
      wanted.current = true
      if (ready.current) sound(audio)
      setPlaying(true)
      beginWait('sound', () => !sounding.current)
    },
    [load, sound, beginWait],
  )

  restart.current = start

  const toggle = useCallback(
    (fromMs: number): void => (wanted.current ? pause() : start(fromMs)),
    [start, pause],
  )

  const seek = useCallback((ms: number): void => {
    wantedMs.current = ms
    if (audioRef.current) audioRef.current.currentTime = elementSec(ms, lead.current)
  }, [])

  useEffect(() => {
    if (!active) stop()
  }, [active, stop])

  useEffect(() => {
    if (soundingPath.current !== path) stop()
    if (active) load()
  }, [path, active, stop, load])

  useEffect(() => {
    if (!playing) return
    const onOther = (e: Event) => {
      if (e.target !== audioRef.current) pause()
    }
    document.addEventListener('play', onOther, true)
    return () => document.removeEventListener('play', onOther, true)
  }, [playing, pause])

  useEffect(() => stop, [stop])

  return { playing, loading, toggle, seek, pause, stop }
}
