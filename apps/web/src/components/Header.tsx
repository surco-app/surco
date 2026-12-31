import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LANGUAGE_NAMES, LANGUAGES, type Language } from '../i18n'
import { isCondensed, showsHeaderDownload } from '../lib/header'
import { HOME, PAGES, type Page } from '../lib/nav'
import { offerPlacement, showOffer } from '../lib/offerCard'
import { productPath } from '../lib/productPages'
import { toggleTheme } from '../lib/theme'
import { toolPaths } from '../lib/tools'
import { btnPrimary, pressFeedback } from '../lib/ui'
import { rememberLanguage, useAutoLanguage } from '../lib/useAutoLanguage'
import { useDismiss } from '../lib/useDismiss'

const GLYPH_POP =
  'transition-[opacity,scale,filter] duration-200 ease-out starting:scale-90 starting:opacity-0 starting:blur-xs motion-reduce:starting:scale-100 motion-reduce:starting:blur-none'

const FLOATING_SHADOW = 'shadow-[0_16px_40px_color-mix(in_srgb,var(--color-scrim)_60%,transparent)]'

const NAV_LINK = 'transition-colors hover:text-fg aria-[current]:text-fg'

const MENU_ITEM =
  'block rounded-lg px-3 py-2.5 leading-snug transition-colors hover:bg-surface aria-[current]:bg-surface'

function Chevron({ open }: { open?: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  )
}

function MobileLink({
  id,
  href,
  label,
  current,
  onFollow,
}: {
  id: string
  href: string
  label: string
  current: 'page' | 'true' | undefined
  onFollow: () => void
}) {
  return (
    <a
      href={href}
      data-testid={`header-mobile-${id}`}
      aria-current={current}
      onClick={onFollow}
      className="block py-3 text-sm text-muted transition-colors hover:text-fg active:text-fg aria-[current]:text-fg"
    >
      {label}
    </a>
  )
}

// `page` marks which standalone page renders the header; section links then
// point back to the landing instead of to anchors that don't exist here. Pages
// outside PAGES, like the English product pages, pass only `alternates`, and are
// just as far from the landing's anchors. A page that speaks every language at one address
// passes `onLanguage` and switches in place.
export default function Header({
  page,
  alternates,
  onLanguage,
}: {
  page?: Page
  alternates?: Record<Language, string>
  onLanguage?: (code: Language) => void
}) {
  const { t, i18n } = useTranslation()
  const [scrolled, setScrolled] = useState(false)
  const [heroCtaPassed, setHeroCtaPassed] = useState(false)
  const [open, setOpen] = useState(false)
  const [languageOpen, setLanguageOpen] = useState(false)
  const languageRef = useRef<HTMLDivElement>(null)
  const languageButtonRef = useRef<HTMLButtonElement>(null)
  const [toolsOpen, setToolsOpen] = useState(false)
  const toolsRef = useRef<HTMLDivElement>(null)
  const toolsButtonRef = useRef<HTMLButtonElement>(null)
  const [offered, dismissOffer] = useAutoLanguage()
  const [offerBox, setOfferBox] = useState<{ left: number; width: number; arrow: number } | null>(
    null,
  )
  const lang = i18n.language as Language
  const home = HOME[lang]
  const onLanding = !page && !alternates
  const languageHref = (code: Language) =>
    alternates?.[code] ?? (page ? PAGES[page][code] : HOME[code])
  // A manual choice persists, and landing-page section ids survive the switch.
  const switchLanguage = (code: Language) => (e: React.MouseEvent) => {
    rememberLanguage(code)
    if (onLanguage) {
      e.preventDefault()
      onLanguage(code)
      return
    }
    if (typeof window !== 'undefined' && window.location.hash) {
      e.preventDefault()
      window.location.href = languageHref(code) + window.location.hash
    }
  }
  const compareHref = productPath('compare', lang)
  const tools = toolPaths(lang)
  const doing = [
    {
      id: 'detector',
      href: tools.spectrum,
      label: t('productPages.fakeFlacDetector.crumb'),
      note: t('wayAround.tools.spectrum'),
    },
    {
      id: 'convert',
      href: tools.formats,
      label: t('wayAround.tools.convert'),
      note: t('wayAround.tools.convertNote'),
    },
    {
      id: 'discogs',
      href: tools.discogs,
      label: t('productPages.discogsTagger.crumb'),
      note: t('wayAround.tools.discogs'),
    },
  ]
  const comparing = [
    { href: productPath('spekAlternative', lang), label: t('wayAround.tools.spek') },
    { href: productPath('fakinTheFunkAlternative', lang), label: t('wayAround.tools.fakin') },
    { href: compareHref, label: t('wayAround.tools.all') },
  ]
  const features = { id: 'features', href: PAGES.features[lang], label: t('nav.funciones') }
  const reading = [
    { id: 'guide', href: PAGES.guide[lang], label: t('nav.guia') },
    { id: 'use-cases', href: PAGES.useCases[lang], label: t('nav.casos') },
    { id: 'changelog', href: PAGES.changelog[lang], label: t('nav.cambios') },
  ]
  // The page itself, or the one it hangs from: a use case, a conversion.
  const here = onLanding ? null : languageHref(lang)
  const currentOf = (href: string) => {
    const path = href.split('#')[0]
    if (here === path) return 'page' as const
    return here?.startsWith(`${path}/`) ? ('true' as const) : undefined
  }
  const close = () => setOpen(false)
  const inTools = [...doing, ...comparing].some(({ href }) => currentOf(href))

  useEffect(() => {
    const onScroll = () => setScrolled((current) => isCondensed(window.scrollY, current))
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const heroCta = document.getElementById('hero-download')
    if (!heroCta) {
      setHeroCtaPassed(showsHeaderDownload(null))
      return
    }
    const io = new IntersectionObserver(([entry]) =>
      setHeroCtaPassed(
        showsHeaderDownload({
          isIntersecting: entry.isIntersecting,
          top: entry.boundingClientRect.top,
        }),
      ),
    )
    io.observe(heroCta)
    return () => io.disconnect()
  }, [])

  useDismiss(languageOpen, setLanguageOpen, languageRef, languageButtonRef)
  useDismiss(toolsOpen, setToolsOpen, toolsRef, toolsButtonRef)

  useLayoutEffect(() => {
    if (!offered) return
    const place = () => {
      const anchor = languageRef.current?.getBoundingClientRect()
      if (!anchor) return
      const box = offerPlacement(anchor, window.innerWidth)
      setOfferBox({ ...box, left: box.left - anchor.left })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [offered])

  const offerShown = showOffer(offered, open, languageOpen || toolsOpen)

  useEffect(() => {
    if (!offerShown) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      dismissOffer()
      languageButtonRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [offerShown, dismissOffer])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    // Lock the page behind the open menu so scrolling acts on the menu, not the
    // content under it; the panel scrolls internally when it's taller than the viewport.
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [open])

  return (
    <header
      className={`sticky top-0 z-40 transition-colors duration-300 ${
        scrolled
          ? 'border-b border-line/70 bg-bg/80 backdrop-blur-md'
          : 'border-b border-transparent'
      }`}
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-20 focus:left-4 focus:z-50 focus:rounded-full focus:bg-blue focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-bg"
      >
        {t('nav.skipToContent')}
      </a>
      {/* Fixed height, always. The header used to animate its own padding, which
          shortened the document as it condensed — near the threshold that fed back
          into the scroll position and flickered between both sizes. The row doesn't
          scale either: shrinking it about its centre pulled the logo off the page's
          left edge. Only the background changes on scroll. */}
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6 sm:px-10">
        <a href={onLanding ? '#top' : home} className="flex items-center gap-3">
          {/* The disc cropped to its rim, not the app icon: the icon keeps the margin macOS
              asks of a Dock tile, which held the disc to 36 of these 48px, and its dark rim
              melted into the page so only the blue label read. Here the rim is lifted. */}
          <img src="/logo.svg" alt="" width={36} height={36} className="size-9" />
          <span className="font-semibold">Surco</span>
        </a>
        <div className="flex items-center gap-4 sm:gap-7">
          <nav
            data-testid="header-nav"
            aria-label={t('nav.main')}
            className="hidden items-center gap-7 text-sm text-muted lg:flex"
          >
            <a href={features.href} aria-current={currentOf(features.href)} className={NAV_LINK}>
              {features.label}
            </a>
            <div ref={toolsRef} className="relative">
              <button
                ref={toolsButtonRef}
                type="button"
                data-testid="header-tools-toggle"
                data-here={inTools || undefined}
                aria-expanded={toolsOpen}
                aria-controls="header-tools"
                onClick={() => setToolsOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 py-2 ${pressFeedback} hover:text-fg aria-expanded:text-fg data-here:text-fg`}
              >
                {t('wayAround.tools.label')}
                <Chevron open={toolsOpen} />
              </button>
              {/* Mounted while closed for the same reason as the languages: its links are how a
                  search engine learns these pages matter. */}
              <div
                id="header-tools"
                data-testid="header-tools"
                className={`absolute top-full left-1/2 z-50 mt-2 grid w-[600px] -translate-x-1/2 grid-cols-[1.4fr_1fr] rounded-xl border border-line bg-surface2 p-1.5 ${FLOATING_SHADOW} origin-top transition-[opacity,scale,visibility] duration-150 ease-(--ease-strong) ${
                  toolsOpen ? 'opacity-100' : 'invisible scale-[0.97] opacity-0'
                }`}
              >
                <ul className="pr-1.5">
                  {doing.map(({ id, href, label, note }) => (
                    <li key={id}>
                      <a
                        href={href}
                        aria-current={currentOf(href)}
                        onClick={() => setToolsOpen(false)}
                        className={MENU_ITEM}
                      >
                        <span className="block font-medium text-fg">{label}</span>
                        <span className="block text-muted">{note}</span>
                      </a>
                    </li>
                  ))}
                </ul>
                <div className="border-l border-line pl-1.5">
                  <p id="header-compare" className="px-3 pt-2.5 pb-1 text-[0.8125rem] text-faint">
                    {t('wayAround.tools.compare')}
                  </p>
                  <ul aria-labelledby="header-compare">
                    {comparing.map(({ href, label }) => (
                      <li key={href}>
                        <a
                          href={href}
                          aria-current={currentOf(href)}
                          onClick={() => setToolsOpen(false)}
                          className={`${MENU_ITEM} font-medium text-fg`}
                        >
                          {label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
            {reading.map(({ id, href, label }) => (
              <a
                key={id}
                href={href}
                data-testid={`header-${id}`}
                aria-current={currentOf(href)}
                className={NAV_LINK}
              >
                {label}
              </a>
            ))}
          </nav>
          {/* Both glyphs ship and CSS picks one from <html>'s theme, so the prerendered
              button is already right before hydration: the sun on dark, the moon on light. */}
          <button
            type="button"
            data-testid="theme-toggle"
            aria-label={t('nav.theme')}
            onClick={toggleTheme}
            className={`grid size-8 place-items-center rounded-md text-faint ${pressFeedback} hover:bg-surface hover:text-fg`}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
              className={`light:hidden ${GLYPH_POP}`}
            >
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
            </svg>
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className={`hidden light:block ${GLYPH_POP}`}
            >
              <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
            </svg>
          </button>
          {/* The menu stays mounted while closed so its links ship in the prerendered
              HTML: crawlers and readers without scripts still reach every language. */}
          <div ref={languageRef} className="relative">
            <button
              ref={languageButtonRef}
              type="button"
              data-testid="language-menu-toggle"
              aria-expanded={languageOpen}
              aria-controls="language-menu"
              onClick={() => setLanguageOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 py-2 text-sm text-muted ${pressFeedback} hover:text-fg`}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9s1.2-6.4 3.8-9z" />
              </svg>
              <span className="sr-only">{t('nav.language')} </span>
              <span className="sr-only" lang={lang}>
                {LANGUAGE_NAMES[lang]}
              </span>
              <span aria-hidden="true">{lang.split('-')[0].toUpperCase()}</span>
              <Chevron open={languageOpen} />
            </button>
            {offered && offerBox && offerShown && (
              <div
                data-testid="language-offer"
                lang={offered}
                style={{
                  left: offerBox.left,
                  width: offerBox.width,
                  transformOrigin: `${offerBox.arrow}px 0`,
                }}
                className={`language-offer absolute top-full z-50 mt-3 rounded-xl border border-line bg-surface2 p-4 text-sm text-muted ${FLOATING_SHADOW}`}
              >
                <span
                  aria-hidden="true"
                  style={{ left: offerBox.arrow - 6 }}
                  className="absolute -top-1.5 size-3 rotate-45 border-t border-l border-line bg-surface2"
                />
                <p className="text-fg">{t('nav.languageOffer.text', { lng: offered })}</p>
                <div className="mt-3 flex items-center gap-4">
                  <a
                    data-testid="language-offer-switch"
                    href={languageHref(offered)}
                    onClick={switchLanguage(offered)}
                    className="font-medium text-fg underline-offset-4 hover:underline"
                  >
                    {t('nav.languageOffer.switch', { lng: offered })}
                  </a>
                  <button
                    type="button"
                    data-testid="language-offer-dismiss"
                    onClick={dismissOffer}
                    className="text-muted underline-offset-4 transition-colors hover:text-fg hover:underline"
                  >
                    {t('nav.languageOffer.dismiss', { lng: offered })}
                  </button>
                </div>
              </div>
            )}
            <ul
              id="language-menu"
              data-testid="language-menu"
              className={`absolute top-full right-0 z-50 mt-2 w-44 rounded-xl border border-line bg-surface2 p-1.5 ${FLOATING_SHADOW} origin-top-right transition-[opacity,scale,visibility] duration-150 ease-(--ease-strong) ${
                languageOpen ? 'opacity-100' : 'invisible scale-[0.97] opacity-0'
              }`}
            >
              {LANGUAGES.map((code) => (
                <li key={code}>
                  <a
                    href={languageHref(code)}
                    hrefLang={code}
                    lang={code}
                    data-testid={`language-menu-${code}`}
                    aria-current={code === lang ? 'true' : undefined}
                    onClick={switchLanguage(code)}
                    className={`flex items-center justify-between rounded-lg px-3 py-2.5 text-sm transition-colors hover:bg-surface hover:text-fg ${
                      code === lang ? 'bg-surface text-fg' : 'text-muted'
                    }`}
                  >
                    {LANGUAGE_NAMES[code]}
                    {code === lang && (
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                        className="text-blue"
                      >
                        <path d="M5 12l5 5 9-10" />
                      </svg>
                    )}
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <a
            href={onLanding ? '#instalar' : `${home}#instalar`}
            data-testid="header-download"
            className={`hidden ${btnPrimary} transition-[opacity,translate,visibility,scale,background-color,color]! motion-reduce:transition-[opacity,visibility]! duration-[200ms,200ms,200ms,200ms,300ms,300ms]! ease-(--ease-strong)! px-4 py-1.5 text-sm sm:inline-flex ${
              heroCtaPassed ? '' : 'pointer-events-none invisible translate-y-1 opacity-0'
            }`}
          >
            {t('nav.download')}
          </a>
          <button
            type="button"
            data-testid="header-menu-toggle"
            aria-label={open ? t('nav.closeMenu') : t('nav.openMenu')}
            aria-expanded={open}
            aria-controls="mobile-nav"
            onClick={() => setOpen((v) => !v)}
            className={`flex h-11 w-11 items-center justify-center rounded-lg border border-line text-muted ${pressFeedback} hover:bg-surface hover:text-fg lg:hidden`}
          >
            {open ? (
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            ) : (
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {/* Stays mounted so open and close both transition (a conditional render
          unmounts before the exit can play): the panel slides down from the bar
          and back up into it, links fade with it. `invisible` keeps the closed
          panel out of the tab order and away from clicks. */}
      <nav
        id="mobile-nav"
        data-testid="header-mobile-nav"
        aria-label={t('nav.main')}
        aria-hidden={!open}
        className={`absolute inset-x-0 top-full max-h-[calc(100dvh-4rem)] overflow-y-auto border-t bg-bg transition-[opacity,translate,visibility] duration-200 ease-(--ease-strong) lg:hidden ${
          open
            ? 'border-line/70 opacity-100'
            : 'invisible -translate-y-2 border-transparent opacity-0'
        }`}
      >
        <div className="mx-auto max-w-6xl px-6 sm:px-10 py-2">
          <MobileLink {...features} current={currentOf(features.href)} onFollow={close} />
          <details open className="group/tools">
            <summary
              data-testid="header-mobile-tools"
              className="flex cursor-pointer list-none items-center justify-between py-3 text-sm text-muted transition-colors hover:text-fg active:text-fg [&::-webkit-details-marker]:hidden"
            >
              {t('wayAround.tools.label')}
              <span className="transition-transform duration-200 group-open/tools:rotate-180">
                <Chevron />
              </span>
            </summary>
            <div className="mb-2 border-l border-line pl-4">
              {[
                ...doing,
                { id: 'compare', href: compareHref, label: t('productPages.compare.crumb') },
              ].map(({ id, href, label }) => (
                <MobileLink
                  key={id}
                  id={id}
                  href={href}
                  label={label}
                  current={currentOf(href)}
                  onFollow={close}
                />
              ))}
            </div>
          </details>
          {reading.map((link) => (
            <MobileLink key={link.id} {...link} current={currentOf(link.href)} onFollow={close} />
          ))}
          <a
            href={onLanding ? '#instalar' : `${home}#instalar`}
            data-testid="header-mobile-download"
            onClick={() => setOpen(false)}
            className={`${btnPrimary} mt-2 mb-3 flex px-4 py-2.5 text-sm`}
          >
            {t('nav.download')}
          </a>
        </div>
      </nav>
    </header>
  )
}
