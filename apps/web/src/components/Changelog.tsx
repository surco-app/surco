import { useTranslation } from 'react-i18next'
import { type Item, splitByPatch } from '../lib/changelogPatches'
import DownloadButton from './DownloadButton'
import Footer from './Footer'
import Header from './Header'
import Kicker from './Kicker'
import Reveal from './Reveal'
import ScrollProgress from './ScrollProgress'
import SupportSurco from './SupportSurco'

// Items are plain strings historically; newer ones carry the exact patch they
// shipped in ({text, in}) so the desktop "what's new" popup can filter by version.
// The page lists what came with the minor first and each later patch under its number.

type Beta = {
  kicker: string
  version: string
  title: string
  how: string
  items: string[]
}

type Release = {
  version: string
  date: string
  title: string
  items: Item[]
}

function itemText(item: Item): string {
  return typeof item === 'string' ? item : item.text
}

// With 40+ releases the full history made the page endless; only the newest
// stays expanded and the rest collapse to one row each behind native <details>,
// so the text is still in the prerendered HTML for crawlers.
const EXPANDED_RELEASES = 1

const ROW = 'grid gap-x-14 gap-y-4 lg:grid-cols-[16rem_minmax(0,1fr)]'
const SIDE = 'lg:sticky lg:top-24 lg:self-start'

function ItemList({ items }: { items: Item[] }) {
  return (
    <ul className="mt-5 space-y-2.5">
      {items.map((item) => (
        <li key={itemText(item)} className="flex gap-3 text-sm leading-relaxed text-muted">
          <span className="mt-2 h-1.5 w-1.5 flex-none rounded-full bg-blue" />
          <span>{itemText(item)}</span>
        </li>
      ))}
    </ul>
  )
}

function ReleaseItems({ items }: { items: Item[] }) {
  const { base, patches } = splitByPatch(items)
  return (
    <>
      <ItemList items={base} />
      {patches.map((patch) => (
        <div key={patch.version} className="mt-7">
          <div className="flex items-center gap-3 font-mono text-xs text-faint tabular-nums">
            <span data-testid="changelog-patch">v{patch.version}</span>
            <span className="h-px flex-1 bg-line/60" />
          </div>
          <ItemList items={patch.items} />
        </div>
      ))}
    </>
  )
}

export default function Changelog() {
  const { t, i18n } = useTranslation()
  // Only the Spanish and English histories write their dates out; every other language
  // keeps the English date and shows it the way its readers write dates.
  const releaseDate = (date: string) =>
    i18n.language === 'es' || i18n.language === 'en'
      ? date
      : new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long', timeZone: 'UTC' }).format(
          new Date(`${date} UTC`),
        )

  const releases = t('changelog.releases', { returnObjects: true }) as Release[]
  // What the current beta carries, kept apart from the releases (see changelog.test.ts):
  // shown while it lists anything, emptied when the stable version ships.
  const beta = t('changelog.beta', { returnObjects: true }) as Beta
  const recent = releases.slice(0, EXPANDED_RELEASES)
  const older = releases.slice(EXPANDED_RELEASES)

  return (
    <div className="min-h-screen bg-bg text-fg antialiased">
      <ScrollProgress />

      <Header page="changelog" />

      <main id="main" className="relative mx-auto max-w-6xl px-6 sm:px-10">
        <section className="pt-12 pb-4 sm:pt-16">
          <Reveal eager>
            <Kicker>{t('changelog.kicker')}</Kicker>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-balance sm:text-5xl">
              {t('changelog.title')}
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted">
              {t('changelog.lede')}
            </p>
          </Reveal>
        </section>

        {beta.items.length > 0 && (
          <section className={`${ROW} py-12`}>
            <Reveal eager className={SIDE}>
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2 lg:flex-col lg:items-start">
                <span className="text-sm font-medium text-blue">{beta.kicker}</span>
                <span className="rounded-full border border-line bg-surface2/40 px-3 py-1 font-mono text-sm text-blue tabular-nums">
                  v{beta.version}
                </span>
              </div>
            </Reveal>
            <Reveal eager>
              <div className="max-w-2xl rounded-2xl border border-blue/30 bg-blue/[0.04] p-6 sm:p-8">
                <h2 className="text-2xl font-semibold tracking-tight">{beta.title}</h2>
                <ItemList items={beta.items} />
                <p className="mt-6 text-sm leading-relaxed text-faint">{beta.how}</p>
              </div>
            </Reveal>
          </section>
        )}

        {recent.map((r) => (
          <section
            key={r.version}
            data-testid="changelog-latest"
            className={`${ROW} border-t border-line/60 py-12 first-of-type:border-t-0`}
          >
            <Reveal eager className={SIDE}>
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2 lg:flex-col lg:items-start">
                <span className="rounded-full border border-line bg-surface2/40 px-3 py-1 font-mono text-sm text-blue tabular-nums">
                  v{r.version}
                </span>
                <span className="font-mono text-xs text-faint tabular-nums">
                  {releaseDate(r.date)}
                </span>
              </div>
            </Reveal>
            <Reveal eager>
              <div className="max-w-2xl">
                <h2 className="text-2xl font-semibold tracking-tight">{r.title}</h2>
                <ReleaseItems items={r.items} />
              </div>
            </Reveal>
          </section>
        ))}

        <SupportSurco location="changelog" />

        {older.length > 0 && (
          <section className={`${ROW} py-16 sm:py-20`}>
            <div data-testid="changelog-older-side" className={SIDE}>
              <h2 className="text-lg font-semibold tracking-tight text-faint">
                {t('changelog.olderTitle')}
              </h2>
            </div>
            <div data-testid="changelog-older" className="max-w-2xl border-t border-line/60">
              {older.map((r) => (
                <details key={r.version} className="group border-b border-line/60 py-4">
                  <summary
                    data-testid="changelog-older-summary"
                    className="-my-4 flex cursor-pointer list-none flex-wrap items-baseline gap-x-4 gap-y-1 py-4 text-fg transition-colors hover:text-blue active:text-blue [&::-webkit-details-marker]:hidden"
                  >
                    <span className="rounded-full border border-line bg-surface2/40 px-2.5 py-0.5 font-mono text-xs text-blue tabular-nums">
                      v{r.version}
                    </span>
                    <span className="text-sm font-medium">{r.title}</span>
                    <span className="font-mono text-xs text-faint tabular-nums">
                      {releaseDate(r.date)}
                    </span>
                    <span
                      className="ml-auto font-mono text-lg leading-none text-blue transition-transform duration-200 group-open:rotate-45"
                      aria-hidden="true"
                    >
                      +
                    </span>
                  </summary>
                  <ReleaseItems items={r.items} />
                </details>
              ))}
            </div>
          </section>
        )}

        <section className="py-20 text-center sm:py-24">
          <h2 className="text-2xl font-semibold tracking-tight text-balance">
            {t('changelog.outroTitle')}
          </h2>
          <p className="mx-auto mt-4 max-w-md leading-relaxed text-muted">
            {t('changelog.outroLede')}
          </p>
          <div className="mt-2 flex flex-col items-center text-center">
            <DownloadButton location="changelog" />
          </div>
        </section>
      </main>

      <Footer />
    </div>
  )
}
