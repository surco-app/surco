import { Check, Usb } from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UsbVolume } from '../../../shared/types'
import { useActionLine } from '../lib/actionLine'
import { endedWell, exportCounts, formatSpan, isRunning } from '../lib/usbExport'
import { type UsbExportStore, usbExportStore, useUsbExportState } from '../lib/usbExportStore'
import { Mark } from './ActionLine'
import {
  PILL_ACTION,
  PILL_MENU_MAIN,
  PILL_MENU_SECOND,
  PILL_WORDS,
  Pill,
  PillClose,
  PillSentence,
} from './Pill'

// The USB export with its window closed: how far it is, how it ended and, with none, the stick
// just plugged in. Hidden while the window is open, which says it all.
// It subscribes to what it draws, so the toolbar around it does not re-render with the bytes.
export function UsbExportPill({
  hidden,
  offers,
  onOpen,
  onExport,
  onDismissOffer,
  store = usbExportStore,
}: {
  hidden: boolean
  offers: UsbVolume[]
  // The window of the export in course or just ended.
  onOpen: () => void
  onExport: (uuid: string) => void
  onDismissOffer: (uuid: string) => void
  store?: UsbExportStore
}): React.JSX.Element | null {
  const { t: tr, i18n } = useTranslation()
  const line = useActionLine()
  const running = useUsbExportState(isRunning, store)
  const done = useUsbExportState((s) => exportCounts(s).done, store)
  const total = useUsbExportState((s) => exportCounts(s).total, store)
  const result = useUsbExportState((s) => (s.phase === 'done' ? s.result : null), store)
  const reason = useUsbExportState((s) => (s.phase === 'error' ? s.reason : null), store)
  const wentWell = useUsbExportState(endedWell, store)
  const targetName = useUsbExportState((s) => s.targetName, store)
  const offer = offers.at(-1)
  const offered = offers.map(({ name }) => tr('usbExport.connected', { name })).join(' · ')
  // The next stick takes the place of an export that ended well, and only of that one. With its
  // window open the result is on screen.
  // One that was in already waits beside it, as which of the two can go is the news.
  const [waiting, setWaiting] = useState(offers)
  if (!result && !reason && waiting !== offers) setWaiting(offers)
  const over =
    !hidden && wentWell && offers.some(({ uuid }) => !waiting.some((w) => w.uuid === uuid))
  useEffect(() => {
    if (over) store.dispatch({ type: 'reset' })
  }, [over, store])
  const ended =
    !over &&
    (reason
      ? [tr(`usbExport.errors.${reason}`)]
      : result &&
        [
          tr('usbExport.progress.done', { count: result.tracks, time: formatSpan(result.ms, tr) }),
          result.failed > 0 && tr('usbExport.progress.failedCount', { count: result.failed }),
          !result.syncFiles && tr('usbExport.errors.sync-files'),
        ].filter((text) => text !== false))
  const said = ended ? ended.join(' ') : ''
  const silent = hidden || running
  useEffect(() => {
    if (said && !silent) line.announce(said)
  }, [said, silent, line])
  useEffect(() => {
    if (offered && !silent) line.announce(offered)
  }, [offered, silent, line])
  if (hidden) return null
  if (running) {
    const label = tr('usbExport.pill', { done, total })
    return (
      <Pill testid="usb-export-progress" live said={label} onPress={onOpen}>
        <Usb size={14} aria-hidden="true" />
        {/* As wide at the end as at the start, so nothing at its left moves with the count,
            which its name and its tooltip give. */}
        <span data-testid="usb-export-percent" className="min-w-[4.5ch] text-left tabular-nums">
          {new Intl.NumberFormat(i18n.language, { style: 'percent' }).format(
            total ? done / total : 0,
          )}
        </span>
      </Pill>
    )
  }
  // Each stick with its own buttons: put away together, the one the DJ still wanted went too.
  const offerMenu = (): React.ReactNode =>
    offers.map(({ uuid, name }) => (
      <section key={uuid} className="py-2 first:pt-0 last:pb-0">
        <PillSentence text={tr('usbExport.connected', { name })} />
        <div className="mt-2 flex justify-end gap-2">
          <button
            type="button"
            data-testid="usb-menu-dismiss"
            onClick={() => onDismissOffer(uuid)}
            className={PILL_MENU_SECOND}
          >
            {tr('newTracks.decline')}
          </button>
          <button
            type="button"
            data-testid="usb-menu-export"
            onClick={() => onExport(uuid)}
            className={PILL_MENU_MAIN}
          >
            {tr('usbExport.connectedAction')}
          </button>
        </div>
      </section>
    ))
  if (ended) {
    const tone = reason ? 'bad' : wentWell ? undefined : 'warn'
    return (
      <Pill
        testid="usb-ended"
        tone={tone}
        said={[said, offered].filter(Boolean).join(' · ')}
        {...(offer
          ? {
              menu: () => (
                <>
                  <section className="py-2 first:pt-0">
                    {(reason
                      ? ended
                      : wentWell
                        ? [tr('usbExport.canEject', { name: targetName })]
                        : ended.slice(1)
                    ).map((text) => (
                      <PillSentence key={text} text={text} />
                    ))}
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        data-testid="usb-menu-result"
                        onClick={onOpen}
                        className={PILL_MENU_SECOND}
                      >
                        {tr('usbExport.seeResult')}
                      </button>
                    </div>
                  </section>
                  {offerMenu()}
                </>
              ),
            }
          : { onPress: onOpen })}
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
      menu={offerMenu}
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
            onClose={() => onDismissOffer(offer.uuid)}
          />
        </>
      }
    >
      <Usb className="h-3.5 w-3.5" aria-hidden="true" />
      <span className={`max-w-20 truncate ${PILL_WORDS}`}>{offer.name}</span>
    </Pill>
  )
}
