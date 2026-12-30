// The numbers behind the stats page. GitHub's download counters are the only data there
// is (the app has no telemetry), and they need two corrections to mean anything. Crawlers
// fetch every file of every release about once, so each count carries a bot floor. And on
// Windows the installer is also the update, so its installs are the fetches that came
// without the .exe.blockmap every update downloads. Linux is left out: its installer has
// no such twin and automatic fetches outnumber people there. Crawlers also sweep the old
// installers in bulk, so only the releases a person could still be offered add to the total.
//
// Imported by scripts/stats-snapshot.ts as plain TypeScript run by Node, so this file
// keeps to erasable syntax and imports nothing.

export interface StatsAsset {
  name: string
  download_count: number
}

export interface StatsRelease {
  tag_name: string
  published_at: string | null
  prerelease?: boolean
  assets?: StatsAsset[]
}

export interface Totals {
  mac: number
  windows: number
}

export interface Day extends Totals {
  date: string
  estimated?: true
}

export interface Week extends Totals {
  week: string
  partial?: true
}

export interface VersionCount {
  installs: number
  updates: number
}

export interface Version extends VersionCount {
  version: string
}

export interface Stats {
  days: Day[]
  // The highest totals each release has reached, which the next snapshot counts from.
  seen?: Record<string, Totals>
  // Updates downloaded since the first release, and the most each release has reached, which
  // the next snapshot counts from. Absent in a history stored before the page added them up.
  updates?: number
  seenUpdates?: Record<string, number>
  // What each release added to the totals. Unlike `seen` it stops when the release is replaced,
  // so a crawl of old installers never reads as new people on an old version.
  perVersion?: Record<string, VersionCount>
  // Computers that moved to the most updated version of the last month. A figure stored
  // before the page showed it is absent.
  updated?: number
}

const DAY_MS = 86_400_000

const net = (count: number, bots: number) => Math.max(0, count - bots)

// No person or updater ever asks for a .dmg.blockmap, so its count is the release's bots.
function botsOf(assets: StatsAsset[]): number {
  const blockmaps = assets.filter((a) => a.name.endsWith('.dmg.blockmap'))
  if (blockmaps.length === 0) return 0
  return blockmaps.reduce((sum, a) => sum + a.download_count, 0) / blockmaps.length
}

// v1.51.2 was the first release on winget, which fetched the same Setup.exe as the web. Its
// fetches carry no blockmap, so they pass for installs. Releases with a copy of their own for
// winget are countable again, and betas never went to winget.
const WINGET_SINCE = '2026-12-12T11:30:00Z'
const isWingetCopy = (a: StatsAsset) => a.name.endsWith('-winget.exe')

function sharedWithWinget(release: StatsRelease): boolean {
  if (release.prerelease || !release.published_at) return false
  return release.published_at >= WINGET_SINCE && !release.assets?.some(isWingetCopy)
}

export function releaseTotals(release: StatsRelease): Totals {
  const assets = (release.assets ?? []).filter((a) => !isWingetCopy(a))
  const bots = botsOf(assets)
  const count = (name: string) => assets.find((a) => a.name === name)?.download_count
  const sum = (suffix: string, botsFor: (a: StatsAsset) => number) =>
    assets
      .filter((a) => a.name.endsWith(suffix))
      .reduce((total, a) => total + net(a.download_count, botsFor(a)), 0)
  return {
    mac: sum('.dmg', (a) => count(`${a.name}.blockmap`) ?? bots),
    windows: sharedWithWinget(release)
      ? 0
      : sum('.exe', (a) => count(`${a.name}.blockmap`) ?? bots),
  }
}

const published = (releases: StatsRelease[]) =>
  releases
    .filter((r): r is StatsRelease & { published_at: string } => r.published_at !== null)
    .sort((a, b) => a.published_at.localeCompare(b.published_at))

// A second crawler fetches every .zip and leaves the .dmg.blockmap alone, so an archive nobody
// updated through stands one above the release's bots: the Intel one, release after release.
const ZIP_ONLY_BOTS = 1

function updatesOf(release: StatsRelease): Totals {
  const assets = release.assets ?? []
  const bots = botsOf(assets)
  // A computer's first update on Windows also fetches the blockmap of the version it leaves,
  // so a blockmap can pass its installer, which every update fetches once.
  const fetches = (a: StatsAsset) => {
    const installer = assets.find((other) => `${other.name}.blockmap` === a.name)
    return Math.min(a.download_count, installer?.download_count ?? a.download_count)
  }
  const sum = (suffix: string, floor: number) =>
    Math.round(
      assets
        .filter((a) => a.name.endsWith(suffix))
        .reduce((total, a) => total + net(fetches(a), floor), 0),
    )
  return { mac: sum('.zip', bots + ZIP_ONLY_BOTS), windows: sum('.exe.blockmap', bots) }
}

const stable = (releases: StatsRelease[]) => published(releases).filter((r) => !r.prerelease)

const MONTH_MS = 30 * DAY_MS

export function mostUpdated(releases: StatsRelease[], now: string): number {
  return stable(releases)
    .filter((r) => Date.parse(now) - Date.parse(r.published_at) < MONTH_MS)
    .map(updatesOf)
    .reduce((most, t) => Math.max(most, t.mac + t.windows), 0)
}

const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

const mondayOf = (date: string) => {
  const ms = Date.parse(date)
  return dateOf(ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY_MS)
}

const rounded = (date: string, t: Totals): Day => ({
  date,
  mac: Math.round(t.mac),
  windows: Math.round(t.windows),
})

// The web always serves the newest installer, so a release's downloads fell between its
// publication and the next one. Spreading them evenly over that window gives each day its
// share; the newest release's window runs to the end of today.
function rebuild(releases: StatsRelease[], today: string): Day[] {
  const list = published(releases)
  if (list.length === 0) return []
  const end = Date.parse(today) + DAY_MS
  const perDay = new Map<string, Totals>()
  list.forEach((release, i) => {
    const totals = releaseTotals(release)
    const from = Date.parse(release.published_at)
    const to = i + 1 < list.length ? Date.parse(list[i + 1].published_at) : end
    const span = Math.max(to - from, 1)
    for (let t = from; t < to; ) {
      const next = Math.min(to, Math.floor(t / DAY_MS) * DAY_MS + DAY_MS)
      const share = (next - t) / span
      const date = dateOf(t)
      const day = perDay.get(date) ?? { mac: 0, windows: 0 }
      day.mac += totals.mac * share
      day.windows += totals.windows * share
      perDay.set(date, day)
      t = next
    }
  })
  const running = { mac: 0, windows: 0 }
  return [...perDay.entries()]
    .filter(([date]) => date < today)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, day]) => {
      running.mac += day.mac
      running.windows += day.windows
      return { ...rounded(date, running), estimated: true as const }
    })
}

// Two crawls fetched the installers of every old release and left the blockmaps alone: 212
// Windows ones on 5 December 2026 and about 105 Mac ones on the 22nd, among 298. Windows also
// stops at the 13th, the night winget began. Only the stored days need this: from the first
// snapshot that keeps `seen`, neither gets in.
export function corrected(stats: Stats): Stats {
  if (stats.seen) return stats
  const lastBeforeWinget = stats.days.filter((d) => d.date <= '2026-12-13').at(-1)
  return {
    ...stats,
    days: stats.days.map((d) => {
      if (d.date < '2026-12-05') return d
      const windows = d.date <= '2026-12-13' ? d.windows : (lastBeforeWinget?.windows ?? 0)
      return {
        ...d,
        mac: d.date < '2026-12-22' ? d.mac : d.mac - 105,
        windows: windows - 212,
      }
    }),
  }
}

const CURRENT_MS = 14 * DAY_MS

// The web serves the newest build, so a release stops bringing people soon after the next
// stable one. Two weeks leave room for whoever installs from a page opened or a file sent
// before.
function currentReleases(releases: StatsRelease[], now: string): Set<string> {
  const list = stable(releases)
  return new Set(
    published(releases)
      .filter((r) => {
        const next = list.find((other) => other.published_at > r.published_at)
        return !next || Date.parse(now) - Date.parse(next.published_at) < CURRENT_MS
      })
      .map((r) => r.tag_name),
  )
}

// GitHub keeps only today's totals, so the history is whatever earlier runs stored. The
// first run has none and rebuilds it. After that each run adds what the current releases
// gained since the last one, and a stored day is never rewritten by a later count.
export function recordSnapshot(
  previous: Stats | null,
  releases: StatsRelease[],
  now: string,
): Stats {
  const today = now.slice(0, 10)
  const current = currentReleases(releases, now)
  // Every release is kept, old ones too, so one that goes missing from a listing or becomes
  // the newest again is never counted from zero. Holding the highest total stops a blockmap
  // fetched on its own from taking installs away and giving them back as new.
  const seen = { ...previous?.seen }
  const seenUpdates = { ...previous?.seenUpdates }
  // A history stored before this was kept starts from all it had seen of each release.
  const perVersion: Record<string, VersionCount> = previous?.perVersion
    ? { ...previous.perVersion }
    : Object.fromEntries(
        Object.entries(seen).map(([tag, { mac, windows }]) => [
          tag,
          { installs: mac + windows, updates: seenUpdates[tag] ?? 0 },
        ]),
      )
  const gained = { mac: 0, windows: 0 }
  let gainedUpdates = 0
  for (const release of published(releases)) {
    const before = seen[release.tag_name] ?? { mac: 0, windows: 0 }
    const totals = releaseTotals(release)
    const after = {
      mac: Math.max(before.mac, Math.round(totals.mac)),
      windows: Math.max(before.windows, Math.round(totals.windows)),
    }
    seen[release.tag_name] = after
    const updatesBefore = seenUpdates[release.tag_name] ?? 0
    const { mac, windows } = updatesOf(release)
    seenUpdates[release.tag_name] = Math.max(updatesBefore, mac + windows)
    // With no history at all, every release starts from what GitHub says today.
    if (previous?.seen && !current.has(release.tag_name)) continue
    const installs = after.mac - before.mac + after.windows - before.windows
    const counted = perVersion[release.tag_name] ?? { installs: 0, updates: 0 }
    perVersion[release.tag_name] = {
      installs: counted.installs + installs,
      updates: counted.updates + seenUpdates[release.tag_name] - updatesBefore,
    }
    if (!current.has(release.tag_name)) continue
    gained.mac += after.mac - before.mac
    gained.windows += after.windows - before.windows
    gainedUpdates += seenUpdates[release.tag_name] - updatesBefore
  }
  const last = previous?.days.at(-1)
  let days: Day[]
  if (previous && last) {
    const counted = previous.seen !== undefined
    days = [
      ...previous.days.filter((d) => d.date < today),
      {
        date: today,
        mac: last.mac + (counted ? gained.mac : 0),
        windows: last.windows + (counted ? gained.windows : 0),
      },
    ]
  } else {
    const total = published(releases)
      .map(releaseTotals)
      .reduce((sum, t) => ({ mac: sum.mac + t.mac, windows: sum.windows + t.windows }), {
        mac: 0,
        windows: 0,
      })
    days = [...rebuild(releases, today), rounded(today, total)]
  }
  const updates =
    previous?.updates === undefined
      ? Object.values(seenUpdates).reduce((sum, count) => sum + count, 0)
      : previous.updates + gainedUpdates
  return { days, seen, updates, seenUpdates, perVersion, updated: mostUpdated(releases, now) }
}

export function installsOf(stats: Stats): number {
  const last = stats.days.at(-1)
  return last ? last.mac + last.windows : 0
}

export const downloadsOf = (stats: Stats) => installsOf(stats) + (stats.updates ?? 0)

// Betas carry a hyphen in their tag and go to a handful of testers.
export function versions(stats: Stats, limit: number): Version[] {
  return Object.entries(stats.perVersion ?? {})
    .filter(([tag]) => !tag.includes('-'))
    .sort(([a], [b]) => b.localeCompare(a, 'en', { numeric: true }))
    .slice(0, limit)
    .map(([tag, count]) => ({ version: tag.replace(/^v/, ''), ...count }))
}

export function installsInLast(days: Day[], count: number): number {
  const last = days.at(-1)
  if (!last) return 0
  const cutoff = dateOf(Date.parse(last.date) - count * DAY_MS)
  const start = days.filter((d) => d.date <= cutoff).at(-1) ?? days[0]
  return last.mac + last.windows - start.mac - start.windows
}

export function weeklyInstalls(days: Day[]): Week[] {
  if (days.length === 0) return []
  const endOfWeek = new Map<string, Day>()
  for (const d of days) endOfWeek.set(mondayOf(d.date), d)
  const weeks: Week[] = []
  let before: Totals = { mac: 0, windows: 0 }
  const last = Date.parse(mondayOf(days[days.length - 1].date))
  for (let ms = Date.parse(mondayOf(days[0].date)); ms <= last; ms += 7 * DAY_MS) {
    const week = dateOf(ms)
    const total = endOfWeek.get(week) ?? before
    weeks.push({ week, mac: total.mac - before.mac, windows: total.windows - before.windows })
    before = total
  }
  const firstDay = days[0].date
  const lastDay = days[days.length - 1].date
  if (firstDay !== weeks[0].week) weeks[0].partial = true
  if (lastDay !== dateOf(last + 6 * DAY_MS)) weeks[weeks.length - 1].partial = true
  return weeks
}
