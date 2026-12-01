import { useEffect, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import { PAGES } from '../lib/nav'
import type { Stats } from '../lib/stats'
import { fetchStats, hasFigures, useFormat } from './Stats'

export function HeroStatsView({ stats }: { stats: Stats }) {
  const { t, i18n } = useTranslation()
  const format = useFormat()
  const latest = stats.days[stats.days.length - 1]
  const total = latest.mac + latest.windows

  return (
    <p
      data-testid="hero-stats-pill"
      className="inline-flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 rounded-full border border-line px-3.5 py-1.5 text-[0.8125rem] text-faint"
    >
      <span>
        <Trans
          i18nKey="home.heroStatsTotal"
          count={total}
          values={{ total: format.number(total) }}
          components={{
            n: <b data-testid="hero-stats-total" className="font-semibold text-fg tabular-nums" />,
          }}
        />
      </span>
      <a
        href={PAGES.stats[i18n.language as Language]}
        data-testid="hero-stats-link"
        className="inline-block py-1.5 -my-1.5 font-medium text-fg underline-offset-4 hover:underline"
      >
        {t('nav.estadisticas')} →
      </a>
    </p>
  )
}

export default function HeroStats() {
  const [stats, setStats] = useState<Stats | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchStats()
      .then((data) => {
        if (!cancelled && hasFigures(data)) setStats(data)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div
      data-testid="hero-stats"
      className="mt-5 flex min-h-14 items-center justify-center min-[27.5rem]:min-h-8"
    >
      {stats && <HeroStatsView stats={stats} />}
    </div>
  )
}
