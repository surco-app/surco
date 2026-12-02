import { describe, expect, it, vi } from 'vitest'
import type { LibraryRemoveOutcome, TrashHold, TrashOutcome } from '../shared/types'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import {
  entryStillAt,
  type RemovalStep,
  type RemoveEverywhereDeps,
  removeEverywhere,
} from './removeEverywhere'

const file = (path: string, permanentConfirmed = false) => ({
  path,
  permanentConfirmed,
  music: { persistentId: `id-${path}` },
})

const stepOf = (
  run: (paths: string[]) => Promise<LibraryRemoveOutcome[]>,
  ready: (paths: string[]) => Promise<boolean> = async () => true,
) => ({ ready: vi.fn(ready), run: vi.fn(run) }) satisfies RemovalStep

const step = (outcome: LibraryRemoveOutcome, calls?: string[], name = '') =>
  stepOf(async (paths: string[]) => {
    calls?.push(name)
    return paths.map(() => outcome)
  })

function deps(over: Partial<RemoveEverywhereDeps> = {}): RemoveEverywhereDeps {
  return {
    libraries: {},
    checkMusic: vi.fn(async () => true),
    deleteMusic: vi.fn().mockResolvedValue('removed'),
    holds: vi.fn(async (paths: string[]) => paths.map((): TrashHold => false)),
    trash: vi.fn(async (): Promise<TrashOutcome> => ({ where: 'trash' })),
    serial: (task) => task(),
    warn: vi.fn(),
    ...over,
  }
}

describe('removeEverywhere', () => {
  it('walks the libraries that only unlist, then those that delete whole entries, then Music, the holds and the trash', async () => {
    const calls: string[] = []
    await removeEverywhere(
      [file('/a')],
      deps({
        libraries: {
          virtualdj: step('removed', calls, 'virtualdj'),
          engine: step('unlisted', calls, 'engine'),
          rekordbox: step('unlisted', calls, 'rekordbox'),
          traktor: step('removed', calls, 'traktor'),
        },
        deleteMusic: vi.fn(async () => {
          calls.push('deleteMusic')
          return 'removed'
        }),
        holds: vi.fn(async (paths: string[]) => {
          calls.push('holds')
          return paths.map((): TrashHold => false)
        }),
        trash: vi.fn(async (): Promise<TrashOutcome> => {
          calls.push('trash')
          return { where: 'trash' }
        }),
      }),
    )
    expect(calls).toEqual([
      'rekordbox',
      'engine',
      'traktor',
      'virtualdj',
      'deleteMusic',
      'holds',
      'trash',
    ])
  })

  // Every library settles whether it can take the batch before any of them writes: Traktor
  // took the whole entry, cues included, and then VirtualDJ stayed open, so the file and its
  // Music entry stayed while Traktor had lost the track.
  it('asks every library whether it is ready before the first one writes', async () => {
    const calls: string[] = []
    const ready = (name: string) => async () => {
      calls.push(`ready ${name}`)
      return true
    }
    const named = (name: string) =>
      stepOf(async (paths) => {
        calls.push(name)
        return paths.map((): LibraryRemoveOutcome => 'removed')
      }, ready(name))
    await removeEverywhere(
      [file('/a')],
      deps({
        libraries: {
          virtualdj: named('virtualdj'),
          engine: named('engine'),
          rekordbox: named('rekordbox'),
          traktor: named('traktor'),
        },
      }),
    )
    expect(calls).toEqual([
      'ready traktor',
      'ready rekordbox',
      'ready engine',
      'ready virtualdj',
      'rekordbox',
      'engine',
      'traktor',
      'virtualdj',
    ])
  })

  // rekordbox asks to close only once it has something to write, and a held queue refuses
  // then too: a refusal there must come before Traktor or VirtualDJ deleted the whole entry.
  it.each(['rekordbox', 'engine'] as const)(
    'deletes no whole entry when %s refuses while writing, and keeps every file unverified',
    async (unlister) => {
      const traktor = step('removed')
      const virtualdj = step('removed')
      const d = deps({ libraries: { traktor, virtualdj, [unlister]: step('skipped') } })
      expect(await removeEverywhere([file('/a'), file('/b')], d)).toEqual([
        { where: 'kept', held: 'unverified' },
        { where: 'kept', held: 'unverified' },
      ])
      expect(traktor.run).not.toHaveBeenCalled()
      expect(virtualdj.run).not.toHaveBeenCalled()
      expect(d.deleteMusic).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['VirtualDJ stays open', 'virtualdj'],
    ['the Engine DJ library is missing', 'engine'],
  ] as const)('writes no library and keeps every file unverified when %s', async (_why, late) => {
    const traktor = step('removed')
    const refusing = stepOf(
      async (paths) => paths.map((): LibraryRemoveOutcome => 'removed'),
      async () => false,
    )
    const d = deps({ libraries: { traktor, [late]: refusing } })
    expect(await removeEverywhere([file('/a'), file('/b')], d)).toEqual([
      { where: 'kept', held: 'unverified' },
      { where: 'kept', held: 'unverified' },
    ])
    expect(traktor.ready).toHaveBeenCalledWith(['/a', '/b'])
    expect(traktor.run).not.toHaveBeenCalled()
    expect(refusing.run).not.toHaveBeenCalled()
    expect(d.deleteMusic).not.toHaveBeenCalled()
    expect(d.trash).not.toHaveBeenCalled()
  })

  it('asks no further library once one is not ready', async () => {
    const traktor = stepOf(
      async (paths) => paths.map((): LibraryRemoveOutcome => 'removed'),
      async () => false,
    )
    const virtualdj = step('removed')
    await removeEverywhere([file('/a')], deps({ libraries: { traktor, virtualdj } }))
    expect(virtualdj.ready).not.toHaveBeenCalled()
  })

  it('counts a readiness check that throws as not ready, and warns', async () => {
    const traktor = step('removed')
    const d = deps({
      libraries: {
        traktor,
        engine: stepOf(
          async (paths) => paths.map((): LibraryRemoveOutcome => 'removed'),
          async () => {
            throw new Error('boom')
          },
        ),
      },
    })
    expect(await removeEverywhere([file('/a')], d)).toEqual([{ where: 'kept', held: 'unverified' }])
    expect(traktor.run).not.toHaveBeenCalled()
    expect(d.warn).toHaveBeenCalled()
  })

  it('only calls the libraries that are present', async () => {
    const traktor = step('none')
    await removeEverywhere([file('/a')], deps({ libraries: { traktor } }))
    expect(traktor.run).toHaveBeenCalledWith(['/a'])
  })

  it.each(['skipped', 'failed'] as const)(
    // A library that refused never said whether it lists the file, so the trash notice must
    // say Surco couldn't check, not that a DJ program uses it.
    'keeps a file whose library %s as unverified and lets the others reach the trash',
    async (bad) => {
      const d = deps({
        libraries: {
          rekordbox: stepOf(async (paths: string[]) =>
            paths.map((p): LibraryRemoveOutcome => (p === '/a' ? bad : 'unlisted')),
          ),
          traktor: stepOf(async (paths: string[]) =>
            paths.map((): LibraryRemoveOutcome => 'removed'),
          ),
        },
      })
      const results = await removeEverywhere([file('/a'), file('/b')], d)
      expect(results).toEqual([{ where: 'kept', held: 'unverified' }, { where: 'trash' }])
      expect(d.libraries.traktor?.run).toHaveBeenCalledWith(['/b'])
      expect(d.deleteMusic).toHaveBeenCalledTimes(1)
      expect(d.deleteMusic).toHaveBeenCalledWith('id-/b', '/b')
      expect(d.trash).toHaveBeenCalledTimes(1)
    },
  )

  it('keeps a file a library could not check as unverified, not as listed', async () => {
    const d = deps({ libraries: { traktor: step('unverified') } })
    expect(await removeEverywhere([file('/a')], d)).toEqual([{ where: 'kept', held: 'unverified' }])
    expect(d.deleteMusic).not.toHaveBeenCalled()
  })

  it('counts a step that throws as failed for all its files and warns', async () => {
    const d = deps({
      libraries: {
        traktor: stepOf(async () => {
          throw new Error('boom')
        }),
      },
    })
    const results = await removeEverywhere([file('/a'), file('/b')], d)
    expect(results).toEqual([
      { where: 'kept', held: 'unverified' },
      { where: 'kept', held: 'unverified' },
    ])
    expect(d.warn).toHaveBeenCalled()
    expect(d.deleteMusic).not.toHaveBeenCalled()
    expect(d.trash).not.toHaveBeenCalled()
  })

  it('fails the file and never trashes it when Music refuses to delete the entry', async () => {
    const d = deps({
      deleteMusic: vi.fn(async (_id: string, location: string) => {
        if (location === '/a') throw new Error('applemusic-delete-mismatch')
        return 'removed'
      }),
    })
    const results = await removeEverywhere([file('/a'), file('/b')], d)
    expect(results).toEqual([{ where: 'failed' }, { where: 'trash' }])
    expect(d.trash).toHaveBeenCalledTimes(1)
  })

  it('goes on to the trash when Music no longer had the entry', async () => {
    const d = deps({ deleteMusic: vi.fn().mockResolvedValue(null) })
    expect(await removeEverywhere([file('/a')], d)).toEqual([{ where: 'trash' }])
    expect(d.holds).toHaveBeenCalledWith(['/a'])
  })

  // The entry already left Music, so the Music tab must drop its row even though the file
  // stays: rekordbox and Engine keep their row, and the daily case lands here.
  it('asks the holds once for the files that got that far and keeps the listed ones', async () => {
    const d = deps({
      holds: vi.fn(
        async (paths: string[]): Promise<TrashHold[]> =>
          paths.map((p) => (p === '/a' ? 'listed' : false)),
      ),
    })
    const results = await removeEverywhere([file('/a'), file('/b')], d)
    expect(results).toEqual([
      { where: 'kept', held: 'listed', musicGone: true },
      { where: 'trash' },
    ])
    expect(d.holds).toHaveBeenCalledTimes(1)
    expect(d.trash).toHaveBeenCalledTimes(1)
  })

  it('returns what the trash says and passes permanentConfirmed as given', async () => {
    const d = deps({
      trash: vi.fn(
        async (_p: string, permanent: boolean): Promise<TrashOutcome> =>
          permanent ? { where: 'deleted' } : { where: 'surco', id: 'x' },
      ),
    })
    const results = await removeEverywhere([file('/a', true), file('/b', false)], d)
    expect(results).toEqual([{ where: 'deleted' }, { where: 'surco', id: 'x' }])
    expect(d.trash).toHaveBeenCalledWith('/a', true)
    expect(d.trash).toHaveBeenCalledWith('/b', false)
  })

  it('runs everything inside one serial call', async () => {
    let serialCalls = 0
    await removeEverywhere(
      [file('/a'), file('/b')],
      deps({
        serial: (task) => {
          serialCalls++
          return task()
        },
      }),
    )
    expect(serialCalls).toBe(1)
  })

  it('keeps the outcomes of the other files when one trash call throws', async () => {
    const d = deps({
      trash: vi.fn(async (path: string): Promise<TrashOutcome> => {
        if (path === '/a') throw new Error('EPERM')
        return { where: 'trash' }
      }),
    })
    expect(await removeEverywhere([file('/a'), file('/b')], d)).toEqual([
      { where: 'failed', musicGone: true },
      { where: 'trash' },
    ])
    expect(d.warn).toHaveBeenCalled()
  })

  it('trashes nothing and marks every file unverified when holds throws', async () => {
    const d = deps({
      holds: vi.fn(async () => {
        throw new Error('unreadable')
      }),
    })
    const results = await removeEverywhere([file('/a'), file('/b')], d)
    expect(results).toEqual([
      { where: 'kept', held: 'unverified', musicGone: true },
      { where: 'kept', held: 'unverified', musicGone: true },
    ])
    expect(d.warn).toHaveBeenCalled()
    expect(d.trash).not.toHaveBeenCalled()
  })

  it('trashes nothing when holds answers for fewer files than asked', async () => {
    const d = deps({ holds: vi.fn(async (): Promise<TrashHold[]> => [false]) })
    const results = await removeEverywhere([file('/a'), file('/b')], d)
    expect(results).toEqual([
      { where: 'kept', held: 'unverified', musicGone: true },
      { where: 'kept', held: 'unverified', musicGone: true },
    ])
    expect(d.trash).not.toHaveBeenCalled()
  })

  it('warns when a library step answers for a different number of files', async () => {
    const d = deps({ libraries: { traktor: stepOf(async () => ['removed' as const]) } })
    const results = await removeEverywhere([file('/a'), file('/b')], d)
    expect(results[1]).toEqual({ where: 'kept', held: 'unverified' })
    expect(d.warn).toHaveBeenCalled()
  })

  it('removes a path sent twice once and gives both indexes the same outcome', async () => {
    const d = deps()
    const results = await removeEverywhere([file('/a'), file('/a')], d)
    expect(d.deleteMusic).toHaveBeenCalledTimes(1)
    expect(d.trash).toHaveBeenCalledTimes(1)
    expect(results).toEqual([{ where: 'trash' }, { where: 'trash' }])
  })

  // Music is checked before any DJ library is written: a Music delete that refused only after
  // Traktor or VirtualDJ lost the entry left the file in Music and gone from the DJ library.
  it('touches nothing for a file whose Music entry no longer points at it, and lets the others go', async () => {
    const traktor = step('removed')
    const d = deps({
      libraries: { traktor },
      checkMusic: vi.fn(async (_id: string, location: string) => location !== '/a'),
    })
    const results = await removeEverywhere([file('/a'), file('/b')], d)
    expect(results).toEqual([{ where: 'failed' }, { where: 'trash' }])
    expect(d.checkMusic).toHaveBeenCalledWith('id-/a', '/a')
    expect(traktor.run).toHaveBeenCalledWith(['/b'])
    expect(d.deleteMusic).toHaveBeenCalledTimes(1)
    expect(d.trash).toHaveBeenCalledTimes(1)
  })

  it('touches nothing for a file whose Music check fails, and warns', async () => {
    const traktor = step('removed')
    const d = deps({
      libraries: { traktor },
      checkMusic: vi.fn(async () => {
        throw new Error('Music did not answer')
      }),
    })
    expect(await removeEverywhere([file('/a')], d)).toEqual([{ where: 'failed' }])
    expect(traktor.ready).not.toHaveBeenCalled()
    expect(traktor.run).not.toHaveBeenCalled()
    expect(d.deleteMusic).not.toHaveBeenCalled()
    expect(d.warn).toHaveBeenCalled()
  })

  it('checks Music before the first library step', async () => {
    const calls: string[] = []
    await removeEverywhere(
      [file('/a')],
      deps({
        libraries: { traktor: step('removed', calls, 'traktor') },
        checkMusic: vi.fn(async () => {
          calls.push('checkMusic')
          return true
        }),
      }),
    )
    expect(calls).toEqual(['checkMusic', 'traktor'])
  })
})

// The same answer the Music delete script gives: an entry already gone lets the file through
// (the delete then finds it missing), and one at another file stops it.
describe('entryStillAt', () => {
  it('accepts an entry at the file and one Music no longer has', () => {
    expect(entryStillAt({ label: 'A - T', path: '/m/a.aiff' }, '/m/a.aiff')).toBe(true)
    expect(entryStillAt({ label: '', path: '' }, '/m/a.aiff')).toBe(true)
  })

  it('refuses an entry at another file or with no file', () => {
    expect(entryStillAt({ label: 'A - T', path: '/m/b.aiff' }, '/m/a.aiff')).toBe(false)
    expect(entryStillAt({ label: 'A - T', path: '' }, '/m/a.aiff')).toBe(false)
  })

  it('reads accents the same whichever way they are composed', () => {
    const nfd = '/m/Cafe\u0301.aiff'
    expect(entryStillAt({ label: 'A - T', path: nfd.normalize('NFC') }, nfd)).toBe(true)
  })
})
