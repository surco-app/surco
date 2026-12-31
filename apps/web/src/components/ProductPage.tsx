import { useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import { guideShot } from '../lib/guideShot'
import {
  type Block,
  imageOf,
  PRODUCT_PAGES,
  type ProductPageId,
  productAlternates,
  productCopy,
  relatedLinks,
} from '../lib/productPages'
import { SPECTRUM_ANCHOR } from '../lib/tools'
import DownloadButton from './DownloadButton'
import Footer from './Footer'
import Header from './Header'
import NextLinks from './NextLinks'
import OwnSpectrum from './OwnSpectrum'
import Picture, { DIR, twoSizes } from './Picture'
import Questions from './Questions'
import ScrollProgress from './ScrollProgress'
import SectionIndex, { Anchored } from './SectionIndex'
import Spectra from './Spectra'
import ToolLink from './ToolLink'
import { H1, H2, H2_ROOM, H3, Section, TEXT, WRAP } from './Wide'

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

function Title({ title, lede }: { title: string; lede?: string }) {
  return (
    <div className="grid gap-3">
      <h2 className={H2}>{title}</h2>
      {lede && <p className={`max-w-[42em] ${TEXT}`}>{lede}</p>}
    </div>
  )
}

// The guide already says in every language what each of its pictures shows.
function GuidePicture({ id, className }: { id: string; className: string }) {
  const { t, i18n } = useTranslation()
  const sections = t('guide.sections', { returnObjects: true }) as {
    id: string
    shotCaption: string
  }[]
  return (
    <img
      {...guideShot(`${id}-${i18n.language}.webp`)}
      alt={sections.find((section) => section.id === id)?.shotCaption}
      loading="lazy"
      className={`${SHOT} ${className}`}
    />
  )
}

function Card({
  block,
  shot,
}: {
  block: Extract<Block, { kind: 'rows' }>
  shot?: 'album' | 'convertir'
}) {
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
      {shot ? (
        <GuidePicture id={shot} className="max-w-[560px] lg:justify-self-end" />
      ) : (
        <Picture
          name={`${i18n.language}/ficha`}
          alt={t('productPages.common.cardAlt')}
          width={1214}
          height={1692}
          className="max-w-[560px] lg:justify-self-end [&>img]:h-auto [&>img]:w-full [&>img]:rounded-[14px] [&>img]:ring-1 [&>img]:ring-line"
        />
      )}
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
        <div className="grid items-center gap-x-[clamp(32px,7vw,120px)] gap-y-9 lg:grid-cols-2">
          <div>
            <Title title={block.title} lede={block.lede} />
            <p className={`mt-5 max-w-[42em] ${TEXT}`}>{block.caption}</p>
          </div>
          <img {...image} alt={block.alt} loading="lazy" className={SHOT} />
        </div>
      )
    }
  }
}

function Shot({
  kind,
  alt,
  eager,
}: {
  kind: 'verdict' | 'app' | 'spectrum'
  alt: string
  eager?: boolean
}) {
  const lang = useTranslation().i18n.language
  const className =
    '[&>img]:h-auto [&>img]:w-full [&>img]:rounded-[10px] [&>img]:ring-1 [&>img]:ring-line sm:[&>img]:rounded-[14px]'
  if (kind === 'spectrum') return <GuidePicture id="calidad" className="max-w-[860px]" />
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
  const { shot, shotAfter, card, cardShot, tryIt, sections } = PRODUCT_PAGES[id]
  const inRoom = (i: number) => page.blocks[i]?.kind === 'spectra' || i === card
  const index =
    sections &&
    [
      ...sections.flatMap((section, i) =>
        tryIt && page.blocks[i].kind === 'spectra' ? [section, SPECTRUM_ANCHOR] : [section],
      ),
      'faq',
    ].map((section) => ({ id: section, label: t(`wayAround.index.${section}`) }))
  // Joined to the section above, unless that is the index, whose line needs air under it.
  const joins = (i: number) =>
    !inRoom(i) && (i ? !inRoom(i - 1) && i - 1 !== shotAfter : shotAfter !== undefined && !index)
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

        {index && <SectionIndex sections={index} />}

        {shotAfter === undefined && shotRoom}

        {page.blocks.map((block, i) => (
          <div key={block.title}>
            <Anchored id={sections?.[i]} close={joins(i)}>
              <Section room={inRoom(i)} first={joins(i)}>
                {i === card && block.kind === 'rows' ? (
                  <Card block={block} shot={cardShot} />
                ) : (
                  <BlockBody block={block} />
                )}
                {shotInside(i) && <Shot kind={shot} alt={page.shotAlt} />}
                {'footnote' in block && block.footnote && (
                  <p className="max-w-[60em] text-sm text-faint">{block.footnote}</p>
                )}
                {block.kind === 'spectra' && !tryIt && <ToolLink to="spectrum" />}
              </Section>
            </Anchored>
            {tryIt && block.kind === 'spectra' && (
              <Anchored id={SPECTRUM_ANCHOR} close>
                <Section room first>
                  <OwnSpectrum />
                </Section>
              </Anchored>
            )}
            {i === shotAfter && !shotInside(i) && shotRoom}
          </div>
        ))}

        <Anchored id="faq" close={!inRoom(page.blocks.length - 1)}>
          <Section first={!inRoom(page.blocks.length - 1)}>
            <Questions title={t('faq.kicker')} items={page.faq} />
          </Section>
        </Anchored>

        <Section room>
          <h2 className={H2_ROOM}>{page.closing}</h2>
          <div className="-mt-7">
            <DownloadButton location="product-closing" />
          </div>
          <NextLinks links={relatedLinks(id, lang, page.related)} />
        </Section>
      </main>

      <Footer />
    </div>
  )
}
