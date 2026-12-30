import { type PointerEvent, type ReactNode, useEffect, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { fetchAllReleases } from '../lib/downloads'
import {
  corrected,
  downloadsOf,
  installsInLast,
  installsOf,
  recordSnapshot,
  type Stats,
  type StatsRelease,
  type Version,
  versions,
  type Week,
  weeklyInstalls,
} from '../lib/stats'
import Footer from './Footer'
import Header from './Header'
import Reveal from './Reveal'

// Written by .github/workflows/stats.yml on its own branch, so the page reads the history
// without a redeploy. GitHub runs that hourly schedule only every 4 to 11 hours.
const STATS_URL = 'https://raw.githubusercontent.com/surco-app/surco-releases/stats/stats.json'
const RELEASES_REPO = 'surco-app/surco-releases'

export const fetchStats = () =>
  fetch(STATS_URL).then((res) => {
    if (!res.ok) throw new Error(`GitHub returned ${res.status}`)
    return (res.json() as Promise<Stats>).then(corrected)
  })

// The stored file lags by however long GitHub delays the workflow, so the stats page counts
// today itself, the way the workflow would. A refused live count, such as GitHub's limit of
// 60 requests an hour per visitor, leaves the stored figures.
export async function fetchLiveStats(now = new Date().toISOString()): Promise<Stats> {
  const stored = await fetchStats()
  try {
    const releases = (await fetchAllReleases(RELEASES_REPO)) as StatsRelease[]
    return recordSnapshot(stored, releases, now)
  } catch {
    return stored
  }
}

// Without the updates the total would pass the new installs off as every download.
export const hasFigures = (stats: Stats) => stats.days.length > 0 && stats.updates !== undefined

export function useFormat() {
  const { i18n } = useTranslation()
  const lang = i18n.language
  const number = new Intl.NumberFormat(lang, {
    useGrouping: 'always',
  } as unknown as Intl.NumberFormatOptions)
  return {
    number: (n: number) => number.format(n),
    month: (date: string) =>
      new Date(date).toLocaleDateString(lang, { month: 'short', timeZone: 'UTC' }),
    day: (date: string) =>
      new Date(date).toLocaleDateString(lang, { day: 'numeric', month: 'long', timeZone: 'UTC' }),
  }
}

// Heights are plain percentages, so the chart fills any width without measuring itself.
function WeeklyBars({ weeks, summary }: { weeks: Week[]; summary: ReactNode }) {
  const { t } = useTranslation()
  const format = useFormat()
  const [picked, setPicked] = useState<number | null>(null)
  const max = Math.max(...weeks.map((w) => w.mac + w.windows), 1)
  const month = (w: Week) => w.week.slice(0, 7)
  // A month that starts on the last bar has no room for its name.
  const labelled = (i: number) =>
    i === 0 || (month(weeks[i]) !== month(weeks[i - 1]) && i < weeks.length - 1)

  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect()
    const i = Math.floor(((e.clientX - left) / width) * weeks.length)
    setPicked(Math.max(0, Math.min(weeks.length - 1, i)))
  }

  const readout = (w: Week) => {
    const total = format.number(w.mac + w.windows)
    return w.partial
      ? `${total} · ${t('stats.partialWeekNote')}`
      : t('stats.weekOf', { total, date: format.day(w.week) })
  }

  const tone = (w: Week, i: number) => {
    if (picked === i) return ''
    if (picked !== null) return 'opacity-35'
    return w.partial ? 'opacity-40' : ''
  }

  return (
    <>
      <div className="text-[0.9375rem] text-muted">
        <h2>{t('stats.weeklyHeading')}</h2>
      </div>
      {/* The picked week takes the summary's line, so pointing at a bar moves nothing. */}
      <p className="mt-1 min-h-6 text-[0.9375rem] text-muted tabular-nums">
        {picked === null && summary}
        <span data-testid="stats-week-readout" className="text-fg">
          {picked !== null && readout(weeks[picked])}
        </span>
      </p>
      <div
        data-testid="stats-weekly-chart"
        role="img"
        aria-label={t('stats.weeklyHeading')}
        className="mt-4 mb-6 flex h-48 touch-pan-y"
        onPointerMove={pick}
        onPointerDown={pick}
        // A finger leaves the moment it lifts, which would wipe the figure it asked for.
        onPointerLeave={(e) => e.pointerType === 'mouse' && setPicked(null)}
      >
        {weeks.map((w, i) => (
          <div key={w.week} className="relative flex min-w-0 flex-1 items-end justify-center">
            <span
              data-testid="stats-bar"
              data-partial={w.partial ? 'true' : undefined}
              className={`min-h-0.5 w-[72%] rounded-xs bg-blue ${tone(w, i)}`}
              style={{ height: `${((w.mac + w.windows) / max) * 100}%` }}
            />
            {labelled(i) && (
              <span className="absolute top-full left-[14%] mt-1.5 text-[0.8125rem] text-faint">
                {format.month(w.week)}
              </span>
            )}
          </div>
        ))}
      </div>
    </>
  )
}

function VersionTable({ rows }: { rows: Version[] }) {
  const { t } = useTranslation()
  const format = useFormat()
  return (
    <section className="mt-14" data-testid="stats-versions">
      <div className="text-[0.9375rem] text-muted">
        <h2>{t('stats.versionsHeading')}</h2>
      </div>
      <table className="mt-4 w-full text-[0.9375rem] tabular-nums">
        <thead>
          <tr className="align-bottom text-[0.8125rem] text-faint">
            <th scope="col" className="pb-2 text-left font-normal">
              {t('stats.versionsVersion')}
            </th>
            <th scope="col" className="pb-2 pl-4 text-right font-normal">
              {t('stats.versionsInstalls')}
            </th>
            <th scope="col" className="pb-2 pl-4 text-right font-normal">
              {t('stats.versionsUpdates')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => (
            <tr key={v.version} className="border-t border-line">
              <th scope="row" className="py-2.5 text-left font-normal text-muted">
                {v.version}
              </th>
              <td
                data-testid={`stats-version-installs-${v.version}`}
                className="py-2.5 pl-4 text-right font-semibold"
              >
                {format.number(v.installs)}
              </td>
              <td
                data-testid={`stats-version-updates-${v.version}`}
                className="py-2.5 pl-4 text-right"
              >
                {format.number(v.updates)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

const VERSIONS_SHOWN = 8

export function StatsView({ stats }: { stats: Stats }) {
  const { t } = useTranslation()
  const format = useFormat()
  const days = stats.days
  const latest = days[days.length - 1]
  const latestVersions = versions(stats, VERSIONS_SHOWN)
  const measuredSince = days.find((d) => !d.estimated)?.date ?? latest.date

  return (
    <>
      <section data-testid="stats-totals">
        <Reveal eager>
          <p className="mt-2 text-[clamp(4.5rem,17vw,8rem)] leading-none font-semibold tracking-[-0.045em] tabular-nums">
            <span data-testid="stats-total">{format.number(downloadsOf(stats))}</span>
          </p>
          <p className="mt-5 text-muted tabular-nums">
            <b data-testid="stats-installs" className="font-semibold text-fg">
              {format.number(installsOf(stats))}
            </b>{' '}
            {t('stats.installs')}
            <span aria-hidden="true"> · </span>
            <b data-testid="stats-updates" className="font-semibold text-fg">
              {format.number(stats.updates ?? 0)}
            </b>{' '}
            {t('stats.updates')}
          </p>
        </Reveal>
      </section>

      <section className="mt-14 sm:mt-18" data-testid="stats-weekly">
        <WeeklyBars
          weeks={weeklyInstalls(days)}
          summary={
            <>
              <b data-testid="stats-month" className="font-semibold text-fg">
                +{format.number(installsInLast(days, 30))}
              </b>{' '}
              {t('stats.lastMonth')}
              <span aria-hidden="true"> · </span>
              <span data-testid="stats-mac">{format.number(latest.mac)}</span> {t('stats.mac')}
              <span aria-hidden="true"> · </span>
              <span data-testid="stats-windows">{format.number(latest.windows)}</span>{' '}
              {t('stats.windows')}
            </>
          }
        />
      </section>

      {Boolean(stats.updated) && (
        <p className="mt-14 text-muted">
          <Trans
            i18nKey="stats.updated"
            count={stats.updated}
            values={{ total: format.number(stats.updated ?? 0) }}
            components={{
              n: (
                <span
                  data-testid="stats-updated"
                  className="text-4xl font-semibold tracking-tight text-fg tabular-nums"
                />
              ),
            }}
          />
        </p>
      )}

      {latestVersions.length > 0 && <VersionTable rows={latestVersions} />}

      <details className="group mt-14 mb-20 border-y border-line" data-testid="stats-how">
        <summary className="relative cursor-pointer list-none py-3.5 pr-8 font-medium [&::-webkit-details-marker]:hidden">
          {t('stats.howHeading')}
          <span
            aria-hidden="true"
            className="absolute top-3.5 right-1 font-mono text-lg text-faint transition-transform group-open:rotate-45"
          >
            +
          </span>
        </summary>
        <div className="max-w-xl space-y-3 pb-5 text-[0.9375rem] leading-relaxed text-pretty text-muted">
          {(t('stats.howItems', { returnObjects: true }) as string[]).map((item) => (
            <p key={item}>{item}</p>
          ))}
          <p data-testid="stats-measured-since">
            {t('stats.measuredSince', { date: format.day(measuredSince) })}
          </p>
        </div>
      </details>
    </>
  )
}

const Bone = ({ className }: { className: string }) => (
  <span className={`skeleton block rounded-md bg-line/60 ${className}`} />
)

// Mirrors the figure, its line and the chart of StatsView, line box for line box, so they land
// where the bones were instead of pushing the page down when they arrive.
export function StatsSkeleton() {
  const { t } = useTranslation()
  return (
    <div data-testid="stats-loading" role="status" aria-label={t('stats.loading')}>
      <Bone className="mt-2 h-[clamp(4.5rem,17vw,8rem)] w-56 sm:w-72" />
      <Bone className="mt-5 h-6 w-72 max-w-full" />
      <Bone className="mt-14 h-6 w-56 sm:mt-18" />
      <Bone className="mt-1 h-6 w-64 max-w-full" />
      <Bone className="mt-4 mb-20 h-48 w-full" />
    </div>
  )
}

export default function StatsPage() {
  const { t } = useTranslation()
  const [stats, setStats] = useState<Stats | null | 'error'>(null)

  useEffect(() => {
    let cancelled = false
    fetchLiveStats()
      .then((data) => {
        if (!cancelled) setStats(hasFigures(data) ? data : 'error')
      })
      .catch(() => {
        if (!cancelled) setStats('error')
      })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="min-h-screen bg-bg text-fg antialiased">
      <Header page="stats" />

      <main id="main" className="relative mx-auto max-w-3xl px-6 sm:px-10">
        <section className="pt-12 sm:pt-16">
          <Reveal eager>
            <h1 data-testid="stats-title" className="font-semibold text-muted">
              {t('stats.title')}
            </h1>
          </Reveal>
        </section>

        {stats === null && <StatsSkeleton />}
        {stats === 'error' && (
          <p data-testid="stats-error" className="py-16 text-muted">
            {t('stats.error')}
          </p>
        )}
        {stats !== null && stats !== 'error' && <StatsView stats={stats} />}
      </main>

      <Footer />
    </div>
  )
}
