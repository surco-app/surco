import { useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import { HOME } from '../lib/nav'
import {
  type Block,
  imageOf,
  PRODUCT_PAGES,
  type ProductPageId,
  productAlternates,
  productCopy,
  relatedLinks,
} from '../lib/productPages'
import { Spectrum } from './ConvertPage'
import DownloadButton from './DownloadButton'
import Footer from './Footer'
import Header from './Header'
import Reveal from './Reveal'
import ScrollProgress from './ScrollProgress'
import SpectrumDuotone from './SpectrumDuotone'

const TONE = { danger: 'bg-red', warn: 'bg-amber', neutral: 'bg-faint' } as const

function BlockBody({ block }: { block: Block }) {
  const { t, i18n } = useTranslation()
  switch (block.kind) {
    case 'spectra':
      return (
        <>
          <SpectrumDuotone />
          <div className="mt-8 grid gap-4 md:grid-cols-2">
            <Spectrum
              src="/spectrum/lossless-real.jpg"
              alt={t('home.quality.goodAlt')}
              badge={t('home.quality.goodBadge')}
              good
            />
            <Spectrum
              src="/spectrum/lossless-fake.jpg"
              alt={t('home.quality.fakeAlt')}
              badge={t('home.quality.fakeBadge')}
            />
          </div>
        </>
      )
    case 'steps':
      return (
        <>
          <ol className="mt-8 grid gap-8 md:grid-cols-3 md:gap-10">
            {block.items.map((step, i) => (
              <li key={step.title}>
                <p className="font-mono text-sm text-blue">{i + 1}</p>
                <h3 className="mt-2 font-semibold">{step.title}</h3>
                <p className="mt-1.5 leading-relaxed text-muted">{step.text}</p>
              </li>
            ))}
          </ol>
          {block.footnote && <p className="mt-8 text-sm text-faint">{block.footnote}</p>}
        </>
      )
    case 'rows':
      return (
        <dl className="mt-8 border-b border-line">
          {block.items.map((item) => (
            <div
              key={item.title}
              className="grid gap-1 border-t border-line py-4 sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-6"
            >
              <dt className="font-semibold">{item.title}</dt>
              <dd className="leading-relaxed text-muted">{item.text}</dd>
            </div>
          ))}
        </dl>
      )
    case 'list':
      return (
        <ul className="mt-8 border-b border-line">
          {block.items.map((item) => (
            <li
              key={item.title}
              className="flex items-baseline gap-3.5 border-t border-line py-3.5"
            >
              <span
                aria-hidden="true"
                className={`size-2 flex-none -translate-y-px rounded-full ${TONE[item.tone]}`}
              />
              <span>
                <b className="font-semibold">{item.title}</b>{' '}
                <span className="text-muted">{item.text}</span>
              </span>
            </li>
          ))}
        </ul>
      )
    case 'compare':
      return (
        <>
          {/* biome-ignore lint/a11y/useSemanticElements: a <section> would trip noNoninteractiveTabindex, and the scrollable table needs its tab stop */}
          <div
            role="region"
            aria-label={block.products.join(', ')}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region is unreachable by keyboard without a tab stop (WCAG 2.1.1)
            tabIndex={0}
            className="mt-8 overflow-x-auto"
          >
            <table className="w-full border-collapse text-left text-sm sm:text-base">
              <thead>
                <tr className="text-sm text-faint">
                  <th className="sticky left-0 bg-bg py-2.5 pr-4 font-medium">
                    <span className="sr-only">{t('productPages.common.feature')}</span>
                  </th>
                  {block.products.map((product, i) => (
                    <th
                      key={product}
                      className={`px-4 py-2.5 ${i === 0 ? 'font-semibold text-fg' : 'font-medium'}`}
                    >
                      {product}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row) => (
                  <tr key={row.label} className="border-t border-line align-top last:border-b">
                    <th
                      scope="row"
                      className="sticky left-0 bg-bg py-3 pr-4 font-normal text-muted"
                    >
                      {row.label}
                    </th>
                    {row.cells.map((cell, i) => (
                      <td key={block.products[i]} className="min-w-36 px-4 py-3">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {block.footnote && <p className="mt-4 text-sm text-faint">{block.footnote}</p>}
        </>
      )
    case 'shot': {
      const image = imageOf(block.image, i18n.language as Language)
      return (
        <figure className="mt-8">
          <img
            src={image.src}
            alt={block.alt}
            width={image.width}
            height={image.height}
            loading="lazy"
            className="w-full rounded-xl"
          />
          <figcaption className="mt-4 text-sm text-faint">{block.caption}</figcaption>
        </figure>
      )
    }
  }
}

export default function ProductPage({ id }: { id: ProductPageId }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language as Language
  const page = productCopy(t, id)
  const shot = imageOf(PRODUCT_PAGES[id].image, lang)

  return (
    <div className="min-h-screen bg-bg text-fg antialiased">
      <ScrollProgress />
      <Header alternates={productAlternates(id)} />

      <main id="main" className="relative mx-auto max-w-6xl px-6 sm:px-10">
        <nav aria-label="Breadcrumb" className="pt-6 text-sm text-faint">
          <a href={HOME[lang]} className="transition-colors hover:text-blue">
            {t('productPages.common.home')}
          </a>{' '}
          <span aria-hidden="true">›</span> <span className="text-subtle">{page.crumb}</span>
        </nav>

        <section className="pt-10 pb-16 text-center sm:pt-12">
          <Reveal eager>
            <h1 className="mx-auto max-w-2xl text-4xl leading-[1.05] font-semibold tracking-tight text-balance sm:text-5xl">
              {page.h1}
            </h1>
            <p className="mx-auto mt-6 max-w-xl text-lg text-pretty text-muted">{page.lede}</p>
            <div id="hero-download">
              <DownloadButton location="product-hero" note={t('productPages.common.note')} center />
            </div>
          </Reveal>
          <Reveal eager delay={120}>
            <figure className="mx-auto mt-12 max-w-5xl">
              <img
                src={shot.src}
                alt={page.shotAlt}
                width={shot.width}
                height={shot.height}
                className="w-full rounded-xl"
              />
              <figcaption className="mt-4 text-sm text-faint">{page.shotCaption}</figcaption>
            </figure>
          </Reveal>
        </section>

        {page.blocks.map((block) => (
          <section key={block.title} className="border-t border-line py-16 sm:py-20">
            <h2 className="text-2xl font-semibold tracking-tight text-balance">{block.title}</h2>
            {'lede' in block && block.lede && (
              <p className="mt-4 max-w-2xl leading-relaxed text-muted">{block.lede}</p>
            )}
            <BlockBody block={block} />
          </section>
        ))}

        <section className="border-t border-line py-16 sm:py-20">
          <h2 className="text-2xl font-semibold tracking-tight text-balance">{t('faq.kicker')}</h2>
          <div className="mt-6 max-w-3xl">
            {page.faq.map((item) => (
              <details key={item.q} className="group border-b border-line py-4">
                <summary className="-my-4 flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-medium text-fg transition-colors hover:text-blue [&::-webkit-details-marker]:hidden">
                  {item.q}
                  <span
                    className="font-mono text-lg leading-none text-blue transition-transform duration-200 group-open:rotate-45"
                    aria-hidden="true"
                  >
                    +
                  </span>
                </summary>
                <p className="mt-3 leading-relaxed text-pretty text-muted">{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="border-t border-line py-20 text-center sm:py-24">
          <h2 className="mx-auto max-w-xl text-2xl font-semibold tracking-tight text-balance">
            {page.closing}
          </h2>
          <div className="flex flex-col items-center">
            <DownloadButton location="product-closing" center />
          </div>
          <ul className="mt-10 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm">
            {relatedLinks(id, lang, page.related).map((link) => (
              <li key={link.href}>
                <a
                  href={link.href}
                  className="font-medium text-muted transition-colors hover:text-blue"
                >
                  {link.label} →
                </a>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <Footer />
    </div>
  )
}
