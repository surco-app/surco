import type React from 'react'
import { useTranslation } from 'react-i18next'
import { WINDOW_SCROLL } from '../lib/windowScroll'
import { GRADE_MARK, GRADE_NAME } from './LoudnessReadout'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'

interface Props {
  onClose: () => void
}

const METRICS = ['Lufs', 'Peak', 'Range', 'Crest', 'Balance', 'Dc', 'Noise'] as const

// Plain-language explanation of the loudness pills, opened from the ⓘ button.
// A modal (not an inline panel) keeps the editor uncluttered: the figures need
// explaining once, not on every edit.
export function LoudnessHelpModal({ onClose }: Props): React.JSX.Element {
  const { t: tr } = useTranslation()

  return (
    <ModalShell
      onClose={onClose}
      backdropTestId="loudness-help-backdrop"
      dialogTestId="loudness-help"
      labelledBy="loudness-help-title"
      cap="80vh"
      className="flex w-[520px] flex-col rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-6"
    >
      <ModalHeader id="loudness-help-title" title={tr('editor.loudnessHelpTitle')}>
        <ModalCloseButton testid="loudness-help-close" onClose={onClose} />
      </ModalHeader>

      <div className={`${WINDOW_SCROLL} space-y-3 text-sm leading-relaxed text-fg-dim`}>
        {/* Each metric now carries the band the app itself grades as good, and whether
            Surco can do anything about it. A user wrote asking for exactly this: the
            figures meant nothing without a target to compare them to, and there was no
            way to tell which ones a setting could still fix (loudness, true peak, DC,
            balance) from the ones baked into the master (range, dynamics, noise floor).
            Each language writes out by hand the limits lib/quality.ts grades with, and
            i18n/loudnessHelp.test.ts holds the copy to them. */}
        {METRICS.map((m) => (
          <p key={m}>
            <span className="font-medium text-fg">{tr(`editor.loudness${m}Label`)}</span>{' '}
            {tr(`editor.loudness${m}Help`)}{' '}
            <span className="text-fg" data-testid={`loudness-help-range-${m.toLowerCase()}`}>
              {tr(`editor.loudnessRange${m}`)}
            </span>
            {/* On its own line, not trailing the description: a reader scanning for
                whether Surco can fix a figure was losing that answer in the prose. Its
                own copy already, so splitting it costs no translation churn. */}
            <span
              data-testid={`loudness-help-fix-${m.toLowerCase()}`}
              className="mt-1 block border-l-2 border-[var(--color-line-strong)] pl-2.5"
            >
              {tr(`editor.loudnessFix${m}`)}
            </span>
          </p>
        ))}
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[var(--color-line)] pt-3">
          {(['warn', 'bad'] as const).map((grade) => (
            <span key={grade} className="inline-flex items-center gap-1.5">
              <span
                data-testid={`loudness-help-grade-${grade}`}
                data-shape={GRADE_MARK[grade].shape}
                className={GRADE_MARK[grade].className}
              />
              {tr(GRADE_NAME[grade])}
            </span>
          ))}
        </p>
      </div>
    </ModalShell>
  )
}
