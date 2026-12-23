import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DEFAULT_DONATION,
  DONATION_AMOUNTS,
  type DonationAmount,
  donateUrl,
  donationLabel,
} from '../config'
import { type DonateLocation, trackDonate } from '../lib/analytics'
import { btnPrimary, pressFeedback } from '../lib/ui'
import Reveal from './Reveal'

// The same ask as the app's donate window: who makes Surco, an amount already chosen and one
// button. It closes the home page and follows the latest release, never beside a download.
export default function SupportSurco({ location }: { location: DonateLocation }) {
  const { t, i18n } = useTranslation()
  const [amount, setAmount] = useState<DonationAmount>(DEFAULT_DONATION)
  const labelFor = (a: DonationAmount) =>
    a === 'other' ? t('support.other') : donationLabel(a, i18n.language)

  return (
    <section data-testid="support" className="border-t border-line/60 py-16 text-center sm:py-20">
      <Reveal>
        <h2 className="text-2xl font-semibold tracking-tight text-balance">{t('support.title')}</h2>
        <p className="mx-auto mt-4 max-w-md leading-relaxed text-balance text-muted [word-break:auto-phrase]">
          {t('support.pitch')}
        </p>
        <div className="mx-auto mt-7 max-w-sm">
          {/* biome-ignore lint/a11y/useSemanticElements: a fieldset brings its own min-width and legend layout to an inline row; the ARIA group role names it without either */}
          <div role="group" aria-label={t('support.amount')} className="grid grid-cols-4 gap-1">
            {DONATION_AMOUNTS.map((a) => (
              <button
                key={a}
                type="button"
                data-testid={`support-amount-${a}`}
                aria-pressed={amount === a}
                onClick={() => setAmount(a)}
                className={`${pressFeedback} min-h-11 rounded-lg text-sm tabular-nums ${amount === a ? 'bg-highlight font-medium text-fg' : 'text-muted hover:text-fg'}`}
              >
                {labelFor(a)}
              </button>
            ))}
          </div>
          <a
            data-testid="support-donate"
            href={donateUrl(amount)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackDonate(location)}
            className={`${btnPrimary} mt-3 flex min-h-11 px-5 text-sm`}
          >
            {amount === 'other'
              ? t('support.donate')
              : t('support.donateAmount', { amount: labelFor(amount) })}
          </a>
        </div>
      </Reveal>
    </section>
  )
}
