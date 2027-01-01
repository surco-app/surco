import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Recording } from '../../../shared/recorder'
import type { ActionLineStore } from '../lib/actionLine'
import { recordingName, recordingNotes } from '../lib/recording'
import type { TrackItem } from '../types'
import { useStableCallback } from './useStableCallback'

// Takes every recording to Tracks, where no file is forgotten. Main remembers each one until it
// is told that the list has it.
export function useFinishedRecordings({
  shown,
  addToTracks,
  onSplit,
  line,
}: {
  // Whether the window that asks what to do with a recording is open.
  shown: boolean
  // Resolves with those of them that are in the list.
  addToTracks: (paths: string[]) => Promise<TrackItem[]>
  onSplit: (track: TrackItem) => void
  line: ActionLineStore
}): {
  finishRecording: (name: string, then: 'split' | 'add') => Promise<void>
  // The name written in the window, for when it closes without an answer.
  nameRecording: (path: string, name: string) => void
} {
  const { t: tr, i18n } = useTranslation()
  const named = useRef<{ path: string; name: string } | null>(null)

  const bring = async (paths: string[]): Promise<TrackItem[]> => {
    const tracks = await addToTracks(paths)
    for (const { inputPath } of tracks) void window.api.recorder.settle(inputPath)
    return tracks
  }

  const finishRecording = useStableCallback(
    async (name: string, then: 'split' | 'add'): Promise<void> => {
      const path = await window.api.recorder.keep(name)
      if (!path) return
      const [track] = await bring([path])
      if (track && then === 'split') onSplit(track)
    },
  )
  const nameRecording = useStableCallback((path: string, name: string): void => {
    named.current = { path, name }
  })

  // The window was closed without an answer, or there was none when it ended.
  const addWhole = useStableCallback((recording: Recording): void => {
    const seen = named.current?.path === recording.path ? named.current.name : null
    void finishRecording(seen ?? recordingName(recording, tr, i18n.language), 'add')
    if (seen !== null) return
    const notes = recordingNotes(recording, tr, i18n.language)
    if (notes.length > 0) line.arrive({ text: notes.map((n) => n.text).join('. '), tone: 'warn' })
  })

  const [finished, setFinished] = useState<Recording | null>(null)
  useEffect(() => {
    let told = false
    const off = window.api.recorder.onState(({ phase, recording }) => {
      told = true
      setFinished(phase === 'done' ? recording : null)
    })
    void window.api.recorder.state().then(({ phase, recording }) => {
      if (!told) setFinished(phase === 'done' ? recording : null)
    })
    return () => {
      told = true
      off()
    }
  }, [])
  useEffect(() => {
    if (finished && !shown) addWhole(finished)
  }, [finished, shown, addWhole])

  return { finishRecording, nameRecording }
}
