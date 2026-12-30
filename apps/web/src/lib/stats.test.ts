import { describe, expect, it } from 'vitest'
import {
  corrected,
  type Day,
  downloadsOf,
  installsInLast,
  mostUpdated,
  recordSnapshot,
  releaseTotals,
  type StatsRelease,
  versions,
  weeklyInstalls,
} from './stats'

const asset = (name: string, download_count: number) => ({ name, download_count })

function release(
  tag: string,
  published_at: string,
  assets: { name: string; download_count: number }[],
  prerelease = false,
): StatsRelease {
  return { tag_name: tag, published_at, prerelease, assets }
}

describe('releaseTotals', () => {
  // Crawlers fetch every file of every release once, the .dmg.blockmap included, which no
  // person or updater ever asks for. That one file is the bot count to take off the rest.
  it('takes each dmg blockmap off its installer, since only bots fetch it', () => {
    const r = release('v1.0.0', '2026-10-01T00:00:00Z', [
      asset('Surco-1.0.0-arm64.dmg', 10),
      asset('Surco-1.0.0-arm64.dmg.blockmap', 2),
      asset('Surco-1.0.0-x64.dmg', 1),
      asset('Surco-1.0.0-x64.dmg.blockmap', 1),
    ])
    expect(releaseTotals(r).mac).toBe(8)
  })

  it('never lets a busier blockmap push an installer below zero', () => {
    const r = release('v1.0.0', '2026-10-01T00:00:00Z', [
      asset('Surco-1.0.0-x64.dmg', 1),
      asset('Surco-1.0.0-x64.dmg.blockmap', 3),
    ])
    expect(releaseTotals(r).mac).toBe(0)
  })

  it('counts a Windows install only when the installer was fetched without its blockmap, which every update downloads', () => {
    const r = release('v1.0.0', '2026-10-01T00:00:00Z', [
      asset('Surco-1.0.0-Setup.exe', 12),
      asset('Surco-1.0.0-Setup.exe.blockmap', 9),
    ])
    expect(releaseTotals(r).windows).toBe(3)
  })

  it('takes the release bot count off a Windows installer published without a blockmap', () => {
    const r = release('v1.0.0', '2026-10-01T00:00:00Z', [
      asset('Surco-1.0.0-arm64.dmg.blockmap', 1),
      asset('Surco-1.0.0-x64.dmg.blockmap', 3),
      asset('Surco-1.0.0-Setup.exe', 12),
    ])
    expect(releaseTotals(r).windows).toBe(10)
  })

  // winget fetches the installer on its own, from its validation to its upgrades, and none of
  // that brings the blockmap that would give it away. It took Windows from under 10 installs a
  // version to between 54 and 97.
  it('leaves Windows out of a stable release that winget and the web serve from one file', () => {
    const assets = [
      asset('Surco-1.52.0-arm64.dmg', 5),
      asset('Surco-1.52.0-Setup.exe', 110),
      asset('Surco-1.52.0-Setup.exe.blockmap', 31),
    ]
    const at = '2026-12-14T11:06:00Z'
    expect(releaseTotals(release('v1.52.0', at, assets))).toEqual({ mac: 5, windows: 0 })
    expect(releaseTotals(release('v1.52.0-beta.0', at, assets, true)).windows).toBe(79)
  })

  it('counts Windows again once winget has a copy of its own, and never counts that copy', () => {
    const r = release('v1.57.0', '2026-12-28T00:00:00Z', [
      asset('Surco-1.57.0-Setup.exe', 20),
      asset('Surco-1.57.0-Setup.exe.blockmap', 12),
      asset('Surco-1.57.0-winget.exe', 90),
    ])
    expect(releaseTotals(r).windows).toBe(8)
  })

  it('leaves Linux out, where automatic fetches outnumber people and cannot be told apart', () => {
    const r = release('v1.0.0', '2026-10-01T00:00:00Z', [asset('Surco-1.0.0-x86_64.AppImage', 5)])
    expect(releaseTotals(r)).toEqual({ mac: 0, windows: 0 })
  })

  it('leaves out the update feeds and archives the app polls on every launch', () => {
    const r = release('v1.0.0', '2026-10-01T00:00:00Z', [
      asset('latest-mac.yml', 500),
      asset('latest.yml', 300),
      asset('Surco-1.0.0-arm64.zip', 40),
    ])
    expect(releaseTotals(r)).toEqual({ mac: 0, windows: 0 })
  })
})

describe('mostUpdated', () => {
  const now = '2026-11-01T00:00:00Z'

  // A computer that skips a version still runs Surco, so the version most of them moved to is
  // the closest there is to how many use it, and it can only fall short.
  it('takes the version of the last month that most Macs and PCs updated to, without bots or betas', () => {
    const releases = [
      release('v0.9.0', '2026-09-01T00:00:00Z', [asset('a.zip', 900)]),
      release('v1.0.0', '2026-10-05T00:00:00Z', [
        asset('a-arm64.zip', 9),
        asset('a-x64.zip', 3),
        asset('a.dmg.blockmap', 1),
        asset('a.exe.blockmap', 6),
      ]),
      release('v1.1.0', '2026-10-07T00:00:00Z', [asset('a.zip', 4), asset('a.exe.blockmap', 7)]),
      release('v1.2.0-beta.0', '2026-10-13T00:00:00Z', [asset('a.zip', 50)], true),
    ]
    expect(mostUpdated(releases, now)).toBe(13)
  })

  it('is zero when nothing was released in the last month', () => {
    expect(mostUpdated([release('v0.9.0', '2026-09-01T00:00:00Z', [])], now)).toBe(0)
  })
})

// The headline adds the updates to the new installs, so a fetch no person made would inflate
// the one figure everybody reads.
describe('updates', () => {
  const now = '2026-10-04T00:00:00Z'
  const at = (zip: number, blockmap = 0) =>
    release('v1.0.0', '2026-10-01T00:00:00Z', [
      asset('Surco-1.0.0-arm64.dmg.blockmap', 1),
      asset('Surco-1.0.0-arm64.zip', zip),
      asset('Surco-1.0.0-Setup.exe.blockmap', blockmap),
    ])

  // Two crawlers fetch each .zip and only one of them the .dmg.blockmap: the Intel one of
  // release after release stands at exactly 2, with a single fetch of its .dmg.blockmap.
  it('takes both crawlers off every Mac archive and one off the Windows blockmap', () => {
    expect(recordSnapshot(null, [at(10, 5)], now).updates).toBe(8 + 4)
    expect(recordSnapshot(null, [at(2, 1)], now).updates).toBe(0)
  })

  // A computer's first update also fetches the blockmap of the version it leaves. That one takes
  // the place of the install it came from, so the sum holds, but past the installer's own count
  // it would be a download that never happened.
  it('never adds more Windows downloads than times the installer was fetched', () => {
    const r = release('v1.0.0', '2026-10-01T00:00:00Z', [
      asset('Surco-1.0.0-Setup.exe', 3),
      asset('Surco-1.0.0-Setup.exe.blockmap', 4),
    ])
    expect(downloadsOf(recordSnapshot(null, [r], now))).toBe(3)
  })

  it('starts from every release the first time, on a history that never stored them', () => {
    const previous = { days: [{ date: '2026-10-03', mac: 9, windows: 1 }], seen: {} }
    expect(recordSnapshot(previous, [at(10)], now).updates).toBe(8)
  })

  it('adds what each release gained and nothing when it runs again', () => {
    const first = recordSnapshot(null, [at(10)], now)
    const next = recordSnapshot(first, [at(14)], now)
    expect(next.updates).toBe(12)
    expect(recordSnapshot(next, [at(14)], now).updates).toBe(12)
  })

  it('never falls when GitHub leaves a release out, nor counts it twice when it is back', () => {
    const first = recordSnapshot(null, [at(10)], now)
    const gap = recordSnapshot(first, [], now)
    expect(gap.updates).toBe(8)
    expect(recordSnapshot(gap, [at(10)], now).updates).toBe(8)
  })

  it('ignores a crawl of a release replaced weeks ago, which no computer updates to any more', () => {
    const current = release('v1.1.0', '2026-10-05T00:00:00Z', [])
    const first = recordSnapshot(null, [at(10), current], '2026-11-20')
    expect(recordSnapshot(first, [at(90), current], '2026-11-21').updates).toBe(8)
  })

  it('adds up with the new installs to the downloads', () => {
    const days = [{ date: '2026-10-04', mac: 10, windows: 2 }]
    expect(downloadsOf({ days, updates: 30 })).toBe(42)
  })
})

describe('recordSnapshot', () => {
  const releases = [
    release('v1.0.0', '2026-10-01T00:00:00Z', [asset('Surco-1.0.0.dmg', 4)]),
    release('v1.1.0', '2026-10-03T00:00:00Z', [
      asset('Surco-1.1.0.dmg', 6),
      asset('Surco-1.1.0-Setup.exe', 2),
    ]),
  ]

  // GitHub keeps only today's totals. The web always serves the newest installer, so a
  // release's downloads fell between its publication and the next one: spreading them over
  // that window rebuilds a curve for the days before the first snapshot.
  it('rebuilds the days before the first snapshot from each release window', () => {
    const { days } = recordSnapshot(null, releases, '2026-10-04')
    expect(days).toEqual([
      { date: '2026-10-01', mac: 2, windows: 0, estimated: true },
      { date: '2026-10-02', mac: 4, windows: 0, estimated: true },
      { date: '2026-10-03', mac: 7, windows: 1, estimated: true },
      { date: '2026-10-04', mac: 10, windows: 2 },
    ])
  })

  it('ends on the measured totals of today, which are not an estimate', () => {
    const { days } = recordSnapshot(null, releases, '2026-10-04')
    expect(days.at(-1)).toEqual({ date: '2026-10-04', mac: 10, windows: 2 })
  })

  // Once snapshots exist they are the history: rebuilding again would rewrite measured
  // days with an estimate made from later counts.
  it('appends to an existing history instead of rebuilding it', () => {
    const previous = {
      days: [{ date: '2026-10-03', mac: 9, windows: 1 }],
      seen: { 'v1.0.0': { mac: 4, windows: 0 }, 'v1.1.0': { mac: 5, windows: 1 } },
    }
    expect(recordSnapshot(previous, releases, '2026-10-04').days).toEqual([
      { date: '2026-10-03', mac: 9, windows: 1 },
      { date: '2026-10-04', mac: 10, windows: 2 },
    ])
  })

  it('replaces the entry of a day that runs twice', () => {
    const previous = {
      days: [
        { date: '2026-10-03', mac: 9, windows: 1 },
        { date: '2026-10-04', mac: 9, windows: 1 },
      ],
      seen: { 'v1.0.0': { mac: 4, windows: 0 }, 'v1.1.0': { mac: 5, windows: 1 } },
    }
    expect(recordSnapshot(previous, releases, '2026-10-04').days).toHaveLength(2)
    expect(recordSnapshot(previous, releases, '2026-10-04').days.at(-1)?.mac).toBe(10)
  })

  // On 5 and 22 December 2026 crawlers fetched the installers of every old release, blockmaps
  // left alone, and the total jumped by 510 in two days. The web only ever serves the newest
  // build, so nobody new arrives through a release that was replaced weeks ago.
  it('ignores downloads of releases replaced weeks ago, which only crawlers fetch', () => {
    const old = (count: number) =>
      release('v1.0.0', '2026-10-01T00:00:00Z', [asset('Surco-1.0.0-arm64.dmg', count)])
    const current = (count: number) =>
      release('v1.1.0', '2026-11-01T00:00:00Z', [asset('Surco-1.1.0-arm64.dmg', count)])
    const first = recordSnapshot(null, [old(10), current(5)], '2026-11-20')
    const next = recordSnapshot(first, [old(200), current(8)], '2026-11-21')
    expect(next.days.at(-1)).toEqual({ date: '2026-11-21', mac: 18, windows: 0 })
  })

  it('keeps counting the newest stable release however old it gets, since the web still serves it', () => {
    const current = (count: number) => [
      release('v1.1.0', '2026-10-01T00:00:00Z', [asset('Surco-1.1.0-arm64.dmg', count)]),
    ]
    const first = recordSnapshot(null, current(5), '2026-12-01')
    expect(recordSnapshot(first, current(9), '2026-12-02').days.at(-1)?.mac).toBe(9)
  })

  it('gives a long-lived release its two weeks from the day it is replaced, not from its own', () => {
    const old = (count: number) =>
      release('v1.0.0', '2026-10-01T00:00:00Z', [asset('Surco-1.0.0-arm64.dmg', count)])
    const next = release('v1.1.0', '2026-11-01T00:00:00Z', [])
    const first = recordSnapshot(null, [old(10)], '2026-10-31')
    expect(recordSnapshot(first, [old(13), next], '2026-11-02').days.at(-1)?.mac).toBe(13)
  })

  it('does not count a release twice when GitHub leaves it out of one listing', () => {
    const first = recordSnapshot(null, releases, '2026-10-04')
    const gap = recordSnapshot(first, [], '2026-10-05')
    expect(recordSnapshot(gap, releases, '2026-10-06').days.at(-1)).toEqual({
      date: '2026-10-06',
      mac: 10,
      windows: 2,
    })
  })

  it('adds no crawl of an old release that becomes the newest again when a bad one is pulled', () => {
    const old = (count: number) =>
      release('v1.0.0', '2026-10-01T00:00:00Z', [asset('Surco-1.0.0-arm64.dmg', count)])
    const pulled = release('v1.1.0', '2026-11-01T00:00:00Z', [])
    const first = recordSnapshot(null, [old(10), pulled], '2026-11-20')
    const crawled = recordSnapshot(first, [old(200), pulled], '2026-11-21')
    expect(recordSnapshot(crawled, [old(201)], '2026-11-22').days.at(-1)?.mac).toBe(11)
  })

  it('never lets the total fall when bots raise a blockmap, nor counts the rebound twice', () => {
    const at = (dmg: number, blockmap: number) => [
      release('v1.0.0', '2026-10-01T00:00:00Z', [
        asset('Surco-1.0.0-arm64.dmg', dmg),
        asset('Surco-1.0.0-arm64.dmg.blockmap', blockmap),
      ]),
    ]
    const first = recordSnapshot(null, at(10, 0), '2026-10-04')
    const dipped = recordSnapshot(first, at(10, 3), '2026-10-05')
    expect(dipped.days.at(-1)?.mac).toBe(10)
    expect(recordSnapshot(dipped, at(14, 3), '2026-10-06').days.at(-1)?.mac).toBe(11)
  })

  it('counts a release in full the first time it appears', () => {
    const first = recordSnapshot(null, releases, '2026-10-04')
    const added = release('v1.2.0', '2026-10-05T00:00:00Z', [asset('Surco-1.2.0-arm64.dmg', 7)])
    expect(recordSnapshot(first, [...releases, added], '2026-10-05').days.at(-1)?.mac).toBe(17)
  })

  it('adds nothing when it runs again over the same counters', () => {
    const first = recordSnapshot(null, releases, '2026-10-04')
    expect(recordSnapshot(first, releases, '2026-10-04')).toEqual(first)
  })

  it('starts from the stored total when the history has no counters to compare with', () => {
    const previous = {
      days: [{ date: '2026-10-03', mac: 9, windows: 1 }],
    }
    const { days, seen } = recordSnapshot(previous, releases, '2026-10-04')
    expect(days.at(-1)).toEqual({ date: '2026-10-04', mac: 9, windows: 1 })
    expect(seen?.['v1.1.0']).toEqual({ mac: 6, windows: 2 })
  })

  it('skips drafts, which have no publication date and nobody can download', () => {
    const withDraft = [
      ...releases,
      { tag_name: 'v9.0.0', published_at: null, assets: [asset('x.dmg', 3)] },
    ]
    expect(recordSnapshot(null, withDraft, '2026-10-04').days.at(-1)?.mac).toBe(10)
  })
})

// The days stored before the counters were kept per release still carry the two crawls and
// winget's downloads, and GitHub has no history to recount them from.
describe('corrected', () => {
  const stored = {
    days: [
      { date: '2026-12-04', mac: 528, windows: 286 },
      { date: '2026-12-05', mac: 528, windows: 496 },
      { date: '2026-12-13', mac: 585, windows: 526 },
      { date: '2026-12-21', mac: 644, windows: 797 },
      { date: '2026-12-22', mac: 758, windows: 1011 },
    ],
  }

  it('takes both crawls off and holds Windows where winget began', () => {
    expect(corrected(stored).days).toEqual([
      { date: '2026-12-04', mac: 528, windows: 286 },
      { date: '2026-12-05', mac: 528, windows: 284 },
      { date: '2026-12-13', mac: 585, windows: 314 },
      { date: '2026-12-21', mac: 644, windows: 314 },
      { date: '2026-12-22', mac: 653, windows: 314 },
    ])
  })

  it('leaves a history that keeps its counters alone, since it was corrected before they were stored', () => {
    const counted = { ...stored, seen: {} }
    expect(corrected(counted)).toBe(counted)
  })
})

const day = (date: string, mac: number, windows = 0): Day => ({ date, mac, windows })

describe('versions', () => {
  const day = { date: '2026-12-30', mac: 0, windows: 0 }

  // 1.10 sorts before 1.9 as text, which would hide the version that just came out.
  it('lists the newest versions first, each with its new installs and its updates', () => {
    const perVersion = {
      'v1.10.0': { installs: 14, updates: 58 },
      'v1.8.0': { installs: 2, updates: 42 },
      'v1.9.0': { installs: 5, updates: 49 },
    }
    expect(versions({ days: [day], perVersion }, 2)).toEqual([
      { version: '1.10.0', installs: 14, updates: 58 },
      { version: '1.9.0', installs: 5, updates: 49 },
    ])
  })

  it('leaves betas out, which only a handful of testers are offered', () => {
    const one = { installs: 1, updates: 0 }
    const perVersion = { 'v1.0.0': one, 'v1.1.0-beta.0': one }
    expect(versions({ days: [day], perVersion }, 8).map((v) => v.version)).toEqual(['1.0.0'])
  })

  it('is empty for a history that kept no counters per version', () => {
    expect(versions({ days: [day] }, 8)).toEqual([])
  })

  const at = (tag: string, published: string, dmg: number, zip: number) =>
    release(tag, published, [
      asset(`Surco-${tag}-arm64.dmg`, dmg),
      asset(`Surco-${tag}-arm64.dmg.blockmap`, 0),
      asset(`Surco-${tag}-arm64.zip`, zip),
    ])
  const old = (dmg: number, zip: number) => at('v1.0.0', '2026-10-01T00:00:00Z', dmg, zip)
  const latest = (dmg: number, zip: number) => at('v1.1.0', '2026-10-05T00:00:00Z', dmg, zip)

  it('starts from what the stored history already counted for each version', () => {
    const { perVersion: _, ...stored } = recordSnapshot(
      null,
      [old(5, 11), latest(3, 7)],
      '2026-10-06T00:00:00Z',
    )
    const next = recordSnapshot(stored, [old(5, 11), latest(4, 9)], '2026-10-07T00:00:00Z')
    expect(versions(next, 8)).toEqual([
      { version: '1.1.0', installs: 4, updates: 8 },
      { version: '1.0.0', installs: 5, updates: 10 },
    ])
  })

  // A crawl of old installers leaves the total alone, so the table has to leave it out too, or
  // a version nobody is offered any more would claim hundreds of new people.
  it('gives a version no more people once only crawlers fetch it, while the current one grows', () => {
    const first = recordSnapshot(null, [old(5, 11), latest(3, 7)], '2026-10-06T00:00:00Z')
    const swept = recordSnapshot(first, [old(105, 111), latest(4, 9)], '2026-11-20T00:00:00Z')
    expect(versions(swept, 8)).toEqual([
      { version: '1.1.0', installs: 4, updates: 8 },
      { version: '1.0.0', installs: 5, updates: 10 },
    ])
  })
})

describe('installsInLast', () => {
  it('counts the Mac and Windows installs of the last days asked for', () => {
    const days = [
      day('2026-10-20', 100, 50),
      day('2026-10-23', 110, 52),
      day('2026-10-27', 130, 60),
    ]
    expect(installsInLast(days, 7)).toBe(40)
    expect(installsInLast(days, 4)).toBe(28)
  })

  it('counts from the first day when the history is shorter than a week', () => {
    expect(installsInLast([day('2026-10-25', 100), day('2026-10-27', 104)], 7)).toBe(4)
  })
})

describe('weeklyInstalls', () => {
  it('turns the running totals into new installs per week and system, starting on Monday', () => {
    const days = [
      day('2026-10-05', 10, 1),
      day('2026-10-11', 14, 3),
      day('2026-10-12', 15, 3),
      day('2026-10-18', 25, 8),
    ]
    expect(weeklyInstalls(days)).toEqual([
      { week: '2026-10-05', mac: 14, windows: 3 },
      { week: '2026-10-12', mac: 11, windows: 5 },
    ])
  })

  it('carries a week with no snapshot as zero instead of dropping it', () => {
    const days = [day('2026-10-05', 10), day('2026-10-19', 12)]
    expect(weeklyInstalls(days).map((w) => w.mac)).toEqual([10, 0, 2])
  })

  it('marks the first week partial when counting began after its Monday and the last when it has not reached Sunday, so their short bars do not read as a drop', () => {
    const weeks = weeklyInstalls([
      day('2026-10-07', 10),
      day('2026-10-12', 12),
      day('2026-10-21', 15),
    ])
    expect(weeks.map((w) => w.partial)).toEqual([true, undefined, true])
  })

  it('leaves whole weeks unmarked when the data runs Monday to Sunday', () => {
    const weeks = weeklyInstalls([day('2026-10-05', 10), day('2026-10-18', 20)])
    expect(weeks.some((w) => w.partial)).toBe(false)
  })
})
