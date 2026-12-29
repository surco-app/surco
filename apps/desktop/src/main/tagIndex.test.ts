import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { TrackMetadata } from '../shared/types'
import {
  createTagIndex,
  fileStamp,
  forgetConverted,
  stampWith,
  type TagIndexDeps,
} from './tagIndex'

async function fileIn(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), 'surco-tagindex-')), 'tag-index.json')
}

const tags = (title: string) => ({ title }) as TrackMetadata

function fakeDeps(stamps: Record<string, string | 'gone' | null>, unreadable: string[] = []) {
  const reads: string[] = []
  const deps: TagIndexDeps = {
    stamp: async (p) => stamps[p] ?? null,
    read: async (p) => {
      reads.push(p)
      return unreadable.includes(p) ? null : tags(p)
    },
  }
  return { deps, reads }
}

describe('createTagIndex', () => {
  it('rereads only files whose stamp changed, so a big collection is not reread on every open', async () => {
    const stamps: Record<string, string | null> = { '/a': '1:1', '/b': '1:1' }
    const { deps, reads } = fakeDeps(stamps)
    const index = createTagIndex(await fileIn(), deps)
    await index.refresh(['/a', '/b'])
    await index.refresh(['/a', '/b'])
    expect(reads).toEqual(['/a', '/b'])
    stamps['/a'] = '2:1'
    await index.refresh(['/a', '/b'])
    expect(reads).toEqual(['/a', '/b', '/a'])
  })

  it('keeps only the fields a rule can read, so the index does not copy every comment', async () => {
    const file = await fileIn()
    const full = {
      title: 'Aladino',
      genre: 'Makina',
      comment: 'a long comment',
      isrc: 'ES1234',
      custom: { vinyl: 'VG+' },
    } as unknown as TrackMetadata
    const index = createTagIndex(file, { stamp: async () => '1:1', read: async () => full })
    await index.refresh(['/a'])
    await index.flush()
    const kept = { title: 'Aladino', genre: 'Makina', custom: { vinyl: 'VG+' } }
    expect(index.tagsOf('/a')).toEqual(kept)
    expect(await readFile(file, 'utf8')).not.toContain('a long comment')
  })

  it('reads an index saved with every field, keeping its entries but not the fields', async () => {
    const file = await fileIn()
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        entries: { '/a': { stamp: '1:1', tags: { title: 'Aladino', comment: 'old' } } },
      }),
    )
    const reads: string[] = []
    const index = createTagIndex(file, {
      stamp: async () => '1:1',
      read: async (p) => {
        reads.push(p)
        return null
      },
    })
    await index.refresh(['/a'])
    expect(reads).toEqual([])
    expect(index.tagsOf('/a')).toEqual({ title: 'Aladino' })
  })

  it('marks missing files unknown instead of empty, so a rule never matches invented tags', async () => {
    const { deps } = fakeDeps({ '/a': null })
    const index = createTagIndex(await fileIn(), deps)
    await index.refresh(['/a'])
    expect(index.tagsOf('/a')).toBe('unknown')
  })

  // A drive unmounted or asleep at launch fails every stat: the tags read before stay, or every
  // smart list would ignore the drive's tracks until the next launch reads them all again.
  it('keeps the tags it knows of a file whose stamp cannot be read', async () => {
    const stamps: Record<string, string | null> = { '/nas/a': '1:1' }
    const { deps, reads } = fakeDeps(stamps)
    const file = await fileIn()
    const index = createTagIndex(file, deps)
    await index.refresh(['/nas/a'])
    stamps['/nas/a'] = null
    await index.refresh(['/nas/a'])
    expect(index.tagsOf('/nas/a')).toEqual(tags('/nas/a'))
    await index.flush()
    stamps['/nas/a'] = '1:1'
    const restarted = createTagIndex(file, deps)
    await restarted.refresh(['/nas/a'])
    expect(restarted.tagsOf('/nas/a')).toEqual(tags('/nas/a'))
    expect(reads).toEqual(['/nas/a'])
  })

  // Deleted from the disk and still in the program's collection, the track would keep its tags
  // for good and enter every new list they match.
  it('forgets the tags of a file that is gone from a folder that answers', async () => {
    const stamps: Record<string, string | 'gone' | null> = { '/m/a': '1:1' }
    const { deps } = fakeDeps(stamps)
    const written: string[] = []
    const index = createTagIndex(await fileIn(), {
      ...deps,
      write: async (_file, text) => void written.push(text),
    })
    await index.refresh(['/m/a'])
    stamps['/m/a'] = 'gone'
    await index.refresh(['/m/a'])
    expect(index.tagsOf('/m/a')).toBe('unknown')
    expect(index.complete(['/m/a'])).toBe(true)
    await index.flush()
    await index.refresh(['/m/a'])
    expect(index.pending()).toBe(false)
    expect(written).toHaveLength(1)
  })

  it('keeps the tags it knows of a file whose stamp throws', async () => {
    let fail = false
    const deps: TagIndexDeps = {
      stamp: async () => {
        if (fail) throw new Error('EIO')
        return '1:1'
      },
      read: async (p) => tags(p),
    }
    const index = createTagIndex(await fileIn(), deps)
    await index.refresh(['/a'])
    fail = true
    await index.refresh(['/a'])
    expect(index.tagsOf('/a')).toEqual(tags('/a'))
  })

  it('marks unreadable files unknown', async () => {
    const { deps } = fakeDeps({ '/a': '1:1' }, ['/a'])
    const index = createTagIndex(await fileIn(), deps)
    await index.refresh(['/a'])
    expect(index.tagsOf('/a')).toBe('unknown')
  })

  it('returns the tags of a readable file', async () => {
    const { deps } = fakeDeps({ '/a': '1:1' })
    const index = createTagIndex(await fileIn(), deps)
    await index.refresh(['/a'])
    expect(index.tagsOf('/a')).toEqual(tags('/a'))
    expect(index.tagsOf('/never')).toBe('unknown')
  })

  it('survives a restart, so reopening the app does not reread the collection', async () => {
    const file = await fileIn()
    const first = fakeDeps({ '/a': '1:1' })
    const before = createTagIndex(file, first.deps)
    await before.refresh(['/a'])
    await before.flush()
    const second = fakeDeps({ '/a': '1:1' })
    const index = createTagIndex(file, second.deps)
    await index.refresh(['/a'])
    expect(second.reads).toEqual([])
    expect(index.tagsOf('/a')).toEqual(tags('/a'))
  })

  // The whole index is written each time, tens of megabytes for a big collection: refreshes in a
  // row, one per tag saved, are written once.
  it('writes the index once for refreshes in a row, and at once when flushed', async () => {
    const writes: string[] = []
    const { deps } = fakeDeps({ '/a': '1:1', '/b': '1:1' })
    const index = createTagIndex(await fileIn(), {
      ...deps,
      write: async (_file, text) => void writes.push(text),
    })
    await index.refresh(['/a'])
    await index.refresh(['/b'])
    expect(writes).toEqual([])
    expect(index.pending()).toBe(true)
    await index.flush()
    expect(writes).toHaveLength(1)
    expect(writes[0]).toContain('/b')
    expect(index.pending()).toBe(false)
    await index.flush()
    expect(writes).toHaveLength(1)
  })

  it('writes the index on its own a moment after the last refresh', async () => {
    const writes: string[] = []
    const { deps } = fakeDeps({ '/a': '1:1' })
    const index = createTagIndex(
      await fileIn(),
      { ...deps, write: async (_file, text) => void writes.push(text) },
      { saveDelayMs: 10 },
    )
    await index.refresh(['/a'])
    await vi.waitFor(() => expect(writes).toHaveLength(1))
  })

  it('reads at most four at a time, so the disk and the main thread are not flooded', async () => {
    const paths = Array.from({ length: 10 }, (_, i) => `/t${i}`)
    let running = 0
    let peak = 0
    const deps: TagIndexDeps = {
      stamp: async () => '1:1',
      read: async (p) => {
        running++
        peak = Math.max(peak, running)
        await new Promise((r) => setTimeout(r, 5))
        running--
        return tags(p)
      },
    }
    await createTagIndex(await fileIn(), deps).refresh(paths)
    expect(peak).toBe(4)
  })

  it('is complete only after every path was refreshed', async () => {
    const { deps } = fakeDeps({ '/a': '1:1', '/b': null })
    const index = createTagIndex(await fileIn(), deps)
    expect(index.complete(['/a'])).toBe(false)
    await index.refresh(['/a'])
    expect(index.complete(['/a'])).toBe(true)
    expect(index.complete(['/a', '/b'])).toBe(false)
    await index.refresh(['/b'])
    expect(index.complete(['/a', '/b'])).toBe(true)
  })

  // The rules dialog reads only what the index lacks: checking the stamp of every track of a
  // big collection again, on a network drive, would hold its counts up for minutes.
  it('names the paths not seen yet, after reading the index saved before a restart', async () => {
    const file = await fileIn()
    const before = createTagIndex(file, fakeDeps({ '/a': '1:1', '/b': null }).deps)
    await before.refresh(['/a', '/b', '/\u00e1'])
    await before.flush()
    const index = createTagIndex(file, fakeDeps({}).deps)
    expect(await index.unseen(['/a', '/b', '/c', '/a\u0301'])).toEqual(['/c'])
  })

  it('forgets paths so a removed track is read again if it comes back', async () => {
    const { deps, reads } = fakeDeps({ '/a': '1:1' })
    const index = createTagIndex(await fileIn(), deps)
    await index.refresh(['/a'])
    index.forget(['/a'])
    expect(index.complete(['/a'])).toBe(false)
    await index.refresh(['/a'])
    expect(reads).toEqual(['/a', '/a'])
  })

  // A sweep of a slow disk was reading the file as a conversion rewrote it: the old tags, back
  // after the forget, kept the track in the lists it had left.
  it('drops what it was reading of a file forgotten meanwhile', async () => {
    const { deps } = fakeDeps({ '/a': '1:1' })
    let answer = (_: TrackMetadata): void => {}
    const reading = new Promise<void>((started) => {
      deps.read = () =>
        new Promise((resolve) => {
          answer = resolve
          started()
        })
    })
    const index = createTagIndex(await fileIn(), deps)
    const sweep = index.refresh(['/a'])
    await reading
    index.forget(['/a'])
    answer(tags('Old'))
    await sweep
    expect(await index.unseen(['/a'])).toEqual(['/a'])
    deps.read = async () => tags('New')
    await index.refresh(['/a'])
    expect(index.tagsOf('/a')).toMatchObject({ title: 'New' })
  })

  it('starts empty on a corrupt file', async () => {
    const file = await fileIn()
    const { writeFile } = await import('node:fs/promises')
    await writeFile(file, '{nope')
    const { deps } = fakeDeps({ '/a': '1:1' })
    const index = createTagIndex(file, deps)
    await index.refresh(['/a'])
    expect(index.tagsOf('/a')).toEqual(tags('/a'))
  })

  it('retries a failed read on the next refresh even with the same stamp', async () => {
    let attempts = 0
    const deps: TagIndexDeps = {
      stamp: async () => '1:1',
      read: async (p) => (++attempts === 1 ? null : tags(p)),
    }
    const index = createTagIndex(await fileIn(), deps)
    await index.refresh(['/a'])
    expect(index.tagsOf('/a')).toBe('unknown')
    await index.refresh(['/a'])
    expect(index.tagsOf('/a')).toEqual(tags('/a'))
  })

  it('keeps other files when one read throws', async () => {
    const file = await fileIn()
    const deps: TagIndexDeps = {
      stamp: async () => '1:1',
      read: async (p) => {
        if (p === '/bad') throw new Error('boom')
        return tags(p)
      },
    }
    const before = createTagIndex(file, deps)
    await before.refresh(['/a', '/bad', '/b'])
    await before.flush()
    const restarted = createTagIndex(file, fakeDeps({}).deps)
    await restarted.refresh([])
    expect(restarted.tagsOf('/a')).toEqual(tags('/a'))
    expect(restarted.tagsOf('/b')).toEqual(tags('/b'))
    expect(restarted.tagsOf('/bad')).toBe('unknown')
    expect(restarted.complete(['/bad'])).toBe(true)
  })

  it('marks a path unknown when its stamp throws', async () => {
    const deps: TagIndexDeps = {
      stamp: async () => {
        throw new Error('EACCES')
      },
      read: async (p) => tags(p),
    }
    const index = createTagIndex(await fileIn(), deps)
    await index.refresh(['/a'])
    expect(index.tagsOf('/a')).toBe('unknown')
  })

  it('serialises overlapping refreshes, so nothing is read twice or written concurrently', async () => {
    const { deps, reads } = fakeDeps({ '/a': '1:1', '/b': '1:1' })
    const index = createTagIndex(await fileIn(), deps)
    await Promise.all([index.refresh(['/a', '/b', '/a']), index.refresh(['/a', '/b'])])
    expect(reads.sort()).toEqual(['/a', '/b'])
  })

  it('finds a path given in NFD after indexing it in NFC', async () => {
    const { deps } = fakeDeps({ '/Canción.mp3': '1:1' })
    const index = createTagIndex(await fileIn(), deps)
    await index.refresh(['/Canción.mp3'.normalize('NFC')])
    expect(index.tagsOf('/Canción.mp3'.normalize('NFD'))).toEqual(
      tags('/Canción.mp3'.normalize('NFC')),
    )
    expect(index.complete(['/Canción.mp3'.normalize('NFD')])).toBe(true)
  })

  it('forget survives a restart after the next refresh', async () => {
    const file = await fileIn()
    const first = createTagIndex(file, fakeDeps({ '/a': '1:1', '/b': '1:1' }).deps)
    await first.refresh(['/a', '/b'])
    first.forget(['/a'])
    await first.refresh([])
    await first.flush()
    const restarted = createTagIndex(file, fakeDeps({}).deps)
    await restarted.refresh([])
    expect(restarted.complete(['/a'])).toBe(false)
    expect(restarted.complete(['/b'])).toBe(true)
  })

  it('reads the file by the path it was given, not its normalized key', async () => {
    const nfd = '/Canción.mp3'.normalize('NFD')
    const seen: string[] = []
    const deps: TagIndexDeps = {
      stamp: async (p) => {
        seen.push(p)
        return '1:1'
      },
      read: async (p) => {
        seen.push(p)
        return tags(p)
      },
    }
    await createTagIndex(await fileIn(), deps).refresh([nfd])
    expect(seen).toEqual([nfd, nfd])
  })
})

// The pass after a batch reads only the files the index has not seen.
describe('forgetConverted', () => {
  const indexed = async (paths: string[]) => {
    const index = createTagIndex(
      await fileIn(),
      fakeDeps({ '/in/a.wav': '1:1', '/Music/a.aiff': '1:1' }).deps,
    )
    await index.refresh(paths)
    return index
  }

  it('forgets the file a conversion wrote over, so its new tags are read', async () => {
    const index = await indexed(['/in/a.wav', '/Music/a.aiff'])
    forgetConverted(index, { inputPath: '/in/a.wav' }, { outputPath: '/Music/a.aiff' })
    expect(await index.unseen(['/in/a.wav', '/Music/a.aiff'])).toEqual([
      '/in/a.wav',
      '/Music/a.aiff',
    ])
  })

  // "Apple Music only" leaves no output of its own: the file is where Music copied it, over
  // the library copy the index already holds with its old tags.
  it.each(['musicLandedPath', 'replacementLandedPath'] as const)(
    'forgets the file Music copied over, told as %s',
    async (landed) => {
      const index = await indexed(['/in/a.wav', '/Music/a.aiff'])
      const forget = vi.spyOn(index, 'forget')
      forgetConverted(
        index,
        { inputPath: '/in/a.wav' },
        { outputPath: '', [landed]: '/Music/a.aiff' },
      )
      expect(await index.unseen(['/in/a.wav', '/Music/a.aiff'])).toEqual([
        '/in/a.wav',
        '/Music/a.aiff',
      ])
      expect(forget).toHaveBeenCalledWith(['/in/a.wav', '/Music/a.aiff'])
    },
  )

  it('keeps both files of a conversion that was skipped, which wrote neither', async () => {
    const index = await indexed(['/in/a.wav', '/Music/a.aiff'])
    forgetConverted(
      index,
      { inputPath: '/in/a.wav' },
      { outputPath: '/Music/a.aiff', skipped: true },
    )
    expect(await index.unseen(['/in/a.wav', '/Music/a.aiff'])).toEqual([])
  })
})

// A stat fails the same way for a deleted file and for every file of a drive that is not
// mounted, whose mount point is gone or left behind empty.
describe('fileStamp', () => {
  it('stamps a file with its date and size', async () => {
    const file = await fileIn()
    await writeFile(file, 'audio')
    expect(await fileStamp(file)).toMatch(/^\d+(\.\d+)?:5$/)
  })

  it('tells a file gone from a folder that is there', async () => {
    expect(await fileStamp(await fileIn())).toBe('gone')
  })

  // Its whole folder deleted, the file is as gone as one deleted alone: kept, it stayed in
  // every smart list its tags had put it in.
  it('tells a file gone whose folder was deleted with it', async () => {
    expect(await fileStamp(join(await fileIn(), 'Techno', 'a.aiff'))).toBe('gone')
  })

  // What answers at each path, by the device it is on; any other path is not there.
  const disk = (devs: Record<string, number>) => async (path: string) => {
    const dev = devs[path]
    if (dev === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    return { dev, mtimeMs: 1, size: 5 }
  }

  const noLink = async (): Promise<never> => {
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
  }

  it.each<[string, string, Record<string, number>, 'gone' | null]>([
    [
      'a file deleted from a folder of a mounted drive',
      '/Volumes/USB/Music/a.mp3',
      { '/Volumes': 1, '/Volumes/USB': 7, '/Volumes/USB/Music': 7 },
      'gone',
    ],
    [
      'a file whose folder was deleted from a mounted drive',
      '/Volumes/USB/Music/Techno/a.mp3',
      { '/Volumes': 1, '/Volumes/USB': 7, '/Volumes/USB/Music': 7 },
      'gone',
    ],
    [
      'a file deleted from the top of a mounted drive',
      '/Volumes/USB/a.mp3',
      { '/Volumes': 1, '/Volumes/USB': 7 },
      'gone',
    ],
    ['a file of a drive that is not mounted', '/Volumes/USB/Music/a.mp3', { '/Volumes': 1 }, null],
    [
      'a file at the top of a drive ejected badly, its mount point left behind empty',
      '/Volumes/USB/a.mp3',
      { '/Volumes': 1, '/Volumes/USB': 1 },
      null,
    ],
    [
      'a file in a folder of a drive whose mount point was left behind',
      '/Volumes/USB/Music/a.mp3',
      { '/Volumes': 1, '/Volumes/USB': 1 },
      null,
    ],
    [
      'a file of a drive Linux no longer mounts',
      '/media/dj/USB/a.mp3',
      { '/media': 1, '/media/dj': 1 },
      null,
    ],
    [
      'a file of a share that is not mounted, a folder of its name left on the system disk',
      '/Volumes/Public/Music/a.mp3',
      { '/Volumes': 1, '/Volumes/Public': 1, '/Volumes/Public/Music': 1 },
      null,
    ],
    [
      'a file deleted from a plain folder under a place drives are mounted in, which no one can tell from that',
      '/mnt/music/Techno/a.mp3',
      { '/mnt': 1, '/mnt/music': 1, '/mnt/music/Techno': 1 },
      null,
    ],
    [
      'a file deleted from the system disk, reached by its name among the drives, the same',
      '/Volumes/Macintosh HD/Users/dj/Music/a.mp3',
      {
        '/Volumes': 1,
        '/Volumes/Macintosh HD': 1,
        '/Volumes/Macintosh HD/Users': 1,
        '/Volumes/Macintosh HD/Users/dj': 1,
        '/Volumes/Macintosh HD/Users/dj/Music': 1,
      },
      null,
    ],
    [
      'a file of a drive Linux ejected badly, its mount point left behind under the user',
      '/run/media/dj/USB/a.mp3',
      { '/run/media': 1, '/run/media/dj': 1, '/run/media/dj/USB': 1 },
      null,
    ],
    [
      'a file of a drive Linux no longer mounts for a user, folders of its name left behind',
      '/media/dj/USB/Music/a.mp3',
      { '/media': 1, '/media/dj': 1, '/media/dj/USB': 1, '/media/dj/USB/Music': 1 },
      null,
    ],
    [
      'a file deleted from a folder of a drive Linux mounts for a user',
      '/media/dj/USB/Music/a.mp3',
      { '/media': 1, '/media/dj': 1, '/media/dj/USB': 7, '/media/dj/USB/Music': 7 },
      'gone',
    ],
  ])('%s', async (_case, path, devs, stamp) => {
    expect(await stampWith(disk(devs), noLink)(path)).toBe(stamp)
  })

  // A folder of one drive that is a link into a share: with the share away the link leads
  // nowhere, though the drive it sits on is mounted and answers.
  it.each([
    ['in a folder below the link', '/Volumes/SSD/Music/Techno/a.mp3'],
    ['at the top of the link', '/Volumes/SSD/Music/a.mp3'],
  ])(
    'cannot tell of a file %s a mounted drive keeps to a share that is not mounted',
    async (_case, path) => {
      const devs = { '/Volumes': 1, '/Volumes/SSD': 7 }
      const linkAt = async (at: string): Promise<void> => {
        if (at !== '/Volumes/SSD/Music') await noLink()
      }
      expect(await stampWith(disk(devs), linkAt)(path)).toBeNull()
    },
  )

  // The collection reaches the drive through a link kept on the system disk: the link is
  // there, the folder it points at is not, and every file read as deleted lost its tags.
  it('cannot tell of a file reached through a link to a drive that is not mounted', async () => {
    const link = join(dirname(await fileIn()), 'NAS')
    await symlink('/Volumes/surco-test-not-mounted/Music', link)
    expect(await fileStamp(join(link, 'Techno', 'a.aiff'))).toBeNull()
    expect(await fileStamp(join(link, 'a.aiff'))).toBeNull()
  })

  it('tells a file gone from a folder reached through a link that answers', async () => {
    const dir = dirname(await fileIn())
    await mkdir(join(dir, 'Music'))
    await symlink(join(dir, 'Music'), join(dir, 'NAS'))
    expect(await fileStamp(join(dir, 'NAS', 'a.aiff'))).toBe('gone')
  })

  it('cannot tell while the folders above do not answer', async () => {
    const hung = async (): Promise<never> => {
      throw Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' })
    }
    const stat = async (path: string) =>
      path === '/Volumes/NAS/Music/a.mp3' ? disk({})(path) : hung()
    expect(await stampWith(stat, noLink)('/Volumes/NAS/Music/a.mp3')).toBeNull()
  })
})
