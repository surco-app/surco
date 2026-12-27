import type React from 'react'
import { useEffect, useState } from 'react'
import { watchHeldPaths } from '../lib/auditionHolds'

// Tells main whether the list's player or a deck is sounding, so quitting then asks first,
// and which files the decks hold.
// The list's side is read off the element, as the Dock indicator does, to catch every way it
// starts or stops; the decks play through their own context and say so in their state.
export function usePlaybackSounding(
  audioRef: React.RefObject<HTMLAudioElement | null>,
  decksSounding: boolean,
): void {
  const [listSounding, setListSounding] = useState(false)

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    const onPlay = (): void => setListSounding(true)
    const onPause = (): void => setListSounding(false)
    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('emptied', onPause)
    return () => {
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('emptied', onPause)
    }
  }, [audioRef])

  const sounding = listSounding || decksSounding
  useEffect(() => {
    window.api.setPlaybackSounding(sounding)
  }, [sounding])

  // The files a deck or an audition holds, so main writes nothing under them on its own.
  useEffect(() => watchHeldPaths((paths) => window.api.setHeldPaths(paths)), [])
}
