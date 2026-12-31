import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type SectionLocation, trackInstallCopy } from '../lib/analytics'
import { installCommand } from '../lib/os'
import { useOS } from '../lib/useOS'

export default function BrewCommand({
  location,
  className = '',
}: {
  location: SectionLocation
  className?: string
}) {
  const { t } = useTranslation()
  const install = installCommand(useOS())
  const [copied, setCopied] = useState(false)

  // Clipboard only exists on the client and on secure origins; the handler runs
  // on click, so prerendering stays untouched and a missing API just no-ops.
  const copy = (command: string) => {
    void navigator.clipboard?.writeText(command).then(() => {
      // Counted inside the resolved promise, not on the click: a denied or absent
      // clipboard leaves the visitor without the command, and that is not an install.
      trackInstallCopy(location, command)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  if (!install) return null
  return (
    <div className={className}>
      <p className="text-sm font-medium text-faint">{t('install.or', { tool: install.tool })}</p>
      <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface2/50 px-4 py-4 transition-colors hover:border-blue/30">
        {/* Wraps at its spaces rather than scrolling: in the half-width card the box shows
            209 of the command's 362px, so a scroller read as "brew install --cask sur". */}
        <code className="min-w-0 font-mono text-sm break-words text-fg">
          <span className="select-none text-faint">$ </span>
          {install.command}
        </code>
        <button
          type="button"
          onClick={() => copy(install.command)}
          data-testid="copy-brew"
          aria-live="polite"
          className={`inline-flex shrink-0 justify-center rounded-lg border px-3 py-1.5 font-mono text-[0.8125rem] transition-[color,border-color,scale] duration-200 active:scale-[0.96] ${
            copied
              ? 'border-green/50 text-green'
              : 'border-line text-muted hover:border-blue/50 hover:text-fg'
          }`}
        >
          <span key={String(copied)} className="label-pop inline-block">
            {copied ? t('install.copied') : t('install.copy')}
          </span>
        </button>
      </div>
      {install.tool === 'Homebrew' && (
        <p className="mt-4 text-sm text-faint">{t('install.note')}</p>
      )}
    </div>
  )
}
