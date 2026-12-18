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

  // The cues step asks again moments after the batch added the track: a disk that does not
  // answer this time left a track just written told as not found, and without its cues.
  it('finds a track on a disk that did not say its name this time by its folders on any disk', async () => {
    const held = new Map([
      ['/m/a.mp3', 'id-a'],
      ['/Volumes/Sleepy/b.mp3', 'id-b'],
    ])
    const read = vi.fn(
      async (_program: string, paths: string[]): Promise<TracksIn> => ({
        found: new Map(paths.flatMap((p) => (held.has(p) ? [[p, held.get(p) as string]] : []))),
        ambiguous: new Set(paths.filter((p) => p === '/m/twice.mp3')),
      }),
    )
    const names = vi.fn(async () => ({ names: {}, silent: ['Sleepy'] }))
    const asked = [
      '/Volumes/Sleepy/m/a.mp3',
      '/Volumes/Sleepy/b.mp3',
      '/Volumes/Sleepy/m/twice.mp3',
    ]
    const found = await onTraktorDisks(read, names, () => 'HD')('traktor', asked)
    expect(Object.fromEntries(found.found)).toEqual({
      '/Volumes/Sleepy/m/a.mp3': 'id-a',
      '/Volumes/Sleepy/b.mp3': 'id-b',
    })
    expect([...found.ambiguous]).toEqual(['/Volumes/Sleepy/m/twice.mp3'])
  })

  it('asks every other program by the paths as they are', async () => {
    const read = vi.fn(async (): Promise<TracksIn> => ({ found: new Map(), ambiguous: new Set() }))
    const names = vi.fn(async () => ({ names: {}, silent: [] }))
    await onTraktorDisks(read, names, () => 'HD')('serato', ['/Volumes/USB 1/a.mp3'])
    expect(read).toHaveBeenCalledWith('serato', ['/Volumes/USB 1/a.mp3'])
    expect(names).not.toHaveBeenCalled()
  })
})
