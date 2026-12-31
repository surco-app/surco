import { useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import { PAGES } from '../lib/nav'

type Release = { version: string; title: string }

export default function LatestRelease() {
  const { t, i18n } = useTranslation()
  const latest = t('changelog.latest', { returnObjects: true }) as Release
  const href = PAGES.changelog[i18n.language as Language]

  return (
    <a
      href={href}
      data-testid="latest-release"
      className="group inline-flex flex-wrap items-baseline justify-center gap-x-2 text-sm text-muted transition-colors hover:text-fg"
    >
      <span
        data-testid="latest-release-label"
        className="font-mono text-xs font-medium whitespace-nowrap text-blue"
      >
        {t('hero.latestRelease', { version: latest.version })}
      </span>
      <span aria-hidden="true" className="text-faint max-[820px]:hidden">
        ·
      </span>
      <span className="text-balance">
        {latest.title}{' '}
        <span
          aria-hidden="true"
          className="inline-block text-faint transition-transform group-hover:translate-x-0.5"
        >
          →
        </span>
      </span>
    </a>
  )
}
