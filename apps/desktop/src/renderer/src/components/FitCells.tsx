import { History, Mic, Star } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { RowFit } from '../hooks/useFitScores'
import { fitSentence } from '../lib/fitSentence'
import { formatPercent } from '../lib/numberFormat'
import { Tooltip } from './Tooltip'

// The type of the track against what the DJ has been judged to play. A base is the quiet
// case, so it draws nothing; a dash says the track has not been heard, which is not a base.
export function TypeMark({ fit }: { fit: RowFit | undefined }): React.JSX.Element {
  const { t: tr } = useTranslation()
  if (!fit || fit.unscored || fit.vocal === false) {
    return (
      <span
        data-testid="row-type"
        data-type={fit && !fit.unscored ? 'base' : undefined}
        className="flex items-center"
      />
    )
  }
  const vocal = fit.vocal === true
  const label = tr(vocal ? 'trackList.fit.vocal' : 'trackList.fit.unknown')
  return (
    <span
      data-testid="row-type"
      data-type={vocal ? 'vocal' : 'unknown'}
      role="img"
      aria-label={label}
      className="group/dot relative flex items-center text-fg-faint"
    >
      {vocal ? (
        <Mic size={12} strokeWidth={1.8} aria-hidden="true" />
      ) : (
        <span className="leading-4">–</span>
      )}
      <Tooltip label={label} align="end" scope="dot" />
    </span>
  )
}

// The score as a bar and a percentage, with the history mark in a slot of its own so the bars
// start at the same place down the column. The words behind the number are the tooltip and
// the name a screen reader gives it.
export function FitMark({ fit }: { fit: RowFit | undefined }): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  if (!fit || fit.unscored) return <span data-testid="row-fit" />
  const name = tr('trackList.columns.fit')
  const sentence = fitSentence(tr, fit, i18n.language)
  const heading = fit.score === null ? name : `${name} ${formatPercent(fit.score, i18n.language)}`
  const label = sentence ? `${heading} · ${sentence}` : heading
  const historyLabel = fit.history
    ? tr(fit.history === 'saved' ? 'player.reasonSaved' : 'player.reasonPlayed')
    : ''
  return (
    <span
      data-testid="row-fit"
      data-score={fit.score ?? ''}
      role="img"
      aria-label={label}
      className="group/dot relative flex items-center justify-end gap-1.5"
    >
      <span className="flex w-3.5 justify-center">
        {fit.history && (
          <span
            data-testid="row-fit-history"
            data-history={fit.history}
            role="img"
            aria-label={historyLabel}
            className={fit.history === 'saved' ? 'text-[var(--color-warn-label)]' : 'text-fg-faint'}
          >
            {fit.history === 'saved' ? (
              <Star size={12} strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <History size={12} strokeWidth={1.8} aria-hidden="true" />
            )}
          </span>
        )}
      </span>
      <span className="h-1 w-10 overflow-hidden rounded-full bg-[var(--color-line-strong)]">
        {fit.score !== null && (
          <span
            className="block h-full rounded-full bg-[var(--color-accent)]"
            style={{ width: `${fit.score}%`, opacity: fit.score >= 60 ? 1 : 0.5 }}
          />
        )}
      </span>
      <span className="w-10 text-right text-xs font-semibold tabular-nums text-fg">
        {fit.score === null ? '–' : formatPercent(fit.score, i18n.language)}
      </span>
      <Tooltip label={label} align="end" scope="dot" />
    </span>
  )
}
