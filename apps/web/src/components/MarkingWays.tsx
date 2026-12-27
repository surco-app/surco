import { examplePlan } from '@surco/shared/cueExampleTrack'
import { Trans, useTranslation } from 'react-i18next'
import type { CueFlowWords } from '../lib/cueFlowWords'
import { MARKING_WAYS, markingWayRows } from '../lib/markingWays'
import FlowWave from './FlowWave'
import Footer from './Footer'
import Header from './Header'

export default function MarkingWays({ words }: { words: CueFlowWords }) {
  const { t } = useTranslation()
  const rows = markingWayRows(MARKING_WAYS, words)

  return (
    <div className="min-h-screen bg-bg text-fg antialiased">
      <Header page="markingWays" />
      <main id="main" className="mx-auto max-w-5xl px-6 pt-12 pb-20 sm:px-10 sm:pt-16">
        <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-5xl">
          {t('markingWays.title')}
        </h1>
        <p
          data-testid="marking-ways-intro"
          className="mt-5 max-w-xl text-lg leading-relaxed text-muted"
        >
          {t('markingWays.intro')}
        </p>
        <ul className="mt-12 grid border-t border-line md:grid-cols-2 md:gap-x-12">
          {rows.map((row) => (
            <li
              key={row.pack}
              data-testid="marking-way"
              className="border-b border-line py-6 md:last:odd:border-b-0 md:[&:nth-last-child(2):nth-child(odd)]:border-b"
            >
              <div className="flex items-baseline justify-between gap-4">
                <a
                  data-testid="marking-way-name"
                  href={row.href}
                  className="text-lg font-medium text-fg underline-offset-4 hover:underline"
                >
                  {row.name}
                </a>
                <a
                  data-testid="marking-way-open"
                  href={row.openHref}
                  className="shrink-0 text-sm font-medium text-fg underline-offset-4 hover:underline touch:hidden"
                >
                  {t('sharedFlow.open')}
                </a>
              </div>
              {row.description && (
                <p
                  data-testid="marking-way-description"
                  className="mt-1 text-sm leading-relaxed text-muted"
                >
                  {row.description}
                </p>
              )}
              <div className="mt-4">
                <FlowWave plan={examplePlan({ ...row.flow, id: 'marking-way' })} height={72} />
              </div>
            </li>
          ))}
        </ul>
        <p
          data-testid="marking-ways-closing"
          className="mt-12 max-w-xl text-sm leading-relaxed text-muted"
        >
          <Trans
            i18nKey="markingWays.closing"
            components={{
              share: (
                // biome-ignore lint/a11y/useAnchorContent: Trans fills the link text from the copy
                <a
                  data-testid="marking-ways-share"
                  href="mailto:hello@vicent.io"
                  className="font-medium text-fg underline-offset-4 hover:underline"
                />
              ),
            }}
          />
        </p>
      </main>
      <Footer />
    </div>
  )
}
