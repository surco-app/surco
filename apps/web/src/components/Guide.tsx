import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import { guideShot } from '../lib/guideShot'
import { PAGES } from '../lib/nav'
import { productPath } from '../lib/productPages'
import type { Tool } from '../lib/tools'
import { useCurrentSection } from '../lib/useCurrentSection'
import DownloadButton from './DownloadButton'
import Footer from './Footer'
import Header from './Header'
import Lightbox from './Lightbox'
import NextLinks from './NextLinks'
import ScrollProgress from './ScrollProgress'
import ToolLink from './ToolLink'
import { H1, H2, H2_ROOM, Section, TEXT, WRAP } from './Wide'

type Chapter = {
  id: string
  group: string
  title: string
  s: string
  body: string[]
  steps: { lead: string; text: string }[]
  points: string[]
  shot: string
  shotCaption: string
}
type Shot = { src: string; caption: string }

// These chapters show a whole window, which a column would shrink past reading.
const FULL_WIDTH = ['reproductor', 'rejilla', 'rekordbox']

// The chapters whose subject has a page of its own.
const TOOL: Partial<Record<string, Tool>> = {
  discogs: 'discogs',
  calidad: 'spectrum',
  convertir: 'formats',
}

function GuideShot({ chapter, onZoom }: { chapter: Chapter; onZoom: (shot: Shot) => void }) {
  const { src, width, height } = guideShot(chapter.shot)
  return (
    <button
      type="button"
      data-testid="guide-shot"
      onClick={() => onZoom({ src, caption: chapter.shotCaption })}
      className="block w-full max-w-[620px] cursor-zoom-in overflow-hidden rounded-[10px] ring-1 ring-line sm:rounded-[14px] lg:max-w-none"
    >
      {/* Its own size, or every lazy image would push the text being read down the page. */}
      <img
        src={src}
        alt={chapter.shotCaption}
        width={width}
        height={height}
        loading="lazy"
        className="block h-auto w-full"
      />
    </button>
  )
}

function ChapterView({
  chapter,
  number,
  open,
  onToggle,
  onZoom,
}: {
  chapter: Chapter
  number: string
  // Undefined until the reader touches it: a link to the chapter opens it through :target,
  // before any script runs.
  open: boolean | undefined
  onToggle: (open: boolean) => void
  onZoom: (shot: Shot) => void
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLElement>(null)
  const full = FULL_WIDTH.includes(chapter.id)
  const tool = TOOL[chapter.id]
  const titleId = `${chapter.id}-title`
  const bodyId = `${chapter.id}-body`
  const toggle = () => {
    // The title is stuck to the top while its chapter is read. Closed from there, the chapters
    // below would jump up under the reader's finger, so its own title is brought back first.
    if (open && ref.current && ref.current.getBoundingClientRect().top < 0)
      ref.current.scrollIntoView?.()
    onToggle(!open)
  }
  return (
    <section
      ref={ref}
      id={chapter.id}
      data-testid="guide-chapter"
      data-open={open}
      className="group/ch scroll-mt-16 border-t border-line"
    >
      <div className="relative flex items-baseline gap-x-4 py-[18px] max-lg:sticky max-lg:top-16 max-lg:z-10 max-lg:bg-bg lg:pt-10">
        <span aria-hidden="true" className="w-[22px] flex-none text-[15px] font-medium text-blue">
          {number}
        </span>
        <div className="min-w-0 flex-1">
          <h3
            id={titleId}
            className="text-[clamp(1.2rem,1.9vw,1.65rem)] leading-[1.15] font-semibold tracking-[-0.024em]"
          >
            {chapter.title}
          </h3>
          <p className="mt-1.5 max-w-[42em] text-[clamp(15.5px,1.3vw,17px)] leading-normal text-muted max-lg:group-data-[open=true]/ch:hidden">
            {chapter.s}
          </p>
        </div>
        <span
          aria-hidden="true"
          className="self-start font-mono text-lg leading-none text-blue transition-transform duration-200 group-data-[open=true]/ch:rotate-45 lg:hidden"
        >
          +
        </span>
        <button
          type="button"
          data-testid="guide-toggle"
          aria-expanded={open ?? false}
          aria-controls={bodyId}
          aria-labelledby={titleId}
          onClick={toggle}
          className="absolute inset-0 cursor-pointer lg:hidden"
        />
      </div>
      <div
        id={bodyId}
        className={`grid items-start gap-x-[clamp(28px,4vw,64px)] gap-y-7 pb-11 max-lg:hidden max-lg:group-data-[open=true]/ch:grid lg:pl-[38px] ${
          open === undefined ? 'max-lg:group-target/ch:grid' : ''
        } ${full ? '' : 'lg:grid-cols-[1fr_1.05fr]'}`}
      >
        <div className="min-w-0">
          {chapter.body.map((p) => (
            <p key={p} className={`mb-4 max-w-[42em] ${TEXT}`}>
              {p}
            </p>
          ))}
          <ol
            data-testid="guide-steps"
            className={`grid gap-4 ${full ? `lg:gap-x-8 ${chapter.steps.length % 3 ? 'lg:grid-cols-2' : 'lg:grid-cols-3'}` : ''}`}
          >
            {chapter.steps.map((step, n) => (
              <li key={step.lead} className={`flex gap-4 ${TEXT}`}>
                <span aria-hidden="true" className="w-[18px] flex-none font-semibold text-fg">
                  {n + 1}
                </span>
                <span>
                  <strong className="font-semibold text-fg">{step.lead}</strong> {step.text}
                </span>
              </li>
            ))}
          </ol>
          {chapter.points.length > 0 && (
            <details data-testid="guide-notes" className="group/notes mt-3">
              <summary className="inline-flex cursor-pointer list-none items-center gap-2 py-2.5 font-medium text-blue [&::-webkit-details-marker]:hidden">
                {t('guide.notesLabel')}
                <span
                  aria-hidden="true"
                  className="font-mono text-lg leading-none transition-transform duration-200 group-open/notes:rotate-45"
                >
                  +
                </span>
              </summary>
              <ul className="grid gap-2.5 pt-1 pb-2">
                {chapter.points.map((point) => (
                  <li key={point} className="max-w-[44em] leading-relaxed text-pretty text-muted">
                    {point}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {tool && (
            <div className="mt-2">
              <ToolLink to={tool} />
            </div>
          )}
        </div>
        <div className={full ? 'lg:order-first' : undefined}>
          <GuideShot chapter={chapter} onZoom={onZoom} />
        </div>
      </div>
    </section>
  )
}

export default function Guide() {
  const { t, i18n } = useTranslation()
  const lang = i18n.language as Language
  const chapters = t('guide.sections', { returnObjects: true }) as Chapter[]
  const groups = t('guide.groups', { returnObjects: true }) as { id: string; title: string }[]
  const blocks = groups.map((g) => ({
    ...g,
    items: chapters
      .map((chapter, i) => ({ chapter, n: String(i + 1).padStart(2, '0') }))
      .filter(({ chapter }) => chapter.group === g.id),
  }))
  const { current, navRef } = useCurrentSection(chapters.map((c) => c.id))
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [shot, setShot] = useState<Shot | null>(null)
  const [shotOpen, setShotOpen] = useState(false)

  // The use cases and the search engines link straight to a chapter, and on a phone it is folded.
  useEffect(() => {
    const openLinked = () => {
      const id = window.location.hash.slice(1)
      if (id) setOpen((now) => ({ ...now, [id]: true }))
    }
    openLinked()
    window.addEventListener('hashchange', openLinked)
    return () => window.removeEventListener('hashchange', openLinked)
  }, [])

  return (
    <div id="top" className="wide min-h-screen bg-bg text-fg antialiased">
      <ScrollProgress />
      <Header page="guide" />

      <main id="main" className="relative">
        <div
          className={`${WRAP} grid gap-x-[clamp(32px,6vw,96px)] gap-y-6 py-[clamp(36px,6vh,72px)] lg:grid-cols-[1.25fr_1fr]`}
        >
          <h1 className={H1}>{t('guide.title')}</h1>
          <div>
            <p className="max-w-[34em] text-[clamp(1.08rem,1.4vw,1.25rem)] leading-normal text-pretty text-muted lg:pt-2">
              {t('guide.lede')}
            </p>
            <div id="hero-download">
              <DownloadButton location="guide" note={t('productPages.common.note')} />
            </div>
          </div>
        </div>

        <div
          className={`${WRAP} gap-x-[clamp(40px,5vw,88px)] pb-[clamp(56px,9vh,104px)] lg:grid lg:grid-cols-[210px_minmax(0,1fr)]`}
        >
          <aside className="hidden lg:block">
            <nav
              data-testid="guide-side-toc"
              aria-label={t('guide.tocLabel')}
              className="sticky top-[88px]"
            >
              <div
                ref={navRef}
                className="relative max-h-[calc(100vh-112px)] overflow-y-auto pb-6 text-sm leading-[1.3] [scrollbar-width:none]"
              >
                {blocks.map((b) => (
                  <div key={b.id} className="mt-3 first:mt-0">
                    <p className="mb-0.5 font-semibold">{b.title}</p>
                    <ol>
                      {b.items.map(({ chapter }) => (
                        <li key={chapter.id}>
                          <a
                            href={`#${chapter.id}`}
                            aria-current={current === chapter.id ? 'true' : undefined}
                            className="block py-[3px] text-muted transition-colors hover:text-fg aria-[current]:font-medium aria-[current]:text-blue"
                          >
                            {chapter.title}
                          </a>
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            </nav>
          </aside>

          <div className="min-w-0">
            {blocks.map((b) => (
              <div
                key={b.id}
                data-testid="guide-block"
                className="border-line pb-[clamp(40px,7vh,80px)] last:pb-0"
              >
                <div className="pb-5">
                  <h2 className={H2}>{b.title}</h2>
                </div>
                {b.items.map(({ chapter, n }) => (
                  <ChapterView
                    key={chapter.id}
                    chapter={chapter}
                    number={n}
                    open={open[chapter.id]}
                    onToggle={(next) => setOpen((now) => ({ ...now, [chapter.id]: next }))}
                    onZoom={(next) => {
                      setShot(next)
                      setShotOpen(true)
                    }}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>

        <Section room>
          <h2 className={H2_ROOM}>{t('guide.outroTitle')}</h2>
          <div className="-mt-7">
            <DownloadButton location="guide" />
          </div>
          <NextLinks
            links={[
              { href: PAGES.useCases[lang], label: t('nav.casos') },
              { href: PAGES.features[lang], label: t('nav.funciones') },
              { href: productPath('compare', lang), label: t('productPages.compare.crumb') },
            ]}
          />
        </Section>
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
