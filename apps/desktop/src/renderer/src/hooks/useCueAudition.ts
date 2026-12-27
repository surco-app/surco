import { useCallback, useEffect, useRef, useState } from 'react'
import { mediaReloadUrl, mediaUrl } from '../../../shared/media'
import { playRouted, routeAudio } from '../lib/audioOutput'
import { holdForAudition } from '../lib/auditionHolds'
import { EPISODE_MOVED_ON_SECONDS, reloadBudget } from '../lib/errorReloads'
import { playheadSmoother } from '../lib/playheadSmoother'

export interface CueAudition {
  playing: boolean
  // Show the spinner now: Play was asked for and the element has gone without sound for
  // longer than PLAY_SPINNER_DELAY_MS (still fetching, seconds from a NAS; stalled; or a
  // seek that has not landed). Showing Pause meanwhile would be a lie.
  loading: boolean
  // With an end, it comes to rest there.
  toggle: (fromMs: number, untilMs?: number) => void
  seek: (ms: number) => void
  pause: () => void
  stop: () => void
}

// How long a wait for sound may last before Play shows its spinner. A local file sounds
// within ~10 ms and a seek on it lands in a few: a spinner flashing on every press or every
// step of a scrub would be noise. From a NAS the wait lasts seconds, and that is the one the
// spinner is for.
export const PLAY_SPINNER_DELAY_MS = 150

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
  const smoother = useRef(playheadSmoother())
  const soundingPath = useRef(path)
  const wantedMs = useRef(0)
  const untilMs = useRef(Number.POSITIVE_INFINITY)
  const latest = useRef(onPosition)
  latest.current = onPosition
  const lead = useRef(leadMs)
  lead.current = leadMs
  const unhold = useRef<(() => void) | null>(null)
  const unroute = useRef<(() => void) | null>(null)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const sounding = useRef(false)
  const playsInFlight = useRef(0)
  const waitTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const waitingFor = useRef<'sound' | 'seek' | null>(null)
  const restart = useRef<(fromMs: number) => void>(() => {})
  // Where, in editor ms, the error episode in course began; null with none.
  const failedAt = useRef<number | null>(null)
  // The URL the next element loads from when an error reloads it (see mediaReloadUrl).
  const reloadUrl = useRef<string | null>(null)
  const budget = useRef(reloadBudget())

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
    unroute.current?.()
    unroute.current = null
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
      audio.ontimeupdate = null
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    setPlaying(false)
  }, [unfollow, endWait])

  const pause = useCallback((): void => {
    const following = wanted.current
    unfollow()
    endWait()
    sounding.current = false
    wanted.current = false
    const audio = audioRef.current
    audio?.pause()
    if (following && audio) latest.current(audio.currentTime * 1000 + lead.current)
    setPlaying(false)
  }, [unfollow, endWait])

  const endReached = useCallback(
    (audio: HTMLAudioElement): boolean => {
      if (audio.currentTime * 1000 + lead.current < untilMs.current) return false
      pause()
      return true
    },
    [pause],
  )

  const follow = useCallback(
    (audio: HTMLAudioElement): void => {
      smoother.current.reset()
      const tick = (at: number) => {
        if (audioRef.current !== audio || !wanted.current || endReached(audio)) return
        latest.current(
          smoother.current.at(audio.currentTime * 1000 + lead.current, at, audio.playbackRate || 1),
        )
        frame.current = requestAnimationFrame(tick)
      }
      frame.current = requestAnimationFrame(tick)
    },
    [endReached],
  )

  const sound = useCallback(
    (audio: HTMLAudioElement): void => {
      audio.currentTime = elementSec(wantedMs.current, lead.current)
      playsInFlight.current++
      playRouted(audio, () => audioRef.current === audio && wanted.current)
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
    const audio = new Audio(reloadUrl.current ?? mediaUrl(path))
    reloadUrl.current = null
    audio.preload = 'auto'
    audioRef.current = audio
    unroute.current = routeAudio(audio)
    ready.current = false
    unhold.current = holdForAudition(path, stop)
    soundingPath.current = path
    audio.onloadedmetadata = () => {
      if (audioRef.current !== audio) return
      ready.current = true
      if (wanted.current) sound(audio)
    }
    audio.onended = () => pause()
    // Most failures of a sounding track are no damage: a WAV or AIFF rewritten so its range
    // is refused, a FLAC whose tags were rewritten in place, a stream Windows cut for a save.
    // A sounding track is reloaded once from where it was; a paused one stays paused and
    // loads afresh on the next Play. A second failure before it has played on
    // EPISODE_MOVED_ON_SECONDS past the first (a damaged rip, a file deleted or moved away)
    // brings the editor to rest on Play: it has no recovery. The budget caps them all.
    audio.onerror = () => {
      const at = audio.currentTime * 1000 + lead.current
      const resume =
        wanted.current && sounding.current && failedAt.current === null && budget.current.spend()
      stop()
      if (!resume) return
      failedAt.current = at
      reloadUrl.current = mediaReloadUrl(path)
      restart.current(at)
    }
    audio.ontimeupdate = () => {
      if (audioRef.current !== audio) return
      // A hidden window gets no frames, and the end would go by unseen.
      if (wanted.current) endReached(audio)
      const from = failedAt.current
      if (from === null) return
      if (audio.currentTime * 1000 + lead.current >= from + EPISODE_MOVED_ON_SECONDS * 1000)
        failedAt.current = null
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
  }, [path, stop, pause, sound, beginWait, endWait, endReached])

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
    (fromMs: number, until = Number.POSITIVE_INFINITY): void => {
      if (wanted.current) {
        pause()
        return
      }
      untilMs.current = until
      // A Play the DJ presses is a new try, even of a track that came to rest on errors.
      failedAt.current = null
      budget.current.reset()
      start(fromMs)
    },
    [start, pause],
  )

  const seek = useCallback((ms: number): void => {
    smoother.current.reset()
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
