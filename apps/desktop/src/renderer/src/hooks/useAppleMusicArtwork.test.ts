// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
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

    expect(artwork).toHaveBeenCalledWith(['P1'], true)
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

  it('serves the covers on disk past the first batch while Music is closed', async () => {
    closedMusic(['P15'])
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
    expect(artwork).toHaveBeenLastCalledWith(['P1', 'P2'])
  })

  // A batch that failed (Music too slow, a timeout) left its rows empty for the session.
  it('asks again for a batch that failed once the window gains focus again', async () => {
    const artwork = vi
      .fn<Api['appleMusicArtwork']>()
      .mockRejectedValueOnce(new Error('timed out'))
      .mockResolvedValue({ covers: { P1: coverOf('P1') }, askAgain: false })
    installApi({ appleMusicArtwork: artwork })
    const updateTrack = vi.fn()
    mount([track(1)], updateTrack)
    await waitFor(() => expect(artwork).toHaveBeenCalledTimes(1))
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith(
        't1',
        expect.objectContaining({ coverPath: '/art/P1.jpg' }),
      ),
    )
  })
})
