import { Check, Usb } from 'lucide-react'
import type React from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { UsbVolume } from '../../../shared/types'
import { useActionLine } from '../lib/actionLine'
import { exportCounts, formatSpan, isRunning } from '../lib/usbExport'
import { type UsbExportStore, usbExportStore, useUsbExportState } from '../lib/usbExportStore'
import { Mark } from './ActionLine'
import { PILL_ACTION, PILL_WORDS, Pill, PillClose } from './Pill'
import { Tooltip } from './Tooltip'

// The USB export with its window closed: how far it is, how it ended and, with none, the stick
// just plugged in. Hidden while the window is open, which says it all.
// It subscribes to what it draws, so the toolbar around it does not re-render with the bytes.
export function UsbExportPill({
  hidden,
  offers,
  onOpen,
  onExport,
  onDismissOffers,
  store = usbExportStore,
}: {
  hidden: boolean
  offers: UsbVolume[]
  // The window of the export in course or just ended.
  onOpen: () => void
  onExport: (uuid: string) => void
  onDismissOffers: () => void
  store?: UsbExportStore
}): React.JSX.Element | null {
  const { t: tr, i18n } = useTranslation()
  const line = useActionLine()
  const running = useUsbExportState(isRunning, store)
  const done = useUsbExportState((s) => exportCounts(s).done, store)
  const total = useUsbExportState((s) => exportCounts(s).total, store)
  const result = useUsbExportState((s) => (s.phase === 'done' ? s.result : null), store)
  const reason = useUsbExportState((s) => (s.phase === 'error' ? s.reason : null), store)
  const offer = offers.at(-1)
  const offered = offers.map(({ name }) => tr('usbExport.connected', { name })).join(' · ')
  const ended = reason
    ? tr(`usbExport.errors.${reason}`)
    : result &&
      [
        tr('usbExport.progress.done', { count: result.tracks, time: formatSpan(result.ms, tr) }),
        result.failed > 0 && tr('usbExport.progress.failedCount', { count: result.failed }),
        !result.syncFiles && tr('usbExport.errors.sync-files'),
      ]
        .filter(Boolean)
        .join(' ')
  const said = ended || offered
  const silent = hidden || running
  useEffect(() => {
    if (said && !silent) line.announce(said)
  }, [said, silent, line])
  if (hidden) return null
  if (running) {
    const label = tr('usbExport.pill', { done, total })
    return (
      <button
        type="button"
        data-testid="usb-export-progress"
        data-pill=""
        aria-label={label}
        onClick={onOpen}
        className="press flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-[var(--color-accent)] tabular-nums hover:bg-[var(--color-hover)]"
      >
        <Usb size={14} aria-hidden="true" />
        {/* As wide at the end as at the start, so nothing at its left moves with the count,
            which its name and its tooltip give. */}
        <span data-testid="usb-export-percent" className="min-w-[4.5ch] text-left">
          {new Intl.NumberFormat(i18n.language, { style: 'percent' }).format(
            total ? done / total : 0,
          )}
        </span>
        <Tooltip label={label} />
      </button>
    )
  }
  if (ended) {
    const tone = reason ? 'bad' : result?.failed || !result?.syncFiles ? 'warn' : undefined
    return (
      <Pill
        testid="usb-ended"
        tone={tone}
        said={ended}
        onPress={onOpen}
        actions={
          <PillClose
            testid="usb-ended-close"
            label={tr('common.close')}
            onClose={() => store.dispatch({ type: 'reset' })}
          />
        }
      >
        {tone ? (
          <Mark tone={tone} />
        ) : (
          <Check className="h-3.5 w-3.5 text-good" aria-hidden="true" />
        )}
        <Usb className="h-3.5 w-3.5" aria-hidden="true" />
      </Pill>
    )
  }
  if (!offer) return null
  return (
    <Pill
      testid="usb-connected"
      said={offered}
      onPress={() => onExport(offer.uuid)}
      actions={
        <>
          <button
            type="button"
            data-testid="usb-connected-export"
            onClick={() => onExport(offer.uuid)}
            className={PILL_ACTION}
          >
            {tr('usbExport.connectedAction')}
          </button>
          <PillClose
            testid="usb-connected-close"
            label={tr('common.close')}
            onClose={onDismissOffers}
          />
        </>
      }
    >
      <Usb className="h-3.5 w-3.5" aria-hidden="true" />
      <span className={`max-w-20 truncate ${PILL_WORDS}`}>{offer.name}</span>
    </Pill>
  )
}
