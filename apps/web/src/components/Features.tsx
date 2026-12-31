import { useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import { PAGES } from '../lib/nav'
import { productPath } from '../lib/productPages'
import { SCROLL_HOME } from '../lib/scrollHomeCopy'
import { type Tool, toolPaths } from '../lib/tools'
import DownloadButton from './DownloadButton'
import Faq from './Faq'
import Footer from './Footer'
import Header from './Header'
import InstallSection from './InstallSection'
import NextLinks from './NextLinks'
import Picture, { twoSizes } from './Picture'
import ProgramTable from './ProgramTable'
import SectionIndex, { Anchored } from './SectionIndex'
import ToolLink from './ToolLink'
import { H1, H2, H2_ROOM, H3, Section, TEXT, WRAP } from './Wide'

type Item = { t: string; s: string; d: string }
type Group = { title: string; replaces: string; short: string; items: Item[] }

const GROUP_IDS = ['convert', 'tag', 'analyze', 'dj', 'player', 'library', 'safety'] as const
type GroupId = (typeof GROUP_IDS)[number]

// The three each group opens with, by their place in its list; the rest wait folded.
const TOP: Record<GroupId, readonly number[]> = {
  convert: [0, 1, 5],
  tag: [0, 1, 2],
  analyze: [0, 2, 3],
  dj: [0, 6, 19],
  player: [0, 5, 1],
  library: [1, 2, 5],
  safety: [0, 1, 3],
}
// The groups with a page of their own where the visitor can do it.
const TOOL: Partial<Record<GroupId, Tool>> = {
  convert: 'formats',
  tag: 'discogs',
  analyze: 'spectrum',
}
const ROOMS: readonly GroupId[] = ['analyze', 'player']
const SHOT =
  '[&>img]:h-auto [&>img]:w-full [&>img]:rounded-[10px] [&>img]:ring-1 [&>img]:ring-line sm:[&>img]:rounded-[14px]'

function Kbd({ k }: { k: string }) {
  return (
    <kbd className="grid h-[52px] min-w-[52px] place-items-center rounded-[11px] border border-b-[3px] border-line px-3.5 font-sans text-[19px] font-medium text-fg">
      {k}
    </kbd>
  )
}

function Heading({
  title,
  lede,
  className = '',
}: {
  title: string
  lede: string
  className?: string
}) {
  return (
    <div className="grid gap-3">
      <h2 className={H2}>{title}</h2>
      <p className={`max-w-[42em] ${TEXT} ${className}`}>{lede}</p>
    </div>
  )
}

function TopThree({ items, stacked }: { items: Item[]; stacked?: boolean }) {
  return (
    <ul
      className={`grid gap-x-[clamp(24px,4vw,64px)] gap-y-7 ${
        stacked ? 'mt-[clamp(28px,5vh,48px)]' : 'md:grid-cols-3'
      }`}
    >
      {items.map((it) => (
        <li key={it.t} data-testid="features-top">
          <h3 className={H3}>{it.t}</h3>
          <p className={`mt-1 max-w-[32em] ${TEXT}`}>{it.s}</p>
        </li>
      ))}
    </ul>
  )
}

function AllItems({ items }: { items: Item[] }) {
  const { t } = useTranslation()
  const plus = 'font-mono text-lg leading-none text-blue transition-transform duration-200'
  return (
    <details data-testid="features-all" className="group/all">
      <summary className="inline-flex cursor-pointer list-none items-center gap-2.5 py-3 text-[17px] font-medium text-blue [&::-webkit-details-marker]:hidden">
        <span className="group-open/all:hidden">
          {t('features.seeAll', { total: items.length })}
        </span>
        <span className="hidden group-open/all:inline">{t('features.seeLess')}</span>
        <span aria-hidden="true" className={`${plus} group-open/all:rotate-45`}>
          +
        </span>
      </summary>
      <div className="mt-3 grid items-start gap-x-[clamp(28px,5vw,80px)] border-t border-line lg:grid-cols-2">
        {items.map((it) => (
          <details
            key={it.t}
            data-testid="features-item"
            className="group/item border-b border-line"
          >
            <summary className="flex cursor-pointer list-none items-start justify-between gap-4 py-3.5 transition-colors hover:text-blue [&::-webkit-details-marker]:hidden">
              <span>
                <b className="block font-semibold">{it.t}</b>
                <span className="block text-[15px] leading-normal text-muted">{it.s}</span>
              </span>
              <span aria-hidden="true" className={`mt-1 ${plus} group-open/item:rotate-45`}>
                +
              </span>
            </summary>
            <p className={`max-w-[44em] pb-4 ${TEXT}`}>{it.d}</p>
          </details>
        ))}
      </div>
    </details>
  )
}

function GroupShot({ id }: { id: GroupId }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language as Language
  const copy = SCROLL_HOME[lang]
  switch (id) {
    case 'convert':
      return (
        <Picture
          name={`${lang}/ficha`}
          alt={t('productPages.common.cardAlt')}
          width={1214}
          height={1692}
          eager
          className={`max-w-[540px] lg:justify-self-end ${SHOT}`}
        />
      )
    case 'tag':
      return (
        <Picture
          name={`${lang}/first`}
          srcSet={twoSizes(`${lang}/first`)}
          phone={{ name: `${lang}/resultados-movil`, width: 1080, height: 1200 }}
          alt={copy.appAlt}
          width={2160}
          height={1341}
          className={SHOT}
        />
      )
    case 'analyze':
      return (
        <Picture
          name={`${lang}/veredicto-movil`}
          alt={t('productPages.fakeFlacDetector.shotAlt')}
          width={1080}
          height={1047}
          className={SHOT}
        />
      )
    case 'dj':
      return (
        <Picture
          name={`${lang}/cues/dos`}
          phone={{ name: `${lang}/cues/dos-movil`, width: 1170, height: 1008 }}
          alt={copy.cues.alt}
          width={4320}
          height={1920}
          className={SHOT}
        />
      )
    case 'player':
      return (
        <Picture
          name={`${lang}/reproductor`}
          phone={{ name: `${lang}/platos-movil`, width: 1560, height: 2544 }}
          alt={copy.player.alt}
          width={4320}
          height={2682}
          className={SHOT}
        />
      )
    case 'library':
      return (
        <Picture
          name={`${lang}/revisar-movil`}
          alt={copy.review.alt}
          width={1476}
          height={690}
          className={SHOT}
        />
      )
    case 'safety':
      return null
  }
}

// A picture as tall as a card or a crop stands beside its text; a whole window takes the row.
const BESIDE: readonly GroupId[] = ['convert', 'analyze', 'library']

function GroupBody({ id, group }: { id: GroupId; group: Group }) {
  const top = TOP[id].map((i) => group.items[i])
  const tool = TOOL[id]
  const link = tool && <ToolLink to={tool} />
  const heading = (
    // Written as the tail of a sentence. Never on the other headings, whose first word can be
    // rekordbox.
    <Heading title={group.title} lede={group.replaces} className="first-letter:uppercase" />
  )
  if (!BESIDE.includes(id))
    return (
      <>
        {heading}
        <GroupShot id={id} />
        <TopThree items={top} />
        {link}
      </>
    )
  return (
    <div className="grid items-center gap-x-[clamp(32px,7vw,120px)] gap-y-9 lg:grid-cols-[1fr_1.1fr]">
      <div className={ROOMS.includes(id) ? 'lg:order-2' : undefined}>
        {heading}
        <TopThree items={top} stacked />
        {link && <div className="mt-6">{link}</div>}
      </div>
      <GroupShot id={id} />
    </div>
  )
}

export default function Features() {
  const { t, i18n } = useTranslation()
  const lang = i18n.language as Language
  const groups = t('features.groups', { returnObjects: true }) as Group[]
  const shortcutLabels = t('shortcuts.items', { returnObjects: true }) as string[]
  const shortcutKeys: string[][] = [
    ['⌘', 'O'],
    ['⌘', '↩'],
    ['⇧', '⌘', '↩'],
    [t('keys.space')],
    ['J', 'K'],
    ['/'],
  ]
  const total = groups.reduce((sum, g) => sum + g.items.length, 0)

  return (
    <div id="top" className="wide min-h-screen overflow-x-clip bg-bg text-fg antialiased">
      <Header page="features" />

      <main id="main" className="relative">
        <div
          className={`${WRAP} grid gap-x-[clamp(32px,6vw,96px)] gap-y-6 pt-[clamp(36px,6vh,72px)] pb-[clamp(28px,4vh,44px)] lg:grid-cols-[1.25fr_1fr]`}
        >
          <h1 className={H1}>{t('features.title')}</h1>
          <div>
            <p className="max-w-[34em] text-[clamp(1.08rem,1.4vw,1.25rem)] leading-normal text-pretty text-muted lg:pt-2">
              {t('features.lede', { total })}
            </p>
            <div id="hero-download">
              <DownloadButton location="features" note={t('productPages.common.note')} />
            </div>
          </div>
        </div>

        <SectionIndex sections={groups.map((g, i) => ({ id: GROUP_IDS[i], label: g.short }))} />

        <div id="funciones">
          {groups.map((g, i) => {
            const id = GROUP_IDS[i]
            const room = ROOMS.includes(id)
            return (
              <div key={id}>
                <Anchored
                  id={id}
                  close={id === 'tag' || id === 'safety'}
                  testid={`features-group-${id}`}
                >
                  <Section room={room} first={id === 'tag' || id === 'safety'}>
                    <GroupBody id={id} group={g} />
                    <AllItems items={g.items} />
                  </Section>
                </Anchored>
                {id === 'dj' && (
                  <Anchored id="dj-programs" close testid="features-programs">
                    <Section first>
                      <Heading
                        title={t('features.programs.title')}
                        lede={t('features.programs.lede')}
                      />
                      <ProgramTable />
                      <p className="max-w-[60em] text-sm text-faint">
                        {t('features.programs.foot')}
                      </p>
                    </Section>
                  </Anchored>
                )}
              </div>
            )
          })}
        </div>

        <Anchored id="atajos" close testid="features-shortcuts">
          <Section first>
            <Heading title={t('shortcuts.title')} lede={t('shortcuts.lede')} />
            <ul className="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 lg:grid-cols-6">
              {shortcutLabels.map((label, i) => (
                <li key={label} className="grid content-start gap-3.5 leading-snug text-muted">
                  <span className="flex gap-1.5">
                    {shortcutKeys[i].map((k) => (
                      <Kbd key={k} k={k} />
                    ))}
                  </span>
                  {label}
                </li>
              ))}
            </ul>
          </Section>
        </Anchored>

        <div className="bg-bg2">
          <div className={WRAP}>
            <InstallSection />
            <Faq />
          </div>
        </div>

        <Section room>
          <h2 className={H2_ROOM}>{t('features.closing')}</h2>
          <div className="-mt-7">
            <DownloadButton location="features" />
          </div>
          <NextLinks
            links={[
              { href: PAGES.guide[lang], label: t('nav.guia') },
              { href: toolPaths(lang).spectrum, label: t('wayAround.links.spectrum') },
              { href: productPath('compare', lang), label: t('productPages.compare.crumb') },
            ]}
          />
        </Section>
      </main>

      <Footer />
    </div>
  )
}
