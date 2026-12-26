import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { btnPrimary } from '../lib/ui'

// A phone has nothing to install, so there the button carries the page to the computer through
// the share sheet, or the clipboard where there is none.
export default function SendToComputer() {
  const { t } = useTranslation()
  const [sent, setSent] = useState(false)
  const send = async () => {
    // Without the query, whose campaign tags belong to this visit and not to the next one.
    const url = location.origin + location.pathname
    try {
      if (navigator.share) return await navigator.share({ title: 'Surco', url })
    } catch (error) {
      if ((error as Error).name === 'AbortError') return
    }
    try {
      await navigator.clipboard.writeText(url)
      setSent(true)
      setTimeout(() => setSent(false), 1800)
    } catch {
      location.href = `mailto:?subject=Surco&body=${encodeURIComponent(url)}`
    }
  }
  return (
    <button
      type="button"
      data-testid="send-to-computer"
      onClick={send}
      className={`inline-grid min-h-11 ${btnPrimary} px-5 py-2.5`}
    >
      {/* Both labels share the cell, so the button keeps its width when one replaces the other. */}
      <span className={`[grid-area:1/1] transition-opacity ${sent ? 'opacity-0' : ''}`}>
        {t('download.send')}
      </span>
      <span
        aria-hidden="true"
        className={`[grid-area:1/1] transition-opacity ${sent ? '' : 'opacity-0'}`}
      >
        {t('download.sent')}
      </span>
      <span className="sr-only" role="status">
        {sent ? t('download.sent') : ''}
      </span>
    </button>
  )
}
