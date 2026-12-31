// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import type React from 'react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isRecoveryUrl, mediaPathFromUrl } from '../../../shared/media'
import type { TrackMetadata } from '../../../shared/types'
import { holdForAudition } from '../lib/auditionHolds'
import {
  EPISODE_MOVED_ON_SECONDS,
  ERROR_RELOAD_WINDOW_MS,
  MAX_ERROR_RELOADS,
} from '../lib/errorReloads'
import type { TrackItem } from '../types'
import { LISTENED_SECONDS, type Unplayable, usePlayer } from './usePlayer'

afterEach(cleanup)

beforeEach(() => {
  ;(window as unknown as { api: unknown }).api = {
    recordStat: vi.fn(),
    logError: vi.fn(),
    releasePlayingFile: vi.fn().mockResolvedValue(undefined),
  }
})

function track(id: string, inputPath: string): TrackItem {
  return {
    id,
    inputPath,
    fileName: id,
    listLabel: id,
    query: '',
    status: 'idle',
    meta: {} as TrackMetadata,
  }
}

function Harness({
  tracks,
  onStart,
  onFailed,
}: {
  tracks: TrackItem[]
  onStart?: () => void
  onFailed?: (path: string, how: Unplayable) => void
}): React.JSX.Element {
  const { audioRef, unplayable, togglePlay, playPause, scrub, replay } = usePlayer({
    tracks,
    selected: tracks[0] ?? null,
    selectedId: tracks[0]?.id ?? null,
    onStart,
    onFailed,
  })
  return (
    <>
      {/* biome-ignore lint/a11y/useMediaCaption: silent test fixture */}
      <audio ref={audioRef} data-testid="audio" />
      <output data-testid="unplayable">{String(unplayable)}</output>
      <button type="button" data-testid="toggle" onClick={togglePlay} />
      <button type="button" data-testid="play-pause" onClick={playPause} />
      <button type="button" data-testid="scrub-60" onClick={() => scrub(60)} />
      <button type="button" data-testid="replay" onClick={replay} />
    </>
  )
}

describe('usePlayer', () => {
  // The mix decks and this player never sound together: every start here, opening the card
  // or its Play, tells App so it stops the decks. A pause starts nothing.
  it('pauses the decks when the mini player starts', () => {
    const onStart = vi.fn()
    render(<Harness tracks={[track('a', '/m/a.wav')]} onStart={onStart} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    let paused = true
    audio.play = vi.fn(async () => {
      paused = false
    })
    audio.pause = vi.fn(() => {
      paused = true
    })
    Object.defineProperty(audio, 'paused', { get: () => paused })
    audio.load = vi.fn()
    fireEvent.click(screen.getByTestId('toggle'))
    expect(onStart).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByTestId('play-pause'))
    expect(audio.pause).toHaveBeenCalled()
    expect(onStart).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByTestId('play-pause'))
    expect(onStart).toHaveBeenCalledTimes(2)
  })

  // An in-place export rewrites (and can rename) the playing track's file under the
  // stream; the element must restart from the new path instead of holding a file
  // that no longer exists.
  it('restarts the stream when an in-place export moves the playing file', () => {
    const { rerender } = render(<Harness tracks={[track('a', '/m/a.wav')]} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()

    fireEvent.click(screen.getByTestId('toggle'))
    expect(audio.src).toContain('a.wav')

    rerender(<Harness tracks={[track('a', '/m/a-renamed.aiff')]} />)
    expect(audio.src).toContain('a-renamed.aiff')
  })

  // Right-click "Start over" rebuilds the playing track under a fresh id (same file) and
  // moves the selection onto it. The player must stop with the track it was sounding —
  // not silently re-arm playback on the rebuilt row after its card has already closed,
  // which left the audio playing with no visible player to pause it.
  it('stops playback when Start over rebuilds the playing track under a new id', () => {
    const { rerender } = render(<Harness tracks={[track('a', '/m/a.wav')]} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()

    fireEvent.click(screen.getByTestId('toggle'))
    expect(audio.play).toHaveBeenCalledTimes(1)
    expect(audio.src).toContain('a.wav')

    rerender(<Harness tracks={[track('a2', '/m/a.wav')]} />)

    expect(audio.pause).toHaveBeenCalled()
    expect(audio.play).toHaveBeenCalledTimes(1)
    expect(audio.getAttribute('src')).toBeNull()
  })

  // A playlist can hold a track twice in a row. When the first copy ends the selection moves
  // to the second and its track stays the same, so following the selection starts nothing:
  // continuous playback asks for the track again, on the stream it already has.
  it('plays the track that ended from its start when asked to play it again', () => {
    const onStart = vi.fn()
    render(<Harness tracks={[track('a', '/m/a.wav')]} onStart={onStart} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
    fireEvent.click(screen.getByTestId('toggle'))
    const src = audio.src
    audio.currentTime = 240
    fireEvent.click(screen.getByTestId('replay'))
    expect(audio.currentTime).toBe(0)
    expect(audio.play).toHaveBeenCalledTimes(2)
    expect(onStart).toHaveBeenCalledTimes(2)
    expect(audio.src).toBe(src)
    expect(audio.load).not.toHaveBeenCalled()
  })

  it('plays nothing again once the player is closed', () => {
    render(<Harness tracks={[track('a', '/m/a.wav')]} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
    fireEvent.click(screen.getByTestId('toggle'))
    fireEvent.click(screen.getByTestId('toggle'))
    fireEvent.click(screen.getByTestId('replay'))
    expect(audio.play).toHaveBeenCalledTimes(1)
  })

  // App re-renders on every metadata flush; with a library of thousands of tracks and
  // nothing playing there is no track to look up, and scanning the list for one made each
  // edit pay for the whole library.
  it('does not scan the list while nothing plays', () => {
    const tracks = [track('a', '/m/a.wav'), track('b', '/m/b.wav')]
    const { rerender } = renderHook(
      ({ list }) => usePlayer({ tracks: list, selected: null, selectedId: null }),
      { initialProps: { list: tracks } },
    )
    const next = [...tracks]
    const find = vi.spyOn(next, 'find')
    const some = vi.spyOn(next, 'some')
    rerender({ list: next })
    expect(find).not.toHaveBeenCalled()
    expect(some).not.toHaveBeenCalled()
  })
})

// Windows refuses to rename over a file another handle holds open, and the surco://
// stream IS such a handle on the very file an in-place export rewrites. Surco was
// blocking itself: the export's rename hit EPERM and told the DJ to close "another
// program" that was Surco's own player. Releasing the element before the write is
// what unblocks it, so these cover the release contract the conversion depends on.
// Every case here pins win32: the release only happens there, and the macOS block
// below covers the platform that keeps playing.
describe('usePlayer releaseFile', () => {
  beforeEach(() => {
    ;(window as unknown as { api: { platform: string } }).api.platform = 'win32'
  })

  function ReleaseHarness({
    tracks,
    releasePath,
  }: {
    tracks: TrackItem[]
    releasePath: string
  }): React.JSX.Element {
    const { audioRef, togglePlay, releaseFile } = usePlayer({
      tracks,
      selected: tracks[0] ?? null,
      selectedId: tracks[0]?.id ?? null,
    })
    return (
      <>
        {/* biome-ignore lint/a11y/useMediaCaption: silent test fixture */}
        <audio ref={audioRef} data-testid="audio" />
        <button type="button" data-testid="toggle" onClick={togglePlay} />
        <button type="button" data-testid="release" onClick={() => releaseFile(releasePath)} />
      </>
    )
  }

  function playing(inputPath: string, releasePath: string): HTMLAudioElement {
    render(<ReleaseHarness tracks={[track('a', inputPath)]} releasePath={releasePath} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
    fireEvent.click(screen.getByTestId('toggle'))
    return audio
  }

  // Removing src alone doesn't release the media resource — the spec'd teardown needs
  // load(). Without it the OS handle survives and the rename fails exactly as before,
  // so asserting on load() is what proves the file is actually free, not just detached.
  it('tears the element down so the export can rename over the streamed file', () => {
    const audio = playing('/m/a.mp3', '/m/a.mp3')
    expect(audio.src).toContain('a.mp3')

    fireEvent.click(screen.getByTestId('release'))

    expect(audio.pause).toHaveBeenCalled()
    expect(audio.getAttribute('src')).toBeNull()
    expect(audio.load).toHaveBeenCalled()
  })

  // Converting track B must not silence track A the DJ is auditioning: only the file
  // actually being written is held, so releasing anything else is pure interruption.
  it('leaves the stream alone when another track is the one being written', () => {
    const audio = playing('/m/a.mp3', '/m/other.mp3')

    fireEvent.click(screen.getByTestId('release'))

    expect(audio.pause).not.toHaveBeenCalled()
    expect(audio.src).toContain('a.mp3')
  })

  // The element teardown alone is what v0.83.4 shipped, and the bug survived it: the
  // OS handle lives in main, held by the surco:// handler's read stream, and dropping
  // the src only asks Chromium to cancel. Main must be told, and the caller must be
  // able to wait for it — otherwise the rename races the descriptor.
  it('asks main to close the descriptor and reports when it is gone', async () => {
    playing('/m/a.mp3', '/m/a.mp3')

    fireEvent.click(screen.getByTestId('release'))

    await waitFor(() => expect(window.api.releasePlayingFile).toHaveBeenCalledWith('/m/a.mp3'))
  })

  // A cue or trim audition streams the file through its own element, and its descriptor
  // blocked the rename just like the player's: the conversion failed blaming "another
  // program", which was Surco. The release has to stop it and close its stream in main.
  it('stops an audition of the file and asks main to close its stream', async () => {
    const audio = playing('/m/a.mp3', '/m/cued.mp3')
    const stopAudition = vi.fn()
    const unhold = holdForAudition('/m/cued.mp3', stopAudition)
    try {
      fireEvent.click(screen.getByTestId('release'))

      expect(stopAudition).toHaveBeenCalled()
      await waitFor(() => expect(window.api.releasePlayingFile).toHaveBeenCalledWith('/m/cued.mp3'))
      expect(audio.pause).not.toHaveBeenCalled()
    } finally {
      unhold()
    }
  })

  // Releasing an unrelated file must not reach main either: destroying another track's
  // stream would stop the audition the DJ is listening to.
  it('does not ask main to close a file the player is not holding', () => {
    playing('/m/a.mp3', '/m/other.mp3')

    fireEvent.click(screen.getByTestId('release'))

    expect(window.api.releasePlayingFile).not.toHaveBeenCalled()
  })
})

// The release silences the player before a conversion, but only an in-place export that
// moves the file gives the watcher a new path to restart from. Converting elsewhere, an
// update under the same name, a declined overwrite or a failed job left the card open and
// mute with no source; handing the file back must resume it where the DJ was.
describe('usePlayer reclaimFile', () => {
  beforeEach(() => {
    ;(window as unknown as { api: { platform: string } }).api.platform = 'win32'
  })

  function ReclaimHarness({
    tracks,
    onStart,
  }: {
    tracks: TrackItem[]
    onStart?: () => void
  }): React.JSX.Element {
    const { audioRef, togglePlay, releaseFile, reclaimFile } = usePlayer({
      tracks,
      selected: tracks[0] ?? null,
      selectedId: tracks[0]?.id ?? null,
      onStart,
    })
    return (
      <>
        {/* biome-ignore lint/a11y/useMediaCaption: silent test fixture */}
        <audio ref={audioRef} data-testid="audio" />
        <button type="button" data-testid="toggle" onClick={togglePlay} />
        <button type="button" data-testid="release" onClick={() => releaseFile('/m/a.mp3')} />
        <button type="button" data-testid="reclaim" onClick={() => reclaimFile('/m/a.mp3')} />
      </>
    )
  }

  function playing(onStart?: () => void): HTMLAudioElement {
    render(<ReclaimHarness tracks={[track('a', '/m/a.mp3')]} onStart={onStart} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
    fireEvent.click(screen.getByTestId('toggle'))
    return audio
  }

  it('reloads the released file and plays on from where it was', () => {
    const audio = playing()
    Object.defineProperty(audio, 'paused', { configurable: true, get: () => false })
    audio.currentTime = 42
    fireEvent.click(screen.getByTestId('release'))
    expect(audio.getAttribute('src')).toBeNull()

    fireEvent.click(screen.getByTestId('reclaim'))

    expect(mediaPathFromUrl(audio.src)).toBe('/m/a.mp3')
    expect(audio.currentTime).toBe(42)
    expect(audio.play).toHaveBeenCalledTimes(2)
  })

  // Playing on after the export is a start like any other: the mix decks stop, so the two never
  // sound together. A track that was paused starts nothing.
  it('stops the decks when a released track plays on', () => {
    const onStart = vi.fn()
    const audio = playing(onStart)
    let paused = false
    Object.defineProperty(audio, 'paused', { configurable: true, get: () => paused })
    fireEvent.click(screen.getByTestId('release'))
    fireEvent.click(screen.getByTestId('reclaim'))
    expect(onStart).toHaveBeenCalledTimes(2)
    paused = true
    fireEvent.click(screen.getByTestId('release'))
    fireEvent.click(screen.getByTestId('reclaim'))
    expect(onStart).toHaveBeenCalledTimes(2)
  })

  it('reloads a paused track without starting it', () => {
    const audio = playing()
    Object.defineProperty(audio, 'paused', { configurable: true, get: () => true })
    fireEvent.click(screen.getByTestId('release'))

    fireEvent.click(screen.getByTestId('reclaim'))

    expect(mediaPathFromUrl(audio.src)).toBe('/m/a.mp3')
    expect(audio.play).toHaveBeenCalledTimes(1)
  })

  // A player closed while the job ran must stay closed.
  it('leaves a player closed meanwhile alone', () => {
    const audio = playing()
    fireEvent.click(screen.getByTestId('release'))
    fireEvent.click(screen.getByTestId('toggle'))

    fireEvent.click(screen.getByTestId('reclaim'))

    expect(audio.getAttribute('src')).toBeNull()
    expect(audio.play).toHaveBeenCalledTimes(1)
  })

  it('does nothing for a file it never released', () => {
    const audio = playing()

    fireEvent.click(screen.getByTestId('reclaim'))

    expect(audio.load).not.toHaveBeenCalled()
    expect(audio.play).toHaveBeenCalledTimes(1)
  })
})

// A conversion that renames the playing file in place moves the stream to the new path. The
// DJ was somewhere in the track, maybe paused on a cue: restarting from 0:00 and playing
// threw that spot away and sounded a track they had stopped.
describe('usePlayer moving to a renamed file', () => {
  function MoveHarness({ tracks }: { tracks: TrackItem[] }): React.JSX.Element {
    const { audioRef, togglePlay, releaseFile } = usePlayer({
      tracks,
      selected: tracks[0] ?? null,
      selectedId: tracks[0]?.id ?? null,
    })
    return (
      <>
        {/* biome-ignore lint/a11y/useMediaCaption: silent test fixture */}
        <audio ref={audioRef} data-testid="audio" />
        <button type="button" data-testid="toggle" onClick={togglePlay} />
        <button type="button" data-testid="release" onClick={() => releaseFile('/m/a.wav')} />
      </>
    )
  }

  function playingAt(time: number, paused: boolean) {
    const view = render(<MoveHarness tracks={[track('a', '/m/a.wav')]} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
    fireEvent.click(screen.getByTestId('toggle'))
    Object.defineProperty(audio, 'paused', { configurable: true, get: () => paused })
    audio.currentTime = time
    const rename = () => view.rerender(<MoveHarness tracks={[track('a', '/m/a.aiff')]} />)
    return { audio, rename }
  }

  it('plays on from the same spot in the renamed file', () => {
    const { audio, rename } = playingAt(42, false)

    rename()

    expect(mediaPathFromUrl(audio.src)).toBe('/m/a.aiff')
    expect(audio.currentTime).toBe(42)
    expect(audio.play).toHaveBeenCalledTimes(2)
  })

  it('stays paused at the same spot in the renamed file', () => {
    const { audio, rename } = playingAt(42, true)

    rename()

    expect(mediaPathFromUrl(audio.src)).toBe('/m/a.aiff')
    expect(audio.currentTime).toBe(42)
    expect(audio.play).toHaveBeenCalledTimes(1)
  })

  // On Windows the element was torn down before the write, so it sits paused at 0:00: where
  // the track was and whether it sounded are what the release kept.
  it('picks up on Windows where the release left the track, sounding as it was', () => {
    ;(window as unknown as { api: { platform: string } }).api.platform = 'win32'
    const { audio, rename } = playingAt(42, false)
    fireEvent.click(screen.getByTestId('release'))
    Object.defineProperty(audio, 'paused', { configurable: true, get: () => true })
    audio.currentTime = 0

    rename()

    expect(mediaPathFromUrl(audio.src)).toBe('/m/a.aiff')
    expect(audio.currentTime).toBe(42)
    expect(audio.play).toHaveBeenCalledTimes(2)
  })
})

// Only Windows refuses the rename, so only Windows pays for it. Everywhere else the
// kernel renames happily over an open descriptor — the playing track keeps sounding
// from the old inode until the rewrite watcher moves it to the new path — so cutting
// the audio there buys nothing and costs the DJ the audition mid-track. This is the
// whole point of the platform gate: silence is a Windows tax, not a universal one.
describe('usePlayer releaseFile off Windows', () => {
  function ReleaseHarness({ releasePath }: { releasePath: string }): React.JSX.Element {
    const tracks = [track('a', '/m/a.mp3')]
    const { audioRef, togglePlay, releaseFile } = usePlayer({
      tracks,
      selected: tracks[0],
      selectedId: tracks[0].id,
    })
    return (
      <>
        {/* biome-ignore lint/a11y/useMediaCaption: silent test fixture */}
        <audio ref={audioRef} data-testid="audio" />
        <button type="button" data-testid="toggle" onClick={togglePlay} />
        <button type="button" data-testid="release" onClick={() => releaseFile(releasePath)} />
      </>
    )
  }

  function playingOn(platform: string): HTMLAudioElement {
    ;(window as unknown as { api: { platform: string } }).api.platform = platform
    render(<ReleaseHarness releasePath="/m/a.mp3" />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
    fireEvent.click(screen.getByTestId('toggle'))
    return audio
  }

  it('keeps the track sounding when the export rewrites the file on macOS', () => {
    const audio = playingOn('darwin')

    fireEvent.click(screen.getByTestId('release'))

    expect(audio.pause).not.toHaveBeenCalled()
    expect(audio.src).toContain('a.mp3')
    expect(audio.load).not.toHaveBeenCalled()
  })

  // Tearing down the element is only half the release; main closing the descriptor is
  // the half that actually costs the audio. Asserting main is never asked proves the
  // gate stops the whole sequence, not just its renderer half.
  it('never asks main to close the descriptor on macOS', () => {
    playingOn('darwin')

    fireEvent.click(screen.getByTestId('release'))

    expect(window.api.releasePlayingFile).not.toHaveBeenCalled()
  })

  it('keeps the track sounding on Linux too', () => {
    const audio = playingOn('linux')

    fireEvent.click(screen.getByTestId('release'))

    expect(audio.pause).not.toHaveBeenCalled()
    expect(window.api.releasePlayingFile).not.toHaveBeenCalled()
  })
})

// A damaged file (mid-stream corruption is common in shared rips) kills the whole
// element with a MediaError while every other player sails past the bad frames. The
// element's error event is the only signal there is; without a retry through the
// recovery transcode the card just sits silent at 0:00 with no hint of why.
// The code Chromium gives an element whose range request was refused.
const MEDIA_ERR_NETWORK = 2

describe('usePlayer decode-failure recovery', () => {
  function playedTrack(
    inputPath: string,
    onFailed?: (path: string, how: Unplayable) => void,
  ): HTMLAudioElement {
    render(<Harness tracks={[track('a', inputPath)]} onFailed={onFailed} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
    fireEvent.click(screen.getByTestId('toggle'))
    // What the real element fires when play() is asked.
    fireEvent.play(audio)
    return audio
  }

  // currentTime as the element would report it, and every position the player sets.
  function clock(audio: HTMLAudioElement, at: number): number[] {
    const placed: number[] = []
    Object.defineProperty(audio, 'currentTime', {
      get: () => at,
      set: (t: number) => placed.push(t),
      configurable: true,
    })
    return placed
  }

  const failWith = (audio: HTMLAudioElement, code: number) => {
    Object.defineProperty(audio, 'error', { value: { code }, configurable: true })
    fireEvent.error(audio)
  }

  it('retries a stream the element rejected through the recovery transcode', () => {
    const audio = playedTrack('/m/damaged.flac')
    expect(isRecoveryUrl(audio.src)).toBe(false)
    fireEvent.error(audio)
    expect(isRecoveryUrl(audio.src)).toBe(true)
    expect(mediaPathFromUrl(audio.src)).toBe('/m/damaged.flac')
    expect(audio.play).toHaveBeenCalledTimes(2)
  })

  // A track rewritten at the same path while it sounds (an in-place Update, a tag or cue
  // save) is refused to the element that started on the old file, which errors instead of
  // decoding new bytes with the old header. That is no damage: the player reloads the file
  // once from where it was, and only a failure before it sounds again goes to the recovery
  // transcode, a whole re-encode of the file.
  it('reloads a track that was sounding once from where it was before trying the recovery transcode', () => {
    const audio = playedTrack('/m/rewritten.aiff')
    fireEvent.play(audio)
    fireEvent.playing(audio)
    // Chromium reports a refused element as paused without any pause event: measured in the
    // app, a reload that trusted it left the track silent with Pause on the button.
    Object.defineProperty(audio, 'paused', { value: true, configurable: true })
    Object.defineProperty(audio, 'error', {
      value: { code: MEDIA_ERR_NETWORK },
      configurable: true,
    })
    const placed: number[] = []
    Object.defineProperty(audio, 'currentTime', {
      get: () => 42,
      set: (t: number) => placed.push(t),
      configurable: true,
    })
    fireEvent.error(audio)
    expect(isRecoveryUrl(audio.src)).toBe(false)
    expect(mediaPathFromUrl(audio.src)).toBe('/m/rewritten.aiff')
    expect(placed).toEqual([42])
    expect(audio.play).toHaveBeenCalledTimes(2)
    fireEvent.error(audio)
    expect(isRecoveryUrl(audio.src)).toBe(true)
    expect(audio.play).toHaveBeenCalledTimes(3)
  })

  // A FLAC whose tags were rewritten in place while it sounded fails its next read with
  // a decode error; so does a stream Windows cut for a save. Neither is damage: one plain
  // reload at the playhead plays on. A damaged rip pays that one brief retry, then recovers.
  it('reloads a sounding track once at the playhead on any error, before the recovery transcode', () => {
    const audio = playedTrack('/m/retagged.flac')
    fireEvent.playing(audio)
    const placed = clock(audio, 61)
    failWith(audio, 3)
    expect(isRecoveryUrl(audio.src)).toBe(false)
    expect(mediaPathFromUrl(audio.src)).toBe('/m/retagged.flac')
    expect(placed).toEqual([61])
    expect(audio.play).toHaveBeenCalledTimes(2)
  })

  // Recovery re-encodes the whole file; the DJ was 61 s in, so that is where it goes on.
  it('resumes the recovery transcode at the playhead, playing, when the reload fails too', () => {
    const audio = playedTrack('/m/damaged-mid.flac')
    fireEvent.playing(audio)
    const placed = clock(audio, 61)
    failWith(audio, 3)
    failWith(audio, 3)
    expect(isRecoveryUrl(audio.src)).toBe(true)
    expect(placed).toEqual([61, 61])
    expect(audio.play).toHaveBeenCalledTimes(3)
  })

  it('keeps a paused track paused through the reload and the recovery', () => {
    const audio = playedTrack('/m/paused-damaged.flac')
    fireEvent.playing(audio)
    fireEvent.pause(audio)
    const placed = clock(audio, 30)
    failWith(audio, 3)
    failWith(audio, 3)
    expect(isRecoveryUrl(audio.src)).toBe(true)
    expect(placed).toEqual([30, 30])
    expect(audio.play).toHaveBeenCalledTimes(1)
  })

  // A file deleted or moved away while it sounds fails the reload and the recovery too. The
  // player must come to rest, showing Play, instead of sitting silent with Pause on it, and
  // never loop.
  it('comes to rest when the recovery fails too, and stays there', () => {
    const audio = playedTrack('/m/gone.aiff')
    fireEvent.playing(audio)
    clock(audio, 20)
    const pauses: number[] = []
    audio.addEventListener('pause', () => pauses.push(1))
    failWith(audio, MEDIA_ERR_NETWORK)
    failWith(audio, MEDIA_ERR_NETWORK)
    const recovery = audio.src
    failWith(audio, MEDIA_ERR_NETWORK)
    expect(pauses).toHaveLength(1)
    failWith(audio, MEDIA_ERR_NETWORK)
    expect(audio.src).toBe(recovery)
    expect(audio.play).toHaveBeenCalledTimes(3)
  })

  // A card at 0:00 with a flat wave looks like Surco stuck. It speaks once, and only when
  // nothing is left to try: the repaired stream may still play a damaged file.
  it('reports a file that never plays once its repaired stream fails too, and only once', () => {
    const onFailed = vi.fn()
    const audio = playedTrack('/m/moved.aiff', onFailed)
    failWith(audio, MEDIA_ERR_NETWORK)
    expect(onFailed).not.toHaveBeenCalled()
    failWith(audio, MEDIA_ERR_NETWORK)
    failWith(audio, MEDIA_ERR_NETWORK)
    expect(onFailed).toHaveBeenCalledExactlyOnceWith('/m/moved.aiff', 'unopened')
  })

  // The card says it for as long as it is true: gone at once, the DJ was left before a Play that
  // had done nothing; kept after another try, it would deny a track that is sounding.
  it('says the track cannot be played until the DJ starts it, or another, again', () => {
    const { rerender } = render(<Harness tracks={[track('a', '/m/off.aiff')]} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
    const said = () => screen.getByTestId('unplayable').textContent
    fireEvent.click(screen.getByTestId('toggle'))
    failWith(audio, MEDIA_ERR_NETWORK)
    expect(said()).toBe('null')
    failWith(audio, MEDIA_ERR_NETWORK)
    expect(said()).toBe('unopened')
    Object.defineProperty(audio, 'paused', { value: true, configurable: true })
    fireEvent.click(screen.getByTestId('play-pause'))
    expect(said()).toBe('null')
    failWith(audio, MEDIA_ERR_NETWORK)
    failWith(audio, MEDIA_ERR_NETWORK)
    expect(said()).toBe('unopened')
    rerender(<Harness tracks={[track('b', '/m/b.aiff')]} />)
    expect(said()).toBe('null')
  })

  // The DJ skips past the damage and Play tries again from there: refused again before it sounds, it
  // is still a track that opened.
  it('tells a track that was sounding apart from one that never opened', () => {
    const onFailed = vi.fn()
    render(<Harness tracks={[track('a', '/m/damaged.aiff')]} onFailed={onFailed} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
    const said = () => screen.getByTestId('unplayable').textContent
    fireEvent.click(screen.getByTestId('toggle'))
    fireEvent.playing(audio)
    for (let i = 0; i < 3; i++) failWith(audio, MEDIA_ERR_NETWORK)
    expect(said()).toBe('cutOut')
    expect(onFailed).toHaveBeenLastCalledWith('/m/damaged.aiff', 'cutOut')
    Object.defineProperty(audio, 'paused', { value: true, configurable: true })
    fireEvent.click(screen.getByTestId('play-pause'))
    expect(said()).toBe('null')
    for (let i = 0; i < 2; i++) failWith(audio, MEDIA_ERR_NETWORK)
    expect(said()).toBe('cutOut')
  })

  // A track at rest sits on an element that failed, which ignores play(): the card's Play did
  // nothing in the app, and only a double click on the row (twice, the first closes the
  // player) brought it back, and then from the start. Play on the card starts it again from
  // where it came to rest, with a fresh episode, as a start the DJ asks for.
  it('starts a rested track again from where it came to rest when the DJ presses Play', () => {
    const audio = playedTrack('/m/back.flac')
    fireEvent.playing(audio)
    clock(audio, 42)
    failWith(audio, MEDIA_ERR_NETWORK)
    failWith(audio, MEDIA_ERR_NETWORK)
    failWith(audio, MEDIA_ERR_NETWORK)
    Object.defineProperty(audio, 'paused', { value: true, configurable: true })
    const placed = clock(audio, 42)
    const given = sources(audio)
    const plays = (audio.play as ReturnType<typeof vi.fn>).mock.calls.length
    fireEvent.click(screen.getByTestId('play-pause'))
    expect(given).toHaveLength(1)
    expect(isRecoveryUrl(given[0])).toBe(false)
    expect(mediaPathFromUrl(given[0])).toBe('/m/back.flac')
    expect(placed).toEqual([42])
    expect((audio.play as ReturnType<typeof vi.fn>).mock.calls.length).toBe(plays + 1)
    fireEvent.playing(audio)
    failWith(audio, MEDIA_ERR_NETWORK)
    expect(given).toHaveLength(2)
    expect(isRecoveryUrl(given[1])).toBe(false)
    failWith(audio, MEDIA_ERR_NETWORK)
    expect(given).toHaveLength(3)
    expect(isRecoveryUrl(given[2])).toBe(true)
  })

  // A rest can come far from where the episode began: a recovery stream refused after a seek
  // rests at the seek, past the failure. Moving the playhead there must not end the episode as
  // if the track had played on, or Play on the card met the failed element and sat silent
  // with a spinner. Play starts it again where the playhead is.
  it('starts a track that came to rest past where it first failed again from the playhead', () => {
    const audio = playedTrack('/m/rewritten-recovery.flac')
    fireEvent.playing(audio)
    clock(audio, 57)
    failWith(audio, MEDIA_ERR_NETWORK)
    failWith(audio, MEDIA_ERR_NETWORK)
    clock(audio, 88)
    failWith(audio, MEDIA_ERR_NETWORK)
    fireEvent.timeUpdate(audio)
    Object.defineProperty(audio, 'paused', { value: true, configurable: true })
    const placed = clock(audio, 88)
    const given = sources(audio)
    fireEvent.click(screen.getByTestId('play-pause'))
    expect(given).toHaveLength(1)
    expect(isRecoveryUrl(given[0])).toBe(false)
    expect(placed).toEqual([88])
  })

  // A failed element ignores a seek, so a click on the waveform at rest moved nothing and Play
  // went back to where it stopped: no way to skip past a damaged spot. The click loads the
  // track again there, silent, so the card shows the spot and Play starts from it.
  it('moves a track at rest to where the DJ clicks, without sounding it', () => {
    const audio = playedTrack('/m/skip.flac')
    fireEvent.playing(audio)
    clock(audio, 30)
    failWith(audio, MEDIA_ERR_NETWORK)
    failWith(audio, MEDIA_ERR_NETWORK)
    failWith(audio, MEDIA_ERR_NETWORK)
    const placed = clock(audio, 30)
    const given = sources(audio)
    const plays = (audio.play as ReturnType<typeof vi.fn>).mock.calls.length
    fireEvent.click(screen.getByTestId('scrub-60'))
    expect(given).toHaveLength(1)
    expect(isRecoveryUrl(given[0])).toBe(false)
    expect(mediaPathFromUrl(given[0])).toBe('/m/skip.flac')
    expect(placed).toEqual([60])
    expect((audio.play as ReturnType<typeof vi.fn>).mock.calls.length).toBe(plays)
  })

  it('seeks a healthy track in place when the DJ clicks the waveform', () => {
    const audio = playedTrack('/m/fine.flac')
    Object.defineProperty(audio, 'duration', { value: 120, configurable: true })
    const placed = clock(audio, 10)
    const given = sources(audio)
    fireEvent.click(screen.getByTestId('scrub-60'))
    expect(given).toHaveLength(0)
    expect(placed).toEqual([60])
  })

  it('plays and pauses a healthy track in place from the card', () => {
    const audio = playedTrack('/m/fine.flac')
    const given = sources(audio)
    Object.defineProperty(audio, 'paused', { value: false, configurable: true })
    fireEvent.click(screen.getByTestId('play-pause'))
    expect(audio.pause).toHaveBeenCalledOnce()
    Object.defineProperty(audio, 'paused', { value: true, configurable: true })
    const plays = (audio.play as ReturnType<typeof vi.fn>).mock.calls.length
    fireEvent.click(screen.getByTestId('play-pause'))
    expect((audio.play as ReturnType<typeof vi.fn>).mock.calls.length).toBe(plays + 1)
    expect(given).toHaveLength(0)
  })

  // An episode ends once the track has played on well past where it failed: a later failure
  // is another one and gets its own reload.
  it('starts a new episode once the track has played on past where it failed', () => {
    const audio = playedTrack('/m/twice.flac')
    fireEvent.playing(audio)
    clock(audio, 10)
    failWith(audio, 3)
    fireEvent.playing(audio)
    clock(audio, 10 + EPISODE_MOVED_ON_SECONDS)
    fireEvent.timeUpdate(audio)
    failWith(audio, 3)
    expect(isRecoveryUrl(audio.src)).toBe(false)
    expect(audio.play).toHaveBeenCalledTimes(3)
  })

  // Every src the player hands the element, in order.
  function sources(audio: HTMLAudioElement): string[] {
    const given: string[] = []
    let current = audio.src
    Object.defineProperty(audio, 'src', {
      get: () => current,
      set: (src: string) => {
        current = src
        given.push(src)
      },
      configurable: true,
    })
    return given
  }

  // Chromium reads ahead, so an element reloaded just before a damaged spot (or before blocks
  // of a FLAC rewritten under it that it still had cached) sounds for an instant and fails
  // again at nearly the same place. Measured in the app: 385 reloads in 5.4 s and the recovery
  // never ran; once 14,576 queued requests and the main process at 9.5 GB. That instant of
  // sound is no recovery: the same episode goes on to the recovery transcode, then to rest.
  it('reloads once, then recovers, then rests, however often a reloaded track sounds for an instant and fails again', () => {
    const audio = playedTrack('/m/damaged.flac')
    fireEvent.playing(audio)
    const given = sources(audio)
    const pauses: number[] = []
    audio.addEventListener('pause', () => pauses.push(1))
    for (let i = 0; i < 50; i++) {
      clock(audio, 57.81 + i * 0.002)
      failWith(audio, 3)
      fireEvent.playing(audio)
      fireEvent.timeUpdate(audio)
    }
    expect(given).toHaveLength(2)
    expect(isRecoveryUrl(given[0])).toBe(false)
    expect(isRecoveryUrl(given[1])).toBe(true)
    expect(pauses).toHaveLength(1)
  })

  // The answer at the same URL came from Chromium's cache of the old file's blocks, the very
  // bytes that had just failed, so the reload must fetch the file again.
  it('reloads under a URL the element has not fetched before', () => {
    const audio = playedTrack('/m/retagged-cached.flac')
    const first = audio.src
    fireEvent.playing(audio)
    clock(audio, 61)
    failWith(audio, 3)
    expect(audio.src).not.toBe(first)
    expect(mediaPathFromUrl(audio.src)).toBe('/m/retagged-cached.flac')
    expect(isRecoveryUrl(audio.src)).toBe(false)
  })

  // A backstop under the episode rule: even failures far apart along the track, each one an
  // episode of its own, reload a track only a bounded number of times before it rests.
  it('rests after a few reloads in a short while, wherever along the track they fail', () => {
    const audio = playedTrack('/m/failing-everywhere.flac')
    fireEvent.playing(audio)
    const given = sources(audio)
    for (let i = 0; i < 50; i++) {
      clock(audio, 10 + i * (EPISODE_MOVED_ON_SECONDS + 1))
      fireEvent.timeUpdate(audio)
      failWith(audio, 3)
      fireEvent.playing(audio)
    }
    expect(given).toHaveLength(MAX_ERROR_RELOADS)
  })

  // A track at rest stayed locked: launched again by the DJ, any failure was ignored, with no
  // recovery and Pause with a spinner on a silent card. A start the DJ asks for is a new try.
  function TwoTracks({ tracks }: { tracks: TrackItem[] }): React.JSX.Element {
    const { audioRef, toggleTrack } = usePlayer({ tracks, selected: null, selectedId: null })
    return (
      <>
        {/* biome-ignore lint/a11y/useMediaCaption: silent test fixture */}
        <audio ref={audioRef} data-testid="audio" />
        {tracks.map((t) => (
          <button
            key={t.id}
            type="button"
            data-testid={`play-${t.id}`}
            onClick={() => toggleTrack(t)}
          />
        ))}
      </>
    )
  }

  // The DJ plays another row and then comes back to the rested one: no close in between.
  function playedThenBack(): { audio: HTMLAudioElement; back: () => void } {
    render(<TwoTracks tracks={[track('a', '/m/rested.flac'), track('b', '/m/other.flac')]} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
    fireEvent.click(screen.getByTestId('play-a'))
    fireEvent.play(audio)
    const back = () => {
      fireEvent.click(screen.getByTestId('play-b'))
      fireEvent.click(screen.getByTestId('play-a'))
      fireEvent.play(audio)
    }
    return { audio, back }
  }

  it('handles a failure afresh once the DJ starts a rested track again', () => {
    const { audio, back } = playedThenBack()
    fireEvent.error(audio)
    fireEvent.error(audio)
    back()
    const pauses: number[] = []
    audio.addEventListener('pause', () => pauses.push(1))
    fireEvent.error(audio)
    expect(isRecoveryUrl(audio.src)).toBe(true)
    fireEvent.error(audio)
    expect(pauses).toHaveLength(1)
  })

  it('gives a track the DJ starts again its full allowance of reloads', () => {
    const { audio, back } = playedThenBack()
    fireEvent.playing(audio)
    for (let i = 0; i <= MAX_ERROR_RELOADS; i++) {
      clock(audio, 10 + i * (EPISODE_MOVED_ON_SECONDS + 1))
      fireEvent.timeUpdate(audio)
      failWith(audio, 3)
      fireEvent.playing(audio)
    }
    back()
    fireEvent.playing(audio)
    const given = sources(audio)
    failWith(audio, 3)
    expect(given).toHaveLength(1)
    expect(isRecoveryUrl(given[0])).toBe(false)
  })

  it('reloads again once the earlier reloads are a while ago', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    const audio = playedTrack('/m/rare-failures.flac')
    fireEvent.playing(audio)
    const given = sources(audio)
    for (let i = 0; i < MAX_ERROR_RELOADS; i++) {
      clock(audio, 10 + i * (EPISODE_MOVED_ON_SECONDS + 1))
      fireEvent.timeUpdate(audio)
      failWith(audio, 3)
      fireEvent.playing(audio)
    }
    now.mockReturnValue(1_000_000 + ERROR_RELOAD_WINDOW_MS)
    clock(audio, 200)
    fireEvent.timeUpdate(audio)
    failWith(audio, 3)
    expect(given).toHaveLength(MAX_ERROR_RELOADS + 1)
    expect(isRecoveryUrl(audio.src)).toBe(false)
    now.mockRestore()
  })

  // A refusal can land while the DJ has the track paused (a seek into a part not loaded):
  // the reload keeps it paused, where it was, instead of starting to sound by itself.
  it('reloads a paused track paused, from where it was', () => {
    const audio = playedTrack('/m/paused.aiff')
    fireEvent.play(audio)
    fireEvent.playing(audio)
    fireEvent.pause(audio)
    Object.defineProperty(audio, 'paused', { value: true, configurable: true })
    Object.defineProperty(audio, 'error', {
      value: { code: MEDIA_ERR_NETWORK },
      configurable: true,
    })
    const placed: number[] = []
    Object.defineProperty(audio, 'currentTime', {
      get: () => 30,
      set: (t: number) => placed.push(t),
      configurable: true,
    })
    const playsBefore = (audio.play as ReturnType<typeof vi.fn>).mock.calls.length
    fireEvent.error(audio)
    expect(isRecoveryUrl(audio.src)).toBe(false)
    expect(placed).toEqual([30])
    expect((audio.play as ReturnType<typeof vi.fn>).mock.calls.length).toBe(playsBefore)
  })

  it('sends a new source that fails before it sounds straight to the recovery transcode', () => {
    const audio = playedTrack('/m/next.flac')
    fireEvent.playing(audio)
    fireEvent.loadStart(audio)
    fireEvent.error(audio)
    expect(isRecoveryUrl(audio.src)).toBe(true)
  })

  it('gives up when the recovery stream fails too, instead of retrying forever', () => {
    const audio = playedTrack('/m/hopeless.flac')
    const pauses: number[] = []
    audio.addEventListener('pause', () => pauses.push(1))
    fireEvent.error(audio)
    fireEvent.error(audio)
    fireEvent.error(audio)
    expect(isRecoveryUrl(audio.src)).toBe(true)
    expect(audio.play).toHaveBeenCalledTimes(2)
    expect(pauses).toHaveLength(1)
  })
})

describe('usePlayer playback prewarm', () => {
  let prewarm: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.useFakeTimers()
    prewarm = vi.fn()
    ;(window as unknown as { api: { prewarmPlayback: unknown } }).api.prewarmPlayback = prewarm
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  // Pressing play on an AIFF transcodes the whole file before audio starts (Chromium
  // can't decode AIFF), so the first play of the default DJ format stalls. Warming
  // resolvePlayable for the rested selection runs that transcode ahead of time, so the
  // click-to-sound gap collapses to a cache hit. It asks main directly: a fetch of the
  // surco:// URL was refused by the page's CSP and by CORS, so the warm never ran.
  it('warms the resolved playable for the rested selection', () => {
    const t = track('t1', '/music/a.aiff')
    renderHook(() => usePlayer({ tracks: [t], selected: t, selectedId: t.id }))
    expect(prewarm).not.toHaveBeenCalled()
    vi.advanceTimersByTime(400)
    expect(prewarm).toHaveBeenCalledTimes(1)
    expect(prewarm).toHaveBeenCalledWith(t.inputPath)
  })

  // Arrowing through a crate must not transcode every row it passes — only where the
  // selection rests, or a fast j/k sweep would spawn an ffmpeg run per file.
  it('debounces so only the rested selection warms', () => {
    const a = track('a', '/music/a.aiff')
    const b = track('b', '/music/b.aiff')
    const { rerender } = renderHook(
      ({ sel }) => usePlayer({ tracks: [a, b], selected: sel, selectedId: sel.id }),
      { initialProps: { sel: a } },
    )
    vi.advanceTimersByTime(200)
    rerender({ sel: b })
    vi.advanceTimersByTime(400)
    expect(prewarm).toHaveBeenCalledTimes(1)
    expect(prewarm).toHaveBeenCalledWith(b.inputPath)
  })

  it('does not warm when nothing is selected', () => {
    renderHook(() => usePlayer({ tracks: [], selected: null, selectedId: null }))
    vi.advanceTimersByTime(400)
    expect(prewarm).not.toHaveBeenCalled()
  })
})

// The invariant behind a whole class of recurring bugs ("the track sounds but the
// mini-player never appears"): whenever something is playing, the floating player must be
// visible — App renders it only on `playerVisible && playerTrack`, so any path that leaves
// playingId set while playerVisible is false plays audio with no card to see or pause it.
// These drive the real gestures (double-click a row, play one row while another is
// selected) and assert that invariant, so a future regression is caught as a class, not
// one leaked case at a time.
describe('usePlayer keeps the player visible while a track sounds', () => {
  // Exposes the hook's state and actions, and — like App — lets selected/selectedId change
  // independently of what is playing, which is exactly where the desync creeps in.
  function harness(initial: { tracks: TrackItem[]; selectedId: string | null }) {
    const api: { player: ReturnType<typeof usePlayer> | null } = { player: null }
    function Comp({
      tracks,
      selectedId,
    }: {
      tracks: TrackItem[]
      selectedId: string | null
    }): React.JSX.Element {
      const selected = tracks.find((t) => t.id === selectedId) ?? null
      const player = usePlayer({ tracks, selected, selectedId })
      api.player = player
      return (
        // biome-ignore lint/a11y/useMediaCaption: silent test fixture
        <audio ref={player.audioRef} data-testid="audio" />
      )
    }
    const view = render(<Comp {...initial} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
    return { api, view, audio, Comp }
  }

  // The invariant, one place: something is playing (playerTrack is set) → the card shows.
  function expectInvariant(player: ReturnType<typeof usePlayer>): void {
    const soundsSomething = player.playerTrack !== null && player.audioRef.current?.src
    if (soundsSomething) expect(player.playerVisible).toBe(true)
  }

  it('shows the player when a row is played while another row is selected', () => {
    const a = track('a', '/m/a.wav')
    const b = track('b', '/m/b.wav')
    const { api, view, Comp } = harness({ tracks: [a, b], selectedId: 'a' })

    // Play B (the row's own play button / double-click) while A stays selected — the
    // screenshot's exact shape: one row sounds, a different row is highlighted.
    act(() => api.player?.toggleTrack(b))
    // A selection-follow effect keys off selectedId; re-render with A still selected so it
    // runs against the just-started playback, the moment the desync used to appear.
    view.rerender(<Comp tracks={[a, b]} selectedId="a" />)

    // Something is loaded to play (the card has a track to show).
    expect(api.player?.playerTrack?.id ?? null).not.toBeNull()
    // biome-ignore lint/style/noNonNullAssertion: player is set after render
    expectInvariant(api.player!)
  })

  it('shows the player after double-clicking a row', () => {
    const a = track('a', '/m/a.wav')
    const { api } = harness({ tracks: [a], selectedId: 'a' })
    act(() => api.player?.toggleTrack(a))
    // biome-ignore lint/style/noNonNullAssertion: player is set after render
    expectInvariant(api.player!)
  })

  // With the player open, the first click of a double click on another row selects it, and the
  // player follows the selection and starts it; the double click then reached toggleTrack on
  // the track it had just started and stopped it. Double-clicking down a crate closed the
  // player on every row.
  it('keeps playing a row the player started on the first click of the same double click', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    const a = track('a', '/m/a.wav')
    const b = track('b', '/m/b.wav')
    const { api, view, audio, Comp } = harness({ tracks: [a, b], selectedId: 'a' })
    act(() => api.player?.toggleTrack(a))
    view.rerender(<Comp tracks={[a, b]} selectedId="b" />)
    expect(mediaPathFromUrl(audio.src)).toBe('/m/b.wav')
    now.mockReturnValue(1_000_000 + 300)
    act(() => api.player?.toggleTrack(b))
    expect(api.player?.playerVisible).toBe(true)
    expect(mediaPathFromUrl(audio.src)).toBe('/m/b.wav')
    now.mockRestore()
  })

  it('still stops a row the selection started a while ago when it is double-clicked', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    const a = track('a', '/m/a.wav')
    const b = track('b', '/m/b.wav')
    const { api, view, Comp } = harness({ tracks: [a, b], selectedId: 'a' })
    act(() => api.player?.toggleTrack(a))
    view.rerender(<Comp tracks={[a, b]} selectedId="b" />)
    now.mockReturnValue(1_000_000 + 5_000)
    act(() => api.player?.toggleTrack(b))
    expect(api.player?.playerVisible).toBe(false)
    now.mockRestore()
  })

  // The in-place-export restart path: while a track plays, exporting it in place rewrites
  // the file under the stream, and the watcher restarts playback from the new path — a
  // startPlayback that does NOT go through toggleTrack. The card must stay up through it.
  // The invariant living only in toggleTrack (not in startPlayback) is what let a restart
  // like this sound a track with the player gone; enforcing it in startPlayback fixes the
  // whole class, and this drives that exact path.
  it('stays visible when an in-place export restarts the playing track', () => {
    const a = track('a', '/m/a.wav')
    const { api, view, audio, Comp } = harness({ tracks: [a], selectedId: 'a' })

    act(() => api.player?.toggleTrack(a))
    // The file moves under the stream (in-place export renamed it); same id, new path.
    const moved = track('a', '/m/a-final.aiff')
    act(() => view.rerender(<Comp tracks={[moved]} selectedId="a" />))

    expect(audio.src).toContain('a-final.aiff')
    // biome-ignore lint/style/noNonNullAssertion: player is set after render
    expectInvariant(api.player!)
  })

  function ResumeHarness({ tracks }: { tracks: TrackItem[] }): React.JSX.Element {
    const [selectedIndex, setSelectedIndex] = useState(0)
    const selected = tracks[selectedIndex] ?? null
    const { audioRef, togglePlay, closePlayer, resumeAt, playbackPosition } = usePlayer({
      tracks,
      selected,
      selectedId: selected?.id ?? null,
    })
    const [position, setPosition] = useState('')
    return (
      <>
        {/* biome-ignore lint/a11y/useMediaCaption: silent test fixture */}
        <audio ref={audioRef} data-testid="audio" />
        <button type="button" data-testid="toggle" onClick={togglePlay} />
        <button type="button" data-testid="close" onClick={closePlayer} />
        <button type="button" data-testid="next" onClick={() => setSelectedIndex(1)} />
        <button type="button" data-testid="resume" onClick={() => resumeAt('/m/a.wav', 199)} />
        <button
          type="button"
          data-testid="read-position"
          onClick={() => setPosition(JSON.stringify(playbackPosition()))}
        />
        <output data-testid="position">{position}</output>
      </>
    )
  }

  function mockMedia(audio: HTMLAudioElement): void {
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
  }

  // Closing Surco at 3:19 of a seven-minute track and pressing play the next morning: the
  // track picks up at 3:19 instead of making the user scrub back to where they were.
  it('starts a reopened track where it was left, once', () => {
    render(<ResumeHarness tracks={[track('a', '/m/a.wav'), track('b', '/m/b.wav')]} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    mockMedia(audio)
    fireEvent.click(screen.getByTestId('resume'))
    fireEvent.click(screen.getByTestId('toggle'))
    expect(audio.currentTime).toBe(199)

    fireEvent.click(screen.getByTestId('close'))
    fireEvent.click(screen.getByTestId('toggle'))
    expect(audio.currentTime).toBe(0)
  })

  // The saved spot belongs to that one track: listening to another first makes it stale.
  it('forgets the saved spot once another track has played', () => {
    render(<ResumeHarness tracks={[track('b', '/m/b.wav'), track('a', '/m/a.wav')]} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    mockMedia(audio)
    fireEvent.click(screen.getByTestId('resume'))
    fireEvent.click(screen.getByTestId('toggle'))
    fireEvent.click(screen.getByTestId('next'))
    expect(audio.src).toContain('a.wav')
    expect(audio.currentTime).toBe(0)
  })

  it('reports where the playing track is, and nothing once the player is closed', () => {
    render(<ResumeHarness tracks={[track('a', '/m/a.wav')]} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    mockMedia(audio)
    fireEvent.click(screen.getByTestId('toggle'))
    audio.currentTime = 42
    fireEvent.click(screen.getByTestId('read-position'))
    expect(screen.getByTestId('position')).toHaveTextContent('{"path":"/m/a.wav","time":42}')

    fireEvent.click(screen.getByTestId('close'))
    fireEvent.click(screen.getByTestId('read-position'))
    expect(screen.getByTestId('position')).toHaveTextContent('null')
  })
})

describe('usePlayer listening', () => {
  function ListenHarness({ onListened }: { onListened: (path: string) => void }) {
    const tracks = [track('a', '/m/a.wav'), track('b', '/m/b.wav')]
    const [index, setIndex] = useState(0)
    const selected = tracks[index]
    const { audioRef, togglePlay } = usePlayer({
      tracks,
      selected,
      selectedId: selected.id,
      onListened,
    })
    return (
      <>
        {/* biome-ignore lint/a11y/useMediaCaption: silent test fixture */}
        <audio ref={audioRef} data-testid="audio" />
        <button type="button" data-testid="toggle" onClick={togglePlay} />
        <button type="button" data-testid="next" onClick={() => setIndex(1)} />
      </>
    )
  }

  function start(onListened: (path: string) => void): HTMLAudioElement {
    render(<ListenHarness onListened={onListened} />)
    const audio = screen.getByTestId('audio') as HTMLAudioElement
    audio.play = vi.fn().mockResolvedValue(undefined)
    audio.pause = vi.fn()
    audio.load = vi.fn()
    fireEvent.click(screen.getByTestId('toggle'))
    return audio
  }

  function playTo(audio: HTMLAudioElement, time: number): void {
    audio.currentTime = time
    fireEvent.timeUpdate(audio)
  }

  // A track counts as heard once it has sounded for a few seconds: a stray double-click
  // that plays half a second must not tick it off the list still to go through.
  it('reports a track as listened once it has sounded for a few seconds', () => {
    const onListened = vi.fn()
    const audio = start(onListened)
    for (let t = 0; t < LISTENED_SECONDS - 1; t += 0.25) playTo(audio, t)
    expect(onListened).not.toHaveBeenCalled()
    for (let t = LISTENED_SECONDS - 1; t <= LISTENED_SECONDS + 1; t += 0.25) playTo(audio, t)
    expect(onListened).toHaveBeenCalledExactlyOnceWith('/m/a.wav')
  })

  // Jumping to the drop is not listening to the track: only time that actually sounds adds up.
  it('does not count a jump along the track as time heard', () => {
    const onListened = vi.fn()
    const audio = start(onListened)
    playTo(audio, 0.25)
    playTo(audio, 180)
    playTo(audio, 180.25)
    expect(onListened).not.toHaveBeenCalled()
  })

  it('starts counting again for the next track', () => {
    const onListened = vi.fn()
    const audio = start(onListened)
    for (let t = 0; t < 3; t += 0.25) playTo(audio, t)
    fireEvent.click(screen.getByTestId('next'))
    for (let t = 0; t < LISTENED_SECONDS - 1; t += 0.25) playTo(audio, t)
    expect(onListened).not.toHaveBeenCalled()
  })
})
