import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import { type Item, splitByPatch } from '../lib/changelogPatches'
import { longDate, releaseMonths, shortDate } from '../lib/releaseMonths'
import DownloadButton from './DownloadButton'
import Footer from './Footer'
import Header from './Header'
import ScrollProgress from './ScrollProgress'
import SupportSurco from './SupportSurco'
import { H1, H2, H2_ROOM, LEDE, Section, TEXT, WRAP } from './Wide'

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

// One release open and one month of the rest, or the history makes the page endless; the older
// months and every release's lines fold behind native <details>, so the text is still in the
// prerendered HTML for crawlers.
const ROW = 'grid gap-x-[clamp(32px,6vw,96px)] gap-y-5 lg:grid-cols-[1fr_1.25fr]'
const SIDE = 'lg:sticky lg:top-24 lg:self-start'
const VERSION =
  'text-[clamp(4.6rem,13vw,12rem)] leading-[0.82] font-semibold tracking-[-0.06em] tabular-nums'
const MONTH = 'text-[clamp(1.5rem,2.2vw,2rem)] leading-tight font-semibold tracking-[-0.032em]'

function Plus() {
  return (
    <span
      aria-hidden="true"
      className="font-mono text-lg leading-none text-blue transition-transform duration-200"
    >
      +
    </span>
  )
}

function LatestItems({ items }: { items: Item[] }) {
  return (
    <ul className="divide-y divide-line">
      {items.map((item, i) => (
        <li
          key={itemText(item)}
          className={
            i
              ? `py-[18px] ${TEXT}`
              : 'pb-[18px] text-[clamp(1.15rem,1.6vw,1.4rem)] leading-normal tracking-[-0.012em] text-pretty'
          }
        >
          {itemText(item)}
        </li>
      ))}
    </ul>
  )
}

function Patches({ items, children }: { items: Item[]; children: (items: Item[]) => ReactNode }) {
  const { base, patches } = splitByPatch(items)
  return (
    <>
      {children(base)}
      {patches.map((patch) => (
        <div key={patch.version} className="mt-5">
          <p
            data-testid="changelog-patch"
            className="mb-3 text-sm font-medium text-faint tabular-nums"
          >
            v{patch.version}
          </p>
          {children(patch.items)}
        </div>
      ))}
    </>
  )
}

function OlderRelease({ release, lang }: { release: Release; lang: Language }) {
  return (
    <details className="group/release border-b border-line">
      <summary
        data-testid="changelog-older-summary"
        className="grid cursor-pointer list-none grid-cols-[3em_minmax(0,1fr)_1em] items-baseline gap-x-4 gap-y-0.5 py-[17px] transition-colors hover:text-blue active:text-blue sm:grid-cols-[3.6em_minmax(0,1fr)_auto_1em] [&::-webkit-details-marker]:hidden [&>:last-child]:group-open/release:rotate-45"
      >
        <span className="text-faint tabular-nums">{release.version}</span>
        <span className="font-medium">{release.title}</span>
        {/* The browser and the build can shorten a month differently. */}
        <span
          suppressHydrationWarning
          className="text-[15px] whitespace-nowrap text-faint max-sm:col-start-2 max-sm:row-start-2"
        >
          {shortDate(release.date, lang)}
        </span>
        <Plus />
      </summary>
      <div className="pb-6 sm:pr-8 sm:pl-[calc(3.6em+16px)]">
        <Patches items={release.items}>
          {(items) => (
            <ul className="grid gap-2.5">
              {items.map((item) => (
                <li key={itemText(item)} className="leading-relaxed text-pretty text-muted">
                  {itemText(item)}
                </li>
              ))}
            </ul>
          )}
        </Patches>
      </div>
    </details>
  )
}

export default function Changelog() {
  const { t, i18n } = useTranslation()
  const lang = i18n.language as Language
  const [latest, ...older] = t('changelog.releases', { returnObjects: true }) as Release[]
  // What the current beta carries, kept apart from the releases (see changelog.test.ts):
  // shown while it lists anything, emptied when the stable version ships.
  const beta = t('changelog.beta', { returnObjects: true }) as Beta
  const [recent, ...past] = releaseMonths(older, lang)

  return (
    <div className="wide min-h-screen bg-bg text-fg antialiased">
      <ScrollProgress />

      <Header page="changelog" />

      <main id="main" className="relative">
        <div
          className={`${WRAP} grid gap-x-[clamp(32px,6vw,96px)] gap-y-6 py-[clamp(36px,6vh,72px)] lg:grid-cols-[1.25fr_1fr]`}
        >
          <h1 className={H1}>{t('changelog.title')}</h1>
          <p className={`lg:pt-2 ${LEDE}`}>{t('changelog.lede')}</p>
        </div>

        {beta.items.length > 0 && (
          <Section first>
            <div className={ROW}>
              <div className={SIDE}>
                <p className="mb-3 font-medium text-blue">{beta.kicker}</p>
                <p className={MONTH}>{beta.version}</p>
              </div>
              <div>
                <h2 className={H2}>{beta.title}</h2>
                <div className="mt-7">
                  <LatestItems items={beta.items} />
                </div>
                <p className="mt-6 max-w-[42em] text-sm leading-relaxed text-faint">{beta.how}</p>
              </div>
            </div>
          </Section>
        )}

        <section data-testid="changelog-latest" className="pb-[clamp(56px,9vh,104px)]">
          <div className={`${WRAP} ${ROW}`}>
            <div className={SIDE}>
              <p className={VERSION}>{latest.version}</p>
              <p className="mt-[18px] text-faint">{longDate(latest.date, lang)}</p>
            </div>
            <div>
              <h2 className={H2}>{latest.title}</h2>
              <div className="mt-7">
                <Patches items={latest.items}>{(items) => <LatestItems items={items} />}</Patches>
              </div>
            </div>
          </div>
        </section>

        <div className={WRAP}>
          <SupportSurco location="changelog" />
        </div>

        {recent && (
          <section
            data-testid="changelog-older"
            aria-label={t('changelog.olderTitle')}
            className="py-[clamp(56px,9vh,104px)]"
          >
            <div className={WRAP}>
              <div className={ROW}>
                <div data-testid="changelog-older-side" className={`lg:pt-3 ${SIDE}`}>
                  <h2 data-testid="changelog-month" className={MONTH}>
                    {recent.title}
                  </h2>
                </div>
                <div>
                  {recent.releases.map((r) => (
                    <OlderRelease key={r.version} release={r} lang={lang} />
                  ))}
                </div>
              </div>
              {past.map((month) => (
                <details key={month.title} className="group/month border-b border-line">
                  <summary className="flex cursor-pointer list-none items-baseline gap-5 py-6 transition-colors hover:text-blue active:text-blue [&::-webkit-details-marker]:hidden [&>:last-child]:group-open/month:rotate-45">
                    <h2 data-testid="changelog-month" className={MONTH}>
                      {month.title}
                    </h2>
                    <span className="ml-auto whitespace-nowrap text-faint tabular-nums">
                      {[...new Set([month.releases.at(-1), month.releases[0]])]
                        .map((r) => r?.version)
                        .join(' – ')}
                    </span>
                    <Plus />
                  </summary>
                  <div className={`pb-6 ${ROW}`}>
                    <div className="lg:col-start-2">
                      {month.releases.map((r) => (
                        <OlderRelease key={r.version} release={r} lang={lang} />
                      ))}
                    </div>
                  </div>
                </details>
              ))}
            </div>
          </section>
        )}

        <Section room>
          <h2 className={H2_ROOM}>{t('changelog.outroTitle')}</h2>
          <p className={`max-w-[42em] ${TEXT}`}>{t('changelog.outroLede')}</p>
          <div className="-mt-7">
            <DownloadButton location="changelog" />
          </div>
        </Section>
      </main>

      <Footer />
    </div>
  )
}
