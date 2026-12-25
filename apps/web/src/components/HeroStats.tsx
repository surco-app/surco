import { useEffect, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import { PAGES } from '../lib/nav'
import type { Stats } from '../lib/stats'
import { fetchStats, hasFigures, useFormat } from './Stats'

export function HeroStatsView({ stats }: { stats: Stats }) {
  const { i18n } = useTranslation()
  const format = useFormat()
  const latest = stats.days[stats.days.length - 1]
  const total = latest.mac + latest.windows

  return (
    // The ::after grows the target to a finger's size without growing the pill.
    <a
      href={PAGES.stats[i18n.language as Language]}
      data-testid="hero-stats-pill"
      className="relative inline-block rounded-full border border-line px-3.5 py-1.5 text-[0.8125rem] text-faint transition-[color,border-color,scale] duration-150 after:absolute after:-inset-1.5 hover:border-edge hover:text-fg active:scale-[0.97]"
    >
      <Trans
        i18nKey="home.heroStatsTotal"
        count={total}
        values={{ total: format.number(total) }}
        components={{
          n: <b data-testid="hero-stats-total" className="font-semibold text-fg tabular-nums" />,
        }}
      />
    </a>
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
    <div data-testid="hero-stats" className="mt-5 flex min-h-8.5 items-center justify-center">
      {stats && <HeroStatsView stats={stats} />}
    </div>
  )
}
