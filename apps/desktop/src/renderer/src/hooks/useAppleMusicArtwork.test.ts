// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { musicMayBeBack, onMusicMayBeBack } from '../lib/musicMayBeBack'
import { installApi } from '../test/api'
import type { TrackItem } from '../types'
import { useAppleMusicArtwork, withMusicCover } from './useAppleMusicArtwork'

const track = (n: number): TrackItem =>
  ({
    id: `t${n}`,
    fromAppleMusic: true,
    musicPersistentId: `P${n}`,
    meta: { title: `Song ${n}`, artist: 'DJ' },
  }) as unknown as TrackItem

const coverOf = (pid: string) => ({ coverPath: `/art/${pid}.jpg`, coverUrl: `thumb://${pid}` })

describe('withMusicCover', () => {
  // The converted file embeds the cover Music holds; with Music closed the conversion used to
  // write a file without it, though the rest of the job opens Music anyway.
  it('lets a conversion open Music to fetch the cover it embeds', async () => {
    const artwork = vi.fn<Api['appleMusicArtwork']>().mockResolvedValue({
      covers: { P1: coverOf('P1') },
      askAgain: false,
    })
    installApi({ appleMusicArtwork: artwork })

    const ready = await withMusicCover(track(1), vi.fn())

    expect(artwork).toHaveBeenCalledWith(['P1'], { opensMusic: true })
    expect(ready.coverPath).toBe('/art/P1.jpg')
  })
})

describe('useAppleMusicArtwork', () => {
  // With Music closed only the covers already on disk come back; the list must still go
  // through every batch for them, and ask Music nothing more until the DJ comes back.
  function closedMusic(onDisk: string[]) {
    const artwork = vi.fn<Api['appleMusicArtwork']>(async (pids) => ({
      covers: Object.fromEntries(
        pids.filter((p) => onDisk.includes(p)).map((p) => [p, coverOf(p)]),
      ),
      askAgain: true,
    }))
    installApi({ appleMusicArtwork: artwork })
    return artwork
  }
  const mount = (tracks: TrackItem[], updateTrack = vi.fn()) =>
    renderHook(
      ({ list }) =>
        useAppleMusicArtwork({
          tracks: list,
          inScope: () => true,
          onScreen: () => false,
          updateTrack,
        }),
      { initialProps: { list: tracks } },
    )

  it('serves the covers on disk past the first batch while Music is closed, asking Music once', async () => {
    const artwork = closedMusic(['P15'])
    const updateTrack = vi.fn()
    mount(
      Array.from({ length: 20 }, (_, i) => track(i + 1)),
      updateTrack,
    )
    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith(
        't15',
        expect.objectContaining({ coverPath: '/art/P15.jpg' }),
      ),
    )
    expect(artwork.mock.calls.map(([, how]) => how)).toEqual([undefined, { keptOnly: true }])
  })

  // Analysis progress updates the tracks many times a second; each update used to send the
  // uncovered tracks to Music again.
  it('asks nothing more while Music is closed until the window gains focus again', async () => {
    const artwork = closedMusic([])
    const tracks = [track(1), track(2)]
    const { rerender } = mount(tracks)
    await waitFor(() => expect(artwork).toHaveBeenCalledTimes(1))
    rerender({ list: [...tracks] })
    rerender({ list: [...tracks] })
    await act(async () => {})
    expect(artwork).toHaveBeenCalledTimes(1)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(artwork).toHaveBeenCalledTimes(2))
    expect(artwork).toHaveBeenLastCalledWith(['P1', 'P2'], undefined)
  })

  // A conversion opens Music with Surco still in front; the covers it could not get while
  // closed must come once the conversion says Music may be back, not at the next focus.
  it('asks again for the covers a closed Music could not give once a conversion may have opened it', async () => {
    const artwork = closedMusic([])
    mount([track(1)])
    await waitFor(() => expect(artwork).toHaveBeenCalledTimes(1))
    act(() => musicMayBeBack())
    await waitFor(() => expect(artwork).toHaveBeenCalledTimes(2))
  })

  // The DJ opened Music and came back while a pass was still going through its batches; the
  // signal used to be dropped, and the covers waited for another focus with Music open.
  it('asks Music again in the pass already running when Music may be back mid-pass', async () => {
    let answerSecond: (value: Awaited<ReturnType<Api['appleMusicArtwork']>>) => void = () => {}
    const artwork = vi
      .fn<Api['appleMusicArtwork']>()
      .mockResolvedValueOnce({ covers: {}, askAgain: true })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answerSecond = resolve
        }),
      )
      .mockImplementation(async (pids) => ({
        covers: Object.fromEntries(pids.map((p) => [p, coverOf(p)])),
        askAgain: false,
      }))
    installApi({ appleMusicArtwork: artwork })
    const updateTrack = vi.fn()
    mount(
      Array.from({ length: 20 }, (_, i) => track(i + 1)),
      updateTrack,
    )
    await waitFor(() => expect(artwork).toHaveBeenCalledTimes(2))
    act(() => musicMayBeBack())
    answerSecond({ covers: {}, askAgain: true })
    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith(
        't20',
        expect.objectContaining({ coverPath: '/art/P20.jpg' }),
      ),
    )
    expect(updateTrack).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ coverPath: '/art/P1.jpg' }),
    )
  })

  it('says Music may be back after a conversion asked Music for its cover', async () => {
    installApi({
      appleMusicArtwork: vi
        .fn<Api['appleMusicArtwork']>()
        .mockResolvedValue({ covers: {}, askAgain: false }),
    })
    const back = vi.fn()
    const off = onMusicMayBeBack(back)
    await withMusicCover(track(1), vi.fn())
    off()
    expect(back).toHaveBeenCalledTimes(1)
  })

  // A Music that hung holds its one read at a time for the whole timeout; asking again on
  // every return to Surco would freeze the playlists queued behind it.
  it('does not ask again for a batch that failed when the window gains focus', async () => {
    const artwork = vi.fn<Api['appleMusicArtwork']>().mockRejectedValue(new Error('timed out'))
    installApi({ appleMusicArtwork: artwork })
    mount([track(1)])
    await waitFor(() => expect(artwork).toHaveBeenCalledTimes(1))
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await act(async () => {})
    expect(artwork).toHaveBeenCalledTimes(1)
  })
})
