import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import { trackInstallCopy } from '../lib/analytics'
import { PAGES } from '../lib/nav'
import { installCommand } from '../lib/os'
import { SCENE_ANCHORS, SECTION_VIEWS } from '../lib/sceneAnchors'
import { heroFrame, mountScrollHome, PROGRAMS, STILL } from '../lib/scrollHome'
import { CRATE, type ScrollHomeCopy, SLEEVES } from '../lib/scrollHomeCopy'
import { RECORDINGS } from '../lib/scrollHomeRecordings'
import { useOS } from '../lib/useOS'
import DownloadButton from './DownloadButton'
import Footer from './Footer'
import Header from './Header'
import HeroStats from './HeroStats'
import LatestRelease from './LatestRelease'
import Picture, { DIR, spectrum, twoSizes } from './Picture'
import Questions from './Questions'
import SectionView from './SectionView'
import SupportSurco from './SupportSurco'
import ToolLink from './ToolLink'

// The moving layout is chosen while the HTML is still being parsed. Waiting for hydration would
// paint the still page first and then throw the headline across the screen. The capture the window
// is painted with is asked for here too, inside the condition, so a still page never downloads it.
const chooseMotion = (picture?: string) =>
  `if(!matchMedia('${STILL}').matches){document.currentScript.parentElement.dataset.motion='';${
    picture ? `const i=new Image();i.fetchPriority='high';i.src='${picture}'` : ''
  }}`

function CopyCommand({ copy }: { copy: ScrollHomeCopy }) {
  const [copied, setCopied] = useState(false)
  const code = useRef<HTMLElement>(null)
  const install = installCommand(useOS())
  if (!install) return null
  const write = async () => {
    try {
      await navigator.clipboard.writeText(install.command)
    } catch {
      // Selected, it is one keystroke away from being copied.
      if (code.current) getSelection()?.selectAllChildren(code.current)
      return
    }
    trackInstallCopy('home-closing', install.command)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }
  return (
    <div className="brew">
      <code ref={code}>{install.command}</code>
      <button
        type="button"
        data-testid="copy-brew"
        aria-label={copy.copyCommand}
        onClick={write}
        className={`icon copy-cmd ${copied ? 'ok' : ''}`}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <g className="i-copy">
            <rect x="8" y="8" width="14" height="14" rx="2" />
            <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
          </g>
          <path className="i-done" d="M20 6 9 17l-5-5" />
        </svg>
      </button>
      <span className="sr" role="status">
        {copied ? copy.copied : ''}
      </span>
    </div>
  )
}

export default function ScrollHome({ copy }: { copy: ScrollHomeCopy }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language as Language
  const root = useRef<HTMLDivElement>(null)
  const dir = `${DIR}/${lang}`
  const recording = RECORDINGS[lang]
  const motion = chooseMotion(recording && heroFrame(dir, recording, '0'))

  useEffect(() => {
    if (root.current && recording)
      return mountScrollHome(root.current, { crate: CRATE, dir, recording })
  }, [dir, recording])

  return (
    <div
      id="top"
      ref={root}
      data-testid="scroll-home"
      style={{ '--fit': copy.fit } as CSSProperties}
      suppressHydrationWarning
      className="portada min-h-screen overflow-x-clip bg-bg text-fg antialiased"
    >
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: constants of this site, run before the first paint */}
      <script dangerouslySetInnerHTML={{ __html: motion }} />
      <Header />

      <main id="main">
        <section className="pin hero" data-part="hero">
          <div id="hero-download" className="mark" />
          <div className="stage">
            <div className="intro" data-part="intro">
              <LatestRelease />
              <h1>
                {t('hero.h1a')}
                <br />
                {t('hero.h1b')}
              </h1>
              <p>{copy.lede}</p>
              <div className="get">
                <DownloadButton location="hero" showMeta={false} />
              </div>
              <small className="free">{t('home.heroFree')}</small>
              <HeroStats />
            </div>
            <div className="scene" data-part="scene" aria-hidden="true">
              <div className="kit" data-part="kit" />
            </div>
            <div className="app" data-part="app">
              <Picture
                name={`${lang}/first`}
                srcSet={twoSizes(`${lang}/first`)}
                alt={copy.appAlt}
                width={2160}
                height={1341}
                eager
              />
              <canvas data-part="film" />
            </div>
          </div>
        </section>

        <section className="pin quality" data-part="quality" id={SCENE_ANCHORS.quality}>
          <SectionView location={SECTION_VIEWS.quality} />
          <div className="stage">
            <div className="head wrap">
              <h2>{copy.quality.title}</h2>
              <p>
                {copy.quality.lede} <ToolLink to="spectrum" className="go" />
              </p>
            </div>
            <div className="spec">
              <Picture
                name="spectrum/real"
                srcSet={spectrum('real')}
                alt={copy.quality.realAlt}
                width={5120}
                height={1440}
              />
              <Picture
                name="spectrum/fake"
                srcSet={spectrum('fake')}
                alt={copy.quality.fakeAlt}
                width={5120}
                height={1440}
                part="fake"
              />
              <i data-part="wall">
                <b>{copy.quality.wall}</b>
              </i>
              <i data-part="scan" />
            </div>
            <div className="verdicts wrap">
              <p data-part="vFake">
                <img src={`${DIR}/covers/masterboy.webp`} alt="" loading="lazy" />
                <span>
                  <b>Feel The Heat Of The Night</b>
                  <em className="bad">{copy.quality.fake}</em>
                  <small>{copy.quality.made}</small>
                </span>
              </p>
              <p data-part="vReal">
                <img src={`${DIR}/covers/sonoro.webp`} alt="" loading="lazy" />
                <span>
                  <b>Get Up &amp; Dance (Long Version)</b>
                  <em className="good">{copy.quality.real}</em>
                </span>
              </p>
            </div>
          </div>
        </section>

        <section className="pin crate" data-part="crate" id={SCENE_ANCHORS.tag}>
          <SectionView location={SECTION_VIEWS.tag} />
          <div className="stage wrap">
            <div className="copy">
              <h2>{copy.tags.title}</h2>
              <p>
                {copy.tags.lede} <ToolLink to="discogs" className="go" />
              </p>
              <dl data-part="tags">
                {copy.tags.fields.map((field, i) => (
                  <div key={field}>
                    <dt>{field}</dt>
                    <dd>
                      <span>{CRATE[0].tags[i]}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="box" data-part="box" aria-hidden="true">
              {[...CRATE.map(({ cover }) => cover), ...Array(SLEEVES).fill('')].map((cover, i) => (
                <div key={cover || i} className="card" style={{ zIndex: 20 - i }}>
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    aria-hidden="true"
                  >
                    <path d="M9 18V5l12-2v13" />
                    <circle cx="6" cy="18" r="3" />
                    <circle cx="18" cy="16" r="3" />
                  </svg>
                  {cover && <img src={`${DIR}/covers/${cover}.webp`} alt="" loading="lazy" />}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="pin cues" data-part="cues" id={SCENE_ANCHORS.cues}>
          <SectionView location={SECTION_VIEWS.cues} />
          <div className="stage">
            <div className="head wrap">
              <h2>{copy.cues.title}</h2>
              <p>
                {copy.cues.lede}{' '}
                <a className="go" href={PAGES.markingWays[lang]} data-testid="cues-marking-ways">
                  {t('home.cues.moreWays')}
                </a>
              </p>
            </div>
            <div className="editor" data-part="editor" role="img" aria-label={copy.cues.alt}>
              <Picture name={`${lang}/cues/dos`} alt="" width={4320} height={1920} />
              {['top', 'mid', 'low'].map((zone) => (
                <div key={zone} className={zone}>
                  <canvas />
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="pin programs" data-part="programs" id={SCENE_ANCHORS.sync}>
          <SectionView location={SECTION_VIEWS.sync} />
          <div className="stage wrap">
            <div className="side">
              <h2>{copy.programs.title}</h2>
              <p>{copy.programs.lede}</p>
            </div>
            <div className="room">
              <div className="win" data-part="win" role="img" aria-label={copy.programs.alt}>
                {PROGRAMS.map(({ file }) => (
                  <Picture
                    key={file}
                    name={`${lang}/llevar/${file}`}
                    alt=""
                    width={2274}
                    height={1656}
                    phone={{ name: `${lang}/llevar/${file}-movil`, width: 1170, height: 870 }}
                  />
                ))}
                <i data-part="slot" />
                <div data-part="row">
                  <Picture
                    name={`${lang}/llevar/${PROGRAMS[0].file}`}
                    alt=""
                    width={2274}
                    height={1656}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="more wrap">
          <figure id={SCENE_ANCHORS.player}>
            <SectionView location={SECTION_VIEWS.player} />
            <Picture
              name={`${lang}/reproductor`}
              alt={copy.player.alt}
              width={4320}
              height={2682}
              phone={{ name: `${lang}/platos-movil`, width: 1560, height: 2544 }}
            />
            <figcaption>
              <h3>{copy.player.title}</h3>
              <p>{copy.player.text}</p>
            </figcaption>
          </figure>
          <figure className="b" id={SCENE_ANCHORS.review}>
            <SectionView location={SECTION_VIEWS.review} />
            <Picture
              name={`${lang}/revisar`}
              alt={copy.review.alt}
              width={2264}
              height={892}
              phone={{ name: `${lang}/revisar-movil`, width: 1476, height: 690 }}
            />
            <figcaption>
              <h3>{copy.review.title}</h3>
              <p>{copy.review.text}</p>
            </figcaption>
          </figure>
          <figure id={SCENE_ANCHORS.vinyl}>
            <SectionView location={SECTION_VIEWS.vinyl} />
            <Picture
              name={`${lang}/vinilo`}
              alt={copy.vinyl.alt}
              width={2760}
              height={1515}
              phone={{ name: `${lang}/vinilo-movil`, width: 1560, height: 1515 }}
            />
            <figcaption>
              <h3>{copy.vinyl.title}</h3>
              <p>{copy.vinyl.text}</p>
            </figcaption>
          </figure>
          <a className="link" href={PAGES.features[lang]}>
            {t('home.allFeatures')}
          </a>
        </section>

        <section className="asked wrap" data-testid="home-questions">
          <Questions
            title={t('faq.title')}
            items={t('home.questions', { returnObjects: true }) as { q: string; a: string }[]}
          />
          <a className="link" href={`${PAGES.features[lang]}#faq`} data-testid="home-all-questions">
            {t('home.allQuestions')}
          </a>
        </section>

        <section className="close" data-part="close" id="instalar">
          <SectionView location="home-closing" />
          <div className="wrap">
            <h2>{t('home.closeTitle')}</h2>
            <div className="get">
              <DownloadButton location="home-closing" center />
            </div>
            <CopyCommand copy={copy} />
            <p>
              {copy.close} <ToolLink to="formats" className="go" />
            </p>
          </div>
          <div className="end" data-part="end">
            <Picture
              name={`${lang}/last`}
              srcSet={twoSizes(`${lang}/last`)}
              alt={copy.doneAlt}
              width={2160}
              height={1341}
              part="last"
            />
          </div>
          <div className="ask">
            <SupportSurco location="home" />
          </div>
        </section>
      </main>

      <Footer />
    </div>
  )
}
