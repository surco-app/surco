import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import {
  type Block,
  imageOf,
  PRODUCT_PAGES,
  type ProductPageId,
  productAlternates,
  productCopy,
  relatedLinks,
} from '../lib/productPages'
import { SCROLL_HOME } from '../lib/scrollHomeCopy'
import DownloadButton from './DownloadButton'
import Footer from './Footer'
import Header from './Header'
import Picture, { DIR, spectrum, twoSizes } from './Picture'
import ScrollProgress from './ScrollProgress'

const WRAP = 'mx-auto w-full max-w-[1320px] px-[clamp(20px,4vw,56px)]'
const H1 =
  'text-[clamp(2.35rem,5.4vw,5rem)] leading-none font-semibold tracking-[-0.045em] text-balance'
const H2 =
  'text-[clamp(1.75rem,2.9vw,2.6rem)] leading-[1.06] font-semibold tracking-[-0.032em] text-balance'
const H2_ROOM =
  'max-w-[16em] text-[clamp(2rem,4.4vw,4.1rem)] leading-[1.02] font-semibold tracking-[-0.038em] text-balance'
const H3 = 'text-lg leading-snug font-semibold tracking-[-0.015em]'
const TEXT = 'text-[17px] leading-relaxed text-pretty text-muted'
const SHOT = 'h-auto w-full rounded-[10px] ring-1 ring-line sm:rounded-[14px]'

const TONE = { danger: 'text-red', warn: 'text-amber', neutral: 'text-fg' } as const

// How much of what it promises each kind of file really holds: 17 of 22 kHz, 11 of 22, a cut at
// 16 with rebuilt highs over it, 22 of 48, and 16 of 24 bits drawn one by one.
const FILL = [
  { height: '77%', background: 'currentColor' },
  { height: '50%', background: 'currentColor' },
  { height: '73%', background: 'currentColor' },
  { height: '46%', background: 'currentColor' },
  {
    height: '66.67%',
    background:
      'repeating-linear-gradient(to top, currentColor 0 calc(100% / 16 - 3px), transparent 0 calc(100% / 16))',
  },
]
const REBUILT = 'repeating-linear-gradient(135deg, currentColor 0 2px, transparent 2px 9px)'

function Section({
  room,
  first,
  children,
}: {
  room?: boolean
  first?: boolean
  children: ReactNode
}) {
  return (
    <section
      className={`${room ? 'room' : ''} ${first ? '' : 'pt-[clamp(56px,9vh,104px)]'} pb-[clamp(56px,9vh,104px)]`}
    >
      <div className={`${WRAP} grid gap-[clamp(24px,4vh,40px)]`}>{children}</div>
    </section>
  )
}

function Title({ title, lede }: { title: string; lede?: string }) {
  return (
    <div className="grid gap-3">
      <h2 className={H2}>{title}</h2>
      {lede && <p className={`max-w-[42em] ${TEXT}`}>{lede}</p>}
    </div>
  )
}

function Spectra({ title, lede }: { title: string; lede: string }) {
  const { i18n } = useTranslation()
  const copy = SCROLL_HOME[i18n.language as Language]?.quality
  const pair = useRef<HTMLDivElement>(null)
  const [drawn, setDrawn] = useState(false)

  useEffect(() => {
    const el = pair.current
    if (!el) return
    let gone = false
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        io.disconnect()
        // Uncovered before they load, the pictures would pop in after their own animation. One
        // that fails must not take the verdicts with it.
        const pictures = [...el.querySelectorAll<HTMLImageElement>('picture > img')]
        Promise.allSettled(pictures.map((picture) => picture.decode())).then(() => {
          if (!gone) setDrawn(true)
        })
      },
      // By its top edge and not by a share of it: zoomed in, the pair is taller than the screen.
      { threshold: 0, rootMargin: '0px 0px -35% 0px' },
    )
    io.observe(el)
    return () => {
      gone = true
      io.disconnect()
    }
  }, [])

  if (!copy) return null
  const tracks = [
    {
      name: 'fake',
      alt: copy.fakeAlt,
      cover: 'masterboy',
      track: 'Feel The Heat Of The Night',
      verdict: copy.fake,
      made: copy.made,
    },
    {
      name: 'real',
      alt: copy.realAlt,
      cover: 'sonoro',
      track: 'Get Up & Dance (Long Version)',
      verdict: copy.real,
    },
  ]
  return (
    <>
      <div
        ref={pair}
        data-testid="spectra"
        data-drawn={drawn ? '' : undefined}
        className="spectra grid grid-cols-2 gap-[clamp(10px,2vw,28px)]"
      >
        {tracks.map(({ name, alt, cover, track, verdict, made }) => (
          <figure key={name}>
            <div className="relative h-[clamp(260px,58vh,620px)] overflow-hidden mix-blend-lighten">
              <Picture
                name={`spectrum/${name}`}
                srcSet={spectrum(name)}
                alt={alt}
                width={5120}
                height={1440}
                className="[&>img]:size-full"
              />
              {made && (
                <p className="cut absolute inset-x-0 top-[22.9%] border-t-2 border-red">
                  <b className="absolute bottom-2 text-[clamp(1.1rem,2.2vw,2rem)] leading-none font-semibold tracking-[-0.02em] text-red">
                    {copy.wall}
                  </b>
                </p>
              )}
            </div>
            <figcaption className="mt-4 flex gap-3.5 leading-snug max-sm:flex-col">
              <img
                src={`${DIR}/covers/${cover}.webp`}
                alt=""
                width={48}
                height={48}
                loading="lazy"
                className="size-12 flex-none rounded-md object-cover"
              />
              <span>
                <b className="block font-medium">{track}</b>
                <span className="verdict block">
                  <span className={made ? 'text-red' : 'text-green'}>{verdict}</span>
                  {made && <small className="block text-sm text-muted">{made}</small>}
                </span>
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
      <div className="grid gap-x-16 gap-y-3.5 lg:grid-cols-[1fr_1.4fr]">
        <h2 className={H2}>{title}</h2>
        <p className={TEXT}>{lede}</p>
      </div>
    </>
  )
}

function Card({ block }: { block: Extract<Block, { kind: 'rows' }> }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="grid items-center gap-x-[clamp(32px,7vw,120px)] gap-y-10 lg:grid-cols-[1.1fr_1fr]">
      <div>
        <h2 className={H2}>{block.title}</h2>
        <dl className="mt-[clamp(28px,5vh,52px)] grid gap-7">
          {block.items.map((item) => (
            <div key={item.title}>
              <dt className={H3}>{item.title}</dt>
              <dd className={`mt-1 max-w-[30em] ${TEXT}`}>{item.text}</dd>
            </div>
          ))}
        </dl>
      </div>
      <Picture
        name={`${i18n.language}/ficha`}
        alt={t('productPages.common.cardAlt')}
        width={1214}
        height={1692}
        className="max-w-[560px] lg:justify-self-end [&>img]:h-auto [&>img]:w-full [&>img]:rounded-[14px] [&>img]:ring-1 [&>img]:ring-line"
      />
    </div>
  )
}

function BlockBody({ block }: { block: Block }) {
  const { t, i18n } = useTranslation()
  switch (block.kind) {
    case 'spectra':
      return <Spectra title={block.title} lede={block.lede} />
    case 'verdicts':
      return (
        <>
          <Title title={block.title} lede={block.lede} />
          <ul className="grid gap-5 md:grid-cols-5 md:gap-[clamp(16px,2.6vw,40px)]">
            {block.items.map((item, i) => (
              <li
                key={item.title}
                data-testid="verdict"
                data-tone={item.tone}
                className={`max-md:grid max-md:grid-cols-[88px_minmax(0,1fr)] max-md:items-center max-md:gap-5 ${TONE[item.tone]}`}
              >
                <div
                  aria-hidden="true"
                  className="relative h-[116px] overflow-hidden rounded-[10px] border-[1.5px] border-faint md:h-[clamp(200px,34vh,320px)]"
                  style={item.tone === 'warn' ? { background: REBUILT } : undefined}
                >
                  <i className="absolute inset-x-0 bottom-0" style={FILL[i]} />
                </div>
                <div className="leading-snug md:mt-4">
                  <h3 className={`${H3} text-fg`}>{item.title}</h3>
                  <p className="mt-1 font-medium">{item.measure}</p>
                  <p className="mt-0.5 text-muted">{item.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </>
      )
    case 'steps':
      return (
        <>
          <Title title={block.title} />
          <ol className="grid gap-x-[clamp(24px,4vw,64px)] gap-y-5 md:grid-cols-3">
            {block.items.map((step) => (
              <li key={step.title}>
                <h3 className={H3}>{step.title}</h3>
                <p className={`mt-1 ${TEXT}`}>{step.text}</p>
              </li>
            ))}
          </ol>
        </>
      )
    case 'rows':
    case 'list':
      return (
        <>
          <Title title={block.title} lede={'lede' in block ? block.lede : undefined} />
          <dl
            className={`grid gap-x-[clamp(28px,5vw,80px)] gap-y-9 md:grid-cols-2 ${
              block.items.length % 2 ? 'lg:grid-cols-3' : ''
            } ${block.items.length % 3 ? '' : 'lg:grid-cols-3'}`}
          >
            {block.items.map((item) => (
              <div key={item.title}>
                <dt className={H3}>{item.title}</dt>
                <dd className={`mt-1 ${TEXT}`}>{item.text}</dd>
              </div>
            ))}
          </dl>
        </>
      )
    case 'compare':
      return (
        <>
          <Title title={block.title} />
          <table className="w-full table-fixed text-left leading-snug max-sm:block">
            <thead className="max-sm:hidden">
              <tr className="align-bottom text-[15px] text-muted">
                <th className="pb-3.5">
                  <span className="sr-only">{t('productPages.common.feature')}</span>
                </th>
                {block.products.map((product, i) => (
                  <th
                    key={product}
                    scope="col"
                    className={`pr-5 pb-3.5 ${i ? 'font-normal' : 'text-[17px] font-semibold text-fg'}`}
                  >
                    {product}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {block.rows.map((row) => (
                <tr
                  key={row.label}
                  className="border-t border-line align-top text-muted max-sm:block max-sm:py-4"
                >
                  <th
                    scope="row"
                    className="py-4 pr-5 font-normal max-sm:block max-sm:pt-0 max-sm:pb-2 max-sm:font-semibold max-sm:text-fg"
                  >
                    {row.label}
                  </th>
                  {row.cells.map((cell, i) => (
                    <td
                      key={block.products[i]}
                      className={`py-4 pr-5 max-sm:grid max-sm:grid-cols-[8.4em_minmax(0,1fr)] max-sm:gap-3 max-sm:py-1 max-sm:pr-0 ${i ? '' : 'font-medium text-fg'}`}
                    >
                      <span data-testid="answer-of" className="sm:hidden">
                        {block.products[i]}
                      </span>
                      <span className="min-w-0 hyphens-auto wrap-break-word [hyphenate-limit-chars:14]">
                        {cell}
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )
    case 'shot': {
      const image = imageOf(block.image, i18n.language as Language)
      return (
        <>
          <Title title={block.title} lede={block.lede} />
          <figure>
            <img
              src={image.src}
              alt={block.alt}
              width={image.width}
              height={image.height}
              loading="lazy"
              className={SHOT}
            />
            <figcaption className={`mt-5 ${TEXT}`}>{block.caption}</figcaption>
          </figure>
        </>
      )
    }
  }
}

function Shot({ kind, alt, eager }: { kind: 'verdict' | 'app'; alt: string; eager?: boolean }) {
  const lang = useTranslation().i18n.language
  const className =
    '[&>img]:h-auto [&>img]:w-full [&>img]:rounded-[10px] [&>img]:ring-1 [&>img]:ring-line sm:[&>img]:rounded-[14px]'
  return kind === 'app' ? (
    <Picture
      name={`${lang}/first`}
      srcSet={twoSizes(`${lang}/first`)}
      alt={alt}
      width={2160}
      height={1341}
      eager={eager}
      className={className}
    />
  ) : (
    <Picture
      name={`${lang}/veredicto`}
      srcSet={`${DIR}/${lang}/veredicto-1200.avif 1200w, ${DIR}/${lang}/veredicto.avif 2400w`}
      phone={{ name: `${lang}/veredicto-movil`, width: 1080, height: 1047 }}
      alt={alt}
      width={2400}
      height={1490}
      eager={eager}
      className={className}
    />
  )
}

export default function ProductPage({ id }: { id: ProductPageId }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language as Language
  const page = productCopy(t, id)
  const { shot, shotAfter, card } = PRODUCT_PAGES[id]
  const inRoom = (i: number) => page.blocks[i]?.kind === 'spectra' || i === card
  const shotRoom = (
    <Section room>
      {page.shotTitle && <h2 className={H2_ROOM}>{page.shotTitle}</h2>}
      <Shot kind={shot} alt={page.shotAlt} eager={shotAfter === undefined} />
      <p className={TEXT}>{page.shotCaption}</p>
    </Section>
  )
  // A step is explained by the window it happens in, so there the two share a section.
  const shotInside = (i: number) => i === shotAfter && page.blocks[i].kind === 'steps'

  return (
    <div className="wide min-h-screen bg-bg text-fg antialiased">
      <ScrollProgress />
      <Header alternates={productAlternates(id)} />

      <main id="main" className="relative">
        <div
          className={`${WRAP} grid gap-x-[clamp(32px,6vw,96px)] gap-y-6 py-[clamp(36px,6vh,72px)] lg:grid-cols-[1.25fr_1fr]`}
        >
          <h1 className={H1}>{page.h1}</h1>
          <div>
            <p className="max-w-[34em] text-[clamp(1.08rem,1.4vw,1.25rem)] leading-normal text-pretty text-muted lg:pt-2">
              {page.lede}
            </p>
            <div id="hero-download">
              <DownloadButton location="product-hero" note={t('productPages.common.note')} />
            </div>
          </div>
        </div>

        {shotAfter === undefined && shotRoom}

        {page.blocks.map((block, i) => (
          <div key={block.title}>
            <Section
              room={inRoom(i)}
              first={
                !inRoom(i) && (i ? !inRoom(i - 1) && i - 1 !== shotAfter : shotAfter !== undefined)
              }
            >
              {i === card && block.kind === 'rows' ? (
                <Card block={block} />
              ) : (
                <BlockBody block={block} />
              )}
              {shotInside(i) && <Shot kind={shot} alt={page.shotAlt} />}
              {'footnote' in block && block.footnote && (
                <p className="max-w-[60em] text-sm text-faint">{block.footnote}</p>
              )}
            </Section>
            {i === shotAfter && !shotInside(i) && shotRoom}
          </div>
        ))}

        <Section first={!inRoom(page.blocks.length - 1)}>
          <div className="grid gap-x-[clamp(32px,6vw,96px)] gap-y-6 lg:grid-cols-[1fr_1.7fr]">
            <h2 className={H2}>{t('faq.kicker')}</h2>
            <div className="border-t border-line">
              {page.faq.map((item) => (
                <details key={item.q} className="group border-b border-line py-4">
                  <summary className="-my-4 flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-[17px] font-medium text-fg transition-colors hover:text-blue [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <span
                      className="font-mono text-lg leading-none text-blue transition-transform duration-200 group-open:rotate-45"
                      aria-hidden="true"
                    >
                      +
                    </span>
                  </summary>
                  <p className={`mt-3 max-w-[44em] ${TEXT}`}>{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </Section>

        <Section room>
          <h2 className={H2_ROOM}>{page.closing}</h2>
          <div className="-mt-7">
            <DownloadButton location="product-closing" />
          </div>
          <ul className="flex flex-wrap gap-x-7 gap-y-1 font-medium">
            {relatedLinks(id, lang, page.related).map((link) => (
              <li key={link.href}>
                <a
                  href={link.href}
                  className="inline-block py-2.5 text-muted transition-colors hover:text-blue"
                >
                  {link.label} →
                </a>
              </li>
            ))}
          </ul>
        </Section>
      </main>

      <Footer />
    </div>
  )
}
