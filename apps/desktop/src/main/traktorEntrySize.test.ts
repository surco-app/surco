import { describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../shared/metadata'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import type { TrackOp } from './rekordboxQueueOps'
import { applyTraktorEdits } from './traktorPlaylistEdit'
import { PLAYLISTS_SAMPLE } from './traktorPlaylistFixture'

// The files live under /Volumes, which a test never touches: the sizes are answered here.
const sizes = vi.hoisted(() => new Map<string, number>())
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return {
    ...real,
    statSync: (path: string, ...rest: unknown[]) => {
      const size = sizes.get(path)
      if (size !== undefined) return { size }
      return (real.statSync as (...a: unknown[]) => unknown)(path, ...rest)
    },
  }
})

describe('the size of a track a Traktor batch adds', () => {
  // The entry is named under the disk's volume name, but the file is where macOS mounted it:
  // a stale /Volumes/USB folder, or another disk named USB, would lend its size, or none.
  it('is read from the file where it is mounted, not from the path Traktor names it by', () => {
    sizes.set('/Volumes/USB 1/m/z.flac', 4096 * 1024)
    sizes.set('/Volumes/USB/m/z.flac', 1024)
    const op: TrackOp = {
      id: 'a',
      kind: 'track',
      path: '/Volumes/USB 1/m/z.flac',
      label: 'Z',
      facts: null,
      meta: rekordboxMetaFrom({ ...emptyMetadata(), artist: 'A', title: 'Z' }),
      add: true,
      wanted: [],
      known: [],
      stamps: {},
    }
    const { nml } = applyTraktorEdits(PLAYLISTS_SAMPLE, [op], 'HD', new Date(0), {
      'USB 1': 'USB',
    })
    expect(nml).toContain('FILE="z.flac" VOLUME="USB"')
    expect(nml).toContain('FILESIZE="4096"')
  })
})
