import { useCallback, useEffect, useRef, useState } from 'react'
import { mediaUrl } from '../../../shared/media'
import { holdForAudition } from '../lib/auditionHolds'

export interface CueAudition {
  playing: boolean
  // Play was asked for but the element is not sounding yet: still fetching (seconds from a
  // NAS) or stalled waiting for data. Showing Pause meanwhile would be a lie.
  loading: boolean
  toggle: (fromMs: number) => void
  seek: (ms: number) => void
  pause: () => void
  stop: () => void
}

// How long Play may go without sound before its spinner shows. A local file sounds within
// ~10 ms, and a spinner flashing on every press would be noise; from a NAS the wait can
// last seconds, and that is the one the spinner is for.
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
  const soundingPath = useRef(path)
  const wantedMs = useRef(0)
  const latest = useRef(onPosition)
  latest.current = onPosition
  const lead = useRef(leadMs)
  lead.current = leadMs
  const unhold = useRef<(() => void) | null>(null)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const seekWait = useRef<ReturnType<typeof setTimeout> | null>(null)
  const seekLoading = useRef(false)

  const unfollow = useCallback((): void => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
  }, [])

  const forgetSeek = useCallback((): void => {
    if (seekWait.current !== null) clearTimeout(seekWait.current)
    seekWait.current = null
    seekLoading.current = false
  }, [])

  const stop = useCallback((): void => {
    unfollow()
    forgetSeek()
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
    setLoading(false)
  }, [unfollow, forgetSeek])

  const pause = useCallback((): void => {
    unfollow()
    forgetSeek()
    wanted.current = false
    audioRef.current?.pause()
    setPlaying(false)
    setLoading(false)
  }, [unfollow, forgetSeek])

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
      audio
        .play()
        .then(() => {
          if (audioRef.current === audio && wanted.current) follow(audio)
        })
        .catch((e: unknown) => {
          // A pause (the DJ cancelling a press still waiting for data) or a newer play()
          // rejects the pending one with AbortError: no failure, and stopping would throw
          // away what the element already downloaded.
          if (audioRef.current !== audio || !wanted.current) return
          if ((e as { name?: string } | null)?.name === 'AbortError') return
          stop()
        })
    },
    [follow, stop],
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
    audio.onerror = () => stop()
    audio.onplaying = () => {
      if (audioRef.current !== audio) return
      forgetSeek()
      setLoading(false)
    }
    // A wait that comes with a seek is the element finding the new spot, a few ms on a
    // local file; scrubbing the wave chains them, and counting them would turn Play into
    // a spinner while the track keeps sounding.
    audio.onwaiting = () => {
      if (audioRef.current === audio && wanted.current && !audio.seeking) setLoading(true)
    }
    // A seek still in flight after the spinner delay is not the few ms of a local file: it
    // is waiting for a part of the file not loaded yet (seconds from a NAS), and Pause would
    // sound like nothing. Only the loading this marks is cleared on seeked: an element still
    // waiting for its first sound stays loading until 'playing'.
    audio.onseeking = () => {
      if (audioRef.current !== audio) return
      forgetSeek()
      if (!wanted.current) return
      seekWait.current = setTimeout(() => {
        seekWait.current = null
        if (audioRef.current !== audio || !wanted.current || !audio.seeking) return
        seekLoading.current = true
        setLoading(true)
      }, PLAY_SPINNER_DELAY_MS)
    }
    audio.onseeked = () => {
      if (audioRef.current !== audio) return
      const marked = seekLoading.current
      forgetSeek()
      if (marked) setLoading(false)
    }
    return audio
  }, [path, stop, pause, sound, forgetSeek])

  const start = useCallback(
    (fromMs: number): void => {
      for (const other of document.querySelectorAll('audio')) other.pause()
      const audio = load()
      wantedMs.current = fromMs
      wanted.current = true
      if (ready.current) sound(audio)
      setPlaying(true)
      setLoading(true)
    },
    [load, sound],
  )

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
