import { examplePlan } from '@surco/shared/cueExampleTrack'
import {
  CUE_FLOW_EXT,
  cueFlowAppLink,
  type SharedFlow as Flow,
  packOfLink,
  unpackCueFlow,
} from '@surco/shared/cueFlowPackage'
import { BUNDLED_FLOWS } from '@surco/shared/cueFlows'
import { cueRuleSentence } from '@surco/shared/cueRuleSentence'
import type { i18n as I18n } from 'i18next'
import { type MouseEvent, type ReactNode, useEffect, useState } from 'react'
import { I18nextProvider, useTranslation } from 'react-i18next'
import { LANGUAGES, type Language, loadI18n } from '../i18n'
import { type CueFlowWords, loadCueFlowWords } from '../lib/cueFlowWords'
import { HOME, PAGES, SHARED_FLOW_PATH } from '../lib/nav'
import { btnPrimary } from '../lib/ui'
import { savedLanguage, visitorLanguage } from '../lib/useAutoLanguage'
import FlowWave from './FlowWave'
import Footer from './Footer'
import Header from './Header'
import Kicker from './Kicker'

type Shared = { pack: string; flow: Flow } | { error: 'invalid' | 'newer' }

const rulesOf = (flow: Flow): string =>
  JSON.stringify({ markPoint: flow.markPoint, rules: flow.rules, foreign: flow.foreign })

function readHash(): Shared {
  const pack = packOfLink(window.location.hash.slice(1))
  if (pack === null) return { error: 'invalid' }
  const read = unpackCueFlow(pack)
  return read.ok ? { pack, flow: read.flow } : { error: read.reason }
}

function useFile(pack: string): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([pack], { type: 'application/json' }))
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [pack])
  return url
}

function GetSurco({ label }: { label: string }) {
  const { i18n } = useTranslation()
  return (
    <a
      data-testid="shared-flow-get-surco"
      href={`${HOME[i18n.language as Language]}#instalar`}
      className="font-medium text-fg underline-offset-4 hover:underline"
    >
      {label}
    </a>
  )
}

function FlowView({ pack, flow, words }: { pack: string; flow: Flow; words: CueFlowWords }) {
  const { t, i18n } = useTranslation()
  const file = useFile(pack)
  // The shipped line promises the marks of the flow as Surco ships it, as Surco itself shows it.
  const shipped = BUNDLED_FLOWS.find((b) => rulesOf(b) === rulesOf(flow))
  const name =
    flow.name || (shipped ? words(`cueFlows.builtIn.${shipped.id}`) : words('cueFlows.unnamed'))
  const plan = examplePlan({ ...flow, id: 'shared' })

  return (
    <div data-testid="shared-flow">
      <Kicker>{t('sharedFlow.kicker')}</Kicker>
      <h1
        data-testid="shared-flow-name"
        className="mt-3 text-3xl font-semibold tracking-tight text-balance sm:text-5xl"
      >
        {name}
      </h1>
      {shipped && (
        <p
          data-testid="shared-flow-description"
          className="mt-4 text-lg leading-relaxed text-muted"
        >
          {words(`cueFlows.description.${shipped.id}`)}
        </p>
      )}
      <div className="mt-10">
        <FlowWave flow={flow} height={128} />
      </div>
      {plan.status === 'too-many' && (
        <p data-testid="shared-flow-too-many" className="mt-2 text-sm text-amber">
          {words('settings.cueFlows.tooMany', { count: plan.needed })}
        </p>
      )}
      <ol className="mt-8 divide-y divide-line border-y border-line">
        {flow.rules.map((rule, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: rules are a fixed list in the link, and two may read the same
            key={i}
            data-testid="shared-flow-rule"
            className="py-3 text-sm leading-relaxed text-subtle"
          >
            {cueRuleSentence(rule, words, i18n.language)}
          </li>
        ))}
      </ol>
      <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3">
        <a
          data-testid="shared-flow-open"
          href={cueFlowAppLink(pack)}
          className={`inline-flex ${btnPrimary} px-5 py-2.5`}
        >
          {t('sharedFlow.open')}
        </a>
        <a
          data-testid="shared-flow-download"
          href={file}
          download={`${name}${CUE_FLOW_EXT}`}
          className="text-sm font-medium text-fg underline-offset-4 hover:underline"
        >
          {t('sharedFlow.download')}
        </a>
      </div>
      <p className="mt-4 text-sm text-muted">
        {t('sharedFlow.notOpening')} <GetSurco label={t('sharedFlow.getSurco')} />
      </p>
    </div>
  )
}

function Unread({ error }: { error: 'invalid' | 'newer' }) {
  const { t, i18n } = useTranslation()
  return (
    <div data-testid={`shared-flow-${error}`}>
      <Kicker>{t('sharedFlow.kicker')}</Kicker>
      <p className="mt-3 max-w-xl text-lg leading-relaxed text-fg">{t(`sharedFlow.${error}`)}</p>
      <p className="mt-6 text-sm">
        {error === 'newer' ? (
          <GetSurco label={t('sharedFlow.getSurco')} />
        ) : (
          <a
            data-testid="shared-flow-marking-ways"
            href={PAGES.markingWays[i18n.language as Language]}
            className="font-medium text-fg underline-offset-4 hover:underline"
          >
            {t('sharedFlow.markingWays')}
          </a>
        )}
      </p>
    </div>
  )
}

function SharedFlowBody({ words }: { words: CueFlowWords }) {
  const [shared, setShared] = useState<Shared>(readHash)
  useEffect(() => {
    const onHash = () => setShared(readHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  return 'error' in shared ? (
    <Unread error={shared.error} />
  ) : (
    <FlowView pack={shared.pack} flow={shared.flow} words={words} />
  )
}

const ONE_ADDRESS = Object.fromEntries(LANGUAGES.map((lng) => [lng, SHARED_FLOW_PATH])) as Record<
  Language,
  string
>

// Prerendered in English with no flow, as the hash never reaches the server; the visitor's
// language and the flow in the hash are read once the page runs in the browser.
export default function SharedFlowPage({ i18n, children }: { i18n: I18n; children?: ReactNode }) {
  const [lng, setLng] = useState<Language | null>(null)
  const [loaded, setLoaded] = useState<{ i18n: I18n; words: CueFlowWords } | null>(null)

  useEffect(() => {
    setLng(visitorLanguage(savedLanguage(), navigator.language))
  }, [])

  useEffect(() => {
    if (!lng) return
    let current = true
    Promise.all([loadI18n(lng), loadCueFlowWords(lng)]).then(([next, words]) => {
      if (current) setLoaded({ i18n: next, words })
    })
    return () => {
      current = false
    }
  }, [lng])

  // Every language in the header's menu leads to this same address, where the browser loads
  // nothing: the language it remembers is applied here.
  const onLanguage = (e: MouseEvent) => {
    const code = (e.target as Element).closest('a[hreflang]')?.getAttribute('hreflang')
    const chosen = LANGUAGES.find((l) => l === code)
    if (chosen) setLng(chosen)
  }

  return (
    <I18nextProvider i18n={loaded?.i18n ?? i18n}>
      {children}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: listens for the header's own language links, which stay the controls */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the links it listens for fire click on Enter too */}
      <div className="min-h-screen bg-bg text-fg antialiased" onClick={onLanguage}>
        {/* Built anew in the new language: no page load closes the menu the choice was made in. */}
        <Header key={loaded?.i18n.language} alternates={ONE_ADDRESS} />
        <main id="main" className="mx-auto max-w-3xl px-6 pt-12 pb-20 sm:px-10 sm:pt-16">
          {loaded && <SharedFlowBody words={loaded.words} />}
        </main>
        <Footer />
      </div>
    </I18nextProvider>
  )
}
