import { mkdtemp } from 'node:fs/promises'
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
})
