import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isRecoveryUrl, mediaRecoveryUrl, mediaReloadUrl, mediaUrl } from '../../../shared/media'
import { stopAuditionsOf } from '../lib/auditionHolds'
import { EPISODE_MOVED_ON_SECONDS, reloadBudget } from '../lib/errorReloads'
import { isWindows } from '../lib/platform'
import type { TrackItem } from '../types'

// Why the track is at rest: it never sounded, or it was sounding and nothing gets past that spot.
export type Unplayable = 'unopened' | 'cutOut'

export const UNPLAYABLE_SAYS = {
  unopened: {
    title: 'player.cannotOpen',
    short: 'player.cannotOpenShort',
    why: 'player.cannotOpenFile',
  },
  cutOut: { title: 'player.cutOut', short: 'player.cutOutShort', why: 'player.cutOutFile' },
} as const satisfies Record<Unplayable, { title: string; short: string; why: string }>

interface Params {
  tracks: TrackItem[]
  // The anchor track: the follow-selection effect plays it while the player is open,
  // and the card falls back to it between opening and the first track loading.
  selected: TrackItem | null
  selectedId: string | null
  // Called once per play of a track, when it has sounded for LISTENED_SECONDS.
  onListened?: (path: string) => void
  // Called whenever the DJ starts it, so App stops the mix decks: the two never sound at once.
  onStart?: () => void
  // Called when a track cannot be played at all, its repaired stream included.
  onFailed?: (path: string, how: Unplayable) => void
  // False while picking a row is about something else (the mix decks are in view or playing),
  // so the open card stays on its track instead of starting the picked one. Opening the card
  // is still a start.
  follows?: () => boolean
}

// How long a track has to actually sound before it counts as heard: a stray double-click
// that plays half a second must not tick it off the list still to go through.
export const LISTENED_SECONDS = 5
// A step of the clock longer than this between two timeupdates is a jump along the track,
// not time heard (the element reports about four times a second while it plays).
const MAX_HEARD_STEP = 1

// Longer than the double-click interval of macOS and Windows (500 ms by default): a row the
// selection started this recently is the one the double click's own first click selected.
// Stopping a row on purpose this soon after it started is no gesture anyone makes.
const SAME_GESTURE_MS = 1000

// The selection has to rest this long before its playable is warmed, so arrowing
// through a crate doesn't fire a transcode per row it passes.
const PREWARM_SETTLE_MS = 400

export interface Player {
  // The shared <audio> element App renders; LivePlayer subscribes to it directly so
  // the playback clock never re-renders the app tree.
  audioRef: React.RefObject<HTMLAudioElement | null>
  playerVisible: boolean
  // The track whose card the player shows: the playing one, or the selection fallback.
  playerTrack: TrackItem | null
  // The playing track came to rest: nothing Surco tried plays it. Until it is started again.
  unplayable: Unplayable | null
  togglePlay: () => void
  // The card's Play/Pause. On a track at rest it starts it again from where it stopped.
  playPause: () => void
  // Starts the playing track over, for continuous playback reaching a second copy of the
  // track that just ended: the selection it follows changes row and not track.
  replay: () => void
  // The card's waveform and progress bar: moves the playhead to an absolute time.
  scrub: (seconds: number) => void
  // Nudge the playhead by ±seconds (the ←/→ shortcuts, live while the player is open).
  seek: (delta: number) => void
  // The double-click-a-row gesture: plays that track (opening the player), or stops it
  // when it's already the one playing — a play/stop toggle on the row itself.
  toggleTrack: (track: TrackItem) => void
  closePlayer: () => void
  // On Windows, drops the stream when it is holding `path`, and stops any cue or trim
  // audition of it, so a conversion about to rewrite that file can rename over it. No-op
  // for any other path, and a no-op everywhere else — see the implementation.
  releaseFile: (path: string) => Promise<void>
  // Once the conversion no longer holds `path`, reloads the file releaseFile let go of,
  // at the position and play state it had. No-op unless that release silenced the player.
  reclaimFile: (path: string) => void
  // A reopened session's spot in its track: the next play of that file starts there. Any
  // other track playing first makes it stale, so it is spent on the next play either way.
  resumeAt: (path: string, time: number) => void
  // Where the playing track is, for the session to save. Null with the player closed.
  playbackPosition: () => { path: string; time: number } | null
}

// The floating player follows the selection: while it's open, picking another
// track plays it. Space toggles its visibility; the X (or Space again) closes.
export function usePlayer({
  tracks,
  selected,
  selectedId,
  onListened,
  onStart,
  onFailed,
  follows,
}: Params): Player {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playerVisible, setPlayerVisible] = useState(false)
  // A synchronous mirror of playerVisible. The selection-follow effect reads it instead of
  // the state so a close that happens earlier in the same commit (Start over rebuilds the
  // playing track, firing the close effect, while the selection swaps to the new row in the
  // same render) is seen before React repaints — otherwise the follow effect re-arms
  // playback on the rebuilt row after its card has already closed.
  const playerVisibleRef = useRef(false)
  playerVisibleRef.current = playerVisible
  const [unplayable, setUnplayable] = useState<Unplayable | null>(null)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const playingIdRef = useRef<string | null>(null)
  playingIdRef.current = playingId

  // The path the element is currently streaming, so the rewrite watcher below can
  // tell a real file move from an ordinary re-render.
  const playingPathRef = useRef<string | null>(null)
  // The path that has sounded since the DJ started it: failing later, it did open.
  const openedRef = useRef<string | null>(null)
  // Where releaseFile left the track, so reclaimFile resumes it there.
  const releasedRef = useRef<{ path: string; time: number; paused: boolean } | null>(null)
  const resumeRef = useRef<{ path: string; time: number } | null>(null)
  const onListenedRef = useRef(onListened)
  onListenedRef.current = onListened
  const onStartRef = useRef(onStart)
  onStartRef.current = onStart
  const onFailedRef = useRef(onFailed)
  onFailedRef.current = onFailed
  const followsRef = useRef(follows)
  followsRef.current = follows
  // The error episode in course and the reload budget (see the error effect below). A start
  // the DJ asks for clears both, so a track that came to rest is never locked out of them.
  const episodeRef = useRef<{
    path: string
    at: number
    step: 'reloaded' | 'recovering' | 'rested'
  } | null>(null)
  const budgetRef = useRef(reloadBudget())
  // The track the player last started by following the selection, and when.
  const followedRef = useRef<{ id: string; at: number } | null>(null)

  // Adds up the time the playing track actually sounds, and reports it heard once.
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    let heard = { path: null as string | null, seconds: 0, last: 0, reported: false }
    const onTime = (): void => {
      const path = playingPathRef.current
      const now = audio.currentTime
      if (path !== heard.path) {
        heard = { path, seconds: 0, last: now, reported: false }
        return
      }
      const step = now - heard.last
      heard.last = now
      if (step > 0 && step <= MAX_HEARD_STEP) heard.seconds += step
      if (!path || heard.reported || heard.seconds < LISTENED_SECONDS) return
      heard.reported = true
      onListenedRef.current?.(path)
    }
    audio.addEventListener('timeupdate', onTime)
    return () => audio.removeEventListener('timeupdate', onTime)
  }, [])

  const startPlayback = useCallback((track: TrackItem, paused = false): void => {
    const audio = audioRef.current
    if (!audio) return
    // Only a genuinely different track counts as a new listen for the lifetime tally:
    // the in-place-export watcher below restarts the SAME track from its new path.
    if (track.id !== playingIdRef.current) window.api.recordStat('listened')
    episodeRef.current = null
    openedRef.current = null
    setUnplayable(null)
    budgetRef.current.reset()
    // The custom surco:// scheme streams the file from the main process, so the
    // <audio> element seeks through it without buffering the whole track in memory.
    audio.src = mediaUrl(track.inputPath)
    const resume = resumeRef.current
    resumeRef.current = null
    audio.currentTime = resume?.path === track.inputPath ? resume.time : 0
    playingPathRef.current = track.inputPath
    setPlayingId(track.id)
    // The invariant, enforced at its one source: sound implies a visible card. App renders
    // the player only on `playerVisible && playerTrack`, so any path that started audio
    // without also opening the card (a follow-selection or in-place-export restart racing a
    // close) left a track sounding with no player to see or pause it — the recurring "it
    // plays but the mini-player never appears" bug. Every playback start opening the card
    // too closes the whole class rather than one leaked sequence at a time.
    playerVisibleRef.current = true
    setPlayerVisible(true)
    if (paused) return
    onStartRef.current?.()
    audio.play().catch(() => {})
  }, [])

  const closePlayer = useCallback((): void => {
    const audio = audioRef.current
    audio?.pause()
    audio?.removeAttribute('src')
    // Removing src alone doesn't release the media resource — the spec'd teardown
    // needs load(), or the closed track's stream stays attached until the next play.
    audio?.load()
    playerVisibleRef.current = false
    setPlayerVisible(false)
    setPlayingId(null)
    setUnplayable(null)
  }, [])

  // Windows refuses to rename over a file another handle holds open, and the surco://
  // stream is exactly such a handle on the file an in-place export is about to rewrite:
  // Surco blocked its own conversion, then blamed "another program" in the error. So the
  // element is torn down before the write, releasing the OS handle. Same teardown as
  // closePlayer (pause + drop src + load, since removing src alone keeps the resource
  // attached) but the card stays open: the rewrite watcher above restarts playback from
  // the file's new path the moment the export lands, or reclaimFile below reloads it
  // where it stays, so the DJ hears it resume rather than losing the player mid-audition. Only the held path releases — silencing an
  // unrelated track the DJ is auditioning would be pure interruption.
  // Both halves are needed and neither is enough alone: the element has to let go so
  // Chromium stops re-requesting ranges, and main has to close the descriptor the
  // surco:// handler opened — the element's teardown only *asks*, asynchronously, and
  // v0.83.4 shipped that ask alone, leaving a race users hit as "it updates on the
  // third or fourth try". The awaited IPC is what turns it into a sequence.
  const releaseFile = useCallback(async (path: string): Promise<void> => {
    // Windows is the only platform that refuses the rename, so it is the only one that
    // pays for it. Elsewhere the kernel renames straight over an open descriptor: the
    // track keeps sounding from the old inode and the rewrite watcher above moves it to
    // the new path when the export lands, so the DJ never hears the gap. Cutting the
    // audio there bought nothing and cost an audition mid-track.
    if (!isWindows()) return
    // A cue or trim audition of the file holds it through its own stream, the same block.
    const auditioned = stopAuditionsOf(path)
    if (playingPathRef.current !== path) {
      if (auditioned) await window.api.releasePlayingFile(path)
      return
    }
    const audio = audioRef.current
    if (audio) releasedRef.current = { path, time: audio.currentTime, paused: audio.paused }
    audio?.pause()
    audio?.removeAttribute('src')
    audio?.load()
    await window.api.releasePlayingFile(path)
  }, [])

  // The release outlives the job on every outcome that leaves the file where it was, and
  // the rewrite watcher only restarts on a new path. Not after a close or a switch to
  // another track meanwhile: the player has moved on.
  const reclaimFile = useCallback((path: string): void => {
    const released = releasedRef.current
    if (released?.path !== path) return
    releasedRef.current = null
    const audio = audioRef.current
    if (!audio || !playingIdRef.current || playingPathRef.current !== path) return
    audio.src = mediaUrl(path)
    audio.currentTime = released.time
    if (released.paused) return
    onStartRef.current?.()
    audio.play().catch(() => {})
  }, [])

  // Removing (or clearing) the track that is playing must stop the audio: the
  // file it streamed is gone from the list, so the player would otherwise keep
  // sounding it while the card shows a different, still-selected track.
  const playing = useMemo(
    () => (playingId ? tracks.find((t) => t.id === playingId) : undefined),
    [tracks, playingId],
  )
  useEffect(() => {
    if (playingId && !playing) closePlayer()
  }, [playing, playingId, closePlayer])

  // An in-place export rewrites (and can rename) the playing track's file under the
  // stream; restart from the new path instead of holding a file that no longer exists, at
  // the spot and play state the old one had. On Windows the element let go of the old path
  // before the write, so those are the ones releaseFile kept.
  useEffect(() => {
    const from = playingPathRef.current
    const audio = audioRef.current
    if (!playing || !from || !audio || playing.inputPath === from) return
    const released = releasedRef.current?.path === from ? releasedRef.current : null
    if (released) releasedRef.current = null
    resumeRef.current = { path: playing.inputPath, time: released?.time ?? audio.currentTime }
    startPlayback(playing, released?.paused ?? audio.paused)
  }, [playing, startPlayback])

  // Invariant guard and field probe. startPlayback keeps sound and card in step, but if any
  // path ever leaves a track streaming (playingId set, the element on a real src) with the
  // card hidden — the "it plays but the mini-player never appears" bug — self-heal by
  // opening the card and log it, so a sequence that only shows up in the field lands in the
  // log rather than staying invisible. Runs after commit, so it reads the settled state.
  useEffect(() => {
    if (playingId && audioRef.current?.currentSrc && !playerVisible) {
      window.api.logError(`player invariant: track ${playingId} sounding with no card`)
      setPlayerVisible(true)
    }
  }, [playingId, playerVisible])

  // A damaged file (mid-stream corruption is common in shared rips) makes Chromium's
  // demuxer abort the whole element with a MediaError, while ffmpeg — and every other
  // player — decodes past the bad frames. The element's error event is the only signal,
  // so retry the same track through the recovery transcode; if that stream fails too,
  // come to rest rather than loop, leaving the log as the trail. Empty [] deps: the
  // element App renders is the same node for the app's whole life.
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    // One error episode of a track, from its first failure until it has played on
    // EPISODE_MOVED_ON_SECONDS past that spot (see errorReloads.ts for why not until it sounds
    // again). Most failures of a track that was sounding are no damage: a WAV or AIFF rewritten
    // so its range is refused, a FLAC whose tags were rewritten in place, a stream Windows cut
    // for a save. So the first gets one plain reload at the playhead; a second, the recovery
    // transcode, resumed there too (a damaged rip pays that one brief retry); a third, rest.
    // At most one reload and one recovery per episode, and the budget caps them all: never a
    // loop.
    const budget = budgetRef.current
    let sounded = false
    // Whether the DJ has it playing, from the element's play and pause events. Not
    // `audio.paused`: Chromium reports a refused element as paused without a pause event,
    // and a reload that trusted it stayed silent with Pause on the button.
    let wantsSound = false
    const onPlaying = (): void => {
      sounded = true
      openedRef.current = playingPathRef.current
    }
    const onTimeUpdate = (): void => {
      const episode = episodeRef.current
      // A rest is ended only by the DJ starting the track again: the playhead moving there is a
      // seek or the pause that rest sends, never the track playing on.
      if (
        episode &&
        episode.step !== 'rested' &&
        audio.currentTime >= episode.at + EPISODE_MOVED_ON_SECONDS
      )
        episodeRef.current = null
    }
    const onPlay = (): void => {
      wantsSound = true
    }
    const onPause = (): void => {
      wantsSound = false
    }
    const resume = (src: string, at: number): void => {
      audio.src = src
      audio.currentTime = at
      if (wantsSound) audio.play().catch(() => {})
    }
    const onError = (): void => {
      const path = playingPathRef.current
      if (!path || !audio.src) return
      const current = episodeRef.current?.path === path ? episodeRef.current : null
      if (current?.step === 'rested') return
      const detail = audio.error?.message ?? 'unknown'
      const reload = !current && sounded && !isRecoveryUrl(audio.src)
      const recover = !reload && current?.step !== 'recovering' && !isRecoveryUrl(audio.src)
      sounded = false
      const spent = (reload || recover) && !budget.spend()
      const at = current?.at ?? audio.currentTime
      if (reload && !spent) {
        episodeRef.current = { path, at, step: 'reloaded' }
        resume(mediaReloadUrl(path), at)
        return
      }
      if (recover && !spent) {
        episodeRef.current = { path, at, step: 'recovering' }
        window.api.logError(`playback: element rejected ${path} (${detail}), retrying repaired`)
        resume(mediaRecoveryUrl(path), at)
        return
      }
      window.api.logError(
        spent
          ? `playback: ${path} kept failing (${detail}), resting`
          : `playback: recovery stream for ${path} failed too (${detail})`,
      )
      episodeRef.current = { path, at, step: 'rested' }
      const how = openedRef.current === path ? 'cutOut' : 'unopened'
      setUnplayable(how)
      onFailedRef.current?.(path, how)
      // At rest the card shows Play. A failed element is often already marked paused without
      // a pause event, so the event is sent by hand when pause() would send none.
      if (audio.paused) audio.dispatchEvent(new Event('pause'))
      else audio.pause()
    }
    // A new source has not sounded yet, whatever the one before it did.
    const onLoadStart = (): void => {
      sounded = false
    }
    audio.addEventListener('playing', onPlaying)
    audio.addEventListener('timeupdate', onTimeUpdate)
    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('loadstart', onLoadStart)
    audio.addEventListener('error', onError)
    return () => {
      audio.removeEventListener('playing', onPlaying)
      audio.removeEventListener('timeupdate', onTimeUpdate)
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('loadstart', onLoadStart)
      audio.removeEventListener('error', onError)
    }
  }, [])

  // Chromium can't decode AIFF (Surco's default DJ format), so the surco:// handler
  // serves it as a WAV: an uncompressed one on the fly once its header is read, any
  // other one through a transcode of the whole file before the first sound. Warming
  // the resolved playable for the rested selection reads (and caches) that header,
  // or runs that transcode, ahead of time, overlapping it with the seconds the user
  // spends reading the track, so play then hits a cache. Main resolves it on its
  // own; a moved-on selection lets a started transcode finish and cache.
  useEffect(() => {
    const path = selected?.inputPath
    // Nothing to warm with no selection, and no point warming the track already
    // streaming under the element — its playable is resolved and cached.
    if (!path || selectedId === playingIdRef.current) return
    const id = setTimeout(() => window.api.prewarmPlayback(path), PREWARM_SETTLE_MS)
    return () => clearTimeout(id)
  }, [selectedId, selected?.inputPath])

  // Space toggles the player's visibility; the selection effect below starts
  // playback when it opens.
  function togglePlay(): void {
    if (playerVisible) closePlayer()
    else if (selected) setPlayerVisible(true)
  }

  // Nudge the playhead by delta seconds (the ←/→ shortcuts). Reads the live element so it
  // stays in step with the clock LivePlayer owns, and clamps to the file's bounds.
  const resumeAt = useCallback((path: string, time: number): void => {
    resumeRef.current = { path, time }
  }, [])

  const playbackPosition = useCallback((): { path: string; time: number } | null => {
    const audio = audioRef.current
    const path = playingPathRef.current
    if (!audio || !path || !playingIdRef.current) return null
    return { path, time: audio.currentTime }
  }, [])

  // At rest the element is a failed one, and Chromium ignores play() on it: the card's Play
  // did nothing at all. So Play there loads the track afresh at the playhead, where it came to
  // rest (a refused recovery rests at a seek, past where the episode began), and the DJ asking
  // for it again earns it a fresh episode and budget, as any start does.
  const playPause = useCallback((): void => {
    const audio = audioRef.current
    if (!audio) return
    const path = playingPathRef.current
    const rested = episodeRef.current
    if (path && rested?.path === path && rested.step === 'rested') {
      episodeRef.current = null
      setUnplayable(null)
      budgetRef.current.reset()
      const at = audio.currentTime
      audio.src = mediaUrl(path)
      audio.currentTime = at
      onStartRef.current?.()
      audio.play().catch(() => {})
      return
    }
    if (!audio.paused) {
      audio.pause()
      return
    }
    onStartRef.current?.()
    audio.play().catch(() => {})
  }, [])

  const replay = useCallback((): void => {
    const audio = audioRef.current
    if (!audio || !playingIdRef.current) return
    audio.currentTime = 0
    onStartRef.current?.()
    audio.play().catch(() => {})
  }, [])

  // A failed element ignores a seek, so at rest a click on the waveform loads the track again
  // at that spot, silent: the card shows where it is and Play starts there, which is how a DJ
  // skips past a damaged spot. The rest holds until Play, so a load that fails again stays put.
  const scrub = useCallback((seconds: number): void => {
    const audio = audioRef.current
    if (!audio) return
    const path = playingPathRef.current
    const rested = episodeRef.current
    if (path && rested?.path === path && rested.step === 'rested') {
      audio.src = mediaUrl(path)
      audio.currentTime = seconds
      return
    }
    if (Number.isFinite(audio.duration))
      audio.currentTime = Math.min(Math.max(seconds, 0), audio.duration)
  }, [])

  const seek = useCallback((delta: number): void => {
    const audio = audioRef.current
    if (!audio || !Number.isFinite(audio.duration)) return
    audio.currentTime = Math.min(Math.max(audio.currentTime + delta, 0), audio.duration)
  }, [])

  const wasVisibleRef = useRef(false)
  // While the player is open, opening it or selecting another track plays that
  // track. Guarded against re-playing the one already loaded.
  // biome-ignore lint/correctness/useExhaustiveDependencies: selectedId is the trigger; `selected` is read fresh, and depending on it would re-fire every render.
  useEffect(() => {
    const opening = playerVisible && !wasVisibleRef.current
    wasVisibleRef.current = playerVisible
    if (!opening && followsRef.current?.() === false) return
    if (playerVisibleRef.current && selected && selected.id !== playingIdRef.current) {
      followedRef.current = { id: selected.id, at: Date.now() }
      startPlayback(selected)
    }
  }, [selectedId, playerVisible, startPlayback])

  // Double-clicking a row toggles it: play the track (opening the player) unless it's
  // already the one playing, in which case stop. Keyed off the live playingId ref so the
  // callback stays stable and the memoized rows don't re-render on every play/stop.
  const toggleTrack = useCallback(
    (track: TrackItem): void => {
      // startPlayback opens the card itself (the invariant lives there), so this only
      // chooses between play and stop. With the player open, a double click's first click
      // selects the row and the player follows it, so the row is already playing when the
      // double click lands: that is the DJ asking for it, not stopping it.
      const followed = followedRef.current
      followedRef.current = null
      if (playingIdRef.current !== track.id) startPlayback(track)
      else if (followed?.id !== track.id || Date.now() - followed.at >= SAME_GESTURE_MS)
        closePlayer()
    },
    [startPlayback, closePlayer],
  )

  // Falls back to the selection so the card still renders for the brief moment
  // between opening and the first track loading.
  const playerTrack = playing ?? selected

  return {
    audioRef,
    playerVisible,
    playerTrack,
    unplayable,
    togglePlay,
    playPause,
    replay,
    scrub,
    seek,
    toggleTrack,
    closePlayer,
    releaseFile,
    reclaimFile,
    resumeAt,
    playbackPosition,
  }
}
