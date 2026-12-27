import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { boundedRootLibraries } from './transferRoots'

describe('boundedRootLibraries', () => {
  // Every library on a disk was found with a sync check per disk under /Volumes: a sleeping
  // NAS froze Surco while Llevar planned. Each disk is asked off the main thread for a short
  // while, and one that does not answer keeps no library in this plan.
  it('finds the Serato and VirtualDJ libraries on every disk that answers in time', async () => {
    const base = mkdtempSync(join(tmpdir(), 'surco-transfer-roots-'))
    const home = join(base, 'home')
    const volumes = join(base, 'Volumes')
    mkdirSync(join(home, 'Music', '_Serato_'), { recursive: true })
    const vdj = join(home, 'Documents', 'VirtualDJ')
    mkdirSync(vdj, { recursive: true })
    writeFileSync(join(vdj, 'database.xml'), '')
    mkdirSync(join(volumes, 'USB', '_Serato_'), { recursive: true })
    mkdirSync(join(volumes, 'USB', 'VirtualDJ'), { recursive: true })
    writeFileSync(join(volumes, 'USB', 'VirtualDJ', 'database.xml'), '')
    mkdirSync(join(volumes, 'Empty'))
    mkdirSync(join(volumes, 'Sleepy', '_Serato_'), { recursive: true })
    const probe = {
      access: (path: string, mode?: number) =>
        path.includes('Sleepy') ? new Promise<never>(() => {}) : access(path, mode),
      timeoutMs: 1000,
    }
    const asking = vi.spyOn(probe, 'access')
    const roots = await boundedRootLibraries({ home, virtualdjDir: vdj, volumes, probe })
    await boundedRootLibraries({ home, virtualdjDir: vdj, volumes, probe })
    // The hung disk holds one question, never one more per plan.
    expect(asking.mock.calls.filter(([path]) => path.includes('Sleepy'))).toHaveLength(1)
    expect(roots.serato).toEqual([
      { dir: join(home, 'Music', '_Serato_'), root: '/' },
      { dir: join(volumes, 'USB', '_Serato_'), root: join(volumes, 'USB') },
    ])
    expect(roots.virtualdj).toEqual([
      { dir: vdj, root: '/' },
      { dir: join(volumes, 'USB', 'VirtualDJ'), root: join(volumes, 'USB') },
    ])
  })

  // Taken as holding no library, a disk slow to wake would have a file its library lists shown
  // as free to replace. Whoever needs to know waits, and is told when the disk never answers.
  it('fails instead of leaving a disk out when every library is needed', async () => {
    const base = mkdtempSync(join(tmpdir(), 'surco-every-root-'))
    const volumes = join(base, 'Volumes')
    mkdirSync(join(volumes, 'Mute'), { recursive: true })
    const probe = {
      access: (path: string, mode?: number) =>
        path.includes('Mute') ? new Promise<never>(() => {}) : access(path, mode),
      timeoutMs: 1000,
    }
    const at = { home: join(base, 'home'), virtualdjDir: join(base, 'vdj'), volumes, probe }
    await expect(boundedRootLibraries({ ...at, silent: 'fail' })).rejects.toThrow('Mute')
  })

  // On Windows the drives are letters, none of them under a folder that lists them, and only
  // VirtualDJ keeps a library on each.
  it('asks the drives it is given on Windows, for VirtualDJ alone', async () => {
    const base = mkdtempSync(join(tmpdir(), 'surco-letter-roots-'))
    const vdj = join(base, 'home', 'VirtualDJ')
    const drive = join(base, 'D')
    for (const dir of [vdj, join(drive, 'VirtualDJ')]) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'database.xml'), '')
    }
    mkdirSync(join(drive, '_Serato_'))
    const at = { home: join(base, 'home'), virtualdjDir: vdj, letters: [drive, join(base, 'E')] }
    expect(await boundedRootLibraries(at)).toEqual({
      serato: [],
      virtualdj: [
        { dir: vdj, root: '/' },
        { dir: join(drive, 'VirtualDJ'), root: drive },
      ],
    })
    // Without VirtualDJ on the computer no letter can matter: a mapped drive whose server is
    // off held every answer for a minute.
    rmSync(join(vdj, 'database.xml'))
    const asked: string[] = []
    const probe = {
      access: async (path: string, mode?: number) => {
        asked.push(path)
        return access(path, mode)
      },
      timeoutMs: 1000,
    }
    expect((await boundedRootLibraries({ ...at, probe })).virtualdj).toEqual([])
    expect(asked.filter((path) => path.startsWith(drive))).toEqual([])
  })

  // What a write is told of the disks: a disk that never answered is told nothing about, and an
  // error is not a missing library.
  it('tells which libraries each disk lacks, and nothing of the home ones', async () => {
    const base = mkdtempSync(join(tmpdir(), 'surco-noted-roots-'))
    const volumes = join(base, 'Volumes')
    for (const name of ['Gig/_Serato_', 'Mute', 'Broken'])
      mkdirSync(join(volumes, name), { recursive: true })
    const probe = {
      access: async (path: string, mode?: number) => {
        if (path.includes('Mute')) return new Promise<never>(() => {})
        if (path.includes('Broken')) throw Object.assign(new Error('io'), { code: 'EIO' })
        return access(path, mode)
      },
      timeoutMs: 1000,
    }
    const told: Record<string, string> = {}
    await boundedRootLibraries({
      home: join(base, 'home'),
      virtualdjDir: join(base, 'vdj'),
      volumes,
      probe,
      note: (file, answer) => {
        told[file.slice(volumes.length + 1)] = answer
      },
    })
    expect(told).toEqual({
      'Gig/_Serato_': 'there',
      'Gig/VirtualDJ/database.xml': 'missing',
      'Broken/_Serato_': 'unsure',
      'Broken/VirtualDJ/database.xml': 'unsure',
    })
  })
})
