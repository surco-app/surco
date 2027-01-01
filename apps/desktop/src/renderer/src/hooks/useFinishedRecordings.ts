import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RecorderState, Recording } from '../../../shared/recorder'
import type { ActionLineStore } from '../lib/actionLine'
import { recordingName, recordingNotes } from '../lib/recording'
import type { TrackItem } from '../types'
import { useStableCallback } from './useStableCallback'

const NOTICE = 'recording-notice'

// A disk can give back the accents of a name written in another way.
const samePath = (a: string, b: string): boolean => a.normalize('NFC') === b.normalize('NFC')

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

  // The last one that was getting its name, and the path of each that is on its way to the list:
  // main goes on giving them until they are there.
  const naming = useRef<Promise<unknown>>(Promise.resolve())
  const taken = useRef(new Set<string>())

  const bring = async (paths: string[]): Promise<TrackItem[]> => {
    for (const path of paths) taken.current.add(path)
    const tracks = await addToTracks(paths)
    for (const path of paths)
      if (tracks.some((t) => samePath(t.inputPath, path))) void window.api.recorder.settle(path)
    return tracks
  }
  const tell = (recordings: Recording[], recovered: boolean): void => {
    const notes = new Set(
      recordings.flatMap((r) => recordingNotes(r, tr, i18n.language).map((n) => n.text)),
    )
    const first = recovered ? [tr('recorder.recovered', { count: recordings.length })] : []
    const text = [...first, ...notes].join('. ')
    if (text) line.arrive({ text, tone: notes.size > 0 ? 'warn' : 'done', testid: NOTICE })
  }

  const finishRecording = useStableCallback(
    async (name: string, then: 'split' | 'add'): Promise<void> => {
      const keeping = window.api.recorder.keep(name).then((path) => {
        if (path) taken.current.add(path)
        return path
      })
      naming.current = keeping
      const path = await keeping
      if (!path) return
      const [track] = await bring([path])
      if (track && then === 'split') onSplit(track)
    },
  )
  const nameRecording = useStableCallback((path: string, name: string): void => {
    named.current = { path, name }
  })

  // The window was closed without an answer, or there was none when it ended.
  const leaving = useRef<string | null>(null)
  const addWhole = useStableCallback((recording: Recording): void => {
    if (shown || leaving.current === recording.path) return
    leaving.current = recording.path
    taken.current.add(recording.path)
    const seen = named.current?.path === recording.path ? named.current.name : null
    void finishRecording(seen ?? recordingName(recording, tr, i18n.language), 'add')
    if (seen === null) tell([recording], false)
  })

  const recover = useStableCallback(async (): Promise<void> => {
    const pending = await window.api.recorder.pending()
    // One that has just ended is among them, under the name it had or the one it is getting.
    await naming.current
    const left = pending.filter((r) => !taken.current.has(r.path))
    if (left.length === 0) return
    const tracks = await bring(left.map((r) => r.path))
    const there = left.filter((r) => tracks.some((t) => samePath(t.inputPath, r.path)))
    if (there.length > 0) tell(there, true)
  })

  const [finished, setFinished] = useState<Recording | null>(null)
  useEffect(() => {
    let told = false
    const note = (state: RecorderState): void => {
      const recording = state.phase === 'done' ? state.recording : null
      setFinished(recording)
      if (recording) addWhole(recording)
      else {
        // A clock set back can give the next one a file of the same name.
        leaving.current = null
        named.current = null
      }
    }
    const off = window.api.recorder.onState((next) => {
      told = true
      note(next)
    })
    void window.api.recorder.state().then((now) => {
      if (!told) note(now)
      if (now.supported) void recover()
    })
    return () => {
      told = true
      off()
    }
  }, [addWhole, recover])
  // biome-ignore lint/correctness/useExhaustiveDependencies: closing the window is what leaves it without an answer
  useEffect(() => {
    if (finished) addWhole(finished)
  }, [finished, shown, addWhole])

  return { finishRecording, nameRecording }
}
