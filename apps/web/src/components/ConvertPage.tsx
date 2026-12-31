import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import {
  convertShots,
  INPUT_FORMATS,
  OUTPUT_FORMATS,
  otherConversions,
  type ConvertPage as Page,
} from '../lib/convertPages'
import { guideShot } from '../lib/guideShot'
import { PAGES } from '../lib/nav'
import DownloadButton from './DownloadButton'
import Footer from './Footer'
import Header from './Header'
import Picture from './Picture'
import Questions from './Questions'
import ScrollProgress from './ScrollProgress'
import SectionIndex, { Anchored } from './SectionIndex'
import Spectra from './Spectra'
import ToolLink from './ToolLink'
import { H1, H2, H2_ROOM, H3, LEDE, Section, TEXT, WRAP } from './Wide'

type Row = { what: string; result: string; how: string }
type Item = { title: string; text: string }
type Qa = { q: string; a: string }

const SECTIONS = ['carry', 'steps', 'quality', 'formats', 'faq'] as const

const CARD = 'h-auto w-full rounded-[10px] ring-1 ring-line sm:rounded-[14px]'

// Each picture is cut to the corner its step happens in: the first tracks, the menu open over
// the button, the line that says it is done.
const CORNER = ['object-left-top', 'object-left', 'object-left-bottom']

function Formats({ label, formats }: { label: string; formats: string[] }) {
  return (
    <div className="grid gap-2 border-t border-line pt-5">
      <h2 className={H3}>{label}</h2>
      <p className="text-[clamp(1.6rem,3.6vw,3.2rem)] leading-[1.12] font-semibold tracking-[-0.035em] text-muted">
        {formats.join(' ')}
      </p>
    </div>
  )
}

// Covers its whole row, so on a phone the tap lands anywhere on it. Wider screens have room for
// every reason and never show it. Without scripts nothing could open, so nothing is folded.
function Fold({
  label,
  open,
  onToggle,
  className,
}: {
  label: string
  open: boolean
  onToggle: () => void
  className: string
}) {
  return (
    <button
      type="button"
      data-testid="convert-fold"
      aria-label={label}
      aria-expanded={open}
      onClick={onToggle}
      className={`absolute inset-0 flex cursor-pointer items-start justify-end pt-5 [@media(scripting:none)]:hidden ${className}`}
    >
      <span
        aria-hidden="true"
        className={`font-mono text-lg leading-none font-normal text-blue transition-transform duration-200 ${open ? 'rotate-45' : ''}`}
      >
        +
      </span>
    </button>
  )
}

export default function ConvertPage({ page }: { page: Page }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language as Language
  const rows = t(`${page}.carry.rows`, { returnObjects: true }) as Row[]
  const reasons = t(`${page}.why.items`, { returnObjects: true }) as Item[]
  const steps = t(`${page}.steps.items`, { returnObjects: true }) as Item[]
  const faq = t(`${page}.faq.items`, { returnObjects: true }) as Qa[]
  const shots = convertShots(page)
  const [unfolded, setUnfolded] = useState<string[]>([])
  const toggle = (id: string) =>
    setUnfolded((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]))

  return (
    <div className="wide min-h-screen bg-bg text-fg antialiased">
      <ScrollProgress />

      <Header page={page} />

      <main id="main" className="relative">
        <div
          className={`${WRAP} grid items-center gap-x-[clamp(32px,7vw,120px)] gap-y-10 py-[clamp(36px,6vh,72px)] lg:grid-cols-[1.15fr_1fr]`}
        >
          <div>
            <h1 className={H1}>
              {t(`${page}.h1a`)} {t(`${page}.h1b`)}
            </h1>
            <p className={`mt-6 ${LEDE}`}>{t(`${page}.lede`)}</p>
            <div id="hero-download">
              <DownloadButton location="convert-hero" note={t(`${page}.note`)} />
            </div>
          </div>
          <div className="w-full max-w-[500px] lg:justify-self-end">
            {shots.done === 'exportarmp' ? (
              <img
                {...guideShot(`fichamp-${lang}.webp`)}
                alt={t('convert.cardAltMp3')}
                className={CARD}
              />
            ) : (
              <Picture
                name={`${lang}/ficha`}
                alt={t('productPages.common.cardAlt')}
                width={1214}
                height={1692}
                eager
                className="[&>img]:h-auto [&>img]:w-full [&>img]:rounded-[10px] [&>img]:ring-1 [&>img]:ring-line sm:[&>img]:rounded-[14px]"
              />
            )}
          </div>
        </div>

        <SectionIndex
          sections={SECTIONS.map((id) => ({ id, label: t(`wayAround.index.${id}`) }))}
        />

        {page === 'convert' && (
          <Section>
            <Formats label={t('convert.example.in')} formats={INPUT_FORMATS} />
            <Formats label={t('convert.example.out')} formats={OUTPUT_FORMATS} />
          </Section>
        )}

        <Anchored id="carry" close={page === 'convert'}>
          <Section first={page === 'convert'}>
            <div className="grid gap-3">
              <h2 className={H2}>{t(`${page}.carry.title`)}</h2>
              <p className={`max-w-[42em] ${TEXT}`}>{t(`${page}.carry.lede`)}</p>
            </div>
            <table className="w-full border-b border-line text-left max-lg:block">
              <thead className="sr-only">
                <tr>
                  <th>{t(`${page}.carry.head.what`)}</th>
                  <th>{t(`${page}.carry.head.result`)}</th>
                  <th>{t(`${page}.carry.head.how`)}</th>
                </tr>
              </thead>
              <tbody className="max-lg:block">
                {rows.map((row) => (
                  <tr
                    key={row.what}
                    className="border-t border-line align-baseline max-lg:relative max-lg:grid max-lg:gap-1 max-lg:py-4 lg:[&>*]:py-[clamp(20px,3vh,30px)] lg:[&>*]:pr-10"
                  >
                    <th
                      scope="row"
                      className="text-[clamp(1.25rem,1.9vw,1.65rem)] leading-tight font-semibold tracking-[-0.024em] max-lg:pr-10 lg:w-[30%]"
                    >
                      {row.what}
                      <Fold
                        label={row.what}
                        open={unfolded.includes(row.what)}
                        onToggle={() => toggle(row.what)}
                        className="lg:hidden"
                      />
                    </th>
                    <td className="text-[clamp(1.1rem,1.5vw,1.3rem)] leading-snug font-medium tracking-[-0.015em] text-green max-lg:pr-10 lg:w-[25%]">
                      {row.result}
                    </td>
                    <td
                      className={`${TEXT} max-lg:pr-10 ${unfolded.includes(row.what) ? '' : 'max-lg:[@media(scripting:enabled)]:hidden'}`}
                    >
                      {row.how}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        </Anchored>

        <Anchored id="steps" close>
          <Section first>
            <h2 className={H2}>{t(`${page}.steps.title`)}</h2>
            {/* Side by side on a phone too: stacked, the three pictures were two screens on their
              own. The next one peeks in to say there is more. */}
            <ol className="gap-x-[clamp(24px,3vw,48px)] max-md:-mx-[clamp(20px,4vw,56px)] max-md:flex max-md:min-w-0 max-md:snap-x max-md:snap-mandatory max-md:scroll-px-[clamp(20px,4vw,56px)] max-md:gap-x-4 max-md:overflow-x-auto max-md:px-[clamp(20px,4vw,56px)] max-md:py-px max-md:[scrollbar-width:none] md:grid md:grid-cols-3">
              {steps.map((step, i) => (
                <li
                  key={step.title}
                  data-testid="convert-step"
                  className="max-md:w-[82%] max-md:flex-none max-md:snap-start"
                >
                  <div className="mb-5 aspect-[6/5] overflow-hidden rounded-[10px] ring-1 ring-line sm:rounded-[14px]">
                    <img
                      {...guideShot(`${[shots.drop, shots.pick, shots.done][i]}-${lang}.webp`)}
                      alt=""
                      loading="lazy"
                      className={`size-full object-cover ${CORNER[i]}`}
                    />
                  </div>
                  <h3 className={H3}>{step.title}</h3>
                  <p className={`mt-1.5 max-w-[32em] ${TEXT}`}>{step.text}</p>
                </li>
              ))}
            </ol>
            <a
              href={PAGES.guide[lang]}
              className="inline-block justify-self-start py-2.5 font-medium text-blue"
            >
              {t(`${page}.steps.guide`)} →
            </a>
          </Section>
        </Anchored>

        <Anchored id="quality">
          <Section room>
            <Spectra title={t(`${page}.quality.title`)} lede={t(`${page}.quality.lede`)} />
            <ToolLink to="spectrum" />
          </Section>
        </Anchored>

        <Anchored id="formats">
          <Section>
            <h2 className={H2}>{t(`${page}.why.title`)}</h2>
            <ul className="grid gap-x-[clamp(24px,3vw,48px)] max-md:border-b max-md:border-line md:grid-cols-3">
              {reasons.map((reason) => (
                <li
                  key={reason.title}
                  className="max-md:relative max-md:border-t max-md:border-line max-md:py-4 max-md:pr-10"
                >
                  <h3 className={H3}>{reason.title}</h3>
                  <Fold
                    label={reason.title}
                    open={unfolded.includes(reason.title)}
                    onToggle={() => toggle(reason.title)}
                    className="md:hidden"
                  />
                  <p
                    className={`mt-1.5 max-w-[32em] ${TEXT} ${unfolded.includes(reason.title) ? '' : 'max-md:[@media(scripting:enabled)]:hidden'}`}
                  >
                    {reason.text}
                  </p>
                </li>
              ))}
            </ul>
          </Section>
        </Anchored>

        <Anchored id="faq" close>
          <Section first>
            <Questions title={t(`${page}.faq.title`)} items={faq} />
          </Section>
        </Anchored>

        <Section room>
          <h2 className={H2_ROOM}>{t(`${page}.outro.title`)}</h2>
          <p className={`max-w-[42em] ${TEXT}`}>{t(`${page}.outro.lede`)}</p>
          <div className="-mt-7">
            <DownloadButton location="convert-closing" />
          </div>
          <nav aria-label={t('footer.convertMore')}>
            <ul className="flex flex-wrap gap-x-7 gap-y-1 font-medium">
              {otherConversions(page).map((other) => (
                <li key={other}>
                  <a
                    href={PAGES[other][lang]}
                    data-testid={`convert-link-${other}`}
                    className="inline-block py-2.5 text-muted transition-colors hover:text-blue"
                  >
                    {t(`footer.${other}`)} →
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </Section>
      </main>

      <Footer />
    </div>
  )
}
