import { Check, Copy } from 'lucide-react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DjProgram } from '../../../shared/djProgram'
import type { Hold } from '../../../shared/recovery'
import { useScrollAffordance } from '../hooks/useScrollAffordance'
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '../lib/buttons'
import { recoveryOf, recoveryText, type StepLine, sayLine } from '../lib/recovery'
import { WINDOW_SCROLL } from '../lib/windowScroll'
import { COPIED_FEEDBACK_MS } from './ActionLine'
import { DIALOG_PANEL } from './ConfirmDialog'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'
import { ScrollFade } from './ScrollFade'

// How to get a library back that a write left neither saved nor undone. It is done with the
// program closed and its folder in front, so the text can be selected and copied.
export function RecoveryDialog({
  program,
  hold,
  onClose,
}: {
  program: DjProgram
  hold: Hold
  onClose: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => closeRef.current?.focus(), [])
  const { ref: bodyRef, moreBelow } = useScrollAffordance()
  const { title, intro, steps, after } = recoveryOf(program, hold)
  const said = (line: StepLine): React.JSX.Element => {
    const text = sayLine(tr, line)
    return (
      <span
        key={text}
        data-testid={'path' in line ? 'recovery-path' : 'recovery-line'}
        className={`block ${'path' in line ? 'text-fg-dim' : ''}`}
      >
        {text}
      </span>
    )
  }
  const onCopy = (): void => {
    void window.api.copyText(recoveryText(tr, program, hold))
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS)
  }
  return (
    <ModalShell
      onClose={onClose}
      backdropTestId="recovery-backdrop"
      dialogTestId="recovery-dialog"
      labelledBy="recovery-title"
      className={`${DIALOG_PANEL} flex flex-col`}
    >
      <ModalHeader id="recovery-title" title={tr(title.key, title.values)} flush>
        <ModalCloseButton testid="recovery-dismiss" onClose={onClose} />
      </ModalHeader>
      {/* The paths of a broken library can be many, and the buttons never leave with them. */}
      <div
        ref={bodyRef}
        data-testid="recovery-body"
        className={`${WINDOW_SCROLL} flex-1 select-text pt-4`}
      >
        {intro.map(({ key }) => (
          <p key={key} className="mt-2 text-sm text-fg-dim first:mt-0">
            {tr(key)}
          </p>
        ))}
        <ol data-testid="recovery-steps" className="mt-4 list-decimal space-y-2 pl-5 text-sm">
          {steps.map((step) => (
            <li
              key={step.map((line) => sayLine(tr, line)).join('\n')}
              className="break-words pl-1 marker:text-fg-dim"
            >
              {step.map(said)}
            </li>
          ))}
        </ol>
        {after.map((lines) => (
          <p
            key={lines.map((line) => sayLine(tr, line)).join('\n')}
            data-testid="recovery-after"
            className="mt-4 break-words text-sm"
          >
            {lines.map(said)}
          </p>
        ))}
      </div>
      <ScrollFade testid="recovery-scroll-fade" show={moreBelow} />
      <div className="mt-6 flex shrink-0 justify-end gap-2">
        <button
          type="button"
          data-testid="recovery-copy"
          onClick={onCopy}
          className={`${SECONDARY_BUTTON} inline-flex items-center gap-2`}
        >
          {copied ? (
            <Check
              data-testid="recovery-copied"
              className="h-3.5 w-3.5 text-good"
              aria-hidden="true"
            />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {tr('common.copy')}
        </button>
        <button
          ref={closeRef}
          type="button"
          data-testid="recovery-close"
          onClick={onClose}
          className={PRIMARY_BUTTON}
        >
          {tr('common.close')}
        </button>
      </div>
    </ModalShell>
  )
}
