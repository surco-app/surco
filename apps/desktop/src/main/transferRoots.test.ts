import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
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
      timeoutMs: 20,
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
})
