import { ChevronDown, MessageSquare, X } from 'lucide-react'
import type React from 'react'
import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { openFeedback } from '../lib/feedback'
import { useOpenSettings } from '../lib/openSettingsContext'
import { isMacOS, isWindows } from '../lib/platform'
import { ModalShell } from './ModalShell'
import { SectionBody } from './SectionBody'

interface Props {
  onClose: () => void
}

const ITEMS = ['token', 'quality', 'format'] as const

export function HelpModal({ onClose }: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const openSettings = useOpenSettings()
  const [open, setOpen] = useState<string | null>(null)
  // The Apple Music FAQ describes a macOS-only integration, so off macOS it would
  // document a feature the app doesn't offer; Windows instead gets an entry on
  // what differs there (no Apple Music, WAV tags invisible to Explorer).
  const items = [...ITEMS, ...(isMacOS() ? ['appleMusic'] : isWindows() ? ['windows'] : [])]

  return (
    <ModalShell
      onClose={onClose}
      backdropTestId="help-backdrop"
      labelledBy="help-title"
      cap="80vh"
      className="flex w-[560px] flex-col rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-6"
    >
      <div className="-mx-6 -mt-6 mb-4 flex items-center justify-between border-b border-[var(--color-line)] px-6 pt-5 pb-3">
        <h2 id="help-title" className="text-base font-semibold">
          {tr('help.title')}
        </h2>
        <button
          type="button"
          data-testid="help-close"
          onClick={onClose}
          aria-label={tr('common.close')}
          className="press flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="-mx-2 overflow-y-auto px-2">
        {items.map((id) => {
          const isOpen = open === id
          return (
            <div key={id} className="border-b border-[var(--color-line)] last:border-b-0">
              <button
                type="button"
                data-testid={`help-q-${id}`}
                onClick={() => setOpen(isOpen ? null : id)}
                aria-expanded={isOpen}
                className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm font-medium hover:text-[var(--color-accent)]"
              >
                {tr(`help.items.${id}.q`)}
                <ChevronDown
                  aria-hidden="true"
                  className={`h-4 w-4 shrink-0 text-fg-muted transition-transform ${
                    isOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              <SectionBody open={isOpen}>
                <p
                  data-testid={`help-a-${id}`}
                  className="whitespace-pre-line pb-4 text-sm leading-relaxed text-fg-dim"
                >
                  {/* Opening Settings replaces Help, since only one modal is ever up. */}
                  <Trans
                    i18nKey={`help.items.${id}.a`}
                    components={[
                      <button
                        key="settings"
                        type="button"
                        data-testid={`help-${id}-settings`}
                        onClick={() => openSettings('search')}
                        className="press text-[var(--color-accent)] hover:underline"
                      />,
                    ]}
                  />
                </p>
              </SectionBody>
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 border-t border-[var(--color-line)] pt-4">
        <p className="text-sm text-fg-muted">{tr('help.notListed')}</p>
        <button
          type="button"
          data-testid="help-write-me"
          onClick={() => openFeedback()}
          className="press flex shrink-0 items-center gap-2 rounded-lg border border-[var(--color-line-strong)] px-3.5 py-2 text-sm font-medium hover:bg-[var(--color-hover)]"
        >
          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
          {tr('help.writeMe')}
        </button>
      </div>
    </ModalShell>
  )
}
