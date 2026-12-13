import { describe, expect, it, vi } from 'vitest'
import type { LibraryRemoveOutcome } from '../shared/types'
import type { LibraryRemoveReport } from './libraryRemoveReport'
import {
  quietWhenAbsent,
  removalOutcomes,
  seratoRemovalStep,
  traktorRemovalStep,
  virtualdjRemovalStep,
} from './removalSteps'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

const track = ((_kind: string, _step: string, run: () => Promise<unknown>) => run()) as never

function summaryOf(run: (track: never) => Promise<unknown>) {
  const rows: unknown[] = []
  const tracked = (async (
    _kind: string,
    _step: string,
    task: () => Promise<unknown>,
    options: { summary: (r: unknown) => unknown },
  ) => {
    const result = await task()
    rows.push(options.summary(result))
    return result
  }) as never
  return { run: () => run(tracked), rows }
}

describe('removalOutcomes', () => {
  async function resultsFor(reports: LibraryRemoveReport[]) {
    let results: unknown
    const outcomes = await removalOutcomes(
      reports.map((_, i) => `/p${i}`),
      'x-running',
      'skipped',
      async (run) => {
        results = await run('/db', [])
      },
      async () => reports,
    )
    return { outcomes, results }
  }

  it('counts as written only a file the writer changed, so an unlisted track in no playlist does not inflate the Activity count', async () => {
    const { outcomes, results } = await resultsFor([
      { outcome: 'unlisted', wrote: true },
      { outcome: 'unlisted' },
      { outcome: 'none' },
    ])
    expect(outcomes).toEqual(['unlisted', 'unlisted', 'none'])
    expect(results).toEqual([
      { written: true },
      { written: false, reason: 'no-match' },
      { written: false, reason: 'no-match' },
    ])
  })

  it('passes the writer reason through, so a declined close, a failed backup and an ambiguous match each get their own wording', async () => {
    const { results } = await resultsFor([
      { outcome: 'skipped', reason: 'x-running' },
      { outcome: 'skipped', reason: 'backup-failed' },
      { outcome: 'failed', reason: 'ambiguous' },
      { outcome: 'skipped', reason: 'write-unknown' },
      { outcome: 'failed', reason: 'write-failed' },
    ])
    expect(results).toEqual([
      { written: false, reason: 'x-running' },
      { written: false, reason: 'backup-failed' },
      { written: false, reason: 'ambiguous' },
      { written: false, reason: 'write-unknown' },
      { written: false, reason: 'write-failed' },
    ])
  })

  it('falls back to the running reason for a bare skip and to write-failed for a bare failure', async () => {
    const { results } = await resultsFor([{ outcome: 'skipped' }, { outcome: 'failed' }])
    expect(results).toEqual([
      { written: false, reason: 'x-running' },
      { written: false, reason: 'write-failed' },
    ])
  })

  it.each(['skipped', 'unverified'] as const)(
    'leaves every file %s when the flush never ran the writer, so none is trashed with a live entry',
    async (unrun) => {
      const write = vi.fn()
      expect(
        await removalOutcomes(['/a', '/b'], 'x-running', unrun, async () => undefined, write),
      ).toEqual([unrun, unrun])
      expect(write).not.toHaveBeenCalled()
    },
  )
})

describe('virtualdjRemovalStep', () => {
  const reports = (...outcomes: LibraryRemoveOutcome[]): LibraryRemoveReport[] =>
    outcomes.map((outcome) => ({ outcome }))

  it('answers what the writer said per file and leaves the prompt to the writer', async () => {
    const remove = vi.fn(async () => reports('removed', 'none'))
    expect(await virtualdjRemovalStep(['/a', '/b'], { track, remove })).toEqual(['removed', 'none'])
    expect(remove).toHaveBeenCalledWith(['/a', '/b'])
  })

  it('counts a song only a list held as taken out too', async () => {
    const counted = summaryOf((t) =>
      virtualdjRemovalStep(['/a', '/b'], {
        track: t,
        remove: async () => reports('removed', 'unlisted'),
      }),
    )
    await counted.run()
    expect(counted.rows).toEqual([
      { detailKey: 'activity.musicRemovalWritten', detailParams: { count: 2 } },
    ])
  })

  // Only an app left open may read as one: a failed backup, an unreadable database or a list
  // the write could not reach each say what really happened.
  it.each([
    ['skipped', 'virtualdj-running', 'activity.virtualdjSyncRunning'],
    ['skipped', 'backup-failed', 'activity.virtualdjSyncBackupFailed'],
    ['skipped', 'unreadable', 'activity.virtualdjSyncUnreadable'],
    ['skipped', 'write-failed', 'activity.virtualdjSyncWriteFailed'],
    ['failed', 'lists-failed', 'activity.virtualdjSyncListsFailed'],
  ] as const)(
    'words a %s file with reason %s as its own row',
    async (outcome, reason, detailKey) => {
      const said = summaryOf((t) =>
        virtualdjRemovalStep(['/a'], { track: t, remove: async () => [{ outcome, reason }] }),
      )
      await said.run()
      expect(said.rows).toEqual([{ detailKey, status: 'warn' }])
    },
  )
})

describe('seratoRemovalStep', () => {
  const remove = vi.fn(async (paths: string[]) =>
    paths.map((): LibraryRemoveReport => ({ outcome: 'removed' })),
  )

  // Serato has no prompt to quit, and a DJ who keeps it open while throwing away a download it
  // never saw must not be stopped by it.
  it('lets a removal through while Serato is open when Serato lists none of the files', async () => {
    const said = summaryOf(async (t) =>
      seratoRemovalStep({
        track: t,
        seratoOpen: async () => true,
        lists: () => false,
        cutShort: () => false,
        remove,
      }).ready(['/a']),
    )
    expect(await said.run()).toBe(true)
    expect(said.rows).toEqual([])
  })

  // Serato writes its library over ours when it quits, so writing while it is open would bring
  // the track back; every other library must keep the file too.
  it('stops the removal when Serato is open and lists a file', async () => {
    const lists = vi.fn(() => true)
    const said = summaryOf(async (t) =>
      seratoRemovalStep({
        track: t,
        seratoOpen: async () => true,
        lists,
        cutShort: () => false,
        remove,
      }).ready(['/a', '/b']),
    )
    expect(await said.run()).toBe(false)
    expect(lists).toHaveBeenCalledWith(['/a', '/b'])
    expect(said.rows).toEqual([{ detailKey: 'activity.seratoSyncRunning', status: 'warn' }])
  })

  it('lets the removal through when Serato is closed', async () => {
    const step = seratoRemovalStep({
      track,
      seratoOpen: async () => false,
      lists: () => true,
      cutShort: () => false,
      remove,
    })
    expect(await step.ready(['/a'])).toBe(true)
  })

  // The run refuses a Serato library cut short only after Traktor, earlier in the run, has
  // already taken its entry and cues out: asked first, every library keeps the file.
  it('stops the removal before any library writes when the Serato library is cut short', async () => {
    const cutShort = vi.fn(() => true)
    const said = summaryOf(async (t) =>
      seratoRemovalStep({
        track: t,
        seratoOpen: async () => false,
        lists: () => true,
        cutShort,
        remove,
      }).ready(['/a']),
    )
    expect(await said.run()).toBe(false)
    expect(cutShort).toHaveBeenCalledWith(['/a'])
    expect(said.rows).toEqual([{ detailKey: 'activity.seratoSyncUnreadable', status: 'warn' }])
  })

  it('counts every file taken out of the database or a crate', async () => {
    const counted = summaryOf((t) =>
      seratoRemovalStep({
        track: t,
        seratoOpen: async () => false,
        lists: () => true,
        cutShort: () => false,
        remove: async () => [{ outcome: 'removed' }, { outcome: 'unlisted' }, { outcome: 'none' }],
      }).run(['/a', '/b', '/c']),
    )
    expect(await counted.run()).toEqual(['removed', 'unlisted', 'none'])
    expect(counted.rows).toEqual([
      { detailKey: 'activity.musicRemovalWritten', detailParams: { count: 2 } },
    ])
  })

  it.each([
    ['skipped', 'serato-running', 'activity.seratoSyncRunning'],
    ['skipped', 'backup-failed', 'activity.seratoSyncBackupFailed'],
    ['failed', 'unreadable', 'activity.seratoSyncUnreadable'],
    ['failed', 'write-failed', 'activity.seratoSyncWriteFailed'],
  ] as const)('words a %s file with reason %s as its own row', async (outcome, reason, key) => {
    const said = summaryOf((t) =>
      seratoRemovalStep({
        track: t,
        seratoOpen: async () => false,
        lists: () => true,
        cutShort: () => false,
        remove: async () => [{ outcome, reason }],
      }).run(['/a']),
    )
    await said.run()
    expect(said.rows).toEqual([{ detailKey: key, status: 'warn' }])
  })
})

describe('traktorRemovalStep', () => {
  const result = (over: object) => ({ written: false, outcomes: ['none'], ...over }) as never

  it('shows the blocked dialog when the writer says Traktor was left open, and keeps the files', async () => {
    const showBlockedDialog = vi.fn()
    const outcomes = await traktorRemovalStep(['/m/a.mp3'], {
      nmlPath: '/c.nml',
      showBlockedDialog,
      track,
      remove: async () => result({ reason: 'traktor-running', outcomes: ['skipped'] }),
    })
    expect(outcomes).toEqual(['skipped'])
    expect(showBlockedDialog).toHaveBeenCalledTimes(1)
  })

  it('shows no dialog when nothing needed writing', async () => {
    const showBlockedDialog = vi.fn()
    await traktorRemovalStep(['/m/a.mp3'], {
      nmlPath: '/c.nml',
      showBlockedDialog,
      track,
      remove: async () => result({}),
    })
    expect(showBlockedDialog).not.toHaveBeenCalled()
  })

  it('says the collection holds the track twice when it failed with nothing written and no reason', async () => {
    const said = summaryOf((t) =>
      traktorRemovalStep(['/m/a.mp3'], {
        nmlPath: '/c.nml',
        showBlockedDialog: vi.fn(),
        track: t,
        remove: async () => result({ outcomes: ['failed'] }),
      }),
    )
    await said.run()
    expect(said.rows).toEqual([{ detailKey: 'activity.duplicatesUnsettled' }])
  })
})

describe('Activity rows for a library that never had the deleted track', () => {
  const spy = () => vi.fn(((_k: string, _l: string, run: () => Promise<unknown>) => run()) as never)

  it('opens no Traktor row when every file was absent, and one when a file was written or refused', async () => {
    const quiet = spy()
    const deps = (remove: () => Promise<never>) => ({
      nmlPath: '/c.nml',
      showBlockedDialog: vi.fn(),
      track: quiet as never,
      remove,
    })
    await traktorRemovalStep(
      ['/a'],
      deps(async () => ({ written: false, outcomes: ['none'] }) as never),
    )
    expect(quiet).not.toHaveBeenCalled()
    await traktorRemovalStep(
      ['/a'],
      deps(async () => ({ written: true, outcomes: ['removed'] }) as never),
    )
    await traktorRemovalStep(
      ['/a'],
      deps(
        async () => ({ written: false, reason: 'traktor-running', outcomes: ['skipped'] }) as never,
      ),
    )
    expect(quiet).toHaveBeenCalledTimes(2)
  })

  it('opens no VirtualDJ row when every song was absent, and one for a removal or a refusal', async () => {
    const quiet = spy()
    const run = (outcomes: LibraryRemoveOutcome[]) =>
      virtualdjRemovalStep(['/a'], {
        track: quiet as never,
        remove: async () => outcomes.map((outcome) => ({ outcome })),
      })
    await run(['none'])
    expect(quiet).not.toHaveBeenCalled()
    await run(['removed'])
    await run(['skipped'])
    expect(quiet).toHaveBeenCalledTimes(2)
  })

  it('opens no flush row for a run that wrote nothing, skipped nothing and stopped at nothing', async () => {
    const quiet = spy()
    const track = quietWhenAbsent(quiet as never)
    await track('export', 'x', async () => ({ written: 0, skipped: [] }))
    expect(quiet).not.toHaveBeenCalled()
    await track('export', 'x', async () => ({ written: 1, skipped: [] }))
    await track('export', 'x', async () => ({ written: 0, skipped: [{ track: 't', reason: 'r' }] }))
    await track('export', 'x', async () => ({
      written: 0,
      skipped: [],
      blocked: 'collection-missing',
    }))
    expect(quiet).toHaveBeenCalledTimes(3)
  })

  it('still leaves an error row when the writer throws', async () => {
    const quiet = vi.fn(async (_k: string, _l: string, run: () => Promise<unknown>) => run())
    await expect(
      virtualdjRemovalStep(['/a'], {
        track: quiet as never,
        remove: async () => {
          throw new Error('disk gone')
        },
      }),
    ).rejects.toThrow('disk gone')
    expect(quiet).toHaveBeenCalledTimes(1)
  })

  it('marks the declined Traktor row as a warning', async () => {
    const said = summaryOf((t) =>
      traktorRemovalStep(['/a'], {
        nmlPath: '/c.nml',
        showBlockedDialog: vi.fn(),
        track: t,
        remove: async () =>
          ({ written: false, reason: 'traktor-running', outcomes: ['skipped'] }) as never,
      }),
    )
    await said.run()
    expect(said.rows).toEqual([{ detailKey: 'activity.traktorSyncTraktorRunning', status: 'warn' }])
  })
})
