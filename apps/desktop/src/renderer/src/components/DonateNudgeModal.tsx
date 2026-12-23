import { Heart } from 'lucide-react'
import type React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DEFAULT_DONATION,
  DONATION_AMOUNTS,
  type DonationAmount,
  donateUrl,
  donationLabel,
} from '../../../shared/donate'
import { formatCount, timeSavedText } from '../lib/stats'
import { Confetti } from './Confetti'
import { ModalShell } from './ModalShell'
import { SegmentedControl } from './SegmentedControl'
import { SETTINGS_ACTION } from './settings/SettingsPrimitives'

interface Props {
  conversionCount: number
  onClose: (dismissForever: boolean) => void
}

// The "look what Surco saved you" summary with a soft donate ask, signed by the person who
// makes it. It shows the same numbers as Settings → Stats, once per milestone (see
// lib/donateNudge for the gating). Closing is always one click; only the explicit "don't
// show again" silences it forever.
export function DonateNudgeModal({ conversionCount, onClose }: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const [amount, setAmount] = useState<DonationAmount>(DEFAULT_DONATION)
  const labelFor = (a: DonationAmount): string =>
    a === 'other' ? tr('donateNudge.other') : donationLabel(a, i18n.language)

  return (
    <>
      <Confetti />
      <ModalShell
        onClose={() => onClose(false)}
        backdropTestId="donate-nudge-backdrop"
        labelledBy="donate-nudge-title"
        className="donate-pop w-[440px] rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-6 text-center"
      >
        <h2 id="donate-nudge-title">
          <span
            data-testid="donate-nudge-count"
            className="block text-figure leading-tight font-semibold tabular-nums"
          >
            {formatCount(conversionCount, i18n.language)}
          </span>{' '}
          <span className="block text-sm text-fg-muted">{tr('settings.stats.count')}</span>
        </h2>
        <p data-testid="donate-nudge-time" className="mt-2.5 text-sm text-fg">
          {timeSavedText(tr, conversionCount, i18n.language).headline}
        </p>
        <p className="mt-5 text-sm leading-relaxed text-balance text-fg-muted">
          {tr('donateNudge.pitch')}
        </p>

        <SegmentedControl
          options={DONATION_AMOUNTS}
          value={amount}
          onChange={setAmount}
          testidPrefix="donate-amount"
          labelFor={labelFor}
          label={tr('donateNudge.amount')}
          className="mt-5"
          fill
        />
        <a
          data-testid="donate-nudge-cta"
          href={donateUrl(amount)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => onClose(false)}
          className="press mt-3 flex items-center justify-center gap-2 rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)]"
        >
          <Heart size={14} aria-hidden="true" />
          {amount === 'other'
            ? tr('donateNudge.donate')
            : tr('donateNudge.donateAmount', { amount: labelFor(amount) })}
        </a>

        <div className="mt-5 flex items-center justify-between border-t border-[var(--color-line)] pt-3">
          <button
            type="button"
            data-testid="donate-nudge-dismiss"
            onClick={() => onClose(true)}
            className="press -ml-2 rounded-md px-2 py-1 text-xs text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg"
          >
            {tr('donateNudge.dontShowAgain')}
          </button>
          <button
            type="button"
            data-testid="donate-nudge-close"
            onClick={() => onClose(false)}
            className={`${SETTINGS_ACTION} -mr-2`}
          >
            {tr('donateNudge.later')}
          </button>
        </div>
      </ModalShell>
    </>
  )
}
