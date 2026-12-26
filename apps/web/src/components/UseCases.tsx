import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ISSUES_URL } from '../config'
import type { Language } from '../i18n'
import { trackGithubClick, trackUseCaseSearch } from '../lib/analytics'
import { guideShot } from '../lib/guideShot'
import { pressFeedback } from '../lib/ui'
import {
  filtersFromSearch,
  matchesUseCase,
  recipeIndex,
  recipePathForAnchor,
  searchForFilters,
  USE_CASE_SOURCES,
  type UseCaseFilters,
} from '../lib/useCases'
import Footer from './Footer'
import Header from './Header'
import ScrollProgress from './ScrollProgress'
import { type Group, RecipeList, type UseCase, UseCaseOutro } from './UseCase'
import { H1, H2, H3, LEDE, TEXT, WRAP } from './Wide'

type Chapter = { id: string; shot: string; shotCaption: string }

// The guide's capture that shows what each group is about.
const GROUP_CHAPTER: Record<string, string> = {
  organize: 'editor',
  sound: 'calidad',
  library: 'llevar',
  go: 'usb',
}

export default function UseCases() {
  const { t, i18n } = useTranslation()
  const lang = i18n.language as Language
  const cases = t('useCases.cases', { returnObjects: true }) as UseCase[]
  const groups = t('useCases.groups', { returnObjects: true }) as Group[]
  const [{ query, source }, setFilters] = useState<UseCaseFilters>({ query: '', source: null })
  const shown = cases.filter((c) => matchesUseCase(c, query, source))
  const filtering = shown.length < cases.length
  const chapters = t('guide.sections', { returnObjects: true }) as Chapter[]

  useEffect(() => {
    const recipe = recipePathForAnchor(lang, window.location.hash)
    if (recipe) window.location.replace(recipe)
    else setFilters(filtersFromSearch(window.location.search))
  }, [lang])

  useEffect(() => {
    if (!query.trim() && !source) return
    const timer = setTimeout(() => trackUseCaseSearch({ query, source }, shown.length), 1000)
    return () => clearTimeout(timer)
  }, [query, source, shown.length])

  const filterBy = (filters: UseCaseFilters) => {
    setFilters(filters)
    window.history.replaceState(null, '', window.location.pathname + searchForFilters(filters))
  }

  return (
    <div id="top" className="wide min-h-screen bg-bg text-fg antialiased">
      <ScrollProgress />

      <Header page="useCases" />

      <main id="main" className="relative">
        <div
          className={`${WRAP} grid gap-x-[clamp(32px,6vw,96px)] gap-y-6 py-[clamp(36px,6vh,72px)] lg:grid-cols-[1.25fr_1fr]`}
        >
          <h1 className={H1}>{t('useCases.title')}</h1>
          <p className={`lg:pt-2 ${LEDE}`}>{t('useCases.lede')}</p>
        </div>

        <nav aria-label={t('useCases.tocLabel')} className="pb-[clamp(28px,6vh,72px)]">
          <div className={WRAP}>
            <label
              data-testid="use-case-search"
              className="flex items-center gap-3.5 border-b-2 border-fg transition-colors focus-within:border-blue"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="size-[26px] flex-none fill-none stroke-faint stroke-2"
                strokeLinecap="round"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4" />
              </svg>
              <span className="sr-only">{t('useCases.searchLabel')}</span>
              <input
                type="search"
                value={query}
                onChange={(e) => filterBy({ query: e.target.value, source })}
                placeholder={t('useCases.searchPlaceholder')}
                className="h-16 min-w-0 flex-1 bg-transparent text-[clamp(1.25rem,2.4vw,2rem)] font-medium tracking-[-0.025em] text-fg placeholder:text-faint focus-visible:outline-none!"
              />
              {filtering && (
                <span aria-hidden="true" className="flex-none text-[15px] text-faint tabular-nums">
                  {t('useCases.shownCount', { shown: shown.length, total: cases.length })}
                </span>
              )}
            </label>
            <p aria-live="polite" className="sr-only">
              {shown.length === 0
                ? t('useCases.emptyTitle')
                : filtering
                  ? t('useCases.shownCount', { shown: shown.length, total: cases.length })
                  : ''}
            </p>

            <fieldset className="-mx-5 mt-2.5 flex min-w-0 gap-6 overflow-x-auto px-5 [scrollbar-width:none]">
              <legend className="sr-only">{t('useCases.sourcesLabel')}</legend>
              {[null, ...USE_CASE_SOURCES].map((s) => (
                <button
                  key={s ?? 'all'}
                  type="button"
                  data-testid="use-case-source"
                  aria-pressed={source === s}
                  onClick={() => filterBy({ query, source: s })}
                  className={`h-11 flex-none border-b-2 font-medium whitespace-nowrap ${pressFeedback} ${
                    source === s
                      ? 'border-fg text-fg'
                      : 'border-transparent text-muted hover:text-fg'
                  }`}
                >
                  {s ? t(`useCases.sources.${s}`) : t('useCases.allSources')}
                </button>
              ))}
            </fieldset>
          </div>

          {shown.length === 0 && (
            <div className={`${WRAP} pt-14 pb-8`}>
              <p className={H3}>{t('useCases.emptyTitle')}</p>
              <p className={`mt-1.5 ${TEXT}`}>{t('useCases.outroLede')}</p>
              <div className="mt-3 flex flex-wrap gap-x-7">
                <a
                  href={ISSUES_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="use-case-request"
                  onClick={() => trackGithubClick('use-case-request')}
                  className="py-2.5 font-medium text-blue"
                >
                  {t('useCases.requestCase')}
                </a>
                <button
                  type="button"
                  onClick={() => filterBy({ query: '', source: null })}
                  className="py-2.5 font-medium text-muted transition-colors hover:text-fg"
                >
                  {t('useCases.clearFilters')}
                </button>
              </div>
            </div>
          )}
          {recipeIndex(groups, shown).map((group) => {
            const chapter = chapters.find((c) => c.id === GROUP_CHAPTER[group.id])
            return (
              <div
                key={group.id}
                data-testid="use-case-block"
                className={`${WRAP} grid items-start gap-x-[clamp(32px,6vw,96px)] gap-y-6 pt-[clamp(40px,9vh,104px)] lg:grid-cols-[1fr_1.25fr]`}
              >
                <div className="grid gap-[clamp(22px,3vh,28px)] lg:sticky lg:top-24">
                  <div className="grid gap-2.5">
                    <h2 className={H2}>{group.title}</h2>
                    <p className={TEXT}>{group.lede}</p>
                  </div>
                  {chapter && (
                    // On a phone it stands before the answers, so a search takes it away.
                    <img
                      {...guideShot(chapter.shot)}
                      alt={chapter.shotCaption}
                      loading="lazy"
                      className={`h-auto w-full rounded-[10px] object-cover object-top ring-1 ring-line max-lg:h-[230px] sm:rounded-[14px] ${filtering ? 'max-lg:hidden' : ''}`}
                    />
                  )}
                </div>
                <RecipeList cases={group.cases} testid="use-case-toc-item" summary />
              </div>
            )
          })}
        </nav>

        <UseCaseOutro />
      </main>

      <Footer />
    </div>
  )
}
