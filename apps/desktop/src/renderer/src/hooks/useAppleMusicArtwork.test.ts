// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { installApi } from '../test/api'
import type { TrackItem } from '../types'
import { withMusicCover } from './useAppleMusicArtwork'

const track = {
  id: 'a',
  fromAppleMusic: true,
  musicPersistentId: 'PA',
  meta: { title: 'Strobe', artist: 'deadmau5' },
} as unknown as TrackItem

describe('withMusicCover', () => {
  // The converted file embeds the cover Music holds; with Music closed the conversion used to
  // write a file without it, though the rest of the job opens Music anyway.
  it('lets a conversion open Music to fetch the cover it embeds', async () => {
    const artwork = vi.fn<Api['appleMusicArtwork']>().mockResolvedValue({
      covers: { PA: { coverPath: '/art/PA.jpg', coverUrl: 'thumb://pa' } },
      musicClosed: false,
    })
    installApi({ appleMusicArtwork: artwork })
    const updateTrack = vi.fn()

    const ready = await withMusicCover(track, updateTrack)

    expect(artwork).toHaveBeenCalledWith(['PA'], true)
    expect(ready.coverPath).toBe('/art/PA.jpg')
  })
})
