import { useEffect, useRef, useState } from 'react'
import type { Side } from '../../../shared/sides'
import type { SavedSide, SessionBaked, SessionData, SessionEdit } from '../../../shared/types'
import { type AppStore, useAppStore } from '../lib/appStore'
import { flushPendingEdits } from '../lib/pendingEdits'
import { sessionBaked, sessionEdits, withCoverPreviews } from '../lib/sessionEdits'
import {
  parseSessionView,
  type SessionPlayback,
  type SessionView,
  sessionViewOf,
  viewPatch,
} from '../lib/sessionView'
import { savedSides } from '../lib/sideSession'
import type { TrackItem } from '../types'
import { useStableCallback } from './useStableCallback'

type ListState = ReturnType<AppStore['getState']>

interface Params {
  tracks: TrackItem[]
  // Read at call time inside the debounced write, so the snapshot reflects the list as it
  // SETTLES rather than as it looked when the burst began.
  tracksRef: { readonly current: TrackItem[] }
  // The recordings that came to Tracks at launch without the DJ asking, by their path in NFC. With
  // nothing else there, the last session is still the one to go back to.
  recovered: ReadonlySet<string>
  // The same pipeline a drop goes through, so a restored session gets identical media
  // access and metadata reads.
  addPaths: (paths: string[], restore?: Record<string, SessionEdit>) => Promise<void>
  // None of the session's files could be opened.
  reportNothingReopened: () => void
  seedRestoredEdits: (edits: Record<string, SessionEdit>) => void
  seedRestoredBaked: (baked: Record<string, SessionBaked>) => void
  store: AppStore
  // The anchor track's source path, saved so the reopen lands where the user left off.
  selectedPath: string | null
  selectedPaths: string[]
  // Selects the restored row with that source path, once the reopen has added the rows.
  selectRestored: (path: string | null, selectedPaths: string[]) => void
  // The search, filter and selection kept for Tracks while another source is on screen, null
  // when the live ones are those of Tracks.
  tracksListView: () => Pick<
    SessionView,
    'search' | 'filters' | 'selectedPath' | 'selectedPaths'
  > | null
  // Brings Tracks forward, where the reopened files and their view go.
  showTracks: () => void
  // Where the playing track is, read when the session is written.
  playbackPosition: () => SessionPlayback | null
  // Hands the reopened session's spot in its track to the player.
  resumePlayback: (path: string, time: number) => void
  sides: Side[]
  // Puts the songs back inside their recordings, once the reopen has added the rows.
  restoreSides: (saved: SavedSide[]) => void
}

// The last session: offered back at launch, and written out as it changes.
//
// A self-contained subsystem: it returns what the empty list offers and the reopen that the
// offer and the command share. Two rules carry the whole thing and are easy to break by
// accident, so they are spelled out where they live:
//   · The launch-time empty list is never saved (the null sentinel), or it would wipe the
//     stored session before the reopen offer could restore it.
//   · A half-loaded import is never snapshotted, or a restore would overwrite the very edits
//     it is restoring.
export function useSessionPersistence({
  tracks,
  tracksRef,
  recovered,
  addPaths,
  reportNothingReopened,
  seedRestoredEdits,
  seedRestoredBaked,
  store,
  selectedPath,
  selectedPaths,
  selectRestored,
  tracksListView,
  showTracks,
  playbackPosition,
  resumePlayback,
  sides,
  restoreSides,
}: Params): {
  offered: number
  canReopen: () => boolean
  reopen: () => Promise<void>
  // Nothing of this run is saved yet, so what is in the list would not come back with the session.
  held: boolean
} {
  const cameAlone = (t: TrackItem): boolean => recovered.has(t.inputPath.normalize('NFC'))
  const brought = (list: TrackItem[]): boolean => list.some((t) => t.inFiles && !cameAlone(t))
  // The session read at launch, which the empty list of Tracks offers back for as long as it is
  // empty. Loading anything takes the offer away for the rest of the run: restoring the old list
  // on top would mix two sessions, and a list emptied later is not where the user left off.
  const [launchSession, setLaunchSession] = useState<SessionData | null>(null)
  const loadedRef = useRef(false)
  const pendingSessionRef = useRef<SessionData | null>(null)
  const previousSessionRef = useRef<SessionData | null>(null)
  const reopeningRef = useRef(false)
  const sidesComing = useRef(false)
  const [reopening, setReopening] = useState(false)
  const [read, setRead] = useState(false)
  const [saved, setSaved] = useState(false)
  // Counted for the save below, which has to run again for what it left out meanwhile.
  const [reopenings, setReopenings] = useState(0)
  const endReopening = (): void => {
    reopeningRef.current = false
    sidesComing.current = false
    setReopening(false)
    setReopenings((n) => n + 1)
  }
  // Only what still is as the session left it: the rest was changed by the user meanwhile.
  const takeViewBack = (applied: ReturnType<typeof viewPatch>, before: ListState): void => {
    const now = store.getState()
    const keys = (Object.keys(applied) as (keyof ListState)[]).filter((k) => now[k] === applied[k])
    store.setState(Object.fromEntries(keys.map((k) => [k, before[k]])))
  }
  const restoreSession = useStableCallback(async (session: SessionData) => {
    sidesComing.current = !!session.sides?.length
    // Seeded BEFORE the expand: the walk streams its paths first, so the rows exist by the
    // time addPaths' own restore argument arrives and none of them counts as new any more.
    // Measured in the app, that dropped the edits for every track but one — the covers,
    // the Apple Music identity and the format protection with them.
    const edits = withCoverPreviews(session)
    seedRestoredEdits(edits)
    if (session.baked) seedRestoredBaked(session.baked)
    // The list view comes back only with the list it was saved with, so it is applied here
    // and never at launch: a fresh drop starts from the plain list.
    const view = parseSessionView(session.view)
    showTracks()
    const before = store.getState()
    const applied = view && viewPatch(view)
    if (applied) store.setState(applied)
    // The staged edits ride along so each track's read overlays what the user had
    // retagged but not yet applied when the last session ended.
    const found = await window.api.expandPaths(session.paths).catch(() => [])
    if (found.length === 0) {
      if (applied) takeViewBack(applied, before)
      // Other files came in while the disk answered, and it would be read as being about them.
      if (!brought(tracksRef.current)) reportNothingReopened()
      return
    }
    pendingSessionRef.current = null
    setLaunchSession(null)
    const here = new Set(
      tracksRef.current.filter(cameAlone).map((t) => t.inputPath.normalize('NFC')),
    )
    await addPaths(
      found.filter((path) => !here.has(path.normalize('NFC'))),
      edits,
    )
    if (session.sides) restoreSides(session.sides)
    if (view && (view.selectedPath || view.selectedPaths.length > 0))
      selectRestored(view.selectedPath, view.selectedPaths)
    if (view?.playback) resumePlayback(view.playback.path, view.playback.time)
  })
  useEffect(() => {
    let cancelled = false
    void window.api.getLastSession().then((session) => {
      if (cancelled) return
      setRead(true)
      if (session.paths.length === 0) return
      pendingSessionRef.current = session
      if (!loadedRef.current) setLaunchSession(session)
    })
    void window.api.loadPreviousSession().then((previous) => {
      if (!cancelled) previousSessionRef.current = previous
    })
    return () => {
      cancelled = true
    }
  }, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: brought reads only what is declared
  useEffect(() => {
    if (!brought(tracks)) return
    loadedRef.current = true
    setLaunchSession(null)
  }, [tracks, recovered])
  // Saved alone they would take the place of the session that is offered. Until it is read nobody
  // knows if there is one.
  const waiting = (): boolean =>
    !loadedRef.current &&
    (!read || pendingSessionRef.current !== null) &&
    tracksRef.current.some((t) => t.inFiles)

  // What the next launch offers to reopen: the Files list's source paths plus each
  // track's staged edits, rewritten as they change so a crash or forced quit loses (at
  // most) the last second of retagging. The signature guard skips no-op renders
  // (progress ticks mint new track objects constantly without touching the payload),
  // the debounce coalesces a burst of keystrokes into one atomic write, and the
  // launch-time empty list is never saved (null sentinel), or it would wipe the stored
  // session before the reopen offer could restore it.
  const SESSION_SAVE_DEBOUNCE_MS = 1_000
  const savedSessionSig = useRef<string | null>(null)
  const sessionSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const writeSettled = useStableCallback(
    (
      save: (
        paths: string[],
        edits: Record<string, SessionEdit>,
        view: SessionView,
        baked: Record<string, SessionBaked>,
        sides?: SavedSide[],
      ) => void,
    ): void => {
      // The rows come before their sides: written now, the session would lose them. One without
      // sides has nothing to wait for, and on a drive that does not answer it would wait for good.
      if (sidesComing.current || waiting()) return
      const settled = tracksRef.current.filter((t) => t.inFiles)
      if (settled.some((t) => t.loadingMeta)) return
      const paths = settled.map((t) => t.inputPath)
      const edits = sessionEdits(settled)
      const baked = sessionBaked(settled)
      const view = {
        ...sessionViewOf(
          store.getState(),
          selectedPathRef.current,
          playbackPosition(),
          selectedPathsRef.current,
        ),
        ...tracksListView(),
      }
      const saved = savedSides(sides, settled)
      const kept = saved.length > 0 ? saved : undefined
      const sig = JSON.stringify({ paths, edits, view, baked, kept })
      if (sig === savedSessionSig.current) return
      savedSessionSig.current = sig
      save(paths, edits, view, baked, kept)
      setSaved(true)
    },
  )
  const selectedPathRef = useRef(selectedPath)
  selectedPathRef.current = selectedPath
  const selectedPathsRef = useRef(selectedPaths)
  selectedPathsRef.current = selectedPaths
  const viewSig = `${useAppStore(store, (s) => JSON.stringify(sessionViewOf(s, null, null, [])))}|${selectedPath}|${selectedPaths.join('\n')}`
  // biome-ignore lint/correctness/useExhaustiveDependencies: viewSig, read and reopenings are triggers only, the view itself is read when the timer fires. tracksRef is read inside the debounced timer, on purpose — the write must snapshot the list as it SETTLES, not as it looked when the burst began. `tracks` stays the trigger; declaring the ref as a dependency would re-run the effect on every mutation, which is the per-render work this indirection exists to shed.
  useEffect(() => {
    // Rows whose metadata read is still in flight would snapshot half-loaded state —
    // and during a session restore that would overwrite the very edits being restored
    // — so the save waits for the import to settle.
    const files = tracks.filter((t) => t.inFiles)
    if (files.some((t) => t.loadingMeta)) return
    if (savedSessionSig.current === null && files.length === 0) return
    // Everything expensive happens on the debounced side, not here. The signature used to
    // be built (a full serialize of every path and every staged edit) in the effect body to
    // decide whether to schedule a write — so it ran on EVERY tracks identity change: each
    // keystroke in the editor, each progress tick of a conversion. On a large edited crate
    // that is a multi-hundred-KB stringify per keystroke, on the main thread, paid by a
    // guard whose whole purpose was to avoid work. Rescheduling the timer is cheap; the
    // serialize now happens once per settled burst, where the dedupe still catches the
    // no-op renders before any IPC goes out.
    if (sessionSaveTimer.current) clearTimeout(sessionSaveTimer.current)
    sessionSaveTimer.current = setTimeout(() => {
      sessionSaveTimer.current = null
      writeSettled((paths, edits, view, baked, sides) => {
        const saved = window.api.saveLastSession(paths, edits, view, baked, sides)
        if (paths.length > 0) return
        void saved
          .then(() => window.api.loadPreviousSession())
          .then((previous) => {
            previousSessionRef.current = previous
          })
      })
    }, SESSION_SAVE_DEBOUNCE_MS)
  }, [tracks, viewSig, sides, read, reopenings])
  // A quit or a closed window inside the debounce kills the timer with the page, losing
  // the last second of edits. The page going away writes the pending save at once, and
  // synchronously: an async IPC sent from a dying page is not sure to reach main. It also
  // writes with nothing pending, since the spot in the playing track schedules no save,
  // but never before this run has saved: that would wipe the session the launch offered.
  // Text still in a field's typing pause is committed first, which reaches tracksRef at once.
  useEffect(() => {
    const flush = (): void => {
      flushPendingEdits()
      if (!sessionSaveTimer.current && savedSessionSig.current === null) return
      if (sessionSaveTimer.current) clearTimeout(sessionSaveTimer.current)
      sessionSaveTimer.current = null
      writeSettled(window.api.saveLastSessionSync)
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      if (sessionSaveTimer.current) clearTimeout(sessionSaveTimer.current)
    }
  }, [writeSettled])

  const canReopen = useStableCallback(
    () =>
      !reopeningRef.current &&
      !brought(tracksRef.current) &&
      (pendingSessionRef.current ?? previousSessionRef.current) !== null,
  )
  const reopen = useStableCallback(async () => {
    if (!canReopen()) return
    reopeningRef.current = true
    setReopening(true)
    try {
      const session = pendingSessionRef.current ?? (await window.api.loadPreviousSession())
      if (brought(tracksRef.current)) return
      // Its files were there at launch and are not any more.
      if (!session) reportNothingReopened()
      else await restoreSession(session)
    } finally {
      endReopening()
    }
  })
  return {
    offered: reopening ? 0 : (launchSession?.paths.length ?? 0),
    canReopen,
    reopen,
    held: !saved,
  }
}
