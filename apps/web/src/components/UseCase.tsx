import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ISSUES_URL } from '../config'
import type { Language } from '../i18n'
import { trackGithubClick } from '../lib/analytics'
import { guideShot } from '../lib/guideShot'
import { PAGES } from '../lib/nav'
import {
  DJ_PROGRAM_NAMES,
  type DjProgram,
  recipePages,
  recipePathForId,
  settingGroups,
  settingShot,
  USE_CASE_SHOTS,
} from '../lib/useCases'
import DownloadButton from './DownloadButton'
import Footer from './Footer'
import Header from './Header'
import Lightbox from './Lightbox'
import ScrollProgress from './ScrollProgress'
import { H1, H2, H2_ROOM, H3, LEDE, ROW, Section, TEXT, WRAP } from './Wide'

// A recipe shows a whole window of its own, or borrows the guide's crop of one.
const screenOf = (shot: string) =>
  shot.startsWith('guide/')
    ? guideShot(shot.slice('guide/'.length))
    : { src: `/${shot}`, width: 1440, height: 867 }

type Setting = {
  tab: string
  section?: string
  program?: DjProgram
  setting: string
  value?: string
  optional?: boolean
  note: string
}
type Step = { title: string; text: string }
type Related = { label: string; anchor: string }
export type Group = { id: string; title: string; lede: string }
export type UseCase = {
  id: string
  slug: string
  group: string
  macOnly?: boolean
  title: string
  s: string
  body: string[]
  keywords: string
  shot?: string
  shotCaption?: string
  settings: Setting[]
  steps: Step[]
  points: string[]
  related: Related[]
}

const FRAME = 'w-full overflow-hidden rounded-[10px] ring-1 ring-line sm:rounded-[14px]'

export function UseCaseOutro() {
  const { t } = useTranslation()
  return (
    <Section room>
      <h2 className={H2_ROOM}>{t('useCases.outroTitle')}</h2>
      <p className={TEXT}>
        {t('useCases.outroLede')}{' '}
        <a
          href={ISSUES_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="use-case-outro-request"
          onClick={() => trackGithubClick('use-case-outro')}
          className="font-medium text-fg underline-offset-4 hover:underline"
        >
          {t('useCases.requestCase')}
        </a>
      </p>
      <div className="-mt-7">
        <DownloadButton location="use-cases" />
      </div>
    </Section>
  )
}

function MacOnly() {
  const { t } = useTranslation()
  return (
    <span className="text-sm font-medium tracking-normal whitespace-nowrap text-faint">
      {t('useCases.macOnly')}
    </span>
  )
}

export function RecipeList({
  cases,
  testid,
  summary,
}: {
  cases: UseCase[]
  testid: string
  summary?: boolean
}) {
  const lang = useTranslation().i18n.language as Language
  return (
    <ul className="border-b border-line">
      {cases.map((c) => (
        <li key={c.id} className="border-t border-line">
          <a
            href={recipePathForId(lang, c.id)}
            data-testid={testid}
            className="group block py-4 active:text-blue"
          >
            <span className={`block transition-colors group-hover:text-blue ${ROW}`}>
              {c.title} {c.macOnly && <MacOnly />}
            </span>
            {summary && (
              <span className="mt-0.5 block leading-normal text-muted max-lg:hidden">{c.s}</span>
            )}
          </a>
        </li>
      ))}
    </ul>
  )
}

function SettingRow({ s }: { s: Setting & { n: number } }) {
  const { t } = useTranslation()
  const path = [t('useCases.settingsRoot'), s.tab, s.section].filter(Boolean).join(' › ')
  return (
    <li data-testid="use-case-setting" className="grid grid-cols-[26px_minmax(0,1fr)] gap-x-3.5">
      {/* The mark the capture carries on that setting, whose app is dark on either page. */}
      <span className="room block size-[26px] rounded-full">
        <span className="grid size-full place-items-center rounded-full bg-amber text-sm font-semibold text-bg">
          {s.n}
        </span>
      </span>
      <div>
        <p className="text-[15px] leading-relaxed text-muted">
          {path}
          {s.optional && ` · ${t('useCases.optional')}`}
        </p>
        <h3 className={`mt-0.5 ${H3}`}>
          {s.setting} <span className="text-blue">{s.value ?? t('useCases.on')}</span>
        </h3>
        <p className={`mt-1.5 ${TEXT}`}>{s.note}</p>
      </div>
    </li>
  )
}

const STEP_COLUMNS: Record<number, string> = {
  2: 'md:grid-cols-2',
  4: 'md:grid-cols-2 lg:grid-cols-4',
}

export default function UseCasePage({ id }: { id: string }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language as Language
  const guideHref = PAGES.guide[lang]
  const cases = t('useCases.cases', { returnObjects: true }) as UseCase[]
  const groups = t('useCases.groups', { returnObjects: true }) as Group[]
  const c = cases.find((o) => o.id === id) as UseCase
  const group = groups.find((g) => g.id === c.group)
  const more = cases.filter((o) => o.group === c.group && o.id !== id)
  const alternates = recipePages().find((page) => page.lang === lang && page.id === id)?.alternates
  const [shot, setShot] = useState<{ src: string; caption: string } | null>(null)
  const [shotOpen, setShotOpen] = useState(false)
  const zoom = (src: string, caption: string) => {
    setShot({ src, caption })
    setShotOpen(true)
  }
  const screen = c.shot && c.shotCaption ? { ...screenOf(c.shot), caption: c.shotCaption } : null

  return (
    <div id="top" className="wide min-h-screen bg-bg text-fg antialiased">
      <ScrollProgress />

      <Header page="useCases" alternates={alternates} />

      <main id="main" className="relative">
        <article data-testid="use-case">
          <div className={`${WRAP} pt-[clamp(20px,4vh,40px)] pb-[clamp(36px,6vh,64px)]`}>
            <a
              href={PAGES.useCases[lang]}
              data-testid="use-case-back"
              className="inline-block py-2.5 font-medium text-blue"
            >
              ‹ {t('useCases.backLabel')}
            </a>
            <div className="mt-3 grid gap-x-[clamp(32px,6vw,96px)] gap-y-5 lg:grid-cols-[1.5fr_1fr] lg:items-end">
              <h1 className={H1}>{c.title}</h1>
              <div className="grid gap-3">
                {c.macOnly && (
                  <p>
                    <MacOnly />
                  </p>
                )}
                {c.body.map((p) => (
                  <p key={p} className={LEDE}>
                    {p}
                  </p>
                ))}
              </div>
            </div>
          </div>

          {screen && (
            <Section first>
              <button
                type="button"
                data-testid="use-case-screen"
                onClick={() => zoom(screen.src, screen.caption)}
                className={`block cursor-zoom-in ${FRAME}`}
              >
                <img
                  src={screen.src}
                  width={screen.width}
                  height={screen.height}
                  alt={screen.caption}
                  className="block h-auto w-full"
                />
              </button>
            </Section>
          )}

          {c.settings.length > 0 && (
            <Section first>
              <div className="grid gap-3">
                <h2 className={H2}>{t('useCases.settingsLabel')}</h2>
                <p className={TEXT}>{t('useCases.settingsHint')}</p>
              </div>
              <div>
                {settingGroups(c.settings).map((tab, i) => {
                  const file = settingShot(lang, c.id, i)
                  const [width, height] = USE_CASE_SHOTS[file] ?? []
                  const caption = [
                    t('useCases.settingsRoot'),
                    tab.tab,
                    tab.program && DJ_PROGRAM_NAMES[tab.program],
                  ]
                    .filter(Boolean)
                    .join(' › ')
                  return (
                    <div
                      key={caption}
                      className="grid items-start gap-x-[clamp(32px,6vw,96px)] gap-y-7 border-t border-line py-[clamp(28px,5vh,52px)] last:pb-0 lg:grid-cols-[1fr_1.15fr]"
                    >
                      <ul className="grid gap-[30px]">
                        {tab.settings.map((s) => (
                          <SettingRow key={`${s.tab}-${s.setting}`} s={s} />
                        ))}
                      </ul>
                      <button
                        type="button"
                        data-testid="use-case-shot"
                        onClick={() => zoom(`/use-cases/${file}`, caption)}
                        className={`block cursor-zoom-in ${FRAME}`}
                      >
                        <img
                          src={`/use-cases/${file}`}
                          alt={caption}
                          width={width}
                          height={height}
                          loading="lazy"
                          className="block h-auto w-full"
                        />
                      </button>
                    </div>
                  )
                })}
              </div>
            </Section>
          )}

          <Section room>
            <h2 className={H2}>{t('useCases.stepsLabel')}</h2>
            <ol
              className={`grid gap-8 ${STEP_COLUMNS[c.steps.length] ?? 'md:grid-cols-2 lg:grid-cols-3'}`}
            >
              {c.steps.map((step, i) => (
                <li
                  key={step.title}
                  data-testid="use-case-step"
                  className="border-t border-line pt-5"
                >
                  <span
                    aria-hidden="true"
                    className="block text-[clamp(2rem,3.4vw,3rem)] leading-none font-semibold tracking-[-0.04em] text-blue"
                  >
                    {i + 1}
                  </span>
                  <h3 className={`mt-4 ${H3}`}>{step.title}</h3>
                  <p className={`mt-1.5 max-w-[34em] ${TEXT}`}>{step.text}</p>
                </li>
              ))}
            </ol>
          </Section>

          {(c.points.length > 0 || c.related.length > 0) && (
            <Section>
              <div className="grid gap-x-[clamp(32px,6vw,96px)] gap-y-6 lg:grid-cols-[1fr_1.7fr]">
                <h2 className={H2}>
                  {c.points.length > 0 ? t('guide.notesLabel') : t('useCases.relatedLabel')}
                </h2>
                <div>
                  {c.points.length > 0 && (
                    <ul data-testid="use-case-notes" className="divide-y divide-line">
                      {c.points.map((point) => (
                        <li key={point} className={`py-[18px] first:pt-0 ${TEXT}`}>
                          {point}
                        </li>
                      ))}
                    </ul>
                  )}
                  {c.related.length > 0 && (
                    <p className="flex flex-wrap gap-x-7 text-muted">
                      {c.points.length > 0 && (
                        <span className="py-2.5">{t('useCases.relatedLabel')}</span>
                      )}
                      {c.related.map((r) => (
                        <a
                          key={r.anchor}
                          href={`${guideHref}#${r.anchor}`}
                          className="py-2.5 font-medium text-blue"
                        >
                          {r.label} →
                        </a>
                      ))}
                    </p>
                  )}
                </div>
              </div>
            </Section>
          )}
        </article>

        <Section first={c.points.length > 0 || c.related.length > 0}>
          <div className="grid gap-x-[clamp(32px,6vw,96px)] gap-y-6 lg:grid-cols-[1fr_1.7fr]">
            <h2 className={H2}>{group?.title}</h2>
            <RecipeList cases={more} testid="use-case-more" />
          </div>
        </Section>

        <UseCaseOutro />
      </main>

      <Lightbox
        open={shotOpen}
        src={shot?.src ?? null}
        alt={shot?.caption ?? ''}
        caption={shot?.caption}
        closeLabel={t('lightbox.close')}
        onClose={() => setShotOpen(false)}
      />

      <Footer />
    </div>
  )
}
