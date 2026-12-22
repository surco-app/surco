import { useTranslation } from 'react-i18next'
import { DONATE_URL } from '../config'
import type { Language } from '../i18n'
import { trackDonate, trackGithubClick } from '../lib/analytics'
import { CONVERT_PAGES } from '../lib/convertPages'
import { PAGES } from '../lib/nav'
import { FOOTER_LEARN_PAGES, FOOTER_PRODUCT_PAGES, productPath } from '../lib/productPages'
import { GITHUB_REPO } from '../lib/seo'

export default function Footer() {
  const { t, i18n } = useTranslation()
  const lang = i18n.language as Language
  const featuresHref = PAGES.features[lang]
  const guideHref = PAGES.guide[lang]
  const useCasesHref = PAGES.useCases[lang]
  const changelogHref = PAGES.changelog[lang]
  const privacyHref = PAGES.privacy[lang]
  const statsHref = PAGES.stats[lang]
  const markingWaysHref = PAGES.markingWays[lang]

  return (
    <footer className="relative mt-10 border-t border-line/60">
      <div className="mx-auto grid max-w-6xl grid-cols-[max-content_1fr] gap-x-6 gap-y-8 px-6 sm:px-10 py-14 sm:grid-cols-2 sm:gap-x-8 lg:grid-cols-[1.4fr_repeat(4,minmax(max-content,1fr))]">
        <div className="col-span-2 lg:col-span-1">
          <div className="flex items-center gap-2.5">
            <img src="/logo.svg" alt="" width={48} height={48} className="h-9 w-9" />
            <span className="text-xl font-semibold tracking-tight">Surco</span>
          </div>
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-muted">{t('footer.tagline')}</p>
          <p className="mt-5 inline-flex rounded-full border border-line bg-surface/40 px-3 py-1 text-[0.8125rem] font-medium text-muted">
            {t('available')}
          </p>
          <p className="mt-4 max-w-xs text-[0.8125rem] leading-relaxed text-faint">
            {t('footerNote')}
          </p>
        </div>

        <div>
          <h3 className="text-sm font-medium text-faint">{t('footer.product')}</h3>
          <nav aria-label={t('footer.product')}>
            <ul className="mt-4 space-y-2.5 text-sm text-muted">
              <li>
                <a
                  href={featuresHref}
                  className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                >
                  {t('nav.funciones')}
                </a>
              </li>
              <li>
                <a
                  href={`${featuresHref}#instalar`}
                  className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                >
                  {t('nav.instalar')}
                </a>
              </li>
              <li>
                <a
                  href={`${featuresHref}#faq`}
                  className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                >
                  {t('nav.faq')}
                </a>
              </li>
              {FOOTER_PRODUCT_PAGES.map((id) => (
                <li key={id}>
                  <a
                    href={productPath(id, lang)}
                    data-testid={`footer-${id}`}
                    className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                  >
                    {t(`productPages.${id}.crumb`)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div>
          <h3 className="text-sm font-medium text-faint">{t('footer.learnHeading')}</h3>
          <nav aria-label={t('footer.learnHeading')}>
            <ul className="mt-4 space-y-2.5 text-sm text-muted">
              <li>
                <a
                  href={guideHref}
                  className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                >
                  {t('nav.guia')}
                </a>
              </li>
              <li>
                <a
                  href={useCasesHref}
                  data-testid="footer-use-cases"
                  className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                >
                  {t('nav.casos')}
                </a>
              </li>
              <li>
                <a
                  href={markingWaysHref}
                  data-testid="footer-marking-ways"
                  className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                >
                  {t('markingWays.title')}
                </a>
              </li>
              {FOOTER_LEARN_PAGES.map((id) => (
                <li key={id}>
                  <a
                    href={productPath(id, lang)}
                    data-testid={`footer-${id}`}
                    className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                  >
                    {t(`productPages.${id}.crumb`)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div>
          <h3 className="text-sm font-medium text-faint">{t('footer.convertHeading')}</h3>
          <nav aria-label={t('footer.convertHeading')}>
            <ul className="mt-4 space-y-2.5 text-sm text-muted">
              {CONVERT_PAGES.map((page) => (
                <li key={page}>
                  <a
                    href={PAGES[page][lang]}
                    data-testid={`footer-${page}`}
                    className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                  >
                    {t(`footer.${page}`)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div>
          <h3 className="text-sm font-medium text-faint">{t('footer.projectHeading')}</h3>
          <nav aria-label={t('footer.projectHeading')}>
            <ul className="mt-4 space-y-2.5 text-sm text-muted">
              <li>
                <a
                  href={changelogHref}
                  className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                >
                  {t('nav.cambios')}
                </a>
              </li>
              <li>
                <a
                  href={statsHref}
                  data-testid="footer-stats"
                  className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                >
                  {t('nav.estadisticas')}
                </a>
              </li>
              <li>
                <a
                  href={DONATE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="footer-donate"
                  onClick={() => trackDonate('footer')}
                  className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                >
                  {t('nav.donar')}
                </a>
              </li>
              <li>
                <a
                  href={GITHUB_REPO}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="footer-github"
                  onClick={() => trackGithubClick('footer')}
                  className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                >
                  GitHub
                </a>
              </li>
              <li>
                <a
                  href="mailto:hello@vicent.io"
                  className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                >
                  hello@vicent.io
                </a>
              </li>
              <li>
                <a
                  href="https://vicent.io"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
                >
                  vicent.io
                </a>
              </li>
            </ul>
          </nav>
        </div>
      </div>

      <div className="border-t border-line/60">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-6 sm:px-10 py-6 text-[0.8125rem] text-faint sm:flex-row">
          <span>{t('footer.copyright')}</span>
          <a
            href={privacyHref}
            data-testid="footer-privacy"
            className="inline-block py-1.5 -my-1.5 transition-colors hover:text-fg"
          >
            {t('footer.privacy')}
          </a>
          <span>{t('footer.slogan')}</span>
        </div>
      </div>
    </footer>
  )
}
