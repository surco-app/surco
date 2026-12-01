import type React from 'react'
import { useEffect } from 'react'
import type { TrackItem } from '../types'
import { useLatest } from './useLatest'

interface Params {
  audioRef: React.RefObject<HTMLAudioElement | null>
  track: TrackItem | null
  moveSelection: (delta: number) => void
  playPause: () => void
}

// Reports the playing track to the system media session, which macOS shows in Now Playing
// and the media keys, AirPods and Watch control. Play and pause go through the player's own
// Play/Pause rather than Chromium's, which only calls play() on the element and so did nothing
// on a track at rest after failing.
export function useMediaSession({ audioRef, track, moveSelection, playPause }: Params): void {
  const move = useLatest(moveSelection)
  const toggle = useLatest(playPause)
  const playing = track !== null

  useEffect(() => {
    if (!track) {
      navigator.mediaSession.metadata = null
      return
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.meta.title || track.fileName,
      artist: track.meta.artist,
      album: track.meta.album,
      artwork: track.embeddedCover ? [{ src: track.embeddedCover }] : [],
    })
  }, [track])

  useEffect(() => {
    if (!playing) return
    const session = navigator.mediaSession
    session.setActionHandler('nexttrack', () => move.current(1))
    session.setActionHandler('previoustrack', () => move.current(-1))
    session.setActionHandler('play', () => {
      if (audioRef.current?.paused) toggle.current()
    })
    session.setActionHandler('pause', () => {
      if (audioRef.current && !audioRef.current.paused) toggle.current()
    })
    session.setActionHandler('seekto', (details) => {
      const audio = audioRef.current
      if (audio && details.seekTime !== undefined) audio.currentTime = details.seekTime
    })
    return () => {
      session.setActionHandler('nexttrack', null)
      session.setActionHandler('previoustrack', null)
      session.setActionHandler('seekto', null)
      session.setActionHandler('play', null)
      session.setActionHandler('pause', null)
    }
  }, [playing, audioRef, move, toggle])
}
