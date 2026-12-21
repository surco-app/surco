import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { TrackMetadata } from '../shared/types'
import { createTagIndex, type TagIndexDeps } from './tagIndex'

async function fileIn(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), 'surco-tagindex-')), 'tag-index.json')
}

const tags = (title: string) => ({ title }) as TrackMetadata

function fakeDeps(stamps: Record<string, string | null>, unreadable: string[] = []) {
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
    await createTagIndex(file, first.deps).refresh(['/a'])
    const second = fakeDeps({ '/a': '1:1' })
    const index = createTagIndex(file, second.deps)
    await index.refresh(['/a'])
    expect(second.reads).toEqual([])
    expect(index.tagsOf('/a')).toEqual(tags('/a'))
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

  it('forgets paths so a removed track is read again if it comes back', async () => {
    const { deps, reads } = fakeDeps({ '/a': '1:1' })
    const index = createTagIndex(await fileIn(), deps)
    await index.refresh(['/a'])
    index.forget(['/a'])
    expect(index.complete(['/a'])).toBe(false)
    await index.refresh(['/a'])
    expect(reads).toEqual(['/a', '/a'])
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
    await createTagIndex(file, deps).refresh(['/a', '/bad', '/b'])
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
