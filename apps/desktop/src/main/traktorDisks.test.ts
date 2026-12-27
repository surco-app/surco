import { describe, expect, it, vi } from 'vitest'
import type { TracksIn } from './libraryFileUse'
import { onTraktorDisks } from './traktorDisks'

describe('onTraktorDisks', () => {
  // Traktor reads an entry on a disk mounted as «USB 1» back under the disk's name: asked by
  // the mount folder, the plan took a track Traktor holds for a new one and the run lost its
  // cues as «not found».
  it('finds in Traktor a track on a disk mounted under another folder name, under the path Surco asked by', async () => {
    const read = vi.fn(
      async (_program: string, paths: string[]): Promise<TracksIn> => ({
        found: new Map(
          paths.flatMap((p) => (p === '/Volumes/USB/a.mp3' || p === '/m/b.mp3' ? [[p, 'id']] : [])),
        ),
        ambiguous: new Set(),
      }),
    )
    const names = vi.fn(async (mounts: string[]) => ({
      names: Object.fromEntries(mounts.map((m) => [m, m === 'USB 1' ? 'USB' : m])),
      silent: [],
    }))
    const tracksIn = onTraktorDisks(read, names, () => 'HD')
    const asked = ['/Volumes/USB 1/a.mp3', '/Volumes/HD/m/b.mp3', '/Volumes/Gone/c.mp3']
    const found = await tracksIn('traktor', asked)
    expect([...found.found.keys()]).toEqual(['/Volumes/USB 1/a.mp3', '/Volumes/HD/m/b.mp3'])
    expect(read).toHaveBeenCalledWith('traktor', [
      '/Volumes/USB/a.mp3',
      '/m/b.mp3',
      '/Volumes/Gone/c.mp3',
    ])
    expect(names).toHaveBeenCalledWith(['USB 1', 'HD', 'Gone'])
  })

  it('asks every other program by the paths as they are', async () => {
    const read = vi.fn(async (): Promise<TracksIn> => ({ found: new Map(), ambiguous: new Set() }))
    const names = vi.fn(async () => ({ names: {}, silent: [] }))
    await onTraktorDisks(read, names, () => 'HD')('serato', ['/Volumes/USB 1/a.mp3'])
    expect(read).toHaveBeenCalledWith('serato', ['/Volumes/USB 1/a.mp3'])
    expect(names).not.toHaveBeenCalled()
  })
})
